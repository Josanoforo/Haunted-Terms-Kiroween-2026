/**
 * Ingestion adapter — S1
 *
 * Spec: ING-1 (immutable source), ING-2 (URL fallback → pasted text),
 *       ING-4 (imported text treated as inert DATA).
 *
 * Implemented:
 *   - paste/textarea → SourceDocument
 *   - .txt file drag-drop/select → SourceDocument
 *   - .pdf file (SELECTABLE TEXT ONLY, no OCR) → extracted text → SourceDocument
 * Deferred:
 *   - URL fetch (ING-2, ING-3) — no CORS proxy approved
 *   - image-only / scanned PDF (OCR) — NOT approved; such a PDF fails honestly
 *
 * ING-4 SECURITY NOTE: Text from any source is ALWAYS treated as data.
 * It is stored as a plain string and rendered via Preact's text nodes (not innerHTML).
 * The segmentation and classification pipeline never executes content from the text.
 * PDF bytes are decoded, never rendered or executed; embedded actions/scripts are ignored.
 */

import type { IngestionResult, SourceDocument } from '../types'
import { sha256Hex } from './hash'
import { segmentParagraphs } from './segmentation'
import { detectInjection, logInjection } from './injection-guard'
import { extractPdfText, looksLikePdf } from './pdf-extract'
import { buildVisualOutcome } from './visual-source'

/** 500 KiB hard limit on pasted/file text (UTF-16 length). */
export const MAX_INPUT_LENGTH = 500 * 1024

/** 5.3 (P6): byte cap on a PDF file BEFORE extraction (guards extraction cost). */
export const MAX_PDF_BYTES = 20 * 1024 * 1024

/** 5.3: a ZIP container (PK\x03\x04) — DOCX/XLSX/PPTX and other OOXML are ZIPs. */
function looksLikeZipDoc(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
}

/** 5.3: an HTML document — optional BOM/whitespace then "<!doctype html" or "<html". */
function looksLikeHtml(bytes: Uint8Array): boolean {
  let i = 0
  // skip a UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3
  // skip leading ASCII whitespace
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(i, i + 64)).toLowerCase()
  return head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<?xml') && /<html/.test(head)
}

/**
 * Ingest a plain-text string (from a paste or textarea).
 * Returns an immutable SourceDocument and paragraph spans.
 */
export async function ingestText(
  rawText: string,
  label: string = '',
  sourceKind: 'paste' | 'file' = 'paste',
): Promise<IngestionResult> {
  if (!rawText || !rawText.trim()) {
    return { ok: false, errorCode: 'EMPTY_INPUT', message: 'El texto está vacío. Pega el contenido del contrato.' }
  }

  if (rawText.length > MAX_INPUT_LENGTH) {
    return {
      ok: false,
      errorCode: 'INPUT_TOO_LARGE',
      message: `El texto excede el límite de ${Math.round(MAX_INPUT_LENGTH / 1024)} KiB. Reduce el contenido.`,
    }
  }

  // 5.3 (P6): ONE newline normalisation for EVERY input path before hashing, so
  // a CRLF paste and the same text as LF produce the SAME hash and the SAME
  // paragraph offsets (cross-platform determinism; required for the B11 hash
  // match). The RECONSTRUCTED/REPLAY loaders already LF-normalise before calling
  // here, so their fixture hashes are unchanged. Saved readings re-hash their
  // stored source on reopen; the reading-history loader accepts either the
  // normalised or the legacy raw hash (read-both migration) so old CRLF-saved
  // records still validate.
  const text = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n')

  // ING-4: detect and log any embedded instructions; they remain inert.
  const injection = detectInjection(text)
  if (injection.found) {
    logInjection(injection)
  }

  const hash = await sha256Hex(text)
  const capturedAt = new Date().toISOString()

  const doc: SourceDocument = {
    text,
    hash,
    capturedAt,
    label: label.trim().slice(0, 200), // prevent unbounded label length
    sourceKind,
  }

  const paragraphs = segmentParagraphs(text)

  // 5.3: surface whether embedded agent-directed instructions were detected so
  // the UI can show a NEUTRAL notice (the text is treated as contract data, not
  // instructions) and the analyze request can carry the flag.
  return { ok: true, doc, paragraphs, ...(injection.found ? { injectionDetected: true } : {}) }
}

/**
 * Read a File/Blob's bytes in a way that works across runtimes. Prefers the
 * standard Blob.arrayBuffer() (real browsers); falls back to the Response(blob)
 * body reader where Blob.arrayBuffer is absent (some test runtimes). Returns
 * null on failure so the caller can surface a typed read error.
 */
