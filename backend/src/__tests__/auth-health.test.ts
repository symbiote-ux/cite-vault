import express from 'express';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApp } from '../app';
import { errorHandler } from '../middleware/errorHandler';
import { validate } from '../middleware/validate';

const mockGetUser = vi.fn();
const mockLimit = vi.fn();

vi.mock('../lib/supabase', () => ({
  getSupabaseAnon: () => ({
    auth: { getUser: mockGetUser },
  }),
  createUserSupabaseClient: () => ({}),
  getSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        limit: mockLimit,
      }),
    }),
  }),
}));

describe('Milestone 3: Health, Supabase Auth & Validation', () => {
  beforeAll(() => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'test-anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /api/health returns 200 and connected status when Supabase responds', async () => {
    mockLimit.mockResolvedValue({ data: [], error: null });
    const app = createApp();

    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.supabase).toBe('connected');
    expect(typeof res.body.timestamp).toBe('string');
  });

  it('GET /api/health reports supabase error cleanly without crashing', async () => {
    mockLimit.mockResolvedValue({ data: null, error: { message: 'connection failed' } });
    const app = createApp();

    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.supabase).toBe('error');
  });

  it('GET /api/auth/me returns 401 when Authorization header is missing', async () => {
    const app = createApp();
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('GET /api/auth/me returns 401 when Supabase rejects the token', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: 'invalid jwt' } });
    const app = createApp();

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer bad-token');

    expect(res.status).toBe(401);
    expect(mockGetUser).toHaveBeenCalledWith('bad-token');
  });

  it('GET /api/auth/me returns 200 with authenticated user for valid Supabase JWT', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-123', email: 'alice@example.com' } },
      error: null,
    });
    const app = createApp();

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer valid-jwt');

    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: 'user-123', email: 'alice@example.com' });
  });

  it('validate() middleware returns 400 with details on invalid Zod input', async () => {
    const testApp = express();
    testApp.use(express.json());
    testApp.post(
      '/test',
      validate({ body: z.object({ title: z.string().min(1) }) }),
      (_req, res) => res.status(200).json({ ok: true }),
    );
    testApp.use(errorHandler);

    const res = await request(testApp).post('/test').send({ title: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toBe('title');
  });
});
