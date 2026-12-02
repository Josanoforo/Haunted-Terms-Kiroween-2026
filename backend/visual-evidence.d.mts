import type { Dossier, SourceSpan } from './source-dossier.mjs';
import type { StageIssue } from './review-stage.mjs';

export const PAGE_EVIDENCE_KIND: 'page-evidence';
export const PAGE_EVIDENCE_SCHEMA: 'ht-page-evidence/1';
export const VISUAL_EVIDENCE_POLICY: 'ht-visual-evidence/1';
export const VISUAL_EVIDENCE_RECORD_SCHEMA: 'ht-visual-evidence-record/1';
export const EVIDENCE_SLOT_KEYS: readonly ['supportingEvidence', 'counterEvidence', 'evidence'];

/** Coordinates as the MODEL stated them. Always approximate; never converted or checked against pixels. */
export interface PageRegion {
  /** Coordinate space label, e.g. 'page-fraction' (0..1 from the top-left of the rendered page) or 'pdf-user-space'. */
  space: string;
  box: [number, number, number, number];
  approximate: true;
  note?: string;
}

/** Model-authored page evidence. Unknown fields are kept verbatim. Never carries start/end/literal. */
export interface PageEvidenceInput {
  kind: 'page-evidence';
  documentId: string;
  version: string;
  /** SHA-256 of the canonical text of the document. */
  hash: string;
  mediaIdentity: string;
  bytesSha256: string;
  /** 1-based page in the PDF page order. */
  page: number;
  /** What the model sees on that page (model-attributed; never host-verified). */
  observation: string;
  relationToText?: string;
  region?: PageRegion;
  [key: string]: unknown;
}

export interface PageEvidenceVerification {
  readonly level: 'identity-and-page-range';
  readonly hostChecked: readonly string[];
  readonly notChecked: readonly string[];
  readonly pageMetadata: string;
  readonly observation: 'model-attributed';
  readonly region: string;
  readonly literalText: false;
}

export interface ResolvedPageEvidence {
  readonly schema: 'ht-page-evidence/1';
  readonly kind: 'page-evidence';
  readonly documentId: string;
  readonly version: string;
  readonly hash: string;
  readonly mediaIdentity: string;
  readonly bytesSha256: string;
  readonly pageNumber: number;
  readonly pageCount: number;
  readonly pageMetadata: {
    readonly attribution: 'client-extracted';
    readonly view: readonly number[] | null;
    readonly rotation: number | null;
    readonly width: number | null;
    readonly height: number | null;
    readonly scanPageObjectsLowerBound: number | null;
  };
  readonly observation: string;
  readonly relationToText?: string;
  readonly region?: PageRegion;
  readonly verification: PageEvidenceVerification;
}

export type ResolvePageEvidenceResult =
  | { readonly status: 'resolved'; readonly page: ResolvedPageEvidence }
  | { readonly status: 'unavailable'; readonly reason: string };

export type ResolveEvidenceResult =
  | { readonly status: 'resolved'; readonly kind: 'span'; readonly documentId: string; readonly span: Readonly<SourceSpan> }
  | { readonly status: 'resolved'; readonly kind: 'page'; readonly documentId: string; readonly page: ResolvedPageEvidence }
  | { readonly status: 'unavailable'; readonly reason: string };

export function isPageEvidence(value: unknown): boolean;
/** Throws only when the dossier is not a createDossier product. */
export function resolvePageEvidence(dossier: Dossier, ref: unknown): ResolvePageEvidenceResult;
/** A text span (exactly as resolveSpan) or a page evidence reference. */
export function resolveEvidence(dossier: Dossier, entry: unknown): ResolveEvidenceResult;
export function evidenceKey(entry: unknown): string;

export interface VisualEvidenceRecord {
  schema: 'ht-visual-evidence-record/1';
  policy: 'ht-visual-evidence/1';
  semantic: string;
  verification: { [key: string]: unknown };
  /** Original byte identities supplied with the dossier (identities only, never bytes). */
  originals: { documentId: string; mediaIdentity: string; bytesSha256: string; pageCount: number }[];
  counts: { references: number; resolved: number; unresolved: number; distinctPages: number };
  references: {
    path: string;
    status: 'resolved' | 'unavailable';
    documentId?: string | null;
    page?: number | null;
    mediaIdentity?: string;
    hasRegion?: boolean;
    reason?: string;
    inValidatedSlot: boolean;
  }[];
  referencesTruncated: boolean;
}

/** null when the dossier has no original bytes and the output cites no page. */
export function summarizeVisualEvidence(
  dossier: Dossier,
  output: unknown,
): { summary: VisualEvidenceRecord; unresolvedOutsideSlots: { path: string; reason: string }[] } | null;

export function attachVisualEvidence(
  dossier: Dossier,
  result: { visualEvidence?: VisualEvidenceRecord },
  output: unknown,
  issues: StageIssue[],
): void;
