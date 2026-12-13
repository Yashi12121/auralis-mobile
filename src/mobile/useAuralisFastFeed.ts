import { useEffect, useState } from "react";
import { clientCatalog } from "@/shared/api/clientCatalog";
import { toClientTrack } from "@/shared/api";
import type { PopularItem } from "@/features/home/hooks/usePopularTracks";
import type { Track } from "@/shared/types";

const CACHE_KEY = "auralis_fast_home_feed_v1";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export interface FastHomeFeedData {
  trendingTracks: PopularItem[];
  popularAlbums: PopularItem[];
  chillTracks: PopularItem[];
  allPlayableTracks: Track[];
  cachedAt: number;
}

function readCache(): FastHomeFeedData | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FastHomeFeedData;
    if (
      parsed &&
      Array.isArray(parsed.trendingTracks) &&
      parsed.trendingTracks.length > 0
    ) {
      return parsed;
    }
  } catch {}
  return null;
}

function writeCache(data: FastHomeFeedData): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch {}
}

async function fetchFastFeed(): Promise<FastHomeFeedData> {
  const [trendingRes, albumsRes, chillRes] = await Promise.allSettled([
    clientCatalog.search("top hits 2026 official audio", "track"),
    clientCatalog.search("popular music album 2026", "album"),
    clientCatalog.search("lofi chill synthwave beats", "track"),
  ]);

  const toTrackItems = (
    res: PromiseSettledResult<{ items: Array<Record<string, unknown>> }>,
  ): { items: PopularItem[]; tracks: Track[] } => {
    if (res.status !== "fulfilled") return { items: [], tracks: [] };
    const seen = new Set<string>();
    const items: PopularItem[] = [];
    const tracks: Track[] = [];
    for (const raw of res.value.items) {
      if (raw.type !== "track" || typeof raw.id !== "string") continue;
      if (seen.has(raw.id)) continue;
      seen.add(raw.id);
      const track = toClientTrack(raw as never);
      tracks.push(track);
      items.push({ type: "track", item: track, playCount: track.playCount ?? 0 });
      if (items.length >= 16) break;
    }
    return { items, tracks };
  };

  const toAlbumItems = (
    res: PromiseSettledResult<{ items: Array<Record<string, unknown>> }>,
  ): PopularItem[] => {
    if (res.status !== "fulfilled") return [];
    const seen = new Set<string>();
    const out: PopularItem[] = [];
    for (const raw of res.value.items) {
      if (raw.type !== "album" || typeof raw.id !== "string") continue;
      if (seen.has(raw.id)) continue;
      seen.add(raw.id);
      out.push({
        type: "album",
        item: {
          id: raw.id,
          title: String(raw.title ?? "Album"),
          artist: String(raw.artist ?? raw.artists ?? ""),
          coverUrl:
            typeof raw.coverUrl === "string"
              ? raw.coverUrl
              : ((raw.cover as { url?: string } | undefined)?.url ?? ""),
          totalTracks:
            typeof raw.totalTracks === "number" ? raw.totalTracks : 10,
          albumType:
            typeof raw.albumType === "string" ? raw.albumType : "Album",
        },
        playCount: 0,
      });
      if (out.length >= 14) break;
    }
    return out;
  };

  const trending = toTrackItems(trendingRes as never);
  const chill = toTrackItems(chillRes as never);
  const albums = toAlbumItems(albumsRes as never);

  const data: FastHomeFeedData = {
    trendingTracks: trending.items,
    popularAlbums: albums,
    chillTracks: chill.items,
    allPlayableTracks: [...trending.tracks, ...chill.tracks],
    cachedAt: Date.now(),
  };

  if (data.trendingTracks.length > 0 || data.popularAlbums.length > 0) {
    writeCache(data);
  }
  return data;
}

export function useAuralisFastFeed(enabled: boolean) {
  const [data, setData] = useState<FastHomeFeedData | null>(() =>
    enabled ? readCache() : null,
  );
  const [loading, setLoading] = useState<boolean>(
    () => enabled && readCache() === null,
  );

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const cached = readCache();
    if (cached) {
      setData(cached);
      setLoading(false);
      if (Date.now() - cached.cachedAt < CACHE_TTL_MS) {
        return;
      }
    } else {
      setLoading(true);
    }

    void fetchFastFeed()
      .then((fresh) => {
        if (!active) return;
        if (fresh.trendingTracks.length > 0 || fresh.popularAlbums.length > 0) {
          setData(fresh);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [enabled]);

  return { data, loading };
}
