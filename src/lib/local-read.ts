/**
 * local-read.ts — browser-local first pass over the included sources of a dossier draft.
 *
 * SCOPE: local clause discovery by conservative keyword cues. It is NOT a semantic reading, not a
 * legal assessment, and it never ranks, never infers priority between clauses and never states what a
 * clause gives or takes away. It only (a) splits each included source into its paragraphs, (b) groups
 * whole original paragraphs under topics whose cue words (Spanish and English) appear in them, and
 * (c) points at the sentences that contain condition, exclusion, deadline or scoped-override wording,
 * quoted exactly. Payments are money or financial-event wording (fee, charge, invoice, refund, a
 * currency amount ...): renewal or subscription wording alone is not a payment, and a clause that
 * gives notice of a fee is both a payment and a deadline. Overrides are read per clause (clause-evidence.ts).
 *
 * Guarantees:
 *   - Pure and synchronous: no network, no storage, no provider, no file writes.
 *   - Contract text is never translated or altered. Every passage text is an exact slice of the
 *     canonical source text (`canonicalText(source.text).slice(start, end) === passage.text`).
 *   - Nothing is omitted: every paragraph of every included source appears in at least one topic group
 *     or in the visible "no topic detected" group. If paragraph segmentation could not account for all
 *     the visible text of a source, the whole source is shown as one passage instead.
 *   - A passage may belong to several topics.
 */

import { segmentParagraphs } from './segmentation'
import { findClockRanges } from './clock-ranges'
import { hasRestrictedSubject, renewalNoticeEvidence, isRenewalAnnouncementOnly, isIllustrativeRenewalLabel } from './local-renewal-notice'
import { maskIllustrations } from './local-illustration'
import { ordinaryNoticeRules, scopedNoticeReplacement } from './local-notice-deadline'
import { NUMBER_WORD, TIME_UNIT, amountLiterals, overrideEvidence, hasScopeOrGeneralRule, splitClauses, type LiteralSpan } from './clause-evidence'

export const LOCAL_READ_TOPICS = ['payments', 'termination', 'data', 'disputes', 'deadlines', 'obligations', 'exceptions'] as const
export type LocalReadTopic = (typeof LOCAL_READ_TOPICS)[number]

export type SentenceMark = 'condition' | 'exclusion' | 'deadline' | 'override'

/** One included source, as the caller resolved it. `text` must already be canonical (see canonicalText). */
export interface LocalReadSource {
  readonly id: string
  readonly title: string
  /** The version the user typed, trimmed; '' when none. */
  readonly version: string
  /** Content fingerprint used as the version when `version` is ''; '' when it could not be computed. */
  readonly fingerprint: string
  readonly text: string
}

export interface LocalReadSentence {
  /** Offsets inside the passage text (UTF-16). */
  readonly start: number
  readonly end: number
  /** Exact slice of the passage text. */
  readonly text: string
  readonly marks: readonly SentenceMark[]
  /** For the 'override' mark: the override wording, exact slices with offsets inside the passage text. */
  readonly overrideWording?: readonly LiteralSpan[]
}

export interface LocalReadPassage {
  readonly key: string
  readonly docId: string
  readonly docTitle: string
  /** The version label shown with the citation; '' when neither a version nor a fingerprint exists. */
  readonly version: string
  readonly versionIsFingerprint: boolean
  /** 1-based paragraph number within its document and the document's paragraph count. */
  readonly number: number
  readonly total: number
  /** Offsets in the canonical source text. */
  readonly start: number
  readonly end: number
  /** Exact original paragraph text. */
  readonly text: string
  readonly topics: readonly LocalReadTopic[]
  /** Distinct words of the source that triggered each topic (exact substrings, lower-cased for display). */
  readonly matched: Readonly<Partial<Record<LocalReadTopic, readonly string[]>>>
  /** Only the sentences that carry at least one mark. */
  readonly marked: readonly LocalReadSentence[]
  /** True when this passage stands for a whole source because segmentation did not cover its text. */
  readonly wholeSource: boolean
}

export interface LocalReadDocument {
  readonly id: string
  readonly title: string
  readonly version: string
  readonly versionIsFingerprint: boolean
  readonly paragraphs: number
  readonly withTopic: number
  readonly unclassified: number
  /** The source has no readable paragraph at all. */
  readonly empty: boolean
  /** Segmentation did not cover all visible text; the whole source is shown as one passage. */
  readonly wholeSource: boolean
}

export interface LocalReadGroup {
  readonly topic: LocalReadTopic | 'unclassified'
  readonly passages: readonly LocalReadPassage[]
}

export interface LocalRead {
  readonly scope: 'local-clause-discovery'
  readonly documents: readonly LocalReadDocument[]
  /** Every topic (in fixed order, possibly empty) followed by the unclassified group. */
  readonly groups: readonly LocalReadGroup[]
  /** Every passage exactly once (groups may repeat a passage under several topics). */
  readonly passages: readonly LocalReadPassage[]
  readonly passageCount: number
}

// ─── Cues ────────────────────────────────────────────────────────────────────
// A cue is matched case-insensitively at the start of a word. A trailing "$" also requires the word
// to end there. Cues are deliberately plain words and stems; they are hints for where to look.

const WORD_START = '(?<![\\p{L}\\p{N}])'
const WORD_END = '(?![\\p{L}\\p{N}])'

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function cueRegex(cues: readonly string[]): RegExp {
  const parts = cues.map((c) => {
    const exact = c.endsWith('$')
    const body = escapeRe(exact ? c.slice(0, -1) : c).replace(/ /g, '\\s+')
    return exact ? `${body}${WORD_END}` : body
  })
  return new RegExp(`${WORD_START}(?:${parts.join('|')})`, 'giu')
}

