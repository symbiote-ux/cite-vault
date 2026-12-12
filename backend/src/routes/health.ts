import { Router, type Request, type Response } from 'express';
import { getSupabaseAdmin } from '../lib/supabase';

export const healthRouter = Router();

healthRouter.get('/', async (_req: Request, res: Response): Promise<void> => {
  let supabaseStatus: 'connected' | 'error' = 'connected';
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from('documents').select('id').limit(1);
    if (error) {
      supabaseStatus = 'error';
    }
  } catch {
    supabaseStatus = 'error';
  }

  res.status(200).json({
    status: 'ok',
    supabase: supabaseStatus,
    timestamp: new Date().toISOString(),
  });
});