async function readFileBytes(file: File): Promise<Uint8Array | null> {
  try {
    if (typeof (file as { arrayBuffer?: unknown }).arrayBuffer === 'function') {
      return new Uint8Array(await file.arrayBuffer())
    }
    if (typeof Response === 'function') {
      return new Uint8Array(await new Response(file).arrayBuffer())
    }
    if (typeof (file as { text?: unknown }).text === 'function') {
      return new TextEncoder().encode(await file.text())
    }
  } catch {
    return null
  }
  return null
}

/**
 * Ingest a File object. Routes by content:
 *   - A PDF (detected by the %PDF- magic header, with .pdf/MIME as a secondary
 *     hint) → extract the SELECTABLE text layer (no OCR) → ingestText.
 *   - Anything else → read as UTF-8 plain text (.txt) → ingestText.
 * Extraction failures surface honestly as typed ingestion errors; the paste and
 * .txt paths are unchanged.
 */
export async function ingestFile(file: File, label?: string): Promise<IngestionResult> {
  const nameHint = /\.pdf$/i.test(file.name) || file.type === 'application/pdf'

  // Read the bytes once; decide PDF vs text from the actual content (magic
  // header), so a mislabeled file still routes correctly and a .txt that merely
  // mentions PDF is never misrouted.
  const bytes = await readFileBytes(file)
  if (!bytes) {
    return { ok: false, errorCode: 'ENCODING_ERROR', message: 'No se pudo leer el archivo. Verifica que sea texto plano (.txt) o un PDF con texto seleccionable.' }
  }

  // 5.3 (P6): reject unsupported binary/markup formats by CONTENT SNIFFING (not
  // only the extension), with a clear "paste the text" message. A DOCX/XLSX/PPTX
  // is a ZIP (PK\x03\x04) — distinguish it from a PDF. An HTML document (BOM/space
  // then <!doctype html> or <html) is markup, not a contract to decode as text.
  if (!looksLikePdf(bytes) && !nameHint) {
    if (looksLikeZipDoc(bytes) || looksLikeHtml(bytes)) {
      return { ok: false, errorCode: 'UNSUPPORTED_FORMAT', message: 'DOCX/HTML no es compatible; pega el texto.' }
    }
  }

  if (looksLikePdf(bytes) || nameHint) {
    // A .pdf name hint without the magic header is a malformed/forged PDF.
    if (!looksLikePdf(bytes)) {
      return { ok: false, errorCode: 'PDF_PARSE_ERROR', message: 'El archivo no es un PDF válido.' }
    }
    // 5.3: a byte cap BEFORE extraction so a huge PDF never drives extraction
    // cost/time; surfaced as the honest too-large message (chars cap is separate).
    if (bytes.length > MAX_PDF_BYTES) {
      return { ok: false, errorCode: 'INPUT_TOO_LARGE', message: `El PDF excede el límite de ${Math.round(MAX_PDF_BYTES / (1024 * 1024))} MiB. Reduce el archivo o pega el texto.` }
    }
    const extracted = await extractPdfText(bytes)
    if (!extracted.ok) {
      return { ok: false, errorCode: extracted.errorCode, message: extracted.message }
    }
    const ingested = await ingestText(extracted.text, label ?? file.name, 'file')
    if (!ingested.ok) return ingested
    // S6c: attach extraction evidence only when it is bound to the actual
    // ingested text (ingestText may normalise newlines again; a mismatch drops
    // the evidence rather than claiming offsets into different text).
    const bound =
      extracted.extraction !== undefined &&
      ingested.doc.text === extracted.text &&
      extracted.extraction.textLengthUtf16 === ingested.doc.text.length
    // SM5a: the ORIGINAL bytes (never the extracted text) become bounded visual evidence, or an explicit
    // reason the source stays text-only. Taken at this seam because only here are the exact bytes, the
    // page evidence of those same bytes and the final canonical hash all known. Page evidence that is not
    // bound to the final text is not used to attribute pages.
    const visual = buildVisualOutcome(bytes, bound ? extracted.extraction : undefined, ingested.doc.hash)
    return { ...ingested, ...(bound && extracted.extraction ? { extraction: extracted.extraction } : {}), visual }
  }
  // Plain-text path (UTF-8 .txt). Decode the bytes we already read.
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  } catch {
    return { ok: false, errorCode: 'ENCODING_ERROR', message: 'No se pudo leer el archivo. Verifica que sea texto plano (.txt).' }
  }
  return ingestText(text, label ?? file.name, 'file')
}
