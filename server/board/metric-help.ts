import { el } from './ui.js';

export type Explanation = [title: string, meaning: string, ...math: string[]];

// The link itself explains the row on focus. Its values share that tab stop.
export function explain<T extends HTMLElement>(
  target: T,
  info: Explanation,
  inLink = false,
) {
  target.setAttribute('aria-description', info.join(' '));
  let tip: HTMLElement | undefined;
  let timer: number;

  function show() {
    if (!target.isConnected || tip?.matches(':popover-open')) return;
    const [title, meaning, ...math] = info;
    const box = el(
      'div',
      'metric-tip',
      el('strong', '', title),
      el('p', '', meaning),
      ...math.map((line) => el('div', '', line)),
    );
    box.popover = 'hint';
    box.setAttribute('role', 'tooltip');
    box.onpointerleave = leave;
    box.ontoggle = () => {
      if (box.matches(':popover-open')) return;
      if (tip === box) target.classList.remove('show-tip');
      box.remove();
    };
    tip = box;
    target.classList.add('show-tip');
    // Keep the explanation outside the live region and the link's label.
    target.closest('main')!.append(box);
    box.showPopover();
  }

  function hide() {
    window.clearTimeout(timer);
    if (tip?.isConnected) tip.hidePopover();
  }
  // Allow the pointer to move from the value to the explanation.
  function leave() {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!tip?.matches(':hover')) hide();
    }, 120);
  }

  if (!inLink) {
    target.onfocus = () => {
      if (target.matches(':focus-visible')) show();
    };
    target.onblur = hide;
    if (target instanceof HTMLAnchorElement) return target;
    target.tabIndex = 0;
  }
  target.classList.add('explained');
  target.onpointerenter = (event) => {
    if (event.pointerType === 'touch') return;
    window.clearTimeout(timer);
    timer = window.setTimeout(show, 180);
  };
  target.onpointerleave = (event) => {
    if (event.pointerType !== 'touch') leave();
  };
  target.onclick = (event) => {
    if (inLink) {
      if (event.pointerType !== 'touch') return;
      event.preventDefault();
      event.stopPropagation();
    }
    show();
  };
  return target;
}
