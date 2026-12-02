/**
 * source-cue-locale.ts — ES/EN labels for the example case file ("investigation desk") and the citation
 * margin tab. Interface wording only. Contract text, quotes, model output, versions and hashes are never
 * passed through this catalog and are never translated.
 *
 * Wording rule: nothing here states or implies a legal conclusion, a severity or a verdict.
 */

import type { Lang } from './locale'

const ES = {
  'entry.openDesk': 'Abrir el expediente de ejemplo',
  'desk.aria': 'Expediente de ejemplo Lantern Vault',
  'desk.title': 'Lantern Vault: expediente de ejemplo',
  'desk.editorial.label': 'Caso ficticio · Informe guardado',
  'desk.editorial.body': 'Introducción del equipo.',
  'desk.question.heading': 'La pregunta',
  'desk.finding.heading': 'Hallazgo del modelo',
  'desk.finding.badge': 'Salida archivada del modelo',
  'desk.finding.note':
    'Es la lectura de un modelo de IA, no una conclusión jurídica. Un pasaje localizado solo indica dónde está ese texto.',
  'desk.passages.heading': 'Los pasajes de 20 y 45 días',
  'desk.passages.note': 'Son las frases del contrato en las que se apoya el hallazgo. Cada una indica su fuente y su versión.',
  'desk.passages.other': 'Otros pasajes que cita el hallazgo',
  'desk.viewSource': 'Ver fuente',
  'desk.unlocated': 'No se pudo comprobar la posición de este pasaje en el texto guardado.',
  'desk.source.region': 'Texto de la fuente: {title}',
  'desk.details': 'Identificadores y detalles técnicos',
  'desk.details.note': 'Las identidades completas y el resto del informe están en el informe completo.',
  'desk.fullReport': 'Abrir el informe completo e imprimible',
  'desk.fullReport.tab': '(se abre en otra pestaña)',
  'desk.home': 'Volver al inicio',
  'desk.loading': 'Cargando el informe guardado…',
  'desk.error':
    'No se pudo leer el informe guardado en este navegador. Puedes abrir el informe completo.',
  'tab.label': 'Marca de margen de la cita',
  'tab.cited': 'Citado aquí',
  'tab.source': 'Fuente',
  'tab.version': 'versión',
  'tab.position': 'posición UTF-16 {start}–{end}',
  'tab.role.support': 'Respalda el hallazgo',
  'tab.role.counter': 'Lo matiza o se le opone',
  'tab.back': 'Volver al hallazgo',
} as const

export type CueKey = keyof typeof ES

const EN: Record<CueKey, string> = {
  'entry.openDesk': 'Open the example case file',
  'desk.aria': 'Lantern Vault example case file',
  'desk.title': 'Lantern Vault: example case file',
  'desk.editorial.label': 'Fictional case · Saved report',
  'desk.editorial.body': 'Introduction by the team.',
  'desk.question.heading': 'The question',
  'desk.finding.heading': 'Model finding',
  'desk.finding.badge': 'Archived model output',
  'desk.finding.note':
    "This is an AI model's reading, not a legal conclusion. A located passage only shows where that text is.",
  'desk.passages.heading': 'The 20-day and 45-day passages',
  'desk.passages.note': 'These are the contract sentences the finding relies on. Each shows its source and version.',
  'desk.passages.other': 'Other passages the finding cites',
  'desk.viewSource': 'View source',
  'desk.unlocated': 'The position of this passage could not be checked against the saved text.',
  'desk.source.region': 'Source text: {title}',
  'desk.details': 'Identifiers and technical details',
  'desk.details.note': 'The full identities and the rest of the report are in the full report.',
  'desk.fullReport': 'Open the full printable report',
  'desk.fullReport.tab': '(opens in a new tab)',
  'desk.home': 'Back to home',
  'desk.loading': 'Loading the saved report…',
  'desk.error': 'The saved report could not be read in this browser. You can open the full report.',
  'tab.label': 'Citation margin tab',
  'tab.cited': 'Cited here',
  'tab.source': 'Source',
  'tab.version': 'version',
  'tab.position': 'UTF-16 position {start}–{end}',
  'tab.role.support': 'Supports the finding',
  'tab.role.counter': 'Qualifies or counters it',
  'tab.back': 'Back to the finding',
}

export function cue(lang: Lang, key: CueKey, params?: Record<string, string | number>): string {
  const raw: string = lang === 'en' ? EN[key] : ES[key]
  if (params === undefined) return raw
  return raw.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m))
}

export const CUE_KEYS = Object.keys(ES) as CueKey[]
