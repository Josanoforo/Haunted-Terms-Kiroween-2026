/**
 * guide-locale.ts — interface wording of "Bring a guide". English only: the reader has no language choice.
 * Quoted contract text, titles, versions and the user's own question never pass through this catalog.
 */

const M = {
  'gd.open': 'Bring a guide',
  'gd.open.hint': 'Opens an invitation. Nothing is sent until you confirm there.',
  'gd.module.hint': 'Opens an invitation. Nothing is sent until you press "Send selected sources for AI review" there.',
  'gd.from.none': 'Not asked from a local finding. You can also open this invitation from a passage in the local read.',
  'gd.baseline.none': 'No current local read of these sources was run, so the guide\'s observations cannot be compared with one.',
  'gd.baseline.ready': 'A local read of these sources is available, so the observations can be compared with it afterwards.',
  'gd.off': 'No guide on this page: it keeps everything on your device and sends nothing.',
  'gd.notConfigured': 'No guide here: AI review is not set up on this page, so nothing can be sent.',
  'gd.private': 'No guide here: this page only saves private dossiers and starts no AI review.',
  'gd.heading': 'Bring a guide into the house',
  'gd.lantern.dark': 'Lantern unlit: nothing has been sent and no review is running.',
  'gd.lantern.lit.running': 'Lantern lit: the server confirms a review is running.',
  'gd.lantern.lit.reviewed': 'Lantern lit: the server reports this review as completed.',
  'gd.lantern.dark.after': 'Lantern unlit: the server does not report a running or completed review.',
  'gd.from': 'You are asking from this local finding',
  'gd.from.cite': 'Source {title}, passage {number} of {total}, characters {start} to {end}.',
  'gd.scope':
    'The guide is not sent this passage alone. It reads every selected source in full, together with the optional context below.',
  'gd.sent.heading': 'Sources that will be sent',
  'gd.sent.none': 'No source is selected, so there is nothing to send. Include a source first.',
  'gd.notSent.heading': 'Switched off, not sent',
  'gd.context.heading': 'Context that will be sent',
  'gd.context.none': 'No optional context is filled in.',
  'gd.context.partyType': 'You accept as',
  'gd.context.country': 'Country or region',
  'gd.context.usage': 'Intended use',
  'gd.context.explanation': 'Explanation',
  'gd.question.label': 'Your question for the guide (optional)',
  'gd.question.help': 'It is appended to the optional explanation above and sent with it: to this app\'s server and then the AI provider.',
  'gd.question.count': '{n} of {max} characters available',
  'gd.question.tooLong': 'The question and the existing explanation together are too long. Shorten the question.',
  'gd.disclosure':
    'Sending is a separate step from the local read. This app\'s server receives the selected sources in full, the context and your question, and keeps a copy so the review can be resumed. The external AI provider then receives those same sources, context and question. We do not promise zero retention by the provider.',
  'gd.private.note': 'This is not the private save. It starts an AI review and does not store a private dossier.',
  'gd.send': 'Send selected sources for AI review',
  'gd.sending': 'Sending…',
  'gd.cancel': 'Cancel, nothing sent',
  'gd.unavailable': 'AI review is not available right now. Nothing can be sent.',
  'gd.blocked.import': 'A file is still being imported. Wait for it to finish.',

  'gc.heading': 'Guide and local read, side by side',
  'gc.intro':
    'Observations below are the guide\'s own wording from the review. Local read means the passages the in-browser read placed under a topic; text it only split into paragraphs without a topic does not count. The comparison only checks where a quoted source passage sits against those passages; it does not judge whether two statements say the same thing.',
  'gc.anchor': 'Local finding you asked from',
  'gc.anchor.none': 'Not asked from a local finding.',
  'gc.baseline.none': 'No current local read was available when this review was sent, so no observation is compared with one.',
  'gc.cite.open': 'Open in original',
  'gc.cite.openAria': 'Open in original: {title}, characters {start} to {end}',
  'gc.question': 'Your question, sent as context',
  'gc.question.note': 'It was sent with the sources. This screen shows the guide\'s observations; it does not show a separate answer.',
  'gc.wait': 'The review has not produced observations yet. Nothing is shown until it does.',
  'gc.zero': 'The review finished without observations.',
  'gc.none': 'The review has no readable observations to compare.',
  'gc.provisional': 'Provisional: from an earlier stage, not from a usable final reading.',
  'gc.incomplete': 'The review is not complete, so this list may change or be partial.',
  'gc.observation': 'Observation {n}',
  'gc.assertion': 'Guide\'s wording',
  'gc.cites': 'Quoted from the source (verified location)',
  'gc.cite.line': '{title}, characters {start} to {end}',
  'gc.noCite': 'This observation has no quote whose location could be verified in the source.',
  'gc.unlocated': '{n} cited quote(s) could not be located in the source and are not shown as evidence.',
  'gc.unchecked': 'The engine could not check the location of at least one of its quotes.',
  'gc.objection': 'An unresolved objection is attached to this observation in the review.',
  'gc.rel.same': 'Every verified quote has exactly the same start and end as a passage the local read placed under a topic',
  'gc.rel.overlap': 'At least one quote overlaps a passage the local read placed under a topic, without matching it exactly (partial, inside it, or mixed)',
  'gc.rel.none': 'No passage the local read placed under a topic overlaps these quotes',
  'gc.rel.cannot': 'Cannot compare with the local read',
  'gc.rel.cannot.noCite': 'there is no verified quote to compare',
  'gc.rel.cannot.source': 'the source text sent differs from the one the local read used',
  'gc.rel.cannot.baseline': 'no current local read was available',
  'gc.rel.cannot.stale': 'the local read is not available for this review',
  'gc.local.topics': 'Topics: {topics}. Passage {number} of {total} in {title}.',
  'gc.local.noTopic': 'Passage {number} of {total} in {title}, with no topic.',
  'gc.novelty': 'Whether this adds something the local read did not find cannot be established from passage location alone.',
  'gc.dup': 'Reported again by {n} other stage(s) with the same wording and the same quotes; shown once.',
  'gc.anchorHit': 'This quote overlaps the local finding you asked from.',
  'gc.summary': '{shown} observation(s) shown. {overlap} overlap a passage the local read located; {none} do not; {cannot} cannot be compared.',
} as const

export type GuideKey = keyof typeof M

export function gd(key: GuideKey, params?: Readonly<Record<string, string | number>>): string {
  const template: string = M[key]
  return params === undefined ? template : template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole))
}
