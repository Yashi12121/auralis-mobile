import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { usePlayerStore } from "../store/playerStore";
import { cn } from "@/shared/lib";
import { Notch } from "@/shared/ui";
import { FullscreenTopNotch } from "./FullscreenTopNotch";
import { LyricsNotchStatus } from "./LyricsNotchStatus";
import { FullscreenFrameGlass } from "./FullscreenFrameGlass";
import { useLyricsStore, LyricsNotchControls } from "@/features/lyrics";
import { AnimatePresence, motion } from "framer-motion";
import { PlayerUiElements } from "./PlayerUiElements";
import { DownLine } from "@mingcute/react";
import { preloadCoverArt, useCoverSrc } from "@/features/covers";
import KawarpWrapper from "./KawarpWrapper";
import { CanvasLyricsView } from "./CanvasLyricsView";
import { useTranslation } from "@/languages";
import { useSettledLyricsLayout } from "../hooks/useSettledLyricsLayout";

const KAWARP_FADE_IN_MS = 600;

export interface FullscreenPlayerProps {
  effectsReady?: boolean;
  onClose: () => void;
}

export function FullscreenPlayer({
  effectsReady = true,
  onClose,
}: FullscreenPlayerProps) {
  const { t } = useTranslation();
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const nextCoverUrl = usePlayerStore(
    (s) => s.queue[s.currentIndex + 1]?.coverUrl,
  );
  const coverUrl = currentTrack?.coverUrl;
  const kawarpSrc = useCoverSrc(coverUrl);

  useEffect(() => {
    if (!currentTrack) {
      onClose();
    }
  }, [currentTrack, onClose]);

  const {
    braccatoLyrics,
    lyricsLoading,
    lyricsError,
    plainLyrics,
    instrumental,
    availableProviders,
    currentLyricsTrackId,
  } = useLyricsStore();

  const onError = useCallback((err: Error) => {
    console.error("kawarp load error:", err);
  }, []);

  const [kawarpShown, setKawarpShown] = useState(false);
  const [mobileTab, setMobileTab] = useState<"player" | "lyrics">("player");
  const onKawarpLoad = useCallback(() => {
    setTimeout(() => setKawarpShown(true), KAWARP_FADE_IN_MS);
  }, []);

  useEffect(() => {
    void preloadCoverArt(coverUrl);
    void preloadCoverArt(nextCoverUrl);
  }, [coverUrl, nextCoverUrl]);

  const currentTrackId = currentTrack?.id;
  const isMatchingTrack = Boolean(
    currentTrackId && currentLyricsTrackId === currentTrackId,
  );
  const hasLyrics = isMatchingTrack && braccatoLyrics.length > 0;
  const isInstrumental =
    isMatchingTrack &&
    !lyricsLoading &&
    !hasLyrics &&
    !lyricsError &&
    (instrumental || plainLyrics === "[INSTRUMENTAL]");
  const isLyricsLoading = !hasLyrics && lyricsLoading;
  const isLyricsMissing = isMatchingTrack && !hasLyrics && !lyricsLoading;
  const hasTrackQuery = Boolean(currentTrack?.title || currentTrack?.artists);
  const showLyricsControls =
    isMatchingTrack &&
    !isLyricsLoading &&
    (hasTrackQuery || availableProviders.length > (hasLyrics ? 0 : 1));
  const showTopNotch = showLyricsControls || isLyricsLoading || isLyricsMissing;
  const isCompactLayout = useSettledLyricsLayout({
    isMatchingTrack,
    lyricsLoading,
    hasLyrics,
  });

  return (
    <div
      data-theme="dark"
      className="dark relative h-full w-full overflow-hidden bg-black text-white"
    >
      <div className="absolute inset-0 overflow-hidden grayscale">
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{ backgroundColor: "var(--color-bg-primary)" }}
        />
        {(kawarpSrc || coverUrl) && !kawarpShown && (
          <img
            src={kawarpSrc || coverUrl}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="absolute inset-0 h-full w-full object-cover pointer-events-none"
            style={{
              filter: "blur(64px) saturate(1.3)",
              transform: "scale(1.3)",
            }}
          />
        )}
        {effectsReady ? (
          <KawarpWrapper
            src={kawarpSrc}
            onLoad={onKawarpLoad}
            onError={onError}
          />
        ) : null}
      </div>

      <div className="absolute inset-0 z-[1] bg-gradient-to-b from-[#222427]/40 via-[#101113]/50 to-[#070809]/95" />

      <FullscreenFrameGlass />

      <div className="absolute inset-0 md:inset-1.5 z-10 flex flex-col md:flex-row pt-[52px] md:pt-0 pb-[14px] md:pb-0">
        <div
          className={cn(
            "flex-1 min-h-0 flex-col items-center justify-center gap-4 px-[16px] md:px-0",
            mobileTab === "lyrics" && hasLyrics ? "hidden md:flex" : "flex",
          )}
        >
          <PlayerUiElements
            onClose={onClose}
            layout={isCompactLayout ? "horizontal" : "vertical"}
          />
        </div>

        <div
          className={cn(
            "h-full min-h-0 flex-col relative overflow-hidden",
            mobileTab === "lyrics" && hasLyrics
              ? "flex flex-1 px-[14px] md:pl-2 md:pr-6"
              : isCompactLayout
                ? "hidden md:flex md:grow-0 md:basis-0 md:px-0"
                : "hidden md:flex md:grow md:basis-0 md:pl-2 md:pr-6",
          )}
        >
          <div
            className="flex-1 min-h-0 relative w-full h-full"
            style={{
              display: hasLyrics ? "flex" : "none",
            }}
          >
            <AnimatePresence initial={false}>
              {hasLyrics && (
                <motion.div
                  key={`lyrics-${currentTrackId}`}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, pointerEvents: "none" }}
                  transition={{ duration: 0.22, ease: "easeInOut" }}
                  className="absolute inset-0 flex flex-col"
                >
                  <CanvasLyricsView lyrics={braccatoLyrics} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      <div className="hidden md:flex absolute top-1.5 left-1/2 z-30 -translate-x-1/2 justify-center pointer-events-none">
        <AnimatePresence>
          {showTopNotch && (
            <motion.div
              key="top-notch"
              initial={{ opacity: 0, y: -12 }}
              animate={{
                opacity: 1,
                y: 0,
                transition: { duration: 0.4, ease: [0.32, 0.72, 0, 1] },
              }}
              exit={{
                opacity: 0,
                y: -12,
                transition: { duration: 0.24, ease: [0.4, 0, 0.2, 1] },
              }}
            >
              <FullscreenTopNotch>
                {showLyricsControls && (
                  <LyricsNotchControls hasLyrics={hasLyrics} />
                )}
                {isLyricsLoading && <LyricsNotchStatus kind="loading" />}
                {isLyricsMissing && (
                  <LyricsNotchStatus
                    kind={isInstrumental ? "instrumental" : "missing"}
                  />
                )}
              </FullscreenTopNotch>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Mobile top bar: Close button + Player / Lyrics switcher */}
      <div className="md:hidden absolute top-[10px] inset-x-[12px] z-30 flex items-center justify-between">
        <button
          type="button"
          aria-label={t("player.close_fullscreen")}
          onClick={onClose}
          className="inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/35 backdrop-blur-xl text-white active:scale-95 transition-transform"
        >
          <DownLine size={18} />
        </button>

        {hasLyrics ? (
          <div className="flex items-center gap-[2px] rounded-full border border-white/15 bg-black/35 p-[3px] backdrop-blur-xl">
            <button
              type="button"
              onClick={() => setMobileTab("player")}
              className={cn(
                "rounded-full border-0 px-[14px] py-[5px] text-[12px] font-[600] cursor-pointer transition-colors",
                mobileTab === "player"
                  ? "bg-accent-brand text-btn-primary-text"
                  : "bg-transparent text-white/75",
              )}
            >
              Player
            </button>
            <button
              type="button"
              onClick={() => setMobileTab("lyrics")}
              className={cn(
                "rounded-full border-0 px-[14px] py-[5px] text-[12px] font-[600] cursor-pointer transition-colors",
                mobileTab === "lyrics"
                  ? "bg-accent-brand text-btn-primary-text"
                  : "bg-transparent text-white/75",
              )}
            >
              Lyrics
            </button>
          </div>
        ) : (
          <div className="w-[36px]" />
        )}

        <div className="w-[36px]" />
      </div>

      <div className="hidden md:block absolute top-1.5 left-1.5 z-30">
        <Notch align="start" tone="glass" blur>
          <button
            type="button"
            aria-label={t("player.close_fullscreen")}
            onClick={onClose}
            data-no-window-drag
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-control border-none bg-transparent text-white/70 transition-colors select-none hover:bg-white/10 hover:text-white active:scale-95"
          >
            <DownLine size={16} />
          </button>
        </Notch>
      </div>
    </div>
  );
}

export default function PlayerPage() {
  const navigate = useNavigate();
  return <FullscreenPlayer onClose={() => navigate(-1)} />;
}
