import { useEffect, useState } from "react";
import type { PopularItem } from "@/features/home/hooks/usePopularTracks";
import type { Track } from "@/shared/types";

const CACHE_KEY = "auralis_hits_feed_v3";
const CACHE_TTL_MS = 2 * 60 * 60 * 1000;

export interface FastHomeFeedData {
  popularHits: PopularItem[];
  popularAlbums: PopularItem[];
  thailandTopHits: PopularItem[];
  allPlayableTracks: Track[];
  cachedAt: number;
}

function makeHitTrack(
  id: string,
  title: string,
  artist: string,
  coverUrl: string,
): Track {
  return {
    id,
    title,
    artists: artist,
    artistList: [{ id: "", name: artist }],
    coverUrl,
    durationMs: 0,
  } as Track;
}

// Verified official YouTube Music hit songs (zero AI slop, 544x544 official album art)
export const CURATED_HIT_TRACKS: Track[] = [
  makeHitTrack(
    "p9OtySpRRL8",
    "Sweet Boy",
    "Malcolm Todd",
    "https://yt3.googleusercontent.com/nuo8qnhFJcJQMWukF_PgKz7seJtHnE6uUQtk6VqVrT_tT2XCYa3IsJAI2Wjmt1kl9hpSSw4pvqwV8Rgp=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "KRU-6509ZiI",
    "Chest Pain (I Love)",
    "Malcolm Todd",
    "https://yt3.googleusercontent.com/_dB4u4hL6GJr6rsIkTEVQnq9h1G1vv4SBuuqye4qrOSFxWHzS7nbKJOMjsLWPOUgG5bdpQxIF_sQfVQGZQ=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "DlFXDl_ROAM",
    "Die With A Smile",
    "Lady Gaga & Bruno Mars",
    "https://yt3.googleusercontent.com/RFK4wHeGqwI3DndbARbRJB21IC0TcmqnrlyjxYK7T-nC8wlIVbfxNaCIFKNvSpchDKmYyVLe1RN36w=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "WKZO-CWeOVA",
    "BIRDS OF A FEATHER",
    "Billie Eilish",
    "https://yt3.googleusercontent.com/mXJjWX4E6Gpr03CUYl18PdVXlczmoL2Tm-LEBGafIr_8smlHnl8AHniJu0_7Y80e-aeloJxcryQQx0ZJ=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "a4O-abCXsfA",
    "Timeless",
    "The Weeknd & Playboi Carti",
    "https://yt3.googleusercontent.com/9ds8ikP1c3pkqRFeztLdUu5w3wUZrhYD2U9pUM5eStacumTocYtHieEGcAKQo5CsBvSB_m4bVCUAs_eXJA=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "XVveECQmiAk",
    "luther",
    "Kendrick Lamar & SZA",
    "https://yt3.googleusercontent.com/nUcE0cU6y5BsIa_fpzqSMSc4qCpHoLxeWb6Co2xfMQOLO3ZTctzNopp8d35VyCPSWb0Z1I_1bxTTyyo=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "M7R7-qnTsFw",
    "seasons",
    "wave to earth",
    "https://yt3.googleusercontent.com/lCsI8BBfZIGPd_blg-eP_aT4Ryw8VlTp7xMz9ggfhWkB0iyMSf8xI6wclpIDs9mc3Mt31tYHR5k5JHo=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "h8DeZSB2o-c",
    "From The Start",
    "Laufey",
    "https://yt3.googleusercontent.com/eJ3BhkvN3MmLZt95bBLG-aqGdUvoA1F_AWIyPOpUx69Rv_WsGlQMOHWSHMD48MppwWppHpQWwjIR2LTA=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "mEveOIoiHg4",
    "Here With Me",
    "d4vd",
    "https://yt3.googleusercontent.com/efazDqGyYDXjfFhb2SCgaAMkQxH9o1L1aCaW1OdsT9PsfcQsRMsEp9tXiWH0dkx-Kf8FMp67pFJzr_FVSg=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "nx6EPle_ZrE",
    "Glimpse of Us",
    "Joji",
    "https://yt3.googleusercontent.com/pZ43b7bq9rF67t8z7tKO0zmEv248WjZz4mwnTzm5WLMYYteRLPXyOGJq6VpkUTVAVUMoMY8bUswzP4yq=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "W9qGMTNnyfc",
    "LIMBO",
    "keshi",
    "https://yt3.googleusercontent.com/lV3RPEjaE6cHOzbHTx1ykEh7BhvXjDdEHxZHh6DZKdX_z8N1V_sZ1_Xe68hqEC8tFcPAE4UyM_M3l5I=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "zNhtz0Lygik",
    "Best Part (feat. H.E.R.)",
    "Daniel Caesar",
    "https://yt3.googleusercontent.com/UG-TOebohrsQ4y04qCjYcfqF9AsMuKD2QWg57ZaVasCP6YJOqd_3KDQf4nKhTe3VIlNE9HNYRXszJ3xSlA=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "9cHbvRUALrc",
    "Pink + White",
    "Frank Ocean",
    "https://yt3.googleusercontent.com/TWBi2M7D8gIwoo3NmhGfoVKI-PuzDunLVYpmLCbeP8Uw2YWpnjttlxmVvpVaO8uSjmLPjHgy6iGXxlPF=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "EZE62LpaqHg",
    "See You Again (feat. Kali Uchis)",
    "Tyler, The Creator",
    "https://yt3.googleusercontent.com/SSCyQ5wOePg3hVVSHc8AzdIgXZmTXN6mtn0EC7LmCftm8eNRMqA3cpOXnhgPaVe12loh0LFW8QKJY0zV=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "kIft-LUHHVA",
    "Espresso",
    "Sabrina Carpenter",
    "https://yt3.googleusercontent.com/bTWlZSenrOAYgH4r6NAzyDraWQR_wLl3OuRexJ_8h3NZUVHEilRSzUmKNa9YMOFSVcF0YtOuzKdXrt2UHg=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "DiTd771WumE",
    "APT.",
    "ROSÉ & Bruno Mars",
    "https://yt3.googleusercontent.com/-MtYkhdYuOvj8YWHA4afh-OUYMYHNpBpkk047QgGAxLJMLE570Pj0-LQjA2PW1ltedqTusKOjzXvuS8=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "ZqSlV5LmrTg",
    "Snooze",
    "SZA",
    "https://yt3.googleusercontent.com/o3i9-dA34xDjbw1hz4nhJO6LA6V4-ZYjs_kh7aUA0sq1pieJejt_Hnor-Rxl77GA1ugAFqxcmEUwy3c=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "3_g2un5M350",
    "Starboy (feat. Daft Punk)",
    "The Weeknd",
    "https://yt3.googleusercontent.com/dcxXIIlest09vnvKznWM9VWQXu1EL7lKxBzXGzwgmVjmMNBm1dEWT_0qn1xrEZYyKF_qRE1TLq8P_JY_mQ=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "HaZRGYd9mh4",
    "lowkey",
    "NIKI",
    "https://yt3.googleusercontent.com/CryP327g2DzOw9rpj-7Kc60PuQSmgmStIUPxYFa3CgZSV1z_57_tb9iXZ1hM2yJbcgidIlgOtsD0aIU=w544-h544-l90-rj",
  ),
  makeHitTrack(
    "1E2ihUl6ed4",
    "Bad Habit",
    "Steve Lacy",
    "https://yt3.googleusercontent.com/eER6gNJ-DclDDjMZ7AKMfwe4yXO3HooUupGgHYTGn_Adqd7xlO8vDopNR5HOHZFxy4cCyljG7llCZHI=w544-h544-l90-rj",
  ),
];

