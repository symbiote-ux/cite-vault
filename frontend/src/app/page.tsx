'use client';

import { useCallback, useEffect, useState } from 'react';
import { FileText, LogOut, MessageSquare } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { AuthGate } from '@/components/AuthGate';
import { ChatPanel } from '@/components/ChatPanel';
import { DocumentPanel } from '@/components/DocumentPanel';
import {
  createChatSession,
  fetchChatSessions,
  fetchDocumentDetails,
  fetchDocuments,
  fetchSessionMessages,
  removeChatSession,
  removeDocument,
  sendChatMessage,
  uploadDocumentFile,
  type ChatMessage,
  type ChatSession,
  type DocumentItem,
} from '@/lib/api';
import { getSupabaseBrowser } from '@/lib/supabase';

export default function HomePage() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [selectedDetails, setSelectedDetails] = useState<DocumentItem | null>(null);
  const [uploading, setUploading] = useState(false);

  const [chatSessions, setChatSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);

  const [mobileTab, setMobileTab] = useState<'docs' | 'chat'>('chat');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = getSupabaseBrowser();
    void supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  const token = session?.access_token ?? null;

  const refreshDocuments = useCallback(async (accessToken: string): Promise<void> => {
    const docs = await fetchDocuments(accessToken);
    setDocuments(docs);
  }, []);

  useEffect(() => {
    if (!token) {
      setDocuments([]);
      setSelectedDocId(null);
      setSelectedDetails(null);
      setChatSessions([]);
      setActiveSessionId(null);
      setMessages([]);
      setError(null);
      return;
    }
    void (async () => {
      try {
        const [docs, sess] = await Promise.all([
          fetchDocuments(token),
          fetchChatSessions(token),
        ]);
        setDocuments(docs);
        setChatSessions(sess);
        setActiveSessionId(sess[0]?.id ?? null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load workspace');
      }
    })();
  }, [token]);

  // Poll every 2.5s only while any document has pending/processing versions.
  useEffect(() => {
    if (!token) return;
    const hasActive = documents.some((doc) =>
      doc.document_versions.some((v) => v.status === 'pending' || v.status === 'processing'),
    );
    if (!hasActive) return;

    const timer = setInterval(() => {
      void refreshDocuments(token);
      if (selectedDocId) {
        void fetchDocumentDetails(token, selectedDocId).then(setSelectedDetails).catch(() => {});
      }
    }, 2500);

    return () => clearInterval(timer);
  }, [token, documents, selectedDocId, refreshDocuments]);

  useEffect(() => {
    if (!token || !selectedDocId) {
      setSelectedDetails(null);
      return;
    }
    void fetchDocumentDetails(token, selectedDocId)
      .then(setSelectedDetails)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load document'));
  }, [token, selectedDocId]);

  useEffect(() => {
    if (!token || !activeSessionId) {
      setMessages([]);
      return;
    }
    void fetchSessionMessages(token, activeSessionId)
      .then(setMessages)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load messages'));
  }, [token, activeSessionId]);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-sm text-on-surface-variant">
        Loading CiteVault...
      </div>
    );
  }

  if (!session || !token) {
    return <AuthGate />;
  }

  async function handleUpload(file: File, targetDocId?: string): Promise<void> {
    if (!token) return;
    setError(null);
    setUploading(true);
    try {
      await uploadDocumentFile(token, file, targetDocId ? { documentId: targetDocId } : undefined);
      await refreshDocuments(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteDoc(docId: string): Promise<void> {
    if (!token) return;
    setError(null);
    try {
      await removeDocument(token, docId);
      if (selectedDocId === docId) setSelectedDocId(null);
      await refreshDocuments(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete document');
    }
  }

  async function handleCreateSession(): Promise<void> {
    if (!token) return;
    const created = await createChatSession(token);
    setChatSessions((prev) => [created, ...prev]);
    setActiveSessionId(created.id);
    setMessages([]);
  }

  async function handleDeleteSession(id: string): Promise<void> {
    if (!token) return;
    await removeChatSession(token, id);
    const remaining = chatSessions.filter((s) => s.id !== id);
    setChatSessions(remaining);
    setActiveSessionId(remaining[0]?.id ?? null);
  }

  async function handleSendMessage(question: string, documentIds?: string[]): Promise<void> {
    if (!token) return;
    setError(null);
    const optimisticId = `optimistic-${Date.now()}`;
    const optimisticMsg: ChatMessage = {
      id: optimisticId,
      session_id: activeSessionId ?? 'pending',
      role: 'user',
      content: question,
      citations: null,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticMsg]);
    setSending(true);
    try {
      let sid = activeSessionId;
      if (!sid) {
        const created = await createChatSession(token);
        setChatSessions((prev) => [created, ...prev]);
        sid = created.id;
        setActiveSessionId(sid);
      }
      const res = await sendChatMessage(token, sid, question, documentIds);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticId),
        res.userMessage,
        res.assistantMessage,
      ]);
      const refreshed = await fetchChatSessions(token);
      setChatSessions(refreshed);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      setError(err instanceof Error ? err.message : 'Failed to send question');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <header className="bg-card border-b border-outline-variant px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-char text-white flex items-center justify-center">
            <FileText className="h-4 w-4" />
          </div>
          <span className="font-serif text-base font-semibold text-foreground">CiteVault</span>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden sm:inline text-xs font-mono text-on-surface-variant">
            {session.user.email}
          </span>
          <button
            type="button"
            onClick={() => void getSupabaseBrowser().auth.signOut()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-outline-variant text-xs font-medium text-foreground hover:bg-card-inset"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </header>

      {error && (
        <div className="mx-4 sm:mx-6 mt-3 px-3.5 py-2 rounded-xl bg-error-container text-error text-xs flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="font-medium underline">
            Dismiss
          </button>
        </div>
      )}

      <div className="lg:hidden px-4 pt-3">
        <div className="grid grid-cols-2 gap-1 p-1 bg-moon-2 rounded-xl">
          <button
            type="button"
            onClick={() => setMobileTab('docs')}
            className={`py-2 text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5 ${
              mobileTab === 'docs' ? 'bg-card text-foreground shadow-xs' : 'text-on-surface-variant'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            Documents ({documents.length})
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('chat')}
            className={`py-2 text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5 ${
              mobileTab === 'chat' ? 'bg-card text-foreground shadow-xs' : 'text-on-surface-variant'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Chat
          </button>
        </div>
      </div>

      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-4 h-[calc(100vh-3.5rem)]">
        <section
          className={`lg:col-span-4 h-full min-h-0 ${
            mobileTab === 'docs' ? 'block' : 'hidden lg:block'
          }`}
        >
          <DocumentPanel
            documents={documents}
            selectedDocId={selectedDocId}
            selectedDetails={selectedDetails}
            uploading={uploading}
            onUpload={handleUpload}
            onSelectDoc={setSelectedDocId}
            onDeleteDoc={handleDeleteDoc}
            onAskSuggested={(q, docId) => {
              setMobileTab('chat');
              void handleSendMessage(q, [docId]);
            }}
          />
        </section>

        <section
          className={`lg:col-span-8 h-full min-h-0 ${
            mobileTab === 'chat' ? 'block' : 'hidden lg:block'
          }`}
        >
          <ChatPanel
            sessions={chatSessions}
            activeSessionId={activeSessionId}
            messages={messages}
            sending={sending}
            onSelectSession={setActiveSessionId}
            onCreateSession={handleCreateSession}
            onDeleteSession={handleDeleteSession}
            onSendMessage={(q) => handleSendMessage(q)}
          />
        </section>
      </main>
    </div>
  );
}
