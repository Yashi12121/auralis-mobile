import { getAuthSession, isLocalGuestSession } from "./auth-session";
import { ApiError } from "./apiError";
import {
  hasGoogleCloudSync,
  pullGoogleDriveState,
  pushGoogleDriveState,
} from "./googleDriveSync";
import type { RequestInput } from "./http/executeRequest";
import type {
  AddItemsResult,
  HistoryItem,
  HiddenItem,
  LikedTrack,
  Playlist,
  PlaylistDetails,
  PlaylistItem,
  SavedArtist,
  SavedCollection,
  Track as ContractTrack,
} from "@/shared/contracts/api.generated";

const ACCOUNT_STORAGE_PREFIX = "auralis_account_data_v1:";
const SYNC_URL_KEY = "auralis_sync_server_url";
const AUTH_SERVER_URL_KEY = "auralis_own_auth_server_url";

export interface StoredUserPlaylist {
  playlist: Playlist;
  items: PlaylistItem[];
}

export interface AuralisAccountState {
  updatedAt: number;
  likedTracks: LikedTrack[];
  deletedLikeIds: Record<string, number>;
  playlists: StoredUserPlaylist[];
  deletedPlaylistIds: Record<string, number>;
  savedAlbums: SavedCollection[];
  savedArtists: SavedArtist[];
  savedPlaylists: SavedCollection[];
  deletedSavedKeys: Record<string, number>;
  history: HistoryItem[];
  hidden: HiddenItem[];
  profile: {
    displayName: string | null;
    bio: string | null;
  };
}

function emptyState(): AuralisAccountState {
  return {
    updatedAt: 0,
    likedTracks: [],
    deletedLikeIds: {},
    playlists: [],
    deletedPlaylistIds: {},
    savedAlbums: [],
    savedArtists: [],
    savedPlaylists: [],
    deletedSavedKeys: {},
    history: [],
    hidden: [],
    profile: { displayName: null, bio: null },
  };
}

function currentAccountKey(): string {
  const user = getAuthSession()?.user;
  const email = user?.email?.trim().toLowerCase();
  if (email) return email;
  const id = user?.id?.trim().toLowerCase();
  return id || "default@auralis.local";
}

function storageKey(accountKey: string): string {
  return `${ACCOUNT_STORAGE_PREFIX}${accountKey}`;
}

export function loadAccountState(accountKey = currentAccountKey()): AuralisAccountState {
  if (typeof window === "undefined") return emptyState();
  try {
    const raw = localStorage.getItem(storageKey(accountKey));
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as Partial<AuralisAccountState>;
    return {
      ...emptyState(),
      ...parsed,
      likedTracks: Array.isArray(parsed.likedTracks) ? parsed.likedTracks : [],
      deletedLikeIds: parsed.deletedLikeIds ?? {},
      playlists: Array.isArray(parsed.playlists) ? parsed.playlists : [],
      deletedPlaylistIds: parsed.deletedPlaylistIds ?? {},
      savedAlbums: Array.isArray(parsed.savedAlbums) ? parsed.savedAlbums : [],
      savedArtists: Array.isArray(parsed.savedArtists) ? parsed.savedArtists : [],
      savedPlaylists: Array.isArray(parsed.savedPlaylists) ? parsed.savedPlaylists : [],
      deletedSavedKeys: parsed.deletedSavedKeys ?? {},
      history: Array.isArray(parsed.history) ? parsed.history : [],
      hidden: Array.isArray(parsed.hidden) ? parsed.hidden : [],
      profile: {
        displayName: parsed.profile?.displayName ?? null,
        bio: parsed.profile?.bio ?? null,
      },
    };
  } catch {
    return emptyState();
  }
}

function saveAccountState(
  state: AuralisAccountState,
  accountKey = currentAccountKey(),
  schedulePush = true,
): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(storageKey(accountKey), JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
  if (schedulePush) {
    scheduleSyncPush();
  }
}

export function getSyncServerUrl(): string {
  if (typeof window === "undefined") return "";
  const direct = localStorage.getItem(SYNC_URL_KEY)?.trim();
  if (direct) return direct.replace(/\/+$/, "");
  const auth = localStorage.getItem(AUTH_SERVER_URL_KEY)?.trim();
  if (auth) return auth.replace(/\/+$/, "");
  const envUrl = (import.meta.env.VITE_AUTH_SERVER_URL as string | undefined)?.trim();
  return envUrl ? envUrl.replace(/\/+$/, "") : "";
}

