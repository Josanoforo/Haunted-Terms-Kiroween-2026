// Pre-dispatch exposure bound for requests whose input size cannot be bounded from the serialized bytes
// (original visual bytes, or replay of opaque preserved-thinking state). K15 SM5a, policy
// 'ht-visual-bound/3'. Pure, synchronous, no I/O, no environment, no network.
//
// Why this exists. A native PDF block is billed as rendered page images PLUS the text the provider extracts
// from the PDF. Neither compressed bytes, the stated page count nor a raw page-object scan bounds that text.
// Likewise preserved thinking / redacted thinking replayed in a tool continuation is billed as input, and the
// byte length of its opaque serialized form is not a published token bound. A per-page or per-byte estimate
// is therefore not a bound and cannot protect a hard spend ceiling.
//
// Premises used (official context-window behavior, read 2026-11-14):
//   P1  The model's context window C bounds INPUT: a request whose input alone exceeds C is rejected, so
//       billed input tokens I <= C whatever the PDF or the continuation contains (extracted text, page images,
//       tools, canonical text and preserved thinking all count toward the same window).
//   P2  On the supported models the API does NOT reject input + max_tokens > C. Generation simply stops at the
//       window (stop_reason 'model_context_window_exceeded'). So the billed output O <= min(M, C - I), where M
//       is the request's max_tokens. C - M is therefore NOT an input upper bound.
//   The feasible billed region is { 0 <= I <= C, 0 <= O <= M, I + O <= C }. Cost is linear
//   (I * rateIn + O * rateOut), so its maximum is at a vertex of that region:
//       (I = C, O = 0)            -> C * rateIn
//       (I = C - M, O = M)        -> (C - M) * rateIn + M * rateOut
//   The maximum of the two is (C - M) * rateIn + M * max(rateIn, rateOut). This holds for BOTH price orderings
//   (output dearer than input, as in the built-in tables, and injected prices where output is cheaper),
//   because the larger of the two vertex values is always taken. `jointReserveUsd` computes it with a small
//   wrapper allowance A added to the input side of both vertices (framing the provider bills that is not in the
//   body), and with I_max = max(C, serializedUtf8Bytes) so a request longer than the window in bytes can never
//   be under-reserved even though the provider would reject it.
//
// This relies on the provider enforcing its published context window and stop behavior. If the profile of the
// configured model is not known here (and none is injected explicitly), or max_tokens exceeds the profile's
// verified maximum output, there is NO bound and the request is refused before dispatch; no density is guessed
// and no other model is substituted.
//
// Profiles: official model overviews read 2026-11-14 (both publish a 1M-token context window and a
// 128K-token maximum output).

export const VISUAL_BOUND_POLICY = 'ht-visual-bound/3';

export const MODEL_CONTEXT_PROFILES = Object.freeze({
  'claude-opus-5-5': Object.freeze({
    contextTokens: 1_000_000,
    maxOutputTokens: 128_000,
    provenance: 'platform.claude.com/docs/en/models/opus-5-5/overview, 1M context / 128K max output, read 2026-11-14',
  }),
  'claude-sonnet-5-5': Object.freeze({
    contextTokens: 1_000_000,
    maxOutputTokens: 128_000,
    provenance: 'platform.claude.com/docs/en/models/sonnet-5-5/overview, 1M context / 128K max output, read 2026-11-14',
  }),
  'claude-haiku-5-5': Object.freeze({
    contextTokens: 1_000_000,
    maxOutputTokens: 128_000,
    provenance: 'platform.claude.com/docs/en/models/haiku-5-5/overview, 1M context / 128K max output',
  }),
});

const isPosInt = (v) => Number.isInteger(v) && v > 0;
const isPosNum = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * Profile for a model: an explicitly injected one ({contextTokens, maxOutputTokens, provenance?}), else the
 * built-in table, else null (unknown: no bound exists).
 */
export function resolveContextProfile(model, injected) {
  if (injected !== undefined) {
    if (injected === null || typeof injected !== 'object' || !isPosInt(injected.contextTokens) || !isPosInt(injected.maxOutputTokens)) return null;
    return {
      contextTokens: injected.contextTokens,
      maxOutputTokens: injected.maxOutputTokens,
      provenance: typeof injected.provenance === 'string' ? injected.provenance : 'injected',
      source: 'injected',
    };
  }
  if (typeof model !== 'string' || !Object.hasOwn(MODEL_CONTEXT_PROFILES, model)) return null;
  return { ...MODEL_CONTEXT_PROFILES[model], source: 'builtin' };
}

