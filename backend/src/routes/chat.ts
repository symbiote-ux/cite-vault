import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import {
  askQuestion,
  createSession,
  deleteSession,
  getSessionMessages,
  listSessions,
} from '../services/chat';

const sessionIdParams = z.object({ id: z.string().uuid() });
const createSessionBody = z.object({
  title: z.string().trim().min(1).max(120).optional(),
});
const askMessageBody = z.object({
  question: z.string().trim().min(1).max(4000),
  documentIds: z.array(z.string().uuid()).optional(),
});

export const chatRouter = Router();

chatRouter.use(requireAuth);

chatRouter.get('/sessions', async (req: Request, res: Response, next): Promise<void> => {
  try {
    const sessions = await listSessions(req.user!);
    res.status(200).json({ sessions });
  } catch (err) {
    next(err);
  }
});

chatRouter.post(
  '/sessions',
  validate({ body: createSessionBody }),
  async (req: Request, res: Response, next): Promise<void> => {
    try {
      const { title } = req.body as z.infer<typeof createSessionBody>;
      const session = await createSession(req.user!, title);
      res.status(201).json({ session });
    } catch (err) {
      next(err);
    }
  },
);

chatRouter.get(
  '/sessions/:id/messages',
  validate({ params: sessionIdParams }),
  async (req: Request, res: Response, next): Promise<void> => {
    try {
      const messages = await getSessionMessages(req.user!, req.params.id as string);
      res.status(200).json({ messages });
    } catch (err) {
      next(err);
    }
  },
);

chatRouter.post(
  '/sessions/:id/messages',
  validate({ params: sessionIdParams, body: askMessageBody }),
  async (req: Request, res: Response, next): Promise<void> => {
    try {
      const { question, documentIds } = req.body as z.infer<typeof askMessageBody>;
      const result = await askQuestion(
        req.user!,
        req.params.id as string,
        question,
        documentIds,
      );
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

chatRouter.delete(
  '/sessions/:id',
  validate({ params: sessionIdParams }),
  async (req: Request, res: Response, next): Promise<void> => {
    try {
      await deleteSession(req.user!, req.params.id as string);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  },
);
