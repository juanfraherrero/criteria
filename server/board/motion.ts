import { CubicInterpolant, ZeroSlopeEnding } from 'three';

// Sample one ease-in/ease-out curve for all marks. Drawing the result on the
// original link or bar preserves its hit target and keyboard focus.
const unit = new Float64Array([0, 0.5, 1]);
const easing = new CubicInterpolant(unit, unit, 1);
easing.settings = { endingStart: ZeroSlopeEnding, endingEnd: ZeroSlopeEnding };

export class GraphMotion {
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly animations = new Map<Element, (now: number) => boolean>();
  private frame = 0;

  constructor() {
    this.reduced.addEventListener('change', this.finishIfReduced);
  }

  private finishIfReduced = () => {
    if (this.reduced.matches) this.finish();
  };

  private tick = (now: number) => {
    this.frame = 0;
    for (const [mark, draw] of this.animations) {
      if (draw(now)) this.animations.delete(mark);
    }
    if (this.animations.size) this.frame = requestAnimationFrame(this.tick);
  };

  get reducedMotion() {
    return this.reduced.matches;
  }

  cancel(mark: Element) {
    const stopped = this.animations.delete(mark);
    if (!this.animations.size) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
    return stopped;
  }

  animate(mark: Element, ms: number, draw: (progress: number) => void) {
    this.animations.delete(mark);
    if (this.reduced.matches) {
      draw(1);
      return;
    }
    const start = performance.now();
    draw(0);
    this.animations.set(mark, (now) => {
      const elapsed = (now - start) / ms;
      draw(easing.evaluate(elapsed)[0]);
      return elapsed >= 1;
    });
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  }

  private finish() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    for (const draw of this.animations.values()) draw(Infinity);
    this.animations.clear();
  }

  dispose() {
    this.reduced.removeEventListener('change', this.finishIfReduced);
    cancelAnimationFrame(this.frame);
    this.animations.clear();
  }
}

// Keyboard focus and pointer hover use the same graph selection. When the
// pointer leaves, restore the selection to the link that still has focus.
export function inspectMarks<T extends Element>(
  marks: T[],
  select: (mark: T | undefined) => void,
) {
  let hovered: T | undefined;
  let focused: T | undefined;
  for (const mark of marks) {
    mark.addEventListener('pointerenter', () => {
      hovered = mark;
      select(mark);
    });
    mark.addEventListener('pointerleave', () => {
      hovered = undefined;
      select(focused);
    });
    mark.addEventListener('focusin', () => {
      focused = mark;
      select(mark);
    });
    mark.addEventListener('focusout', () => {
      focused = undefined;
      select(hovered);
    });
  }
}