const TOPIC_CUES: Readonly<Record<'payments' | 'termination' | 'data' | 'disputes' | 'obligations', readonly string[]>> = {
  payments: [
    'pay$', 'pays$', 'payment', 'payable', 'paid$', 'fee$', 'fees$', 'charge', 'billing', 'bill$', 'billed$', 'invoice', 'price', 'pricing',
    'refund', 'remit', 'remittance', 'tax$', 'taxes$', 'currency', 'credit card', 'purchase', 'cost$', 'costs$',
    'pago', 'pagar', 'pagad', 'paga$', 'cargo', 'tarifa', 'cuota', 'reembolso', 'reintegro', 'factura', 'precio', 'impuesto', 'moneda', 'tarjeta de cr', 'remesa', 'compra', 'costo', 'cobro', 'cobr',
  ],
  termination: [
    'terminat', 'terminate$', 'terminates$', 'terminated$', 'cancel', 'suspen', 'expire', 'expiration', 'expiry', 'revoke', 'revocation',
    'discontinu', 'rescind',
    'terminaci', 'terminar$', 'terminarse$', 'terminar\u00e1', 'terminar\u00e1n', 'terminar\u00e9', 'terminar\u00e1s', 'terminaremos', 'terminar\u00eda', 'terminar\u00edan',
    'termina$', 'cancela', 'vencimiento', 'vencer', 'expira', 'revoca', 'rescisi', 'dar por terminado',
  ],
  data: [
    'data$', 'personal information', 'personal data', 'privacy', 'content', 'ownership', 'intellectual property',
    'copyright', 'delete', 'deletion', 'retain', 'retention', 'confidential', 'trademark', 'upload', 'backup', 'download',
    'datos', 'dato$', 'informaci\u00f3n personal', 'privacidad', 'contenido', 'propiedad', 'derechos de autor', 'eliminar',
    'eliminaci', 'borrar', 'borrado', 'conserv', 'retenci', 'confidencial', 'marca$', 'marcas$', 'archivos', 'respaldo', 'descarg',
  ],
  disputes: [
    'dispute', 'claim', 'arbitrat', 'court', 'jurisdiction', 'governing law', 'applicable law', 'venue', 'liab', 'indemn', 'damages',
    'warrant', 'waive', 'waiver', 'lawsuit', 'class action', 'litigation', 'legal proceeding',
    'disputa', 'reclam', 'arbitraje', 'tribunal', 'juzgado', 'jurisdicci', 'ley aplicable', 'legislaci', 'responsab', 'indemniz',
    'da\u00f1os', 'garant', 'renuncia', 'demanda', 'litigio', 'controversia', 'acci\u00f3n colectiva',
  ],
  obligations: [
    'shall', 'must$', 'required to', 'is required', 'are required', 'obligat', 'agrees to', 'agree to', 'responsible for', 'undertake',
    'covenant', 'will not', 'may not', 'prohibited',
    'deber\u00e1', 'deber\u00e1n', 'debe$', 'deben$', 'obligaci', 'obligad', 'obligar', 'se compromete', 'tendr\u00e1 que', 'responsable de',
    'queda prohibido', 'prohib', 'no podr\u00e1',
  ],
}

