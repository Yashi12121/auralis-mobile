import { ApiError } from "../apiError";
import {
  getAuthSession,
  getValidAccessToken,
  isLocalGuestSession,
} from "../auth-session";
import { getApiBaseUrl } from "../baseUrl";
import { call } from "../call";
import { signApiRequest, syncServerTime } from "../requestSigner";
import { buildRoute } from "../route";
import { instrumentalAnswer, readLyricsEvents } from "./lyricsEvents";
import type {
  ApiBody,
  LyricsCandidate,
  LyricsSearchResult,
  LyricsStreamEvent,
} from "@/shared/contracts";

const LYRICS_CONNECT_TIMEOUT_MS = 8000;

type LyricsReport = Omit<
  ApiBody<"PUT /v1/me/lyrics/reports/:id">,
  "title" | "artist" | "durationMs"
>;

type LyricsHint = { title: string; artist: string; durationMs?: number };

interface LrcLibItem {
  id?: number;
  trackName?: string;
  artistName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

function cleanTitle(raw: string): string {
  return raw
    .replace(/[「『【][^」』】]*[」』】]/g, " ")
    .replace(/\s*[\(\[](?:feat\.?|ft\.?|official|video|audio|lyric|mv|remaster|live|in my room|session|prod\.?)[^\)\]]*[\)\]]/gi, " ")
    .replace(/\s*(?:official\s+mv|official\s+music\s+video|official\s+audio|official\s+lyric\s+video|lyric\s+video)\s*/gi, " ")
    .replace(/['"`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTitleVariants(rawTitle: string, rawArtist: string): string[] {
  const base = cleanTitle(rawTitle);
  const variants = new Set<string>();
  if (base) variants.add(base);
  // Many Thai MV titles use "Song - Artist" or "Artist - Song"
  if (base.includes(" - ")) {
    const parts = base
      .split(" - ")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const p of parts) {
      if (p.length >= 2 && p.toLowerCase() !== rawArtist.toLowerCase()) {
        variants.add(p);
      }
    }
  }
  return [...variants];
}

function cleanArtist(raw: string): string {
  return (
    raw
      .split(/[,&×x]|feat\.|ft\./i)[0]
      ?.replace(/\s+-\s+topic$/i, "")
      .replace(/\s*official$/i, "")
      .trim() || raw.trim()
  );
}

function formatLrcTime(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const mins = Math.floor(safe / 60000);
  const secs = Math.floor((safe % 60000) / 1000);
  const cs = Math.floor((safe % 1000) / 10);
  return `[${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(cs).padStart(2, "0")}]`;
}

