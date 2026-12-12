import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getEnv } from '../config/env';

const clients: Partial<Record<'admin' | 'anon', SupabaseClient>> = {};

function getClient(role: 'admin' | 'anon'): SupabaseClient {
  const env = getEnv();
  const key = role === 'admin' ? env.SUPABASE_SERVICE_ROLE_KEY : env.SUPABASE_ANON_KEY;
  return (clients[role] ??= createClient(env.SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  }));
}

export const getSupabaseAdmin = (): SupabaseClient => getClient('admin');
export const getSupabaseAnon = (): SupabaseClient => getClient('anon');

export function createUserSupabaseClient(token: string): SupabaseClient {
  const env = getEnv();
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
