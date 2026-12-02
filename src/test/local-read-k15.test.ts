/**
 * Full-entry K15 regression tests: buildLocalRead on whole documents.
 * Fixtures are synthetic. Nothing is translated and no provider is involved.
 */
import { describe, it, expect } from 'vitest'
import { buildLocalRead } from '../lib/local-read'

const GENERAL =
  'A general booking at Palisade rolls over to the next month unless the renter gives written notice at least 22 calendar days before the current month ends.'
const SCOPED =
  'A renter assigned a room undergoing electrical work may instead give written notice at least 7 calendar days before month-end to prevent the next booking period.'

function read(...docs: string[]) {
  return buildLocalRead(docs.map((text, i) => ({ id: `d${i}`, title: `Doc ${i}`, version: '1', fingerprint: `f${i}`, text }) as never))
}
const topicsOf = (...docs: string[]) => read(...docs).passages.map((p) => p.topics)

describe('K15 scoped alternative notice deadline', () => {
  it('classifies the scoped alternative as Exceptions and Termination using the preceding paragraph', () => {
    const [general, scoped] = read(`${GENERAL}\n\n${SCOPED}`).passages
    expect(general.topics).toContain('termination')
    expect(scoped.topics).toEqual(expect.arrayContaining(['termination', 'exceptions', 'deadlines']))
    expect(scoped.matched.termination).toContain('prevent the next booking period')
    expect(scoped.matched.exceptions).toContain('instead')
  })

  it('does not use a rule from another document', () => {
    const [, scoped] = read(GENERAL, SCOPED).passages
    expect(scoped.topics).toContain('termination')
    expect(scoped.topics).not.toContain('exceptions')
  })

  it('does not tie the alternative to a preceding rule that has a shorter deadline', () => {
    const shorter = GENERAL.replace('22 calendar', '5 calendar')
    expect(topicsOf(`${shorter}\n\n${SCOPED}`)[1]).not.toContain('exceptions')
  })

  it('does not rely on the example nouns', () => {
    const g = 'A standard reservation continues for another week unless the guest gives written notice at least 30 calendar days before the week ends.'
    const s = 'A guest placed in a unit awaiting repairs may alternatively give written notice at least 10 calendar days before week-end to stop the next period.'
    const [, second] = read(`${g}\n\n${s}`).passages
    expect(second.topics).toEqual(expect.arrayContaining(['termination', 'exceptions']))
  })
})

describe('K15 explicit illustrative examples', () => {
  it('gives no Termination from a training example of nonrenewal', () => {
    expect(topicsOf('Training example: a tenant who sends notice of non-renewal ends the lease.')[0]).not.toContain('termination')
  })

  it('gives no Termination from an example quoting an operative-looking sentence', () => {
    const t = 'For example, a trainee might say, "The tenant may terminate this agreement by giving 30 days written notice."'
    expect(topicsOf(t)[0]).not.toContain('termination')
  })

  it('follows a quote that spans sentences and a lead-in line', () => {
    expect(topicsOf('For example, a trainee might say, "You may cancel the renewal. Either side may terminate this agreement."')[0]).not.toContain('termination')
    expect(topicsOf('Sample clause:\nEither party may terminate this agreement on 30 days written notice.')[0]).not.toContain('termination')
  })

  it('keeps real operative termination in another sentence of a mixed passage', () => {
    const t = 'Example: "You may cancel the renewal by giving notice 30 days before." Either party may terminate this agreement upon 30 days written notice.'
    const p = read(t).passages[0]
    expect(p.topics).toContain('termination')
    expect(p.matched.termination?.join(' ')).toMatch(/terminat/)
    expect(p.matched.termination).not.toContain('cancel the renewal')
  })

  it('keeps real termination before a mid-sentence example quote', () => {
    const t = 'Either party may terminate this agreement on notice, for example, "I will not renew."'
    const p = read(t).passages[0]
    expect(p.topics).toContain('termination')
    expect(p.matched.termination).not.toContain('not renew')
  })

  it('does not suppress other paragraphs of the document', () => {
    const t = 'Training example: a tenant gives notice of non-renewal.\n\nThe tenant may terminate this agreement on 30 days written notice.'
    const [ex, real] = read(t).passages
    expect(ex.topics).not.toContain('termination')
    expect(real.topics).toContain('termination')
  })

  it('keeps ordinary operative wording that merely contains the word training', () => {
    expect(topicsOf('The training program may be terminated by either party on notice.')[0]).toContain('termination')
  })
})

