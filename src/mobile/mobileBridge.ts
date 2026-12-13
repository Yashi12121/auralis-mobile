import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { StatusBar, Style } from "@capacitor/status-bar";
import type {
  LinerElectronApi,
  StoredAuthSession,
} from "../../electron/preload";
import {
  getServerTimeOffset,
  signCoverUrl,
  signMonitorRequest,
  signRawPayload,
  signRequest,
  syncServerTime,
} from "./wasmSigner";
import {
  checkForGithubUpdate,
  downloadGithubUpdate,
  getCurrentAppVersion,
  installDownloadedGithubUpdate,
  onGithubUpdateAvailable,
  onGithubUpdateDownloaded,
  onGithubUpdateError,
  onGithubUpdateProgress,
} from "./githubUpdater";

const AUTH_STORAGE_KEY = "auralis_mobile_auth_session";
const YT_AUTH_STORAGE_KEY = "auralis_mobile_yt_auth_session";

let currentEdgeKey: string | null = null;
const authListeners = new Set<(session: StoredAuthSession | null) => void>();

function readStoredSession(key: string): StoredAuthSession | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAuthSession;
    if (parsed && typeof parsed.accessToken === "string") {
      return parsed;
    }
  } catch {}
  return null;
}

function writeStoredSession(
  key: string,
  next: Record<string, unknown> | null,
): StoredAuthSession | null {
  try {
    if (!next) {
      localStorage.removeItem(key);
      return null;
    }
    const stored = { ...next } as unknown as StoredAuthSession;
    localStorage.setItem(key, JSON.stringify(stored));
    return stored;
  } catch {
    return null;
  }
}

function toPlainHeaders(
  input?: HeadersInit,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input) return out;
  if (input instanceof Headers) {
    input.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  if (Array.isArray(input)) {
    for (const [k, v] of input) {
      out[k] = v;
    }
    return out;
  }
  for (const [k, v] of Object.entries(input)) {
    if (v !== undefined && v !== null) {
      out[k] = String(v);
    }
  }
  return out;
}

function findHeaderKey(
  obj: Record<string, string>,
  lowerName: string,
): string | undefined {
  return Object.keys(obj).find((k) => k.toLowerCase() === lowerName);
}

function installEdgeFetchPatch(): void {
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    const existingHeaders =
      init?.headers ?? (input instanceof Request ? input.headers : undefined);
    // CRITICAL: Always pass a PLAIN object to CapacitorHttp (new Headers() serializes to {} in Capacitor bridge!)
    const headers = toPlainHeaders(existingHeaders);
    let mutated = existingHeaders instanceof Headers;

    // Rewrite Electron's custom user-agent override header into real User-Agent for CapacitorHttp
    const uaKey = findHeaderKey(headers, "x-liner-user-agent");
    if (uaKey) {
      const customUa = headers[uaKey];
      delete headers[uaKey];
      headers["User-Agent"] = customUa;
      mutated = true;
    }

    // Ensure YouTube Music & YouTube InnerTube receive proper Origin/Referer on Android CapacitorHttp
    if (urlStr.startsWith("https://music.youtube.com/")) {
      if (!findHeaderKey(headers, "origin")) {
        headers["Origin"] = "https://music.youtube.com";
        mutated = true;
      }
      if (!findHeaderKey(headers, "referer")) {
        headers["Referer"] = "https://music.youtube.com/";
        mutated = true;
      }
      if (!findHeaderKey(headers, "user-agent")) {
        headers["User-Agent"] =
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
        mutated = true;
      }
    } else if (urlStr.startsWith("https://www.youtube.com/")) {
      if (!findHeaderKey(headers, "origin")) {
        headers["Origin"] = "https://www.youtube.com";
        mutated = true;
      }
      if (!findHeaderKey(headers, "referer")) {
        headers["Referer"] = "https://www.youtube.com/";
        mutated = true;
      }
    } else if (
      currentEdgeKey &&
      (urlStr.includes("api.tryliner.fun") ||
        urlStr.includes("staging.tryliner.fun"))
    ) {
      if (!findHeaderKey(headers, "x-liner-edge")) {
        headers["x-liner-edge"] = currentEdgeKey;
        mutated = true;
      }
    }

    if (!mutated) {
      return originalFetch(input, init);
    }
    return originalFetch(urlStr, { ...init, headers });
  };
}

function setupCapacitorChrome(): void {
  if (!Capacitor.isNativePlatform()) return;

  void StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {});
  void StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
  void StatusBar.setBackgroundColor({ color: "#00000000" }).catch(() => {});

  void CapApp.addListener("backButton", ({ canGoBack }) => {
    if (canGoBack || window.history.length > 1) {
      window.history.back();
    } else {
      void CapApp.minimizeApp();
    }
  });
}

