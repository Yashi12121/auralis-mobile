import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import {
  LOCAL_GUEST_TOKEN,
  type AuthTokens,
  type AuthUser,
} from "@/shared/api";
import { saveGoogleSyncAuth } from "@/shared/api/googleDriveSync";
import {
  rustHashPassword,
  rustPkceChallenge,
  rustSignSession,
  rustVerifyPassword,
} from "./rustCore";

export type OwnProvider = "google" | "discord";

const ACCOUNTS_KEY = "auralis_own_accounts_v1";
const AUTH_SERVER_URL_KEY = "auralis_own_auth_server_url";
const GOOGLE_CLIENT_ID_KEY = "auralis_own_google_client_id";
const DISCORD_CLIENT_ID_KEY = "auralis_own_discord_client_id";
const SESSION_SECRET = "auralis-rust-core-v1-local-hmac-key";

const DEFAULT_GOOGLE_CLIENT_ID =
  "845578409905-0mihjcuhcfv2iob4pn0jjca82kuf06st.apps.googleusercontent.com";
const DEFAULT_DISCORD_CLIENT_ID = "1581588027984191490";
const DISCORD_REDIRECT_URI = "com.auralis.mobile:/oauth2redirect/discord";

function googleRedirectUriFor(clientId: string): string {
  const prefix = clientId.replace(/\.apps\.googleusercontent\.com$/i, "");
  return `com.googleusercontent.apps.${prefix}:/oauth2redirect`;
}

interface StoredAccount {
  id: string;
  email: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  salt: string;
  passwordHash: string;
  provider: "local" | "google" | "discord";
  createdAt: string;
}

function randomBase64Url(byteLen: number): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomHex(byteLen: number): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function loadAccounts(): StoredAccount[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    return raw ? (JSON.parse(raw) as StoredAccount[]) : [];
  } catch {
    return [];
  }
}

function saveAccounts(accounts: StoredAccount[]): void {
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
}

export function getOwnAuthServerUrl(): string {
  const saved = localStorage.getItem(AUTH_SERVER_URL_KEY)?.trim();
  if (saved) return saved.replace(/\/$/, "");
  return (
    (import.meta.env.VITE_AUTH_SERVER_URL as string | undefined)?.trim() || ""
  ).replace(/\/$/, "");
}

export function setOwnAuthServerUrl(url: string): void {
  const cleaned = url.trim().replace(/\/$/, "");
  if (cleaned) localStorage.setItem(AUTH_SERVER_URL_KEY, cleaned);
  else localStorage.removeItem(AUTH_SERVER_URL_KEY);
}