export function setSyncServerUrl(url: string): void {
  if (typeof window === "undefined") return;
  const cleaned = url.trim().replace(/\/+$/, "");
  if (cleaned) localStorage.setItem(SYNC_URL_KEY, cleaned);
  else localStorage.removeItem(SYNC_URL_KEY);
}

function parseIsoMs(iso: string | undefined): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

export function mergeAccountStates(
  local: AuralisAccountState,
  remote: AuralisAccountState,
): AuralisAccountState {
  // 1. Deleted tombstones (keep latest timestamp)
  const deletedLikeIds: Record<string, number> = { ...local.deletedLikeIds };
  for (const [id, ts] of Object.entries(remote.deletedLikeIds ?? {})) {
    if (!deletedLikeIds[id] || ts > deletedLikeIds[id]) deletedLikeIds[id] = ts;
  }

  const deletedPlaylistIds: Record<string, number> = { ...local.deletedPlaylistIds };
  for (const [id, ts] of Object.entries(remote.deletedPlaylistIds ?? {})) {
    if (!deletedPlaylistIds[id] || ts > deletedPlaylistIds[id]) deletedPlaylistIds[id] = ts;
  }

  const deletedSavedKeys: Record<string, number> = { ...local.deletedSavedKeys };
  for (const [k, ts] of Object.entries(remote.deletedSavedKeys ?? {})) {
    if (!deletedSavedKeys[k] || ts > deletedSavedKeys[k]) deletedSavedKeys[k] = ts;
  }

  // 2. Liked tracks
  const likeMap = new Map<string, LikedTrack>();
  for (const item of [...(remote.likedTracks ?? []), ...local.likedTracks]) {
    if (!item?.track?.id) continue;
    const likedMs = parseIsoMs(item.likedAt);
    const delMs = deletedLikeIds[item.track.id] ?? 0;
    if (delMs > likedMs) continue;
    const prev = likeMap.get(item.track.id);
    if (!prev || likedMs >= parseIsoMs(prev.likedAt)) {
      likeMap.set(item.track.id, item);
    }
  }
  const likedTracks = [...likeMap.values()].sort(
    (a, b) => parseIsoMs(b.likedAt) - parseIsoMs(a.likedAt),
  );

  // 3. Playlists
  const plMap = new Map<string, StoredUserPlaylist>();
  for (const entry of [...(remote.playlists ?? []), ...local.playlists]) {
    const id = entry?.playlist?.id;
    if (!id) continue;
    const updMs = parseIsoMs(entry.playlist.updatedAt);
    const delMs = deletedPlaylistIds[id] ?? 0;
    if (delMs > updMs) continue;
    const prev = plMap.get(id);
    if (
      !prev ||
      entry.playlist.revision > prev.playlist.revision ||
      (entry.playlist.revision === prev.playlist.revision &&
        updMs >= parseIsoMs(prev.playlist.updatedAt))
    ) {
      plMap.set(id, entry);
    }
  }
  const playlists = [...plMap.values()].sort(
    (a, b) => parseIsoMs(b.playlist.updatedAt) - parseIsoMs(a.playlist.updatedAt),
  );

  // 4. Saved collections helper
  const mergeSaved = <T extends { id: string; savedAt: string }>(
    prefix: string,
    a: T[],
    b: T[],
  ): T[] => {
    const map = new Map<string, T>();
    for (const item of [...b, ...a]) {
      if (!item?.id) continue;
      const savedMs = parseIsoMs(item.savedAt);
      const delMs = deletedSavedKeys[`${prefix}:${item.id}`] ?? 0;
      if (delMs > savedMs) continue;
      const prev = map.get(item.id);
      if (!prev || savedMs >= parseIsoMs(prev.savedAt)) {
        map.set(item.id, item);
      }
    }
    return [...map.values()].sort(
      (x, y) => parseIsoMs(y.savedAt) - parseIsoMs(x.savedAt),
    );
  };

  const savedAlbums = mergeSaved("albums", local.savedAlbums, remote.savedAlbums ?? []);
  const savedArtists = mergeSaved("artists", local.savedArtists, remote.savedArtists ?? []);
  const savedPlaylists = mergeSaved(
    "playlists",
    local.savedPlaylists,
    remote.savedPlaylists ?? [],
  );

  // 5. History (dedup by id, newest first, cap 200)
  const histMap = new Map<string, HistoryItem>();
  for (const item of [...(remote.history ?? []), ...local.history]) {
    if (!item?.id) continue;
    if (!histMap.has(item.id)) histMap.set(item.id, item);
  }
  const history = [...histMap.values()]
    .sort((a, b) => parseIsoMs(b.listenedAt) - parseIsoMs(a.listenedAt))
    .slice(0, 200);

  // 6. Hidden
  const hidMap = new Map<string, HiddenItem>();
  for (const item of [...(remote.hidden ?? []), ...local.hidden]) {
    if (!item?.id) continue;
    hidMap.set(item.id, item);
  }

  const profile =
    (remote.updatedAt ?? 0) > local.updatedAt
      ? { ...local.profile, ...remote.profile }
      : { ...remote.profile, ...local.profile };

  return {
    updatedAt: Math.max(local.updatedAt, remote.updatedAt ?? 0, Date.now()),
    likedTracks,
    deletedLikeIds,
    playlists,
    deletedPlaylistIds,
    savedAlbums,
    savedArtists,
    savedPlaylists,
    deletedSavedKeys,
    history,
    hidden: [...hidMap.values()],
    profile,
  };
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight: Promise<{ ok: boolean; via?: string; error?: string }> | null = null;
let cachedDriveFileId: string | null = null;

function hasAnySyncTransport(): boolean {
  return hasGoogleCloudSync(currentAccountKey()) || Boolean(getSyncServerUrl());
}

function scheduleSyncPush(): void {
  if (typeof window === "undefined") return;
  if (!hasAnySyncTransport()) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void syncAccountNow();
  }, 1100);
}