describe('K15 mixed sentences with an example clause', () => {
  it('keeps operative text before a semicolon-separated example clause', () => {
    const p = read('Either party may terminate this agreement on notice; training example: a tenant sends notice of non-renewal.').passages[0]
    expect(p.topics).toContain('termination')
    expect(p.matched.termination).toEqual(['terminat'])
  })

  it('keeps operative text after a semicolon-separated example clause', () => {
    const p = read('Training example: a tenant sends notice of non-renewal; either party may terminate this agreement on 30 days written notice.').passages[0]
    expect(p.matched.termination).toEqual(['terminat'])
  })

  it('keeps operative text around a quoted example', () => {
    const p = read('Either party may terminate this agreement on 30 days written notice, as in the training example "a tenant sends notice of non-renewal".').passages[0]
    expect(p.matched.termination).toEqual(['terminat'])
  })

  it('still masks an example that continues after a semicolon', () => {
    expect(topicsOf('Training example: the tenant sends notice of non-renewal; the lease then ends.')[0]).not.toContain('termination')
  })
})

describe('K15 scoped shorter delivery-notice deadline', () => {
  const G = 'The supplier must send a delivery notice at least 10 days before dispatch.'
  it('is an Exception without Termination when it replaces the ordinary rule of the preceding paragraph', () => {
    const [, s] = read(`${G}\n\nFor perishable goods, the delivery notice is due at least 3 days before dispatch.`).passages
    expect(s.topics).toContain('exceptions')
    expect(s.topics).not.toContain('termination')
    expect(s.matched.exceptions).toContain('at least 3 days')
  })

  it('is an Exception when explicit substitution wording follows a rule in the same paragraph', () => {
    const [p] = read(`${G} For perishable goods, the supplier must send the delivery notice at least 3 days before dispatch instead.`).passages
    expect(p.topics).toContain('exceptions')
    expect(p.topics).not.toContain('termination')
  })

  it('does not tag a standalone notice deadline', () => {
    expect(topicsOf('For perishable goods, the delivery notice is due at least 3 days before dispatch.')[0]).not.toContain('exceptions')
    expect(topicsOf(G.replace('10', '3'))[0]).not.toContain('exceptions')
  })

  it('does not tag a longer, unscoped or differently grounded deadline', () => {
    const rule = (s: string) => topicsOf(`${G}\n\n${s}`)[1]
    expect(rule('For perishable goods, the delivery notice is due at least 20 days before dispatch.')).not.toContain('exceptions')
    expect(rule('The delivery notice is due at least 3 days before dispatch.')).not.toContain('exceptions')
    expect(rule('For perishable goods, the cancellation notice is due at least 3 days before pickup.')).not.toContain('exceptions')
  })
})

