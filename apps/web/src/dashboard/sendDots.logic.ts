const SPACING = 2.6;
const CORNER = 11;
const REACH = 17;

export interface Dots {
  readonly count: number;
  readonly homeX: Float32Array;
  readonly homeY: Float32Array;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly speedX: Float32Array;
  readonly speedY: Float32Array;
  /** Brightness at rest: a burning rim, a halo outside it, a faint field inside. */
  readonly light: Float32Array;
}

/** A grid of dots over `width` x `height`, lit along a rounded key inset by `bleed`. */
export function createDots(width: number, height: number, bleed: number): Dots {
  const homeX: number[] = [];
  const homeY: number[] = [];
  const light: number[] = [];
  const halfWidth = width / 2 - bleed - CORNER;
  const halfHeight = height / 2 - bleed - CORNER;
  for (let y = SPACING / 2; y < height; y += SPACING) {
    for (let x = SPACING / 2; x < width; x += SPACING) {
      const dx = Math.abs(x - width / 2) - halfWidth;
      const dy = Math.abs(y - height / 2) - halfHeight;
      // Signed distance to the key's edge: negative inside, positive outside.
      const edge =
        Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - CORNER;
      const glow =
        Math.exp(-((edge / 1.5) ** 2)) +
        0.4 * Math.exp(-Math.abs(edge) / 3.2) +
        (edge < 0 ? 0.1 : 0);
      if (glow < 0.03) continue;
      homeX.push(x);
      homeY.push(y);
      light.push(Math.min(1, glow));
    }
  }
  return {
    count: homeX.length,
    homeX: Float32Array.from(homeX),
    homeY: Float32Array.from(homeY),
    x: Float32Array.from(homeX),
    y: Float32Array.from(homeY),
    speedX: new Float32Array(homeX.length),
    speedY: new Float32Array(homeX.length),
    light: Float32Array.from(light),
  };
}

/** One frame: every dot springs home, except where the pointer holds it off. True while any moves. */
export function stepDots(dots: Dots, pointer: { x: number; y: number } | null): boolean {
  let moving = false;
  for (let index = 0; index < dots.count; index++) {
    let targetX = dots.homeX[index]!;
    let targetY = dots.homeY[index]!;
    if (pointer) {
      const dx = targetX - pointer.x;
      const dy = targetY - pointer.y;
      const distance = Math.hypot(dx, dy) || 1;
      if (distance < REACH) {
        const push = (REACH - distance) * 0.75;
        targetX += (dx / distance) * push;
        targetY += (dy / distance) * push;
      }
    }
    const speedX = (dots.speedX[index]! + (targetX - dots.x[index]!) * 0.16) * 0.78;
    const speedY = (dots.speedY[index]! + (targetY - dots.y[index]!) * 0.16) * 0.78;
    if (Math.abs(speedX) + Math.abs(speedY) < 0.01) {
      dots.x[index] = targetX;
      dots.y[index] = targetY;
      dots.speedX[index] = 0;
      dots.speedY[index] = 0;
      continue;
    }
    moving = true;
    dots.x[index]! += speedX;
    dots.y[index]! += speedY;
    dots.speedX[index] = speedX;
    dots.speedY[index] = speedY;
  }
  return moving;
}

/** Knocks every dot outwards from a point; `stepDots` brings them back. */
export function pulse(dots: Dots, x: number, y: number): void {
  for (let index = 0; index < dots.count; index++) {
    const dx = dots.homeX[index]! - x;
    const dy = dots.homeY[index]! - y;
    const distance = Math.hypot(dx, dy) || 1;
    dots.speedX[index]! += (dx / distance) * 1.6;
    dots.speedY[index]! += (dy / distance) * 1.6;
  }
}
