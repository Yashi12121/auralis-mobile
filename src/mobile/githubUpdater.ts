import { Capacitor, registerPlugin } from "@capacitor/core";
import type {
  UpdateDownloadProgress,
  UpdateInfo,
} from "../../electron/preload";

interface AppUpdaterPlugin {
  downloadAndInstall(options: {
    url: string;
    fileName: string;
  }): Promise<{ filePath: string }>;
  installDownloaded(options: { filePath: string }): Promise<void>;
  addListener(
    eventName: "downloadProgress",
    listenerFunc: (progress: {
      percent: number;
      transferred: number;
      total: number;
    }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

const NativeAppUpdater = registerPlugin<AppUpdaterPlugin>("AppUpdater");

export interface GithubReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

export interface GithubReleaseResponse {
  tag_name: string;
  name?: string;
  body?: string;
  html_url?: string;
  assets?: GithubReleaseAsset[];
}

export interface PendingGithubUpdate {
  version: string;
  releaseNotes?: string;
  apkUrl?: string;
  htmlUrl?: string;
  fileName?: string;
  downloadedPath?: string;
}

declare const __APP_VERSION__: string;
declare const __GITHUB_REPO__: string;

const availableListeners = new Set<(info: UpdateInfo) => void>();
const progressListeners = new Set<(p: UpdateDownloadProgress) => void>();
const downloadedListeners = new Set<(info: { version: string }) => void>();
const errorListeners = new Set<(err: { message: string }) => void>();

let pendingUpdate: PendingGithubUpdate | null = null;
let nativeProgressSubscribed = false;

export function getGithubRepo(): string {
  const configured =
    (import.meta.env.VITE_GITHUB_REPO as string | undefined)?.trim() ||
    (typeof __GITHUB_REPO__ !== "undefined" ? __GITHUB_REPO__ : "").trim();
  return configured;
}

export function getCurrentAppVersion(): string {
  return typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "2.2.0";
}

function normalizeVersion(v: string): number[] {
  return v
    .replace(/^v/i, "")
    .split("-")[0]
    .split(".")
    .map((n) => parseInt(n, 10) || 0);
}

export function isNewerVersion(remote: string, current: string): boolean {
  const r = normalizeVersion(remote);
  const c = normalizeVersion(current);
  const maxLen = Math.max(r.length, c.length);
  for (let i = 0; i < maxLen; i++) {
    const rv = r[i] ?? 0;
    const cv = c[i] ?? 0;
    if (rv > cv) return true;
    if (rv < cv) return false;
  }
  return false;
}

function pickApkAsset(
  assets: GithubReleaseAsset[] = [],
): GithubReleaseAsset | undefined {
  return (
    assets.find((a) => /universal.*\.apk$/i.test(a.name)) ||
    assets.find((a) => /arm64.*\.apk$/i.test(a.name)) ||
    assets.find((a) => /\.apk$/i.test(a.name))
  );
}

export async function checkForGithubUpdate(): Promise<{
  available: boolean;
  version?: string;
  releaseNotes?: string;
  error?: string;
}> {
  const repo = getGithubRepo();
  if (!repo) {
    return {
      available: false,
      error: "GitHub repository (VITE_GITHUB_REPO) is not configured",
    };
  }

  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/releases/latest`,
      {
        headers: {
          Accept: "application/vnd.github+json",
        },
        cache: "no-store",
      },
    );
    if (!res.ok) {
      return {
        available: false,
        error: `GitHub API returned ${res.status}`,
      };
    }

    const release = (await res.json()) as GithubReleaseResponse;
    const remoteVersion = (release.tag_name || "").replace(/^v/i, "");
    const currentVersion = getCurrentAppVersion();

    if (!remoteVersion || !isNewerVersion(remoteVersion, currentVersion)) {
      pendingUpdate = null;
      return { available: false };
    }

    const apk = pickApkAsset(release.assets);
    pendingUpdate = {
      version: remoteVersion,
      releaseNotes: release.body || undefined,
      apkUrl: apk?.browser_download_url,
      htmlUrl: release.html_url,
      fileName: apk?.name || `Auralis-${remoteVersion}.apk`,
    };

    const info: UpdateInfo = {
      version: remoteVersion,
      releaseNotes: release.body || undefined,
    };
    availableListeners.forEach((cb) => cb(info));

    return {
      available: true,
      version: remoteVersion,
      releaseNotes: release.body || undefined,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to check GitHub updates";
    return { available: false, error: message };
  }
}

export async function downloadGithubUpdate(): Promise<{
  success: boolean;
  error?: string;
}> {
  if (!pendingUpdate) {
    return { success: false, error: "No pending update found" };
  }

  const downloadUrl = pendingUpdate.apkUrl || pendingUpdate.htmlUrl;
  if (!downloadUrl) {
    return { success: false, error: "Release has no APK download URL" };
  }

  if (Capacitor.isNativePlatform() && pendingUpdate.apkUrl) {
    try {
      if (!nativeProgressSubscribed) {
        nativeProgressSubscribed = true;
        await NativeAppUpdater.addListener("downloadProgress", (p) => {
          progressListeners.forEach((cb) =>
            cb({
              percent: p.percent,
              transferred: p.transferred,
              total: p.total,
              bytesPerSecond: 0,
            }),
          );
        });
      }

      const result = await NativeAppUpdater.downloadAndInstall({
        url: pendingUpdate.apkUrl,
        fileName: pendingUpdate.fileName || "Auralis-update.apk",
      });
      pendingUpdate.downloadedPath = result.filePath;
      downloadedListeners.forEach((cb) =>
        cb({ version: pendingUpdate!.version }),
      );
      return { success: true };
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "APK download failed";
      errorListeners.forEach((cb) => cb({ message }));
      return { success: false, error: message };
    }
  }

  // Fallback for browser preview or releases without direct APK asset
  window.open(downloadUrl, "_blank", "noopener,noreferrer");
  downloadedListeners.forEach((cb) => cb({ version: pendingUpdate!.version }));
  return { success: true };
}

export async function installDownloadedGithubUpdate(): Promise<boolean> {
  if (
    Capacitor.isNativePlatform() &&
    pendingUpdate?.downloadedPath
  ) {
    try {
      await NativeAppUpdater.installDownloaded({
        filePath: pendingUpdate.downloadedPath,
      });
      return true;
    } catch {
      return false;
    }
  }
  if (pendingUpdate?.apkUrl || pendingUpdate?.htmlUrl) {
    window.open(
      pendingUpdate.apkUrl || pendingUpdate.htmlUrl!,
      "_blank",
      "noopener,noreferrer",
    );
    return true;
  }
  return false;
}

export function getPendingUpdateUrl(): string | null {
  return pendingUpdate?.htmlUrl || pendingUpdate?.apkUrl || null;
}

export function onGithubUpdateAvailable(
  cb: (info: UpdateInfo) => void,
): () => void {
  availableListeners.add(cb);
  return () => availableListeners.delete(cb);
}

export function onGithubUpdateProgress(
  cb: (progress: UpdateDownloadProgress) => void,
): () => void {
  progressListeners.add(cb);
  return () => progressListeners.delete(cb);
}

export function onGithubUpdateDownloaded(
  cb: (info: { version: string }) => void,
): () => void {
  downloadedListeners.add(cb);
  return () => downloadedListeners.delete(cb);
}

export function onGithubUpdateError(
  cb: (err: { message: string }) => void,
): () => void {
  errorListeners.add(cb);
  return () => errorListeners.delete(cb);
}
