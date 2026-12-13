# Criteria landing

The marketing site serves English at `/` and Spanish at `/es.html`. Both pages include a silent 90-second demo, a side-by-side experiment, a waitlist and a separate team pilot form. This directory builds independently from the workspace and the API.

## Run locally

Use Node 24. There are no runtime packages to install. Run from this directory.

```sh
npm test
npm start
```

Open [English](http://127.0.0.1:4188/) or [Spanish](http://127.0.0.1:4188/es.html). Edit copy in `build.mjs`. Run `npm run build` to regenerate the HTML, sitemap and robots.txt. The startup script runs this step too. The edge case illustration introduces the search experiment. The scores refer only to the five pairs of sessions in `trials.json`.

At 0:48 the demo compares the two sessions in pair 2. At 1:00 it summarizes the team-selected hint and at 1:10 it shows the outcomes for all ten sessions. The experiment details include the original search queries and the scoring rule. Link to a paused frame with a time in whole seconds, for example [English at 0:50](https://criteria.ar/#demo=50) or [Spanish at 0:50](https://criteria.ar/es.html#demo=50).

## Animated use cases

Open [English](http://127.0.0.1:4188/#use-cases) or [Spanish](http://127.0.0.1:4188/es.html#use-cases). The diagrams show how guidance travels across sessions, developers and teams. Each diagram plays once for four seconds when scrolled into view. Use the comparison buttons to inspect either state or the controls on each card to pause and replay it. With reduced motion, the controls switch states immediately.

Edit the copy and SVG diagrams in `use-cases.mjs`. The animations and layout live in `public/use-cases.js` and `public/use-cases.css`.

## Agent onboarding

Open `/#install` or `/es.html#install`. Choose Claude Code or Codex and copy the prompt into a chat for the target project. The expanded preview contains exactly the text copied. If clipboard access is unavailable, the page selects it for manual copying.

The release requires access to the Criteria GitHub repository. The setup prompt uses project scope and asks the agent to check for an existing configuration first. Server enrollment is separate. Update the pinned release in `setup.mjs` and its test when changing versions. When downloads become public, update the access link in `build.mjs`.

## Production on Cloudflare

The production landing runs on Cloudflare Workers. Only `public/` and the Worker bundle ship. The waitlist is stored in D1. The app at `app.criteria.ar` uses a separate Cloudflare Tunnel to the workspace proxy on the VPS. The Workers deployment is independent from the app's deployment job.

From this directory, use Wrangler 4 with the Cloudflare account that owns `criteria.ar`. If you have multiple accounts, set `CLOUDFLARE_ACCOUNT_ID` to the matching account. Keep the D1 database configured in `wrangler.jsonc` across deployments.

```sh
wrangler login
npm test
npm run build
wrangler deploy --dry-run
wrangler deploy
```

The production schema is already installed. For a fresh database, update its name and ID, then run `wrangler d1 execute criteria-landing-waitlist --remote --file=schema.sql` with the new name before deploying. To test locally, use `wrangler d1 execute criteria-landing-waitlist --local --file=schema.sql` and `wrangler dev --local`.

Use an authorized Wrangler login to export production contacts locally. Keep exports outside `public/` and out of Git.

```sh
umask 077
node --no-warnings leads.mjs --d1 > requests-waitlist.csv
node --no-warnings leads.mjs --d1 --pilots > requests-pilots.csv
```

## Optional self-hosted deployment

The workspace deployment job only ships the API and the workspace. Run this Compose project separately from a checkout of the reviewed revision. It listens on the server's loopback interface. Set `LANDING_PORT` to change the host port.

```sh
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:4188/api/waitlist
curl -fsS http://127.0.0.1:4188/sitemap.xml
```

Suggested [Cloudflare Tunnel routes](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/) when the connector runs on the same host as both services. Preserve the original host header. Enable HTTPS redirects at the edge. Keep the workspace's sign-in enabled and restrict its audience to the team before publishing that route.

| Public hostname | Local HTTP service | Expected behavior |
|---|---|---|
| `criteria.ar` | `http://127.0.0.1:4188` | Landing and signup API |
| `www.criteria.ar` | `http://127.0.0.1:4188` | Permanent redirect to the apex with path and query intact |
| `app.criteria.ar` | `http://127.0.0.1:4183` | Existing workspace proxy redirects the root to `/criteria/` |

Use the workspace proxy for the app. Keep the Postgres and ingestion services outside these routes. Verify the landing, a signup, and the workspace login over HTTPS. Submit `https://criteria.ar/sitemap.xml` to Google Search Console once DNS and HTTPS work. Only the two public language variants are listed.

## Manage self-hosted signups

The server stores email, optional company, language and UTC timestamp in SQLite. Each normalized email counts once per purpose. The public waitlist endpoint returns only the total. Email verification and follow-up are manual. The named volume `signups` persists across container replacement. Back up that volume before moving hosts.

Run exports from this directory and keep the files private.

```sh
docker compose exec -T site node --no-warnings leads.mjs > requests-waitlist.csv
docker compose exec -T site node --no-warnings leads.mjs --pilots > requests-pilots.csv
```

When running Node directly, use `node leads.mjs` or `node leads.mjs --pilots` with the same `DATA_DIR` as the server (default `.data/`). Keep data and exports outside `public/`.

## Assets

[Geist and Geist Mono](https://github.com/vercel/geist-font) and [Lobe Icons](https://github.com/lobehub/lobe-icons) are served locally. License texts are in `credits/`.
