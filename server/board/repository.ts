import { Check, ChevronsUpDown } from 'lucide';
import { endpoint } from './live.js';
import { el, icon, link, heading } from './ui.js';
import type { Feature } from '../src/criteria/workspace.js';
import './repository.css';

function ownerPhoto(repo: string) {
  const owner = repo.split('/')[0];
  const photo = el('span', 'owner-photo', owner[0].toUpperCase());
  photo.title = 'GitHub owner @' + owner;
  photo.setAttribute('aria-hidden', 'true');
  const img = el('img');
  img.alt = '';
  img.onload = () => photo.replaceChildren(img);
  img.src = endpoint('api/avatars/' + encodeURIComponent(owner));
  return photo;
}

export function featureHeading(feature: Feature) {
  const title = heading(feature.title, feature.description);
  if (feature.repo)
    title.querySelector('.subtitle')!.prepend(ownerPhoto(feature.repo));
  return title;
}

export function featureReference(repo: string, ref: string) {
  const label = el(
    'small',
    'feature-ref',
    ownerPhoto(repo),
    el('span', '', repo.split('/')[1]),
    el('span', 'code', ref),
  );
  label.title = repo;
  return label;
}

function repositoryLabel(repo: string) {
  const [owner, name] = repo.split('/');
  return el(
    'span',
    'repo-name',
    ownerPhoto(repo),
    el('span', 'repo-owner', owner),
    el('span', 'slash', '/'),
    el('span', 'repo-title', name),
  );
}

export function repositoryPicker(
  repos: string[],
  current: string,
  href: (repo: string) => string,
) {
  const button = el(
    'button',
    'repo-trigger',
    repositoryLabel(current),
    icon(ChevronsUpDown),
  );
  button.setAttribute('aria-label', 'Repository: ' + current);
  button.title = current;
  const menu = el('nav', 'repo-options', el('p', '', 'Repositories'));
  menu.setAttribute('aria-label', 'Repositories');
  menu.popover = 'auto';
  button.popoverTargetElement = menu;
  const links = repos.map((repo) => {
    const item = link(href(repo), '', repositoryLabel(repo));
    item.title = repo;
    item.setAttribute('aria-label', repo);
    if (repo === current) {
      item.setAttribute('aria-current', 'true');
      item.append(icon(Check));
    }
    item.onclick = () => menu.hidePopover();
    menu.append(item);
    return item;
  });
  const selected = links[repos.indexOf(current)];
  button.onkeydown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      menu.showPopover({ source: button });
      selected.focus();
    }
  };
  menu.onkeydown = (event) => {
    const i = links.indexOf(document.activeElement as HTMLAnchorElement);
    const n = links.length;
    const target = {
      ArrowDown: (i + 1) % n,
      ArrowUp: (i + n - 1) % n,
      Home: 0,
      End: n - 1,
    }[event.key];
    if (target !== undefined) {
      event.preventDefault();
      links[target].focus();
    }
  };
  return el('div', 'repo-picker', button, menu);
}
