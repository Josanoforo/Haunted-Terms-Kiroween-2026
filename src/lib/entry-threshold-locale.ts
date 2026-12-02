/**
 * Short product copy for the redesigned entry threshold (es/en). Only strings that did not already
 * exist in the catalogs live here. None of them touches contract text, hashes, spans or evidence.
 * Privacy wording: opening or choosing sends nothing; the external AI provider receives text only when
 * the user starts the AI review. Local reading and the archived example make no provider request.
 */
import type { Lang } from './locale'

const COPY = {
  es: {
    kicker: 'Lector de contratos bilingüe',
    sendNote: 'Elegir documentos no envía nada. Solo al iniciar la revisión se envían a un proveedor de IA externo.',
    localLine: 'Se ejecuta en este dispositivo, sin proveedor de IA.',
    doorsAria: 'Otras formas de empezar',
    factsSummary: 'Qué hace cada camino',
    localTag: 'Sin enviar nada',
    exampleTag: 'Informe guardado · leído antes con IA',
    exampleLine: 'Explora un contrato ficticio y sigue cada hallazgo hasta su cláusula.',
    exampleBtn: 'Explorar Lantern Vault',
    exampleResult: 'Resultado de esa lectura',
  },
  en: {
    kicker: 'Bilingual contract reader',
    sendNote: 'Choosing documents sends nothing. They go to an external AI provider only when you start the review.',
    localLine: 'Runs on this device, with no AI provider.',
    doorsAria: 'Other ways to start',
    factsSummary: 'What each path does',
    localTag: 'Nothing is sent',
    exampleTag: 'Saved report · read earlier with AI',
    exampleLine: 'Explore a fictional contract and follow each finding to its clause.',
    exampleBtn: 'Explore Lantern Vault',
    exampleResult: 'Result of that read',
  },
} as const

/**
 * Threshold wording for gateway pages with no AI review: 'off' (local-only page: no save, no server copy)
 * and 'private' (opt-in private save on this server). Neither contacts an AI provider. Pages without a
 * gateway configuration, and assisted-review pages, never use these strings.
 */
const MODE_COPY = {
  off: {
    es: {
      sendNote: 'Elegir documentos no envía nada. Esta página lee en este navegador; no guarda copias en un servidor ni inicia revisiones con IA.',
      dossierBody: 'Agrega uno o varios documentos propios (texto pegado, .txt o PDF con texto) y, si quieres, un contexto aparte. La lectura local ocurre en este navegador. Esta página no guarda copias en un servidor ni ofrece revisión con IA.',
      legacyLead: 'Ruta alternativa para un solo documento. Pegar o abrir un archivo aquí solo lo muestra en este navegador; no se envía nada y esta página no ofrece análisis con IA.',
      onboardingBody: 'Esta página lee el texto que cargues con reglas que corren en este navegador y muestra las citas exactas. No revisa documentos que no cargues, no dice qué ley aplica a tu caso y no es asesoría legal. No se envía nada.',
      note: 'Tu contrato se guarda solo en este navegador de este dispositivo (en el almacenamiento local del sitio); no se sincroniza entre navegadores ni dispositivos. No se envía nada a un servidor ni a un proveedor de IA.',
    },
    en: {
      sendNote: 'Choosing documents sends nothing. This page reads in this browser; it keeps no copy on a server and starts no AI review.',
      dossierBody: 'Add one or several documents of your own (pasted text, .txt or text PDF) and, if you want, a separate context. The local read happens in this browser. This page keeps no copy on a server and offers no AI review.',
      legacyLead: 'Alternative path for a single document. Pasting or opening a file here only displays it in this browser; nothing is sent, and this page offers no AI analysis.',
      onboardingBody: 'This page reads the text you load with rules that run in this browser and shows the exact quotes. It does not review documents you don’t load, does not say which law applies to you, and is not legal advice. Nothing is sent.',
      note: 'Your contract is saved only in this browser on this device (the site’s local storage); it does not sync across browsers or devices. Nothing is sent to a server or to an AI provider.',
    },
  },
  private: {
    es: {
      legacyLead: 'Ruta alternativa para un solo documento. Pegar o abrir un archivo aquí solo lo muestra en este navegador; no se envía nada. Este servidor guarda una copia solo si pulsas «Guardar expediente privado» en la ruta del expediente. No se usa ningún proveedor externo de IA.',
      onboardingBody: 'Esta página lee el texto que cargues con reglas que corren en este navegador y muestra las citas exactas. No revisa documentos que no cargues, no dice qué ley aplica a tu caso y no es asesoría legal. No se usa ningún proveedor externo de IA.',
      note: 'Tu contrato se guarda solo en este navegador de este dispositivo (en el almacenamiento local del sitio); no se sincroniza entre navegadores ni dispositivos. No se envía nada al importar. Solo «Guardar expediente privado» envía una copia a este servidor; no se usa ningún proveedor externo de IA.',
    },
    en: {
      legacyLead: 'Alternative path for a single document. Pasting or opening a file here only displays it in this browser; nothing is sent. This server keeps a copy only if you press "Save private dossier" in the dossier path. No external AI provider is used.',
      onboardingBody: 'This page reads the text you load with rules that run in this browser and shows the exact quotes. It does not review documents you don’t load, does not say which law applies to you, and is not legal advice. No external AI provider is used.',
      note: 'Your contract is saved only in this browser on this device (the site’s local storage); it does not sync across browsers or devices. Nothing is sent on import. Only "Save private dossier" sends a copy to this server; no external AI provider is used.',
    },
  },
} as const

export type ThresholdMode = keyof typeof MODE_COPY
export type ThresholdModeKey = keyof typeof MODE_COPY.off.en | keyof typeof MODE_COPY.private.en

/** Mode-specific wording; undefined when the mode has no override for the key (caller falls back). */
export function thMode(lang: Lang, mode: ThresholdMode, key: ThresholdModeKey): string | undefined {
  const c = (lang === 'en' ? MODE_COPY[mode].en : MODE_COPY[mode].es) as Record<string, string>
  return c[key]
}

export type ThresholdKey = keyof typeof COPY.es

export function th(lang: Lang, key: ThresholdKey): string {
  return (lang === 'en' ? COPY.en : COPY.es)[key]
}
