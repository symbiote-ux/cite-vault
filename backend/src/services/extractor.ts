import { extname } from 'node:path';
import { UnsupportedFileError, ValidationError } from '../lib/errors';

export interface ExtractedBlock {
  pageNumber: number;
  chunkType: 'text' | 'table';
  sectionHeading: string | null;
  content: string;
}

export interface ExtractedDocument {
  pageCount: number;
  blocks: ExtractedBlock[];
}

export interface DocumentChunkInput {
  chunkIndex: number;
  pageNumber: number;
  chunkType: 'text' | 'table';
  sectionHeading: string | null;
  content: string;
}

interface PdfTextItem {
  str: string;
  x: number;
  y: number;
}

const MAX_TEXT_CHARS = 1200;
const MAX_TABLE_ROWS_PER_CHUNK = 25;

export function getExtension(filename: string): string {
  return extname(filename).slice(1).toLowerCase();
}

export async function extractDocument(
  buffer: Buffer,
  filename: string,
): Promise<ExtractedDocument> {
  const ext = getExtension(filename);
  if (ext === 'pdf') return extractPdf(buffer);
  if (ext === 'txt' || ext === 'md') return extractTextOrMarkdown(buffer.toString('utf8'));
  if (ext === 'csv') return extractCsv(buffer.toString('utf8'));
  throw new UnsupportedFileError(`Unsupported file extension: .${ext || 'unknown'}`);
}

async function extractPdf(buffer: Buffer): Promise<ExtractedDocument> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
  });
  const doc = await loadingTask.promise;
  const blocks: ExtractedBlock[] = [];
  let totalChars = 0;

  for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
    const page = await doc.getPage(pageNum);
    const textContent = await page.getTextContent();
    const items: PdfTextItem[] = [];

    for (const raw of textContent.items) {
      if (!('str' in raw) || !raw.str.trim()) continue;
      const transform = raw.transform as number[];
      items.push({ str: raw.str.trim(), x: transform[4] ?? 0, y: transform[5] ?? 0 });
    }

    for (const b of reconstructPageBlocks(items, pageNum)) {
      totalChars += b.content.length;
      blocks.push(b);
    }
  }

  if (totalChars === 0) {
    throw new ValidationError('No extractable text found; scanned PDFs are not supported');
  }

  return { pageCount: doc.numPages, blocks };
}

function pushBlock(
  blocks: ExtractedBlock[],
  lines: string[],
  pageNumber: number,
  chunkType: 'text' | 'table',
  sectionHeading: string | null,
): void {
  const content = lines.join('\n').trim();
  if (content) blocks.push({ pageNumber, chunkType, sectionHeading, content });
  lines.length = 0;
}

function reconstructPageBlocks(items: PdfTextItem[], pageNumber: number): ExtractedBlock[] {
  if (items.length === 0) return [];

  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfTextItem[][] = [];

  for (const item of sorted) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow[0].y - item.y) <= 3) {
      lastRow.push(item);
    } else {
      rows.push([item]);
    }
  }

  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
  }

  const blocks: ExtractedBlock[] = [];
  const textLines: string[] = [];
  let tableRows: string[][] = [];
  let currentHeading: string | null = null;

  const flushTable = (): void => {
    if (tableRows.length >= 2) {
      blocks.push({
        pageNumber,
        chunkType: 'table',
        sectionHeading: currentHeading,
        content: rowsToMarkdownTable(tableRows),
      });
    } else if (tableRows.length === 1) {
      textLines.push(tableRows[0].join(' '));
    }
    tableRows = [];
  };

  for (const row of rows) {
    const cells = splitRowIntoColumns(row);
    if (cells.length >= 2) {
      pushBlock(blocks, textLines, pageNumber, 'text', currentHeading);
      tableRows.push(cells);
    } else {
      flushTable();
      const line = cells[0] ?? '';
      if (line.length <= 80 && /^[A-Z0-9][A-Za-z0-9\s.:-]{2,}$/.test(line) && !line.endsWith('.')) {
        currentHeading = line;
      }
      textLines.push(line);
    }
  }

  flushTable();
  pushBlock(blocks, textLines, pageNumber, 'text', currentHeading);
  return blocks;
}

