import type { JsonObject } from './source-dossier.mjs';

export const MEDIA_SCHEMA: 'ht.source-media/1';
export const MEDIA_IDENTITY_TAG: 'ht-source-media/1';
export const MEDIA_KIND_PDF: 'pdf-original';
export const MEDIA_ROUTE_NATIVE_PDF: 'native-pdf';
export const MEDIA_TEXT_RELATION: 'text-extracted-from-these-original-bytes';

export const MEDIA_LIMITS: Readonly<{
  maxPdfBytes: number;
  maxTotalBytes: number;
  maxPagesPerDocument: number;
  maxTotalPages: number;
  maxMediaDocuments: number;
  bytesPerPageFloor: number;
  boundPolicy: 'ht-visual-bound/3';
  wireEscapeFactor: number;
  wireSlackBytes: number;
  defaultMaxWireBytes: number;
}>;

export class MediaError extends TypeError {
  readonly name: 'MediaError';
  /** e.g. invalid-bytes, bytes-hash-mismatch, text-binding-mismatch, too-large, too-many-pages, text-edited. */
  readonly code: string;
  readonly at?: string;
  constructor(code: string, message: string, at?: string);
}

export interface MediaPage {
  readonly pageNumber: number;
  /** PDF user-space page box [x0, y0, x1, y1], when the extractor reported it. */
  readonly view: readonly number[] | null;
  readonly rotation: number | null;
  /** Viewport size at scale 1, when known. */
  readonly width: number | null;
  readonly height: number | null;
}

/** Client form (and stored form): server-computed fields are optional on input and verified when present. */
export interface SourceMediaInput {
  schema: 'ht.source-media/1';
  kind: 'pdf-original';
  mediaType: 'application/pdf';
  dataBase64: string;
  bytesSha256: string;
  byteLength: number;
  pageCount: number;
  pages: readonly { pageNumber: number; view?: readonly number[] | null; rotation?: number | null; width?: number | null; height?: number | null }[];
  textBinding: { documentHash: string; extractor?: { name: string; version: string } | null; relation?: string };
  route?: 'native-pdf';
  scan?: { pageObjects: number };
  coverage?: { pagesSupplied: number; pagesTotal: number; complete: boolean };
  identity?: string;
}

export interface SourceMedia {
  readonly schema: 'ht.source-media/1';
  readonly kind: 'pdf-original';
  readonly mediaType: 'application/pdf';
  /** Canonical base64 of the original bytes (server-held; never part of public envelopes). */
  readonly dataBase64: string;
  /** SHA-256 hex of the decoded original bytes, recomputed by the server. */
  readonly bytesSha256: string;
  readonly byteLength: number;
  readonly route: 'native-pdf';
  readonly pageCount: number;
  readonly pages: readonly MediaPage[];
  /** Page objects found in the raw bytes: a lower bound, never the page count. */
  readonly scan: { readonly pageObjects: number };
  readonly coverage: { readonly pagesSupplied: number; readonly pagesTotal: number; readonly complete: boolean };
  readonly textBinding: {
    readonly documentHash: string;
    readonly extractor: { readonly name: string; readonly version: string } | null;
    readonly relation: 'text-extracted-from-these-original-bytes';
  };
  /** Binds kind, route, original byte SHA-256, byte length, page count and the page list. */
  readonly identity: string;
}

export type PublicSourceMedia = Omit<SourceMedia, 'dataBase64'> & { readonly retention: { readonly dataIncluded: false } };

export function mediaIdentityOf(m: {
  kind: string;
  route: string;
  bytesSha256: string;
  byteLength: number;
  pageCount: number;
  pages: readonly unknown[];
}): string;
/** Throws MediaError. `ctx.documentHash` is required; `ctx.provenance` is cross-checked when given. */
export function normalizeMedia(raw: unknown, ctx?: { documentHash?: string; provenance?: unknown }): SourceMedia;
export function publicMedia(m: SourceMedia): PublicSourceMedia & JsonObject;
export function mediaTokensUpperBound(m: Pick<SourceMedia, 'pageCount' | 'byteLength'> & { scan?: { pageObjects: number } }): {
  pagesBound: number;
};
export function assertMediaTotals(documents: readonly { media?: SourceMedia }[]): void;
export function estimateMediaWireBytes(documents: readonly { text: string; provenance?: unknown; media?: SourceMedia }[]): number;