describe('K15 training, onboarding and narrative samples declared nonoperative', () => {
  const silent = (t: string) => {
    const p = read(t).passages[0]
    expect(p.topics).not.toContain('termination')
    expect(p.topics).not.toContain('exceptions')
  }

  it('gives no Termination or Exception from varied onboarding, tutorial and story wording', () => {
    silent('In the onboarding walkthrough, Maya, a new tenant, sends notice of non-renewal and the lease ends on June 30. This walkthrough has no contractual effect.')
    silent('The following scenario is for staff training only and has no contractual effect. A renter assigned a room undergoing electrical work may instead give written notice at least 7 days before month-end to prevent the next booking period.')
    silent('Staff onboarding packet: Dana cancels the renewal and her tenancy is terminated at month-end.')
    silent('This story is an example only and creates no obligations: Tom told the landlord he would not renew, so the lease ended.')
    silent('A tutorial illustrates the outcome: when a tenant gives 30 days notice of non-renewal, the lease terminates, except for pets.')
    silent('The following is not part of the agreement: the tenant sends notice of non-renewal and the lease ends.')
    silent('Walkthrough for new hires. A renter assigned a room undergoing electrical work may instead give written notice at least 7 days before month-end to prevent the next booking period. This is a sample only.')
    silent('Example only, with no legal effect: the tenant may instead give notice 3 days before the end, except for pets.')
  })

  it('masks a narrative that a later declaration marks as an example, including its continuation', () => {
    silent('Maya sends notice of non-renewal. Then the lease ends. This example has no contractual effect.')
  })

  it('keeps the operative clause and its own deadline next to a declared sample', () => {
    const t = 'The tenant must give written notice 30 days before renewal. In a training scenario, the tenant gives notice 10 days before and the lease terminates. The 30 day deadline remains binding.'
    const p = read(t).passages[0]
    expect(p.matched.deadlines?.join(' ')).toContain('30 days')
    expect(p.matched.deadlines?.join(' ')).not.toContain('10 days')
    expect(p.topics).not.toContain('termination')
    const q = read('Either party may terminate this agreement on 30 days written notice. Illustration for new staff (no contractual effect): a tenant gives notice of non-renewal and the lease ends.').passages[0]
    expect(q.matched.termination).toEqual(['terminat'])
    expect(q.matched.deadlines).toEqual(['30 days'])
  })

  it('keeps operative text in other paragraphs and sentences, with offsets and literal text intact', () => {
    const doc = 'Staff onboarding packet: a tenant gives notice of non-renewal and the lease ends.\n\nThe tenant may instead give written notice 7 days before month-end, unless the unit is sublet.'
    const [ex, real] = read(doc).passages
    expect(ex.topics).toEqual([])
    expect(real.topics).toEqual(expect.arrayContaining(['deadlines', 'exceptions']))
    expect(doc.slice(real.start, real.end)).toBe(real.text)
  })

  it('does not treat ordinary clauses that mention these words or "no effect" as examples', () => {
    expect(topicsOf('Notice of non-renewal has no legal effect unless it is given in writing 30 days before the term ends.')[0]).toContain('termination')
    expect(topicsOf('Employees in the onboarding program may terminate this agreement on notice.')[0]).toContain('termination')
    expect(topicsOf('The following terms apply: either party may terminate this agreement on 30 days written notice.')[0]).toContain('termination')
    expect(topicsOf('The tenant may terminate this agreement on notice, except during the first month.')[0]).toEqual(expect.arrayContaining(['termination', 'exceptions']))
  })
})

describe('K15 scoped timed-notice permission without a stated general duration', () => {
  const P = 'A customer who has a standing order may instead give 5 days advance notice of delivery for a different delivery time.'

  it('is Exceptions evidence without Termination and without an invented general duration', () => {
    const [p] = read(P).passages
    expect(p.topics).toContain('exceptions')
    expect(p.topics).not.toContain('termination')
    expect(p.matched.exceptions).toContain('instead')
    expect(p.text.slice(p.marked[0].overrideWording![0].start - p.start, p.marked[0].overrideWording![0].end - p.start)).toBe('instead')
  })

  it('does not tag a standalone or unscoped timed notice, or one without a permission', () => {
    expect(topicsOf('The customer must give 5 days advance notice of delivery.')[0]).not.toContain('exceptions')
    expect(topicsOf('A customer who has a standing order must give 5 days advance notice of delivery.')[0]).not.toContain('exceptions')
    expect(topicsOf('Customers may instead pay by card.')[0]).not.toContain('exceptions')
  })

  it('keeps the normal comparison when an applicable standard exists', () => {
    const G = 'The supplier must send a delivery notice at least 10 days before dispatch.'
    expect(topicsOf(`${G}\n\nFor perishable goods, the supplier may instead give delivery notice at least 20 days before dispatch.`)[1]).not.toContain('exceptions')
    expect(topicsOf(`${G}\n\nFor perishable goods, the supplier may instead give delivery notice at least 3 days before dispatch.`)[1]).toContain('exceptions')
  })
})

describe('K15 bounded training purpose phrases', () => {
  const OP = 'The tenant may terminate this agreement on 30 days written notice.'
  it('masks a leading "for [role] training only" sample, with and without a following denial of rights', () => {
    for (const t of [
      'For leasing agent training only, a sample says "The tenant may terminate this agreement on 30 days written notice."',
      'For leasing-agent training only, a sample says the tenant may terminate this agreement on 30 days written notice. It gives no contractual rights.',
      'For property manager training only, a sample says a tenant may instead give written notice 7 days before month-end. It confers no rights on anyone.',
    ]) {
      const p = read(t).passages[0]
      expect(p.topics).not.toContain('termination')
      expect(p.topics).not.toContain('exceptions')
    }
  })

  it('keeps genuine neighbouring obligations', () => {
    const p = read(`For leasing agent training only, a sample says "the tenant may leave on 30 days notice." It gives no contractual rights. ${OP}`).passages[0]
    expect(p.topics).toContain('termination')
    const q = read('For leasing agent training only, a sample says "x". It gives no contractual rights. The tenant must pay rent monthly.').passages[0]
    expect(q.topics).toContain('payments')
  })

  it('does not mask an ordinary clause that starts with "for ... training"', () => {
    expect(topicsOf('For staff training purposes, either party may terminate this agreement on notice.')[0]).toContain('termination')
  })
})