export async function syncAccountNow(): Promise<{
  ok: boolean;
  via?: string;
  error?: string;
}> {
  if (!isLocalGuestSession(getAuthSession())) {
    return { ok: false, error: "Not signed into an Auralis account" };
  }
  const account = currentAccountKey();
  const useGoogle = hasGoogleCloudSync(account);
  const baseUrl = getSyncServerUrl();
  if (!useGoogle && !baseUrl) {
    return { ok: false, error: "Sign in with Google to enable automatic cloud sync" };
  }
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    try {
      let merged = loadAccountState(account);
      let via: string | undefined;
      let lastError: string | undefined;

      // 1. Primary: Zero-config Google Drive Cloud Sync (appDataFolder)
      if (useGoogle) {
        const pulled = await pullGoogleDriveState<AuralisAccountState>(account);
        if (pulled.ok) {
          cachedDriveFileId = pulled.fileId ?? cachedDriveFileId;
          if (pulled.state) {
            merged = mergeAccountStates(merged, pulled.state);
            saveAccountState(merged, account, false);
          }
          const pushed = await pushGoogleDriveState(
            account,
            cachedDriveFileId,
            merged,
          );
          if (pushed.ok) {
            cachedDriveFileId = pushed.fileId ?? cachedDriveFileId;
            via = "Google Cloud";
          } else {
            lastError = pushed.error;
          }
        } else {
          lastError = pulled.error;
        }
      }

      // 2. Secondary: Custom Sync Server / PC LAN Host (if configured)
      if (baseUrl) {
        try {
          const pullRes = await fetch(
            `${baseUrl}/v1/sync/state?account=${encodeURIComponent(account)}`,
            { method: "GET", headers: { Accept: "application/json" } },
          );
          if (pullRes.ok) {
            const body = (await pullRes.json().catch(() => null)) as {
              state?: AuralisAccountState | null;
            } | null;
            if (body?.state) {
              merged = mergeAccountStates(merged, body.state);
              saveAccountState(merged, account, false);
            }
          }
          const pushRes = await fetch(`${baseUrl}/v1/sync/state`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ account, state: merged }),
          });
          if (pushRes.ok && !via) {
            via = "Sync Server";
          } else if (!pushRes.ok && !via) {
            lastError = `Sync server HTTP ${pushRes.status}`;
          }
        } catch (err) {
          if (!via) {
            lastError = err instanceof Error ? err.message : "Sync server unreachable";
          }
        }
      }

      if (via) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("auralis:account-synced"));
        }
        return { ok: true, via };
      }
      return { ok: false, error: lastError || "Sync failed" };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Sync failed",
      };
    } finally {
      syncInFlight = null;
    }
  })();

  return syncInFlight;
}

