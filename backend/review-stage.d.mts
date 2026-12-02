import type { Dossier } from './source-dossier.mjs';
import type { SourceMedia } from './source-media.mjs';

export const DEFAULT_MAX_TOOL_ROUNDS: number;

/**
 * Private, non-enumerable per-stage lifecycle channel attached to every provider request by
 * runReviewStage. A provider holding transient per-stage state registers a release callback; the
 * stage runs it exactly once when the stage actually ends. Never part of messages, transcript or output.
 */
export const STAGE_SESSION: unique symbol;
export interface StageSession {
  readonly ended: boolean;
  /** Register a release callback; runs at once (returns false) when the stage already ended. */
  onEnd(fn: () => void): boolean;
  off(fn: () => void): void;
}
/** Copy the private stage session (if any) from one request object to another; returns `to`. */
export function carryStageSession<T extends object>(from: object, to: T): T;

export interface ToolDefinition {
  readonly name: 'search' | 'resolveSpan' | 'followReference' | 'evaluateQuantity' | 'evaluateDeadline';
  readonly description: string;
  readonly inputSchema: { readonly [key: string]: unknown };
}
export const TOOL_DEFINITIONS: readonly ToolDefinition[];

export interface StageProcedure {
  id: string;
  version: string;
  instructions: string;
}

export interface ProviderToolCall {
  id: string;
  name: string;
  input?: unknown;
}

export type ProviderMessage =
  | { kind: 'procedure'; id: string; version: string; instructions: string }
  | {
      kind: 'source';
      documentId: string;
      title: string;
      version: string;
      hash: string;
      text: string;
      provenance?: unknown;
      /** SM5a: verified original visual bytes of this source (server-held; sent as a native document block). */
      media?: SourceMedia;
    }
  | { kind: 'context'; value: unknown }
  | { kind: 'stage_input'; name: string; value: unknown }
  | { kind: 'assistant_tool_calls'; calls: ProviderToolCall[] }
  | { kind: 'tool_result'; callId: string; result: unknown };

export interface ProviderRequest {
  stage: string;
  messages: ProviderMessage[];
  tools: readonly ToolDefinition[];
  signal?: AbortSignal;
}

export type ProviderResponse =
  | { kind: 'tool_calls'; calls: ProviderToolCall[] }
  | { kind: 'final'; output: { [key: string]: unknown }; truncated?: boolean; stopReason?: string }
  | { kind: 'error'; [key: string]: unknown };

export type StageProvider = (request: ProviderRequest) => Promise<ProviderResponse>;

export interface StageIssue {
  code: string;
  message: string;
}

export interface StageInput {
  name: string;
  value?: unknown;
}

export interface ProviderAttempt {
  /** 1-based provider call number within the stage. */
  attempt: number;
  outcome: string;
  /** Provider-reported fields (usage, request ids, retention, ...), verbatim. */
  metadata: { [key: string]: unknown };
}

export interface StageResult {
  status: 'final' | 'incomplete' | 'failed';
  stage: string;
  final?: { [key: string]: unknown };
  truncated: boolean;
  toolRounds: number;
  providerCalls: number;
  transcript: ProviderMessage[];
  issues: StageIssue[];
  error?: { [key: string]: unknown };
  /** Present only when the provider reported accounting/metadata fields. */
  providerAttempts?: ProviderAttempt[];
}

export function verifyDossierSources(dossier: Dossier): { ok: boolean; message?: string };

export function runReviewStage(args: {
  stage: string;
  procedure: StageProcedure;
  dossier: Dossier;
  context?: unknown;
  provider: StageProvider;
  maxToolRounds?: number;
  signal?: AbortSignal;
  stageInputs?: StageInput[];
}): Promise<StageResult>;
