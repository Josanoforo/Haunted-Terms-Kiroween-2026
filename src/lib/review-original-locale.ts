/**
 * review-original-locale.ts — K15 SM5c: bilingual (es/en) labels for page references, the original-page view,
 * the status of a source's original PDF, local retention of the originals and the export notes.
 * Every key carries BOTH languages in one entry, so es/en parity cannot drift. Neutral Mexican Spanish, "tú".
 *
 * Contract text, quotes, titles, ids, hashes and every sentence the model wrote are NEVER passed through
 * here: they are shown exactly as retained. Switching language changes only these labels.
 */

import type { Lang } from './locale'

const O = {
  // ── Page reference inside the evidence (model-attributed)
  'pg.title': { es: 'Página del PDF original', en: 'Page of the original PDF' },
  'pg.source': { es: 'Fuente', en: 'Source' },
  'pg.page': { es: 'Página {page} de {count}', en: 'Page {page} of {count}' },
  'pg.pageOnly': { es: 'Página {page}', en: 'Page {page}' },
  'pg.noPage': { es: 'Página no legible', en: 'Page not readable' },
  'pg.attributed': {
    es: 'Es la descripción que dio el modelo de esa página. El sistema no la comprobó contra la imagen de la página y no es una cita literal del texto.',
    en: 'This is the model\'s description of that page. The system did not check it against the page image, and it is not a literal quote of the text.',
  },
  'pg.observation': { es: 'Lo que el modelo dice que muestra la página', en: 'What the model says the page shows' },
  'pg.noObservation': { es: 'El modelo no incluyó una descripción de la página.', en: 'The model gave no description of the page.' },
  'pg.relation': { es: 'Lo que el modelo dice sobre cómo se relaciona la página con el texto extraído', en: 'What the model says about how the page relates to the extracted text' },
  'pg.relationNote': {
    es: 'Es una afirmación del modelo. El texto extraído y la página visible pueden diferir; el sistema no decidió cuál es el correcto.',
    en: 'This is a statement by the model. The extracted text and the visible page can differ; the system did not decide which one is right.',
  },
  'pg.region': { es: 'Zona aproximada que indicó el modelo (no comprobada)', en: 'Approximate area the model stated (not checked)' },
  'pg.regionValue': { es: 'Sistema de coordenadas «{space}»: [{box}]', en: 'Coordinate space "{space}": [{box}]' },
  'pg.regionNote': { es: 'La zona se muestra solo como texto; no se dibuja sobre la página.', en: 'The area is shown as text only; it is not drawn on the page.' },
  'pg.linked': {
    es: 'La fuente, el número de página y las identidades coinciden con el PDF original guardado para esta revisión. Eso es lo único que comprobó el sistema.',
    en: 'The source, page number and identities agree with the original PDF kept for this review. That is all the system checked.',
  },
  'pg.unlinked': {
    es: 'Esta referencia no coincide con un PDF original de esta revisión ({reason}). No se puede abrir como el original.',
    en: 'This reference does not match an original PDF of this review ({reason}). It cannot be opened as the original.',
  },
  'pg.issue.malformed': { es: 'la referencia está incompleta o mal formada', en: 'the reference is incomplete or malformed' },
  'pg.issue.unknown-source': { es: 'la fuente no existe en esta revisión', en: 'the source does not exist in this review' },
  'pg.issue.no-original': { es: 'esa fuente no tiene PDF original en esta revisión', en: 'that source has no original PDF in this review' },
  'pg.issue.version-mismatch': { es: 'la versión de la fuente no coincide', en: 'the source version does not match' },
  'pg.issue.hash-mismatch': { es: 'el hash del texto de la fuente no coincide', en: 'the source text hash does not match' },
  'pg.issue.media-mismatch': { es: 'la identidad del PDF original no coincide', en: 'the original PDF identity does not match' },
  'pg.issue.page-out-of-range': { es: 'la página está fuera del rango del PDF', en: 'the page is outside the range of the PDF' },
  'pg.open': { es: 'Ver la página del original', en: 'View the original page' },
  'pg.detail': { es: 'Otros datos de la referencia', en: 'Other data of the reference' },
  'pg.counted': { es: 'Referencia a una página del PDF original', en: 'Reference to a page of the original PDF' },

  // ── Host summary of the page references of a stage
  'vs.heading': { es: 'Referencias a páginas del original', en: 'References to pages of the original' },
  'vs.line': {
    es: 'Referencias citadas: {refs}. Coinciden con un original de esta revisión: {resolved}. No coinciden: {unresolved}. Páginas distintas: {pages}.',
    en: 'References cited: {refs}. Matching an original of this review: {resolved}. Not matching: {unresolved}. Distinct pages: {pages}.',
  },
  'vs.unknown': { es: 'no registrado', en: 'not recorded' },
  'vs.note': {
    es: 'El sistema comprobó únicamente identidades y rango de páginas. Lo que muestra cada página es una observación del modelo, no una transcripción verificada.',
    en: 'The system checked only identities and page range. What each page shows is the model\'s observation, not a verified transcription.',
  },
  'vs.hostChecked': { es: 'Comprobado por el sistema: {list}', en: 'Checked by the system: {list}' },
  'vs.notChecked': { es: 'No comprobado: {list}', en: 'Not checked: {list}' },
  'vs.truncated': { es: 'La lista de referencias del registro está recortada.', en: 'The record\'s list of references is truncated.' },

  // ── The original-page view
  'ov.heading': { es: 'Página del PDF original', en: 'Original PDF page' },
  'ov.back': { es: 'Volver a la revisión', en: 'Back to the review' },
  'ov.source': { es: 'Fuente: {title}', en: 'Source: {title}' },
  'ov.pageOf': { es: 'Página {page} de {count}', en: 'Page {page} of {count}' },
  'ov.prev': { es: 'Página anterior', en: 'Previous page' },
  'ov.next': { es: 'Página siguiente', en: 'Next page' },
  'ov.note': {
    es: 'Esta página se dibuja a partir de los bytes del PDF original guardados para esta revisión, después de comprobar su SHA-256. Las anotaciones visibles que el PDF trae ya dibujadas (por ejemplo un recuadro de comentario) se muestran como imagen; no se ejecutan enlaces, formularios ni acciones. No es el texto extraído: el lector de texto muestra el texto extraído, que puede diferir de lo que se ve en la página.',
    en: 'This page is drawn from the original PDF bytes kept for this review, after their SHA-256 was checked. Visible annotations the PDF supplies already drawn (for example a comment callout) are shown as an image; no links, forms or actions are run. It is not the extracted text: the text reader shows the extracted text, which can differ from what the page shows.',
  },
  'ov.identity': { es: 'PDF original: {size} bytes · {count} páginas · SHA-256 {sha}', en: 'Original PDF: {size} bytes · {count} pages · SHA-256 {sha}' },
  'ov.from.service': { es: 'Leído del servicio de revisión y verificado en este navegador.', en: 'Read from the review service and verified in this browser.' },
  'ov.from.local-copy': { es: 'Leído de la copia guardada en este navegador y verificado.', en: 'Read from the copy saved in this browser and verified.' },
  'ov.loading': { es: 'Cargando el PDF original…', en: 'Loading the original PDF…' },
  'ov.rendering': { es: 'Dibujando la página…', en: 'Drawing the page…' },
  'ov.canvasLabel': { es: 'Página {page} del PDF original «{title}»', en: 'Page {page} of the original PDF "{title}"' },
  'ov.renderFailed': {
    es: 'No se pudo dibujar esta página desde el PDF original. El texto extraído y la revisión no cambian.',
    en: 'This page could not be drawn from the original PDF. The extracted text and the review are unchanged.',
  },
  'ov.pageCountMismatch': {
    es: 'El PDF tiene {actual} páginas pero el registro de la revisión dice {recorded}. No se muestra como el original.',
    en: 'The PDF has {actual} pages but the review record says {recorded}. It is not shown as the original.',
  },
  'ov.pageInvalid': { es: 'La página {page} no existe en este PDF ({count} páginas).', en: 'Page {page} does not exist in this PDF ({count} pages).' },
  'ov.unavailable': { es: 'El PDF original no está disponible: {reason}', en: 'The original PDF is not available: {reason}' },
  'ov.unavailableTextOk': {
    es: 'El texto extraído, las citas de texto y el resto de la revisión siguen disponibles. Que falte el original no significa que se haya revisado visualmente.',
    en: 'The extracted text, the text quotes and the rest of the review are still available. A missing original does not mean the pages were reviewed visually.',
  },
  'ov.retry': { es: 'Intentar de nuevo', en: 'Try again' },
  'ov.download': { es: 'Descargar el PDF original', en: 'Download the original PDF' },
  'ov.downloadNote': { es: 'Se descarga el archivo verificado, byte por byte; no es una imagen ni una reconstrucción.', en: 'The verified file is downloaded byte for byte; it is not an image or a reconstruction.' },
  'ov.modelNote': { es: 'Referencia del modelo a esta página', en: 'The model\'s reference to this page' },
  'ov.fullPage': { es: 'La página se muestra completa. Cualquier zona que indicó el modelo aparece solo como texto.', en: 'The page is shown whole. Any area the model gave appears as text only.' },

  // ── Why bytes can be unavailable
  'reason.not-configured': { es: 'esta versión no tiene un servicio de revisión configurado', en: 'this build has no review service configured' },
  'reason.network': { es: 'no se pudo contactar al servicio de revisión', en: 'the review service could not be reached' },
  'reason.timeout': { es: 'el servicio tardó demasiado en responder', en: 'the service took too long to answer' },
  'reason.http': { es: 'el servicio respondió con un error', en: 'the service answered with an error' },
  'reason.not-on-server': { es: 'el servicio ya no conserva este original', en: 'the service no longer holds this original' },
  'reason.not-retained': { es: 'esta copia no incluye los bytes del PDF original', en: 'this copy does not include the original PDF bytes' },
  'reason.storage-unavailable': { es: 'el almacenamiento del navegador no está disponible', en: 'browser storage is not available' },
  'reason.corrupt': { es: 'el registro guardado del PDF está dañado', en: 'the saved PDF record is damaged' },
  'reason.hash-mismatch': { es: 'los bytes no coinciden con el SHA-256 registrado', en: 'the bytes do not match the recorded SHA-256' },
  'reason.length-mismatch': { es: 'el tamaño de los bytes no coincide con el registrado', en: 'the size of the bytes does not match the recorded size' },
  'reason.identity-mismatch': { es: 'los bytes no corresponden a la identidad registrada del original', en: 'the bytes do not belong to the recorded identity of the original' },
  'reason.not-a-pdf': { es: 'los bytes no tienen el formato de un PDF', en: 'the bytes are not in PDF format' },
  'reason.no-crypto': { es: 'este navegador no puede calcular el SHA-256, así que no se pueden verificar', en: 'this browser cannot compute SHA-256, so they cannot be verified' },
  'reason.too-large': { es: 'el original supera el tamaño admitido', en: 'the original is over the supported size' },
  'reason.decode-failed': { es: 'los bytes guardados no se pudieron decodificar', en: 'the saved bytes could not be decoded' },
  'reason.quota': { es: 'el navegador no tiene espacio suficiente', en: 'the browser does not have enough space' },
  'reason.write-failed': { es: 'el navegador no pudo escribirlos', en: 'the browser could not write them' },
  'reason.verify-failed': { es: 'no se pudieron leer de nuevo y verificar después de guardarlos', en: 'they could not be read back and verified after saving' },

  // ── Status of a source's original (documents section)
  'os.heading': { es: 'PDF original', en: 'Original PDF' },
  'os.textLabel': { es: 'Texto extraído (lo que leyó la revisión; no es una imagen de las páginas)', en: 'Extracted text (what the review read; not a picture of the pages)' },
  'fr.extractedNote': {
    es: 'Lo que lees aquí es el texto extraído de esta fuente, no una imagen de sus páginas. Las páginas visibles de un PDF pueden diferir de su texto extraído; si la fuente tiene un PDF original, ábrelo con «Ver el original» en la lista de fuentes.',
    en: 'What you are reading here is the extracted text of this source, not a picture of its pages. The visible pages of a PDF can differ from its extracted text; if the source has an original PDF, open it with "View the original" in the sources list.',
  },
  'os.none': { es: 'Esta fuente se pegó o se cargó como texto: no hay un PDF original.', en: 'This source was pasted or loaded as text: there is no original PDF.' },
  'os.attached': {
    es: 'PDF original registrado con esta revisión: {count} páginas · {size} bytes · SHA-256 {sha}',
    en: 'Original PDF recorded with this review: {count} pages · {size} bytes · SHA-256 {sha}',
  },
  'os.edited': {
    es: 'El texto se editó después de importarlo, así que no hay un PDF original asociado al texto editado.',
    en: 'The text was edited after import, so no original PDF is associated with the edited text.',
  },
  'os.notRecorded': { es: 'Esta revisión no registra si hubo un PDF original para esta fuente.', en: 'This review does not record whether this source had an original PDF.' },
  'os.textOnly': { es: 'La revisión usó solo el texto extraído de esta fuente. Motivo registrado: {reason}', en: 'The review used only the extracted text of this source. Recorded reason: {reason}' },
  'os.textOnly.too-large': { es: 'el PDF supera el tamaño admitido para revisión visual', en: 'the PDF is over the size supported for visual review' },
  'os.textOnly.too-many-pages': { es: 'el PDF tiene más páginas de las admitidas para revisión visual', en: 'the PDF has more pages than visual review supports' },
  'os.textOnly.encrypted': { es: 'el PDF está cifrado', en: 'the PDF is encrypted' },
  'os.textOnly.no-extraction-evidence': { es: 'no hay evidencia de extracción para atribuir las páginas', en: 'there is no extraction evidence to attribute the pages' },
  'os.textOnly.no-bytes-hash': { es: 'no se pudo calcular el SHA-256 de los bytes', en: 'the SHA-256 of the bytes could not be computed' },
  'os.textOnly.encoding-failed': { es: 'no se pudieron codificar los bytes para enviarlos', en: 'the bytes could not be encoded for sending' },
  'os.textOnly.total-limit': { es: 'ya se había usado el límite visual de esta solicitud', en: 'the visual limit of this request was already used' },
  'os.textOnly.request-too-large': { es: 'el texto y el PDF juntos no cabían en una solicitud', en: 'the text and the PDF together did not fit one request' },
  'os.textOnly.record-without-media': { es: 'el registro dice que se adjuntó, pero esta revisión no conserva el original', en: 'the record says it was attached, but this review does not hold the original' },
  'os.avail.idle': { es: 'Los bytes del original todavía no se cargaron en este navegador.', en: 'The original bytes have not been loaded in this browser yet.' },
  'os.avail.loading': { es: 'Cargando y verificando los bytes del original…', en: 'Loading and verifying the original bytes…' },
  'os.avail.verified': { es: 'Bytes del original verificados en este navegador (el SHA-256 coincide).', en: 'Original bytes verified in this browser (the SHA-256 matches).' },
  'os.avail.unavailable': { es: 'Los bytes del original no están disponibles: {reason}', en: 'The original bytes are not available: {reason}' },
  'os.load': { es: 'Cargar y verificar el original', en: 'Load and verify the original' },
  'os.view': { es: 'Ver el original (página 1)', en: 'View the original (page 1)' },
  'os.download': { es: 'Descargar el PDF original', en: 'Download the original PDF' },

  // ── Local retention of the originals (Save)
  'sv.heading': { es: 'PDF originales en esta copia', en: 'Original PDFs in this copy' },
  'sv.willKeep': {
    es: 'Al guardar, el navegador intenta conservar también el PDF original de las fuentes que lo tienen, y lo verifica al releerlo. Si no cabe o no se puede verificar, se guarda el texto y la revisión sin el PDF, y se te avisa.',
    en: 'When you save, the browser also tries to keep the original PDF of the sources that have one, and verifies it by reading it back. If it does not fit or cannot be verified, the text and review are saved without the PDF, and you are told.',
  },
  'sv.saved': { es: 'Originales guardados y verificados en este navegador: {n} de {total}.', en: 'Originals saved and verified in this browser: {n} of {total}.' },
  'sv.partial': {
    es: 'Originales guardados: {n} de {total}. No se guardaron: {list}. El texto y la revisión sí se guardaron completos.',
    en: 'Originals saved: {n} of {total}. Not saved: {list}. The text and review were saved in full.',
  },
  'sv.none': {
    es: 'Los PDF originales NO se guardaron ({list}). El texto y la revisión sí se guardaron; esta copia solo conserva los datos de identidad del original, no el archivo.',
    en: 'The original PDFs were NOT saved ({list}). The text and review were saved; this copy keeps only the identity data of the original, not the file.',
  },
  'sv.missingItem': { es: '{title}: {reason}', en: '{title}: {reason}' },

  // ── Retained (offline) view
  'rv.kept': { es: 'Esta copia conserva el PDF original de {n} de {total} fuentes con original.', en: 'This copy holds the original PDF of {n} of {total} sources that have one.' },
  'rv.legacy': {
    es: 'Esta copia se guardó sin los bytes del PDF original. El texto y la revisión están completos, pero las páginas originales no se pueden mostrar desde esta copia.',
    en: 'This copy was saved without the original PDF bytes. The text and review are complete, but the original pages cannot be shown from this copy.',
  },

  // ── Export
  'ex.o.heading': { es: 'PDF original de esta fuente', en: 'Original PDF of this source' },
  'ex.o.companion': {
    es: 'El PDF original NO está incluido en este informe: aquí solo consta su identidad. Si lo descargas desde la app, el archivo se llama {file}. Para comprobar que un PDF es ese original, su SHA-256 debe ser {sha} ({size} bytes, {count} páginas). Este informe es texto escapado, no una imagen del PDF.',
    en: 'The original PDF is NOT included in this report: only its identity is recorded here. If you download it from the app, the file is named {file}. To check that a PDF is that original, its SHA-256 must be {sha} ({size} bytes, {count} pages). This report is escaped text, not an image of the PDF.',
  },
  'ex.o.textNote': { es: 'El texto de abajo es el texto extraído, no una imagen de las páginas originales.', en: 'The text below is the extracted text, not an image of the original pages.' },
  'ex.pg.heading': { es: 'Referencias a páginas del original', en: 'References to pages of the original' },
} as const

export type OriginalLocaleKey = keyof typeof O

/** Plain lookup with {name} substitution. Values are rendered as text nodes / escaped by the caller. */
export function ol(lang: Lang, key: OriginalLocaleKey, vars?: Record<string, string | number>): string {
  const entry = O[key]
  let s: string = lang === 'en' ? entry.en : entry.es
  if (vars) for (const k of Object.keys(vars)) s = s.split(`{${k}}`).join(String(vars[k]))
  return s
}

const KEYS: ReadonlySet<string> = new Set(Object.keys(O))

/** A label for a value the product knows how to translate; anything else (recorded text) is shown literally. */
export function olKnown(lang: Lang, prefix: string, value: string | null): string {
  if (value === null) return ''
  const key = `${prefix}${value}`
  return KEYS.has(key) ? ol(lang, key as OriginalLocaleKey) : value
}

/** The label of an unavailable / not-saved reason (unknown reason codes are shown literally). */
export function reasonLabel(lang: Lang, reason: string): string {
  return olKnown(lang, 'reason.', reason)
}