if (typeof window !== "undefined") {
  window.addEventListener("auth:changed", () => {
    cachedDriveFileId = null;
    if (isLocalGuestSession(getAuthSession()) && hasAnySyncTransport()) {
      void syncAccountNow();
    }
  });
  window.addEventListener("focus", () => {
    if (isLocalGuestSession(getAuthSession()) && hasAnySyncTransport()) {
      void syncAccountNow();
    }
  });
  window.setInterval(() => {
    if (isLocalGuestSession(getAuthSession()) && hasAnySyncTransport()) {
      void syncAccountNow();
    }
  }, 120_000);
}

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function makeContractTrackFallback(id: string): ContractTrack {
  return {
    id,
    title: id,
    artists: [{ id: null, name: "Unknown Artist" }],
    durationMs: null,
  };
}

function recomputePlaylist(entry: StoredUserPlaylist): Playlist {
  const covers: string[] = [];
  let durationMs = 0;
  for (const item of entry.items) {
    durationMs += item.track.durationMs ?? 0;
    const url = item.track.cover?.url;
    if (url && covers.length < 4 && !covers.includes(url)) {
      covers.push(url);
    }
  }
  entry.playlist = {
    ...entry.playlist,
    trackCount: entry.items.length,
    durationMs,
    coverUrls: covers,
    updatedAt: new Date().toISOString(),
  };
  return entry.playlist;
}

function parseJsonBody(raw: string | undefined): Record<string, any> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, any>;
  } catch {
    return {};
  }
}

async function resolveContractTrack(
  id: string,
  hint?: ContractTrack,
): Promise<ContractTrack> {
  if (hint && hint.id && hint.title) return hint;
  try {
    const { clientCatalog } = await import("./clientCatalog");
    const details = await clientCatalog.getTrack(id);
    if (details && details.id) {
      return {
        id: details.id,
        title: details.title,
        artists: details.artists,
        ...(details.album ? { album: details.album } : {}),
        durationMs: details.durationMs ?? null,
        cover: details.cover,
        explicit: details.explicit,
      };
    }
  } catch {
    // fallback below
  }
  return hint ?? makeContractTrackFallback(id);
}

