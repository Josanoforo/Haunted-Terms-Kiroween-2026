/**
 * private-dossier-locale.ts — K15 private dossier mode: bilingual (es/en) labels for the "Save private dossier"
 * action and the private dossier screen. Every key carries BOTH languages in one entry. Neutral Mexican
 * Spanish with "tú". Contract text, titles, versions, ids and hashes are never passed through here.
 *
 * Accuracy of the disclosure matters more than brevity: the copy says what the server keeps, for whom, for how
 * long, that no external AI provider is used, and that this version has no delete action.
 */

import type { Lang } from './locale'

const P = {
  // ── Dossier input screen
  'pd.mode.title': { es: 'Guardar un expediente privado', en: 'Save a private dossier' },
  'pd.mode.body': {
    es: 'Opcional. Guarda en este servidor una copia de los documentos seleccionados para volver a abrirla y leerla localmente. No inicia ninguna revisión con IA.',
    en: 'Optional. Saves a copy of the selected documents on this server so you can reopen and read them locally. It starts no AI review.',
  },
  'pd.mode.jump': { es: 'Ir a guardar expediente privado', en: 'Go to save private dossier' },
  'pd.disclosure.title': { es: 'Qué se envía y cuándo', en: 'What is sent, and when' },
  'pd.disclosure.local': {
    es: 'Importar, editar, seleccionar y la lectura local ocurren en este navegador y no envían nada.',
    en: 'Importing, editing, selecting and the local read happen in this browser and send nothing.',
  },
  'pd.disclosure.save': {
    es: 'Solo cuando pulsas «Guardar expediente privado», este servidor guarda una copia de los documentos seleccionados (texto, contexto opcional y el PDF original si lo hay), asociada a esta sesión del navegador.',
    en: 'Only when you press "Save private dossier" does this server keep a copy of the selected documents (text, optional context and the original PDF if there is one), tied to this browser session.',
  },
  'pd.disclosure.noAi': {
    es: 'No se usa ningún proveedor externo de IA y no se inicia ninguna revisión.',
    en: 'No external AI provider is used and no review is started.',
  },
  'pd.save.heading': { es: 'Guardar expediente privado', en: 'Save private dossier' },
  'pd.usage': {
    es: 'El «Uso previsto» de arriba solo ordena los pasajes aquí, en este navegador. Si guardas el expediente privado, se guarda con él; no se envía a ningún proveedor de IA.',
    en: 'The "Intended use" above only orders the passages here, in this browser. If you save the private dossier, it is saved with it; it is not sent to any AI provider.',
  },
  'pd.ctx.note': {
    es: 'Se guarda con el expediente solo cuando pulsas «Guardar expediente privado». No se envía a ningún proveedor de IA y no limita la lectura local.',
    en: 'It is saved with the dossier only when you press "Save private dossier". It is not sent to any AI provider and does not limit the local read.',
  },
  'pd.save.body1': {
    es: 'El servidor guarda los documentos seleccionados en su disco y los asocia a la sesión de este navegador. Solo este navegador, con su cookie de sesión, puede volver a abrirlos. Si borras las cookies o cambias de navegador, no podrás recuperarlos.',
    en: 'The server keeps the selected documents on its disk and ties them to this browser session. Only this browser, with its session cookie, can reopen them. If you clear cookies or switch browsers, you will not be able to get them back.',
  },
  'pd.save.body2': {
    es: 'La copia sobrevive a un reinicio del servidor. Esta versión no incluye un botón para borrarla: se conserva hasta que quien opera el servidor la retire. Si el almacenamiento está lleno o casi lleno, el guardado se rechaza y no se guarda nada.',
    en: 'The copy survives a server restart. This version has no button to delete it: it is kept until whoever runs the server removes it. If storage is full or nearly full, saving is refused and nothing is saved.',
  },
  'pd.save.body3': {
    es: 'Guardar no es una revisión con IA y no sustituye una asesoría legal.',
    en: 'Saving is not an AI review and is not a substitute for legal advice.',
  },
  'pd.save.included': { es: '{n} fuente(s) incluidas se guardarían', en: '{n} source(s) included would be saved' },
  'pd.save.none': { es: 'Incluye al menos una fuente para poder guardar.', en: 'Include at least one source to be able to save.' },
  'pd.save.button': { es: 'Guardar expediente privado', en: 'Save private dossier' },
  'pd.save.busy': { es: 'Guardando…', en: 'Saving…' },
  'pd.save.retry': { es: 'Reintentar disponibilidad', en: 'Retry availability' },
  // ── Connected page: private save beside the separate assisted review
  'pd.side.disclosure': {
    es: 'Guardar y la revisión asistida son acciones separadas. Guardar no usa ningún proveedor de IA. Solo si pulsas «Revisar documentos» se envían las fuentes seleccionadas a este servidor y a un proveedor externo de IA.',
    en: 'Saving and assisted review are separate actions. Saving uses no AI provider. Only if you press "Send selected sources for AI review" are the selected sources sent to this server and to an external AI provider.',
  },
  'pd.side.saveNote': {
    es: 'Guardar funciona aunque la revisión asistida no esté disponible. Un expediente guardado nunca inicia ni reanuda una revisión; para una revisión asistida, inicia una nueva con el botón de abajo.',
    en: 'Saving works even when assisted review is unavailable. A saved dossier never starts or resumes a review; for an assisted review, start a new one with the button below.',
  },
  'pd.side.assistedNote': {
    es: 'Esta acción es independiente de «Guardar expediente privado». Crea una revisión nueva y, a diferencia de guardar, envía las fuentes seleccionadas a un proveedor externo de IA.',
    en: 'This action is separate from "Save private dossier". It creates a new review and, unlike saving, sends the selected sources to an external AI provider.',
  },
  'pd.handle.found': {
    es: 'Hay un expediente privado guardado desde este navegador. Los guardados anteriores siguen en la lista local de abajo, si hay.',
    en: 'A private dossier was saved from this browser. Earlier saves stay in the local list below, when there is one.',
  },
  'pd.reconnect': { es: 'Reabrir el expediente privado guardado', en: 'Reopen the saved private dossier' },

  // ── Local list of saved private dossiers (ids and hashes only, never text)
  'pd.history.heading': { es: 'Expedientes privados guardados en este navegador', en: 'Private dossiers saved from this browser' },
  'pd.history.note': {
    es: 'Esta lista guarda solo identificadores y huellas, nunca texto, títulos ni PDF. Abrir uno solo pregunta al servidor, que responde únicamente a la sesión que lo guardó.',
    en: 'This list keeps only identifiers and hashes, never text, titles or PDFs. Opening one only asks the server, which answers only for the session that saved it.',
  },
  'pd.history.item': { es: 'Expediente {n} · guardado {time}', en: 'Dossier {n} · saved {time}' },
  'pd.history.sources': { es: '{n} fuente(s)', en: '{n} source(s)' },
  'pd.history.open': { es: 'Reabrir', en: 'Reopen' },
  'pd.history.opening': { es: 'Abriendo…', en: 'Opening…' },
  'pd.history.damaged': {
    es: '{n} entrada(s) guardadas en este navegador no se pudieron leer y se dejaron como están. Las demás siguen disponibles.',
    en: '{n} saved entry(ies) in this browser could not be read and were left as they are. The other entries still work.',
  },
  'pd.history.problem.unavailable': {
    es: 'Este navegador no permite guardar datos locales, así que no se puede mostrar ni mantener la lista de expedientes guardados.',
    en: 'This browser does not allow local storage, so the list of saved dossiers cannot be shown or kept.',
  },
  'pd.history.problem.corrupt': {
    es: 'La lista local de expedientes guardados está dañada y no se modificó. Los guardados nuevos no se agregan a ella. «Borrar todo lo guardado» la restablece.',
    en: 'The local list of saved dossiers is damaged and was not changed. New saves are not added to it. "Erase everything saved here" resets it.',
  },
  'pd.history.err.local': {
    es: 'Esta entrada ya no está en la lista de este navegador. No se envió nada.',
    en: 'This entry is no longer in this browser\'s list. Nothing was sent.',
  },
  'pd.history.err.missing': {
    es: 'El servidor no reconoce este expediente para esta sesión del navegador (no existe, o lo guardó otra sesión). No se creó nada.',
    en: 'The server does not recognize this dossier for this browser session (it does not exist, or another session saved it). Nothing was created.',
  },
  'pd.history.err.denied': {
    es: 'El servidor rechazó el acceso a este expediente desde esta sesión. No se creó nada.',
    en: 'The server refused this session access to this dossier. Nothing was created.',
  },
  'pd.history.err.mismatch': {
    es: 'La copia del servidor no coincide con las huellas guardadas aquí, así que no se abrió.',
    en: 'The server copy does not match the hashes kept here, so it was not opened.',
  },
  'pd.history.err.network': {
    es: 'No se pudo contactar al servidor. Puedes intentarlo de nuevo; esta entrada no se modificó.',
    en: 'The server could not be reached. You can try again; this entry was not changed.',
  },
  'pd.history.err.other': {
    es: 'No se pudo abrir este expediente. Las demás entradas no se vieron afectadas.',
    en: 'This dossier could not be opened. The other entries were not affected.',
  },
  'pd.history.notSaved': {
    es: 'El expediente se guardó en el servidor, pero este navegador no pudo añadirlo a la lista local. Puedes reabrir el más reciente con el botón de arriba.',
    en: 'The dossier was saved on the server, but this browser could not add it to the local list. You can reopen the latest one with the button above.',
  },
  'pd.history.trimmed': {
    es: 'La lista local llegó a su límite: se quitó de ella la entrada más antigua. Su copia sigue en el servidor.',
    en: 'The local list reached its limit, so the oldest entry was removed from it. Its copy stays on the server.',
  },

  // ── Private dossier screen
  'pd.screen.aria': { es: 'Expediente privado guardado', en: 'Saved private dossier' },
  'pd.screen.heading': { es: 'Expediente privado guardado', en: 'Saved private dossier' },
  'pd.screen.back': { es: 'Volver al inicio', en: 'Back to the start' },
  // Returns to the draft kept in this page's memory (nothing is reset, the saved dossier is untouched).
  'pd.screen.another': { es: 'Volver al borrador', en: 'Return to draft' },
  // Shown instead when no unsaved draft exists (for example after a reload). Resets only the draft.
  'pd.screen.newDraft': { es: 'Empezar un borrador nuevo', en: 'Start a new draft' },

  // ── Entry threshold on a private page
  'pd.entry.start': { es: 'Empezar un expediente', en: 'Start a dossier' },
  'pd.entry.note': {
    es: 'Elegir documentos no envía nada. Este servidor guarda una copia solo si pulsas «Guardar expediente privado». No se usa ningún proveedor externo de IA.',
    en: 'Choosing documents sends nothing. This server keeps a copy only if you press "Save private dossier". No external AI provider is used.',
  },
  'pd.entry.dossierBody': {
    es: 'Agrega uno o varios documentos propios (texto pegado, .txt o PDF con texto) y, si quieres, un contexto aparte. La lectura local ocurre en este navegador; guardar una copia privada en este servidor es opcional.',
    en: 'Add one or several documents of your own (pasted text, .txt or text PDF) and, if you want, a separate context. The local read happens in this browser; saving a private copy on this server is optional.',
  },
  'pd.entry.localBtn': { es: 'Leer solo en este dispositivo', en: 'Read on this device only' },
  'pd.entry.localNote': {
    es: 'Abre una página aparte donde guardar está desactivado. Un borrador que no hayas guardado no se traslada.',
    en: 'Opens a separate page where saving is turned off. A draft you have not saved does not carry over.',
  },
  'pd.screen.whereHeading': { es: 'Dónde está guardado', en: 'Where it is kept' },
  'pd.screen.where': {
    es: 'Este servidor guardó una copia de estos documentos, asociada a la sesión de este navegador. No se usa ningún proveedor externo de IA y no se inició ninguna revisión. Lo que ves abajo es la lectura local, hecha en este navegador sobre el texto guardado.',
    en: 'This server kept a copy of these documents, tied to this browser session. No external AI provider is used and no review was started. What you see below is the local read, done in this browser on the saved text.',
  },
  'pd.screen.retention': {
    es: 'La copia se conserva en el disco del servidor, incluso tras reiniciarlo, y solo se vuelve a abrir desde este navegador. Esta versión no incluye una acción para borrarla.',
    en: 'The copy is kept on the server disk, even after a restart, and can only be reopened from this browser. This version has no action to delete it.',
  },
  'pd.screen.sources': { es: 'Fuentes guardadas', en: 'Saved sources' },
  'pd.screen.chars': { es: '{n} caracteres', en: '{n} characters' },
  'pd.screen.id': { es: 'Identificador', en: 'Identifier' },
  'pd.screen.hash': { es: 'SHA-256 del texto', en: 'Text SHA-256' },
  'pd.screen.openText': { es: 'Ver el texto guardado', en: 'Show the saved text' },
  'pd.screen.loading': { es: 'Abriendo el expediente guardado…', en: 'Opening the saved dossier…' },
  'pd.screen.reload': { es: 'Volver a abrirlo', en: 'Try opening it again' },
  'pd.screen.none': {
    es: 'No hay un expediente privado abierto. Vuelve al inicio y prepara uno, o reábrelo si ya lo guardaste.',
    en: 'No private dossier is open. Go back to the start and prepare one, or reopen one you already saved.',
  },
  'pd.screen.gone': {
    es: 'El servidor no reconoce este expediente para este navegador (la sesión cambió o el expediente ya no existe). No se creó nada nuevo.',
    en: 'The server does not recognize this dossier for this browser (the session changed or the dossier no longer exists). Nothing new was created.',
  },
  'pd.screen.error': { es: 'No se pudo abrir el expediente guardado.', en: 'The saved dossier could not be opened.' },
  'pd.screen.localHeading': { es: 'Lectura local del texto guardado', en: 'Local read of the saved text' },
  'pd.screen.localNote': {
    es: 'Se calcula aquí, en este navegador, a partir del texto guardado en el servidor. No envía nada.',
    en: 'It is computed here, in this browser, from the text stored on the server. It sends nothing.',
  },
} as const

export type PrivateKey = keyof typeof P

export function pd(lang: Lang, key: PrivateKey, vars?: Record<string, string | number>): string {
  const entry = P[key]
  let s: string = lang === 'en' ? entry.en : entry.es
  if (vars) for (const k of Object.keys(vars)) s = s.split(`{${k}}`).join(String(vars[k]))
  return s
}

export const PRIVATE_KEYS = Object.keys(P) as PrivateKey[]
