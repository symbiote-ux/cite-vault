import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_CHAT_MODEL: z.string().default('gemini-2.5-flash'),
  GEMINI_EMBED_MODEL: z.string().default('text-embedding-004'),
  MAX_FILE_SIZE_BYTES: z.coerce.number().int().positive().default(52428800),
});

export type EnvConfig = z.infer<typeof envSchema>;

let cachedEnv: EnvConfig | undefined;

export function getEnv(): EnvConfig {
  return (cachedEnv ??= envSchema.parse(process.env));
}
