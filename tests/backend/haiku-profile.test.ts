/**
 * haiku-profile.test.ts — opt-in claude-haiku-5-5 profile (offline).
 * Tables, defaults, legacy-route booking and the fixed allow-list. Fake provider only:
 * no network, no key, temp ledger.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { writeFileSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeHandler } from '../../backend/server.mjs'
import { SEMANTIC_PRICE_TABLE } from '../../backend/semantic-provider.mjs'
import { MODEL_CONTEXT_PROFILES, resolveContextProfile } from '../../backend/visual-bound.mjs'
import { DEFAULT_ANALYSIS_MODEL } from '../../backend/config.mjs'

const HAIKU = 'claude-haiku-5-5'
afterEach(() => { delete process.env.HT_RAW_DIR })

function mockReqRes(body: string) {
  const listeners: Record<string, ((...a: unknown[]) => void)[]> = {}
  const req = { method: 'POST', url: '/', headers: { 'content-type': 'application/json' }, on(ev: string, cb: (...a: unknown[]) => void) { (listeners[ev] ||= []).push(cb); return req }, destroy() {} }
  let status = 0
  let jsonBody: Record<string, unknown> = {}
  const res = { setHeader() {}, writeHead(s: number) { status = s }, end(b: string) { try { jsonBody = JSON.parse(b) } catch { /* noop */ } } }
  return { req, res, fire: () => { for (const cb of listeners['data'] ?? []) cb(body); for (const cb of listeners['end'] ?? []) cb() }, get status() { return status }, get json() { return jsonBody } }
}

function tempLedger() {
  const dir = mkdtempSync(join(tmpdir(), 'ht-haiku-'))
  const ledger = join(dir, 'spend-ledger.json')
  writeFileSync(ledger, JSON.stringify({ ceilingUsd: 1000, spentUsd: 0, reservedUsd: 0, calls: 0, updatedAt: null }), 'utf8')
  process.env.HT_RAW_DIR = join(dir, 'raw')
  return { ledger, raw: () => JSON.parse(readFileSync(ledger, 'utf8')) }
}

const SRC = 'El proveedor podrá terminar el servicio sin aviso previo al usuario.'

function fakeProvider(usageInput: number, usageOutput: number) {
  const findingJson = JSON.stringify({
    findings: [{
      literal: SRC,
      disadvantage: { es: 'x', en: 'x' }, observationType: 'practical-disadvantage',
      acceptingParty: { es: 'u', en: 'u' }, conditions: { es: '', en: '' }, uncertainty: { es: '', en: '' },
    }],
    synthesis: { scopeAndParties: { es: 's', en: 's' } },
  })
  const sse = [
    `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: usageInput } } })}\n\n`,
    `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: findingJson } })}\n\n`,
    `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: usageOutput } })}\n\n`,
    `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`,
  ].join('')
  return async () => ({
    ok: true, status: 200,
    body: { getReader() { let done = false; return { read() { if (done) return Promise.resolve({ done: true, value: undefined }); done = true; return Promise.resolve({ done: false, value: new TextEncoder().encode(sse) }) } } } },
    json: async () => ({}),
  })
}

async function run(serverModel: string, clientModel: string | undefined, fetchImpl: unknown) {
  const t = tempLedger()
  const handler = makeHandler(
    { hasAnthropicKey: true, spendAuthorized: true, model: serverModel, spendCeilingUsd: 1000, getAnthropicKey: () => 'k' },
    { ledgerPath: t.ledger, fetch: fetchImpl as never },
  )
  const m = mockReqRes(JSON.stringify(clientModel ? { contract: SRC, model: clientModel } : { contract: SRC }))
  const done = handler(m.req as never, m.res as never)
  m.fire(); await done; await new Promise((r) => setTimeout(r, 0))
  return { m, ledger: t.raw() }
}

describe('opt-in claude-haiku-5-5 profile', () => {
  it('keeps the default model unchanged', () => {
    expect(DEFAULT_ANALYSIS_MODEL).toBe('claude-opus-5-5')
  })

  it('registers conservative semantic prices, with the 1h write derived at USD 1/MTok', () => {
    const p = SEMANTIC_PRICE_TABLE[HAIKU]
    expect(p.input).toBeCloseTo(0.5e-6, 15)
    expect(p.output).toBeCloseTo(2.5e-6, 15)
    expect(p.cacheWrite).toBeCloseTo(0.625e-6, 15)
    expect(p.cacheRead).toBeCloseTo(0.05e-6, 15)
    expect(2 * p.input).toBeCloseTo(1e-6, 15)
    expect(p.provenance).toContain('conservative maximum')
    expect(p.provenance).toContain('platform.claude.com/docs/en/models/haiku-5-5/overview')
    expect(Object.isFrozen(p)).toBe(true)
    // Existing profiles unchanged.
    expect(SEMANTIC_PRICE_TABLE['claude-opus-5-5'].input).toBe(4e-6)
    expect(SEMANTIC_PRICE_TABLE['claude-sonnet-5-5'].output).toBe(10e-6)
  })

  it('registers the verified 1M context and 128k output', () => {
    expect(MODEL_CONTEXT_PROFILES[HAIKU].contextTokens).toBe(1_000_000)
    expect(MODEL_CONTEXT_PROFILES[HAIKU].maxOutputTokens).toBe(128_000)
    expect(resolveContextProfile(HAIKU)).toMatchObject({ contextTokens: 1_000_000, maxOutputTokens: 128_000 })
    expect(resolveContextProfile('claude-unknown-9')).toBeNull()
  })

  it('books the legacy route at 0.50/2.50 per MTok when the server selects haiku', async () => {
    const { m, ledger } = await run(HAIKU, HAIKU, fakeProvider(1000, 1000))
    expect(m.status).toBe(200)
    // 1000*0.5/1e6 + 1000*2.5/1e6 = 0.003
    expect(ledger.spentUsd).toBeCloseTo(0.003, 9)
    expect(ledger.calls).toBe(1)
    expect(ledger.reservedUsd).toBe(0)
  })

  it('stays opt-in: an opus-configured server refuses a haiku request before any call', async () => {
    let fetched = false
    const { m, ledger } = await run('claude-opus-5-5', HAIKU, async () => { fetched = true; return { ok: true, status: 200, body: null, json: async () => ({}) } })
    expect(m.status).toBe(400)
    expect(fetched).toBe(false)
    expect(ledger.calls).toBe(0)
    expect(ledger.reservedUsd).toBe(0)
  })

  it('a haiku-configured server still refuses other models', async () => {
    const { m, ledger } = await run(HAIKU, 'claude-opus-5-5', async () => { throw new Error('no network') })
    expect(m.status).toBe(400)
    expect(m.json.error).toBe('model-mismatch')
    expect(ledger.calls).toBe(0)
  })
})