async function fetchLrcLib(
  hint: LyricsHint,
  signal?: AbortSignal,
): Promise<{ candidate: LyricsCandidate | null; instrumental: boolean }> {
  const artist = cleanArtist(hint.artist || "");
  const titleVariants = extractTitleVariants(hint.title || "", artist);
  if (titleVariants.length === 0) return { candidate: null, instrumental: false };

  const urls: string[] = [];
  for (const title of titleVariants) {
    if (artist) {
      urls.push(
        `https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}`,
      );
      urls.push(
        `https://lrclib.net/api/search?q=${encodeURIComponent(`${title} ${artist}`)}`,
      );
    }
    urls.push(`https://lrclib.net/api/search?q=${encodeURIComponent(title)}`);
  }

  const targetSec =
    hint.durationMs && hint.durationMs > 0 ? hint.durationMs / 1000 : null;
  let plainFallback: LrcLibItem | null = null;

  for (const url of urls.slice(0, 5)) {
    try {
      const res = await fetch(url, {
        signal,
        headers: { Accept: "application/json" },
      });
      if (!res.ok) continue;
      const items = (await res.json()) as LrcLibItem[];
      if (!Array.isArray(items) || items.length === 0) continue;

      let best: LrcLibItem | null = null;
      let bestScore = -Infinity;
      for (const item of items) {
        const hasSynced = Boolean(item.syncedLyrics?.trim());
        const hasPlain = Boolean(item.plainLyrics?.trim());
        if (!hasSynced && !hasPlain && !item.instrumental) continue;

        let score = hasSynced ? 100 : hasPlain ? 50 : 10;
        if (targetSec && typeof item.duration === "number") {
          const diff = Math.abs(item.duration - targetSec);
          if (diff <= 3) score += 35;
          else if (diff <= 8) score += 20;
          else if (diff <= 20) score += 5;
          else score -= 25;
        }
        const itemArtist = (item.artistName || "").toLowerCase();
        if (artist && itemArtist.includes(artist.toLowerCase())) {
          score += 25;
        }
        const itemTitle = (item.trackName || "").toLowerCase();
        if (titleVariants.some((t) => itemTitle === t.toLowerCase())) {
          score += 20;
        }
        if (score > bestScore) {
          bestScore = score;
          best = item;
        }
      }

      if (!best) continue;
      if (best.syncedLyrics?.trim()) {
        const content = best.syncedLyrics.trim();
        return {
          candidate: {
            provider: "lrclib",
            contentKind: "line_synced",
            syncLevel: "line_level",
            matchedTrack: {
              title: best.trackName || hint.title,
              artists: best.artistName ? [best.artistName] : [hint.artist],
              durationMs:
                typeof best.duration === "number"
                  ? Math.round(best.duration * 1000)
                  : hint.durationMs,
            },
            lyrics: { format: "lrc", content },
            syncHint: "line_synced",
            quality: {
              total: 95,
              match: 95,
              content: 95,
              sync: 95,
              source: 90,
              reasons: [],
            },
          },
          instrumental: false,
        };
      }
      if (best.plainLyrics?.trim() && !plainFallback) {
        plainFallback = best;
      } else if (best.instrumental && !plainFallback) {
        plainFallback = best;
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }

  if (plainFallback) {
    if (plainFallback.instrumental && !plainFallback.plainLyrics?.trim()) {
      return { candidate: null, instrumental: true };
    }
    const content = plainFallback.plainLyrics?.trim() || "";
    if (content) {
      return {
        candidate: {
          provider: "lrclib",
          contentKind: "plain",
          syncLevel: "plain",
          matchedTrack: {
            title: plainFallback.trackName || hint.title,
            artists: plainFallback.artistName
              ? [plainFallback.artistName]
              : [hint.artist],
            durationMs: hint.durationMs,
          },
          lyrics: { format: "plain", content },
          syncHint: "plain",
          quality: {
            total: 70,
            match: 90,
            content: 90,
            sync: 40,
            source: 85,
            reasons: [],
          },
        },
        instrumental: false,
      };
    }
  }

  return { candidate: null, instrumental: false };
}

/**
 * Tier 3: Fetch real millisecond-synced Thai/English subtitles directly from YouTube captionTracks!
 * Converts YouTube json3 timed captions into line-synced LRC so Thai MVs scroll in real time.
 */
async function fetchYoutubeTimedCaptions(
  videoId: string,
  hint: LyricsHint | undefined,
  signal?: AbortSignal,
): Promise<LyricsCandidate | null> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
  try {
    const playerRes = await fetch(
      "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
      {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/json",
          Origin: "https://www.youtube.com",
        },
        body: JSON.stringify({
          videoId,
          context: {
            client: {
              clientName: "IOS",
              clientVersion: "20.10.4",
              hl: "th",
              gl: "TH",
            },
          },
        }),
      },
    );
    if (!playerRes.ok) return null;
    const playerJson = (await playerRes.json()) as any;
    const tracks: any[] =
      playerJson?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    if (!Array.isArray(tracks) || tracks.length === 0) return null;

    // Prefer non-auto-generated Thai or English captions first, then any track
    const chosen =
      tracks.find((c) => c.languageCode?.startsWith("th") && c.kind !== "asr") ||
      tracks.find((c) => c.kind !== "asr") ||
      tracks.find((c) => c.languageCode?.startsWith("th")) ||
      tracks[0];
    const baseUrl: string | undefined = chosen?.baseUrl;
    if (!baseUrl) return null;

    const sep = baseUrl.includes("?") ? "&" : "?";
    const capRes = await fetch(`${baseUrl}${sep}fmt=json3`, { signal });
    if (!capRes.ok) return null;
    const capJson = (await capRes.json()) as {
      events?: { tStartMs?: number; segs?: { utf8?: string }[] }[];
    };
    const events = capJson?.events;
    if (!Array.isArray(events) || events.length === 0) return null;

    const lrcLines: string[] = [];
    for (const ev of events) {
      if (typeof ev.tStartMs !== "number" || !Array.isArray(ev.segs)) continue;
      const text = ev.segs
        .map((s) => s.utf8 || "")
        .join("")
        .replace(/\r?\n/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!text || text === "♪" || text === "[Music]" || text === "[เพลง]") continue;
      lrcLines.push(`${formatLrcTime(ev.tStartMs)} ${text}`);
    }
    if (lrcLines.length < 3) return null;

    return {
      provider: "ytcaptions",
      contentKind: "line_synced",
      syncLevel: "line_level",
      matchedTrack: {
        title: hint?.title,
        artists: hint?.artist ? [hint.artist] : undefined,
        durationMs: hint?.durationMs,
      },
      lyrics: {
        format: "lrc",
        content: lrcLines.join("\n"),
      },
      syncHint: "line_synced",
      quality: {
        total: 88,
        match: 95,
        content: 85,
        sync: 90,
        source: 85,
        reasons: [],
      },
    };
  } catch {
    return null;
  }
}

