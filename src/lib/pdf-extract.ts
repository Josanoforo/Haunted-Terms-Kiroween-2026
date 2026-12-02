/**
 * pdf-extract.ts — Wave C C2: selectable-text PDF text extraction. NO OCR.
 *
 * Extracts the SELECTABLE TEXT of a PDF using Mozilla's PDF.js (pdfjs-dist, a
 * maintained project-local dependency). Unlike a naive stream scan, PDF.js
 * resolves the document object graph and returns the text of the REFERENCED
 * PAGES IN PAGE ORDER with correct per-font character decoding (encoding /
 * ToUnicode / CID maps). This fixes two integrity defects of the previous
 * hand-rolled scanner:
 *   1. It never harvests unreferenced / non-page / stale streams as if they
 *      were contract text — only text reachable from the page tree is returned.
 *      A structurally-incomplete PDF (e.g. /Count 0 /Kids []) yields NO page
 *      text and therefore an honest PDF_NO_TEXT failure, not stray stream bytes.
 *   2. It decodes characters through each page's fonts, so accented Spanish
 *      text and non-trivial encodings come through correctly rather than
 *      garbled.
 *
 * Boundaries:
 *   • Selectable text only. A scanned / image-only PDF (no text layer) yields
 *     PDF_NO_TEXT. We do NOT OCR, reconstruct, or guess.
 *   • Extracted text feeds the EXACT SAME ingestion pipeline as paste/.txt
 *     (hash, injection guard, segmentation, immutability). It is inert DATA.
 *   • PDF.js runs with eval and embedded-JS disabled; no network fetch of
 *     external fonts/cmaps; no rendering. Embedded actions/scripts are not run.
 */

import type {
  PdfExtractionEvidence,
  PdfInsertedText,
  PdfMarkedContentRecord,
  PdfPageEvidence,
  PdfPageStructure,
  PdfTextItemEvidence,
} from './extraction-types'

export type PdfExtractResult =
  | { readonly ok: true; readonly text: string; readonly extraction?: PdfExtractionEvidence }
  | { readonly ok: false; readonly errorCode: 'PDF_NO_TEXT' | 'PDF_PARSE_ERROR'; readonly message: string }

/** The 5-byte PDF magic header "%PDF-". */
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]

/** Quick structural check: does the buffer begin with the PDF magic header? */
export function looksLikePdf(bytes: Uint8Array): boolean {
  if (bytes.length < PDF_MAGIC.length) return false
  for (let i = 0; i < PDF_MAGIC.length; i++) if (bytes[i] !== PDF_MAGIC[i]) return false
  return true
}

// ─── PDF.js lazy loader + worker configuration ──────────────────────────────
//
// PDF.js is loaded lazily (it is only needed when a PDF is actually ingested)
// via the "legacy" build, which runs in both the browser and Node/jsdom. The
// worker is configured once: in a Vite/browser environment a bundled module
// worker URL is used; in Node/vitest the worker module is resolved on disk.
// If no worker URL can be established, PDF.js falls back to a main-thread
// "fake worker", which is acceptable here (small contract PDFs, no rendering).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pdfjsModule: any = null

export async function loadPdfjs(): Promise<any> {
  if (pdfjsModule) return pdfjsModule
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mod: any = await import('pdfjs-dist/legacy/build/pdf.mjs')
  try {
    const metaResolve = (import.meta as unknown as { resolve?: (s: string) => string }).resolve
    let workerSrc = ''
    // Node and jsdom (vitest) can resolve the worker module to an on-disk file
    // URL. A real browser also exposes import.meta.resolve but CANNOT resolve a
    // bare package specifier (it throws), so we fall back to the stable public
    // asset. Try resolve first; on any failure use the public worker URL.
    if (typeof metaResolve === 'function') {
      try { workerSrc = metaResolve('pdfjs-dist/legacy/build/pdf.worker.mjs') } catch { workerSrc = '' }
    }
    if (!workerSrc) {
      // Browser (Vite): the worker ships as a stable public asset
      // (public/pdf.worker.min.mjs → served at <base>pdf.worker.min.mjs),
      // avoiding fragile bundler worker-URL rewriting.
      const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/'
      workerSrc = new URL(`${base}pdf.worker.min.mjs`, globalThis.location?.href ?? 'http://localhost/').href
    }
    mod.GlobalWorkerOptions.workerSrc = workerSrc
  } catch {
    /* fall through to PDF.js's main-thread fake worker */
  }
  pdfjsModule = mod
  return mod
}

