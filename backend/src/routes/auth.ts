import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth';

export const authRouter = Router();

authRouter.get('/me', requireAuth, (req: Request, res: Response): void => {
  res.status(200).json({
    user: { id: req.user!.id, email: req.user!.email },
  });
});