export async function handleAuralisLocalApiRequest(
  input: RequestInput,
): Promise<{ handled: true; data: unknown } | { handled: false }> {
  const session = getAuthSession();
  if (!isLocalGuestSession(session)) {
    return { handled: false };
  }

  const method = input.method.toUpperCase();
  const [pathname, queryStr = ""] = input.path.split("?");
  const query = new URLSearchParams(queryStr);
  const body = parseJsonBody(input.body);
  const user = session!.user;

  // 1. Auth / current user
  if (method === "GET" && pathname === "/v1/me") {
    return { handled: true, data: user };
  }

  // 2. Profile endpoints
  if (pathname === "/v1/me/profile") {
    const state = loadAccountState();
    if (method === "PATCH") {
      if (typeof body.displayName === "string") state.profile.displayName = body.displayName;
      if (typeof body.bio === "string" || body.bio === null) state.profile.bio = body.bio;
      state.updatedAt = Date.now();
      saveAccountState(state);
    }
    return {
      handled: true,
      data: {
        revision: 1,
        layout: { columns: [[], []], hidden: [[]] },
        activity: { listeningHistory: true },
        identity: {
          displayName: state.profile.displayName ?? user.displayName ?? user.username ?? "Auralis User",
          bio: state.profile.bio ?? null,
          nameFont: null,
          telegramHandle: null,
          discord: null,
        },
        incomingFriendRequests: 0,
      },
    };
  }

  if (pathname === "/v1/me/profile/layout" || pathname === "/v1/me/profile/activity") {
    const state = loadAccountState();
    return {
      handled: true,
      data: {
        revision: 1,
        layout: { columns: [[], []], hidden: [[]] },
        activity: { listeningHistory: true },
        identity: {
          displayName: state.profile.displayName ?? user.displayName ?? user.username ?? "Auralis User",
          bio: state.profile.bio ?? null,
          nameFont: null,
          telegramHandle: null,
          discord: null,
        },
        incomingFriendRequests: 0,
      },
    };
  }

  if (pathname === "/v1/profile-modules") {
    return { handled: true, data: { items: [] } };
  }

  if (pathname === "/v1/profiles" && method === "GET") {
    return { handled: true, data: { items: [] } };
  }

  if (/^\/v1\/profiles\/[^/]+$/.test(pathname) && method === "GET") {
    const state = loadAccountState();
    return {
      handled: true,
      data: {
        user: {
          id: user.id,
          username: user.username,
          displayName: state.profile.displayName ?? user.displayName ?? user.username,
          avatarUrl: user.avatarUrl ?? null,
          bio: state.profile.bio ?? null,
          nameFont: null,
          telegramHandle: null,
          discord: null,
          badges: [],
          createdAt: user.createdAt ?? new Date().toISOString(),
        },
        isOwner: true,
        friends: { count: 0, preview: [] },
        friendship: { status: "none" },
        columns: [[], []],
        hidden: [[]],
      },
    };
  }

  if (/^\/v1\/profiles\/[^/]+\/friends$/.test(pathname)) {
    return { handled: true, data: { items: [], nextCursor: null, total: 0 } };
  }

  // 3. Liked tracks
  if (pathname === "/v1/me/likes" && method === "GET") {
    const state = loadAccountState();
    return {
      handled: true,
      data: {
        items: state.likedTracks,
        nextCursor: null,
      },
    };
  }

  const likeMatch = pathname.match(/^\/v1\/me\/likes\/(.+)$/);
  if (likeMatch) {
    const trackId = decodeURIComponent(likeMatch[1]);
    const state = loadAccountState();
    if (method === "PUT") {
      const track = await resolveContractTrack(trackId, body.track as ContractTrack | undefined);
      state.likedTracks = [
        { track, likedAt: new Date().toISOString() },
        ...state.likedTracks.filter((x) => x.track.id !== trackId),
      ];
      delete state.deletedLikeIds[trackId];
      state.updatedAt = Date.now();
      saveAccountState(state);
      return { handled: true, data: undefined };
    }
    if (method === "DELETE") {
      state.likedTracks = state.likedTracks.filter((x) => x.track.id !== trackId);
      state.deletedLikeIds[trackId] = Date.now();
      state.updatedAt = Date.now();
      saveAccountState(state);
      return { handled: true, data: undefined };
    }
  }

  // 4. Saved collections (albums / artists / playlists)
  const savedListMatch = pathname.match(/^\/v1\/me\/saved\/(albums|artists|playlists)$/);
  if (savedListMatch && method === "GET") {
    const kind = savedListMatch[1];
    const state = loadAccountState();
    const items =
      kind === "albums"
        ? state.savedAlbums
        : kind === "artists"
          ? state.savedArtists
          : state.savedPlaylists;
    return { handled: true, data: { items } };
  }

  const savedItemMatch = pathname.match(/^\/v1\/me\/saved\/(albums|artists|playlists)\/(.+)$/);
  if (savedItemMatch) {
    const kind = savedItemMatch[1];
    const id = decodeURIComponent(savedItemMatch[2]);
    const state = loadAccountState();
    const key = `${kind}:${id}`;
    if (method === "PUT") {
      const nowIso = new Date().toISOString();
      delete state.deletedSavedKeys[key];
      if (kind === "artists") {
        const entry: SavedArtist = {
          id,
          snapshot: body.snapshot ?? null,
          savedAt: nowIso,
        };
        state.savedArtists = [entry, ...state.savedArtists.filter((x) => x.id !== id)];
      } else if (kind === "albums") {
        const entry: SavedCollection = {
          id,
          snapshot: body.snapshot ?? null,
          savedAt: nowIso,
        };
        state.savedAlbums = [entry, ...state.savedAlbums.filter((x) => x.id !== id)];
      } else {
        const entry: SavedCollection = {
          id,
          snapshot: body.snapshot ?? null,
          savedAt: nowIso,
        };
        state.savedPlaylists = [entry, ...state.savedPlaylists.filter((x) => x.id !== id)];
      }
      state.updatedAt = Date.now();
      saveAccountState(state);
      return { handled: true, data: undefined };
    }
    if (method === "DELETE") {
      state.deletedSavedKeys[key] = Date.now();
      if (kind === "artists") {
        state.savedArtists = state.savedArtists.filter((x) => x.id !== id);
      } else if (kind === "albums") {
        state.savedAlbums = state.savedAlbums.filter((x) => x.id !== id);
      } else {
        state.savedPlaylists = state.savedPlaylists.filter((x) => x.id !== id);
      }
      state.updatedAt = Date.now();
      saveAccountState(state);
      return { handled: true, data: undefined };
    }
  }

  // 5. User Playlists
  if (pathname === "/v1/me/playlists" && method === "GET") {
    const state = loadAccountState();
    return {
      handled: true,
      data: { items: state.playlists.map((p) => p.playlist) },
    };
  }

  if (pathname === "/v1/me/playlists" && method === "POST") {
    const state = loadAccountState();
    const nowIso = new Date().toISOString();
    const playlist: Playlist = {
      id: makeUuid(),
      ownerId: user.id,
      author: {
        id: user.id,
        username: user.username ?? null,
        displayName: user.displayName ?? null,
        avatarUrl: user.avatarUrl ?? null,
      },
      sourcePlaylistId: null,
      title: String(body.title || "Untitled Playlist").trim(),
      description: typeof body.description === "string" ? body.description : null,
      isPublic: Boolean(body.isPublic ?? false),
      revision: 1,
      trackCount: 0,
      durationMs: 0,
      coverUrls: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    state.playlists.unshift({ playlist, items: [] });
    state.updatedAt = Date.now();
    saveAccountState(state);
    return { handled: true, data: playlist };
  }

  if (pathname === "/v1/playlists" && method === "GET") {
    return { handled: true, data: { items: [] } };
  }

  const plItemsAddMatch = pathname.match(/^\/v1\/playlists\/([^/]+)\/items$/);
  if (plItemsAddMatch && method === "POST") {
    const plId = decodeURIComponent(plItemsAddMatch[1]);
    const state = loadAccountState();
    const entry = state.playlists.find((p) => p.playlist.id === plId);
    if (!entry) throw new ApiError(404, "Playlist not found", "PLAYLIST_NOT_FOUND");
    const rawTracks = Array.isArray(body.tracks) ? (body.tracks as { id: string }[]) : [];
    const existingIds = new Set(entry.items.map((i) => i.track.id));
    const toFetch = rawTracks
      .map((t) => t.id)
      .filter((id) => Boolean(id) && !existingIds.has(id));

    let fetchedMap = new Map<string, ContractTrack>();
    if (toFetch.length > 0) {
      try {
        const { clientCatalog } = await import("./clientCatalog");
        fetchedMap = await clientCatalog.getTracks(toFetch);
      } catch {
        // fallback below
      }
    }

    let added = 0;
    let duplicates = 0;
    const nowIso = new Date().toISOString();
    for (const item of rawTracks) {
      if (!item?.id) continue;
      if (existingIds.has(item.id)) {
        duplicates += 1;
        continue;
      }
      existingIds.add(item.id);
      const track = fetchedMap.get(item.id) ?? makeContractTrackFallback(item.id);
      entry.items.push({
        id: makeUuid(),
        track,
        addedAt: nowIso,
      });
      added += 1;
    }
    entry.playlist.revision += 1;
    const updated = recomputePlaylist(entry);
    state.updatedAt = Date.now();
    saveAccountState(state);
    const result: AddItemsResult = {
      added,
      duplicates,
      rejected: 0,
      overLimit: 0,
      playlist: updated,
    };
    return { handled: true, data: result };
  }

  const plItemMoveMatch = pathname.match(/^\/v1\/playlists\/([^/]+)\/items\/([^/]+)\/move$/);
  if (plItemMoveMatch && method === "POST") {
    const plId = decodeURIComponent(plItemMoveMatch[1]);
    const itemId = decodeURIComponent(plItemMoveMatch[2]);
    const state = loadAccountState();
    const entry = state.playlists.find((p) => p.playlist.id === plId);
    if (!entry) throw new ApiError(404, "Playlist not found", "PLAYLIST_NOT_FOUND");
    const idx = entry.items.findIndex((i) => i.id === itemId);
    if (idx >= 0) {
      const [moved] = entry.items.splice(idx, 1);
      const beforeId = body.beforeItemId as string | null | undefined;
      if (beforeId) {
        const targetIdx = entry.items.findIndex((i) => i.id === beforeId);
        if (targetIdx >= 0) entry.items.splice(targetIdx, 0, moved);
        else entry.items.push(moved);
      } else {
        entry.items.push(moved);
      }
      entry.playlist.revision += 1;
      const updated = recomputePlaylist(entry);
      state.updatedAt = Date.now();
      saveAccountState(state);
      return { handled: true, data: updated };
    }
    return { handled: true, data: entry.playlist };
  }

  const plItemDelMatch = pathname.match(/^\/v1\/playlists\/([^/]+)\/items\/([^/]+)$/);
  if (plItemDelMatch && method === "DELETE") {
    const plId = decodeURIComponent(plItemDelMatch[1]);
    const itemId = decodeURIComponent(plItemDelMatch[2]);
    const state = loadAccountState();
    const entry = state.playlists.find((p) => p.playlist.id === plId);
    if (entry) {
      entry.items = entry.items.filter((i) => i.id !== itemId);
      entry.playlist.revision += 1;
      recomputePlaylist(entry);
      state.updatedAt = Date.now();
      saveAccountState(state);
    }
    return { handled: true, data: undefined };
  }

  const plVisMatch = pathname.match(/^\/v1\/playlists\/([^/]+)\/visibility$/);
  if (plVisMatch && method === "PUT") {
    const plId = decodeURIComponent(plVisMatch[1]);
    const state = loadAccountState();
    const entry = state.playlists.find((p) => p.playlist.id === plId);
    if (!entry) throw new ApiError(404, "Playlist not found", "PLAYLIST_NOT_FOUND");
    entry.playlist.isPublic = Boolean(body.public);
    entry.playlist.revision += 1;
    const updated = recomputePlaylist(entry);
    state.updatedAt = Date.now();
    saveAccountState(state);
    return { handled: true, data: updated };
  }

  const plCopyMatch = pathname.match(/^\/v1\/playlists\/([^/]+)\/copies$/);
  if (plCopyMatch && method === "POST") {
    const plId = decodeURIComponent(plCopyMatch[1]);
    const state = loadAccountState();
    const src = state.playlists.find((p) => p.playlist.id === plId);
    const nowIso = new Date().toISOString();
    const copy: Playlist = {
      id: makeUuid(),
      ownerId: user.id,
      author: {
        id: user.id,
        username: user.username ?? null,
        displayName: user.displayName ?? null,
        avatarUrl: user.avatarUrl ?? null,
      },
      sourcePlaylistId: plId,
      title: src ? `${src.playlist.title} (Copy)` : "Copied Playlist",
      description: src?.playlist.description ?? null,
      isPublic: false,
      revision: 1,
      trackCount: src?.items.length ?? 0,
      durationMs: src?.playlist.durationMs ?? 0,
      coverUrls: src?.playlist.coverUrls ?? [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const items = (src?.items ?? []).map((i) => ({ ...i, id: makeUuid(), addedAt: nowIso }));
    state.playlists.unshift({ playlist: copy, items });
    state.updatedAt = Date.now();
    saveAccountState(state);
    return { handled: true, data: copy };
  }

  const plSingleMatch = pathname.match(/^\/v1\/playlists\/([^/]+)$/);
  if (plSingleMatch) {
    const plId = decodeURIComponent(plSingleMatch[1]);
    const state = loadAccountState();
    const entry = state.playlists.find((p) => p.playlist.id === plId);
    if (method === "GET") {
      if (!entry) throw new ApiError(404, "Playlist not found", "PLAYLIST_NOT_FOUND");
      const details: PlaylistDetails = {
        playlist: entry.playlist,
        owner: {
          username: user.username ?? null,
          displayName: user.displayName ?? null,
          avatarUrl: user.avatarUrl ?? null,
        },
        items: entry.items,
        nextCursor: null,
      };
      return { handled: true, data: details };
    }
    if (method === "PATCH") {
      if (!entry) throw new ApiError(404, "Playlist not found", "PLAYLIST_NOT_FOUND");
      if (typeof body.title === "string") entry.playlist.title = body.title.trim();
      if (typeof body.description === "string" || body.description === null) {
        entry.playlist.description = body.description;
      }
      entry.playlist.revision += 1;
      const updated = recomputePlaylist(entry);
      state.updatedAt = Date.now();
      saveAccountState(state);
      return { handled: true, data: updated };
    }
    if (method === "DELETE") {
      state.playlists = state.playlists.filter((p) => p.playlist.id !== plId);
      state.deletedPlaylistIds[plId] = Date.now();
      state.updatedAt = Date.now();
      saveAccountState(state);
      return { handled: true, data: undefined };
    }
  }

  // 6. History
  if (pathname === "/v1/me/history") {
    const state = loadAccountState();
    if (method === "GET") {
      const limit = Number(query.get("limit")) || 30;
      return {
        handled: true,
        data: {
          items: state.history.slice(0, limit),
          nextCursor: null,
        },
      };
    }
    if (method === "POST") {
      const trackId = String(body.trackId || "");
      if (trackId) {
        const track = await resolveContractTrack(trackId);
        const item: HistoryItem = {
          id: makeUuid(),
          playbackSessionId: String(body.playbackSessionId || makeUuid()),
          listeningSessionId: String(body.listeningSessionId || makeUuid()),
          track,
          playedDurationMs: Number(body.playedDurationMs || 0),
          completionRate: Number(body.completionRate || 0),
          completed: Boolean(body.completed),
          skipped: Boolean(body.skipped),
          loopCount: Number(body.loopCount || 0),
          hasSeekBackward: Boolean(body.hasSeekBackward),
          context: body.context ?? null,
          listenedAt: new Date().toISOString(),
        };
        state.history = [
          item,
          ...state.history.filter((h) => h.track.id !== trackId),
        ].slice(0, 200);
        state.updatedAt = Date.now();
        saveAccountState(state);
      }
      return { handled: true, data: undefined };
    }
  }

  // 7. Hidden tracks
  if (pathname === "/v1/me/hidden") {
    const state = loadAccountState();
    if (method === "GET") {
      return { handled: true, data: { items: state.hidden } };
    }
    if (method === "POST") {
      const item: HiddenItem = {
        id: makeUuid(),
        kind: body.kind === "artist" ? "artist" : "track",
        track: (body.track as ContractTrack) ?? makeContractTrackFallback(String(body.trackId || "")),
        createdAt: new Date().toISOString(),
      };
      state.hidden.unshift(item);
      state.updatedAt = Date.now();
      saveAccountState(state);
      return { handled: true, data: item };
    }
  }
  const hiddenDelMatch = pathname.match(/^\/v1\/me\/hidden\/(.+)$/);
  if (hiddenDelMatch && method === "DELETE") {
    const id = decodeURIComponent(hiddenDelMatch[1]);
    const state = loadAccountState();
    state.hidden = state.hidden.filter((h) => h.id !== id);
    state.updatedAt = Date.now();
    saveAccountState(state);
    return { handled: true, data: undefined };
  }

  // 8. Radio & Wave — fast client-side YouTube Music radio instead of failing Liner API
  if (/^\/v1\/me\/radio\/[^/]+\/fallbacks$/.test(pathname)) {
    return { handled: true, data: { ok: true } };
  }
  if (/^\/v1\/me\/radio\/[^/]+$/.test(pathname)) {
    throw new ApiError(503, "Using direct YouTube Music radio", "RADIO_LOCAL_FALLBACK");
  }
  if (pathname === "/v1/me/wave") {
    const state = loadAccountState();
    const seed =
      state.likedTracks[0]?.track.id ||
      state.history[0]?.track.id ||
      "p9OtySpRRL8";
    try {
      const { clientCatalog } = await import("./clientCatalog");
      const radio = await clientCatalog.getRadio(seed, Number(query.get("k")) || 20);
      return { handled: true, data: radio };
    } catch {
      return { handled: true, data: { items: [] } };
    }
  }

  // 9. Notifications, Friends, Mixes, Account sessions — clean empty responses (no 401!)
  if (pathname.startsWith("/v1/me/notifications")) {
    return { handled: true, data: { items: [], nextCursor: null, unreadCount: 0 } };
  }
  if (pathname.startsWith("/v1/me/friends") || pathname.startsWith("/v1/me/friend-requests")) {
    return { handled: true, data: { items: [], nextCursor: null, total: 0 } };
  }
  if (pathname === "/v1/me/mixes") {
    return { handled: true, data: { items: [] } };
  }
  if (pathname.startsWith("/v1/me/sessions")) {
    return { handled: true, data: { items: [] } };
  }

  return { handled: false };
}
