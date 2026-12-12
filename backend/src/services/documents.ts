import { randomUUID } from 'node:crypto';
import { NotFoundError, UnsupportedFileError, ValidationError } from '../lib/errors';
import { createUserSupabaseClient } from '../lib/supabase';
import type { AuthenticatedUser } from '../middleware/auth';
import { getExtension } from './extractor';
import { enqueueVersion } from './ingestionWorker';

const ALLOWED_EXTENSIONS = new Set(['pdf', 'txt', 'md', 'csv']);

export interface UploadDocumentInput {
  user: AuthenticatedUser;
  file: Express.Multer.File;
  title?: string;
  documentId?: string;
}

export function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return cleaned || 'document';
}

export async function listDocuments(user: AuthenticatedUser): Promise<unknown[]> {
  const supabase = createUserSupabaseClient(user.token);
  const { data: docs, error } = await supabase
    .from('documents')
    .select('id, title, created_at, updated_at, document_versions(id, version_number, is_latest, original_name, mime_type, size_bytes, status, error_message, page_count, created_at)')
    .eq('user_id', user.id)
    .order('updated_at', { ascending: false });

  if (error) {
    throw new Error(`Failed to list documents: ${error.message}`);
  }
  return docs ?? [];
}

export async function getDocumentDetails(
  user: AuthenticatedUser,
  documentId: string,
): Promise<unknown> {
  const supabase = createUserSupabaseClient(user.token);
  const { data, error } = await supabase
    .from('documents')
    .select('id, title, created_at, updated_at, document_versions(id, version_number, is_latest, original_name, mime_type, size_bytes, status, error_message, page_count, summary, suggested_questions, created_at)')
    .eq('id', documentId)
    .eq('user_id', user.id)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch document: ${error.message}`);
  }
  if (!data) {
    throw new NotFoundError('Document not found');
  }
  return data;
}

export async function uploadDocument(input: UploadDocumentInput): Promise<unknown> {
  const { user, file } = input;
  const supabase = createUserSupabaseClient(user.token);
  const userId = user.id;
  const ext = getExtension(file.originalname);
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new UnsupportedFileError('Allowed file types: pdf, txt, md, csv');
  }
  if (file.size === 0) {
    throw new ValidationError('Uploaded file is empty');
  }

  const safeName = sanitizeFilename(file.originalname);
  let documentId = input.documentId;
  let nextVersion = 1;

  if (documentId) {
    const { data: existingDoc, error: docError } = await supabase
      .from('documents')
      .select('id')
      .eq('id', documentId)
      .eq('user_id', userId)
      .maybeSingle();

    if (docError || !existingDoc) {
      throw new NotFoundError('Target document not found');
    }

    const { data: latestVer } = await supabase
      .from('document_versions')
      .select('version_number')
      .eq('document_id', documentId)
      .eq('user_id', userId)
      .order('version_number', { ascending: false })
      .limit(1)
      .maybeSingle();

    nextVersion = ((latestVer?.version_number as number | undefined) ?? 0) + 1;
  } else {
    const docTitle = input.title?.trim() || safeName.replace(/\.[^.]+$/, '');
    const { data: createdDoc, error: createError } = await supabase
      .from('documents')
      .insert({ user_id: userId, title: docTitle })
      .select('id')
      .single();

    if (createError || !createdDoc) {
      throw new Error(`Failed to create document: ${createError?.message ?? 'unknown error'}`);
    }
    documentId = createdDoc.id as string;
  }

  const versionId = randomUUID();
  const storageKey = `${userId}/${documentId}/${versionId}/${safeName}`;

  const { error: uploadError } = await supabase.storage
    .from('documents')
    .upload(storageKey, file.buffer, {
      contentType: file.mimetype || 'application/octet-stream',
      upsert: false,
    });

  if (uploadError) {
    throw new Error(`Failed to store uploaded file: ${uploadError.message}`);
  }

  const { data: version, error: verError } = await supabase
    .from('document_versions')
    .insert({
      id: versionId,
      document_id: documentId,
      user_id: userId,
      version_number: nextVersion,
      is_latest: false,
      original_name: safeName,
      mime_type: file.mimetype || 'application/octet-stream',
      size_bytes: file.size,
      storage_key: storageKey,
      status: 'pending',
    })
    .select('id, document_id, version_number, is_latest, original_name, status, created_at')
    .single();

  if (verError || !version) {
    await supabase.storage.from('documents').remove([storageKey]);
    throw new Error(`Failed to create document version: ${verError?.message ?? 'unknown error'}`);
  }

  enqueueVersion(versionId);
  return version;
}

export async function deleteDocument(
  user: AuthenticatedUser,
  documentId: string,
): Promise<void> {
  const supabase = createUserSupabaseClient(user.token);
  const userId = user.id;
  const { data: doc, error: docError } = await supabase
    .from('documents')
    .select('id')
    .eq('id', documentId)
    .eq('user_id', userId)
    .maybeSingle();

  if (docError) {
    throw new Error(`Failed to look up document: ${docError.message}`);
  }
  if (!doc) {
    throw new NotFoundError('Document not found');
  }

  const { data: versions } = await supabase
    .from('document_versions')
    .select('storage_key')
    .eq('document_id', documentId)
    .eq('user_id', userId);

  const storageKeys = (versions ?? [])
    .map((v) => v.storage_key as string)
    .filter(Boolean);

  if (storageKeys.length > 0) {
    const { error: storageError } = await supabase.storage.from('documents').remove(storageKeys);
    if (storageError) {
      throw new Error(`Failed to remove stored files: ${storageError.message}`);
    }
  }

  const { error: delError } = await supabase
    .from('documents')
    .delete()
    .eq('id', documentId)
    .eq('user_id', userId);

  if (delError) {
    throw new Error(`Failed to delete document: ${delError.message}`);
  }
}
