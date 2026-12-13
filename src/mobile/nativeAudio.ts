import { Capacitor, registerPlugin } from "@capacitor/core";
import type { ResolvedAudioStream } from "@/shared/youtube/innertube/innertubeAudioFormats";

interface LocalAudioProxyPlugin {
  resolveAudio(options: { videoId: string }): Promise<{
    url: string;
    mimeType: string;
    codec: "opus" | "aac";
    bitrate: number;
    itag: number;
    contentLength?: number | null;
    clientName: string;
  }>;
  proxyUrl(options: {
    url: string;
    userAgent?: string;
    mimeType?: string;
  }): Promise<{ url: string }>;
  setPlaybackState(options: {
    playing: boolean;
    title?: string;
    artist?: string;
  }): Promise<void>;
}

const NativeAudioProxy =
  registerPlugin<LocalAudioProxyPlugin>("LocalAudioProxy");

export async function resolveNativeAndroidAudio(
  videoId: string,
): Promise<ResolvedAudioStream | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await NativeAudioProxy.resolveAudio({ videoId });
    if (!res?.url) return null;
    return {
      url: res.url,
      mimeType: res.mimeType || "audio/mp4",
      codec: res.codec === "opus" ? "opus" : "aac",
      bitrate: res.bitrate || 128_000,
      itag: res.itag || 140,
      expiresAt: new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString(),
      contentLength:
        typeof res.contentLength === "number" && res.contentLength > 0
          ? res.contentLength
          : undefined,
      clientName: `NATIVE_${res.clientName}`,
    };
  } catch (err) {
    console.warn("[NativeAudioProxy] resolveAudio failed, falling back:", err);
    return null;
  }
}

export async function proxyNativeAudioUrl(
  url: string,
  mimeType = "audio/mpeg",
): Promise<string> {
  if (!Capacitor.isNativePlatform()) return url;
  try {
    const res = await NativeAudioProxy.proxyUrl({ url, mimeType });
    return res?.url || url;
  } catch {
    return url;
  }
}

export function syncNativePlaybackService(
  playing: boolean,
  title?: string,
  artist?: string,
): void {
  if (!Capacitor.isNativePlatform()) return;
  void NativeAudioProxy.setPlaybackState({ playing, title, artist }).catch(
    () => {},
  );
}
