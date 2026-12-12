import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  GEMINI_API_KEY: z.string().optional(),
  GOOGLE_AGENT_PLATFORM_API_KEY: z.string().optional(),
  GOOGLE_GENAI_USE_VERTEXAI: z.string().optional(),
  GOOGLE_CLOUD_PROJECT: z.string().optional(),
  GOOGLE_CLOUD_LOCATION: z.string().default('global'),
  GEMINI_CHAT_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GEMINI_EMBED_MODEL: z.string().default('gemini-embedding-001'),
  MAX_FILE_SIZE_BYTES: z.coerce.number().int().positive().default(52428800),
});

export type EnvConfig = z.infer<typeof envSchema>;

let cachedEnv: EnvConfig | undefined;

export function getEnv(): EnvConfig {
  return (cachedEnv ??= envSchema.parse(process.env));
}
