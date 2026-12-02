export const VISUAL_BOUND_POLICY: 'ht-visual-bound/3';

export interface ContextProfileInput {
  contextTokens: number;
  maxOutputTokens: number;
  provenance?: string;
}
export interface ContextProfile extends ContextProfileInput {
  provenance: string;
  source: 'builtin' | 'injected';
}

export const MODEL_CONTEXT_PROFILES: Readonly<{ [model: string]: Readonly<{ contextTokens: number; maxOutputTokens: number; provenance: string }> }>;

export function resolveContextProfile(model: string, injected?: ContextProfileInput): ContextProfile | null;

/** Joint maximum cost: (inputTokensMax - maxTokens) * inputRate + maxTokens * max(inputRate, outputRate), rounded up to a nanodollar. */
export function jointReserveUsd(args: { inputTokensMax: number; maxTokens: number; inputRate: number; outputRate: number }): number;

export interface VisualBoundBasis {
  policy: 'ht-visual-bound/3';
  kind: 'context-window-joint-max';
  contextTokens: number;
  maxOutputTokens: number;
  source: 'builtin' | 'injected';
  provenance: string;
}

export function visualInputBound(args: {
  model: string;
  maxTokens: number;
  textTokensUpper: number;
  wrapperAllowanceTokens: number;
  profile?: ContextProfileInput;
  inputRate?: number;
  outputRate?: number;
  purpose?: 'visual' | 'opaque-continuation';
}):
  | {
      ok: true;
      /** True input maximum: max(context window, serialized bytes) + wrapper allowance. NOT context minus max_tokens. */
      inputTokensUpper: number;
      /** The request's max_tokens (billed output is also limited by the window: output <= context - input). */
      outputTokensUpper: number;
      /** INFORMATIONAL only: context window minus the serialized-bytes figure. Not a bound on media tokens; never used for cost. */
      contextMinusTextTokens: number;
      contextTokens: number;
      /** Present only when inputRate and outputRate were supplied. */
      reserveUsd?: number;
      basis: VisualBoundBasis;
    }
  | { ok: false; code: 'visual-bound-unavailable' | 'continuation-bound-unavailable'; message: string };
