'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  Loader2,
  MessageSquarePlus,
  Send,
  Trash2,
} from 'lucide-react';
import type { ChatMessage, ChatSession, Citation } from '@/lib/api';

interface ChatPanelProps {
  sessions: ChatSession[];
  activeSessionId: string | null;
  messages: ChatMessage[];
  sending: boolean;
  onSelectSession: (id: string) => void;
  onCreateSession: () => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
  onSendMessage: (question: string) => Promise<void>;
}

export function ChatPanel({
  sessions,
  activeSessionId,
  messages,
  sending,
  onSelectSession,
  onCreateSession,
  onDeleteSession,
  onSendMessage,
}: ChatPanelProps) {
  const [input, setInput] = useState('');
  const [activeCitation, setActiveCitation] = useState<Citation | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [messages.length, sending]);

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    setInput('');
    await onSendMessage(trimmed);
  }

  return (
    <div className="flex flex-col h-full bg-card border border-outline-variant rounded-2xl shadow-[var(--shadow-ambient)] overflow-hidden">
      <div className="px-4 py-3 border-b border-outline-variant flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <select
            aria-label="Chat session"
            value={activeSessionId ?? ''}
            onChange={(e) => onSelectSession(e.target.value)}
            className="rounded-xl border border-outline-variant bg-card px-3 py-1.5 text-xs font-medium text-foreground max-w-[220px] truncate"
          >
            {sessions.length === 0 && <option value="">No sessions yet</option>}
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
          {activeSessionId && (
            <button
              type="button"
              title="Delete chat session"
              aria-label="Delete chat session"
              onClick={() => void onDeleteSession(activeSessionId)}
              className="p-1.5 rounded-lg text-on-surface-variant hover:text-error hover:bg-error-container"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => void onCreateSession()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-outline-variant bg-card text-xs font-medium text-foreground hover:bg-card-inset"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" />
          New chat
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-12 px-4">
            <BookOpen className="h-7 w-7 text-on-surface-variant mb-2" />
            <p className="text-sm font-medium text-foreground">Ask your documents anything</p>
            <p className="text-xs text-on-surface-variant mt-1 max-w-sm">
              Answers are strictly grounded in your latest document versions with page and excerpt citations.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            const citations = msg.citations ?? [];
            const isAbstention = !isUser && citations.length === 0;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    isUser
                      ? 'bg-char text-white'
                      : isAbstention
                        ? 'bg-warning-container/60 border border-warning/20 text-foreground'
                        : 'bg-card-inset border border-outline-variant text-foreground'
                  }`}
                >
                  {isAbstention && (
                    <div className="flex items-center gap-1.5 text-xs font-medium text-warning mb-1">
                      <AlertCircle className="h-3.5 w-3.5" />
                      No grounded evidence found
                    </div>
                  )}
                  {msg.content}
                </div>

                {citations.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2 max-w-[85%]">
                    {citations.map((cit, idx) => (
                      <button
                        key={cit.chunkId}
                        type="button"
                        onClick={() =>
                          setActiveCitation((prev) =>
                            prev?.chunkId === cit.chunkId ? null : cit,
                          )
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-mono transition-colors ${
                          activeCitation?.chunkId === cit.chunkId
                            ? 'border-accent bg-error-container text-accent'
                            : 'border-outline-variant bg-card text-on-surface-variant hover:text-foreground hover:border-char'
                        }`}
                      >
                        <span className="font-semibold">[{idx + 1}]</span>
                        <span className="truncate max-w-[140px]">{cit.documentTitle}</span>
                        <span>· v{cit.versionNumber} · p.{cit.pageNumber}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
        {sending && (
          <div className="flex flex-col items-start">
            <div className="max-w-[85%] rounded-2xl px-4 py-3 bg-card-inset border border-outline-variant text-xs text-on-surface-variant inline-flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent shrink-0" />
              <span>Searching documents &amp; verifying citations...</span>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {activeCitation && (
        <div className="border-t border-outline-variant bg-card-inset px-4 py-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-foreground">
              {activeCitation.documentTitle} ·{' '}
              <span className="font-mono">
                v{activeCitation.versionNumber} · Page {activeCitation.pageNumber} ·{' '}
                {activeCitation.chunkType}
              </span>
            </p>
            <button
              type="button"
              onClick={() => setActiveCitation(null)}
              className="text-xs text-on-surface-variant hover:text-foreground"
            >
              Close
            </button>
          </div>
          <pre className="text-xs font-mono text-on-surface-variant whitespace-pre-wrap bg-card border border-outline-variant rounded-xl p-2.5 max-h-36 overflow-y-auto">
            {activeCitation.excerpt}
          </pre>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="p-3 border-t border-outline-variant bg-card flex items-center gap-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask a question about your documents..."
          className="flex-1 rounded-xl border border-outline-variant bg-card-inset px-3.5 py-2.5 text-sm text-foreground placeholder:text-on-surface-variant/70 focus:outline-none focus:border-char"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          aria-label="Send message"
          className="px-4 py-2.5 rounded-xl bg-char text-white text-sm font-medium hover:bg-char-2 disabled:opacity-50 inline-flex items-center gap-1.5"
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          <span className="hidden sm:inline">Ask</span>
        </button>
      </form>
    </div>
  );
}
