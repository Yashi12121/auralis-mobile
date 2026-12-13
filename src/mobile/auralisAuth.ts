import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import {
  LOCAL_GUEST_TOKEN,
  type AuthTokens,
  type AuthUser,
} from "@/shared/api";
import {
  rustHashPassword,
  rustPkceChallenge,
  rustSignSession,
  rustVerifyPassword,
} from "./rustCore";

const ACCOUNTS_KEY = "auralis_own_accounts_v1";
const GOOGLE_CLIENT_ID_KEY = "auralis_own_google_client_id";
const SESSION_SECRET = "auralis-rust-core-v1-local-hmac-key";
const GOOGLE_REDIRECT_URI = "com.auralis.mobile:/oauth2redirect";

interface StoredAccount {
  id: string;
  email: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  salt: string;
  passwordHash: string;
  provider: "local" | "google";
  createdAt: string;
}

function randomBase64Url(byteLen: number): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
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

export function getOwnGoogleClientId(): string {
  const saved = localStorage.getItem(GOOGLE_CLIENT_ID_KEY)?.trim();
  if (saved) return saved;
  return (
    (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || ""
  );
}

export function setOwnGoogleClientId(clientId: string): void {
  const trimmed = clientId.trim();
  if (trimmed) {
    localStorage.setItem(GOOGLE_CLIENT_ID_KEY, trimmed);
  } else {
    localStorage.removeItem(GOOGLE_CLIENT_ID_KEY);
  }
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

  // Prefix with LOCAL_GUEST_TOKEN so api.tryliner.fun never rejects local Auralis sessions with 401
  return {
    accessToken: `${LOCAL_GUEST_TOKEN}.${sig}`,
    refreshToken: "",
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
 * 100% self-owned Google OAuth 2.0 with RFC 7636 PKCE computed in Rust WASM.
 * Connects ONLY to accounts.google.com & oauth2.googleapis.com (never Liner).
 */
export async function auralisSignInWithOwnGoogle(): Promise<AuthTokens> {
  const clientId = getOwnGoogleClientId();
  if (!clientId) {
    throw new Error("GOOGLE_CLIENT_ID_MISSING");
  }

  const verifier = randomBase64Url(48);
  const state = randomBase64Url(16);
  // PKCE S256 challenge computed by our Rust WebAssembly core
  const challenge = await rustPkceChallenge(verifier);

  const redirectUri = Capacitor.isNativePlatform()
    ? GOOGLE_REDIRECT_URI
    : `${window.location.origin}/oauth2redirect`;

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("prompt", "select_account");

  if (!Capacitor.isNativePlatform()) {
    window.open(authUrl.toString(), "_blank", "noopener,noreferrer");
    throw new Error(
      "Google OAuth PKCE redirect requires the Android app (com.auralis.mobile:/oauth2redirect).",
    );
  }

  const authCode = await new Promise<string>((resolve, reject) => {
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
      () => fail("Google sign-in timed out."),
      5 * 60_000,
    );

    void CapApp.addListener("appUrlOpen", ({ url }) => {
      if (!url.startsWith(GOOGLE_REDIRECT_URI)) return;
      window.clearTimeout(timer);
      try {
        const parsed = new URL(url);
        const err = parsed.searchParams.get("error");
        if (err) {
          fail(`Google sign-in error: ${err}`);
          return;
        }
        const returnedState = parsed.searchParams.get("state");
        const code = parsed.searchParams.get("code");
        if (returnedState !== state || !code) {
          fail("Invalid OAuth state or missing authorization code.");
          return;
        }
        succeed(code);
      } catch {
        fail("Failed to parse Google redirect URL.");
      }
    }).then((h) => {
      urlHandle = h;
    });

    void Browser.addListener("browserFinished", () => {
      // Give appUrlOpen 800ms to fire if redirect just closed Custom Tab
      window.setTimeout(() => {
        if (!settled) {
          window.clearTimeout(timer);
          fail("Sign-in cancelled.");
        }
      }, 800);
    }).then((h) => {
      browserHandle = h;
    });

    void Browser.open({ url: authUrl.toString() }).catch((err: unknown) => {
      window.clearTimeout(timer);
      fail(
        err instanceof Error ? err.message : "Could not open Chrome Custom Tab",
      );
    });
  });

  // Exchange authorization code directly with Google (PKCE — no client secret required for Android OAuth client)
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      code: authCode,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    }).toString(),
  });

  if (!tokenRes.ok) {
    throw new Error(`Google token exchange failed (${tokenRes.status})`);
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    throw new Error("Google did not return an access token");
  }

  // Fetch user profile directly from Google UserInfo API
  const profileRes = await fetch(
    "https://www.googleapis.com/oauth2/v3/userinfo",
    {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    },
  );
  if (!profileRes.ok) {
    throw new Error(`Failed to fetch Google profile (${profileRes.status})`);
  }

  const profile = (await profileRes.json()) as {
    sub: string;
    email?: string;
    name?: string;
    picture?: string;
  };

  const email = (profile.email || `${profile.sub}@google.local`).toLowerCase();
  const baseHandle = (profile.email?.split("@")[0] || profile.name || "auralis")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 24);

  const accounts = loadAccounts();
  let account = accounts.find((a) => a.email === email);
  if (!account) {
    account = {
      id: `google_${profile.sub}`,
      email,
      username: baseHandle.length >= 3 ? baseHandle : `user_${profile.sub.slice(0, 6)}`,
      displayName: profile.name || baseHandle || "Auralis User",
      avatarUrl: profile.picture || null,
      salt: "",
      passwordHash: "",
      provider: "google",
      createdAt: new Date().toISOString(),
    };
    accounts.push(account);
  } else {
    account.displayName = profile.name || account.displayName;
    account.avatarUrl = profile.picture || account.avatarUrl;
  }
  saveAccounts(accounts);

  return buildSignedSession(account);
}
