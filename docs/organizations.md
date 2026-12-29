# Organizations, repositories and access

How one Criteria server holds the work of one or more organizations, who can
read and write what, and how people and agents get access. The schema is in
`server/src/db/schema.ts`; the code in `server/src/auth/`.

## The model

```
organization ──< membership >── user ──< api_token
     │                                      (one per machine or bot)
     ├──< repository   (a GitHub owner/name, owned by exactly one organization)
     └──< installation (one `criteria` on one machine) ──< session ──< event
```

- **Organization**: the tenant. Every session, event, repository, insight
  and replay belongs to exactly one. A server starts with `default` (the
  all-zero id), which owns everything recorded before organizations existed
  and whatever the legacy `INGEST_TOKEN` sends.
- **User**: a person or a bot. `login` is their GitHub login, so an owner can
  add someone before they first sign in with GitHub, and the two link up.
- **Membership**: user × organization × role. `owner` and `admin` manage
  members, repositories, tokens and the organization's GitHub owners;
  `member` records, reads and runs analysis. Owners make owners; an
  organization always keeps one.
- **API token** (`crt_` + 40 base62): what `criteria` sends as
  `Authorization: Bearer`. It belongs to one user in one organization. The
  server stores only its SHA-256; it's shown once. A token works only while
  it's unrevoked, unexpired, its user is enabled and still a member: removing
  a member or disabling a user cuts every token at once.
- **Repository**: `owner/name` on GitHub, owned by **one** organization per
  server. The derived tables (features, attempts, insights, groups, replays)
  are keyed by that name, so ownership decides who sees them.
- **Installation**: one machine's `criteria`. It registers on its first batch
  in the organization of the token that sent it, and stays there: a token of
  another organization gets **409** (`criteria login` to a new organization
  starts a new installation ID).

### How a repository joins an organization

Each organization lists **GitHub owners** (orgs or users, e.g. `acme`). When
a member records a session in a repository nobody owns yet:

1. the organization lists the repository's owner → it's claimed;
2. another organization lists that owner → it's left for that one;
3. nobody lists it and this organization lists no owners → claimed (the
   single-team default: a fresh organization takes whatever its people use);
4. otherwise it stays unclaimed: the events are kept in the member's
   organization, but no analysis runs on that repository.

Owners can also add or release a repository by hand (settings page or admin
CLI). A repository another organization owns is a **404** everywhere, so a
caller learns nothing about other tenants.

## Access paths

| Who | Credential | Gets |
|---|---|---|
| `criteria` on a developer's machine (hooks, flush, advise, analyze, eval) | personal API token from `criteria login` | the `/v1` API, in the token's organization |
| CI or a bot | an API token an admin created for a bot user | the same |
| A person in the browser | session cookie (HMAC-signed: expiry, organization, user) from GitHub sign-in, a personal token, or the master password | `/ui`, in the cookie's organization; membership is re-checked on every request |
| Server administrator | master password (`UI_PASSWORD_HASH`), or the admin CLI on the host | every organization; creates organizations |
| Old installs | legacy `INGEST_TOKEN` | the `/v1` API as owner of `default`. Optional; leave it unset on new servers |

### `criteria login` (device flow)

Harness-agnostic: it needs only a terminal and a browser, and the GitHub
token never reaches the developer's machine.

```
criteria login --server https://criteria.acme.dev
  │ POST /v1/auth/device {clientName: hostname}   (public, 10/min per IP)
  │ ← deviceCode (secret, polled with), userCode ABCD-EFGH, verification URL (10 min)
  │ opens https://criteria.acme.dev/ui/device?code=ABCD-EFGH
  │                         person signs in (GitHub / token / master password),
  │                         sees the machine's name, approves for their organization
  │ POST /v1/auth/device/token {deviceCode}  every 3 s → pending … approved
  │ ← token (created at this moment, returned once), organization, user
  └ saved in ~/.criteria/config.json (0600)
```