describe('K15 educational document as subject of a reporting verb or labelled heading', () => {
  const OPERATIVE = 'The tenant may terminate this agreement on 30 days written notice.'
  const quiet = (t: string) => {
    const p = read(t).passages[0]
    expect(p.topics).not.toContain('termination')
    expect(p.topics).not.toContain('exceptions')
  }

  it('gives no Termination from a pedagogical subject with a reporting verb or a labelled heading', () => {
    quiet('The training packet illustrates nonrenewal: a tenant gives notice and the lease ends.')
    quiet('The tutorial describes a termination notice that ends the lease on June 30.')
    quiet('The tutorial heading mentions nonrenewal and the lease ending.')
    quiet('Tutorial: a tenant sends notice of non-renewal and the lease ends.')
    quiet('Tutorial 2 on nonrenewal - the tenant gives notice and the tenancy is terminated.')
    quiet('Onboarding slides show a tenant who gives notice of non-renewal so the lease terminates.')
  })

  it('is the minimal pair of the same wording with a non-educational subject', () => {
    expect(topicsOf('The lease illustrates nonrenewal: a tenant gives notice and the lease ends.')[0]).toContain('termination')
    expect(topicsOf('The notice describes a termination that ends the lease on June 30.')[0]).toContain('termination')
    expect(topicsOf('The agreement mentions nonrenewal and the lease ending.')[0]).toContain('termination')
    expect(topicsOf('Notice: a tenant sends notice of non-renewal and the lease ends.')[0]).toContain('termination')
  })

  it('keeps operative obligations that merely mention a tutorial', () => {
    expect(topicsOf('The tenant must complete the tutorial before the lease ends, and may terminate this agreement on 30 days written notice.')[0]).toContain('termination')
    expect(topicsOf('Tenants who complete the tutorial may terminate this agreement on notice.')[0]).toContain('termination')
    expect(topicsOf('Either party may terminate this agreement on notice; the tutorial describes the process.')[0]).toContain('termination')
    expect(topicsOf('The training packet is issued on signing and the tenant may terminate this agreement on notice.')[0]).toContain('termination')
  })

  it('keeps a neighbouring operative sentence, semicolon clause and real deadline, with offsets intact', () => {
    const p = read(`The tutorial describes a termination notice that ends the lease. ${OPERATIVE}`).passages[0]
    expect(p.matched.termination).toEqual(['terminat'])
    expect(p.matched.deadlines).toEqual(['30 days'])
    const q = read('The training packet illustrates nonrenewal in a sample lease ending; the tenant must give written notice 30 days before the term ends.').passages[0]
    expect(q.matched.deadlines?.join(' ')).toContain('30 days')
    const doc = `Tutorial: a tenant gives notice of non-renewal and the lease ends.\n\n${OPERATIVE}`
    const [ex, real] = read(doc).passages
    expect(ex.topics).toEqual([])
    expect(real.topics).toContain('termination')
    expect(doc.slice(real.start, real.end)).toBe(real.text)
  })
})

describe('K15 educational artifact reporting a heading or a rehearsal', () => {
  const REHEARSAL = 'The nonrenewal tutorial says to notify a teammate before April 5 to rehearse the workflow.'
  const HEADING = 'The archive tutorial uses the heading nonrenewal, while students must email the registrar no later than July 2.'

  it('gives no Termination or deadline from a tutorial that reports a rehearsal', () => {
    const p = read(REHEARSAL).passages[0]
    expect(p.topics).toEqual([])
  })

  it('keeps the real obligation and deadline next to a reported heading, with exact offsets', () => {
    const doc = `Intro.\n\n${HEADING}`
    const p = read(doc).passages[1]
    expect(p.topics).not.toContain('termination')
    expect(p.topics).toEqual(expect.arrayContaining(['obligations', 'deadlines']))
    expect(p.matched.deadlines).toContain('july 2')
    expect(p.matched.obligations).toContain('must')
    expect(doc.slice(p.start, p.end)).toBe(p.text)
  })

  it('keeps a genuine nonrenewal rule in the same sentence as the reported heading', () => {
    const t = 'The archive tutorial uses the heading nonrenewal, while tenants must give notice of non-renewal no later than July 2.'
    expect(topicsOf(t)[0]).toContain('termination')
  })

  it('keeps the minimal pairs with a non-educational subject or an operative tutorial duty', () => {
    expect(topicsOf('The nonrenewal notice says to notify a teammate before April 5 to rehearse the workflow.')[0]).toContain('termination')
    expect(topicsOf('The lease uses the heading nonrenewal, while tenants must email the registrar no later than July 2.')[0]).toContain('termination')
    expect(topicsOf('The tutorial provider must give notice of nonrenewal before April 5.')[0]).toContain('termination')
    expect(topicsOf('Tenants must complete the nonrenewal tutorial and may give notice of non-renewal before April 5.')[0]).toContain('termination')
    expect(topicsOf('The landlord offers a nonrenewal tutorial; either party may terminate this agreement on notice.')[0]).toContain('termination')
  })
})


