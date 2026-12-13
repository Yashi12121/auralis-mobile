import { memo, useId } from "react";

// A static fan of Bézier curves. No animation loop on the scrolling feed.
export const WaveSilk = memo(function WaveSilk() {
  const id = useId();
  return (
    <svg className="wave-silk" viewBox="0 0 360 170" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="1" y1="0" y2=".35">
          <stop stopColor="#a4abb5" stopOpacity="0" />
          <stop offset=".45" stopColor="#c3c8d1" />
          <stop offset=".72" stopColor="#ffffff" />
          <stop offset="1" stopColor="#dce1eb" />
        </linearGradient>
      </defs>
      <g fill="none" stroke={`url(#${id})`} strokeWidth=".78">
        {Array.from({ length: 72 }, (_, i) => (
          <path key={i} opacity={0.85 - i / 100}
            d={`M-20 125 C115 ${210-i*1.9} 144 ${155-i*2.6} 220 ${77+i}
                S330 ${-83+i*4.1} 402 ${66+i*.42}`} />
        ))}
        {Array.from({ length: 44 }, (_, i) => (
          <path key={i} opacity={0.52 - i / 110}
            d={`M40 180 C147 ${178-i*2} 178 ${-62+i*4} 251 ${60+i*1.9}
                S333 ${152-i*3} 385 ${48+i*.9}`} />
        ))}
      </g>
    </svg>
  );
});