async function fetchYoutubeMusicLyrics(
  videoId: string,
  hint: LyricsHint | undefined,
  signal?: AbortSignal,
): Promise<LyricsCandidate | null> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
  try {
    const nextRes = await fetch(
      "https://music.youtube.com/youtubei/v1/next?prettyPrint=false",
      {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/json",
          Origin: "https://music.youtube.com",
          "X-YouTube-Client-Name": "67",
          "X-YouTube-Client-Version": "1.20260911.08.00",
        },
        body: JSON.stringify({
          videoId,
          context: {
            client: {
              clientName: "WEB_REMIX",
              clientVersion: "1.20260911.08.00",
              hl: "th",
              gl: "TH",
            },
          },
        }),
      },
    );
    if (!nextRes.ok) return null;
    const nextText = await nextRes.text();
    const lyricsId = nextText.match(/"browseId":"(MPLYt_[^"]+)"/)?.[1];
    if (!lyricsId) return null;

    const lyrRes = await fetch(
      "https://music.youtube.com/youtubei/v1/browse?prettyPrint=false",
      {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/json",
          Origin: "https://music.youtube.com",
          "X-YouTube-Client-Name": "67",
          "X-YouTube-Client-Version": "1.20260911.08.00",
        },
        body: JSON.stringify({
          browseId: lyricsId,
          context: {
            client: {
              clientName: "WEB_REMIX",
              clientVersion: "1.20260911.08.00",
              hl: "th",
              gl: "TH",
            },
          },
        }),
      },
    );
    if (!lyrRes.ok) return null;
    const lyrJson = (await lyrRes.json()) as any;
    const runs =
      lyrJson?.contents?.sectionListRenderer?.contents?.[0]
        ?.musicDescriptionShelfRenderer?.description?.runs;
    const text = Array.isArray(runs)
      ? runs.map((x: any) => x?.text || "").join("").trim()
      : "";
    if (!text) return null;

    return {
      provider: "ytmusic",
      contentKind: "plain",
      syncLevel: "plain",
      matchedTrack: {
        title: hint?.title,
        artists: hint?.artist ? [hint.artist] : undefined,
        durationMs: hint?.durationMs,
      },
      lyrics: {
        format: "plain",
        content: text,
      },
      syncHint: "plain",
      quality: {
        total: 65,
        match: 90,
        content: 80,
        sync: 30,
        source: 80,
        reasons: [],
      },
    };
  } catch {
    return null;
  }
}

async function resolveFallbackLyrics(
  id: string,
  hint: LyricsHint | undefined,
  signal?: AbortSignal,
): Promise<{ candidate: LyricsCandidate | null; instrumental: boolean }> {
  let resolvedHint = hint;
  if (!resolvedHint?.title) {
    try {
      const { clientCatalog } = await import("../clientCatalog");
      const track = await clientCatalog.getTrack(id);
      if (track?.title) {
        resolvedHint = {
          title: track.title,
          artist: track.artists?.[0]?.name || "",
          durationMs: track.durationMs ?? undefined,
        };
      }
    } catch {}
  }

  let plainBackup: LyricsCandidate | null = null;
  let wasInstrumental = false;

  if (resolvedHint?.title) {
    const lrc = await fetchLrcLib(resolvedHint, signal).catch(() => ({
      candidate: null,
      instrumental: false,
    }));
    if (lrc.candidate && lrc.candidate.syncLevel !== "plain") {
      return lrc;
    }
    if (lrc.candidate) plainBackup = lrc.candidate;
    if (lrc.instrumental) wasInstrumental = true;
  }

  // Tier 3: Real time-synced YouTube Captions (huge win for Thai MVs!)
  const ytCap = await fetchYoutubeTimedCaptions(id, resolvedHint, signal);
  if (ytCap) return { candidate: ytCap, instrumental: false };

  if (plainBackup) return { candidate: plainBackup, instrumental: false };

  // Tier 4: YouTube Music official plain lyrics
  const ytPlain = await fetchYoutubeMusicLyrics(id, resolvedHint, signal);
  if (ytPlain) return { candidate: ytPlain, instrumental: false };

  return { candidate: null, instrumental: wasInstrumental };
}

function hintQuery(hint: LyricsHint) {
  return {
    title: hint.title.trim(),
    artist: hint.artist.trim(),
    durationMs:
      hint.durationMs && hint.durationMs > 0
        ? String(Math.round(hint.durationMs))
        : undefined,
  };
}

