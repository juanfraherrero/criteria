import { Check, ChevronsUpDown } from 'lucide';
import { el, icon, link } from './ui.js';
import './picker.css';

interface Choice {
  value: string;
  label: string;
  href?: string;
}

export function picker(
  label: string,
  options: Choice[],
  value: string,
  change?: (value: string) => void,
  display = (text: string) => el('span', 'picker-label', text),
) {
  const trigger = el('button', 'picker-trigger');
  trigger.type = 'button';
  const menu = el('div', 'picker-menu', el('p', '', label));
  const root = el('div', 'picker', trigger, menu);
  root.dataset.label = label;
  menu.popover = 'auto';
  trigger.popoverTargetElement = menu;

  function select(choice: Choice) {
    root.dataset.value = choice.value;
    trigger.replaceChildren(display(choice.label), icon(ChevronsUpDown));
    trigger.title = choice.label;
    trigger.setAttribute('aria-label', label + ': ' + choice.label);
    items.forEach((item, i) => {
      if (options[i] === choice) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    });
  }

  const items = options.map((choice) => {
    const item = choice.href
      ? link(choice.href, 'picker-item')
      : el('button', 'picker-item');
    item.append(display(choice.label), icon(Check));
    item.setAttribute('aria-label', choice.label);
    item.onclick = (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
        return;
      menu.hidePopover();
      trigger.focus({ preventScroll: true });
      if (!choice.href && choice.value !== root.dataset.value) {
        select(choice);
        change!(choice.value);
      }
    };
    menu.append(item);
    return item;
  });
  select(options.find((o) => o.value === value)!);
  function current() {
    return items[options.findIndex((o) => o.value === root.dataset.value)];
  }
  trigger.onkeydown = (event) => {
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      menu.showPopover({ source: trigger });
      current().focus();
    }
  };
  menu.ontoggle = () => {
    if (menu.matches(':popover-open'))
      current().scrollIntoView({ block: 'nearest' });
  };
  menu.onkeydown = (event) => {
    const index = items.findIndex((item) => item === document.activeElement);
    const n = items.length;
    const target = {
      ArrowDown: (index + 1) % n,
      ArrowUp: (index + n - 1) % n,
      Home: 0,
      End: n - 1,
    }[event.key];
    if (target !== undefined) {
      event.preventDefault();
      items[target].focus();
    } else if (event.key === ' ' && index >= 0) {
      event.preventDefault();
      items[index].click();
    } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
      const start = index + 1;
      const offset = [
        ...options.slice(start),
        ...options.slice(0, start),
      ].findIndex((o) =>
        o.label.toLowerCase().startsWith(event.key.toLowerCase()),
      );
      if (offset >= 0) items[(start + offset) % n].focus();
    }
  };
  root.addEventListener('focusout', (event) => {
    if (
      event.relatedTarget instanceof Node &&
      !root.contains(event.relatedTarget)
    )
      menu.hidePopover();
  });
  return root;
}
