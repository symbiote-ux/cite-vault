import { getSupabaseAdmin } from '../lib/supabase';
import { chunkExtractedDocument, extractDocument } from './extractor';
import { embedTexts, summarizeDocument } from './gemini';

const CONCURRENCY = 2;
const queue: string[] = [];
let activeCount = 0;

interface VersionJobRow {
  id: string;
  document_id: string;
  user_id: string;
  original_name: string;
  storage_key: string;
}

export function enqueueVersion(versionId: string): void {
  if (!queue.includes(versionId)) {
    queue.push(versionId);
  }
  drainQueue();
}

export async function recoverStaleJobs(): Promise<void> {
  const supabase = getSupabaseAdmin();
  await supabase
    .from('document_versions')
    .update({ status: 'pending', error_message: null })
    .eq('status', 'processing');

  const { data } = await supabase
    .from('document_versions')
    .select('id')
    .eq('status', 'pending')
    .order('created_at', { ascending: true });

  for (const row of data ?? []) {
    enqueueVersion(row.id as string);
  }
}

function drainQueue(): void {
  while (activeCount < CONCURRENCY && queue.length > 0) {
    const versionId = queue.shift();
    if (!versionId) break;
    activeCount++;
    void processVersion(versionId).finally(() => {
      activeCount--;
      drainQueue();
    });
  }
}

export async function processVersion(versionId: string): Promise<void> {
  const supabase = getSupabaseAdmin();

  const { data: claimed, error: claimError } = await supabase
    .from('document_versions')
    .update({ status: 'processing', error_message: null })
    .eq('id', versionId)
    .eq('status', 'pending')
    .select('id, document_id, user_id, original_name, storage_key')
    .maybeSingle();

  if (claimError || !claimed) return;
  const job = claimed as VersionJobRow;

  try {
    const { data: fileBlob, error: dlError } = await supabase.storage
      .from('documents')
      .download(job.storage_key);

    if (dlError || !fileBlob) {
      throw new Error(dlError?.message ?? 'Failed to download raw file from storage');
    }

    const buffer = Buffer.from(await fileBlob.arrayBuffer());
    const extracted = await extractDocument(buffer, job.original_name);
    const chunks = chunkExtractedDocument(extracted);

    if (chunks.length === 0) {
      throw new Error('No chunks generated from document');
    }

    const embeddings = await embedTexts(chunks.map((c) => c.content));
    const sampleForSummary = chunks
      .slice(0, 12)
      .map((c) => (c.sectionHeading ? `## ${c.sectionHeading}\n${c.content}` : c.content))
      .join('\n\n');
    const { summary, suggestedQuestions } = await summarizeDocument(sampleForSummary);

    // Replace any partial chunks from an interrupted run before inserting fresh ones.
    await supabase.from('document_chunks').delete().eq('version_id', job.id).eq('user_id', job.user_id);

    const chunkRows = chunks.map((chunk, i) => ({
      version_id: job.id,
      document_id: job.document_id,
      user_id: job.user_id,
      chunk_index: chunk.chunkIndex,
      page_number: chunk.pageNumber,
      chunk_type: chunk.chunkType,
      section_heading: chunk.sectionHeading,
      content: chunk.content,
      embedding: JSON.stringify(embeddings[i]),
    }));

    const { error: insertError } = await supabase.from('document_chunks').insert(chunkRows);
    if (insertError) {
      throw new Error(`Failed to store chunks: ${insertError.message}`);
    }

    // Atomically flip is_latest only after v2 is completely ready.
    const { error: rpcError } = await supabase.rpc('activate_document_version', {
      p_user_id: job.user_id,
      p_document_id: job.document_id,
      p_version_id: job.id,
      p_page_count: extracted.pageCount,
      p_summary: summary,
      p_suggested_questions: suggestedQuestions,
    });

    if (rpcError) {
      throw new Error(`Failed to activate version: ${rpcError.message}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Document ingestion failed';
    await supabase
      .from('document_versions')
      .update({ status: 'failed', error_message: message })
      .eq('id', job.id)
      .eq('user_id', job.user_id);
  }
}
