export interface GoogleSyncAuth {
  email: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  clientId: string;
  clientSecret?: string;
}

const GOOGLE_SYNC_KEY = "auralis_google_sync_auth_v1";
const SYNC_FILENAME = "auralis-sync.json";

export function loadGoogleSyncAuth(): GoogleSyncAuth | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(GOOGLE_SYNC_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GoogleSyncAuth;
    if (parsed && parsed.email && (parsed.accessToken || parsed.refreshToken)) {
      return parsed;
    }
  } catch {}
  return null;
}

export function saveGoogleSyncAuth(auth: GoogleSyncAuth | null): void {
  if (typeof window === "undefined") return;
  try {
    if (auth) {
      localStorage.setItem(GOOGLE_SYNC_KEY, JSON.stringify(auth));
    } else {
      localStorage.removeItem(GOOGLE_SYNC_KEY);
    }
  } catch {}
}

async function getValidGoogleAccessToken(
  expectedEmail: string,
): Promise<string | null> {
  const auth = loadGoogleSyncAuth();
  if (!auth) return null;
  if (
    expectedEmail &&
    auth.email.trim().toLowerCase() !== expectedEmail.trim().toLowerCase()
  ) {
    return null;
  }

  if (auth.accessToken && Date.now() < auth.expiresAt - 60_000) {
    return auth.accessToken;
  }

  if (!auth.refreshToken || !auth.clientId) {
    return auth.accessToken || null;
  }

  const params: Record<string, string> = {
    client_id: auth.clientId,
    refresh_token: auth.refreshToken,
    grant_type: "refresh_token",
  };
  if (auth.clientSecret) {
    params.client_secret = auth.clientSecret;
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  if (!res.ok) {
    return null;
  }
  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!data.access_token) return null;

  const updated: GoogleSyncAuth = {
    ...auth,
    accessToken: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 3500) * 1000,
  };
  saveGoogleSyncAuth(updated);
  return updated.accessToken;
}

export function hasGoogleCloudSync(email?: string): boolean {
  const auth = loadGoogleSyncAuth();
  if (!auth) return false;
  if (!email) return true;
  return auth.email.trim().toLowerCase() === email.trim().toLowerCase();
}

export async function pullGoogleDriveState<T>(
  expectedEmail: string,
): Promise<{ ok: boolean; fileId: string | null; state: T | null; error?: string }> {
  const token = await getValidGoogleAccessToken(expectedEmail);
  if (!token) {
    return { ok: false, fileId: null, state: null, error: "Google Cloud Sync not authorized" };
  }

  const listUrl =
    `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder` +
    `&q=${encodeURIComponent(`name='${SYNC_FILENAME}' and trashed=false`)}` +
    `&fields=files(id,modifiedTime)&pageSize=1`;

  const listRes = await fetch(listUrl, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (!listRes.ok) {
    const txt = await listRes.text().catch(() => "");
    return {
      ok: false,
      fileId: null,
      state: null,
      error: `Google Drive HTTP ${listRes.status}${txt.includes("not been used") ? " (Enable Drive API)" : ""}`,
    };
  }
  const listData = (await listRes.json()) as { files?: { id: string }[] };
  const fileId = listData.files?.[0]?.id ?? null;
  if (!fileId) {
    return { ok: true, fileId: null, state: null };
  }

  const mediaRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!mediaRes.ok) {
    return { ok: false, fileId, state: null, error: `Drive read HTTP ${mediaRes.status}` };
  }
  const parsed = (await mediaRes.json().catch(() => null)) as T | null;
  return { ok: true, fileId, state: parsed };
}

export async function pushGoogleDriveState<T>(
  expectedEmail: string,
  fileId: string | null,
  state: T,
): Promise<{ ok: boolean; fileId: string | null; error?: string }> {
  const token = await getValidGoogleAccessToken(expectedEmail);
  if (!token) {
    return { ok: false, fileId, error: "Google Cloud Sync not authorized" };
  }

  const payload = JSON.stringify(state);
  if (fileId) {
    const res = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
        body: payload,
      },
    );
    if (!res.ok) {
      return { ok: false, fileId, error: `Drive update HTTP ${res.status}` };
    }
    return { ok: true, fileId };
  }

  const boundary = "auralis_drive_sync_boundary_v1";
  const metadata = JSON.stringify({
    name: SYNC_FILENAME,
    parents: ["appDataFolder"],
  });
  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${payload}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    },
  );
  if (!res.ok) {
    return { ok: false, fileId: null, error: `Drive create HTTP ${res.status}` };
  }
  const created = (await res.json().catch(() => ({}))) as { id?: string };
  return { ok: true, fileId: created.id ?? null };
}
