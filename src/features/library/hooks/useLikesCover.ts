import { useTheme } from "next-themes";
import {
  buildLightCachedCoverSvg,
  buildLightLikesCoverSvg,
  buildLightLocalFilesCoverSvg,
  svgToDataUrl,
} from "../lib/likesCoverPalette";

// Built-in library artwork only. Album and user playlist covers retain their colors.
function silverCover(symbol: string, rotation: number) {
  return svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <defs>
      <linearGradient id="metal" gradientTransform="rotate(${rotation} .5 .5)">
        <stop stop-color="#151619"/><stop offset=".48" stop-color="#51555d"/>
        <stop offset=".72" stop-color="#292b30"/><stop offset="1" stop-color="#101114"/>
      </linearGradient>
      <linearGradient id="silver" x2=".35" y2="1">
        <stop stop-color="#fff"/><stop offset="1" stop-color="#c2c7cf"/>
      </linearGradient>
    </defs>
    <rect width="100" height="100" fill="url(#metal)"/>
    <g fill="url(#silver)">${symbol}</g>
  </svg>`);
}

const likesCover = silverCover(
  '<path d="M50 72Q26 55 26 42C26 28 42 23 50 35C58 23 74 28 74 42Q74 55 50 72"/>', 125,
);
const cachedSongsCover = silverCover(
  '<g fill="none" stroke="url(#silver)" stroke-width="4.5" stroke-linecap="round"><circle cx="50" cy="50" r="21"/><path d="M50 37V50L59 56"/></g>', 45,
);
const localFilesCover = silverCover(
  '<path fill-rule="evenodd" d="M26 37Q26 31 32 31H44L50 37H68Q74 37 74 43V63Q74 69 68 69H32Q26 69 26 63Z M50 46L61 43V49L54 51V58A5 5 0 1 1 50 53Z"/>', 215,
);

let lightLikesCover: string | null = null;
let lightCachedCover: string | null = null;
let lightLocalCover: string | null = null;

function getLightLikesCover(): string {
  lightLikesCover ??= svgToDataUrl(buildLightLikesCoverSvg());
  return lightLikesCover;
}

function getLightCachedCover(): string {
  lightCachedCover ??= svgToDataUrl(buildLightCachedCoverSvg());
  return lightCachedCover;
}

function getLightLocalCover(): string {
  lightLocalCover ??= svgToDataUrl(buildLightLocalFilesCoverSvg());
  return lightLocalCover;
}

export function useLikesCover(): string {
  const { resolvedTheme } = useTheme();
  if (resolvedTheme === "light") return getLightLikesCover();
  return likesCover;
}

export function useCachedCover(): string {
  const { resolvedTheme } = useTheme();
  if (resolvedTheme === "light") return getLightCachedCover();
  return cachedSongsCover;
}

export function useLocalFilesCover(): string {
  const { resolvedTheme } = useTheme();
  if (resolvedTheme === "light") return getLightLocalCover();
  return localFilesCover;
}
