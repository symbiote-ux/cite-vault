-- CiteVault initial schema: pgvector, tables, indexes, RLS, Storage, and hybrid RRF RPC.

CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Documents (logical document identity per user)
CREATE TABLE documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_documents_user_updated ON documents (user_id, updated_at DESC);

-- 2. Document Versions (tracks v1, v2, ...; only latest ready version is searchable)
CREATE TABLE document_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  version_number INT NOT NULL CHECK (version_number > 0),
  is_latest BOOLEAN NOT NULL DEFAULT false,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  storage_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'ready', 'failed')),
  error_message TEXT,
  page_count INT,
  summary TEXT,
  suggested_questions JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (document_id, version_number)
);

CREATE INDEX idx_document_versions_doc_latest ON document_versions (document_id, is_latest);
CREATE INDEX idx_document_versions_user_status ON document_versions (user_id, status);

-- 3. Document Chunks (page-indexed text & Markdown tables + 768-dim Gemini embeddings + FTS)
CREATE TABLE document_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id UUID NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  chunk_index INT NOT NULL CHECK (chunk_index >= 0),
  page_number INT NOT NULL DEFAULT 1 CHECK (page_number >= 1),
  chunk_type TEXT NOT NULL CHECK (chunk_type IN ('text', 'table')),
  section_heading TEXT,
  content TEXT NOT NULL,
  tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  embedding vector(768) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_document_chunks_embedding ON document_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX idx_document_chunks_tsv ON document_chunks USING gin (tsv);
CREATE INDEX idx_document_chunks_user_version ON document_chunks (user_id, version_id);

-- 4. Chat Sessions & Messages
CREATE TABLE chat_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'New Chat',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_chat_sessions_user_updated ON chat_sessions (user_id, updated_at DESC);

CREATE TABLE chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  citations JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_chat_messages_session_created ON chat_messages (session_id, created_at ASC);

-- 5. Row-Level Security (defense-in-depth alongside Express user_id filtering)
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own documents" ON documents
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users manage own document_versions" ON document_versions
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users manage own document_chunks" ON document_chunks
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users manage own chat_sessions" ON chat_sessions
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users manage own chat_messages" ON chat_messages
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- 6. Private Supabase Storage Bucket for raw documents (<userId>/<documentId>/<versionId>/<filename>)
INSERT INTO storage.buckets (id, name, public)
VALUES ('documents', 'documents', false)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Users manage own document objects" ON storage.objects
  FOR ALL
  USING (bucket_id = 'documents' AND auth.uid()::text = (storage.foldername(name))[1])
  WITH CHECK (bucket_id = 'documents' AND auth.uid()::text = (storage.foldername(name))[1]);

-- 7. Atomic version activation: keeps v1 searchable until v2 is ready, then swaps in one transaction
CREATE OR REPLACE FUNCTION activate_document_version(
  p_user_id UUID,
  p_document_id UUID,
  p_version_id UUID,
  p_page_count INT,
  p_summary TEXT,
  p_suggested_questions JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE document_versions
  SET is_latest = false
  WHERE document_id = p_document_id
    AND user_id = p_user_id
    AND id <> p_version_id
    AND is_latest = true;

  UPDATE document_versions
  SET status = 'ready',
      is_latest = true,
      page_count = p_page_count,
      summary = p_summary,
      suggested_questions = p_suggested_questions,
      error_message = NULL
  WHERE id = p_version_id
    AND document_id = p_document_id
    AND user_id = p_user_id;

  UPDATE documents
  SET updated_at = now()
  WHERE id = p_document_id
    AND user_id = p_user_id;
END;
$$;

-- 8. Hybrid RRF Search RPC: strictly scoped to p_user_id, is_latest = true, and status = 'ready'
CREATE OR REPLACE FUNCTION match_document_chunks(
  p_user_id UUID,
  p_query_embedding vector(768),
  p_query_text TEXT,
  p_match_count INT DEFAULT 8,
  p_document_ids UUID[] DEFAULT NULL
)
RETURNS TABLE (
  chunk_id UUID,
  document_id UUID,
  document_title TEXT,
  version_id UUID,
  version_number INT,
  page_number INT,
  chunk_type TEXT,
  section_heading TEXT,
  content TEXT,
  semantic_score DOUBLE PRECISION,
  rrf_score DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH scoped_chunks AS (
    SELECT
      c.id AS chunk_id,
      c.document_id,
      d.title AS document_title,
      c.version_id,
      dv.version_number,
      c.page_number,
      c.chunk_type,
      c.section_heading,
      c.content,
      c.tsv,
      1 - (c.embedding <=> p_query_embedding) AS semantic_score
    FROM document_chunks c
    JOIN document_versions dv ON dv.id = c.version_id
    JOIN documents d ON d.id = c.document_id
    WHERE c.user_id = p_user_id
      AND dv.user_id = p_user_id
      AND dv.is_latest = true
      AND dv.status = 'ready'
      AND (p_document_ids IS NULL OR c.document_id = ANY(p_document_ids))
  ),
  semantic_ranked AS (
    SELECT *, ROW_NUMBER() OVER (ORDER BY semantic_score DESC) AS sem_rank
    FROM scoped_chunks
    ORDER BY semantic_score DESC
    LIMIT GREATEST(p_match_count * 3, 20)
  ),
  fts_ranked AS (
    SELECT
      chunk_id,
      ROW_NUMBER() OVER (
        ORDER BY ts_rank(tsv, websearch_to_tsquery('english', p_query_text)) DESC
      ) AS fts_rank
    FROM scoped_chunks
    WHERE p_query_text <> ''
      AND tsv @@ websearch_to_tsquery('english', p_query_text)
    ORDER BY fts_rank ASC
    LIMIT GREATEST(p_match_count * 3, 20)
  ),
  combined AS (
    SELECT
      COALESCE(s.chunk_id, f.chunk_id) AS chunk_id,
      COALESCE(1.0 / (60 + s.sem_rank), 0.0) + COALESCE(1.0 / (60 + f.fts_rank), 0.0) AS rrf_score
    FROM semantic_ranked s
    FULL OUTER JOIN fts_ranked f ON f.chunk_id = s.chunk_id
  )
  SELECT
    sc.chunk_id,
    sc.document_id,
    sc.document_title,
    sc.version_id,
    sc.version_number,
    sc.page_number,
    sc.chunk_type,
    sc.section_heading,
    sc.content,
    sc.semantic_score,
    c.rrf_score
  FROM combined c
  JOIN scoped_chunks sc ON sc.chunk_id = c.chunk_id
  ORDER BY c.rrf_score DESC
  LIMIT p_match_count;
$$;