export function getOwnGoogleClientId(): string {
  const saved = localStorage.getItem(GOOGLE_CLIENT_ID_KEY)?.trim();
  if (saved) return saved;
  return (
    (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ||
    DEFAULT_GOOGLE_CLIENT_ID
  );
}

export function setOwnGoogleClientId(clientId: string): void {
  const trimmed = clientId.trim();
  if (trimmed) localStorage.setItem(GOOGLE_CLIENT_ID_KEY, trimmed);
  else localStorage.removeItem(GOOGLE_CLIENT_ID_KEY);
}

export function getOwnDiscordClientId(): string {
  const saved = localStorage.getItem(DISCORD_CLIENT_ID_KEY)?.trim();
  if (saved) return saved;
  return (
    (import.meta.env.VITE_DISCORD_CLIENT_ID as string | undefined)?.trim() ||
    DEFAULT_DISCORD_CLIENT_ID
  );
}

export function setOwnDiscordClientId(clientId: string): void {
  const trimmed = clientId.trim();
  if (trimmed) localStorage.setItem(DISCORD_CLIENT_ID_KEY, trimmed);
  else localStorage.removeItem(DISCORD_CLIENT_ID_KEY);
}

async function buildSignedSession(account: StoredAccount): Promise<AuthTokens> {
  const user = {
    id: account.id,
    email: account.email,
    username: account.username,
    displayName: account.displayName,
    avatarUrl: account.avatarUrl,
    bannerUrl: null,
    bio: null,
    badges: [],
    createdAt: account.createdAt,
  } as unknown as AuthUser;

  const payload = JSON.stringify({
    sub: account.id,
    email: account.email,
    provider: account.provider,
    iat: Math.floor(Date.now() / 1000),
  });
  const sig = await rustSignSession(payload, SESSION_SECRET);

  return {
    accessToken: `${LOCAL_GUEST_TOKEN}.${sig}`,
    refreshToken: `auralis-local-refresh.${sig}`,
    accessTokenExpiresAt: "2099-01-01T00:00:00.000Z",
    user,
  } as unknown as AuthTokens;
}

export async function auralisRegisterLocal(
  email: string,
  password: string,
  username: string,
  displayName: string,
): Promise<AuthTokens> {
  const authServer = getOwnAuthServerUrl();
  if (authServer) {
    const res = await fetch(`${authServer}/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, username, displayName }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const err = new Error(
        (data.error as string) || `Registration failed (${res.status})`,
      );
      (err as Error & { code?: string }).code = data.code as string | undefined;
      throw err;
    }
    return data as unknown as AuthTokens;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const normalizedUser = username.trim().toLowerCase();
  const accounts = loadAccounts();

  if (accounts.some((a) => a.email === normalizedEmail)) {
    const err = new Error("This email is already registered.");
    (err as Error & { code?: string }).code = "EMAIL_ALREADY_USED";
    throw err;
  }
  if (accounts.some((a) => a.username === normalizedUser)) {
    const err = new Error("This username is already taken.");
    (err as Error & { code?: string }).code = "USERNAME_TAKEN";
    throw err;
  }

  const salt = randomBase64Url(16);
  const passwordHash = await rustHashPassword(password, salt);

  const account: StoredAccount = {
    id: `auralis_${randomBase64Url(12)}`,
    email: normalizedEmail,
    username: normalizedUser,
    displayName: displayName.trim() || normalizedUser,
    avatarUrl: null,
    salt,
    passwordHash,
    provider: "local",
    createdAt: new Date().toISOString(),
  };

  accounts.push(account);
  saveAccounts(accounts);
  return buildSignedSession(account);
}

export async function auralisLoginLocal(
  email: string,
  password: string,
): Promise<AuthTokens> {
  const authServer = getOwnAuthServerUrl();
  if (authServer) {
    const res = await fetch(`${authServer}/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const err = new Error(
        (data.error as string) || "Invalid email or password.",
      );
      (err as Error & { code?: string }).code =
        (data.code as string) || "INVALID_CREDENTIALS";
      throw err;
    }
    return data as unknown as AuthTokens;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const accounts = loadAccounts();
  const account = accounts.find((a) => a.email === normalizedEmail);
  if (!account) {
    const err = new Error("Invalid email or password.");
    (err as Error & { code?: string }).code = "INVALID_CREDENTIALS";
    throw err;
  }
  const ok = await rustVerifyPassword(
    password,
    account.salt,
    account.passwordHash,
  );
  if (!ok) {
    const err = new Error("Invalid email or password.");
    (err as Error & { code?: string }).code = "INVALID_CREDENTIALS";
    throw err;
  }
  return buildSignedSession(account);
}

/**
 * Liner-style polling OAuth flow against OUR OWN Rust Auth Server (server-rust/).
 */
async function signInViaOwnAuthServer(
  provider: OwnProvider,
  authServer: string,
): Promise<AuthTokens> {
  const secret = randomHex(32);
  const secretHash = await sha256Hex(secret);

  const startRes = await fetch(
    `${authServer}/v1/auth/provider/${provider}/start`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secretHash }),
    },
  );
  const started = (await startRes.json().catch(() => ({}))) as {
    attemptId?: string;
    authorizeUrl?: string;
    error?: string;
  };
  if (!startRes.ok || !started.attemptId || !started.authorizeUrl) {
    throw new Error(started.error || `${provider} OAuth is not configured.`);
  }

  if (Capacitor.isNativePlatform()) {
    await Browser.open({ url: started.authorizeUrl });
  } else {
    window.open(started.authorizeUrl, "_blank", "noopener,noreferrer");
  }

  return new Promise<AuthTokens>((resolve, reject) => {
    let settled = false;
    let checking = false;
    let appHandle: { remove: () => Promise<void> } | null = null;
    let browserHandle: { remove: () => Promise<void> } | null = null;
    const startedAt = Date.now();

    const cleanup = () => {
      window.clearInterval(pollTimer);
      window.removeEventListener("focus", triggerCheck);
      void appHandle?.remove();
      void browserHandle?.remove();
      void Browser.close().catch(() => {});
    };

    const poll = async () => {
      if (settled || checking) return;
      if (Date.now() - startedAt > 10 * 60_000) {
        settled = true;
        cleanup();
        reject(new Error("Sign-in timed out."));
        return;
      }
      checking = true;
      try {
        const res = await fetch(`${authServer}/v1/auth/provider/claim`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ attemptId: started.attemptId, secret }),
        });
        if (!res.ok) {
          settled = true;
          cleanup();
          reject(new Error("Sign-in session expired."));
          return;
        }
        const data = (await res.json()) as {
          status: string;
          tokens?: AuthTokens;
          reason?: string;
        };
        if (data.status === "signed_in" && data.tokens) {
          settled = true;
          cleanup();
          resolve(data.tokens);
        } else if (data.status === "failed") {
          settled = true;
          cleanup();
          reject(
            new Error(
              data.reason === "cancelled"
                ? "Sign-in cancelled."
                : "Sign-in failed.",
            ),
          );
        }
      } catch {
        // retry on next tick
      } finally {
        checking = false;
      }
    };

    const triggerCheck = () => void poll();
    const pollTimer = window.setInterval(triggerCheck, 1800);
    window.addEventListener("focus", triggerCheck);

    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener("appStateChange", ({ isActive }) => {
        if (isActive) triggerCheck();
      }).then((h) => {
        appHandle = h;
      });
      void Browser.addListener("browserFinished", () => {
        window.setTimeout(triggerCheck, 300);
      }).then((h) => {
        browserHandle = h;
      });
    }
  });
}

