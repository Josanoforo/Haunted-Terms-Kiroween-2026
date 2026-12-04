/**
 * Fee-candidate classifier: an explicit denial of a waiver is not a waiver; a negated charge is.
 * Synthetic fixtures; no network.
 */
import { describe, expect, it } from 'vitest'
import { buildLocalRead } from '../lib/local-read'
import { findLocalRelations } from '../lib/local-relations'

const BASE = 'The tenant must pay a USD 48 instrument calibration fee.'

function fees(amendment: string, base = BASE) {
  const docs = [
    { id: 'd0', title: 'Lease', version: '1', fingerprint: 'f0', text: base },
    { id: 'd1', title: 'Amendment 1', version: '1', fingerprint: 'f1', text: amendment },
  ]
  return findLocalRelations(buildLocalRead(docs as never[]).passages).fee
}

describe('fee amendment: denied waiver vs negated charge', () => {
  it.each([
    'The instrument calibration fee is not waived if the workshop is closed.',
    'The instrument calibration fee is never waived.',
    'The workshop does not waive the instrument calibration fee.',
    'No waiver of the instrument calibration fee applies.',
    'No exemption from the instrument calibration fee applies.',
    'The instrument calibration fee is not exempt.',
  ])('abstains on denial: %s', (text) => {
    expect(fees(text)).toHaveLength(0)
  })

  it.each([
    'The instrument calibration fee is waived if the workshop is closed.',
    'The tenant shall not be charged the instrument calibration fee.',
  ])('keeps lawful positive: %s', (text) => {
    expect(fees(text)).toHaveLength(1)
  })

  it('keeps a changed bearer', () => {
    expect(fees('The workshop bears the instrument calibration fee.')).toHaveLength(1)
  })

  it('abstains on an unrelated fee and on an unrelated denial', () => {
    expect(fees('The late payment fee is waived for tenants on a monthly plan.')).toHaveLength(0)
    expect(fees('The late payment fee is not waived.')).toHaveLength(0)
  })

  it('does not suppress an independent original charge', () => {
    const rel = fees('The instrument calibration fee is waived if the workshop is closed.')
    expect(rel[0].fee.text).toBe(BASE)
  })
})
