/**
 * open-questions-locale.ts — interface wording of "The room that stays dark". English only: the reader
 * has no language choice. Quoted contract text, titles and versions never pass through this catalog.
 */

const M = {
  'oq.heading': 'The room that stays dark',
  'oq.door': 'Open questions',
  'oq.doorAria': 'Open questions: go to the dark room',
  'oq.intro': 'Questions the sources leave open. Each one names the passage it comes from and can be copied to ask someone.',
  'oq.scope': 'Scope: the sources included in this read, English wording only. The automatic check looks for a fee that is charged with no amount, rate, schedule or formula in any included source. It does not search for missing terms in general, and it does not say that nothing exists outside these sources.',
  'oq.examined': 'Sources examined',
  'oq.examined.item': '{paragraphs} paragraphs',
  'oq.examined.none': 'No source was examined.',
  'oq.unreadable': 'No readable text was extracted from these sources, so nothing in them was examined. This is a failed extraction, not an empty answer:',
  'oq.failed.all': 'Nothing could be read from the included sources, so no question was checked. Add a TXT or a PDF with selectable text and run the read again.',
  'oq.limited': 'The check reached its limit. Some questions may be missing.',
  'oq.auto.heading': 'Found by the local check',
  'oq.auto.none': 'The local check found no fee charged without an amount, rate, schedule or formula. That does not mean nothing is open. Write your own question below.',
  'oq.reader.heading': 'Your questions',
  'oq.reader.none': 'You have not added a question.',
  'oq.item': 'Question {n}',
  'oq.question': 'Question',
  'oq.state.none-found': 'We didn’t find an explicit answer in these sources.',
  'oq.state.none-found.note': 'Checked: the included sources were searched for an amount, rate, schedule or formula tied to this fee. A source you did not include could still answer it.',
  'oq.state.unchecked': 'Not checked',
  'oq.state.unchecked.note': 'You wrote this question. Nothing was searched and nothing was answered.',
  'oq.role.trigger': 'The passage that raises it',
  'oq.role.asked': 'The passage you asked about',
  'oq.role.related': 'Another passage that names it',
  'oq.cite': 'Citation',
  'oq.cite.line': '{title}, paragraph {number} of {total}, characters {start}–{end}',
  'oq.copy': 'Copy question',
  'oq.copy.aria': 'Copy question {n} with its sources and quoted passage',
  'oq.copy.done': 'Copied question {n}.',
  'oq.copy.fail': 'Copying was not possible here. Select the question text and copy it yourself.',
  'oq.form.heading': 'Write a question about a passage',
  'oq.form.passage': 'Passage',
  'oq.form.question': 'Your question',
  'oq.form.hint': 'Up to {max} characters. It stays in this page only. It is not searched or answered.',
  'oq.form.add': 'Add question',
  'oq.form.need': 'Choose a passage and write a question first.',
  'oq.form.added': 'Question added. It is marked Not checked.',
  'oq.form.noPassages': 'There is no readable passage to ask about.',
  'oq.remove': 'Remove question',
  'oq.remove.aria': 'Remove question {n}',
  'oq.removed': 'Question removed.',
  'oq.review.status.completed': 'Assisted review finished. These questions come from its retained records.',
  'oq.review.status.incomplete': 'Assisted review did not finish ({state}). The questions below may be incomplete, and a missing question is not an answer.',
  'oq.review.status.failed': 'Assisted review failed ({state}). Nothing below is a complete list of what is open.',
  'oq.review.sources': 'Sources the review received',
  'oq.review.copy': 'Copy question',
  'oq.review.copy.aria': 'Copy this review question',
} as const

export type OqKey = keyof typeof M

export function oq(key: OqKey, params?: Readonly<Record<string, string | number>>): string {
  const template: string = M[key]
  return params === undefined ? template : template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole))
}
