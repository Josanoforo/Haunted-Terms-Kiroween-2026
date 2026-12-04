import type { ProviderRequest, ProviderToolCall } from './review-stage.mjs';

export const ANTHROPIC_MESSAGES_URL: string;
export const DEFAULT_MAX_INPUT_BYTES: number;
export const CACHE_TTL: '5m';
export const INPUT_WRAPPER_ALLOWANCE_TOKENS: number;

export interface SemanticPrices {
  version?: string;
  /** USD per token. */
  input: number;
  output: number;
  /** 5-minute cache write. */
  cacheWrite: number;
  cacheRead: number;
  /** Optional 1-hour cache write; defaults to 2 x input. */
  cacheWrite1h?: number;
  /** Optional source note for the price figures (reported in response `pricing`). */
  provenance?: string;
}
export const SEMANTIC_PRICE_TABLE: Readonly<{ [model: string]: Readonly<SemanticPrices & { version: string }> }>;

/** Number of live server-private continuation entries (opaque provider state); diagnostic only, never content. */
export function pendingContinuationCount(): number;

export interface SemanticProviderConfig {
  model: string;
  spendAuthorized: boolean;
  spendCeilingUsd: number | string | null;
  hasAnthropicKey: boolean;
  getAnthropicKey: () => string;
  maxOutputTokens: number;
  streamAbsoluteMaxMs?: number;
  maxInputBytes?: number;
  [key: string]: unknown;
}

export interface SemanticProviderDeps {
  ledgerPath?: string;
  rawDir?: string;
  fetch?: (url: string, init: { method: string; headers: { [k: string]: string }; body: string; signal: AbortSignal }) => Promise<any>;
  prices?: SemanticPrices;
  /** Explicit context profile for the configured model when it is not in the built-in table (visual input only). */
  contextProfile?: { contextTokens: number; maxOutputTokens: number; provenance?: string };
  maxInputBytes?: number;
  timeoutMs?: number;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
  writeLedger?: (ledger: object, path: string) => boolean;
  writeBooking?: (ledger: object, path: string) => boolean;
  writeRawResult?: (requestId: string, record: object, rawDir?: string) => string | null;
  writeFailureRaw?: (requestId: string, record: object, rawDir?: string) => boolean;
  statLedger?: (path: string) => unknown;
  readLedgerFile?: (path: string) => string;
  renameLedger?: (from: string, to: string) => void;
}

/** Four disjoint billed counters as reported by the provider, or an explicit unknown. */
export type SemanticUsage =
  | {
      input_tokens: number;
      output_tokens: number;
      cache_creation_input_tokens: number;
      cache_read_input_tokens: number;
      /** Optional. Only the cache_creation TTL fields the provider actually reported (absent for legacy/aggregate-only usage). */
      cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
      /**
       * Optional. Present only when cache_creation reported at least one TTL field. The amounts the cost used:
       * cost = ephemeral_5m x cacheWrite + ephemeral_1h x cacheWrite1h (+ input, output, read). 5m is the reported
       * value, or the derived remainder (aggregate minus 1h) when not reported. A split that does not fix the
       * 1h amount (malformed field, both fields not summing to the aggregate, 5m-only below the aggregate) is
       * never priced: usage is unknown, booked at the reservation, and the response is code 'usage-ambiguous'.
       */
      cache_creation_priced?: {
        ephemeral_5m_input_tokens: number;
        ephemeral_1h_input_tokens: number;
        fiveMinuteSource: 'reported' | 'derived-remainder';
        /** 'derived-remainder' = fixed by the aggregate (e.g. 5m-only equal to the aggregate gives 0). */
        oneHourSource: 'reported' | 'derived-remainder';
      };
    }
  | { unknown: true; reason: string };

export interface SemanticRetention {
  bookingSaved: boolean;
  rawSaved: boolean;
  ledgerLineId: number | null;
}

export interface SemanticMeta {
  requestId: string;
  providerRequestId: string | null;
  providerMessageId?: string | null;
  model: string;
  servingModel?: string | null;
  servingModelMatchesRequested?: boolean;
  /** true only when the provider supplied a serving model equal to the requested model or its dated snapshot. */
  servingModelConfirmed?: boolean;
  stage: string;
  stopReason?: string | null;
  usage: SemanticUsage;
  costUsd?: number;
  bookedConservatively?: boolean;
  dispatched: true;
  /** The max_tokens this attempt was sent with (the configured cap) and reserved against. */
  outputCapTokens?: number;
  taskKey?: string;
  attemptId?: string;
  pricing: { model: string; version: string; source: 'builtin' | 'injected'; ttl: '5m'; provenance?: string };
  cache: { breakpoint: 'after-sources'; ttl: '5m' };
  /**
   * Present only when opaque preserved-thinking state was replayed in this request. Its input exposure is
   * covered by the same joint context-window bound as visual input (profile required, else refused before
   * dispatch with code continuation-bound-unavailable).
   */
  continuationBound?: {
    opaqueReplayed: number;
    boundBasis: NonNullable<NonNullable<SemanticMeta['visual']>['boundBasis']> | null;
    reservedInputTokensUpper: number;
    reservedOutputTokensUpper: number;
  };
  /**
   * SM5a: present only when original visual bytes were supplied as native PDF document blocks in this
   * request. The reservation is the joint maximum cost under the verified context window (boundBasis), not
   * a per-page estimate; a model without a verified profile is refused before dispatch (visual-bound-unavailable).
   */
  visual?: {
    status: 'supplied';
    route: 'native-pdf';
    boundPolicy: string;
    boundBasis: {
      policy: string;
      kind: 'context-window-joint-max';
      contextTokens: number;
      maxOutputTokens: number;
      source: 'builtin' | 'injected';
      provenance: string;
    } | null;
    /** Input maximum used for the reservation: max(context window, serialized bytes) + wrapper allowance (not context minus max_tokens). */
    reservedInputTokensUpper: number;
    /** The request's max_tokens (billed output is also limited by the window). */
    reservedOutputTokensUpper: number;
    /** INFORMATIONAL only: window minus the serialized-bytes figure. Not a bound on media tokens; never used for cost. */
    informationalContextMinusTextTokens: number;
    documents: {
      documentId: string;
      mediaIdentity: string;
      bytesSha256: string;
      byteLength: number;
      pageCount: number;
      pagesBound: number;
    }[];
  };
  retention: SemanticRetention;
  outcome: 'known' | 'known-failure' | 'unknown';
  outcomeKnown: boolean;
}

export type SemanticResponse =
  | ({ kind: 'final'; output: { [key: string]: unknown }; truncated: boolean } & SemanticMeta)
  | ({ kind: 'tool_calls'; calls: ProviderToolCall[] } & SemanticMeta)
  | ({
      kind: 'error';
      code: string;
      message: string;
      partialText?: string;
      partialOutput?: unknown;
      status?: number | null;
      errorType?: string | null;
    } & Partial<SemanticMeta>)
  | {
      kind: 'error';
      code: string;
      message: string;
      dispatched: false;
      outcome: 'not-dispatched';
      outcomeKnown: true;
      [key: string]: unknown;
    };

export type SemanticProvider = (
  request: ProviderRequest & { taskKey?: string; attemptId?: string },
) => Promise<SemanticResponse>;

export function createSemanticProvider(cfg: SemanticProviderConfig, deps?: SemanticProviderDeps): Promise<SemanticProvider>;
