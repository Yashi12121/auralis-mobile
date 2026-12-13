use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{Html, IntoResponse, Json},
    routing::{get, post},
    Router,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::{Duration, Utc};
use hmac::{Hmac, Mac};
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    net::SocketAddr,
    path::PathBuf,
    sync::{Arc, RwLock},
};
use tower_http::cors::{Any, CorsLayer};

type HmacSha256 = Hmac<Sha256>;

#[derive(Clone)]
struct Config {
    public_url: String,
    session_secret: String,
    google_client_id: String,
    google_client_secret: String,
    discord_client_id: String,
    discord_client_secret: String,
    data_file: PathBuf,
    sync_file: PathBuf,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthUser {
    id: String,
    email: String,
    username: String,
    display_name: String,
    avatar_url: Option<String>,
    banner_url: Option<String>,
    bio: Option<String>,
    badges: Vec<String>,
    created_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct StoredUser {
    user: AuthUser,
    salt: String,
    password_hash: String,
    providers: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthTokens {
    access_token: String,
    refresh_token: String,
    access_token_expires_at: String,
    user: AuthUser,
}

#[derive(Clone, Debug)]
struct OAuthAttempt {
    provider: String,
    secret_hash: String,
    status: String, // "pending" | "signed_in" | "failed"
    tokens: Option<AuthTokens>,
    reason: Option<String>,
    expires_at: i64,
}

#[derive(Clone)]
struct AppState {
    cfg: Arc<Config>,
    http: reqwest::Client,
    users: Arc<RwLock<Vec<StoredUser>>>,
    attempts: Arc<RwLock<HashMap<String, OAuthAttempt>>>,
    sync_states: Arc<RwLock<HashMap<String, serde_json::Value>>>,
}

fn random_hex(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut buf);
    hex::encode(buf)
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

fn hash_password(password: &str, salt: &str) -> String {
    let mut out = [0u8; 32];
    pbkdf2_hmac::<Sha256>(password.as_bytes(), salt.as_bytes(), 60_000, &mut out);
    hex::encode(out)
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.bytes()
        .zip(b.bytes())
        .fold(0u8, |acc, (x, y)| acc | (x ^ y))
        == 0
}

fn sign_token(secret: &str, user_id: &str, kind: &str, exp_ts: i64) -> String {
    let payload = format!("{user_id}.{kind}.{exp_ts}");
    let encoded = URL_SAFE_NO_PAD.encode(payload.as_bytes());
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).expect("hmac key");
    mac.update(encoded.as_bytes());
    let sig = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    format!("auralis-local-guest.{encoded}.{sig}")
}

fn verify_token(secret: &str, token: &str) -> Option<(String, String)> {
    let stripped = token.strip_prefix("auralis-local-guest.")?;
    let (encoded, sig) = stripped.split_once('.')?;
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).ok()?;
    mac.update(encoded.as_bytes());
    let expected = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    if !constant_time_eq(&expected, sig) {
        return None;
    }
    let raw = URL_SAFE_NO_PAD.decode(encoded).ok()?;
    let payload = String::from_utf8(raw).ok()?;
    let mut parts = payload.split('.');
    let user_id = parts.next()?.to_string();
    let kind = parts.next()?.to_string();
    let exp_ts: i64 = parts.next()?.parse().ok()?;
    if Utc::now().timestamp() > exp_ts {
        return None;
    }
    Some((user_id, kind))
}

fn issue_tokens(cfg: &Config, user: &AuthUser) -> AuthTokens {
    let access_exp = Utc::now() + Duration::days(30);
    let refresh_exp = Utc::now() + Duration::days(365);
    AuthTokens {
        access_token: sign_token(&cfg.session_secret, &user.id, "access", access_exp.timestamp()),
        refresh_token: sign_token(
            &cfg.session_secret,
            &user.id,
            "refresh",
            refresh_exp.timestamp(),
        ),
        access_token_expires_at: access_exp.to_rfc3339(),
        user: user.clone(),
    }
}

fn save_users(cfg: &Config, users: &[StoredUser]) {
    if let Some(parent) = cfg.data_file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(users) {
        let _ = fs::write(&cfg.data_file, json);
    }
}

fn load_users(cfg: &Config) -> Vec<StoredUser> {
    fs::read_to_string(&cfg.data_file)
        .ok()
        .and_then(|raw| serde_json::from_str::<Vec<StoredUser>>(&raw).ok())
        .unwrap_or_default()
}

fn load_sync_states(cfg: &Config) -> HashMap<String, serde_json::Value> {
    fs::read_to_string(&cfg.sync_file)
        .ok()
        .and_then(|raw| serde_json::from_str::<HashMap<String, serde_json::Value>>(&raw).ok())
        .unwrap_or_default()
}

fn save_sync_states(cfg: &Config, map: &HashMap<String, serde_json::Value>) {
    if let Some(parent) = cfg.sync_file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(map) {
        let _ = fs::write(&cfg.sync_file, json);
    }
}

#[derive(Deserialize)]
struct SyncQuery {
    account: String,
}

async fn get_sync_state(
    State(state): State<AppState>,
    Query(q): Query<SyncQuery>,
) -> impl IntoResponse {
    let key = q.account.trim().to_lowercase();
    if key.is_empty() {
        return err_json(StatusCode::BAD_REQUEST, "MISSING_ACCOUNT", "Missing account.")
            .into_response();
    }
    let guard = state.sync_states.read().unwrap();
    let val = guard.get(&key).cloned().unwrap_or(serde_json::Value::Null);
    (
        StatusCode::OK,
        Json(serde_json::json!({ "ok": true, "account": key, "state": val })),
    )
        .into_response()
}

#[derive(Deserialize)]
struct SyncPutBody {
    account: String,
    state: serde_json::Value,
}

async fn put_sync_state(
    State(state): State<AppState>,
    Json(body): Json<SyncPutBody>,
) -> impl IntoResponse {
    let key = body.account.trim().to_lowercase();
    if key.is_empty() {
        return err_json(StatusCode::BAD_REQUEST, "MISSING_ACCOUNT", "Missing account.")
            .into_response();
    }
    let mut guard = state.sync_states.write().unwrap();
    guard.insert(key.clone(), body.state);
    save_sync_states(&state.cfg, &guard);
    (StatusCode::OK, Json(serde_json::json!({ "ok": true, "account": key }))).into_response()
}

fn sanitize_username(raw: &str) -> String {
    let cleaned: String = raw
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
        .take(24)
        .collect();
    if cleaned.len() >= 3 {
        cleaned
    } else {
        format!("user_{}", &random_hex(3))
    }
}

fn upsert_oauth_user(
    state: &AppState,
    provider: &str,
    email: String,
    display_name: String,
    avatar_url: Option<String>,
) -> AuthUser {
    let normalized = email.trim().to_lowercase();
    let mut guard = state.users.write().unwrap();

    if let Some(existing) = guard.iter_mut().find(|u| u.user.email == normalized) {
        if !existing.providers.iter().any(|p| p == provider) {
            existing.providers.push(provider.to_string());
        }
        if avatar_url.is_some() {
            existing.user.avatar_url = avatar_url;
        }
        if !display_name.is_empty() {
            existing.user.display_name = display_name;
        }
        let user = existing.user.clone();
        save_users(&state.cfg, &guard);
        return user;
    }

    let base_handle = normalized
        .split('@')
        .next()
        .unwrap_or("auralis");
    let mut username = sanitize_username(base_handle);
    if guard.iter().any(|u| u.user.username == username) {
        username = format!("{}_{}", &username[..username.len().min(18)], &random_hex(2));
    }

    let user = AuthUser {
        id: format!("auralis_{}", random_hex(8)),
        email: normalized,
        username,
        display_name: if display_name.is_empty() {
            "Auralis User".to_string()
        } else {
            display_name
        },
        avatar_url,
        banner_url: None,
        bio: None,
        badges: vec![],
        created_at: Utc::now().to_rfc3339(),
    };

    guard.push(StoredUser {
        user: user.clone(),
        salt: String::new(),
        password_hash: String::new(),
        providers: vec![provider.to_string()],
    });
    save_users(&state.cfg, &guard);
    user
}

fn err_json(status: StatusCode, code: &str, message: &str) -> impl IntoResponse {
    (
        status,
        Json(serde_json::json!({ "code": code, "error": message })),
    )
}

async fn health() -> impl IntoResponse {
    Json(serde_json::json!({
        "ok": true,
        "service": "auralis-auth-server",
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegisterBody {
    email: String,
    password: String,
    username: String,
    display_name: String,
}

async fn register(
    State(state): State<AppState>,
    Json(body): Json<RegisterBody>,
) -> impl IntoResponse {
    let email = body.email.trim().to_lowercase();
    let username = body.username.trim().to_lowercase();
    if !email.contains('@') || body.password.len() < 8 {
        return err_json(
            StatusCode::BAD_REQUEST,
            "INVALID_INPUT",
            "Valid email and 8+ char password required.",
        )
        .into_response();
    }

    let mut guard = state.users.write().unwrap();
    if guard.iter().any(|u| u.user.email == email) {
        return err_json(
            StatusCode::CONFLICT,
            "EMAIL_ALREADY_USED",
            "Email already registered.",
        )
        .into_response();
    }
    if guard.iter().any(|u| u.user.username == username) {
        return err_json(
            StatusCode::CONFLICT,
            "USERNAME_TAKEN",
            "Username already taken.",
        )
        .into_response();
    }

    let salt = random_hex(16);
    let password_hash = hash_password(&body.password, &salt);
    let user = AuthUser {
        id: format!("auralis_{}", random_hex(8)),
        email,
        username: sanitize_username(&username),
        display_name: body.display_name.trim().to_string(),
        avatar_url: None,
        banner_url: None,
        bio: None,
        badges: vec![],
        created_at: Utc::now().to_rfc3339(),
    };
    guard.push(StoredUser {
        user: user.clone(),
        salt,
        password_hash,
        providers: vec!["local".to_string()],
    });
    save_users(&state.cfg, &guard);

    let tokens = issue_tokens(&state.cfg, &user);
    (StatusCode::CREATED, Json(tokens)).into_response()
}

#[derive(Deserialize)]
struct LoginBody {
    email: String,
    password: String,
}

async fn login(State(state): State<AppState>, Json(body): Json<LoginBody>) -> impl IntoResponse {
    let email = body.email.trim().to_lowercase();
    let guard = state.users.read().unwrap();
    let Some(found) = guard.iter().find(|u| u.user.email == email) else {
        return err_json(
            StatusCode::UNAUTHORIZED,
            "INVALID_CREDENTIALS",
            "Invalid email or password.",
        )
        .into_response();
    };
    if found.password_hash.is_empty() {
        return err_json(
            StatusCode::UNAUTHORIZED,
            "INVALID_CREDENTIALS",
            "This account signs in with Google or Discord.",
        )
        .into_response();
    }
    let computed = hash_password(&body.password, &found.salt);
    if !constant_time_eq(&computed, &found.password_hash) {
        return err_json(
            StatusCode::UNAUTHORIZED,
            "INVALID_CREDENTIALS",
            "Invalid email or password.",
        )
        .into_response();
    }
    let tokens = issue_tokens(&state.cfg, &found.user);
    (StatusCode::OK, Json(tokens)).into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RefreshBody {
    refresh_token: String,
}

async fn refresh(
    State(state): State<AppState>,
    Json(body): Json<RefreshBody>,
) -> impl IntoResponse {
    let Some((user_id, kind)) = verify_token(&state.cfg.session_secret, &body.refresh_token) else {
        return err_json(
            StatusCode::UNAUTHORIZED,
            "INVALID_REFRESH_TOKEN",
            "Invalid refresh token.",
        )
        .into_response();
    };
    if kind != "refresh" {
        return err_json(
            StatusCode::UNAUTHORIZED,
            "INVALID_REFRESH_TOKEN",
            "Token is not a refresh token.",
        )
        .into_response();
    }
    let guard = state.users.read().unwrap();
    let Some(found) = guard.iter().find(|u| u.user.id == user_id) else {
        return err_json(StatusCode::UNAUTHORIZED, "USER_NOT_FOUND", "User not found.")
            .into_response();
    };
    (StatusCode::OK, Json(issue_tokens(&state.cfg, &found.user))).into_response()
}

async fn get_me(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let auth = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "));
    let Some(token) = auth else {
        return err_json(StatusCode::UNAUTHORIZED, "UNAUTHORIZED", "Missing bearer token.")
            .into_response();
    };
    let Some((user_id, _)) = verify_token(&state.cfg.session_secret, token) else {
        return err_json(StatusCode::UNAUTHORIZED, "UNAUTHORIZED", "Invalid token.")
            .into_response();
    };
    let guard = state.users.read().unwrap();
    let Some(found) = guard.iter().find(|u| u.user.id == user_id) else {
        return err_json(StatusCode::UNAUTHORIZED, "UNAUTHORIZED", "User not found.")
            .into_response();
    };
    (StatusCode::OK, Json(found.user.clone())).into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartProviderBody {
    secret_hash: String,
}

async fn start_provider(
    State(state): State<AppState>,
    Path(provider): Path<String>,
    Json(body): Json<StartProviderBody>,
) -> impl IntoResponse {
    let attempt_id = random_hex(16);
    let base = state.cfg.public_url.trim_end_matches('/');

    let authorize_url = match provider.as_str() {
        "google" => {
            if state.cfg.google_client_id.is_empty() {
                return err_json(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "PROVIDER_NOT_CONFIGURED",
                    "Google OAuth is not configured on Auralis Auth Server.",
                )
                .into_response();
            }
            let redirect = format!("{base}/v1/auth/provider/google/callback");
            format!(
                "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}&prompt=select_account",
                urlencoding::encode(&state.cfg.google_client_id),
                urlencoding::encode(&redirect),
                urlencoding::encode("openid email profile"),
                urlencoding::encode(&attempt_id),
            )
        }
        "discord" => {
            if state.cfg.discord_client_id.is_empty() {
                return err_json(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "PROVIDER_NOT_CONFIGURED",
                    "Discord OAuth is not configured on Auralis Auth Server.",
                )
                .into_response();
            }
            let redirect = format!("{base}/v1/auth/provider/discord/callback");
            format!(
                "https://discord.com/oauth2/authorize?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}",
                urlencoding::encode(&state.cfg.discord_client_id),
                urlencoding::encode(&redirect),
                urlencoding::encode("identify email"),
                urlencoding::encode(&attempt_id),
            )
        }
        _ => {
            return err_json(
                StatusCode::BAD_REQUEST,
                "UNSUPPORTED_PROVIDER",
                "Unsupported OAuth provider.",
            )
            .into_response();
        }
    };

    let mut attempts = state.attempts.write().unwrap();
    let now = Utc::now().timestamp();
    attempts.retain(|_, v| v.expires_at > now);
    attempts.insert(
        attempt_id.clone(),
        OAuthAttempt {
            provider,
            secret_hash: body.secret_hash,
            status: "pending".to_string(),
            tokens: None,
            reason: None,
            expires_at: now + 600,
        },
    );

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "attemptId": attempt_id,
            "authorizeUrl": authorize_url
        })),
    )
        .into_response()
}

#[derive(Deserialize)]
struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

fn auralis_callback_html(ok: bool, title: &str, subtitle: &str) -> Html<String> {
    let accent = if ok { "#3ddc97" } else { "#ff453a" };
    let redirect = if ok {
        "<script>setTimeout(function(){ window.location.href = 'auralis://auth-complete'; }, 350);</script>"
    } else {
        ""
    };
    Html(format!(
        r#"<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Auralis</title>
  <style>
    body {{ margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
      background:#0d0d10; color:#fff; font-family:-apple-system,BlinkMacSystemFont,'Inter',sans-serif; }}
    .card {{ width:min(380px,90vw); padding:28px; border-radius:18px;
      background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.1); text-align:center; }}
    .dot {{ width:10px; height:10px; border-radius:50%; background:{accent}; display:inline-block; margin-bottom:14px; }}
    h1 {{ margin:0 0 8px; font-size:20px; font-weight:650; }}
    p {{ margin:0; font-size:13.5px; color:rgba(255,255,255,0.65); line-height:1.5; }}
  </style>
</head>
<body>
  <div class="card">
    <span class="dot"></span>
    <h1>{title}</h1>
    <p>{subtitle}</p>
  </div>
  {redirect}
</body>
</html>"#
    ))
}

async fn provider_callback(
    State(state): State<AppState>,
    Path(provider): Path<String>,
    Query(q): Query<CallbackQuery>,
) -> impl IntoResponse {
    let Some(attempt_id) = q.state else {
        return auralis_callback_html(false, "Sign-in failed", "Missing OAuth state.");
    };

    if let Some(err) = q.error {
        if let Some(a) = state.attempts.write().unwrap().get_mut(&attempt_id) {
            a.status = "failed".to_string();
            a.reason = Some(if err == "access_denied" {
                "cancelled".to_string()
            } else {
                "failed".to_string()
            });
        }
        return auralis_callback_html(
            false,
            "Sign-in cancelled",
            "You can close this tab and return to Auralis.",
        );
    }

    let Some(code) = q.code else {
        return auralis_callback_html(false, "Sign-in failed", "Missing authorization code.");
    };

    let base = state.cfg.public_url.trim_end_matches('/');
    let profile_res: Result<(String, String, Option<String>), String> = match provider.as_str() {
        "google" => {
            let redirect = format!("{base}/v1/auth/provider/google/callback");
            let token_resp = state
                .http
                .post("https://oauth2.googleapis.com/token")
                .form(&[
                    ("client_id", state.cfg.google_client_id.as_str()),
                    ("client_secret", state.cfg.google_client_secret.as_str()),
                    ("code", code.as_str()),
                    ("grant_type", "authorization_code"),
                    ("redirect_uri", redirect.as_str()),
                ])
                .send()
                .await
                .map_err(|e| e.to_string());

            match token_resp {
                Ok(r) if r.status().is_success() => {
                    let body: serde_json::Value = r.json().await.unwrap_or_default();
                    let access = body["access_token"].as_str().unwrap_or_default();
                    let user_resp = state
                        .http
                        .get("https://www.googleapis.com/oauth2/v3/userinfo")
                        .bearer_auth(access)
                        .send()
                        .await
                        .map_err(|e| e.to_string());
                    match user_resp {
                        Ok(u) if u.status().is_success() => {
                            let info: serde_json::Value = u.json().await.unwrap_or_default();
                            let email = info["email"]
                                .as_str()
                                .unwrap_or("google-user@auralis.app")
                                .to_string();
                            let name = info["name"].as_str().unwrap_or("Auralis User").to_string();
                            let pic = info["picture"].as_str().map(|s| s.to_string());
                            Ok((email, name, pic))
                        }
                        _ => Err("Failed to fetch Google userinfo".to_string()),
                    }
                }
                _ => Err("Google token exchange failed".to_string()),
            }
        }
        "discord" => {
            let redirect = format!("{base}/v1/auth/provider/discord/callback");
            let token_resp = state
                .http
                .post("https://discord.com/api/oauth2/token")
                .form(&[
                    ("client_id", state.cfg.discord_client_id.as_str()),
                    ("client_secret", state.cfg.discord_client_secret.as_str()),
                    ("code", code.as_str()),
                    ("grant_type", "authorization_code"),
                    ("redirect_uri", redirect.as_str()),
                ])
                .send()
                .await
                .map_err(|e| e.to_string());

            match token_resp {
                Ok(r) if r.status().is_success() => {
                    let body: serde_json::Value = r.json().await.unwrap_or_default();
                    let access = body["access_token"].as_str().unwrap_or_default();
                    let user_resp = state
                        .http
                        .get("https://discord.com/api/users/@me")
                        .bearer_auth(access)
                        .send()
                        .await
                        .map_err(|e| e.to_string());
                    match user_resp {
                        Ok(u) if u.status().is_success() => {
                            let info: serde_json::Value = u.json().await.unwrap_or_default();
                            let id = info["id"].as_str().unwrap_or_default();
                            let email = info["email"]
                                .as_str()
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| format!("{id}@discord.auralis.app"));
                            let name = info["global_name"]
                                .as_str()
                                .or_else(|| info["username"].as_str())
                                .unwrap_or("Auralis User")
                                .to_string();
                            let avatar = info["avatar"].as_str().map(|hash| {
                                format!("https://cdn.discordapp.com/avatars/{id}/{hash}.png?size=256")
                            });
                            Ok((email, name, avatar))
                        }
                        _ => Err("Failed to fetch Discord user".to_string()),
                    }
                }
                _ => Err("Discord token exchange failed".to_string()),
            }
        }
        _ => Err("Unsupported provider".to_string()),
    };

    match profile_res {
        Ok((email, name, avatar)) => {
            let user = upsert_oauth_user(&state, &provider, email, name, avatar);
            let tokens = issue_tokens(&state.cfg, &user);
            if let Some(a) = state.attempts.write().unwrap().get_mut(&attempt_id) {
                a.status = "signed_in".to_string();
                a.tokens = Some(tokens);
            }
            auralis_callback_html(
                true,
                "Signed in to Auralis",
                "Authentication complete! Returning to Auralis...",
            )
        }
        Err(msg) => {
            if let Some(a) = state.attempts.write().unwrap().get_mut(&attempt_id) {
                a.status = "failed".to_string();
                a.reason = Some("failed".to_string());
            }
            auralis_callback_html(false, "Sign-in failed", &msg)
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaimBody {
    attempt_id: String,
    secret: String,
}

async fn claim_provider(
    State(state): State<AppState>,
    Json(body): Json<ClaimBody>,
) -> impl IntoResponse {
    let mut attempts = state.attempts.write().unwrap();
    let Some(attempt) = attempts.get(&body.attempt_id) else {
        return err_json(StatusCode::NOT_FOUND, "ATTEMPT_NOT_FOUND", "Attempt expired.")
            .into_response();
    };
    if !constant_time_eq(&sha256_hex(&body.secret), &attempt.secret_hash) {
        return err_json(StatusCode::FORBIDDEN, "INVALID_SECRET", "Secret mismatch.")
            .into_response();
    }

    if attempt.status == "pending" {
        return (StatusCode::OK, Json(serde_json::json!({ "status": "pending" }))).into_response();
    }

    let finished = attempts.remove(&body.attempt_id).unwrap();
    if finished.status == "signed_in" {
        (
            StatusCode::OK,
            Json(serde_json::json!({
                "status": "signed_in",
                "tokens": finished.tokens
            })),
        )
            .into_response()
    } else {
        (
            StatusCode::OK,
            Json(serde_json::json!({
                "status": "failed",
                "reason": finished.reason.unwrap_or_else(|| "failed".to_string())
            })),
        )
            .into_response()
    }
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8787);

    let cfg = Arc::new(Config {
        public_url: std::env::var("PUBLIC_URL")
            .unwrap_or_else(|_| format!("http://localhost:{port}")),
        session_secret: std::env::var("SESSION_SECRET")
            .unwrap_or_else(|_| "change-me-in-production-auralis-secret".to_string()),
        google_client_id: std::env::var("GOOGLE_CLIENT_ID").unwrap_or_default(),
        google_client_secret: std::env::var("GOOGLE_CLIENT_SECRET").unwrap_or_default(),
        discord_client_id: std::env::var("DISCORD_CLIENT_ID").unwrap_or_default(),
        discord_client_secret: std::env::var("DISCORD_CLIENT_SECRET").unwrap_or_default(),
        data_file: PathBuf::from(
            std::env::var("DATA_FILE").unwrap_or_else(|_| "data/users.json".to_string()),
        ),
        sync_file: PathBuf::from(
            std::env::var("SYNC_FILE").unwrap_or_else(|_| "data/sync.json".to_string()),
        ),
    });

    let users = load_users(&cfg);
    let sync_states = load_sync_states(&cfg);
    let state = AppState {
        cfg,
        http: reqwest::Client::new(),
        users: Arc::new(RwLock::new(users)),
        attempts: Arc::new(RwLock::new(HashMap::new())),
        sync_states: Arc::new(RwLock::new(sync_states)),
    };

    let app = Router::new()
        .route("/health", get(health))
        .route("/v1/auth/register", post(register))
        .route("/v1/auth/login", post(login))
        .route("/v1/auth/refresh", post(refresh))
        .route("/v1/me", get(get_me))
        .route("/v1/sync/state", get(get_sync_state).put(put_sync_state))
        .route("/v1/auth/provider/{provider}/start", post(start_provider))
        .route(
            "/v1/auth/provider/{provider}/callback",
            get(provider_callback),
        )
        .route("/v1/auth/provider/claim", post(claim_provider))
        .layer(CorsLayer::new().allow_origin(Any).allow_methods(Any).allow_headers(Any))
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    println!("[Auralis Auth Server] Listening on http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