const CURATED_POPULAR_ALBUMS: PopularItem[] = [
  {
    type: "album",
    item: {
      id: "MPREb_4RjNy3EUid9",
      title: "Sweet Boy",
      artist: "Malcolm Todd",
      coverUrl:
        "https://yt3.googleusercontent.com/sm9gz2XQFzc-Gp7qsQzIJGuIsowoyVI43ki4048evRTzCi8IN2FcTyv42YttCDRH-93amTRkG05hqnOK=w544-h544-l90-rj",
      totalTracks: 16,
      albumType: "Album",
    },
    playCount: 0,
  },
  {
    type: "album",
    item: {
      id: "MPREb_Wp9Aj8HpTsB",
      title: "HIT ME HARD AND SOFT",
      artist: "Billie Eilish",
      coverUrl:
        "https://yt3.googleusercontent.com/mXJjWX4E6Gpr03CUYl18PdVXlczmoL2Tm-LEBGafIr_8smlHnl8AHniJu0_7Y80e-aeloJxcryQQx0ZJ=w544-h544-l90-rj",
      totalTracks: 10,
      albumType: "Album",
    },
    playCount: 0,
  },
  {
    type: "album",
    item: {
      id: "MPREb_5ruOkUYLVZL",
      title: "SOS",
      artist: "SZA",
      coverUrl:
        "https://yt3.googleusercontent.com/o3i9-dA34xDjbw1hz4nhJO6LA6V4-ZYjs_kh7aUA0sq1pieJejt_Hnor-Rxl77GA1ugAFqxcmEUwy3c=w544-h544-l90-rj",
      totalTracks: 23,
      albumType: "Album",
    },
    playCount: 0,
  },
  {
    type: "album",
    item: {
      id: "MPREb_or9GipYFiAw",
      title: "Blonde",
      artist: "Frank Ocean",
      coverUrl:
        "https://yt3.googleusercontent.com/TWBi2M7D8gIwoo3NmhGfoVKI-PuzDunLVYpmLCbeP8Uw2YWpnjttlxmVvpVaO8uSjmLPjHgy6iGXxlPF=w544-h544-l90-rj",
      totalTracks: 17,
      albumType: "Album",
    },
    playCount: 0,
  },
  {
    type: "album",
    item: {
      id: "MPREb_TDKJNChbDy4",
      title: "IGOR",
      artist: "Tyler, The Creator",
      coverUrl:
        "https://yt3.googleusercontent.com/_c4JMCiDeaC2RRfShXddOuIV_A7oCL4m1R6-YK-3TDlsYgNQTXwxV0f-TTJrsO1StMt07qW3O6XNPSNt=w544-h544-l90-rj",
      totalTracks: 12,
      albumType: "Album",
    },
    playCount: 0,
  },
  {
    type: "album",
    item: {
      id: "MPREb_R7HBcV9MBEN",
      title: "0.1 flaws and all.",
      artist: "wave to earth",
      coverUrl:
        "https://yt3.googleusercontent.com/2mury2M8C0O78UToKqLbnvznoCrIm-BzeDV3lWdtartCjqXYyPu-0Y1KBWULMQfkHI1QBiSRHSu3N74=w544-h544-l90-rj",
      totalTracks: 14,
      albumType: "Album",
    },
    playCount: 0,
  },
  {
    type: "album",
    item: {
      id: "MPREb_oaeWh3ahKZ1",
      title: "Bewitched",
      artist: "Laufey",
      coverUrl:
        "https://yt3.googleusercontent.com/eJ3BhkvN3MmLZt95bBLG-aqGdUvoA1F_AWIyPOpUx69Rv_WsGlQMOHWSHMD48MppwWppHpQWwjIR2LTA=w544-h544-l90-rj",
      totalTracks: 14,
      albumType: "Album",
    },
    playCount: 0,
  },
  {
    type: "album",
    item: {
      id: "MPREb_wCND3crJyDP",
      title: "GNX",
      artist: "Kendrick Lamar",
      coverUrl:
        "https://yt3.googleusercontent.com/nUcE0cU6y5BsIa_fpzqSMSc4qCpHoLxeWb6Co2xfMQOLO3ZTctzNopp8d35VyCPSWb0Z1I_1bxTTyyo=w544-h544-l90-rj",
      totalTracks: 12,
      albumType: "Album",
    },
    playCount: 0,
  },
  {
    type: "album",
    item: {
      id: "MPREb_TH6Wut5eTMQ",
      title: "After Hours",
      artist: "The Weeknd",
      coverUrl:
        "https://yt3.googleusercontent.com/JDKz3Anlyo49xBhFcFx13QD_Tk4-kqdiYTo15gtkL93nE8biWyZ7o0BPyW6RnXVxcXaJ5DgU5nJ_0NjJ=w544-h544-l90-rj",
      totalTracks: 14,
      albumType: "Album",
    },
    playCount: 0,
  },
  {
    type: "album",
    item: {
      id: "MPREb_fSLO5ySFTkl",
      title: "Freudian",
      artist: "Daniel Caesar",
      coverUrl:
        "https://yt3.googleusercontent.com/UG-TOebohrsQ4y04qCjYcfqF9AsMuKD2QWg57ZaVasCP6YJOqd_3KDQf4nKhTe3VIlNE9HNYRXszJ3xSlA=w544-h544-l90-rj",
      totalTracks: 10,
      albumType: "Album",
    },
    playCount: 0,
  },
  {
    type: "album",
    item: {
      id: "MPREb_cyHcIte7au5",
      title: "GABRIEL",
      artist: "keshi",
      coverUrl:
        "https://yt3.googleusercontent.com/lV3RPEjaE6cHOzbHTx1ykEh7BhvXjDdEHxZHh6DZKdX_z8N1V_sZ1_Xe68hqEC8tFcPAE4UyM_M3l5I=w544-h544-l90-rj",
      totalTracks: 12,
      albumType: "Album",
    },
    playCount: 0,
  },
  {
    type: "album",
    item: {
      id: "MPREb_FN2r5jrFXVm",
      title: "Short n' Sweet",
      artist: "Sabrina Carpenter",
      coverUrl:
        "https://yt3.googleusercontent.com/bTWlZSenrOAYgH4r6NAzyDraWQR_wLl3OuRexJ_8h3NZUVHEilRSzUmKNa9YMOFSVcF0YtOuzKdXrt2UHg=w544-h544-l90-rj",
      totalTracks: 12,
      albumType: "Album",
    },
    playCount: 0,
  },
];

