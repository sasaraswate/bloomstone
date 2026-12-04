import 'server-only';
import { z } from 'zod';

/** Server-side environment for the web app, validated on first use. */
const schema = z.object({
  // Where the Next.js server reaches the API (internal network in production).
  API_INTERNAL_URL: z
    .string()
    .url()
    .refine((v) => /^https?:\/\//.test(v), { message: 'must be an http:// or https:// URL' })
    .default('http://localhost:3001'),
});

export type WebEnv = z.infer<typeof schema>;

export function parseWebEnv(source: Record<string, string | undefined>): WebEnv {
  const result = schema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid web environment configuration: ${details}`);
  }
  return result.data;
}

let cached: WebEnv | undefined;
export function webEnv(): WebEnv {
  cached ??= parseWebEnv(process.env);
  return cached;
}
