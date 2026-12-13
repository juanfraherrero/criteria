import { z } from 'zod';
import { isPasswordHash } from '../viewer/auth.js';

// Every setting the app reads, checked once at startup: a missing or bad value
// stops the app with what's wrong, instead of failing on the first request.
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