async function waitForAndroidOAuthCode(
  authUrl: string,
  redirectUri: string,
  expectedState: string,
): Promise<string> {
  if (!Capacitor.isNativePlatform()) {
    window.open(authUrl, "_blank", "noopener,noreferrer");
    throw new Error(
      `Direct PKCE redirect requires Android (${redirectUri}) or configure Auralis Auth Server URL.`,
    );
  }

  return new Promise<string>((resolve, reject) => {
    let settled = false;
    let urlHandle: { remove: () => Promise<void> } | null = null;
    let browserHandle: { remove: () => Promise<void> } | null = null;

    const cleanup = () => {
      void urlHandle?.remove();
      void browserHandle?.remove();
      void Browser.close().catch(() => {});
    };

    const fail = (msg: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(msg));
    };

    const succeed = (code: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(code);
    };

    const timer = window.setTimeout(
      () => fail("Sign-in timed out."),
      5 * 60_000,
    );

    void CapApp.addListener("appUrlOpen", ({ url }) => {
      if (!url.startsWith(redirectUri)) return;
      window.clearTimeout(timer);
      try {
        const parsed = new URL(url);
        const err = parsed.searchParams.get("error");
        if (err) {
          fail(err === "access_denied" ? "Sign-in cancelled." : `OAuth error: ${err}`);
          return;
        }
        const returnedState = parsed.searchParams.get("state");
        const code = parsed.searchParams.get("code");
        if (returnedState !== expectedState || !code) {
          fail("Invalid OAuth state or missing code.");
          return;
        }
        succeed(code);
      } catch {
        fail("Failed to parse OAuth redirect URL.");
      }
    }).then((h) => {
      urlHandle = h;
    });

    void Browser.addListener("browserFinished", () => {
      window.setTimeout(() => {
        if (!settled) {
          window.clearTimeout(timer);
          fail("Sign-in cancelled.");
        }
      }, 800);
    }).then((h) => {
      browserHandle = h;
    });

    void Browser.open({ url: authUrl }).catch((err: unknown) => {
      window.clearTimeout(timer);
      fail(
        err instanceof Error ? err.message : "Could not open Chrome Custom Tab",
      );
    });
  });
}

async function upsertLocalOAuthAccount(
  provider: OwnProvider,
  id: string,
  email: string,
  displayName: string,
  avatarUrl: string | null,
): Promise<AuthTokens> {
  const normalized = email.toLowerCase();
  const baseHandle = (normalized.split("@")[0] || displayName || "auralis")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 24);

  const accounts = loadAccounts();
  let account = accounts.find((a) => a.email === normalized);
  if (!account) {
    account = {
      id: `${provider}_${id}`,
      email: normalized,
      username: baseHandle.length >= 3 ? baseHandle : `user_${id.slice(0, 6)}`,
      displayName: displayName || baseHandle || "Auralis User",
      avatarUrl,
      salt: "",
      passwordHash: "",
      provider,
      createdAt: new Date().toISOString(),
    };
    accounts.push(account);
  } else {
    account.displayName = displayName || account.displayName;
    if (avatarUrl) account.avatarUrl = avatarUrl;
  }
  saveAccounts(accounts);
  return buildSignedSession(account);
}

