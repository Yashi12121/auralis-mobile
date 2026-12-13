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
    .replace(/\s*[\(\[](?:feat\.?|ft\.?|official|video|audio|lyric|mv|remaster|live)[^\)\]]*[\)\]]/gi, "")
    .replace(/\s+-\s+(?:official|lyric|audio|remaster).*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanArtist(raw: string): string {
  return raw
    .split(/[,&×x]|feat\.|ft\./i)[0]
    ?.replace(/\s+-\s+topic$/i, "")
    .trim() || raw.trim();
}

async function fetchLrcLib(
  hint: LyricsHint,
  signal?: AbortSignal,
): Promise<{ candidate: LyricsCandidate | null; instrumental: boolean }> {
  const title = cleanTitle(hint.title || "");
  const artist = cleanArtist(hint.artist || "");
  if (!title) return { candidate: null, instrumental: false };

  const urls = [
    artist
      ? `https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}`
      : null,
    `https://lrclib.net/api/search?q=${encodeURIComponent(artist ? `${title} ${artist}` : title)}`,
    `https://lrclib.net/api/search?q=${encodeURIComponent(title)}`,
  ].filter((u): u is string => Boolean(u));

  const targetSec = hint.durationMs && hint.durationMs > 0 ? hint.durationMs / 1000 : null;

  for (const url of urls) {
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
          score += 20;
        }
        const itemTitle = (item.trackName || "").toLowerCase();
        if (itemTitle === title.toLowerCase()) {
          score += 15;
        }
        if (score > bestScore) {
          bestScore = score;
          best = item;
        }
      }

      if (!best) continue;
      if (best.instrumental && !best.syncedLyrics && !best.plainLyrics) {
        return { candidate: null, instrumental: true };
      }

      const synced = best.syncedLyrics?.trim();
      const plain = best.plainLyrics?.trim();
      const isSynced = Boolean(synced);
      const content = synced || plain || "";
      if (!content) continue;

      const candidate: LyricsCandidate = {
        provider: "lrclib",
        contentKind: isSynced ? "line_synced" : "plain",
        syncLevel: isSynced ? "line_level" : "plain",
        matchedTrack: {
          title: best.trackName || hint.title,
          artists: best.artistName ? [best.artistName] : [hint.artist],
          durationMs:
            typeof best.duration === "number"
              ? Math.round(best.duration * 1000)
              : hint.durationMs,
        },
        lyrics: {
          format: isSynced ? "lrc" : "plain",
          content,
        },
        syncHint: isSynced ? "line_synced" : "plain",
        quality: {
          total: isSynced ? 95 : 70,
          match: 95,
          content: 95,
          sync: isSynced ? 95 : 40,
          source: 90,
          reasons: [],
        },
      };
      return { candidate, instrumental: false };
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }
  return { candidate: null, instrumental: false };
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
              hl: "en",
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
              hl: "en",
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

  if (resolvedHint?.title) {
    const lrc = await fetchLrcLib(resolvedHint, signal).catch(() => ({
      candidate: null,
      instrumental: false,
    }));
    if (lrc.candidate) return lrc;
    const yt = await fetchYoutubeMusicLyrics(id, resolvedHint, signal);
    if (yt) return { candidate: yt, instrumental: false };
    return lrc;
  }

  const yt = await fetchYoutubeMusicLyrics(id, resolvedHint, signal);
  return { candidate: yt, instrumental: false };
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

    // Fallback Tier 2 (LRCLIB synced LRC) & Tier 3 (YouTube Music official lyrics)
    const { candidate, instrumental } = await resolveFallbackLyrics(id, hint, signal);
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
