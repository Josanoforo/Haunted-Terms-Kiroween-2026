import type { Dossier, JsonValue } from './source-dossier.mjs';

export interface TaskKeyInput {
  dossier: Dossier;
  /** Absent, null and {} are three distinct identities. */
  context?: JsonValue;
  strategy: JsonValue;
  model: JsonValue;
  procedure: { id: string; version: string; hash: string; [key: string]: JsonValue };
  stage: string;
  task: JsonValue;
  /** Absent and [] are distinct. Array order is significant. */
  priorResults?: ReadonlyArray<{ status: string; hash: string; [key: string]: JsonValue }>;
  [extra: string]: unknown;
}

/** 64 lowercase hex characters. Throws TypeError on unsupported, forged or incomplete input. */
export function buildTaskKey(input: TaskKeyInput): string;

export interface TaskCacheResult {
  schema: 'ht.task-cache-result/1';
  taskKey: string;
  status: 'complete';
  validated: true;
  identity: { verified: true; taskKey: string };
  truncated: false;
  rawSaved: true;
  value: JsonValue;
}

export type TaskCacheGetOutcome =
  | { status: 'hit'; result: TaskCacheResult }
  | { status: 'miss' }
  | { status: 'stale'; reason: string }
  | { status: 'corrupt'; reason: string }
  | { status: 'unavailable'; reason: string };

export type TaskCachePutOutcome =
  | { status: 'stored' }
  | { status: 'unchanged' }
  | { status: 'not-reusable'; reason: string }
  | { status: 'conflict'; reason: string }
  | { status: 'unavailable'; reason: string };

export interface TaskCache {
  /** Rejects with TypeError for a key that is not 64 lowercase hex characters. */
  get(key: string): Promise<TaskCacheGetOutcome>;
  /** Accepts unknown input and validates it. Rejects with TypeError for an invalid key. */
  put(key: string, result: unknown): Promise<TaskCachePutOutcome>;
}

/** Synchronous; performs no I/O. `directory` must be explicit and trusted. */
export function createTaskCache(options: { directory: string }): TaskCache;
