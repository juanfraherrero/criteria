import { autoJoin, canManage, claimant, slugify, SLUG_RE } from './rules.js';

const acme = { id: 'acme', githubOwners: ['acme', 'Acme-Labs'] };
const open = { id: 'open', githubOwners: [] };
const other = { id: 'other', githubOwners: ['other'] };
const all = [acme, open, other];

describe('claimant', () => {
  it('gives a repository to the organization that lists its owner, case aside', () => {
    expect(claimant('ACME/shop', acme, all)).toBe('acme');
    expect(claimant('acme-labs/x', acme, all)).toBe('acme');
  });

  it('never lets another organization take a listed owner’s repository', () => {
    expect(claimant('acme/shop', open, all)).toBeNull();
    expect(claimant('acme/shop', other, all)).toBeNull();
  });

  it('lets an organization without owners take what nobody lists', () => {
    expect(claimant('someone/tool', open, all)).toBe('open');
  });

  it('keeps an organization with owners to its own', () => {
    expect(claimant('someone/tool', acme, all)).toBeNull();
  });
});

describe('autoJoin', () => {
  it('joins organizations listing the login or one of its GitHub organizations', () => {
    expect(autoJoin(['juan', 'ACME'], all)).toEqual(['acme']);
    expect(autoJoin(['other'], all)).toEqual(['other']);
    expect(autoJoin(['nobody'], all)).toEqual([]);
  });

  it('never joins an organization that lists no owners', () => {
    expect(autoJoin(['anything'], [open])).toEqual([]);
  });
});

describe('roles and slugs', () => {
  it('lets owners and admins manage, not members', () => {
    expect([
      canManage('owner'),
      canManage('admin'),
      canManage('member'),
    ]).toEqual([true, true, false]);
  });

  it('turns a name into a valid slug', () => {
    for (const name of ['Acme Inc.', 'Ñandú Labs', '  --x--  ', '!!!'])
      expect(slugify(name)).toMatch(SLUG_RE);
    expect(slugify('Acme Inc.')).toBe('acme-inc');
  });
});
