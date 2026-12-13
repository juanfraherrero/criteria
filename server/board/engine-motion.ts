import { type Spring1, type Vec, settled, springStep } from './engine-drag.js';

// Settle a displacement to zero with a short spring. It runs only until it
// has settled: nothing here moves on its own. With reduced motion it jumps
// to the end. Returns a function that stops it where it is.
export function spring(
  from: Vec,
  velocity: Vec,
  reduced: boolean,
  apply: (offset: Vec) => void,
  done?: () => void,
) {
  if (reduced || (from.x === 0 && from.y === 0 && !velocity.x && !velocity.y)) {
    apply({ x: 0, y: 0 });
    done?.();
    return () => undefined;
  }
  let sx: Spring1 = { x: from.x, v: velocity.x };
  let sy: Spring1 = { x: from.y, v: velocity.y };
  let frame = 0;
  let last = 0;
  const tick = (now: number) => {
    // A fixed small step keeps the spring stable if a frame is late.
    const dt = Math.min(1 / 30, last ? (now - last) / 1000 : 1 / 60);
    last = now;
    sx = springStep(sx, dt);
    sy = springStep(sy, dt);
    if (settled(sx) && settled(sy)) {
      frame = 0;
      apply({ x: 0, y: 0 });
      done?.();
      return;
    }
    apply({ x: sx.x, y: sy.x });
    frame = requestAnimationFrame(tick);
  };
  apply(from);
  frame = requestAnimationFrame(tick);
  return () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };
}