/**
 * 100% self-owned Google / Discord OAuth 2.0:
 * - If Auralis Rust Auth Server URL is configured -> uses Liner-style polling flow on YOUR server.
 * - Otherwise -> uses direct OAuth 2.0 PKCE (computed in Rust WASM) with YOUR Google/Discord Client ID.
 */
export async function auralisSignInWithOwnProvider(
  provider: OwnProvider,
): Promise<AuthTokens> {
  const authServer = getOwnAuthServerUrl();
  if (authServer) {
    return signInViaOwnAuthServer(provider, authServer);
  }

  if (provider === "google") {
    const clientId = getOwnGoogleClientId();
    if (!clientId) throw new Error("OAUTH_NOT_CONFIGURED:google");

    const verifier = randomBase64Url(48);
    const state = randomBase64Url(16);
    const challenge = await rustPkceChallenge(verifier);
    const redirectUri = googleRedirectUriFor(clientId);

    const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set(
      "scope",
      "openid email profile https://www.googleapis.com/auth/drive.appdata",
    );
    authUrl.searchParams.set("access_type", "offline");
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("prompt", "consent select_account");

    const code = await waitForAndroidOAuthCode(
      authUrl.toString(),
      redirectUri,
      state,
    );

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        code,
        code_verifier: verifier,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      }).toString(),
    });
    if (!tokenRes.ok) {
      throw new Error(`Google token exchange failed (${tokenRes.status})`);
    }
    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    const access_token = tokenJson.access_token;
    if (!access_token) throw new Error("Missing Google access token");

    const profileRes = await fetch(
      "https://www.googleapis.com/oauth2/v3/userinfo",
      { headers: { Authorization: `Bearer ${access_token}` } },
    );
    const profile = (await profileRes.json()) as {
      sub: string;
      email?: string;
      name?: string;
      picture?: string;
    };
    const userEmail = (
      profile.email || `${profile.sub}@google.auralis.app`
    ).toLowerCase();
    saveGoogleSyncAuth({
      email: userEmail,
      accessToken: access_token,
      refreshToken: tokenJson.refresh_token || "",
      expiresAt: Date.now() + (Number(tokenJson.expires_in) || 3500) * 1000,
      clientId,
    });
    return upsertLocalOAuthAccount(
      "google",
      profile.sub,
      userEmail,
      profile.name || "Auralis User",
      profile.picture || null,
    );
  }

  // Discord OAuth 2.0 PKCE
  const discordClientId = getOwnDiscordClientId();
  if (!discordClientId) throw new Error("OAUTH_NOT_CONFIGURED:discord");

  const verifier = randomBase64Url(48);
  const state = randomBase64Url(16);
  const challenge = await rustPkceChallenge(verifier);

  const authUrl = new URL("https://discord.com/oauth2/authorize");
  authUrl.searchParams.set("client_id", discordClientId);
  authUrl.searchParams.set("redirect_uri", DISCORD_REDIRECT_URI);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "identify email");
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("state", state);

  const code = await waitForAndroidOAuthCode(
    authUrl.toString(),
    DISCORD_REDIRECT_URI,
    state,
  );

  const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: discordClientId,
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: DISCORD_REDIRECT_URI,
    }).toString(),
  });
  if (!tokenRes.ok) {
    throw new Error(`Discord token exchange failed (${tokenRes.status})`);
  }
  const { access_token } = (await tokenRes.json()) as {
    access_token?: string;
  };
  if (!access_token) throw new Error("Missing Discord access token");

  const userRes = await fetch("https://discord.com/api/users/@me", {
    headers: { Authorization: `Bearer ${access_token}` },
  });
  const info = (await userRes.json()) as {
    id: string;
    email?: string;
    global_name?: string;
    username?: string;
    avatar?: string;
  };
  const avatarUrl = info.avatar
    ? `https://cdn.discordapp.com/avatars/${info.id}/${info.avatar}.png?size=256`
    : null;
  return upsertLocalOAuthAccount(
    "discord",
    info.id,
    info.email || `${info.id}@discord.auralis.app`,
    info.global_name || info.username || "Auralis User",
    avatarUrl,
  );
}