describe('K15 training workbooks and manuals that recount fictional or practice actors', () => {
  const WORKBOOK = 'The induction workbook recounts a fictional tenant who pays a late fee of $50 and gives notice of nonrenewal before June 1.'
  const MANUAL = 'The demonstration manual follows a practice landlord who charges a $25 fee and declines to renew the lease.'

  it('gives no Payments, Termination or deadline from the recounted fiction', () => {
    expect(read(WORKBOOK).passages[0].topics).toEqual([])
    expect(read(MANUAL).passages[0].topics).toEqual([])
  })

  it('masks a purpose-first exercise clause and a labelled fictional actor, and keeps the real rule after a semicolon', () => {
    const t = 'To practise the workflow, the sample tenant pays a $40 fee and sends nonrenewal notice; tenants must pay rent on the first of each month.'
    const p = read(t).passages[0]
    expect(p.topics).toEqual(expect.arrayContaining(['payments', 'obligations']))
    expect(p.topics).not.toContain('termination')
    expect(p.matched.payments).not.toContain('$40')
    expect(p.matched.payments).not.toContain('fee')
    expect(topicsOf('In this exercise, a fictional tenant pays a $50 fee and the lease does not renew.')[0]).toEqual([])
  })

  it('keeps the real obligation after a comma and a contrast, with exact offsets', () => {
    const doc = 'Intro.\n\nThe induction workbook recounts a fictional tenant who pays a $50 late fee, but tenants must pay rent on the 1st.'
    const p = read(doc).passages[1]
    expect(p.topics).toEqual(expect.arrayContaining(['payments', 'obligations']))
    expect(p.matched.payments).not.toContain('$50')
    expect(p.topics).not.toContain('termination')
    expect(doc.slice(p.start, p.end)).toBe(p.text)
  })

  it('keeps a real permission to stop a hire or agreement from renewing by giving notice', () => {
    const hire = 'The induction workbook recounts a fictional tenant who pays a $50 late fee; the tenant may stop the hire from renewing by giving 30 days notice.'
    const p = read(hire).passages[0]
    expect(p.topics).toContain('termination')
    expect(p.matched.termination).toContain('stop the hire from renewing')
    expect(p.matched.payments ?? []).not.toContain('$50')
    expect(topicsOf('The demonstration manual shows a practice hire that renews, and the renter may prevent the agreement from renewing by giving written notice 30 days before the end.')[0]).toContain('termination')
    expect(topicsOf('Under section 4 of the real lease, the tenant may stop the agreement from renewing by giving notice of nonrenewal 60 days before expiry.')[0]).toContain('termination')
    expect(topicsOf('The workbook recounts a fictional tenant who pays a fee, while under clause 5 the tenant may stop the hire from renewing by giving notice.')[0]).toContain('termination')
  })

  it('keeps minimal pairs with real actors, real subjects and real duties', () => {
    expect(topicsOf('The tenant pays a late fee of $50 and may give notice of nonrenewal before June 1.')[0]).toEqual(expect.arrayContaining(['payments', 'termination']))
    expect(topicsOf('The landlord charges a $25 fee and declines to renew the lease.')[0]).toEqual(expect.arrayContaining(['payments', 'termination']))
    expect(topicsOf('To demonstrate compliance, the tenant must pay a $50 fee.')[0]).toEqual(expect.arrayContaining(['payments', 'obligations']))
    expect(topicsOf('To practise medicine on the premises, the tenant must pay a $50 licence fee.')[0]).toContain('payments')
    expect(topicsOf('The tenant must complete the induction workbook and pay a $50 fee.')[0]).toContain('payments')
  })
})