/** Normalize harvested text: unify newlines, trim per-line, collapse blank runs. */
function normalize(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// ─── S6c evidence helpers ───────────────────────────────────────────────────

/** One piece of the PRE-normalization combined text, with its origin. */
interface Seg {
  /** 0 = item rawStr, 1 = item EOL '\n', 2 = page separator '\n\n'. */
  readonly k: 0 | 1 | 2
  /** k 0/1: index into the flat item list; k 2: 0-based page index it precedes. */
  readonly ref: number
  readonly str: string
}

interface FlatItem {
  readonly pageIdx: number
  readonly item: PdfTextItemEvidence
}

function numberArrayOrNull(v: unknown, len?: number): number[] | null {
  if (!Array.isArray(v)) return null
  if (len !== undefined && v.length !== len) return null
  for (const n of v) if (typeof n !== 'number' || !Number.isFinite(n)) return null
  return v.slice() as number[]
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function stringOrNull(v: unknown): string | null {
  return typeof v === 'string' ? v : null
}

function clonePlain<T>(v: T): T {
  try {
    if (typeof structuredClone === 'function') return structuredClone(v)
  } catch { /* fall through to the original reference */ }
  return v
}

/** SHA-256 hex of the original PDF bytes via Web Crypto; null if unavailable (never invented). */
async function sha256BytesHex(bytes: Uint8Array): Promise<string | null> {
  try {
    const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle
    if (!subtle) return null
    const digest = await subtle.digest('SHA-256', bytes as unknown as BufferSource)
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}

/**
 * Replays the EXACT canonical normalization (CRLF/CR→LF, per-line trailing
 * space/tab strip, \n{3,}→\n\n, trim) over per-character provenance, then fills
 * item fragments, inserted-text spans and page text ranges in place. Returns
 * null if the replay does not reproduce `finalText` exactly (never guessed).
 */
function mapProvenance(
  segs: readonly Seg[],
  flat: readonly FlatItem[],
  pages: PdfPageEvidence[],
  finalText: string,
): PdfInsertedText[] | null {
  let total = 0
  for (const s of segs) total += s.str.length
  const ch = new Uint16Array(total)
  const kind = new Uint8Array(total) // 0 item char, 1 item eol, 2 page sep, 3 normalized newline
  const ref = new Int32Array(total)
  const raw = new Int32Array(total)
  let n = 0
  for (const s of segs) {
    for (let j = 0; j < s.str.length; j++) {
      ch[n] = s.str.charCodeAt(j)
      kind[n] = s.k
      ref[n] = s.ref
      raw[n] = s.k === 0 ? j : -1
      n++
    }
  }
  const copy = (from: number, to: number) => {
    if (from === to) return
    ch[to] = ch[from]; kind[to] = kind[from]; ref[to] = ref[from]; raw[to] = raw[from]
  }

  // Pass 1: CRLF / lone CR → one LF, provenance 'normalized-newline'.
  let w = 0
  for (let r = 0; r < n; r++) {
    if (ch[r] === 13) {
      const hasLf = r + 1 < n && ch[r + 1] === 10
      const originRef = ref[r]
      ch[w] = 10; kind[w] = 3; ref[w] = originRef; raw[w] = -1
      w++
      if (hasLf) r++
    } else {
      copy(r, w); w++
    }
  }
  n = w

  // Pass 2: strip trailing space/tab on every line (removed chars are dropped, never mapped).
  w = 0
  let lineStart = 0
  for (let r = 0; r < n; r++) {
    if (ch[r] === 10) {
      while (w > lineStart && (ch[w - 1] === 32 || ch[w - 1] === 9)) w--
      copy(r, w); w++
      lineStart = w
    } else {
      copy(r, w); w++
    }
  }
  while (w > lineStart && (ch[w - 1] === 32 || ch[w - 1] === 9)) w--
  n = w

  // Pass 3: collapse runs of 3+ LF to exactly two (the first two survive).
  w = 0
  let run = 0
  for (let r = 0; r < n; r++) {
    if (ch[r] === 10) {
      run++
      if (run > 2) continue
    } else {
      run = 0
    }
    copy(r, w); w++
  }
  n = w

  // Pass 4: trim (JS whitespace definition, identical to String.prototype.trim).
  let s = ''
  for (let i = 0; i < n; i += 8192) {
    s += String.fromCharCode.apply(null, Array.from(ch.subarray(i, Math.min(n, i + 8192))))
  }
  const lead = s.length - s.trimStart().length
  const trail = s.length - s.trimEnd().length
  const kept = lead >= s.length ? '' : s.slice(lead, s.length - trail)
  if (kept !== finalText) return null
  const m = kept.length

  const inserted: PdfInsertedText[] = []
  const pageMin = new Array<number>(pages.length).fill(-1)
  const pageMax = new Array<number>(pages.length).fill(-1)
  let curRef = -1
  let curFrag: { rawStartUtf16: number; rawEndUtf16: number; startUtf16: number; endUtf16: number } | null = null

  for (let f = 0; f < m; f++) {
    const u = lead + f
    const k = kind[u]
    let pageIdx = -1
    if (k === 0) {
      const fi = flat[ref[u]]
      pageIdx = fi.pageIdx
      if (curFrag && curRef === ref[u] && curFrag.endUtf16 === f && curFrag.rawEndUtf16 === raw[u]) {
        curFrag.rawEndUtf16++
        curFrag.endUtf16++
      } else {
        curFrag = { rawStartUtf16: raw[u], rawEndUtf16: raw[u] + 1, startUtf16: f, endUtf16: f + 1 }
        curRef = ref[u]
        fi.item.fragments.push(curFrag)
      }
    } else {
      curFrag = null
      if (k === 2) {
        const last = inserted[inserted.length - 1]
        const pageNumber = pages[ref[u]]?.pageNumber ?? null
        if (last && last.reason === 'page-separator' && last.endUtf16 === f && last.pageNumber === pageNumber) {
          inserted[inserted.length - 1] = { ...last, endUtf16: f + 1 }
        } else {
          inserted.push({ startUtf16: f, endUtf16: f + 1, reason: 'page-separator', pageNumber, itemIndex: null })
        }
      } else {
        const fi = flat[ref[u]]
        pageIdx = fi.pageIdx
        inserted.push({
          startUtf16: f,
          endUtf16: f + 1,
          reason: k === 1 ? 'item-eol' : 'normalized-newline',
          pageNumber: pages[fi.pageIdx].pageNumber,
          itemIndex: fi.item.itemIndex,
        })
      }
    }
    if (pageIdx >= 0) {
      if (pageMin[pageIdx] < 0) pageMin[pageIdx] = f
      pageMax[pageIdx] = f + 1
    }
  }
  for (let i = 0; i < pages.length; i++) {
    ;(pages[i] as { textRange: PdfPageEvidence['textRange'] }).textRange =
      pageMin[i] < 0 ? null : { startUtf16: pageMin[i], endUtf16: pageMax[i] }
  }
  return inserted
}


/**
 * Extract the selectable text layer from PDF bytes using PDF.js, in page order.
 * Returns the literal text on success, or a typed honest failure:
 *   • PDF_NO_TEXT     — valid PDF but no referenced page text (scanned/image-only
 *                       or structurally-incomplete page tree). Never OCRs.
 *   • PDF_PARSE_ERROR — not a PDF, or a malformed/unsupported structure PDF.js
 *                       cannot open.
 */
export async function extractPdfText(bytes: Uint8Array): Promise<PdfExtractResult> {
  if (!looksLikePdf(bytes)) {
    return { ok: false, errorCode: 'PDF_PARSE_ERROR', message: 'El archivo no es un PDF válido.' }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let pdfjs: any
  try {
    pdfjs = await loadPdfjs()
  } catch {
    return { ok: false, errorCode: 'PDF_PARSE_ERROR', message: 'No se pudo inicializar el lector de PDF.' }
  }

  // Copy into a fresh buffer: PDF.js transfers/detaches the input buffer.
  // Hash the ORIGINAL bytes first (separate from the canonical text hash).
  const sourceBytesSha256 = await sha256BytesHex(bytes)
  const data = new Uint8Array(bytes.length)
  data.set(bytes)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let doc: any
  try {
    doc = await pdfjs.getDocument({
      data,
      isEvalSupported: false,   // never eval embedded content
      disableFontFace: true,    // text extraction only, no font rendering
      useSystemFonts: false,    // no system font lookup
      useWorkerFetch: false,    // no network fetch of cmaps/fonts
      stopAtErrors: false,      // tolerate recoverable page errors, still page-ordered
    }).promise
  } catch {
    // Malformed / password-protected / unsupported structure.
    return { ok: false, errorCode: 'PDF_PARSE_ERROR', message: 'No se pudo abrir el PDF. Puede estar dañado, protegido o no contener texto seleccionable.' }
  }

  const numPages: number = typeof doc.numPages === 'number' ? doc.numPages : 0
  let combined = ''
  const segs: Seg[] = []
  const flat: FlatItem[] = []
  const pages: PdfPageEvidence[] = []
  try {
    for (let p = 1; p <= numPages; p++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const page = await doc.getPage(p) // referenced page, in order
      const tc = await page.getTextContent({ includeMarkedContent: true })
      const rawItems: unknown[] = Array.isArray(tc.items) ? tc.items : []

      const pageIdx = pages.length
      const evItems: PdfTextItemEvidence[] = []
      const markedContent: PdfMarkedContentRecord[] = []
      const otherNonText: number[] = []
      const pageSegs: Seg[] = []
      let pageText = ''

      for (let i = 0; i < rawItems.length; i++) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const it: any = rawItems[i]
        if (typeof it?.str !== 'string') {
          // Non-text entry: keep its ORIGINAL index; never emitted as text.
          if (typeof it?.type === 'string') {
            markedContent.push(typeof it.id === 'string'
              ? { itemIndex: i, type: it.type, id: it.id }
              : { itemIndex: i, type: it.type })
          } else {
            otherNonText.push(i)
          }
          continue
        }
        const ev: PdfTextItemEvidence = {
          itemIndex: i,
          rawStr: it.str,
          transform: numberArrayOrNull(it.transform),
          width: finiteOrNull(it.width),
          height: finiteOrNull(it.height),
          dir: stringOrNull(it.dir),
          fontName: stringOrNull(it.fontName),
          hasEOL: typeof it.hasEOL === 'boolean' ? it.hasEOL : null,
          fragments: [],
        }
        evItems.push(ev)
        const ref = flat.length
        flat.push({ pageIdx, item: ev })
        pageText += it.str
        pageSegs.push({ k: 0, ref, str: it.str })
        if (it.hasEOL) {
          pageText += '\n'
          pageSegs.push({ k: 1, ref, str: '\n' })
        }
      }

      if (pageText.trim()) {
        if (segs.length > 0) {
          combined += '\n\n'
          segs.push({ k: 2, ref: pageIdx, str: '\n\n' })
        }
        combined += pageText
        for (const s of pageSegs) segs.push(s)
      }

      // Raw page geometry (evidence only; no rendering).
      let viewport: PdfPageEvidence['viewport']
      try {
        if (typeof page.getViewport === 'function') {
          const vp = page.getViewport({ scale: 1 })
          const t = numberArrayOrNull(vp?.transform)
          const vw = finiteOrNull(vp?.width)
          const vh = finiteOrNull(vp?.height)
          if (t && vw !== null && vh !== null) viewport = { width: vw, height: vh, transform: t }
        }
      } catch { /* viewport stays absent */ }

      // Actual tagged structure only; absence/failure is 'unknown', never reconstructed.
      let structure: PdfPageStructure = { status: 'unknown', signals: [], unknownReason: 'struct-tree-unavailable' }
      if (typeof page.getStructTree === 'function') {
        try {
          const tree = await page.getStructTree()
          structure = tree !== null && tree !== undefined
            ? { status: 'tagged', signals: [], taggedTree: clonePlain(tree) }
            : { status: 'unknown', signals: [], unknownReason: 'no-struct-tree' }
        } catch {
          structure = { status: 'unknown', signals: [], unknownReason: 'struct-tree-failed' }
        }
      }

      pages.push({
        pageNumber: p,
        view: numberArrayOrNull(page.view, 4),
        rotation: finiteOrNull(page.rotate),
        ...(viewport ? { viewport } : {}),
        textRange: null,
        items: evItems,
        markedContent,
        otherNonTextItemIndices: otherNonText,
        structure,
      })
      // Release page resources promptly.
      if (typeof page.cleanup === 'function') page.cleanup()
    }
  } catch {
    // A failure mid-extraction after the document opened: if we already have
    // some referenced page text, do not fabricate; treat partial/garbled
    // extraction as an honest parse error rather than confident contract text.
    try { if (typeof doc.destroy === 'function') await doc.destroy() } catch { /* ignore */ }
    return { ok: false, errorCode: 'PDF_PARSE_ERROR', message: 'No se pudo extraer el texto del PDF de forma fiable.' }
  }
  try { if (typeof doc.destroy === 'function') await doc.destroy() } catch { /* ignore */ }

  const text = normalize(combined)
  if (!text) {
    // No referenced page text: image-only/scanned, or an empty/incomplete page
    // tree. We do NOT OCR and do NOT return stray non-page stream content.
    return { ok: false, errorCode: 'PDF_NO_TEXT', message: 'No se encontró texto seleccionable en el PDF. Si es un PDF escaneado (imágenes), copia y pega el texto o usa un .txt.' }
  }

  // S6c: additive evidence. The canonical text above is unchanged; if the
  // provenance replay cannot reproduce it exactly, the evidence is omitted
  // rather than guessed.
  let extraction: PdfExtractionEvidence | undefined
  try {
    const inserted = mapProvenance(segs, flat, pages, text)
    if (inserted) {
      extraction = {
        schema: 'ht.pdf-extraction/1',
        extractor: { name: 'pdfjs-dist', version: typeof pdfjs?.version === 'string' ? pdfjs.version : 'unknown' },
        sourceBytesSha256,
        units: 'pdf-user-space',
        textLengthUtf16: text.length,
        pages,
        insertedText: inserted,
        limitations: [
          'Raw PDF.js evidence only; reading order, columns, tables and note association are not interpreted.',
          'Structure is "tagged" only when PDF.js returned an actual structure tree; otherwise unknown.',
          'Offsets are UTF-16 code units; geometry is PDF user space, not CSS pixel boxes.',
          'fontName values are document-local to this parse and may differ across parses.',
          'No OCR: selectable text layer only.',
        ],
      }
    }
  } catch {
    extraction = undefined
  }
  return extraction ? { ok: true, text, extraction } : { ok: true, text }
}
