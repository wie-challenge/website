// Procedural weave maths, free of Three.js so it can be unit tested and reused by the SVG fallback.
// Warp threads run vertically, weft threads horizontally; at every crossing they sit on
// opposite sides of the cloth, so the over/under pattern is a real plain weave.

export type Vec3 = [number, number, number];
export type ThreadKind = 'warp' | 'weft';

export interface WeaveOptions {
  warps: number;
  wefts: number;
  spacing: number;
  amplitude: number;
  samplesPerCell: number;
  seed: number;
}

export interface Thread {
  kind: ThreadKind;
  index: number;
  /** Order in which threads are woven in (0 first). */
  order: number;
  points: Vec3[];
  /** Where the thread floats before it is woven in. */
  scatterOffset: Vec3;
  scatterRotation: Vec3;
  /** Index into the palette supplied by the renderer. */
  tone: number;
}

export const DEFAULT_WEAVE: WeaveOptions = {
  warps: 9,
  wefts: 9,
  spacing: 0.42,
  amplitude: 0.055,
  samplesPerCell: 6,
  seed: 7,
};

/** Small deterministic PRNG (mulberry32) so the composition is identical on every load. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Height of a thread above (+) or below (-) the cloth plane at a given position along it. */
export function weaveHeight(kind: ThreadKind, index: number, along: number, o: WeaveOptions) {
  const phase = (Math.PI * along) / o.spacing + Math.PI * index;
  return kind === 'warp' ? o.amplitude * Math.cos(phase) : -o.amplitude * Math.cos(phase);
}

export function buildWeave(options: Partial<WeaveOptions> = {}): Thread[] {
  const o = { ...DEFAULT_WEAVE, ...options };
  const random = seeded(o.seed);
  const width = (o.warps - 1) * o.spacing;
  const height = (o.wefts - 1) * o.spacing;
  const x0 = -width / 2;
  const y0 = -height / 2;
  const margin = o.spacing * 0.9;
  const threads: Thread[] = [];

  const scatter = (): Pick<Thread, 'scatterOffset' | 'scatterRotation'> => ({
    scatterOffset: [(random() - 0.5) * 3.2, (random() - 0.5) * 2.4, (random() - 0.2) * 2.2],
    scatterRotation: [(random() - 0.5) * 1.4, (random() - 0.5) * 1.4, (random() - 0.5) * 2.2],
  });

  // Warp is set up on the loom first, then each weft is passed through it.
  for (let i = 0; i < o.warps; i += 1) {
    const x = x0 + i * o.spacing;
    const samples = (o.wefts - 1) * o.samplesPerCell + 2 * o.samplesPerCell;
    const points: Vec3[] = [];
    for (let s = 0; s <= samples; s += 1) {
      const y = y0 - margin + ((height + 2 * margin) * s) / samples;
      points.push([x, y, weaveHeight('warp', i, y - y0, o)]);
    }
    threads.push({ kind: 'warp', index: i, order: i, points, tone: i % 2, ...scatter() });
  }
  for (let j = 0; j < o.wefts; j += 1) {
    const y = y0 + j * o.spacing;
    const samples = (o.warps - 1) * o.samplesPerCell + 2 * o.samplesPerCell;
    const points: Vec3[] = [];
    for (let s = 0; s <= samples; s += 1) {
      const x = x0 - margin + ((width + 2 * margin) * s) / samples;
      points.push([x, y, weaveHeight('weft', j, x - x0, o)]);
    }
    threads.push({
      kind: 'weft',
      index: j,
      order: o.warps + j,
      points,
      tone: 2 + (j % 3),
      ...scatter(),
    });
  }
  return threads;
}

/**
 * Staggered 0..1 progress for one thread out of `count`, given overall progress 0..1.
 * `overlap` (0..1) controls how much consecutive threads move together.
 */
export function threadReveal(progress: number, order: number, count: number, overlap = 0.6) {
  const p = Math.min(1, Math.max(0, progress));
  if (count <= 1) return p;
  const span = 1 / (count - (count - 1) * overlap);
  const start = order * span * (1 - overlap);
  return Math.min(1, Math.max(0, (p - start) / span));
}

/** Smoothstep easing used by both renderers so the 3D and SVG versions feel the same. */
export function ease(t: number) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

/** Projects a thread to an SVG path in a viewBox centred on 0,0 (y pointing down). */
export function toSvgPath(points: readonly Vec3[], scale: number) {
  return points
    .map(([x, y, z], index) => {
      const px = (x + z * 0.6) * scale;
      const py = -(y - z * 0.35) * scale;
      return `${index === 0 ? 'M' : 'L'}${px.toFixed(1)} ${py.toFixed(1)}`;
    })
    .join(' ');
}
