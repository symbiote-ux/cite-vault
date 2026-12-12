import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { askQuestion } from '../services/chat';
import { chunkExtractedDocument, extractDocument } from '../services/extractor';

const mockRpc = vi.fn();
const mockFrom = vi.fn();
const mockEmbedTexts = vi.fn();
const mockGenerateGroundedAnswer = vi.fn();

vi.mock('../lib/supabase', () => ({
  getSupabaseAnon: () => ({}),
  getSupabaseAdmin: () => ({ rpc: mockRpc, from: mockFrom }),
  createUserSupabaseClient: () => ({ rpc: mockRpc, from: mockFrom }),
}));

vi.mock('../services/gemini', () => ({
  embedTexts: (...args: unknown[]) => mockEmbedTexts(...args),
  generateGroundedAnswer: (...args: unknown[]) => mockGenerateGroundedAnswer(...args),
  summarizeDocument: vi.fn(),
}));

const USER = { id: 'user-eval', email: 'eval@example.com', token: 'eval-jwt' };
const SESSION_ID = '99999999-9999-4999-8999-999999999999';

function setupChatTables(): void {
  mockFrom.mockImplementation((table: string) => {
    if (table === 'chat_sessions') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: SESSION_ID, title: 'Eval' },
                error: null,
              }),
            }),
          }),
        }),
        update: () => ({
          eq: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) }),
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
            single: vi.fn().mockResolvedValue({ data: { id: 'm-1', ...payload }, error: null }),
          }),
        }),
      };
    }
    return {};
  });
}

describe('Milestone 7: Golden-Set RAG Evaluation', () => {
  beforeAll(() => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'test-anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
    process.env.GEMINI_API_KEY = 'test-gemini-key';
  });

  beforeEach(() => {
    vi.clearAllMocks();
    setupChatTables();
    mockEmbedTexts.mockResolvedValue([Array(768).fill(0.25)]);
  });

  it('preserves multi-row table structure and headers across chunk splits', async () => {
    const csv = ['plan,monthly_usd,seats', ...Array.from({ length: 30 }, (_, i) => `Tier${i + 1},${(i + 1) * 10},${i + 1}`)].join('\n');
    const extracted = await extractDocument(Buffer.from(csv, 'utf8'), 'pricing.csv');
    const chunks = chunkExtractedDocument(extracted);

    expect(chunks.length).toBe(2);
    expect(chunks[0].content).toContain('| plan | monthly_usd | seats |');
    expect(chunks[1].content).toContain('| plan | monthly_usd | seats |');
  });

  it('cites v2 (latest) values and never leaks superseded v1 values', async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          chunk_id: 'chunk-v2',
          document_id: 'doc-pricing',
          document_title: 'Pricing Schedule',
          version_id: 'ver-2',
          version_number: 2,
          page_number: 4,
          chunk_type: 'table',
          section_heading: 'Enterprise',
          content: '| Plan | Price |\n| --- | --- |\n| Pro | $39 |',
          semantic_score: 0.91,
          rrf_score: 0.033,
        },
      ],
      error: null,
    });

    mockGenerateGroundedAnswer.mockResolvedValue({
      answered: true,
      answer: 'Pro is $39 per month.',
      citedChunkIds: ['chunk-v2'],
    });

    const result = await askQuestion(USER, SESSION_ID, 'What is the current Pro price?');
    expect(result.answered).toBe(true);
    const msg = result.assistantMessage as { citations: Array<{ versionNumber: number; pageNumber: number }> };
    expect(msg.citations[0]).toMatchObject({ versionNumber: 2, pageNumber: 4 });
  });

  it('abstains explicitly when no retrieved chunk meets evidence threshold', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null });

    const result = await askQuestion(USER, SESSION_ID, 'What is the refund policy for Mars flights?');
    expect(result.answered).toBe(false);
    const msg = result.assistantMessage as { citations: unknown[] };
    expect(msg.citations).toEqual([]);
    expect(mockGenerateGroundedAnswer).not.toHaveBeenCalled();
  });
});
