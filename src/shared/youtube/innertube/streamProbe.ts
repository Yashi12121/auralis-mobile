import { Capacitor } from "@capacitor/core";
import { InnertubeError } from "./innertubeClient";

const PROBE_OFFSET = 1_048_576 + 4096;
const REJECTED_PREFIX = "stream url rejected with";
const UNREACHABLE_PREFIX = "stream url unreachable:";

/** googlevideo answered 403 to a stream url it handed out: the network is refused, not the track */
export function isStreamRefused(error: unknown): boolean {
  if (!(error instanceof InnertubeError)) return false;
  if (error.message.startsWith(UNREACHABLE_PREFIX)) return true;
  return error.status === 403 && error.message.startsWith(REJECTED_PREFIX);
}

export async function assertStreamReachable(
  url: string,
  contentLength: number | undefined,
  signal?: AbortSignal,
): Promise<void> {
  // On Android native WebView, skip extra CapacitorHttp binary probe round-trip
  // because ANDROID_VR/VISIONOS stream URLs play directly via native HTMLAudioElement.
  if (Capacitor.isNativePlatform()) {
    return;
  }
  const probe = new URL(url);
  const offset =
    contentLength && contentLength > PROBE_OFFSET ? PROBE_OFFSET : 0;
  probe.searchParams.set("range", `${offset}-${offset}`);
  let response: Response;
  try {
    response = await fetch(probe.toString(), { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new InnertubeError(
      `${UNREACHABLE_PREFIX} ${error instanceof Error ? error.message : String(error)}`,
      0,
    );
  }
  if (typeof response.body?.cancel === "function") {
    await response.body.cancel().catch(() => undefined);
  }
  if (!response.ok)
    throw new InnertubeError(
      `${REJECTED_PREFIX} ${response.status}`,
      response.status,
    );
}
