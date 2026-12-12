export interface DocumentVersion {
  id: string;
  version_number: number;
  is_latest: boolean;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  status: 'pending' | 'processing' | 'ready' | 'failed';
  error_message: string | null;
  page_count: number | null;
  summary?: string | null;
  suggested_questions?: string[] | null;
  created_at: string;
}

export interface DocumentItem {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  document_versions: DocumentVersion[];
}

export interface Citation {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
  pageNumber: number;
  chunkType: 'text' | 'table';
  excerpt: string;
}

export interface ChatSession {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id: string;
  session_id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[] | null;
  created_at: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

async function apiFetch<T>(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (res.status === 204) return undefined as T;

  const data = (await res.json()) as { error?: { message?: string } } & T;
  if (!res.ok) {
    throw new Error(data.error?.message ?? `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchDocuments(token: string): Promise<DocumentItem[]> {
  const data = await apiFetch<{ documents: DocumentItem[] }>('/api/documents', token);
  return data.documents;
}

export async function fetchDocumentDetails(
  token: string,
  documentId: string,
): Promise<DocumentItem> {
  const data = await apiFetch<{ document: DocumentItem }>(`/api/documents/${documentId}`, token);
  return data.document;
}

export async function uploadDocumentFile(
  token: string,
  file: File,
  options?: { title?: string; documentId?: string },
): Promise<void> {
  const form = new FormData();
  form.append('file', file);
  if (options?.title) form.append('title', options.title);
  if (options?.documentId) form.append('documentId', options.documentId);

  await apiFetch('/api/documents/upload', token, { method: 'POST', body: form });
}

export async function removeDocument(token: string, documentId: string): Promise<void> {
  await apiFetch<void>(`/api/documents/${documentId}`, token, { method: 'DELETE' });
}

export async function fetchChatSessions(token: string): Promise<ChatSession[]> {
  const data = await apiFetch<{ sessions: ChatSession[] }>('/api/chat/sessions', token);
  return data.sessions;
}

export async function createChatSession(token: string, title?: string): Promise<ChatSession> {
  const data = await apiFetch<{ session: ChatSession }>('/api/chat/sessions', token, {
    method: 'POST',
    body: JSON.stringify(title ? { title } : {}),
  });
  return data.session;
}

export async function fetchSessionMessages(
  token: string,
  sessionId: string,
): Promise<ChatMessage[]> {
  const data = await apiFetch<{ messages: ChatMessage[] }>(
    `/api/chat/sessions/${sessionId}/messages`,
    token,
  );
  return data.messages;
}

export async function sendChatMessage(
  token: string,
  sessionId: string,
  question: string,
  documentIds?: string[],
): Promise<{ userMessage: ChatMessage; assistantMessage: ChatMessage; answered: boolean }> {
  return apiFetch(`/api/chat/sessions/${sessionId}/messages`, token, {
    method: 'POST',
    body: JSON.stringify({ question, documentIds }),
  });
}

export async function removeChatSession(token: string, sessionId: string): Promise<void> {
  await apiFetch<void>(`/api/chat/sessions/${sessionId}`, token, { method: 'DELETE' });
}
