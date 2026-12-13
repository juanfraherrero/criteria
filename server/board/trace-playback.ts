import type { GraphMotion } from './motion.js';
import { el } from './ui.js';

export function tracePlayback(graph: HTMLOListElement, motion: GraphMotion) {
  const steps = [...graph.querySelectorAll<HTMLElement>('.flow-step')];
  if (steps.length < 2) return [];
  const previous = el('button', 'step-button', '←');
  const next = el('button', 'step-button', '→');
  previous.setAttribute('aria-label', 'Previous trace step');
  next.setAttribute('aria-label', 'Next trace step');
  const status = el('span', 'step-status');
  status.setAttribute('role', 'status');
  const marker = el('i', 'trace-marker');
  marker.setAttribute('aria-hidden', 'true');
  let current = 0;

  function select(index: number) {
    steps[current].removeAttribute('aria-current');
    current = index;
    const step = steps[index];
    step.setAttribute('aria-current', 'step');
    status.textContent = `Step ${index + 1} of ${steps.length} · ${step.querySelector('strong')!.textContent}`;
    previous.disabled = index === 0;
    next.disabled = index === steps.length - 1;
  }

  function move(direction: number) {
    const target = current + direction;
    const source = steps[Math.min(current, target)];
    const path = source.querySelector<SVGPathElement>('.flow-edge path')!;
    const distance = path.getTotalLength();
    select(target);
    const bounds = steps[target].getBoundingClientRect();
    if (bounds.bottom > window.innerHeight || bounds.top < 85) {
      steps[target].scrollIntoView({
        block: 'center',
        behavior: motion.reducedMotion ? 'instant' : 'smooth',
      });
    }
    source.append(marker);
    motion.animate(graph, 480, (t) => {
      if (t === 1) {
        marker.remove();
        return;
      }
      const point = path.getPointAtLength(
        distance * (direction > 0 ? t : 1 - t),
      );
      marker.style.left = point.x + '%';
      marker.style.bottom = 28 - point.y + 'px';
    });
  }
  previous.onclick = () => move(-1);
  next.onclick = () => move(1);
  select(0);
  return [el('div', 'trace-controls', status, previous, next)];
}
