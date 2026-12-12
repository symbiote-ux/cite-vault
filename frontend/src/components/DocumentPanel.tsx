'use client';

import { useRef, useState, type ChangeEvent } from 'react';
import {
  FileText,
  History,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { DocumentItem, DocumentVersion } from '@/lib/api';

interface DocumentPanelProps {
  documents: DocumentItem[];
  selectedDocId: string | null;
  selectedDetails: DocumentItem | null;
  uploading: boolean;
  onUpload: (file: File, targetDocId?: string) => Promise<void>;
  onSelectDoc: (docId: string) => void;
  onDeleteDoc: (docId: string) => Promise<void>;
  onAskSuggested: (question: string, documentId: string) => void;
}

function getDisplayVersion(doc: DocumentItem): DocumentVersion | undefined {
  const sorted = [...doc.document_versions].sort((a, b) => b.version_number - a.version_number);
  return sorted.find((v) => v.is_latest) ?? sorted[0];
}

function statusBadgeClass(status: DocumentVersion['status']): string {
  if (status === 'ready') return 'bg-success-container text-success';
  if (status === 'failed') return 'bg-error-container text-error';
  return 'bg-warning-container text-warning';
}

export function DocumentPanel({
  documents,
  selectedDocId,
  selectedDetails,
  uploading,
  onUpload,
  onSelectDoc,
  onDeleteDoc,
  onAskSuggested,
}: DocumentPanelProps) {
  const newFileRef = useRef<HTMLInputElement>(null);
  const versionFileRef = useRef<HTMLInputElement>(null);
  const [versionTargetId, setVersionTargetId] = useState<string | undefined>();

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>, targetId?: string): Promise<void> {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await onUpload(file, targetId);
  }

  const activeDetailsVersion = selectedDetails ? getDisplayVersion(selectedDetails) : undefined;

  return (
    <div className="flex flex-col h-full bg-card border border-outline-variant rounded-2xl shadow-[var(--shadow-ambient)] overflow-hidden">
      <div className="px-4 py-3.5 border-b border-outline-variant flex items-center justify-between gap-2">
        <div>
          <h2 className="font-serif text-base font-semibold text-foreground">Documents</h2>
          <p className="text-xs text-on-surface-variant">PDF, TXT, MD, CSV · Latest version active</p>
        </div>
        <button
          type="button"
          disabled={uploading}
          onClick={() => newFileRef.current?.click()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-accent text-on-accent text-xs font-medium hover:opacity-90 disabled:opacity-60 transition-opacity"
        >
          {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
          Upload
        </button>
        <input
          ref={newFileRef}
          type="file"
          accept=".pdf,.txt,.md,.csv"
          className="hidden"
          onChange={(e) => void handleFileChange(e)}
        />
        <input
          ref={versionFileRef}
          type="file"
          accept=".pdf,.txt,.md,.csv"
          className="hidden"
          onChange={(e) => void handleFileChange(e, versionTargetId)}
        />
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {documents.length === 0 ? (
          <div className="text-center py-10 px-4 bg-card-inset rounded-xl border border-dashed border-outline-variant">
            <FileText className="h-6 w-6 text-on-surface-variant mx-auto mb-2" />
            <p className="text-sm font-medium text-foreground">No documents yet</p>
            <p className="text-xs text-on-surface-variant mt-1">
              Upload a PDF, Markdown, text, or CSV file to start asking grounded questions.
            </p>
          </div>
        ) : (
          documents.map((doc) => {
            const ver = getDisplayVersion(doc);
            const isSelected = doc.id === selectedDocId;
            return (
              <div
                key={doc.id}
                onClick={() => onSelectDoc(doc.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') onSelectDoc(doc.id);
                }}
                className={`rounded-xl border p-3 transition-colors ${
                  isSelected
                    ? 'border-char bg-card-inset'
                    : 'border-outline-variant bg-card hover:bg-card-inset/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">{doc.title}</p>
                    {ver && (
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className="font-mono text-xs text-on-surface-variant">
                          v{ver.version_number}
                        </span>
                        <span
                          className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusBadgeClass(ver.status)}`}
                        >
                          {ver.status}
                        </span>
                        {ver.page_count && (
                          <span className="font-mono text-xs text-on-surface-variant">
                            {ver.page_count}p
                          </span>
                        )}
                      </div>
                    )}
                    {ver?.status === 'failed' && ver.error_message && (
                      <p className="text-xs text-error mt-1.5">{ver.error_message}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      title="Upload new version"
                      aria-label={`Upload new version for ${doc.title}`}
                      onClick={() => {
                        setVersionTargetId(doc.id);
                        versionFileRef.current?.click();
                      }}
                      className="p-1.5 rounded-lg text-on-surface-variant hover:text-foreground hover:bg-moon-2"
                    >
                      <History className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Delete document permanently"
                      aria-label={`Delete ${doc.title}`}
                      onClick={() => void onDeleteDoc(doc.id)}
                      className="p-1.5 rounded-lg text-on-surface-variant hover:text-error hover:bg-error-container"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {selectedDetails && activeDetailsVersion?.status === 'ready' && (
        <div className="border-t border-outline-variant bg-card-inset p-3.5 space-y-2.5 max-h-64 overflow-y-auto">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Sparkles className="h-3.5 w-3.5 text-accent" />
            Overview · {selectedDetails.title} (v{activeDetailsVersion.version_number})
          </div>
          {activeDetailsVersion.summary && (
            <p className="text-xs text-on-surface-variant leading-relaxed">
              {activeDetailsVersion.summary}
            </p>
          )}
          {activeDetailsVersion.suggested_questions &&
            activeDetailsVersion.suggested_questions.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-foreground">Suggested questions</p>
                <div className="flex flex-col gap-1.5">
                  {activeDetailsVersion.suggested_questions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => onAskSuggested(q, selectedDetails.id)}
                      className="text-left text-xs px-2.5 py-1.5 rounded-lg bg-card border border-outline-variant text-foreground hover:border-char transition-colors"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}
        </div>
      )}
    </div>
  );
}
