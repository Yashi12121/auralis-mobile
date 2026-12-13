import { WaveSilk } from "@/mobile/WaveSilk";
import { useState, useEffect } from "react";
import { PlayFill } from "@mingcute/react";
import PopularTracksSection from "./PopularTracksSection";
import DailyMixesSection from "./DailyMixesSection";
import MyWaveHero, { MyWaveBackdrop } from "./MyWaveHero";
import HomePageSkeleton, { MixesSectionSkeleton } from "./HomePageSkeleton";
import { usePopularTracksAllTime } from "../hooks/usePopularTracks";
import { useListeningNow } from "../hooks/useListeningNow";
import ListeningNowSection from "./ListeningNowSection";
import { useRecentlyPlayed } from "../hooks/useRecentlyPlayed";
import { useDailyMixes } from "../hooks/useDailyMixes";
import { useMostSaved, usePopularAlbums } from "../hooks/useExploreCollections";
import { useTranslation } from "@/languages";
import Button from "@/shared/ui/Button";
import { useHomeBackdrop } from "../hooks/useHomeBackdrop";
import { getAuthSession, isLocalGuestSession } from "@/shared/api";
import { useAuthStore } from "@/features/auth";
import { playerEngine } from "@/features/player";
import { requestOpenProfile } from "@/shared/utils/openProfile";
import { useAuralisFastFeed } from "@/mobile/useAuralisFastFeed";
import logo from "@/assets/logo.svg";

export default function HomePage() {
  const [attempt, setAttempt] = useState(0);
  const isSelfOwnedAuth = isLocalGuestSession(getAuthSession());
  if (isSelfOwnedAuth) {
    return <AuralisFastHome key={attempt} />;
  }
  return <HomeFeed key={attempt} onRetry={() => setAttempt((n) => n + 1)} />;
}

function AuralisFastHome() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const { data } = useAuralisFastFeed(true);
  const { data: recentlyPlayed } = useRecentlyPlayed(20);

  const playWave = () => {
    const queue = data.allPlayableTracks;
    if (queue.length > 0) {
      void playerEngine.playShuffled(queue, "My Wave", queue[0]?.coverUrl);
    }
  };

  return (
    <div className="relative h-full w-full overflow-y-auto overflow-x-hidden bg-transparent pt-[6px] pb-[16px]">
      <MyWaveBackdrop />
      <div className="relative z-1 w-full pb-[16px]">

        <div className="md:hidden flex items-center justify-between px-[18px] pt-[8px] pb-[18px]">
          <div className="flex items-center gap-[9px]">
            <img
              src={logo}
              alt="Auralis"
              width={26}
              height={26}
              draggable={false}
              className="theme-logo h-[26px] w-[26px] object-contain select-none"
            />
            <span className="text-[25px] font-[700] tracking-[-0.02em] text-text-primary">
              Auralis
            </span>
          </div>

          <div className="flex items-center gap-[8px]">
            {user && (
              <button
                type="button"
                onClick={() => requestOpenProfile(user.username || user.id)}
                className="flex h-[44px] w-[44px] items-center justify-center overflow-hidden rounded-full border border-white/15 bg-fill p-0 cursor-pointer"
                aria-label="Profile"
              >
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.displayName || "Profile"}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-[12px] font-[600] text-text-primary">
                    {(user.displayName || user.username || "A")
                      .slice(0, 1)
                      .toUpperCase()}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        <button type="button" onClick={playWave} disabled={!data.allPlayableTracks.length}
          className="wave-feature md:hidden" aria-label="Play My Wave">
          <WaveSilk />
          <span className="relative flex flex-col items-start gap-1">
            <span className="text-[11px] font-semibold tracking-[.16em] text-[#e3e6ee]">SHUFFLE MIX</span>
            <span className="text-[36px] leading-none font-bold tracking-[-.05em]">My Wave</span>
          </span>
          <span className="wave-play"><PlayFill size={25} /></span>
        </button>

        {data.popularHits.length > 0 && (
          <PopularTracksSection
            title="Popular Hits"
            items={data.popularHits}
            headingMarginTop="mt-[4px]"
          />
        )}

        {data.popularAlbums.length > 0 && (
          <PopularTracksSection
            title={t("home.popularAlbums") || "Popular Albums"}
            items={data.popularAlbums}
            headingMarginTop="mt-[20px]"
          />
        )}

        {data.thailandTopHits.length > 0 && (
          <PopularTracksSection
            title="Thailand Top Hits"
            items={data.thailandTopHits}
            headingMarginTop="mt-[20px]"
          />
        )}

        {recentlyPlayed && recentlyPlayed.length > 0 && (
          <PopularTracksSection
            title={t("home.jumpBackIn") || "Jump Back In"}
            items={recentlyPlayed}
            headingMarginTop="mt-[20px]"
          />
        )}
      </div>
    </div>
  );
}