// Role words and licence mentions are not Data evidence by themselves: a licence or licence holder, a
// bare "owner", or a Spanish "titular" can sit in a sentence about premises, a permit or a notice. They
// count only when the same sentence carries right evidence, by either route:
//  1. a grant (a licence to, may, right to, permission) over characteristic copyright powers (reproduce,
//     sublicense, make derivative works, publicly perform or display, or two of modify, distribute,
//     adapt, translate, publish). No noun for the work is needed, so unnamed works are covered.
//  2. an ordinary act (use, collect, store, share) on an object that can only be information, content,
//     software or a mark. Nouns that also name physical things (work, material, application, document,
//     platform) are not objects here; they count only through route 1.
//  3./4. a grant to install or run a software binary, or to share or broadcast recorded media.
// English and Spanish source wording only; nothing is translated.
const DATA_ROLE_CUES = ['licen', 'owner', 'titular']
const DATA_ROLE_RE = cueRegex(DATA_ROLE_CUES)
const GRANT_RE = cueRegex([
  'grant', 'licen', 'right to', 'rights to', 'permission', 'permit', 'authori', 'entitle', 'may$', 'allowed to', 'can$',
  'otorg', 'concede', 'conced', 'autoriz', 'derecho', 'permiso', 'permite', 'puede', 'podr', 'facultad',
])
const SPECIFIC_POWER_RE = cueRegex([
  'reproduc', 'sublicen', 'derivative work', 'derivative of', 'make copies', 'publicly display', 'publicly perform',
  'public display', 'public performance', 'communicate to the public', 'communication to the public',
  'sublicenci', 'obras derivadas', 'obra derivada', 'comunicaci\u00f3n p\u00fablica', 'comunicar p\u00fablicamente',
])
const PAIRED_POWER_FAMILIES: readonly RegExp[] = [
  cueRegex(['modif', 'edit$', 'alter$', 'alterar']),
  cueRegex(['distribut', 'distribu']),
  cueRegex(['adapt', 'translat', 'traducir']),
  cueRegex(['publish', 'publicar', 'perform$', 'interpretar']),
]
const RIGHT_OBJECT_RE = cueRegex([
  'software', 'source code', 'code$', 'patent', 'music', 'video', 'recording', 'photo', 'image', 'database', 'information', 'feedback',
  'submission', 'trade secret', 'know-how', 'brand', 'logo', 'likeness', 'content', 'program$', 'programs$', 'app$', 'apps$',
  'website', 'api$', 'data$',
  'programa$', 'programas$', 'im\u00e1genes', 'imagen$', 'fotograf', 'm\u00fasica', 'v\u00eddeo', 'informaci\u00f3n', 'comentarios',
  'retroalimentaci', 'secreto comercial', 'secretos comerciales', 'logotipo', 'grabaci', 'contenido', 'sitio web', 'datos',
])
const RIGHT_ACT_RE = cueRegex([
  'use$', 'uses$', 'using', 'copy', 'copies', 'copying', 'display', 'share', 'disclos', 'sell', 'collect', 'process', 'store$', 'stores$',
  'storing', 'retain', 'commerciali', 'exploit', 'access',
  'usar', 'uso$', 'utilizar', 'copiar', 'mostrar', 'compartir', 'divulg', 'vender', 'recopil', 'recab', 'procesar', 'tratar', 'almacen',
  'conservar', 'explotar', 'acceder', 'comercializ',
])
// Paired powers are common words (modify, distribute), so they need an operative licence grant, not just "may".
const LICENCE_GRANT_RE = cueRegex([
  'grant$', 'grants$', 'granted', 'licence to', 'license to', 'licence of', 'license of', 'licensed to', 'licenced to', 'right to', 'rights to',
  'otorga', 'concede', 'licencia para', 'licencia de', 'derecho a',
])
function hasCharacteristicPowers(sentence: string): boolean {
  if (hasMatch(SPECIFIC_POWER_RE, sentence)) return true
  return hasMatch(LICENCE_GRANT_RE, sentence) && PAIRED_POWER_FAMILIES.filter((re) => hasMatch(re, sentence)).length >= 2
}
// Route 3: an operative grant to install or execute a software binary that the text may not call "software".
// Route 4: an explicit grant to share or broadcast recorded media. Object and operation must sit in the
// same sentence as the grant. Physical equipment (a heater, a panel) is not a listed object.
const BINARY_OBJECT_RE = cueRegex([
  'binary', 'binaries', 'executable', 'installer', 'object code', 'compiled program', 'compiled code', 'compiled application', 'firmware', 'plugin', 'plug-in',
  'binario', 'ejecutable', 'instalador', 'c\u00f3digo objeto',
])
const BINARY_OP_RE = cueRegex(['install', 'execut', 'run$', 'launch', 'instalar', 'ejecutar', 'ejecuci'])
const MEDIA_OBJECT_RE = cueRegex([
  'recorded', 'recording', 'footage', 'broadcast$', 'broadcasts$', 'video', 'audio', 'podcast', 'stream$', 'streams$',
  'grabaci', 'grabad', 'v\u00eddeo', 'audio$', 'transmisi',
])
const MEDIA_OP_RE = cueRegex([
  'share', 'broadcast', 'stream', 'transmit', 'air$', 'webcast', 'rebroadcast',
  'compartir', 'difundir', 'transmitir', 'emitir', 'retransmitir',
])
// "licen" alone is also the role word, so these routes need a grant that is not just the holder's title.
const OPERATIVE_GRANT_RE = cueRegex([
  'grant$', 'grants$', 'granted', 'licence to', 'license to', 'licensed to', 'licenced to', 'right to', 'rights to', 'permission',
  // Active transitive licence verb ("a publisher licenses a program for execution"); bare noun forms stay role-only.
  'licenses$', 'licences$', 'licensing', 'licencing', 'licensed$', 'licenced$',
  'permit', 'authori', 'entitle', 'may$', 'allowed to', 'otorga', 'concede', 'autoriz', 'derecho a', 'permite', 'puede', 'facultad',
])
const hasRightEvidence = (sentence: string): boolean =>
  (hasMatch(GRANT_RE, sentence) && hasCharacteristicPowers(sentence)) ||
  (hasMatch(RIGHT_OBJECT_RE, sentence) && hasMatch(RIGHT_ACT_RE, sentence)) ||
  (hasMatch(OPERATIVE_GRANT_RE, sentence) && hasMatch(BINARY_OBJECT_RE, sentence) && hasMatch(BINARY_OP_RE, sentence)) ||
  (hasMatch(OPERATIVE_GRANT_RE, sentence) && hasMatch(MEDIA_OBJECT_RE, sentence) && hasMatch(MEDIA_OP_RE, sentence))

/** Data cue literals: plain cues anywhere in the passage, role/licence cues only in a sentence with right evidence. */
function dataMatches(text: string): string[] {
  const out = matches(TOPIC_REGEX.data, text)
  for (const sen of sentencesOf(text)) {
    if (hasRightEvidence(sen.text)) out.push(...matches(DATA_ROLE_RE, sen.text))
  }
  return out
}

const CONDITION_CUES = [
  'if$', 'unless', 'provided that', 'provided, that', 'subject to', 'in the event', 'in case of', 'only if', 'as long as', 'whenever',
  'upon', 'on condition', 'until$', 'when$',
  'si$', 'siempre que', 'siempre y cuando', 'a menos que', 'en caso de', 'en el supuesto', 'sujeto a', 'sujeta a', 'cuando$', 'mientras',
  'condicionad', 'solo si', 's\u00f3lo si', 'hasta que', 'una vez que',
]

const EXCLUSION_CUES = [
  'except', 'excluding', 'exclude', 'excluded', 'exclusion', 'does not apply', 'do not apply', 'other than', 'apart from', 'save for',
  'not include', 'does not include', 'not cover', 'not covered',
  'excepto', 'excepci', 'salvo', 'excluy', 'exclus', 'excluid', 'no aplica', 'no aplican', 'no se aplica', 'distinto de', 'a excepci',
  'no incluye', 'no cubre',
]

