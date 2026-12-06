import { buildWeave, type Thread, toSvgPath } from './thread-geometry';
import { WEAVE_PALETTE_STATIC } from './weave-palette';

const SCALE = 120;
const threads: Thread[] = buildWeave({ warps: 9, wefts: 9, samplesPerCell: 4 });
// Draw warps first, then wefts, so the SVG reads as cloth even without true depth.
const paths = threads.map((thread) => ({
  key: `${thread.kind}-${thread.index}`,
  d: toSvgPath(thread.points, SCALE),
  color: WEAVE_PALETTE_STATIC[thread.tone % WEAVE_PALETTE_STATIC.length],
  width: thread.kind === 'warp' ? 5 : 7,
}));

/**
 * Static, dependency-free picture of the finished weave. Used when WebGL is unavailable,
 * the context is lost, the visitor prefers reduced motion on a small screen, or while the
 * 3D chunk is still loading. Server-renderable.
 */
export function WeaveFallback({ className, draw = false }: { className?: string; draw?: boolean }) {
  return (
    <svg
      className={className}
      viewBox="-640 -560 1280 1120"
      aria-hidden="true"
      focusable="false"
      data-weave-fallback
      data-draw={draw ? '' : undefined}
    >
      <g transform="rotate(-8)">
        {paths.map((path) => (
          <path
            key={path.key}
            d={path.d}
            fill="none"
            stroke={path.color}
            strokeWidth={path.width}
            strokeLinecap="round"
            pathLength={1}
          />
        ))}
      </g>
    </svg>
  );
}
