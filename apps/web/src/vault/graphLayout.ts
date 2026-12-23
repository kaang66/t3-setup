/** A small force layout in the spirit of d3-force: springs on links, repulsion, a pull to 0,0. */

const LINK_DISTANCE = 40;
const REPULSION = 120;
const MAX_REPULSION_DISTANCE2 = 400 * 400;
const GRAVITY = 0.012;
const VELOCITY_KEEP = 0.6;
const ALPHA_DECAY = 1 - 0.001 ** (1 / 300);
export const ALPHA_MIN = 0.002;

export interface GraphLayout {
  readonly count: number;
  /** Flat pairs of node indexes. */
  readonly links: Int32Array;
  readonly degree: Int32Array;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  /** A dragged node stays where the pointer holds it. */
  pinned: number;
  alpha: number;
}

export function createLayout(count: number, links: ReadonlyArray<readonly [number, number]>) {
  const flat = new Int32Array(links.length * 2);
  const degree = new Int32Array(count);
  links.forEach(([a, b], index) => {
    flat[index * 2] = a;
    flat[index * 2 + 1] = b;
    degree[a]! += 1;
    degree[b]! += 1;
  });
  const layout: GraphLayout = {
    count,
    links: flat,
    degree,
    x: new Float64Array(count),
    y: new Float64Array(count),
    vx: new Float64Array(count),
    vy: new Float64Array(count),
    pinned: -1,
    alpha: 1,
  };
  // Phyllotaxis start, as d3 does: spread out, no randomness, the same picture every time.
  for (let i = 0; i < count; i++) {
    const radius = 10 * Math.sqrt(i + 0.5);
    const angle = i * Math.PI * (3 - Math.sqrt(5));
    layout.x[i] = radius * Math.cos(angle);
    layout.y[i] = radius * Math.sin(angle);
  }
  return layout;
}

/**
 * One step of the simulation.
 * shortcut: repulsion compares every pair (the vault has a few hundred notes, well under 1 ms);
 * switch to a Barnes-Hut quadtree if it grows past about 3,000 notes.
 */
export function tick(layout: GraphLayout): void {
  const { count, links, degree, x, y, vx, vy, alpha } = layout;
  for (let l = 0; l < links.length; l += 2) {
    const a = links[l]!;
    const b = links[l + 1]!;
    const dx = x[b]! + vx[b]! - x[a]! - vx[a]!;
    const dy = y[b]! + vy[b]! - y[a]! - vy[a]!;
    const distance = Math.hypot(dx, dy) || 1;
    const pull = ((distance - LINK_DISTANCE) / distance) * alpha;
    const strength = 1 / Math.min(degree[a]!, degree[b]!);
    // The busier end moves less, so hubs stay put and their leaves orbit them.
    const bias = degree[a]! / (degree[a]! + degree[b]!);
    vx[b]! -= dx * pull * strength * bias;
    vy[b]! -= dy * pull * strength * bias;
    vx[a]! += dx * pull * strength * (1 - bias);
    vy[a]! += dy * pull * strength * (1 - bias);
  }
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const dx = x[j]! - x[i]!;
      const dy = y[j]! - y[i]!;
      const distance2 = dx * dx + dy * dy;
      if (distance2 > MAX_REPULSION_DISTANCE2) continue;
      const push = (REPULSION * alpha) / Math.max(distance2, 1);
      vx[i]! -= dx * push;
      vy[i]! -= dy * push;
      vx[j]! += dx * push;
      vy[j]! += dy * push;
    }
  }
  for (let i = 0; i < count; i++) {
    if (i === layout.pinned) {
      vx[i] = 0;
      vy[i] = 0;
      continue;
    }
    vx[i] = (vx[i]! - x[i]! * GRAVITY * alpha) * VELOCITY_KEEP;
    vy[i] = (vy[i]! - y[i]! * GRAVITY * alpha) * VELOCITY_KEEP;
    x[i]! += vx[i]!;
    y[i]! += vy[i]!;
  }
  layout.alpha += (0 - layout.alpha) * ALPHA_DECAY;
}

/** The notes to show and the links between them, re-indexed for the layout. */
export function subgraph(
  notes: ReadonlyArray<string>,
  links: ReadonlyArray<readonly [number, number]>,
  options: { readonly dir: string; readonly focus: string | null },
) {
  let keep: Set<number>;
  if (options.focus !== null) {
    const center = notes.indexOf(options.focus);
    keep = new Set(center === -1 ? [] : [center]);
    for (const [a, b] of links) {
      if (a === center) keep.add(b);
      if (b === center) keep.add(a);
    }
  } else {
    const prefix = options.dir === "" ? "" : `${options.dir}/`;
    keep = new Set();
    notes.forEach((path, index) => {
      if (path.startsWith(prefix)) keep.add(index);
    });
  }
  const order = [...keep].toSorted((a, b) => a - b);
  const newIndex = new Map(order.map((old, index) => [old, index]));
  return {
    paths: order.map((old) => notes[old]!),
    links: links.flatMap(([a, b]) => {
      const from = newIndex.get(a);
      const to = newIndex.get(b);
      return from === undefined || to === undefined ? [] : [[from, to] as const];
    }),
  };
}