function HomeFeed({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();

  const { tracks: listeningNow, isLoading: tracksLoading } = useListeningNow();
  const { data: popularTracksAllTime, isLoading: allTimeLoading } =
    usePopularTracksAllTime(20);
  const { data: recentlyPlayed, isLoading: recentLoading } =
    useRecentlyPlayed(20);
  const { items: popularAlbums, isLoading: albumsLoading } = usePopularAlbums();
  const { items: mostSaved, isLoading: savedLoading } = useMostSaved();
  const { data: dailyMixes, isLoading: mixesLoading } = useDailyMixes();
  const hasMixes = dailyMixes.length > 0;
  const homeBackdrop = useHomeBackdrop(dailyMixes);

  const hasMixesSlot = hasMixes || mixesLoading;
  const isDataLoading =
    tracksLoading ||
    allTimeLoading ||
    recentLoading ||
    albumsLoading ||
    savedLoading;

  const isReady = !isDataLoading;
  const nothingLoaded =
    !mixesLoading &&
    !hasMixes &&
    popularAlbums.length === 0 &&
    listeningNow.length === 0 &&
    !recentlyPlayed?.length &&
    !popularTracksAllTime?.length &&
    mostSaved.length === 0;
  const [skeletonExited, setSkeletonExited] = useState(() => !isDataLoading);

  useEffect(() => {
    if (isReady && !skeletonExited) {
      const timer = setTimeout(() => {
        setSkeletonExited(true);
      }, 400);
      return () => clearTimeout(timer);
    }
  }, [isReady, skeletonExited]);

  return (
    // the header only sits on the right now, so the feed starts at the top:
    // the 36px "Your Mixes" row is centred on the sidebar logo (16px + 23px / 2)
    <div className="relative h-full w-full overflow-y-auto overflow-x-hidden bg-transparent pt-[10px] pb-(--page-inset-bottom)">
      {isReady && !nothingLoaded && <MyWaveBackdrop />}
      <div className="relative z-1 grid grid-cols-1 items-start w-full">
        {isReady && nothingLoaded && (
          <div className="col-start-1 row-start-1 flex min-h-[60vh] w-full flex-col items-center justify-center gap-[6px] px-[24px] text-center">
            <span className="text-title font-[600] text-text-primary">
              {t("home.load_failed")}
            </span>
            <span className="text-body text-text-secondary">
              {t("playlist.load_failed_desc")}
            </span>
            <Button
              variant="secondary"
              onClick={onRetry}
              className="mt-[10px] !h-[36px] !rounded-[10px] !border-0 px-[16px]"
            >
              {t("offline.try_again")}
            </Button>
          </div>
        )}

        {isReady && !nothingLoaded && (
          <div className="col-start-1 row-start-1 w-full pb-[16px]">
            <MyWaveHero />
            {mixesLoading ? (
              <MixesSectionSkeleton />
            ) : (
              hasMixes && (
                <div style={{ animation: "page-enter 200ms ease-out" }}>
                  <DailyMixesSection
                    mixes={dailyMixes}
                    headingMarginTop="mt-0"
                    accentCoverUrl={homeBackdrop.cover}
                  />
                </div>
              )
            )}

            {popularAlbums.length > 0 && (
              <PopularTracksSection
                title={t("home.popularAlbums")}
                items={popularAlbums}
                headingMarginTop={hasMixesSlot ? "mt-[22px]" : "mt-[14px]"}
              />
            )}

            {listeningNow.length > 0 && (
              <ListeningNowSection
                title={t("home.whatEveryonesOn")}
                tracks={listeningNow}
                headingMarginTop={
                  hasMixesSlot || popularAlbums.length > 0
                    ? "mt-[22px]"
                    : "mt-[14px]"
                }
              />
            )}

            {recentlyPlayed && recentlyPlayed.length > 0 && (
              <PopularTracksSection
                title={t("home.jumpBackIn")}
                items={recentlyPlayed}
                headingMarginTop="mt-[22px]"
              />
            )}

            {popularTracksAllTime && popularTracksAllTime.length > 0 && (
              <PopularTracksSection
                title={t("home.mostListened")}
                items={popularTracksAllTime}
                headingMarginTop="mt-[22px]"
              />
            )}

            {mostSaved.length > 0 && (
              <PopularTracksSection
                title={t("home.mostSaved")}
                items={mostSaved}
                headingMarginTop="mt-[22px]"
              />
            )}
          </div>
        )}

        {!skeletonExited && (
          <div
            className={`col-start-1 row-start-1 w-full z-10 transition-opacity duration-300 ease-out ${
              isReady
                ? "opacity-0 pointer-events-none"
                : "opacity-100 pointer-events-auto"
            }`}
            onTransitionEnd={(event) => {
              if (event.target === event.currentTarget) setSkeletonExited(true);
            }}
          >
            <HomePageSkeleton />
          </div>
        )}
      </div>
    </div>
  );
}