const MONTHS_EN = '(?:January|February|March|April|May|June|July|August|September|October|November|December)'
const MONTHS_ES = '(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)'
const DEADLINE_RE = new RegExp(
  [
    `${WORD_START}${NUMBER_WORD}\\s*(?:\\(\\s*\\d+\\s*\\)\\s*)?-?\\s*${TIME_UNIT}${WORD_END}`,
    `${WORD_START}${MONTHS_EN}\\s+\\d{1,2}(?:,?\\s+\\d{4})?`,
    `${WORD_START}\\d{1,2}\\s+de\\s+${MONTHS_ES}(?:\\s+de\\s+\\d{4})?`,
    `(?<!\\d)\\d{4}-\\d{2}-\\d{2}(?!\\d)`,
    `${WORD_START}(?:no later than|not later than|deadline|a m\u00e1s tardar|fecha l\u00edmite|plazo)`,
    // First-hour wording, English and Spanish.
    `${WORD_START}first[\\s-]+(?:\\d+\\s+)?(?:hours?|minutes?)${WORD_END}`,
    `${WORD_START}primera\\s+hora${WORD_END}`,
    `${WORD_START}primer(?:a|as|os)?\\s+(?:\\d+\\s+)?(?:horas?|minutos?)${WORD_END}`,
  ].join('|'),
  'giu',
)

const TOPIC_REGEX: Readonly<Record<'payments' | 'termination' | 'data' | 'disputes' | 'obligations', RegExp>> = {
  payments: cueRegex(TOPIC_CUES.payments),
  termination: cueRegex(TOPIC_CUES.termination),
  data: cueRegex(TOPIC_CUES.data),
  disputes: cueRegex(TOPIC_CUES.disputes),
  obligations: cueRegex(TOPIC_CUES.obligations),
}
// Termination phrases that need context. Plain "close", "continue" or "term" are not cues; each phrase
// below pairs the verb with an account or with a renewal/term object. All gaps are bounded and stay
// inside one sentence. English and Spanish source wording; they add to the word cues above and never replace them.
const W = "(?:[\\w'\u2019-]+\\s+)"
const DET_EN = '(?:(?:your|the|an?|any|its|their|his|her|my|this|such|all|each)\\s+)?'
const DET_ES = '(?:(?:su|sus|la|las|el|los|una|esta|dicha|cualquier|toda|todas|cada|mi|tu|nuestra)\\s+)?'
// Function words never count as a modifier between the closing verb (or noun) and the account, so the
// match cannot bridge to an unrelated later "account".
const STOP_EN =
  '(?:and|or|but|nor|of|in|on|at|by|for|with|from|to|into|than|then|that|which|who|whom|whose|if|when|while|unless|until|because|as|is|are|was|were|be|been|will|shall|may|can|could|would|should|must|might|do|does|did|has|have|had|not|no|we|you|they|it|he|she|i|us|them)'
const STOP_ES =
  '(?:y|e|o|u|pero|ni|de|del|en|a|al|por|para|con|sin|desde|que|quien|si|cuando|mientras|hasta|porque|como|es|son|ser|ha|han|no|se|nos|lo|le|les|yo|tu|el|ella|ellos)'
const GAP_EN = `(?:(?!${STOP_EN}(?![\\w'\u2019-]))[\\w'\u2019-]+\\s+)`
const GAP_ES = `(?:(?!${STOP_ES}(?![\\p{L}'\u2019-]))[\\p{L}'\u2019-]+\\s+)`
const OF_EN = '(?:(?:all|any|each|both|some|one)\\s+of\\s+)?'
// English "account" must be the head of the object: it may be followed only by punctuation, the end of the
// sentence, or a function word, adverb or participle that continues the clause. A following noun means
// "account" is a modifier ("account settings", "account report") and the phrase does not name an account.
const ACCT_HEAD_EN =
  "(?![\\w'\u2019-])(?=\\s*(?:$|[.,;:!?)\"\u201d]|(?:at|on|in|by|for|if|when|whenever|unless|upon|after|before|without|with|within|during|from|to|as|and|or|but|that|which|who|where|while|once|until|under|because|pursuant|per|due|following|effective|immediately|now|then|also|too|so|thereby|therefore|thereafter|hereunder|we|you|they|it|he|she|i|will|shall|may|can|could|would|should|must|might|is|are|was|were|has|have|had|held|opened|created|registered|established|maintained|associated|linked|owned|used|belonging|of|takes|become|becomes|occurs|happens|results|requires|triggers|terminates|ends|applies|follows|comes|begins|starts|constitutes|entitles|releases|does|did)(?![\\w'\u2019-])|[a-z]+ly(?![\\w'\u2019-])))"
// Subject position: "account" followed by auxiliaries or adverbs, then the closing participle.
const AUX_EN =
  "(?:(?:will|shall|may|can|could|would|should|must|might|is|are|was|were|be|been|being|has|have|had|get|gets|also|then|again|[a-z]+ly)\\s+)"
const AUX_ES =
  '(?:(?:ser[\u00e1a]n?|podr[\u00e1a]n?|puede[n]?|debe[n]?|deber[\u00e1a]n?|es|son|ser|sea[n]?|est[\u00e1a]n?|quedar[\u00e1a]n?|se|ha|han|\\p{L}+mente)\\s+)'
const ACCT_CLOSE_END_EN =
  "(?![\\w'\u2019-])(?=\\s*(?:$|[.,;:!?)\"\u201d]|(?:at|on|in|by|for|if|when|whenever|unless|upon|after|before|without|with|within|during|from|to|as|and|or|but|that|which|where|while|once|until|because|pursuant|per|due|following|effective|immediately|now|then|also|too|so|we|you|they|it|he|she|i)(?![\\w'\u2019-])|[a-z]+ly(?![\\w'\u2019-])))"
