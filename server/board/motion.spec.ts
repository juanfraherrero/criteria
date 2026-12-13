import { GraphMotion } from './motion.js';

describe('graph motion', () => {
  let preference: EventTarget & { matches: boolean };
  let motion: GraphMotion;
  const mark = {} as Element;

  beforeEach(() => {
    vi.useFakeTimers();
    preference = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal('matchMedia', () => preference);
    vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) =>
      setTimeout(() => tick(performance.now()), 16),
    );
    vi.stubGlobal('cancelAnimationFrame', clearTimeout);
    motion = new GraphMotion();
  });
  afterEach(() => {
    motion.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('draws intermediate frames and stops at the target', () => {
    const draw = vi.fn();
    motion.animate(mark, 160, draw);
    expect(draw).toHaveBeenLastCalledWith(0);
    vi.advanceTimersByTime(80);
    expect(draw).toHaveBeenLastCalledWith(0.5);
    vi.advanceTimersByTime(80);
    expect(draw).toHaveBeenLastCalledWith(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops replaced gestures and pending frames from a closed view', () => {
    const first = vi.fn();
    const last = vi.fn();
    motion.animate(mark, 160, first);
    motion.animate(mark, 160, last);
    vi.advanceTimersByTime(16);
    expect(first).toHaveBeenCalledTimes(1);
    expect(last).toHaveBeenCalledTimes(2);
    motion.dispose();
    vi.advanceTimersByTime(160);
    expect(last).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('interrupts one moving mark without stopping its neighbors', () => {
    const other = {} as Element;
    const first = vi.fn();
    const second = vi.fn();
    motion.animate(mark, 160, first);
    motion.animate(other, 160, second);
    vi.advanceTimersByTime(32);
    expect(motion.cancel(mark)).toBe(true);
    expect(motion.cancel(mark)).toBe(false);
    const count = first.mock.calls.length;
    vi.advanceTimersByTime(160);
    expect(first).toHaveBeenCalledTimes(count);
    expect(second).toHaveBeenLastCalledWith(1);
    motion.animate(mark, 160, first);
    motion.cancel(mark);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('finishes active and new gestures immediately when motion is reduced', () => {
    const draw = vi.fn();
    motion.animate(mark, 160, draw);
    preference.matches = true;
    preference.dispatchEvent(new Event('change'));
    expect(draw).toHaveBeenLastCalledWith(1);
    draw.mockClear();
    motion.animate(mark, 160, draw);
    expect(draw.mock.calls).toEqual([[1]]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