function splitRowIntoColumns(row: PdfTextItem[]): string[] {
  const cells: string[] = [];
  let current = row[0].str;
  for (let i = 1; i < row.length; i++) {
    const gap = row[i].x - row[i - 1].x;
    if (gap > 60 && row[i - 1].str.length * 4 < gap - 18) {
      cells.push(current.trim());
      current = row[i].str;
    } else {
      current += ` ${row[i].str}`;
    }
  }
  cells.push(current.trim());
  return cells.filter(Boolean);
}

function extractTextOrMarkdown(raw: string): ExtractedDocument {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    throw new ValidationError('Uploaded text file is empty');
  }

  const lines = normalized.split('\n');
  const blocks: ExtractedBlock[] = [];
  let currentHeading: string | null = null;
  const textBuf: string[] = [];
  const tableBuf: string[] = [];

  for (const line of lines) {
    const headingMatch = line.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      pushBlock(blocks, tableBuf, 1, 'table', currentHeading);
      pushBlock(blocks, textBuf, 1, 'text', currentHeading);
      currentHeading = headingMatch[1].trim();
      textBuf.push(line);
      continue;
    }

    if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
      pushBlock(blocks, textBuf, 1, 'text', currentHeading);
      tableBuf.push(line.trim());
    } else {
      pushBlock(blocks, tableBuf, 1, 'table', currentHeading);
      textBuf.push(line);
    }
  }

  pushBlock(blocks, tableBuf, 1, 'table', currentHeading);
  pushBlock(blocks, textBuf, 1, 'text', currentHeading);
  return { pageCount: 1, blocks };
}

function extractCsv(raw: string): ExtractedDocument {
  const rows = parseCsvRows(raw.replace(/\r\n/g, '\n').trim());
  if (rows.length === 0) {
    throw new ValidationError('Uploaded CSV file is empty');
  }

  return {
    pageCount: 1,
    blocks: [
      {
        pageNumber: 1,
        chunkType: 'table',
        sectionHeading: null,
        content: rowsToMarkdownTable(rows),
      },
    ],
  };
}

function parseCsvRows(input: string): string[][] {
  if (!input) return [];
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function rowsToMarkdownTable(rows: string[][]): string {
  const colCount = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]): string[] =>
    Array.from({ length: colCount }, (_, i) => (r[i] ?? '').replace(/\|/g, '\\|'));

  const header = `| ${pad(rows[0]).join(' | ')} |`;
  const sep = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  const body = rows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`);
  return [header, sep, ...body].join('\n');
}

export function chunkExtractedDocument(extracted: ExtractedDocument): DocumentChunkInput[] {
  const chunks: DocumentChunkInput[] = [];
  let chunkIndex = 0;

  for (const block of extracted.blocks) {
    const parts =
      block.chunkType === 'table'
        ? splitMarkdownTable(block.content, MAX_TABLE_ROWS_PER_CHUNK)
        : splitTextBlock(block.content, MAX_TEXT_CHARS);

    for (const part of parts) {
      chunks.push({
        chunkIndex: chunkIndex++,
        pageNumber: block.pageNumber,
        chunkType: block.chunkType,
        sectionHeading: block.sectionHeading,
        content: part,
      });
    }
  }

  return chunks;
}

function splitMarkdownTable(tableMd: string, maxRows: number): string[] {
  const lines = tableMd.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length <= 2 + maxRows) return [lines.join('\n')];

  const header = lines[0];
  const separator = lines[1].includes('---') ? lines[1] : null;
  const bodyStart = separator ? 2 : 1;
  const bodyLines = lines.slice(bodyStart);
  const parts: string[] = [];

  for (let i = 0; i < bodyLines.length; i += maxRows) {
    const slice = bodyLines.slice(i, i + maxRows);
    const prefix = separator ? [header, separator] : [header];
    parts.push([...prefix, ...slice].join('\n'));
  }
  return parts;
}

function splitTextBlock(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];

  const paragraphs = text.split(/\n{2,}/);
  const parts: string[] = [];
  let current = '';

  for (const para of paragraphs) {
    if (current && current.length + para.length + 2 > maxChars) {
      parts.push(current.trim());
      current = '';
    }
    if (para.length > maxChars) {
      if (current) {
        parts.push(current.trim());
        current = '';
      }
      for (let i = 0; i < para.length; i += maxChars) {
        parts.push(para.slice(i, i + maxChars).trim());
      }
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }

  if (current.trim()) parts.push(current.trim());
  return parts;
}
