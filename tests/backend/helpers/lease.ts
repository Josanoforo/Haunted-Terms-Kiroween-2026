// Synthetic lease + recall addendum shared by the offline backend tests. No real contract text.
import { createDossier } from '../../../backend/source-dossier.mjs'

export const LEASE = [
  'The renter pays a 52 euro annual service fee on the first day of each renewed term.',
  'Only renters assigned a recalled unit may request a one-time waiver of the service fee.',
  'The workshop must have received the returned unit no later than 14 days before the new term begins.',
  'A request that arrives after that deadline does not waive the service fee.',
  'A 9 euro courtesy credit is a separate benefit and does not cancel an outstanding service fee.',
].join('\n')
export const ADDENDUM = [
  'The waiver request must state the workshop recall code and be sent by email.',
  'A pending recall code is enough to book temporary storage but is not enough for the waiver.',
  'The addendum does not say how to get a recall code or which email address receives requests.',
].join('\n')

export const dossier = createDossier({
  documents: [
    { id: 'src-1', title: 'Rental lease', text: LEASE, version: 'v1' },
    { id: 'src-2', title: 'Recall addendum', text: ADDENDUM, version: 'v1' },
  ],
})
export const [DOC1, DOC2] = dossier.documents
export const L = (documentId: string, literal: string) => ({ documentId, literal }) // compact locator
export const FEE = L('src-1', 'The renter pays a 52 euro annual service fee on the first day of each renewed term.')
export const WAIVER = L('src-1', 'Only renters assigned a recalled unit may request a one-time waiver of the service fee.')
export const DEADLINE = L('src-1', 'The workshop must have received the returned unit no later than 14 days before the new term begins.')
export const LATE = L('src-1', 'A request that arrives after that deadline does not waive the service fee.')
export const CREDIT = L('src-1', 'A 9 euro courtesy credit is a separate benefit and does not cancel an outstanding service fee.')
export const CODE = L('src-2', 'The waiver request must state the workshop recall code and be sent by email.')
export const PENDING = L('src-2', 'A pending recall code is enough to book temporary storage but is not enough for the waiver.')
export const SILENT = L('src-2', 'The addendum does not say how to get a recall code or which email address receives requests.')
