import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../lib/errors';
import { getSupabaseAnon } from '../lib/supabase';

export interface AuthenticatedUser {
  id: string;
  email: string | null;
  token: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/)?.[1]?.trim();
  if (!token) {
    next(new UnauthorizedError('Missing or invalid Authorization header'));
    return;
  }

  try {
    const supabase = getSupabaseAnon();
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) {
      next(new UnauthorizedError('Invalid or expired session token'));
      return;
    }

    req.user = {
      id: data.user.id,
      email: data.user.email ?? null,
      token,
    };
    next();
  } catch {
    next(new UnauthorizedError('Token verification failed'));
  }
}