`criteria install --server URL` without a token does the same, and the
installer does it with `CRITERIA_SERVER=URL`. Approving with the master
password asks whose device it is (that user is created and added).

### GitHub sign-in

An OAuth App (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, callback
`PUBLIC_URL/ui/auth/github/callback`, scopes `read:user user:email read:org`).
On callback the server reads the account and its **active** organization
memberships, finds or creates the user (by GitHub id, then by login), and adds
them as `member` to every organization listing their login or one of their
GitHub organizations. The GitHub access token is used for those reads and
dropped. Someone in no organization gets a page saying to ask an owner.

`read:org` matters: without it GitHub hides private memberships. If the
GitHub organization restricts OAuth Apps, an owner must approve the app there.

## Security notes

- Tokens: ~238 bits of entropy, stored as SHA-256 (fast hashing is fine at
  that entropy; lookups stay a single indexed query). `last_used_at` is
  updated at most every 5 minutes.
- Cookies: `HttpOnly`, `SameSite=Strict`, `Secure` when `PUBLIC_URL` is
  https, path `/ui`. The org and user are inside the signed payload, so
  editing the cookie can't switch tenants. GitHub's callback answers with a
  small same-site page instead of a 302, because a Strict cookie set during
  a navigation that started on github.com isn't sent on its redirect. The
  OAuth `state` is a random value in a `SameSite=Lax` cookie scoped to the
  callback path.
- Rate limits: failed sign-ins 5 per 15 min per IP; device codes 10 per
  minute; polls 60 per minute. With `TRUST_PROXY=1` the IP comes from the
  proxy's `X-Forwarded-For`; set it only when a proxy is in front.
- Transport: records hold prompts, file contents and any secret an agent saw.
  Serve over HTTPS (`deploy/setup.sh --domain` puts Caddy in front with a
  Let's Encrypt certificate). Plain HTTP only on a private network.
- Database: the app connects as `criteria_writer`. It may update and delete
  the organization tables (tokens get revoked, members leave) but still
  can't update or delete `events`.
- Tenancy checks live at the edges: every `/v1` and `/ui/api` endpoint that
  takes a repository calls `AuthService.assertRepo`; endpoints without one
  (sessions, events, summaries) filter by the principal's organization in SQL.
  The e2e test `test/organizations.e2e-spec.ts` proves both.

## Choices and alternatives

- **Personal tokens over GitHub tokens on the client.** A GitHub token on
  every laptop would be a broad credential (repo access) sent with every
  hook; Criteria's token can only write traces to one organization, and is
  revoked in one click.
- **Device flow over copy-pasting tokens.** No secret goes through chat or
  email; each machine gets its own token, visible and revocable.
  Pasting a token (`criteria install --token`) still works for CI.
- **One owner per repository** keeps every derived table as it was (keyed
  by name) and makes the 404 rule trivial. Two organizations analysing the
  same repository would need per-organization derived rows: not needed for
  self-hosting, where a server usually serves one company.
- **GitHub first, OIDC later.** GitHub covers "everyone in our GitHub org
  can sign in". A generic OIDC provider (Keycloak, Authentik, Okta, a
  self-hosted Gitea/Forgejo) fits the same shape: `exchangeCode` returns an
  identity and a list of groups, and `autoJoin` maps groups to organizations.
  See [backlog.md](backlog.md).

## Operating it

- First organization: `deploy/setup.sh --org NAME --owner LOGIN` (or
  `node dist/admin.js init …` inside the API container). It prints the
  owner's token, which also signs in to the UI.
- Day to day: `/ui/settings` (members, roles, repositories, GitHub owners,
  tokens). The admin CLI (`node dist/admin.js help`) does the same from the
  host, plus `user disable`.
- Leaving the legacy token: create organizations and tokens, run
  `criteria login` on each machine (a new installation in the new
  organization), then unset `INGEST_TOKEN`. Data recorded before stays in
  `default`; an owner of the new organization can't see it unless the
  master password adds them to `default`.
