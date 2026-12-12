import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { UnsupportedFileError, ValidationError } from '../lib/errors';
import { sanitizeFilename } from '../services/documents';
import { chunkExtractedDocument, extractDocument } from '../services/extractor';
import { processVersion } from '../services/ingestionWorker';

const mockGetUser = vi.fn();
const mockStorageUpload = vi.fn();
const mockStorageRemove = vi.fn();
const mockStorageDownload = vi.fn();
const mockRpc = vi.fn();
const mockFrom = vi.fn();

const mockClient = {
  storage: {
    from: () => ({
      upload: mockStorageUpload,
      remove: mockStorageRemove,
      download: mockStorageDownload,
    }),
  },
  rpc: mockRpc,
  from: mockFrom,
};

vi.mock('../lib/supabase', () => ({
  getSupabaseAnon: () => ({
    auth: { getUser: mockGetUser },
  }),
  createUserSupabaseClient: () => mockClient,
  getSupabaseAdmin: () => mockClient,
}));

vi.mock('../services/gemini', () => ({
  embedTexts: vi.fn().mockResolvedValue([Array(768).fill(0.1)]),
  summarizeDocument: vi.fn().mockResolvedValue({
    summary: 'Test summary.',
    suggestedQuestions: ['What is covered?'],
  }),
}));

describe('Milestone 4: Format-Aware Ingestion, Versioning & Hard Delete', () => {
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
  });

  it('extractDocument parses Markdown headings and inline tables separately', async () => {
    const md = [
      '# Pricing Policy',
      'Standard plan details.',
      '',
      '| Tier | Price |',
      '| --- | --- |',
      '| Pro | $29 |',
    ].join('\n');

    const extracted = await extractDocument(Buffer.from(md, 'utf8'), 'pricing.md');
    expect(extracted.pageCount).toBe(1);
    expect(extracted.blocks).toHaveLength(2);
    expect(extracted.blocks[0]).toMatchObject({
      chunkType: 'text',
      sectionHeading: 'Pricing Policy',
    });
    expect(extracted.blocks[1]).toMatchObject({
      chunkType: 'table',
      sectionHeading: 'Pricing Policy',
    });
  });

  it('chunkExtractedDocument splits large CSV tables while repeating the header row', async () => {
    const header = 'id,amount';
    const rows = Array.from({ length: 30 }, (_, i) => `row-${i + 1},${(i + 1) * 10}`);
    const csv = [header, ...rows].join('\n');

    const extracted = await extractDocument(Buffer.from(csv, 'utf8'), 'ledger.csv');
    const chunks = chunkExtractedDocument(extracted);

    expect(chunks.length).toBe(2);
    expect(chunks[0].chunkType).toBe('table');
    expect(chunks[0].content.startsWith('| id | amount |\n| --- | --- |')).toBe(true);
    expect(chunks[1].content.startsWith('| id | amount |\n| --- | --- |')).toBe(true);
  });

  it('extractDocument rejects unsupported extensions and empty text files', async () => {
    await expect(extractDocument(Buffer.from('abc'), 'malware.exe')).rejects.toThrow(
      UnsupportedFileError,
    );
    await expect(extractDocument(Buffer.from('   \n  '), 'empty.txt')).rejects.toThrow(
      ValidationError,
    );
  });

  it('sanitizeFilename neutralizes path traversal and unsafe characters', () => {
    expect(sanitizeFilename('../../secret report (v1).pdf')).toBe('_.._secret_report__v1_.pdf');
    expect(sanitizeFilename('...')).toBe('document');
  });

  it('POST /api/documents/upload rejects disallowed file extensions with 400', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', 'Bearer valid-jwt')
      .attach('file', Buffer.from('binary'), 'script.sh');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('UNSUPPORTED_FILE');
  });

  it('GET /api/documents/:id returns 404 when document belongs to another user', async () => {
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
      .get('/api/documents/11111111-1111-4111-8111-111111111111')
      .set('Authorization', 'Bearer valid-jwt');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('DELETE /api/documents/:id removes stored files and deletes DB record', async () => {
    mockStorageRemove.mockResolvedValue({ error: null });
    const mockDeleteEq2 = vi.fn().mockResolvedValue({ error: null });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'documents') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'doc-1' }, error: null }),
              }),
            }),
          }),
          delete: () => ({
            eq: () => ({
              eq: mockDeleteEq2,
            }),
          }),
        };
      }
      if (table === 'document_versions') {
        return {
          select: () => ({
            eq: () => ({
              eq: vi.fn().mockResolvedValue({
                data: [{ storage_key: 'user-a/doc-1/v1/a.pdf' }],
                error: null,
              }),
            }),
          }),
        };
      }
      return {};
    });

    const app = createApp();
    const res = await request(app)
      .delete('/api/documents/11111111-1111-4111-8111-111111111111')
      .set('Authorization', 'Bearer valid-jwt');

    expect(res.status).toBe(204);
    expect(mockStorageRemove).toHaveBeenCalledWith(['user-a/doc-1/v1/a.pdf']);
    expect(mockDeleteEq2).toHaveBeenCalledWith('user_id', 'user-a');
  });

  it('processVersion marks v2 failed without calling activate_document_version when extraction fails', async () => {
    const mockFailUpdate = vi.fn().mockReturnValue({
      eq: () => ({
        eq: vi.fn().mockResolvedValue({ error: null }),
      }),
    });

    mockFrom.mockImplementation(() => ({
      update: (payload: Record<string, unknown>) => {
        if (payload.status === 'processing') {
          return {
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: {
                      id: 'ver-2',
                      document_id: 'doc-1',
                      user_id: 'user-a',
                      original_name: 'empty.txt',
                      storage_key: 'user-a/doc-1/ver-2/empty.txt',
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        return mockFailUpdate(payload);
      },
    }));

    mockStorageDownload.mockResolvedValue({
      data: new Blob(['   ']),
      error: null,
    });

    await processVersion('ver-2');

    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockFailUpdate).toHaveBeenCalledWith({
      status: 'failed',
      error_message: 'Uploaded text file is empty',
    });
  });
});
