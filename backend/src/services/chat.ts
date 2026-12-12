import type { SupabaseClient } from '@supabase/supabase-js';
import { NotFoundError } from '../lib/errors';
import { createUserSupabaseClient } from '../lib/supabase';
import type { AuthenticatedUser } from '../middleware/auth';
import {
  embedTexts,
  generateGroundedAnswer,
  type ChatTurn,
  type RetrievedChunk,
} from './gemini';

const MIN_SEMANTIC_SCORE = 0.35;
const ABSTAIN_MESSAGE =
  'I could not find relevant evidence in your documents to answer that question.';

export interface Citation {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
  pageNumber: number;
  chunkType: 'text' | 'table';
  excerpt: string;
}

async function assertSessionOwnership(
  supabase: SupabaseClient,
  userId: string,
  sessionId: string,
): Promise<{ id: string; title: string }> {
  const { data, error } = await supabase
    .from('chat_sessions')
    .select('id, title')
    .eq('id', sessionId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch chat session: ${error.message}`);
  }
  if (!data) {
    throw new NotFoundError('Chat session not found');
  }
  return data as { id: string; title: string };
}

export async function listSessions(user: AuthenticatedUser): Promise<unknown[]> {
  const supabase = createUserSupabaseClient(user.token);
  const { data, error } = await supabase
    .from('chat_sessions')
    .select('id, title, created_at, updated_at')
    .eq('user_id', user.id)
    .order('updated_at', { ascending: false });

  if (error) {
    throw new Error(`Failed to list chat sessions: ${error.message}`);
  }
  return data ?? [];
}

export async function createSession(
  user: AuthenticatedUser,
  title = 'New Chat',
): Promise<unknown> {
  const supabase = createUserSupabaseClient(user.token);
  const { data, error } = await supabase
    .from('chat_sessions')
    .insert({ user_id: user.id, title })
    .select('id, title, created_at, updated_at')
    .single();

  if (error || !data) {
    throw new Error(`Failed to create chat session: ${error?.message ?? 'unknown error'}`);
  }
  return data;
}

export async function getSessionMessages(
  user: AuthenticatedUser,
  sessionId: string,
): Promise<unknown[]> {
  const supabase = createUserSupabaseClient(user.token);
  await assertSessionOwnership(supabase, user.id, sessionId);

  const { data, error } = await supabase
    .from('chat_messages')
    .select('id, session_id, role, content, citations, created_at')
    .eq('session_id', sessionId)
    .eq('user_id', user.id)
    .order('created_at', { ascending: true });

  if (error) {
    throw new Error(`Failed to load messages: ${error.message}`);
  }
  return data ?? [];
}

export async function deleteSession(
  user: AuthenticatedUser,
  sessionId: string,
): Promise<void> {
  const supabase = createUserSupabaseClient(user.token);
  const { data, error } = await supabase
    .from('chat_sessions')
    .delete()
    .eq('id', sessionId)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to delete chat session: ${error.message}`);
  }
  if (!data) {
    throw new NotFoundError('Chat session not found');
  }
}

export async function askQuestion(
  user: AuthenticatedUser,
  sessionId: string,
  question: string,
  documentIds?: string[],
): Promise<{ userMessage: unknown; assistantMessage: unknown; answered: boolean }> {
  const supabase = createUserSupabaseClient(user.token);
  const session = await assertSessionOwnership(supabase, user.id, sessionId);

  const { data: recentRows } = await supabase
    .from('chat_messages')
    .select('role, content')
    .eq('session_id', sessionId)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(4);

  const history = ((recentRows ?? []) as ChatTurn[]).reverse();

  const { data: userMessage, error: userMsgError } = await supabase
    .from('chat_messages')
    .insert({
      session_id: sessionId,
      user_id: user.id,
      role: 'user',
      content: question,
    })
    .select('id, session_id, role, content, citations, created_at')
    .single();

  if (userMsgError || !userMessage) {
    throw new Error(`Failed to save user message: ${userMsgError?.message ?? 'unknown error'}`);
  }

  const [queryEmbedding] = await embedTexts([question]);
  const { data: rawChunks, error: rpcError } = await supabase.rpc('match_document_chunks', {
    p_user_id: user.id,
    p_query_embedding: JSON.stringify(queryEmbedding),
    p_query_text: question,
    p_match_count: 8,
    p_document_ids: documentIds && documentIds.length > 0 ? documentIds : null,
  });

  if (rpcError) {
    throw new Error(`Retrieval failed: ${rpcError.message}`);
  }

  const chunks = (rawChunks ?? []) as RetrievedChunk[];
  const topScore = chunks.reduce((max, c) => Math.max(max, c.semantic_score ?? 0), 0);

  let answered = false;
  let answerText = ABSTAIN_MESSAGE;
  let citations: Citation[] = [];

  if (chunks.length > 0 && topScore >= MIN_SEMANTIC_SCORE) {
    const qa = await generateGroundedAnswer(question, chunks, history);
    answered = qa.answered;
    answerText = qa.answer;

    if (qa.answered) {
      citations = chunks
        .filter((c) => qa.citedChunkIds.includes(c.chunk_id))
        .map((c) => ({
          chunkId: c.chunk_id,
          documentId: c.document_id,
          documentTitle: c.document_title,
          versionNumber: c.version_number,
          pageNumber: c.page_number,
          chunkType: c.chunk_type,
          excerpt: c.content.slice(0, 280),
        }));
    }
  }

  const { data: assistantMessage, error: asstError } = await supabase
    .from('chat_messages')
    .insert({
      session_id: sessionId,
      user_id: user.id,
      role: 'assistant',
      content: answerText,
      citations,
    })
    .select('id, session_id, role, content, citations, created_at')
    .single();

  if (asstError || !assistantMessage) {
    throw new Error(`Failed to save assistant message: ${asstError?.message ?? 'unknown error'}`);
  }

  const nextTitle =
    session.title === 'New Chat' ? question.slice(0, 60).trim() : session.title;
  await supabase
    .from('chat_sessions')
    .update({ title: nextTitle, updated_at: new Date().toISOString() })
    .eq('id', sessionId)
    .eq('user_id', user.id);

  return { userMessage, assistantMessage, answered };
}
