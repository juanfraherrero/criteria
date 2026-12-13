// Drag and spring arithmetic for the Engine canvas. Pure: no DOM here.

export interface Vec {
  x: number;
  y: number;
}
export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const ZERO: Vec = { x: 0, y: 0 };
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });

export const moved = (a: Vec, b: Vec, threshold: number) =>
  Math.hypot(a.x - b.x, a.y - b.y) >= threshold;

// The offset a dragged group has when the pointer is at `now`.
export const dragOffset = (origin: Vec, start: Vec, now: Vec): Vec =>
  add(origin, sub(now, start));

const clampAxis = (
  offset: number,
  start: number,
  size: number,
  min: number,
  max: number,
) => {
  if (size >= max - min) return 0; // no room: stay in place
  return Math.min(max - size - start, Math.max(min - start, offset));
};

// Keep a group inside the canvas. `base` is where the group sits with no
// offset, `bounds` the canvas.
export function clampOffset(offset: Vec, base: Rect, bounds: Rect): Vec {
  return {
    x: clampAxis(
      offset.x,
      base.left,
      base.width,
      bounds.left,
      bounds.left + bounds.width,
    ),
    y: clampAxis(
      offset.y,
      base.top,
      base.height,
      bounds.top,
      bounds.top + bounds.height,
    ),
  };
}

export const shift = (r: Rect, v: Vec): Rect => ({
  ...r,
  left: r.left + v.x,
  top: r.top + v.y,
});

// How far a neighbour yields to the group being dragged: nothing beyond
// `reach` pixels, up to `max` pixels away from it when touching.
export function giveWay(dragged: Rect, other: Rect, reach = 28, max = 14): Vec {
  const gapX = Math.max(
    0,
    other.left - (dragged.left + dragged.width),
    dragged.left - (other.left + other.width),
  );
  const gapY = Math.max(
    0,
    other.top - (dragged.top + dragged.height),
    dragged.top - (other.top + other.height),
  );
  const gap = Math.hypot(gapX, gapY);
  if (gap >= reach) return ZERO;
  const dx = other.left + other.width / 2 - (dragged.left + dragged.width / 2);
  const dy = other.top + other.height / 2 - (dragged.top + dragged.height / 2);
  const len = Math.hypot(dx, dy) || 1;
  const k = (max * (1 - gap / reach)) / len;
  return { x: dx * k, y: dy * k };
}

export interface Sample extends Vec {
  t: number;
}

// Pointer velocity (px per second) over the last `windowMs`.
export function releaseVelocity(samples: Sample[], windowMs = 80): Vec {
  const last = samples.at(-1);
  if (!last) return ZERO;
  const first = samples.find((s) => last.t - s.t <= windowMs) ?? last;
  const dt = (last.t - first.t) / 1000;
  return dt > 0
    ? { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt }
    : ZERO;
}

export interface Spring1 {
  x: number;
  v: number;
}

// One step of a damped spring pulling x to 0 (semi-implicit Euler). The
// defaults settle in about a quarter of a second with a small overshoot.
export function springStep(
  s: Spring1,
  dt: number,
  stiffness = 380,
  damping = 24,
): Spring1 {
  const v = s.v + (-stiffness * s.x - damping * s.v) * dt;
  return { x: s.x + v * dt, v };
}

export const settled = (s: Spring1, epsilon = 0.15) =>
  Math.abs(s.x) < epsilon && Math.abs(s.v) < epsilon * 4;
