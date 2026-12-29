import { z } from 'zod';
import { parseOwnerTokens } from '../analysis/github.js';
import { isPasswordHash } from '../viewer/auth.js';

// Every setting the app reads, checked once at startup: a missing or bad value
// stops the app with what's wrong, instead of failing on the first request.
// An optional secret: an empty value (as compose passes an unset one) is unset.
const optionalSecret = (name: string, min: number) =>
  z
    .string()
    .transform((v) => v || undefined)
    .refine(
      (v) => v === undefined || v.length >= min,
      `${name} looks too short to be a real key`,
    )
    .optional();

// An optional fraction: empty (as compose passes an unset one) is unset.
const optionalFraction = z.preprocess(
  (v) => (v === '' ? undefined : v),
  z.coerce.number().min(0).max(1).optional(),
);

const envSchema = z
  .object({
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    // Legacy: one shared token for the default organization, from before
    // personal tokens (docs/organizations.md). Optional; empty is unset.
    INGEST_TOKEN: z
      .string()
      .transform((v) => v || undefined)
      .refine(
        (v) => v === undefined || v.length >= 32,
        'INGEST_TOKEN must be at least 32 characters (openssl rand -hex 32)',
      )
      .optional(),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    // Where people reach the server (https://criteria.acme.dev): links in
    // `criteria login`, GitHub's callback, secure cookies. Empty is unset:
    // links then come from each request's Host.
    PUBLIC_URL: z
      .string()
      .transform((v) => (v ? v.replace(/\/+$/, '') : undefined))
      .pipe(z.url({ protocol: /^https?$/ }).optional())
      .optional(),
    // Behind a reverse proxy (Caddy in deploy/compose.yaml): trust its
    // X-Forwarded-* headers for the client IP and https. Off by default.
    TRUST_PROXY: z
      .string()
      .default('')
      .transform((v) => v === '1' || v === 'true'),
    // GitHub sign-in for the UI and `criteria login` (an OAuth App whose
    // callback is PUBLIC_URL/ui/auth/github/callback). Both or neither.
    GITHUB_CLIENT_ID: z
      .string()
      .transform((v) => v || undefined)
      .optional(),
    GITHUB_CLIENT_SECRET: optionalSecret('GITHUB_CLIENT_SECRET', 20),
    GITHUB_WEB_URL: z.url().default('https://github.com'),
    // The trace viewer (/ui): both set, or neither (the viewer is off). An
    // empty value counts as unset, as compose passes it.
    UI_PASSWORD_HASH: z
      .string()
      .transform((v) => v || undefined)
      .refine(
        (v) => v === undefined || isPasswordHash(v),
        'UI_PASSWORD_HASH must come from dist/viewer/hash-password.js',
      )
      .optional(),
    UI_SESSION_SECRET: z
      .string()
      .transform((v) => v || undefined)
      .refine(
        (v) => v === undefined || v.length >= 32,
        'UI_SESSION_SECRET must be at least 32 characters (openssl rand -hex 32)',
      )
      .optional(),
    // Analysis (docs/storage-design.md#derived-tables). Each is optional: the
    // app starts without them, and the work that needs one says so when run.
    // Without GITHUB_TOKEN only public repositories can be synced.
    ANTHROPIC_API_KEY: optionalSecret('ANTHROPIC_API_KEY', 20),
    VOYAGE_API_KEY: optionalSecret('VOYAGE_API_KEY', 20),
    GITHUB_TOKEN: optionalSecret('GITHUB_TOKEN', 20),
    // GitHub token per repository owner: `owner=token`, comma-separated
    // (`acme=ghp_x,other=ghp_y`). Wins over GITHUB_TOKEN for that owner's
    // repos. Empty (as compose passes an unset one) is none.
    GITHUB_OWNER_TOKENS: z
      .string()
      .default('')
      .transform((v, ctx) => {
        const r = parseOwnerTokens(v);
        if ('error' in r) {
          ctx.addIssue({
            code: 'custom',
            message: `GITHUB_OWNER_TOKENS: ${r.error}`,
          });
          return z.NEVER;
        }
        return r.tokens;
      }),
    // Advise: how similar (cosine) a prompt must be to recorded attempts
    // before their category's insights are added to it.
    ADVISE_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.35),
    // Advise fit thresholds (cosine, prompt intent to node centroid). Optional:
    // the defaults live in pipeline/deliver/block.ts (strong 0.5, weak 0.35).
    ADVISE_FIT_STRONG: optionalFraction,
    ADVISE_FIT_WEAK: optionalFraction,
    // Only tests point it elsewhere (a fake GitHub).
    GITHUB_API_URL: z.url().default('https://api.github.com'),
  })
  // The viewer (/ui) is on when UI_SESSION_SECRET is set: people sign in with
  // GitHub, a personal token, or the master password (UI_PASSWORD_HASH).
  .refine((e) => !e.UI_PASSWORD_HASH || e.UI_SESSION_SECRET, {
    message: 'UI_PASSWORD_HASH needs UI_SESSION_SECRET (openssl rand -hex 32)',
    path: ['UI_SESSION_SECRET'],
  })
  .refine((e) => !e.GITHUB_CLIENT_ID === !e.GITHUB_CLIENT_SECRET, {
    message: 'set both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or neither',
    path: ['GITHUB_CLIENT_SECRET'],
  })
  .refine((e) => !e.GITHUB_CLIENT_ID || e.UI_SESSION_SECRET, {
    message: 'GitHub sign-in needs UI_SESSION_SECRET (openssl rand -hex 32)',
    path: ['UI_SESSION_SECRET'],
  });

export type Env = z.infer<typeof envSchema>;

export const ENV = Symbol('ENV');

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