function initialCuratedFeed(): FastHomeFeedData {
  return {
    popularHits: CURATED_HIT_TRACKS.map((track) => ({
      type: "track" as const,
      item: track,
      playCount: 0,
    })),
    popularAlbums: CURATED_POPULAR_ALBUMS,
    thailandTopHits: [],
    allPlayableTracks: CURATED_HIT_TRACKS,
    cachedAt: 0,
  };
}

function readCache(): FastHomeFeedData | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FastHomeFeedData;
    if (parsed && Array.isArray(parsed.popularHits) && parsed.popularHits.length > 0) {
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

function upscaleCover(url: string): string {
  if (!url) return "";
  return url
    .replace(/=w\d+-h\d+[^&]*/i, "=w544-h544-l90-rj")
    .replace(/=s\d+[^&]*/i, "=s544");
}

async function fetchLiveThailandTopHits(): Promise<Track[]> {
  const res = await fetch(
    "https://music.youtube.com/youtubei/v1/browse?prettyPrint=false",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Origin: "https://music.youtube.com",
        Referer: "https://music.youtube.com/",
        "X-YouTube-Client-Name": "67",
        "X-YouTube-Client-Version": "1.20260911.08.00",
      },
      body: JSON.stringify({
        browseId: "VLPL4fGSI1pDJn5J-6eohuDgVr8lTdRpcVQo",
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
  if (!res.ok) return [];
  const root = await res.json();
  const seen = new Set<string>();
  const tracks: Track[] = [];

  function walk(node: unknown): void {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    const obj = node as Record<string, any>;
    if (obj.musicResponsiveListItemRenderer) {
      const r = obj.musicResponsiveListItemRenderer;
      const vid: string | undefined =
        r.playlistItemData?.videoId ||
        r.overlay?.musicItemThumbnailOverlayRenderer?.content
          ?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint
          ?.videoId;
      const cols: any[] = Array.isArray(r.flexColumns) ? r.flexColumns : [];
      const title: string =
        cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs
          ?.map((x: any) => x?.text || "")
          .join("")
          .trim() || "";
      const artist: string =
        cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs
          ?.map((x: any) => x?.text || "")
          .join("")
          .split(" • ")[0]
          ?.trim() || "Artist";
      const thumbs: any[] =
        r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
      const cover: string = thumbs[thumbs.length - 1]?.url || "";
      if (vid && title && cover && !seen.has(vid)) {
        seen.add(vid);
        tracks.push(makeHitTrack(vid, title, artist, upscaleCover(cover)));
      }
    }
    for (const v of Object.values(obj)) walk(v);
  }
  walk(root);
  return tracks.slice(0, 20);
}

export function useAuralisFastFeed(enabled: boolean) {
  const [data, setData] = useState<FastHomeFeedData>(() => {
    const cached = enabled ? readCache() : null;
    return cached ?? initialCuratedFeed();
  });

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const cached = readCache();
    if (cached && cached.thailandTopHits.length > 0 && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
      setData(cached);
      return;
    }

    void fetchLiveThailandTopHits()
      .then((thTracks) => {
        if (!active) return;
        const fresh: FastHomeFeedData = {
          popularHits: CURATED_HIT_TRACKS.map((track) => ({
            type: "track",
            item: track,
            playCount: 0,
          })),
          popularAlbums: CURATED_POPULAR_ALBUMS,
          thailandTopHits: thTracks.map((track) => ({
            type: "track",
            item: track,
            playCount: 0,
          })),
          allPlayableTracks: [...CURATED_HIT_TRACKS, ...thTracks],
          cachedAt: Date.now(),
        };
        setData(fresh);
        if (thTracks.length > 0) writeCache(fresh);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [enabled]);

  return { data, loading: false };
}
