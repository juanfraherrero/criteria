import { z } from 'zod';
import type { GithubIdentity } from './auth.service.js';

// GitHub sign-in (an OAuth App): authorize → callback with a code → exchange
// it for an access token → read the account and its organizations. The token
// is used for these reads only and never stored.
export interface GithubOAuthConfig {
  clientId: string;
  clientSecret: string;
  webUrl: string; // https://github.com (or a GitHub Enterprise host)
  apiUrl: string; // https://api.github.com
}

// read:org lets us see private organization memberships, which is how a
// person joins the organizations that list their GitHub organization.
export const GITHUB_SCOPES = 'read:user user:email read:org';

export function authorizeUrl(
  c: GithubOAuthConfig,
  redirectUri: string,
  state: string,
): string {
  const u = new URL('/login/oauth/authorize', c.webUrl);
  u.searchParams.set('client_id', c.clientId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('scope', GITHUB_SCOPES);
  u.searchParams.set('state', state);
  u.searchParams.set('allow_signup', 'false');
  return u.toString();
}

const tokenResponse = z.looseObject({ access_token: z.string().min(1) });
const userResponse = z.looseObject({
  id: z.number().int(),
  login: z.string(),
  name: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
});
const membershipsResponse = z.array(
  z.looseObject({ organization: z.looseObject({ login: z.string() }) }),
);

export async function exchangeCode(
  c: GithubOAuthConfig,
  code: string,
  redirectUri: string,
  fetcher: typeof fetch = fetch,
): Promise<GithubIdentity> {
  const tokenRes = await fetcher(
    new URL('/login/oauth/access_token', c.webUrl),
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: c.clientId,
        client_secret: c.clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  const token = tokenResponse.safeParse(
    await tokenRes.json().catch(() => null),
  );
  if (!tokenRes.ok || !token.success)
    throw new Error('GitHub refused the sign-in code');
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token.data.access_token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const get = async (path: string) => {
    const r = await fetcher(new URL(path, c.apiUrl), {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`GitHub ${path}: ${r.status}`);
    return r.json();
  };
  const user = userResponse.parse(await get('/user'));
  const memberships = membershipsResponse.safeParse(
    await get('/user/memberships/orgs?state=active&per_page=100').catch(
      () => [],
    ),
  );
  return {
    id: user.id,
    login: user.login,
    name: user.name ?? null,
    email: user.email ?? null,
    orgs: memberships.success
      ? memberships.data.map((m) => m.organization.login)
      : [],
  };
}
