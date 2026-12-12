import { Router, type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { getEnv } from '../config/env';
import { ValidationError } from '../lib/errors';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import {
  deleteDocument,
  getDocumentDetails,
  listDocuments,
  uploadDocument,
} from '../services/documents';

const docIdParams = z.object({ id: z.string().uuid() });
const uploadBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  documentId: z.string().uuid().optional(),
});

let uploadMiddleware: RequestHandler | undefined;

function getUploadMiddleware(): RequestHandler {
  return (uploadMiddleware ??= multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: getEnv().MAX_FILE_SIZE_BYTES },
  }).single('file'));
}

export const documentsRouter = Router();

documentsRouter.use(requireAuth);

documentsRouter.get('/', async (req: Request, res: Response, next): Promise<void> => {
  try {
    const documents = await listDocuments(req.user!);
    res.status(200).json({ documents });
  } catch (err) {
    next(err);
  }
});

documentsRouter.post(
  '/upload',
  (req, res, next) => getUploadMiddleware()(req, res, next),
  validate({ body: uploadBodySchema }),
  async (req: Request, res: Response, next): Promise<void> => {
    try {
      if (!req.file) {
        throw new ValidationError('Missing file field');
      }
      const { title, documentId } = req.body as z.infer<typeof uploadBodySchema>;
      const version = await uploadDocument({
        user: req.user!,
        file: req.file,
        title,
        documentId,
      });
      res.status(202).json({ version });
    } catch (err) {
      next(err);
    }
  },
);

documentsRouter.get(
  '/:id',
  validate({ params: docIdParams }),
  async (req: Request, res: Response, next): Promise<void> => {
    try {
      const document = await getDocumentDetails(req.user!, req.params.id as string);
      res.status(200).json({ document });
    } catch (err) {
      next(err);
    }
  },
);

documentsRouter.delete(
  '/:id',
  validate({ params: docIdParams }),
  async (req: Request, res: Response, next): Promise<void> => {
    try {
      await deleteDocument(req.user!, req.params.id as string);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  },
);
