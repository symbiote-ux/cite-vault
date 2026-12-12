import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthGate } from '@/components/AuthGate';
import { ChatPanel } from '@/components/ChatPanel';
import { DocumentPanel } from '@/components/DocumentPanel';
import type { ChatMessage, DocumentItem } from '@/lib/api';

const mockSignIn = vi.fn();
const mockSignUp = vi.fn();

vi.mock('@/lib/supabase', () => ({
  getSupabaseBrowser: () => ({
    auth: {
      signInWithPassword: mockSignIn,
      signUp: mockSignUp,
    },
  }),
}));

describe('Milestone 6: Frontend Auth, Document Discovery & Grounded Citations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSignIn.mockResolvedValue({ error: null });
  });

  it('AuthGate submits email and password to Supabase signInWithPassword', async () => {
    render(<AuthGate />);

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'alice@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'secret123' },
    });
    const signInButtons = screen.getAllByRole('button', { name: 'Sign in' });
    fireEvent.click(signInButtons[signInButtons.length - 1]);

    await waitFor(() => {
      expect(mockSignIn).toHaveBeenCalledWith({
        email: 'alice@example.com',
        password: 'secret123',
      });
    });
  });

  it('ChatPanel renders clickable citation pills and abstention notice', () => {
    const messages: ChatMessage[] = [
      {
        id: 'm1',
        session_id: 's1',
        role: 'assistant',
        content: 'Pro costs $29/month.',
        citations: [
          {
            chunkId: 'c1',
            documentId: 'd1',
            documentTitle: 'Pricing Policy',
            versionNumber: 2,
            pageNumber: 3,
            chunkType: 'table',
            excerpt: '| Tier | Price |\n| --- | --- |\n| Pro | $29 |',
          },
        ],
        created_at: new Date().toISOString(),
      },
      {
        id: 'm2',
        session_id: 's1',
        role: 'assistant',
        content: 'I could not find relevant evidence in your documents.',
        citations: [],
        created_at: new Date().toISOString(),
      },
    ];

    render(
      <ChatPanel
        sessions={[{ id: 's1', title: 'Pricing', created_at: '', updated_at: '' }]}
        activeSessionId="s1"
        messages={messages}
        sending={false}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onDeleteSession={vi.fn()}
        onSendMessage={vi.fn()}
      />,
    );

    expect(screen.getByText('No grounded evidence found')).toBeInTheDocument();

    const pill = screen.getByRole('button', { name: /Pricing Policy/i });
    fireEvent.click(pill);

    expect(screen.getByText(/\| Pro \| \$29 \|/)).toBeInTheDocument();
    expect(screen.getByText(/Page 3/)).toBeInTheDocument();
  });

  it('DocumentPanel displays summary and triggers starter question click', () => {
    const onAskSuggested = vi.fn();
    const doc: DocumentItem = {
      id: 'd1',
      title: 'Employee Handbook',
      created_at: '',
      updated_at: '',
      document_versions: [
        {
          id: 'v2',
          version_number: 2,
          is_latest: true,
          original_name: 'handbook-v2.pdf',
          mime_type: 'application/pdf',
          size_bytes: 1024,
          status: 'ready',
          error_message: null,
          page_count: 14,
          summary: 'Covers PTO, parental leave, and expense policies.',
          suggested_questions: ['How many PTO days are provided?'],
          created_at: '',
        },
      ],
    };

    render(
      <DocumentPanel
        documents={[doc]}
        selectedDocId="d1"
        selectedDetails={doc}
        uploading={false}
        onUpload={vi.fn()}
        onSelectDoc={vi.fn()}
        onDeleteDoc={vi.fn()}
        onAskSuggested={onAskSuggested}
      />,
    );

    expect(screen.getByText('Covers PTO, parental leave, and expense policies.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'How many PTO days are provided?' }));
    expect(onAskSuggested).toHaveBeenCalledWith('How many PTO days are provided?', 'd1');
  });

  it('ChatPanel shows thinking indicator while AI is generating an answer', () => {
    render(
      <ChatPanel
        sessions={[{ id: 's1', title: 'Pricing', created_at: '', updated_at: '' }]}
        activeSessionId="s1"
        messages={[
          {
            id: 'm0',
            session_id: 's1',
            role: 'user',
            content: 'What is the Enterprise price?',
            citations: null,
            created_at: new Date().toISOString(),
          },
        ]}
        sending={true}
        onSelectSession={vi.fn()}
        onCreateSession={vi.fn()}
        onDeleteSession={vi.fn()}
        onSendMessage={vi.fn()}
      />,
    );

    expect(screen.getByText('What is the Enterprise price?')).toBeInTheDocument();
    expect(screen.getByText('Searching documents & verifying citations...')).toBeInTheDocument();
  });
});
