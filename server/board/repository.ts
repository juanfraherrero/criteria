import { address } from './routes.js';
import { picker } from './picker.js';
import { el, heading } from './ui.js';
import type { Feature } from '../src/criteria/workspace.js';
import './repository.css';

function ownerPhoto(repo: string) {
  const owner = repo.split('/')[0];
  const photo = el('span', 'owner-photo');
  photo.dataset.initial = owner[0].toUpperCase();
  photo.title = 'GitHub owner @' + owner;
  photo.setAttribute('aria-hidden', 'true');
  const img = el('img');
  img.alt = '';
  img.onload = () => photo.replaceChildren(img);
  img.src = address('api/avatars/' + encodeURIComponent(owner));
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
  const root = picker(
    'Repository',
    repos.map((repo) => ({ label: repo, value: repo, href: href(repo) })),
    current,
    undefined,
    repositoryLabel,
  );
  root.classList.add('repo-picker');
  return root;
}
