import { memo } from "react";
import { SkipNext } from "@solar-icons/react";
import { PlayFill, PauseFill } from "@mingcute/react";
import { usePlayerState } from "@/features/player/hooks/usePlayerState";
import { playerEngine } from "@/features/player/engine/playerEngine";

export interface MobileMiniPlayerProps {
  onFullscreenOpen: () => void;
}

export const MobileMiniPlayer = memo(function MobileMiniPlayer({
  onFullscreenOpen,
}: MobileMiniPlayerProps) {
  const { currentTrack, status, positionMs, durationMs } = usePlayerState();

  if (!currentTrack) return null;

  const isPlaying = status === "playing";
  const progressPct =
    durationMs > 0
      ? Math.min(100, Math.max(0, (positionMs / durationMs) * 100))
      : 0;

  return (
    <div className="md:hidden shrink-0 px-[8px] pt-[2px] pb-[4px] z-[55]">
      <div
        role="button"
        tabIndex={0}
        onClick={onFullscreenOpen}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onFullscreenOpen();
          }
        }}
        className="relative flex h-[58px] w-full items-center gap-[10px] overflow-hidden rounded-[14px] bg-bg-panel/95 backdrop-blur-md border border-black/[0.06] dark:border-white/[0.08] px-[10px] cursor-pointer select-none active:scale-[0.99] transition-transform"
      >
        <div className="h-[42px] w-[42px] shrink-0 overflow-hidden rounded-[9px] bg-fill">
          {currentTrack.coverUrl ? (
            <img
              src={currentTrack.coverUrl}
              alt={currentTrack.title}
              draggable={false}
              className="h-full w-full object-cover"
            />
          ) : null}
        </div>

        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <span className="truncate text-[13.5px] font-[600] leading-[1.25] text-text-primary">
            {currentTrack.title}
          </span>
          <span className="truncate text-[12px] leading-[1.25] text-text-tertiary">
            {currentTrack.artists}
          </span>
        </div>

        <div
          className="flex shrink-0 items-center gap-[4px]"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            aria-label={isPlaying ? "Pause" : "Play"}
            onClick={() => playerEngine.togglePlayPause()}
            className="flex h-[38px] w-[38px] items-center justify-center rounded-full border-0 bg-transparent text-text-primary active:scale-90 transition-transform cursor-pointer"
          >
            {isPlaying ? <PauseFill size={22} /> : <PlayFill size={22} />}
          </button>

          <button
            type="button"
            aria-label="Next track"
            onClick={() =>
              playerEngine.dispatch({ type: "SKIP_NEXT", isAutoEnd: false })
            }
            className="flex h-[36px] w-[36px] items-center justify-center rounded-full border-0 bg-transparent text-text-secondary active:scale-90 transition-transform cursor-pointer"
          >
            <SkipNext size={20} weight="Bold" />
          </button>
        </div>

        <div className="pointer-events-none absolute right-[10px] bottom-0 left-[10px] h-[2px] overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/[0.12]">
          <div
            className="h-full rounded-full bg-text-primary transition-[width] duration-200"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>
    </div>
  );
});

export default MobileMiniPlayer;
