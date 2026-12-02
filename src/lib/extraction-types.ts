/**
 * extraction-types.ts — S6c: additive PDF extraction evidence (schema ht.pdf-extraction/1).
 *
 * Evidence about HOW the canonical text was obtained from a PDF. It never
 * changes the canonical text or its hash (the text hash stays text-only; the
 * extraction fingerprint is separate). All offsets are UTF-16 code-unit indices
 * into the FINAL canonical text returned with this evidence (or, for
 * rawStart/rawEnd, into the item's own rawStr). Geometry is raw PDF user space
 * (page.view + item.transform), not CSS pixel boxes. Missing/invalid source
 * values are null, never guessed. This is DATA only.
 */

export interface PdfTextRange {
  readonly startUtf16: number
  readonly endUtf16: number
}

/** rawStr.slice(rawStartUtf16, rawEndUtf16) === finalText.slice(startUtf16, endUtf16) */
export interface PdfItemFragment {
  readonly rawStartUtf16: number
  readonly rawEndUtf16: number
  readonly startUtf16: number
  readonly endUtf16: number
}

export interface PdfTextItemEvidence {
  /** Index in the ORIGINAL getTextContent().items array (gaps = non-text markers). */
  readonly itemIndex: number
  readonly rawStr: string
  readonly transform: number[] | null
  readonly width: number | null
  readonly height: number | null
  readonly dir: string | null
  /** Exact PDF.js fontName for this parse (document-local; not normalized). */
  readonly fontName: string | null
  /** null when PDF.js did not provide a boolean (unknown, not asserted false). */
  readonly hasEOL: boolean | null
  /** Surviving pieces of rawStr in the final text; removed characters have none. */
  readonly fragments: PdfItemFragment[]
}

/** A non-text marked-content record; never emitted into the text. */
export interface PdfMarkedContentRecord {
  readonly itemIndex: number
  readonly type: string
  readonly id?: string
}

export interface PdfStructureSignal {
  readonly kind: 'possible-columns' | 'possible-table' | 'possible-footnote' | 'order-ambiguous'
  readonly itemIndices: number[]
  readonly basis: string
  readonly certainty: 'heuristic'
}

export interface PdfPageStructure {
  /** 'tagged' only when getStructTree returned an actual tree; otherwise 'unknown'. */
  readonly status: 'unknown' | 'tagged'
  /** Optional labelled geometry heuristics (currently never produced). */
  readonly signals: PdfStructureSignal[]
  /** The actual observed tree, unflattened. Present only when status is 'tagged'. */
  readonly taggedTree?: unknown
  /** Why status is unknown, when known. */
  readonly unknownReason?: 'no-struct-tree' | 'struct-tree-unavailable' | 'struct-tree-failed'
}

export interface PdfPageEvidence {
  /** 1-based, referenced page-tree order. */
  readonly pageNumber: number
  readonly view: number[] | null
  readonly rotation: number | null
  readonly viewport?: { readonly width: number; readonly height: number; readonly transform: number[] }
  /** Range of this page's surviving text (excludes cross-page separators); null if none. */
  readonly textRange: PdfTextRange | null
  readonly items: PdfTextItemEvidence[]
  /** Non-text marked-content records with their ORIGINAL item indices. */
  readonly markedContent: PdfMarkedContentRecord[]
  /** Original indices of non-text entries that carried no recognizable marker type. */
  readonly otherNonTextItemIndices: number[]
  readonly structure: PdfPageStructure
}

/** Characters in the final text that belong to no item fragment. */
export interface PdfInsertedText {
  readonly startUtf16: number
  readonly endUtf16: number
  readonly reason: 'item-eol' | 'page-separator' | 'normalized-newline'
  /**
   * item-eol / normalized-newline: the page owning the originating item.
   * page-separator: the page whose text it precedes.
   */
  readonly pageNumber: number | null
  /** Originating original item index (item-eol, normalized-newline); null for page-separator. */
  readonly itemIndex: number | null
}

export interface PdfExtractionEvidence {
  readonly schema: 'ht.pdf-extraction/1'
  readonly extractor: { readonly name: 'pdfjs-dist'; readonly version: string }
  /** SHA-256 hex of the ORIGINAL PDF bytes; null when Web Crypto is unavailable. */
  readonly sourceBytesSha256: string | null
  readonly units: 'pdf-user-space'
  /** Length of the final canonical text this evidence is bound to. */
  readonly textLengthUtf16: number
  readonly pages: PdfPageEvidence[]
  readonly insertedText: PdfInsertedText[]
  readonly limitations: string[]
}
