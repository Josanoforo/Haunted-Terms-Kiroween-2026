import type { SourceMedia, SourceMediaInput } from './source-media.mjs';

export interface JsonObject {
  readonly [key: string]: JsonValue;
}
export type JsonValue = string | number | boolean | null | readonly JsonValue[] | JsonObject;

export interface DossierDocumentInput {
  id: string;
  title: string;
  text: string;
  version?: string;
  provenance?: { [key: string]: unknown };
  /** Original visual bytes (client or stored form); re-verified against this document's text hash. Throws MediaError. */
  media?: SourceMediaInput;
}

export interface DossierDocument {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  /** UTF-16 length of text. */
  readonly length: number;
  /** SHA-256 hex of the UTF-8 bytes of text. */
  readonly hash: string;
  /** Explicit version, or the hash when none was given. */
  readonly version: string;
  readonly provenance?: JsonObject;
  /** Verified original visual bytes. Absent for text-only documents (their identity is unchanged). */
  readonly media?: SourceMedia;
}

export interface Dossier {
  /** Deterministic, content/version/order-bound identity (SHA-256 hex). */
  readonly identity: string;
  readonly documents: readonly DossierDocument[];
}

export interface SourceSpan {
  documentId: string;
  version: string;
  hash: string;
  /** UTF-16 offset, inclusive. */
  start: number;
  /** UTF-16 offset, exclusive. */
  end: number;
  literal: string;
}

export type ResolveSpanResult =
  | { readonly status: 'resolved'; readonly span: Readonly<SourceSpan> }
  | { readonly status: 'unavailable'; readonly reason: string };

export interface TargetRef {
  readonly documentId: string;
  readonly title: string;
  readonly version: string;
  readonly hash: string;
}

export type FollowReferenceResult =
  | { readonly status: 'resolved'; readonly origin: Readonly<SourceSpan>; readonly target: TargetRef }
  | { readonly status: 'missing'; readonly origin: Readonly<SourceSpan>; readonly reason: string }
  | {
      readonly status: 'ambiguous';
      readonly origin: Readonly<SourceSpan>;
      readonly reason: string;
      readonly candidates: readonly TargetRef[];
    }
  | { readonly status: 'unavailable'; readonly reason: string };

export function createDossier(input: { documents: readonly DossierDocumentInput[] }): Dossier;
export function resolveSpan(dossier: Dossier, span: SourceSpan): ResolveSpanResult;
/**
 * Literal search. Returns [] only when the searched document(s) were inspected
 * and contain no match. Throws TypeError if `documentId` is given but is not in
 * the dossier (unavailable scope is not zero matches).
 */
export function search(
  dossier: Dossier,
  options: { query: string; documentId?: string },
): readonly Readonly<SourceSpan>[];
export function followReference(
  dossier: Dossier,
  request: {
    sourceSpan: SourceSpan;
    targetDocumentId?: string;
    targetTitle?: string;
  },
): FollowReferenceResult;