/**
 * Joint maximum cost (USD, rounded up to a nanodollar) over the feasible billed region described above.
 *   inputTokensMax   I_max, the largest billed input (>= maxTokens)
 *   maxTokens        M, the request's max_tokens
 *   inputRate        dearest input-side USD/token (uncached, cache writes, cache read: the largest)
 *   outputRate       USD/token for output
 * = (I_max - M) * inputRate + M * max(inputRate, outputRate).
 */
export function jointReserveUsd({ inputTokensMax, maxTokens, inputRate, outputRate }) {
  const room = Math.max(0, inputTokensMax - maxTokens);
  return Math.ceil((room * inputRate + maxTokens * Math.max(inputRate, outputRate)) * 1e9) / 1e9;
}

/**
 * Exposure for a request that needs the context-window bound.
 *   model, maxTokens        the configured model and the request's max_tokens
 *   textTokensUpper         upper bound of the non-visual part (serialized bytes; informational split + I_max floor)
 *   wrapperAllowanceTokens  provider-side framing allowance added to the input side
 *   profile                 optional explicit profile (otherwise the built-in table)
 *   inputRate, outputRate   optional prices (USD/token); when both are given the joint reserve is returned
 *   purpose                 'visual' (default) or 'opaque-continuation' (selects the refusal code only)
 * Returns { ok:true, inputTokensUpper, outputTokensUpper, contextMinusTextTokens (informational), contextTokens, reserveUsd?, basis } or
 * { ok:false, code, message } (a known refusal BEFORE dispatch).
 * inputTokensUpper is the true input maximum (context window + allowance), NOT context minus max_tokens.
 */
export function visualInputBound({ model, maxTokens, textTokensUpper, wrapperAllowanceTokens, profile, inputRate, outputRate, purpose }) {
  const code = purpose === 'opaque-continuation' ? 'continuation-bound-unavailable' : 'visual-bound-unavailable';
  const what = purpose === 'opaque-continuation' ? 'replaying preserved thinking' : 'original visual input';
  const p = resolveContextProfile(model, profile);
  if (!p) {
    return { ok: false, code, message: `no verified context profile exists for the configured model, so ${what} cannot be reserved safely; nothing was sent` };
  }
  if (!isPosInt(maxTokens) || maxTokens > p.maxOutputTokens) {
    return { ok: false, code, message: `the configured output cap exceeds the verified maximum output of the model, so ${what} cannot be reserved safely; nothing was sent` };
  }
  if (p.contextTokens <= maxTokens) {
    return { ok: false, code, message: 'the configured output cap is not below the verified context window; nothing was sent' };
  }
  const allowance = Number.isInteger(wrapperAllowanceTokens) && wrapperAllowanceTokens > 0 ? wrapperAllowanceTokens : 0;
  const text = Number.isFinite(textTokensUpper) && textTokensUpper > 0 ? Math.ceil(textTokensUpper) : 0;
  const inputMax = Math.max(p.contextTokens, text) + allowance;
  const out = {
    ok: true,
    inputTokensUpper: inputMax,
    outputTokensUpper: maxTokens,
    // INFORMATIONAL split only. It is the window minus the serialized-bytes figure and is NOT a bound on media
    // tokens (the provider's extracted PDF text is not part of the serialized bytes). It is never used for cost.
    contextMinusTextTokens: Math.max(0, p.contextTokens - text),
    contextTokens: p.contextTokens,
    basis: {
      policy: VISUAL_BOUND_POLICY,
      kind: 'context-window-joint-max',
      contextTokens: p.contextTokens,
      maxOutputTokens: p.maxOutputTokens,
      source: p.source,
      provenance: p.provenance,
    },
  };
  if (isPosNum(inputRate) && isPosNum(outputRate)) {
    out.reserveUsd = jointReserveUsd({ inputTokensMax: inputMax, maxTokens, inputRate, outputRate });
  }
  return out;
}
