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
    INGEST_TOKEN: z
      .string()
      .min(
        32,
        'INGEST_TOKEN must be at least 32 characters (openssl rand -hex 32)',
      ),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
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
  .refine((e) => !e.UI_PASSWORD_HASH === !e.UI_SESSION_SECRET, {
    message:
      'set both UI_PASSWORD_HASH and UI_SESSION_SECRET to turn the viewer on, or neither',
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