async function connect(
  path: string,
  signal: AbortSignal | undefined,
  heldEtag: string | undefined,
): Promise<Response> {
  const signedHeaders = await signApiRequest("GET", path);
  const accessToken = await getValidAccessToken();
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), LYRICS_CONNECT_TIMEOUT_MS);
  try {
    return await fetch(`${getApiBaseUrl()}${path}`, {
      credentials: "include",
      signal: signal
        ? AbortSignal.any([signal, timeout.signal])
        : timeout.signal,
      headers: {
        Accept: "application/json, text/event-stream",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(heldEtag ? { "If-None-Match": heldEtag } : {}),
        ...signedHeaders,
      },
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    if (timeout.signal.aborted)
      throw new ApiError(0, "Lyrics request timed out.", "TIMEOUT_ERROR");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export const lyricsApi = {
  async searchLyrics(
    hint: LyricsHint,
    signal?: AbortSignal,
  ): Promise<LyricsSearchResult | null> {
    if (isLocalGuestSession(getAuthSession())) {
      const { candidate } = await fetchLrcLib(hint, signal);
      if (!candidate) return null;
      return { provider: candidate.provider, cached: false, candidate };
    }
    try {
      const answer = await call(
        "GET /v1/me/lyrics/search",
        { query: hintQuery(hint) },
        { signal },
      );
      return answer as unknown as LyricsSearchResult;
    } catch (err) {
      const { candidate } = await fetchLrcLib(hint, signal).catch(() => ({
        candidate: null,
      }));
      if (candidate) return { provider: candidate.provider, cached: false, candidate };
      if (
        err instanceof ApiError &&
        err.status === 404 &&
        err.code === "LYRICS_NOT_FOUND"
      ) {
        return null;
      }
      throw err;
    }
  },

  async reportLyrics(
    track: { id: string; title: string; artist: string; durationMs?: number },
    report: LyricsReport,
  ): Promise<void> {
    if (isLocalGuestSession(getAuthSession())) return;
    await call("PUT /v1/me/lyrics/reports/:id", {
      params: { id: track.id },
      body: {
        ...report,
        title: track.title.trim().slice(0, 300),
        artist: track.artist.trim().slice(0, 300),
        ...(track.durationMs && track.durationMs > 0
          ? { durationMs: Math.round(track.durationMs) }
          : {}),
      },
    });
  },

  async *streamLyrics(
    id: string,
    signal?: AbortSignal,
    hint?: LyricsHint,
    heldEtag?: string,
  ): AsyncGenerator<LyricsStreamEvent> {
    const query =
      hint?.title.trim() && hint.artist.trim() ? hintQuery(hint) : {};
    const { path } = buildRoute("GET /v1/tracks/:id/lyrics", {
      params: { id },
      query,
    });

    let foundPrimary = false;
    let primaryInstrumental = false;
    let primaryDoneEvent: LyricsStreamEvent | null = null;

    try {
      const res = await connect(path, signal, heldEtag);
      const date = res.headers?.get?.("date");
      if (date) syncServerTime(date);

      if (res.status === 304) {
        yield { type: "unchanged" };
        return;
      }
      if (res.ok && res.body) {
        const etag = res.headers.get("etag");
        if (etag) yield { type: "validator", etag };
        if (res.headers.get("content-type")?.includes("application/json")) {
          const ans = instrumentalAnswer(await res.json());
          if (ans.type === "done" && ans.instrumental) {
            primaryInstrumental = true;
          }
        } else {
          for await (const ev of readLyricsEvents(res.body)) {
            if (ev.type === "provider" && ev.status === "found") {
              foundPrimary = true;
              yield ev;
            } else if (ev.type === "done") {
              primaryDoneEvent = ev;
              if (ev.instrumental) primaryInstrumental = true;
            } else {
              yield ev;
            }
          }
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }

    if (foundPrimary) {
      yield primaryDoneEvent ?? { type: "done", cached: false };
      return;
    }

    const { candidate, instrumental } = await resolveFallbackLyrics(
      id,
      hint,
      signal,
    );
    if (candidate) {
      yield {
        type: "provider",
        provider: candidate.provider,
        status: "found",
        syncLevel: candidate.syncLevel,
        candidate,
      };
      yield {
        type: "done",
        cached: false,
        best: {
          provider: candidate.provider,
          quality: candidate.quality.total,
          syncLevel: candidate.syncLevel,
        },
      };
      return;
    }

    if (primaryInstrumental || instrumental) {
      yield { type: "done", cached: false, status: "not_found", instrumental: true };
      return;
    }
    yield { type: "done", cached: false, status: "not_found" };
  },
};