export function installMobileBridge(): void {
  if (typeof window === "undefined") return;
  if (window.linerElectron) return;

  installEdgeFetchPatch();
  setupCapacitorChrome();

  const noopAsync = async () => {};
  const noopBool = async () => false;
  const noopUnsub = () => () => {};

  const bridge: LinerElectronApi = {
    platform: Capacitor.getPlatform(),
    isHyprland: false,
    minimize: noopAsync,
    toggleMaximize: noopAsync,
    toggleFullScreen: noopAsync,
    close: noopAsync,
    isMaximized: async () => true,
    isFullScreen: noopBool,
    getRememberWindowBounds: noopBool,
    setRememberWindowBounds: noopBool,
    onWindowStateChange: noopUnsub,
    onWindowRestored: noopUnsub,
    onWindowMinimized: noopUnsub,
    notePresence: () => {},
    dragStart: () => {},
    dragMove: () => {},
    dragEnd: () => {},

    signRequest: async (input) => {
      try {
        return await signRequest(input);
      } catch (err: unknown) {
        return {
          error: err instanceof Error ? err.message : "signRequest failed",
        };
      }
    },
    signMonitorRequest: async (input) => {
      try {
        return await signMonitorRequest(input);
      } catch (err: unknown) {
        return {
          error:
            err instanceof Error ? err.message : "signMonitorRequest failed",
        };
      }
    },
    syncServerTime: async (dateHeaderOrMs) => syncServerTime(dateHeaderOrMs),
    setEdgeKey: (key) => {
      currentEdgeKey = key || null;
    },
    getServerTimeOffset: async () => getServerTimeOffset(),
    signCoverUrl: async (payload) => signCoverUrl(payload),
    signRawPayload: async (payload) => signRawPayload(payload),

    authSession: {
      get: () => readStoredSession(AUTH_STORAGE_KEY),
      set: async (next) => {
        const stored = writeStoredSession(
          AUTH_STORAGE_KEY,
          next as unknown as Record<string, unknown> | null,
        );
        authListeners.forEach((cb) => cb(stored));
        return stored;
      },
      refresh: async ({ apiBaseUrl, refreshToken }) => {
        const current = readStoredSession(AUTH_STORAGE_KEY);
        const token = refreshToken || current?.refreshToken;
        if (!token) {
          return { outcome: "failed", session: current };
        }
        try {
          const path = "/v1/auth/refresh";
          const body = JSON.stringify({ refreshToken: token });
          const signed = await signRequest({ method: "POST", path, body });
          const res = await fetch(`${apiBaseUrl.replace(/\/$/, "")}${path}`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Signature": signed.signature,
              "X-Timestamp": String(signed.timestamp),
              "X-Nonce": signed.nonce,
            },
            body,
          });
          if (res.status === 401 || res.status === 403) {
            writeStoredSession(AUTH_STORAGE_KEY, null);
            authListeners.forEach((cb) => cb(null));
            return { outcome: "signed_out", session: null };
          }
          if (!res.ok) {
            return { outcome: "failed", session: current };
          }
          const data = (await res.json()) as Record<string, unknown>;
          if (typeof data.accessToken === "string") {
            const stored = writeStoredSession(AUTH_STORAGE_KEY, {
              ...(current as unknown as Record<string, unknown>),
              ...data,
              refreshToken:
                typeof data.refreshToken === "string"
                  ? data.refreshToken
                  : token,
            });
            authListeners.forEach((cb) => cb(stored));
            return { outcome: "refreshed", session: stored };
          }
          return { outcome: "failed", session: current };
        } catch {
          return { outcome: "failed", session: current };
        }
      },
      onChange: (cb) => {
        authListeners.add(cb);
        return () => authListeners.delete(cb);
      },
    },

    youtubeAuthSession: {
      get: () => readStoredSession(YT_AUTH_STORAGE_KEY),
      set: async (next) =>
        writeStoredSession(
          YT_AUTH_STORAGE_KEY,
          next as unknown as Record<string, unknown> | null,
        ),
    },

    onDeeplink: noopUnsub,
    diagnoseNetwork: async () => ({
      dns: [],
      tcp: [],
      tls: [],
      http: [],
      traceroute: "",
    }),
    probeNetwork: async () => ({
      api: { ok: true, status: 200, failure: null },
      covers: { ok: true, status: 200, failure: null },
      youtube: { ok: true, status: 200, failure: null },
      internet: { ok: true, status: 204, failure: null },
      country: null,
      remoteStatus: null,
    }),
    openDownloads: noopBool,
    openExportFolder: noopBool,
    setAppIcon: noopAsync,
    getAppVersion: async () => getCurrentAppVersion(),
    getCacheStats: async () => ({
      coversBytes: 0,
      audioBytes: 0,
      httpBytes: 0,
      totalBytes: 0,
    }),
    openCacheFolder: noopBool,
    clearCoversCache: noopBool,
    clearAudioCache: noopBool,
    clearHttpCache: noopBool,

    // GitHub Online APK Updater
    checkForUpdates: checkForGithubUpdate,
    downloadUpdate: downloadGithubUpdate,
    quitAndInstall: installDownloadedGithubUpdate,
    onUpdateAvailable: onGithubUpdateAvailable,
    onUpdateDownloadProgress: onGithubUpdateProgress,
    onUpdateDownloaded: onGithubUpdateDownloaded,
    onUpdateError: onGithubUpdateError,

    // OTA Bundle (unused on Android APK)
    bundleCheck: async () => ({ available: false }),
    bundleDownloadAndInstall: async () => ({ success: false }),
    bundleHotSwap: noopBool,
    bundleRollback: noopBool,
    bundleGetStatus: async () => ({
      appVersion: getCurrentAppVersion(),
      bundleVersion: getCurrentAppVersion(),
      isOta: false,
      sha256: null,
      effectivePath: "",
    }),
    onBundleAvailable: noopUnsub,
    onBundleDownloadProgress: noopUnsub,
  } as unknown as LinerElectronApi;

  window.linerElectron = bridge;
}