const ACCOUNT_CLOSURE = [
  `(?:clos(?:e|es|ed|ing)|shut(?:s|ting)?\\s+down|deactivat(?:e|es|ed|ing))\\s+${OF_EN}${DET_EN}${GAP_EN}{0,2}accounts?${ACCT_HEAD_EN}`,
  `(?:closure|deactivation|shutdown)\\s+of\\s+${OF_EN}${DET_EN}${GAP_EN}{0,2}accounts?${ACCT_HEAD_EN}`,
  `accounts?\\s+(?:closure|deactivation|shutdown)`,
  `accounts?\\s+${AUX_EN}{0,3}(?:clos(?:ed|ing)|deactivated|shut\\s+down)`,
  // Subject-first finite intransitive close: "when the account closes", "when accounts close". The next word
  // must continue the clause, so "account close button" (a modifier) does not match.
  `(?:accounts?\\s+${AUX_EN}{0,3}closes|accounts\\s+${AUX_EN}{0,3}close)${ACCT_CLOSE_END_EN}`,
  // Spanish source wording (never translated).
  `(?:cerrar|cerrarse|cerrar[\u00e1a]n?|cerraremos|cerrar\u00e9|cerrado|cerrada|cierra|cierran|cierro|cierre|cerramos|clausur\\p{L}*|desactiv\\p{L}*)\\s+${DET_ES}${GAP_ES}{0,2}cuentas?`,
  `(?:cierre|clausura|desactivaci\u00f3n)\\s+de\\s+${DET_ES}${GAP_ES}{0,2}cuentas?`,
  `cuentas?\\s+${AUX_ES}{0,3}(?:cerrad[ao]s?|cerrarse|clausurad[ao]s?|desactivad[ao]s?)`,
]
// The word before a match shows whether "close" is a verb. After a determiner, a degree word, a copula or
// (for the bare form) a preposition it is an adjective or noun ("a close account of events").
const CLOSURE_NOMINAL_BEFORE =
  /(?:^|[\s(])(?:the|an?|this|that|these|those|its|their|his|her|my|our|your|very|too|so|more|most|less|quite|rather|fairly|extremely|how|seem|seems|seemed|remain|remains|remained|stay|stays|stayed|become|becomes|became)\s+$/iu
const CLOSURE_ADJ_BEFORE_BASE =
  /(?:^|[\s(])(?:of|in|for|with|by|at|from|on|into|as|is|are|was|were|be|been|being|get|gets|got)\s+$/iu
// Context that makes an account-closure phrase non-operative. Checked per match, inside its own
// sentence only; the matched literal itself is never altered.
const CLOSURE_NEGATED_BEFORE =
  /(?:\b(?:not|never|no longer|cannot|without|instead of|rather than)|n['\u2019]t)\s+(?:(?:be|been|being|automatically|immediately|necessarily|ever|to|will|shall|have|has|required|obliged|permitted|entitled|able)\s+){0,3}$|(?<![\p{L}])(?:no|nunca|jam[a\u00e1]s|sin)\s+(?:(?:se|ser[a\u00e1]n?|podr[a\u00e1]n?|podremos|vamos\s+a|va\s+a|es|est[a\u00e1]|ha\s+de|autom[a\u00e1]ticamente|inmediatamente)\s+){0,3}$/iu
const CLOSURE_NEGATED_INSIDE = /(?<![\p{L}])(?:not|never|no|nunca|jam[a\u00e1]s)(?![\p{L}])|n['\u2019]t/iu
const CLOSURE_TEMPORARY = /temporar|provisional|\bbriefly\b|\bon hold\b|temporal/iu
const CLOSURE_REMAINS_OPEN =
  /^[^.;:!?\n]{0,40}?(?:\b(?:remain|remains|remained|stay|stays|kept?|continues?)\s+(?:\w+\s+){0,2}open\b|\bpermanec\p{L}*\s+(?:\p{L}+\s+){0,2}abiert\p{L}*|\bsegu\p{L}*\s+(?:\p{L}+\s+){0,2}abiert\p{L}*|\bcontin\p{L}*\s+(?:\p{L}+\s+){0,2}abiert\p{L}*)/iu
const CLOSURE_NOT_ACCOUNT_ACT =
  /\bclos(?:e|es|ed|ing)\s+(?:\w+\s+){0,2}?(?:window|windows|hours?|times?|dates?|balances?|statements?|periods?|costs?|ceremony|bell|prices?|entries)\b|\b(?:clos(?:e|es|ed|ing)|closure)\s+(?:\w+\s+){0,2}?(?:office|offices|branch|branches|premises|building|buildings|facility|facilities|showroom|counter|desk|site|location)s?\b|\b(?:ventanas?|horarios?|horas?|fechas?)\s+de\s+cierre\b|\b(?:cerrar|cierre|cerrad[ao])\s+(?:\p{L}+\s+){0,2}?(?:oficinas?|sucursal(?:es)?|instalaciones|edificio|local|establecimiento)\b/iu
const CLOSURE_WINDOW_BEFORE = /(?:ventanas?|horarios?|horas?|fechas?|windows?|hours|times?)\s+de\s+$/iu
const CLOSURE_NOUN_AFTER =
  /^\s*(?:windows?|hours?|times?|dates?|periods?|deadlines?|offices?|branch(?:es)?|desks?|counters?|departments?|managers?|centers?|centres?|ventanas?|horarios?|fechas?|oficinas?|sucursal(?:es)?)(?![\p{L}])/iu

/** Account-closure matches that are operative: the account itself is closed, by whoever closes it, conditionally or not. */
function accountClosureMatches(text: string): string[] {
  const out: string[] = []
  for (const sen of sentencesOf(text)) {
    for (const m of sen.text.matchAll(ACCOUNT_CLOSURE_RE)) {
      const at = m.index ?? 0
      const end = at + m[0].length
      const clauseBefore = sen.text.slice(Math.max(0, at - 60), at).replace(/^[\s\S]*[;:,(]\s*/u, '')
      const near = sen.text.slice(Math.max(0, at - 60), at) + m[0] + sen.text.slice(end, end + 40)
      if (CLOSURE_NEGATED_BEFORE.test(clauseBefore)) continue
      if (CLOSURE_NEGATED_INSIDE.test(m[0])) continue
      if (CLOSURE_TEMPORARY.test(near)) continue
      if (CLOSURE_NOT_ACCOUNT_ACT.test(m[0]) || CLOSURE_WINDOW_BEFORE.test(sen.text.slice(0, at))) continue
      const before = sen.text.slice(0, at)
      if (/^(?:clos(?!ure)|shut|deactivat(?!ion))/iu.test(m[0])) {
        if (CLOSURE_NOMINAL_BEFORE.test(before)) continue
        if (/^close(?![\p{L}])/iu.test(m[0]) && CLOSURE_ADJ_BEFORE_BASE.test(before)) continue
        if (/^closed(?![\p{L}])/iu.test(m[0]) && CLOSURE_ADJ_BEFORE_BASE.test(before)) continue
      }
      const after = sen.text.slice(end)
      if (CLOSURE_NOUN_AFTER.test(after) || CLOSURE_REMAINS_OPEN.test(after)) continue
      out.push(m[0])
    }
  }
  return out
}
const NEG_AUX = `(?:(?:will|shall|does|do|may|can|is|are|would)\\s+not|won['\u2019]t|doesn['\u2019]t|don['\u2019]t|never)`
const CONTRACT_NOUN = `(?:agreement|contract|term|terms|subscription|license|licence|membership|plan|period)`
// "extend" counts only with a contract/term object (up to two modifier words allowed before the noun).
const EXTEND_OBJECT = `(?:(?:the|this|your|our|its|their|that|such|any|an?)\\s+)?${W}{0,2}${CONTRACT_NOUN}\\b`
const NON_RENEWAL = [
  `${NEG_AUX}\\s+(?:be\\s+)?(?:automatically\\s+)?renew(?:s|ed|ing)?`,
  `${NEG_AUX}\\s+(?:automatically\\s+)?extend(?:s|ed)?\\s+${EXTEND_OBJECT}`,
  `(?<=\\b${CONTRACT_NOUN}\\b[^.;!?\\n]{0,60})${NEG_AUX}\\s+be\\s+(?:automatically\\s+)?extended`,
  `non-?renew\\w*`,
  `no\\s+(?:automatic\\s+)?(?:renewal|auto-?renew\\w*)`,
  `without\\s+(?:any\\s+)?(?:automatic\\s+)?renewal`,
  `not\\s+(?:subject\\s+to|eligible\\s+for)\\s+(?:automatic\\s+)?renewal`,
  `(?:decline|declines|declined)\\s+to\\s+renew\\w*`,
  `(?:elect|elects|elected|choose|chooses|chose)\\s+not\\s+to\\s+renew\\w*`,
  `not\\s+to\\s+renew\\w*`,
  `not\\s+to\\s+extend\\s+${EXTEND_OBJECT}`,
]
const AUTO_CONTINUATION = [
  `automatic(?:ally)?\\s+(?:renew\\w*|roll(?:s|ed)?\\s+over)`,
  `automatic\\s+(?:renewal|(?:term\\s+)?extension)`,
  `auto-?renew\\w*`,
  `(?:renew|extend|continu|roll|carr(?:y|ies|ied)|run)\\w*\\s+(?:automatically\\s+)?(?:(?:over|on)\\s+)?(?:(?:for|into|to|onto)\\s+)(?:an?\\s+|the\\s+)?(?:(?:additional|successive|subsequent|further|another|next|new|consecutive|renewal|following)\\s+)${W}?(?:terms?|periods?|cycles?)`,
  // "rolls over for one additional calendar month": a counted time unit is a next period only for a renew/roll-over verb.
  `(?:renew|roll(?:s|ed|ing)?\\s+over|automatically\\s+(?:continu|extend)\\w*)\\w*\\s+(?:automatically\\s+)?(?:for|into|to)\\s+(?:(?:an?|the|one|two|three|\\d+)\\s+)?(?:additional|successive|subsequent|further|another|next|new|consecutive|following)\\s+${W}?(?:months?|weeks?|years?|quarters?|days?)(?![\\w'\u2019-])`,
  `(?:absent|in\\s+the\\s+absence\\s+of|failing|if\\s+no)\\s+(?:\\p{L}+\\s+){0,3}?notice\\b[^.;!?\\n]{0,100}?\\b(?:continu\\w+|roll\\w*|extend\\w*|renew\\w*|carr(?:y|ies|ied)\\s+over)[^.;!?\\n]{0,60}\\b(?:terms?|periods?|cycles?)\\b`,
  `(?:automatically|continu\\w+|extend\\w*|roll\\w*)[^.;!?\\n]{0,60}\\b(?:terms?|periods?)\\b[^.;!?\\n]{0,100}\\bunless\\b[^.;!?\\n]{0,60}\\bnotice\\b`,
  `\\bunless\\b[^.;!?\\n]{0,80}\\bnotice\\b[^.;!?\\n]{0,80}\\b(?:automatically|continu\\w+|renew\\w*|extend\\w*)[^.;!?\\n]{0,40}\\b(?:terms?|periods?)\\b`,
]
// Direct operative notice that ends the current agreement: "end this agreement by giving 30 days written notice".
const END_AGREEMENT = `(?:end|cease|conclude|dissolve)\\s+${DET_EN}${GAP_EN}{0,2}(?:agreement|contract|subscription|membership|licen[sc]e|plan|service)(?![\\w'\u2019-])`
const END_NOTICE_RE = /(?<![\p{L}\p{N}])(?:notice|notif\p{L}*|written\s+request)(?![\p{L}\p{N}])/iu
const flat = (parts: readonly string[]): RegExp => new RegExp(`${WORD_START}(?:${parts.join('|')})`, 'giu')
const ACCOUNT_CLOSURE_RE = flat(ACCOUNT_CLOSURE)
const END_AGREEMENT_RE = flat([END_AGREEMENT])
const NON_RENEWAL_RE = flat(NON_RENEWAL)
const AUTO_CONTINUATION_RE = flat(AUTO_CONTINUATION)

/** Operative notice that ends the current agreement (not a renewal): the verb-object phrase, with a notice in its sentence. */
function endAgreementMatches(sentences: readonly { text: string }[]): string[] {
  const out: string[] = []
  for (const sen of sentences) {
    if (!END_NOTICE_RE.test(sen.text)) continue
    for (const m of sen.text.matchAll(END_AGREEMENT_RE)) {
      const at = m.index ?? 0
      const clauseBefore = sen.text.slice(Math.max(0, at - 60), at).replace(/^[\s\S]*[;:,(]\s*/u, '')
      if (CLOSURE_NEGATED_BEFORE.test(clauseBefore)) continue
      if (isIllustrativeRenewalLabel(sen.text, at, at + m[0].length)) continue
      out.push(m[0])
    }
  }
  return out
}

/**
 * Renewal-related Termination evidence of a passage. Non-renewal wording, preventive renewal notices and
 * alternate notice deadlines count. Automatic-continuation wording counts unless its sentence only
 * announces a coming renewal or a price/fee change (a reminder is not a termination act).
 */
function renewalMatches(sentences: readonly { text: string }[], previous: readonly { text: string }[]): string[] {
  const out: string[] = []
  for (const sen of sentences) {
    for (const m of sen.text.matchAll(NON_RENEWAL_RE)) {
      const at = m.index ?? 0
      if (!isIllustrativeRenewalLabel(sen.text, at, at + m[0].length)) out.push(m[0])
    }
    if (!isRenewalAnnouncementOnly(sen.text)) out.push(...matches(AUTO_CONTINUATION_RE, sen.text))
  }
  out.push(...renewalNoticeEvidence(sentences, previous).map((e) => e.literal))
  return out
}

/**
 * Payment evidence: money or financial-event words and currency amounts, as exact source literals.
 * Renewal and subscription words are not in the payment vocabulary, so they never qualify alone.
 */
function paymentMatches(text: string): string[] {
  return [...matches(TOPIC_REGEX.payments, text), ...amountLiterals(text).map((a) => a.text)]
}

const CONDITION_RE = cueRegex(CONDITION_CUES)
const EXCLUSION_RE = cueRegex(EXCLUSION_CUES)

function matches(re: RegExp, text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(re)) out.push(m[0])
  return out
}

function hasMatch(re: RegExp, text: string): boolean {
  re.lastIndex = 0
  const found = re.test(text)
  re.lastIndex = 0
  return found
}

function distinctLower(words: readonly string[], max: number): string[] {
  const seen: string[] = []
  for (const w of words) {
    const k = w.toLowerCase().replace(/\s+/g, ' ')
    if (!seen.includes(k)) seen.push(k)
    if (seen.length >= max) break
  }
  return seen
}

// ─── Sentences ───────────────────────────────────────────────────────────────

const SENTENCE_BOUNDARY = /[.!?]+["\u201d')\]]*\s+(?=[\p{Lu}\p{N}\u00bf\u00a1"\u201c(])|\n+/gu

/** Split a passage into sentences, each an exact slice with its offsets. Pure structural split. */
export function sentencesOf(text: string): { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string }[] = []
  let from = 0
  const push = (a: number, b: number): void => {
    let s = a
    let e = b
    while (s < e && /\s/.test(text[s])) s += 1
    while (e > s && /\s/.test(text[e - 1])) e -= 1
    if (e > s) out.push({ start: s, end: e, text: text.slice(s, e) })
  }
  for (const m of text.matchAll(SENTENCE_BOUNDARY)) {
    const idx = m.index ?? 0
    push(from, idx + m[0].length)
    from = idx + m[0].length
  }
  push(from, text.length)
  return out
}

function marksOf(sentence: string, hasClock: boolean, override: { noticePeriod: boolean } | null): SentenceMark[] {
  const marks: SentenceMark[] = []
  if (hasMatch(CONDITION_RE, sentence)) marks.push('condition')
  if (hasMatch(EXCLUSION_RE, sentence)) marks.push('exclusion')
  if (hasClock || hasMatch(DEADLINE_RE, sentence) || override?.noticePeriod === true) marks.push('deadline')
  if (override !== null) marks.push('override')
  return marks
}

// ─── Build ───────────────────────────────────────────────────────────────────

const visibleLength = (s: string): number => s.replace(/\s+/g, '').length

function analyse(
  source: LocalReadSource,
  span: { start: number; end: number; text: string },
  number: number,
  total: number,
  wholeSource: boolean,
  previousText: string | null = null,
): LocalReadPassage {
  const text = span.text
  const sentences = sentencesOf(text)
  // Only the immediately preceding paragraph of the same source informs the standard notice deadline.
  // Evidence is read from the text without explicit illustrations (offsets are unchanged), so an example, a
  // training scenario or a sample declared to have no contractual effect yields no Termination, Exception or
  // deadline. Each sentence keeps its position; a masked part is blanked.
  const termText = maskIllustrations(text, sentences)
  const operativeOf = <T extends { start: number; end: number; text: string }>(list: readonly T[], from: string, whole: string): { start: number; end: number; text: string }[] =>
    from === whole ? [...list] : list.map((x) => ({ start: x.start, end: x.end, text: from.slice(x.start, x.end) }))
  const termSentences = operativeOf(sentences, termText, text)
  const previousFull = previousText === null ? [] : sentencesOf(previousText)
  const previousMasked = previousText === null ? '' : maskIllustrations(previousText, previousFull)
  const previous = operativeOf(previousFull, previousMasked, previousText ?? '')
  const clausesBySentence = termSentences.map((sen) => splitClauses(sen))
  const topics = new Set<LocalReadTopic>()
  const matched: Partial<Record<LocalReadTopic, readonly string[]>> = {}
  for (const topic of ['payments', 'termination', 'data', 'disputes', 'obligations'] as const) {
    const found =
      topic === 'payments'
        ? paymentMatches(termText)
        : topic === 'termination'
          ? [...matches(TOPIC_REGEX.termination, termText), ...renewalMatches(termSentences, previous), ...endAgreementMatches(termSentences), ...accountClosureMatches(termText)]
          : topic === 'data'
            ? dataMatches(text)
            : matches(TOPIC_REGEX[topic], topic === 'obligations' ? termText : text)
    if (found.length > 0) {
      topics.add(topic)
      matched[topic] = distinctLower(found, 6)
    }
  }
  const clocks = findClockRanges(termText)
  const marked: LocalReadSentence[] = []
  const overrideWords: string[] = []
  // An alternate renewal-notice deadline that is scoped (names who it covers or points to the general rule)
  // is also an Exception, even when the clause-level override pathways did not fire on their own.
  const alternates = renewalNoticeEvidence(termSentences, previous).filter((e) => e.kind === 'alternate-deadline')
  const previousRules = ordinaryNoticeRules(previous)
  termSentences.forEach((s, i) => {
    if (s.text.trim() === '') return
    const hasClock = clocks.some((c) => c.start >= s.start && c.end <= s.end)
    // Scoped override evidence is read inside each clause on its own; no other clause is consulted.
    const found = clausesBySentence[i].flatMap((c) => {
      const e = overrideEvidence(c.text)
      return e === null ? [] : [{ e, base: c.start }]
    })
    const wording = found.flatMap(({ e, base }) =>
      e.wording.map((w) => ({ start: base + w.start, end: base + w.end, text: w.text })),
    )
    if (found.length === 0) {
      // A scoped subject counts only when the alternative is tied to a rule that precedes it in this document.
      const scopedSubject = hasRestrictedSubject(s.text)
      for (const a of alternates.filter((x) => x.sentence === i && (hasScopeOrGeneralRule(s.text) || (scopedSubject && x.anchored === true)))) wording.push({ start: s.start + a.start, end: s.start + a.end, text: a.literal })
    }
    // A scoped shorter notice deadline that replaces an ordinary one (same notice term, or explicit substitution
    // wording) is an Exception on its own; it says nothing about renewal or Termination.
    if (found.length === 0 && wording.length === 0) {
      const r = scopedNoticeReplacement(s.text, [...previousRules, ...ordinaryNoticeRules(termSentences.slice(0, i))])
      if (r !== null) wording.push({ start: s.start + r.start, end: s.start + r.end, text: r.literal })
    }
    for (const w of wording) overrideWords.push(w.text)
    const override = wording.length > 0 ? { noticePeriod: found.length === 0 || found.some(({ e }) => e.noticePeriod) } : null
    const marks = marksOf(s.text, hasClock, override)
    if (marks.length > 0) marked.push({ start: s.start, end: s.end, text: sentences[i].text, marks, ...(wording.length > 0 ? { overrideWording: wording } : {}) })
  })
  if (marked.some((s) => s.marks.includes('deadline'))) {
    topics.add('deadlines')
    matched.deadlines = distinctLower([...matches(DEADLINE_RE, termText), ...clocks.map((c) => c.literal)], 6)
  }
  if (marked.some((s) => s.marks.includes('condition') || s.marks.includes('exclusion') || s.marks.includes('override'))) {
    topics.add('exceptions')
    matched.exceptions = distinctLower([...matches(CONDITION_RE, termText), ...matches(EXCLUSION_RE, termText), ...overrideWords], 6)
  }
  const version = source.version !== '' ? source.version : source.fingerprint
  return {
    key: `${source.id}#${number}`,
    docId: source.id,
    docTitle: source.title,
    version,
    versionIsFingerprint: source.version === '' && source.fingerprint !== '',
    number,
    total,
    start: span.start,
    end: span.end,
    text,
    topics: LOCAL_READ_TOPICS.filter((t) => topics.has(t)),
    matched,
    marked,
    wholeSource,
  }
}

/**
 * Build the local first read of the given included sources (in the given order). Pure.
 * Each source's `text` must be the canonical text (CRLF/CR already normalised to LF).
 */
export function buildLocalRead(sources: readonly LocalReadSource[]): LocalRead {
  const documents: LocalReadDocument[] = []
  const all: LocalReadPassage[] = []

  for (const source of sources) {
    // Long uninterrupted paragraphs stay whole: a structural 4000-unit split could detach a sentence
    // or clock range from its context. (The original single-document reader still uses the default.)
    const spans = segmentParagraphs(source.text, { keepLongParagraphs: true })
    const covered = spans.reduce((n, s) => n + visibleLength(s.text), 0)
    const visible = visibleLength(source.text)
    const versionLabel = source.version !== '' ? source.version : source.fingerprint
    const versionIsFingerprint = source.version === '' && source.fingerprint !== ''

    let passages: LocalReadPassage[]
    let wholeSource = false
    if (visible === 0) {
      passages = []
    } else if (spans.length === 0 || covered !== visible) {
      // Segmentation did not account for all visible text: never drop any of it. Show the whole source.
      wholeSource = true
      passages = [analyse(source, { start: 0, end: source.text.length, text: source.text }, 1, 1, true)]
    } else {
      passages = spans.map((s, i) => analyse(source, s, i + 1, spans.length, false, i > 0 ? spans[i - 1].text : null))
    }
    for (const p of passages) all.push(p)
    const withTopic = passages.filter((p) => p.topics.length > 0).length
    documents.push({
      id: source.id,
      title: source.title,
      version: versionLabel,
      versionIsFingerprint,
      paragraphs: passages.length,
      withTopic,
      unclassified: passages.length - withTopic,
      empty: passages.length === 0,
      wholeSource,
    })
  }

  const groups: LocalReadGroup[] = LOCAL_READ_TOPICS.map((topic) => ({
    topic,
    passages: all.filter((p) => p.topics.includes(topic)),
  }))
  groups.push({ topic: 'unclassified', passages: all.filter((p) => p.topics.length === 0) })

  return { scope: 'local-clause-discovery', documents, groups, passages: all, passageCount: all.length }
}
