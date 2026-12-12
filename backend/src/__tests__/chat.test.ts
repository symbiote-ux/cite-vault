import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';

const mockGetUser = vi.fn();
const mockRpc = vi.fn();
const mockFrom = vi.fn();
const mockEmbedTexts = vi.fn();
const mockGenerateGroundedAnswer = vi.fn();

vi.mock('../lib/supabase', () => ({
  getSupabaseAnon: () => ({
    auth: { getUser: mockGetUser },
  }),
  createUserSupabaseClient: () => ({
    rpc: mockRpc,
    from: mockFrom,
  }),
  getSupabaseAdmin: () => ({
    rpc: mockRpc,
    from: mockFrom,
  }),
}));

vi.mock('../services/gemini', () => ({
  embedTexts: (...args: unknown[]) => mockEmbedTexts(...args),
  generateGroundedAnswer: (...args: unknown[]) => mockGenerateGroundedAnswer(...args),
  summarizeDocument: vi.fn(),
}));

const SESSION_ID = '22222222-2222-4222-8222-222222222222';
const DOC_ID = '33333333-3333-4333-8333-333333333333';
const CHUNK_ID = '44444444-4444-4444-8444-444444444444';

describe('Milestone 5: Hybrid RAG & Grounded Chat API', () => {
  beforeAll(() => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'test-anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
    process.env.GEMINI_API_KEY = 'test-gemini-key';
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-a', email: 'a@example.com' } },
      error: null,
    });
    mockEmbedTexts.mockResolvedValue([Array(768).fill(0.2)]);
  });

  it('GET /api/chat/sessions/:id/messages returns 404 for another user session', async () => {
    mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      }),
    });

    const app = createApp();
    const res = await request(app)
      .get(`/api/chat/sessions/${SESSION_ID}/messages`)
      .set('Authorization', 'Bearer valid-jwt');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('POST /api/chat/sessions/:id/messages abstains when retrieval score is below threshold', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'chat_sessions') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: SESSION_ID, title: 'New Chat' },
                  error: null,
                }),
              }),
            }),
          }),
          update: () => ({
            eq: () => ({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          }),
        };
      }
      if (table === 'chat_messages') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  limit: vi.fn().mockResolvedValue({ data: [], error: null }),
                }),
              }),
            }),
          }),
          insert: (payload: Record<string, unknown>) => ({
            select: () => ({
              single: vi.fn().mockResolvedValue({
                data: { id: 'msg-1', ...payload },
                error: null,
              }),
            }),
          }),
        };
      }
      return {};
    });

    mockRpc.mockResolvedValue({
      data: [
        {
          chunk_id: CHUNK_ID,
          document_id: DOC_ID,
          document_title: 'Handbook',
          version_id: 'ver-1',
          version_number: 1,
          page_number: 2,
          chunk_type: 'text',
          section_heading: null,
          content: 'Unrelated text.',
          semantic_score: 0.18,
          rrf_score: 0.01,
        },
      ],
      error: null,
    });

    const app = createApp();
    const res = await request(app)
      .post(`/api/chat/sessions/${SESSION_ID}/messages`)
      .set('Authorization', 'Bearer valid-jwt')
      .send({ question: 'What is the CEO salary?' });

    expect(res.status).toBe(201);
    expect(res.body.answered).toBe(false);
    expect(res.body.assistantMessage.citations).toEqual([]);
    expect(mockGenerateGroundedAnswer).not.toHaveBeenCalled();
  });

  it('POST /api/chat/sessions/:id/messages returns grounded answer with verified citations', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'chat_sessions') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: SESSION_ID, title: 'New Chat' },
                  error: null,
                }),
              }),
            }),
          }),
          update: () => ({
            eq: () => ({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          }),
        };
      }
      if (table === 'chat_messages') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  limit: vi.fn().mockResolvedValue({ data: [], error: null }),
                }),
              }),
            }),
          }),
          insert: (payload: Record<string, unknown>) => ({
            select: () => ({
              single: vi.fn().mockResolvedValue({
                data: { id: 'msg-2', ...payload },
                error: null,
              }),
            }),
          }),
        };
      }
      return {};
    });

    mockRpc.mockResolvedValue({
      data: [
        {
          chunk_id: CHUNK_ID,
          document_id: DOC_ID,
          document_title: 'Pricing Policy',
          version_id: 'ver-2',
          version_number: 2,
          page_number: 3,
          chunk_type: 'table',
          section_heading: 'Plans',
          content: '| Tier | Price |\n| --- | --- |\n| Pro | $29 |',
          semantic_score: 0.88,
          rrf_score: 0.032,
        },
      ],
      error: null,
    });

    mockGenerateGroundedAnswer.mockResolvedValue({
      answered: true,
      answer: 'The Pro plan costs $29.',
      citedChunkIds: [CHUNK_ID],
    });

    const app = createApp();
    const res = await request(app)
      .post(`/api/chat/sessions/${SESSION_ID}/messages`)
      .set('Authorization', 'Bearer valid-jwt')
      .send({ question: 'How much does Pro cost?', documentIds: [DOC_ID] });

    expect(res.status).toBe(201);
    expect(res.body.answered).toBe(true);
    expect(res.body.assistantMessage.content).toBe('The Pro plan costs $29.');
    expect(res.body.assistantMessage.citations).toEqual([
      {
        chunkId: CHUNK_ID,
        documentId: DOC_ID,
        documentTitle: 'Pricing Policy',
        versionNumber: 2,
        pageNumber: 3,
        chunkType: 'table',
        excerpt: '| Tier | Price |\n| --- | --- |\n| Pro | $29 |',
      },
    ]);
    expect(mockRpc).toHaveBeenCalledWith(
      'match_document_chunks',
      expect.objectContaining({
        p_user_id: 'user-a',
        p_document_ids: [DOC_ID],
      }),
    );
  });

  it('POST /api/chat/sessions/:id/messages rejects empty question with 400', async () => {
    const app = createApp();
    const res = await request(app)
      .post(`/api/chat/sessions/${SESSION_ID}/messages`)
      .set('Authorization', 'Bearer valid-jwt')
      .send({ question: '   ' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
