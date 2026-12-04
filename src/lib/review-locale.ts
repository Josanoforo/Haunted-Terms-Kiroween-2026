/**
 * review-locale.ts — K15 S9ab: bilingual (es/en) strings of the durable review screens.
 *
 * A self-contained catalog: every key carries BOTH languages in one entry, so es/en parity cannot
 * drift. Neutral Mexican Spanish with "tú". Contract text, titles, versions, ids, hashes and claim
 * text are never passed through here: they are shown exactly as stored. Switching language changes
 * only these labels, never the semantic input of a review.
 */

import type { Lang } from './locale'
import type { ReviewClientError, ReviewProblem } from './review-types'
import { sl } from './review-semantic-locale'
import type { VisualStatus } from './visual-source'

const M = {
  // ── Entry
  'entry.title': { es: 'Revisión de varios documentos', en: 'Multi-document review' },
  'entry.newReview': { es: 'Nueva revisión', en: 'New review' },
  'entry.reconnect': { es: 'Reconectar con la revisión guardada', en: 'Reconnect to the saved review' },
  'entry.body': {
    es: 'Reúne uno o varios documentos (texto pegado, .txt o PDF con texto) y, si quieres, un contexto aparte. Nada se envía hasta que lo pidas.',
    en: 'Gather one or several documents (pasted text, .txt or text PDF) and, if you want, a separate context. Nothing is sent until you ask.',
  },

  'entry.example.link': { es: 'Abrir primera lectura de Lantern Vault', en: 'Open the Lantern Vault first read' },
  'entry.example.note': {
    es: 'Revisión real de un contrato ficticio. Identificó los siete efectos evaluados y explicó seis por completo. Al explicar el borrado, dio demasiado peso a un posible borrado a los 20 días, aunque las cuentas Team disponen de 45 días para descargar sus archivos.',
    en: 'An actual review of a fictional contract. It identified all seven effects assessed and fully explained six. It gave too much weight to possible deletion at 20 days, even though Team accounts have 45 days to download their files.',
  },

  // ── Entry: three clear ways to start
  'start.heading': { es: 'Elige cómo empezar', en: 'Choose how to start' },
  'start.lead': {
    es: 'Abrir la app, el ejemplo o la lectura local no envía nada. Solo se envía algo cuando pulsas «Revisar documentos» en la pantalla de tu expediente.',
    en: 'Opening the app, the example or the local read sends nothing. Something is sent only when you press "Send selected sources for AI review" in the invitation that "Bring a guide" opens on your dossier screen.',
  },
  'start.dossier.title': { es: 'Cargar tu expediente', en: 'Load your dossier' },
  'start.dossier.body': {
    es: 'Agrega uno o varios documentos propios (texto pegado, .txt o PDF con texto) y, si quieres, un contexto aparte. Desde ahí puedes hacer la lectura local o pedir la revisión con un modelo de IA.',
    en: 'Add one or several documents of your own (pasted text, .txt or text PDF) and, if you want, a separate context. From there you can run the local read or request the review with an AI model.',
  },
  'start.local.title': { es: 'Lectura local, sin enviar', en: 'Local read, nothing sent' },
  'start.local.body': {
    es: 'Selecciona y relaciona pasajes de tus fuentes con reglas que corren en este navegador, y cada resultado remite a pasajes citados. No es una comprensión general con IA ni supone reglas que el texto no diga. No usa la red.',
    en: 'Selects and relates passages of your sources with rules that run in this browser, and each result points to quoted passages. It is not a general AI understanding and it assumes no rule the text does not state. It uses no network.',
  },
  'start.local.btn': { es: 'Abrir la lectura local', en: 'Open the local read' },
  'start.example.title': { es: 'Ejemplo ya generado', en: 'Example already generated' },
  'start.example.body': {
    es: 'Informe guardado de un contrato ficticio (Lantern Vault) y su anexo, leídos antes con un modelo de IA. No es un análisis de ahora: abrirlo no llama al modelo ni envía nada. Se abre en una pestaña nueva y esta página queda como está.',
    en: 'Saved report on a fictional contract (Lantern Vault) and its schedule, read earlier with an AI model. It is not an analysis made now: opening it does not call the model or send anything. It opens in a new tab and this page stays as it is.',
  },
  'start.newTab': { es: ' (se abre en una pestaña nueva)', en: ' (opens in a new tab)' },
  'start.legacy.title': { es: 'Leer un solo texto, párrafo por párrafo', en: 'Read a single text, paragraph by paragraph' },
  'start.legacy.body': {
    es: 'Ruta alternativa para un solo documento. Pegar o abrir un archivo aquí solo lo muestra; no se envía nada hasta que pidas analizar con el modelo.',
    en: 'Alternative path for a single document. Pasting or opening a file here only displays it; nothing is sent until you ask to analyze with the model.',
  },

  // ── Dossier screen: local read vs model review
  'mode.heading': { es: 'Dos formas de leer tu expediente', en: 'Two ways to read your dossier' },
  'mode.local.title': { es: 'Lectura local (no envía nada)', en: 'Local read (sends nothing)' },
  'mode.local.body': {
    es: 'Agrupa y relaciona pasajes de tus fuentes con reglas de este navegador y remite a los pasajes citados. No es una lectura general con IA ni supone reglas ausentes del texto.',
    en: 'Groups and relates passages of your sources with rules in this browser and points to the quoted passages. It is not a general AI reading and it assumes no rule absent from the text.',
  },
  'mode.local.jump': { es: 'Ir a la lectura local', en: 'Go to the local read' },
  'mode.model.title': { es: 'Revisión con modelo de IA (envía tus fuentes)', en: 'AI model review (sends your sources)' },
  'mode.model.body': {
    es: 'Un modelo de IA lee las fuentes incluidas y el contexto. Solo ocurre al pulsar «Revisar documentos», al final de esta pantalla: ese botón envía los textos al servidor de esta app y a un proveedor externo.',
    en: 'An AI model reads the included sources and the context. It happens only when you press "Send selected sources for AI review" in the invitation that "Bring a guide" opens, at the end of this screen. That button sends the texts to this app\'s server and to an external provider.',
  },
  'mode.model.jump': { es: 'Ir a la revisión con modelo', en: 'Go to the model review' },
  'mode.intent.local': {
    es: 'Elegiste la lectura local. Agrega al menos una fuente y pulsa «Hacer lectura local»: el botón está debajo del contexto, antes de la revisión con modelo. No se envía nada.',
    en: 'You chose the local read. Add at least one source and press "Run local read": the button is below the context, before the model review. Nothing is sent.',
  },
  'lr2.pending': {
    es: 'Hay texto sin agregar en «Agregar texto pegado». La lectura local solo usa las fuentes ya agregadas e incluidas; tu borrador no se borró.',
    en: 'There is text not yet added under "Add pasted text". The local read only uses sources already added and included; your draft was not cleared.',
  },
  'lr2.usage': {
    es: 'El «Uso previsto» de arriba solo ordena los pasajes aquí, en este navegador. Se envía únicamente si pides la revisión con modelo.',
    en: 'The "Intended use" above only orders the passages here, in this browser. It is sent only if you request the model review.',
  },
  'remote.heading': { es: 'Revisión con modelo de IA', en: 'AI model review' },
  'remote.lead': {
    es: 'Este botón sí envía. El servidor de esta app recibe las fuentes incluidas y el contexto, y guarda una copia para poder retomar la revisión. Después, el proveedor externo de IA recibe esas mismas fuentes y ese contexto. No prometemos cero retención por parte del proveedor.',
    en: 'The invitation below lists what would be sent. After you confirm there, this app\'s server receives the included sources and the context and keeps a copy so the review can be resumed. The external AI provider then receives those same sources and that context. We do not promise zero retention by the provider.',
  },
  'remote.off': {
    es: 'En esta página la revisión con modelo está desactivada: aquí nada se envía a un servidor ni a un proveedor. La lectura local de arriba funciona completa.',
    en: 'Model review is turned off on this page: nothing here is sent to a server or a provider. The local read above works in full.',
  },
  'create.uncertain': {
    es: 'No se sabe si tus documentos llegaron al servidor de esta app: la respuesta se perdió o no se pudo comprobar. No se reintenta solo. Si llegaron, la copia queda en el servidor. Tu borrador sigue aquí.',
    en: 'It is not known whether your documents reached this app\'s server: the answer was lost or could not be checked. Nothing is retried automatically. If they arrived, the copy stays on the server. Your draft is still here.',
  },
  'start.refused.title': {
    es: 'Tus documentos llegaron a este servidor, pero la revisión no empezó',
    en: 'Your documents reached this server, but the review did not start',
  },
  'start.refused.body': {
    es: 'El servidor de esta app recibió las fuentes seleccionadas y el contexto, y guarda una copia en esta revisión. Después rechazó iniciar la revisión con IA, así que esta solicitud no se las pasó al proveedor. No se reintenta solo.',
    en: 'This app\'s server received the selected sources and the context and keeps a copy in this review. It then refused to start the AI review, so this request did not pass them to the provider. Nothing is retried automatically.',
  },
  'start.uncertain.title': {
    es: 'Tus documentos llegaron a este servidor; no se sabe si la revisión empezó',
    en: 'Your documents reached this server; it is not known whether the review started',
  },
  'start.uncertain.body': {
    es: 'El servidor de esta app recibió las fuentes seleccionadas y el contexto, y guarda una copia en esta revisión. La respuesta a la solicitud de inicio se perdió o no se pudo comprobar: la revisión pudo haber empezado y el proveedor de IA pudo haberlas recibido. No se reintenta solo. Consultar el estado solo lo lee; no inicia la revisión.',
    en: 'This app\'s server received the selected sources and the context and keeps a copy in this review. The answer to the start request was lost or could not be checked: the review may have started and the AI provider may have received them. Nothing is retried automatically. Checking the state only reads it; it does not start the review.',
  },
  'start.reason': { es: 'Motivo indicado por el servidor: {reason}', en: 'Reason given by the server: {reason}' },
  'start.draftKept': {
    es: 'Tu borrador sigue sin cambios en este dispositivo. Vuelve a él para hacer la lectura local o para modificarlo.',
    en: 'Your draft is unchanged on this device. Go back to it to run the local read or to change it.',
  },
  'start.check': { es: 'Consultar el estado actual', en: 'Check the current state' },

  // ── Input screen
  'input.aria': { es: 'Preparar una revisión', en: 'Prepare a review' },
  'input.heading': { es: 'Nueva revisión', en: 'New review' },
  'input.back': { es: 'Volver al inicio', en: 'Back to start' },
  'input.local': {
    es: 'Importar, editar, agregar, quitar y seleccionar fuentes ocurre solo en este dispositivo. Tu borrador se conserva si cambias de idioma o regresas.',
    en: 'Importing, editing, adding, removing and selecting sources happens only on this device. Your draft is kept if you leave and come back.',
  },
  'disclosure.title': { es: 'Qué se envía y cuándo', en: 'What is sent and when' },
  'disclosure.prepare': {
    es: '«Revisar documentos» envía las fuentes seleccionadas y el contexto opcional al servidor de esta app, que guarda una copia para poder retomar el trabajo, y de inmediato inicia la revisión.',
    en: '"Send selected sources for AI review" (in the invitation that "Bring a guide" opens) sends the selected sources and the optional context to this app\'s server, which keeps a copy so the work can be resumed, and starts the review right away.',
  },
  'disclosure.run': {
    es: 'Iniciar la revisión envía esas fuentes y ese contexto a un modelo de IA mediante un proveedor externo. No prometemos cero retención por parte del proveedor. Importar, editar, cambiar de idioma o volver a abrir esta pantalla no envía nada.',
    en: 'Starting the review sends those sources and that context to an AI model through an external provider. We do not promise zero retention by the provider. Importing, editing or reopening this screen sends nothing.',
  },
  'disclosure.notLegal': {
    es: 'Es información general, no asesoría legal. Una revisión puede omitir o malinterpretar cláusulas. El idioma de la interfaz no cambia lo que se revisa.',
    en: 'This is general information, not legal advice. A review may miss or misread clauses. The interface language does not change what is reviewed.',
  },
  'disclosure.visual': {
    es: 'Si importas un PDF con texto (hasta 700 KB y 16 páginas), el archivo original también se envía, como documento aparte, para que el modelo pueda ver sus páginas además del texto extraído. Si el PDF es más grande, está cifrado, o el texto editado ya no corresponde al archivo, solo se envía el texto y aquí se indica. Un PDF solo de imágenes no se admite (no se hace OCR).',
    en: 'If you import a text PDF (up to 700 KB and 16 pages), the original file is also sent, as a separate document, so the model can see its pages as well as the extracted text. If the PDF is larger, encrypted, or the edited text no longer matches the file, only the text is sent and this is shown here. An image-only PDF is not supported (no OCR is done).',
  },
  'source.visual.retained': {
    es: 'PDF original incluido como páginas visibles en la revisión: {n} página(s).',
    en: 'The original PDF is included as visible pages in the review: {n} page(s).',
  },
  'source.visual.detached': {
    es: 'El texto se editó después de importar: el PDF original ya no se envía como páginas de esta fuente. Se usa solo el texto.',
    en: 'The text was edited after import: the original PDF is no longer sent as pages of this source. Only the text is used.',
  },
  'source.visual.unavailable.too-large': { es: 'Solo texto: el PDF original es demasiado grande para la revisión visual.', en: 'Text only: the original PDF is too large for visual review.' },
  'source.visual.unavailable.too-many-pages': { es: 'Solo texto: el PDF tiene más páginas de las que admite la revisión visual.', en: 'Text only: the PDF has more pages than visual review supports.' },
  'source.visual.unavailable.encrypted': { es: 'Solo texto: el PDF está cifrado y no se envía como páginas.', en: 'Text only: the PDF is encrypted and is not sent as pages.' },
  'source.visual.unavailable.no-extraction-evidence': { es: 'Solo texto: no se pudo atribuir cada página al texto extraído.', en: 'Text only: the pages could not be attributed to the extracted text.' },
  'source.visual.unavailable.no-bytes-hash': { es: 'Solo texto: este navegador no pudo calcular la huella del archivo original.', en: 'Text only: this browser could not fingerprint the original file.' },
  'source.visual.unavailable.encoding-failed': { es: 'Solo texto: no se pudo preparar el archivo original para enviarlo.', en: 'Text only: the original file could not be prepared for sending.' },
  'source.visual.unavailable.total-limit': { es: 'Solo texto: ya se usó el límite de PDF visuales de esta revisión.', en: 'Text only: this review already used its limit of visual PDFs.' },
  'source.visual.unavailable.request-too-large': { es: 'Solo texto: el texto y el PDF juntos no caben en una solicitud.', en: 'Text only: the text and the PDF together do not fit one request.' },

  'sources.heading': { es: 'Fuentes', en: 'Sources' },
  'sources.none': { es: 'Aún no hay fuentes. Agrega texto pegado o archivos.', en: 'No sources yet. Add pasted text or files.' },
  'composer.heading': { es: 'Agregar texto pegado', en: 'Add pasted text' },
  'composer.title': { es: 'Título de la fuente (opcional)', en: 'Source title (optional)' },
  'composer.text': { es: 'Texto del documento', en: 'Document text' },
  'composer.add': { es: 'Agregar como fuente', en: 'Add as a source' },
  'files.heading': { es: 'Agregar archivos', en: 'Add files' },
  'files.pick': { es: 'Elegir archivos (.txt o PDF con texto)', en: 'Choose files (.txt or text PDF)' },
  'files.hint': {
    es: 'Un PDF debe tener texto seleccionable; no se hace OCR. Si un archivo falla, los demás se conservan.',
    en: 'A PDF must have selectable text; no OCR is done. If one file fails, the others are kept.',
  },
  'files.open': { es: 'Abrir archivo del contrato', en: 'Open contract file' },
  'files.importing': { es: 'Importando…', en: 'Importing…' },
  'source.include': { es: 'Incluir en la revisión', en: 'Include in the review' },
  'source.edit': { es: 'Editar', en: 'Edit' },
  'source.editing': { es: 'Editando', en: 'Editing' },
  'source.remove': { es: 'Quitar', en: 'Remove' },
  'source.title': { es: 'Título', en: 'Title' },
  'source.version': { es: 'Versión (opcional)', en: 'Version (optional)' },
  'source.versionHint': {
    es: 'Si la dejas en blanco, se usa la huella del contenido como versión.',
    en: 'If left blank, the content fingerprint is used as the version.',
  },
  'source.text': { es: 'Texto', en: 'Text' },
  'source.id': { es: 'Identificador', en: 'Identifier' },
  'source.origin.paste': { es: 'texto pegado', en: 'pasted text' },
  'source.origin.file': { es: 'archivo', en: 'file' },
  'source.origin.pdf': { es: 'PDF con texto', en: 'text PDF' },
  'source.edited': { es: 'editado después de importar', en: 'edited after import' },
  'source.excluded': { es: 'no incluida', en: 'not included' },
  'source.chars': { es: '{n} caracteres', en: '{n} characters' },
  'issue.heading': { es: 'No se pudo importar', en: 'Could not import' },
  'issue.dismiss': { es: 'Descartar aviso', en: 'Dismiss notice' },
  'issue.pasted': { es: 'texto pegado', en: 'pasted text' },
  'ingest.EMPTY_INPUT': { es: 'El texto está vacío.', en: 'The text is empty.' },
  'ingest.INPUT_TOO_LARGE': { es: 'Es demasiado grande para una fuente.', en: 'It is too large for one source.' },
  'ingest.ENCODING_ERROR': { es: 'No se pudo leer el archivo.', en: 'The file could not be read.' },
  'ingest.INJECTION_DETECTED': { es: 'Se detectaron instrucciones incrustadas.', en: 'Embedded instructions were detected.' },
  'ingest.UNSUPPORTED_FORMAT': { es: 'Formato no compatible (DOCX/HTML). Pega el texto.', en: 'Unsupported format (DOCX/HTML). Paste the text.' },
  'ingest.PDF_NO_TEXT': { es: 'El PDF no tiene texto seleccionable (no se hace OCR).', en: 'The PDF has no selectable text (no OCR is done).' },
  'ingest.PDF_PARSE_ERROR': { es: 'El PDF no es válido o no se pudo leer.', en: 'The PDF is invalid or could not be read.' },
  'ingest.READ_ERROR': { es: 'No se pudo leer el archivo.', en: 'The file could not be read.' },

  'ctx.heading': { es: 'Contexto opcional', en: 'Optional context' },
  'ctx.intro': {
    es: 'Es aparte de las fuentes y puedes dejarlo vacío. Lo que no llenes queda sin indicar: no se supone nada sobre ti.',
    en: 'It is separate from the sources and you may leave it empty. Anything you leave blank stays unstated: nothing is assumed about you.',
  },
  'ctx.partyType': { es: 'Aceptas como', en: 'You accept as' },
  'ctx.partyType.unset': { es: 'Sin indicar', en: 'Not stated' },
  'ctx.partyType.personal': { es: 'Persona', en: 'An individual' },
  'ctx.partyType.organization': { es: 'Organización', en: 'An organization' },
  'ctx.partyType.other': { es: 'Otro', en: 'Other' },
  'ctx.country': { es: 'País o región (opcional)', en: 'Country or region (optional)' },
  'ctx.usage': { es: 'Uso previsto (opcional)', en: 'Intended use (optional)' },
  'ctx.explanation': { es: 'Explicación libre (opcional)', en: 'Free explanation (optional)' },
  'ctx.note': {
    es: 'Se envía como datos aparte solo cuando inicias la revisión. Orienta la explicación; no limita el análisis.',
    en: 'It is sent as separate data only when you start the review. It guides the explanation; it does not limit the analysis.',
  },

  'action.prepare': { es: 'Preparar revisión', en: 'Prepare review' },
  'action.preparing': { es: 'Preparando…', en: 'Preparing…' },
  'action.included': { es: '{n} fuente(s) incluidas', en: '{n} source(s) included' },

  'handle.found': {
    es: 'Hay una revisión guardada en este navegador. Revisar otros documentos reemplaza ese enlace local; la anterior seguirá en el servidor.',
    en: 'There is a review saved in this browser. Reviewing other documents replaces that local link; the earlier one stays on the server.',
  },
  'handle.corrupt': {
    es: 'El enlace local a la revisión guardada está dañado. No se creó nada nuevo. Descártalo para poder continuar.',
    en: 'The local link to the saved review is damaged. Nothing new was created. Discard it to continue.',
  },
  'handle.unavailable': {
    es: 'Este navegador no permite guardar el enlace a la revisión; no podrás reconectar tras recargar.',
    en: 'This browser does not allow saving the review link; you will not be able to reconnect after a reload.',
  },
  'handle.notSaved': {
    es: 'La revisión se preparó, pero no se pudo guardar su enlace local. Si recargas la página no podrás reconectar.',
    en: 'The review was prepared, but its local link could not be saved. If you reload the page you will not be able to reconnect.',
  },
  'handle.discard': { es: 'Descartar enlace local', en: 'Discard local link' },
  'handle.discardNote': { es: 'El trabajo en el servidor no se borra.', en: 'The work on the server is not deleted.' },

  // ── Problems (local validation)
  'problem.no-sources': { es: 'Incluye al menos una fuente.', en: 'Include at least one source.' },
  'problem.too-many-sources': { es: 'Hay demasiadas fuentes incluidas (máximo 32).', en: 'Too many sources are included (maximum 32).' },
  'problem.blank-text': { es: 'Esta fuente no tiene texto.', en: 'This source has no text.' },
  'problem.invalid-title': { es: 'El título es obligatorio (hasta 300 caracteres, sin saltos de línea).', en: 'A title is required (up to 300 characters, no line breaks).' },
  'problem.invalid-version': { es: 'La versión no es válida (hasta 128 caracteres, sin saltos de línea).', en: 'The version is not valid (up to 128 characters, no line breaks).' },
  'problem.text-too-long': { es: 'Esta fuente supera el límite de 500 KiB.', en: 'This source exceeds the 500 KiB limit.' },
  'problem.total-too-long': { es: 'Entre todas las fuentes superan 600 000 caracteres.', en: 'Together the sources exceed 600,000 characters.' },
  'problem.body-too-large': { es: 'La solicitud es demasiado grande para enviarla.', en: 'The request is too large to send.' },
  'problem.invalid-context': { es: 'El contexto es demasiado largo.', en: 'The context is too long.' },
  'problem.handle-corrupt': { es: 'Descarta primero el enlace local dañado.', en: 'Discard the damaged local link first.' },
  'problem.not-configured': {
    es: 'La revisión no está disponible en esta versión: no hay servicio configurado. No se envió nada.',
    en: 'Review is not available in this version: no service is configured. Nothing was sent.',
  },
  'problem.review-unavailable': {
    es: 'La revisión con IA no está disponible ahora. No se envió nada y tu borrador y tu lectura local siguen intactos. Pulsa «Reintentar disponibilidad» para volver a comprobarlo.',
    en: 'AI review is not available right now. Nothing was sent, and your draft and local reading are intact. Press “Retry availability” to check again.',
  },
  'problem.review-unknown': {
    es: 'No se pudo confirmar si la revisión con IA está disponible. No se envió nada y tu borrador y tu lectura local siguen intactos. Pulsa «Reintentar disponibilidad» para volver a comprobarlo.',
    en: 'Could not confirm whether AI review is available. Nothing was sent, and your draft and local reading are intact. Press “Retry availability” to check again.',
  },
  'problem.private-unavailable': {
    es: 'El guardado privado no está disponible ahora (por ejemplo, el almacenamiento del servidor está lleno). No se guardó nada y tu borrador y tu lectura local siguen intactos.',
    en: 'Private saving is not available right now (for example, the server storage is full). Nothing was saved, and your draft and local reading are intact.',
  },
  'problem.private-unknown': {
    es: 'No se pudo confirmar si el guardado privado está disponible. No se guardó nada y tu borrador y tu lectura local siguen intactos.',
    en: 'Could not confirm whether private saving is available. Nothing was saved, and your draft and local reading are intact.',
  },
  'err.http.private-storage-full': {
    es: 'El almacenamiento privado del servidor está lleno o casi lleno. No se guardó nada. Tu borrador y tu lectura local siguen intactos.',
    en: 'The server private storage is full or nearly full. Nothing was saved. Your draft and local reading are intact.',
  },
  'err.http.private-storage-unavailable': {
    es: 'No se pudo medir el almacenamiento privado del servidor, así que no se guardó nada. Tu borrador y tu lectura local siguen intactos.',
    en: 'The server private storage could not be measured, so nothing was saved. Your draft and local reading are intact.',
  },
  'err.http.private-only-dossier': {
    es: 'Un expediente guardado como privado no puede iniciar ni reanudar una revisión. Inicia una revisión nueva desde el borrador.',
    en: 'A dossier saved as private cannot start or resume a review. Start a new review from the draft.',
  },
  'avail.checking': {
    es: 'Comprobando si la revisión con IA está disponible. Tu borrador y tu lectura local no se ven afectados.',
    en: 'Checking whether AI review is available. Your draft and local reading are not affected.',
  },
  'avail.unavailable': {
    es: 'La revisión con IA no está disponible ahora. No se envió nada. Tu borrador y tu lectura local siguen intactos.',
    en: 'AI review is not available right now. Nothing was sent. Your draft and local reading are intact.',
  },
  'avail.unknown': {
    es: 'No se pudo confirmar si la revisión con IA está disponible. No se envió nada. Tu borrador y tu lectura local siguen intactos.',
    en: 'Could not confirm whether AI review is available. Nothing was sent. Your draft and local reading are intact.',
  },
  'avail.retry': { es: 'Reintentar disponibilidad', en: 'Retry availability' },
  'avail.retrying': { es: 'Comprobando…', en: 'Checking…' },
  'problem.heading': { es: 'Antes de continuar', en: 'Before continuing' },

  // ── Errors from the service
  'err.not-configured': {
    es: 'La revisión no está disponible: no hay servicio configurado en esta versión. No se envió nada.',
    en: 'Review is unavailable: no service is configured in this version. Nothing was sent.',
  },
  'err.network': {
    es: 'No se pudo contactar el servicio. No se inventa ningún resultado. Revisa que esté en marcha e inténtalo de nuevo.',
    en: 'The service could not be reached. No result is invented. Check that it is running and try again.',
  },
  'err.timeout': {
    es: 'El servicio no respondió a tiempo. El trabajo en el servidor, si existe, no se canceló. Reconecta para ver su estado.',
    en: 'The service did not answer in time. Work on the server, if any, was not cancelled. Reconnect to see its state.',
  },
  'err.invalid-response': {
    es: 'La respuesta del servicio no tiene el formato esperado, así que no se muestra.',
    en: 'The service answer does not have the expected format, so it is not shown.',
  },
  'err.identity-mismatch': {
    es: 'La respuesta no coincide con las fuentes que esta página conserva (huella, longitud, versión o identidad del dossier). Se descartó para no mostrar datos de otro trabajo.',
    en: 'The answer does not match the sources this page holds (fingerprint, length, version or dossier identity). It was discarded so data from another job is not shown.',
  },
  'err.generic': { es: 'El servicio respondió con un error ({code}).', en: 'The service answered with an error ({code}).' },
  'err.http.job-not-found': {
    es: 'El servidor no tiene esa revisión (quizá se borraron sus datos). Puedes descartar el enlace local.',
    en: 'The server does not have that review (its data may have been removed). You can discard the local link.',
  },
  'err.http.origin-not-allowed': { es: 'El servidor no permite este origen.', en: 'The server does not allow this origin.' },
  'err.http.payload-too-large': { es: 'La solicitud es demasiado grande para el servidor.', en: 'The request is too large for the server.' },
  'err.http.contract-too-large': { es: 'Los textos superan el límite del servidor.', en: 'The texts exceed the server limit.' },
  'err.http.invalid-media': {
    es: 'El servidor rechazó el PDF original de una fuente (no coincide con su texto o supera los límites de la revisión visual). No se creó nada.',
    en: 'The server rejected the original PDF of a source (it does not match its text or exceeds the visual review limits). Nothing was created.',
  },
  'err.http.visual-too-large-for-request': {
    es: 'El texto y el PDF original juntos no caben en una solicitud al modelo. No se creó nada.',
    en: 'The text and the original PDF together do not fit one request to the model. Nothing was created.',
  },
  'err.http.review-engine-unavailable': { es: 'El motor de revisión no está disponible ahora.', en: 'The review engine is not available right now.' },
  'err.http.job-locked': { es: 'La revisión está en uso por otro proceso; inténtalo de nuevo en un momento.', en: 'The review is in use by another process; try again in a moment.' },
  'err.http.job-record-corrupt': { es: 'El registro de esa revisión en el servidor está dañado.', en: 'The record of that review on the server is damaged.' },
  'err.http.job-record-unreadable': { es: 'No se pudo leer el registro de esa revisión en el servidor.', en: 'The record of that review on the server could not be read.' },
  'err.http.storage-unavailable': { es: 'El almacenamiento del servidor no está disponible.', en: 'Server storage is not available.' },
  'err.http.procedure-unavailable': { es: 'El procedimiento de revisión no está disponible en el servidor.', en: 'The review procedure is not available on the server.' },
  'err.http.procedure-snapshot-unavailable': { es: 'El procedimiento congelado de esta revisión no está disponible o está dañado.', en: 'The frozen procedure of this review is unavailable or damaged.' },
  'err.http.provider-not-configured': { es: 'El servidor no tiene proveedor configurado; no se inició nada.', en: 'The server has no provider configured; nothing was started.' },
  'err.http.spend-not-authorized': { es: 'El servidor no tiene autorizado el gasto; no se inició nada.', en: 'The server has not authorized spending; nothing was started.' },
  'err.http.spend-ceiling-not-configured': { es: 'El servidor no tiene un tope de gasto válido; no se inició nada.', en: 'The server has no valid spend ceiling; nothing was started.' },
  'err.http.ledger-unreadable': { es: 'El servidor no puede leer su registro de gasto; no se inició nada.', en: 'The server cannot read its spend ledger; nothing was started.' },
  'err.unavailableNote': { es: 'Volver a intentarlo no ayuda si es un tema de configuración; avisa a quien administra el servicio.', en: 'Trying again does not help if this is a configuration matter; tell whoever runs the service.' },

  // ── Job screen
  'job.aria': { es: 'Estado de la revisión', en: 'Review status' },
  'job.heading': { es: 'Revisión', en: 'Review' },
  'job.editDraft': { es: 'Volver al borrador', en: 'Back to the draft' },
  'job.home': { es: 'Ir al inicio', en: 'Go to start' },
  'job.loading': { es: 'Consultando el estado en el servidor…', en: 'Reading the state from the server…' },
  'job.noEnvelope': { es: 'Aún no se tiene el estado de la revisión.', en: 'The review state is not available yet.' },
  'job.state': { es: 'Estado técnico', en: 'Technical state' },
  'job.strategy': { es: 'Estrategia (la elige el servidor)', en: 'Strategy (chosen by the server)' },
  'job.id': { es: 'Identificador del trabajo', en: 'Job identifier' },
  'job.techNote': {
    es: 'Terminar técnicamente no certifica que la lectura sea correcta ni es asesoría legal. Puede haber fuentes faltantes o puntos sin resolver.',
    en: 'Technical completion does not certify that the reading is correct and is not legal advice. Sources may be missing and points may be unresolved.',
  },
  'job.runDisclosure': {
    es: 'Iniciar la revisión envía las fuentes y el contexto guardados a un modelo de IA mediante un proveedor externo. No se envía nada por abrir esta pantalla, cambiar de idioma o consultar el estado.',
    en: 'Starting the review sends the stored sources and context to an AI model through an external provider. Nothing is sent by opening this screen or reading the state.',
  },
  'job.paidChecking': { es: 'Comprobando si la revisión con IA está disponible…', en: 'Checking whether AI review is available…' },
  'job.run': { es: 'Iniciar revisión con el modelo', en: 'Start review with the model' },
  'job.resume': { es: 'Reanudar', en: 'Resume' },
  'job.resumeNote': {
    es: 'Reanudar no repite tareas ya terminadas ni reintenta las de resultado desconocido.',
    en: 'Resuming does not repeat finished tasks and does not retry tasks with an unknown outcome.',
  },
  'job.cancel': { es: 'Cancelar revisión', en: 'Cancel review' },
  'job.cancelConfirm': { es: 'Sí, cancelar', en: 'Yes, cancel' },
  'job.cancelKeep': { es: 'No cancelar', en: 'Do not cancel' },
  'job.cancelNote': {
    es: 'Cancelar no inicia tareas nuevas y conserva lo ya obtenido, pero una tarea en curso puede terminar con resultado desconocido.',
    en: 'Cancelling starts no new tasks and keeps what was obtained, but a task in progress may end with an unknown outcome.',
  },
  'job.cancelRequested': { es: 'Se pidió cancelar: no se iniciarán tareas nuevas.', en: 'Cancellation was requested: no new tasks will start.' },
  'job.refresh': { es: 'Actualizar estado', en: 'Refresh state' },
  'job.reconnect': { es: 'Reconectar', en: 'Reconnect' },
  'job.reconnectNote': {
    es: 'Reconectar solo consulta el último estado guardado de esta revisión. No la vuelve a ejecutar ni pide trabajo nuevo al modelo, y no promete que la revisión vaya a continuar.',
    en: 'Reconnect only checks the last saved state of this review. It does not run the review again or request new work from the model, and it does not promise that the review will continue.',
  },
  'job.reconnectNoteEvidence': {
    es: 'Lo que la revisión haya retenido se ve en esta pantalla.',
    en: 'Whatever the review retained is shown on this screen.',
  },
  'job.reconnectNoteSave': {
    es: 'Puedes guardar esta revisión en este dispositivo o exportar el informe con lo disponible.',
    en: 'You can save this review on this device or export the report with what is available.',
  },
  'job.reconnectNoteSaveOnly': {
    es: 'Puedes guardar esta revisión en este dispositivo con lo disponible.',
    en: 'You can save this review on this device with what is available.',
  },
  'job.reconnectNoteExportOnly': {
    es: 'Puedes exportar el informe con lo disponible.',
    en: 'You can export the report with what is available.',
  },
  'job.stopMonitoring': { es: 'Dejar de seguir en esta pantalla', en: 'Stop following on this screen' },
  'job.nav.label': { es: 'En esta página', en: 'On this page' },
  'job.nav.state': { es: 'Estado del trabajo', en: 'Job state' },
  'job.nav.semantic': { es: 'Interpretaciones y juicio del modelo', en: 'Interpretations and model judgment' },
  'job.nav.questions': { es: 'Puntos abiertos', en: 'Open points' },
  'job.nav.compare': { es: 'Comparación con la revisión anterior', en: 'Comparison with the earlier review' },
  'job.line.processing': {
    es: 'En proceso: el servidor sigue trabajando en esta revisión. No hay resultados todavía.',
    en: 'Processing: the server is still working on this review. No results yet.',
  },
  'job.line.processingPartial': {
    es: 'En proceso: el servidor sigue trabajando en esta revisión. Los resultados de abajo son parciales y pueden cambiar.',
    en: 'Processing: the server is still working on this review. The results below are partial and may change.',
  },
  'job.line.completed': {
    es: 'Terminada: el procesamiento acabó. Los resultados de abajo son lo que la revisión retuvo.',
    en: 'Finished: processing is complete. The results below are what the review retained.',
  },
  'job.line.idle': {
    es: 'Sin procesar: ningún proceso del servidor la ejecuta ahora (estado: {state}).',
    en: 'Not processing: no server process is running it now (state: {state}).',
  },
  'job.line.idleResults': {
    es: 'Los resultados de abajo son lo que se retuvo hasta ahora.',
    en: 'The results below are what was retained so far.',
  },
  'job.working': { es: 'Trabajando…', en: 'Working…' },
  'job.monitoring': { es: 'Siguiendo el avance en el servidor (consultas de solo lectura).', en: 'Following progress on the server (read-only polling).' },
  'job.notMonitoring': { es: 'Esta pantalla no está siguiendo el avance. Actualiza para ver el estado actual.', en: 'This screen is not following progress. Refresh to see the current state.' },
  'job.stopped.no-scheduler': {
    es: 'Hay tareas marcadas como en curso, pero ningún proceso activo del servidor las ejecuta. Se dejó de consultar; reanuda de forma explícita si quieres.',
    en: 'Some tasks are marked as running, but no active server process is running them. Polling stopped; resume explicitly if you want.',
  },
  'job.stopped.connection': {
    es: 'Se perdió la conexión varias veces seguidas. Se dejó de consultar; el trabajo del servidor no se canceló. Reconecta para continuar.',
    en: 'The connection failed several times in a row. Polling stopped; the server work was not cancelled. Reconnect to continue.',
  },
  'job.stopped.time-limit': {
    es: 'Se alcanzó el tiempo máximo de seguimiento en esta pantalla. El trabajo del servidor sigue su curso. Reconecta para continuar.',
    en: 'The maximum following time on this screen was reached. The server work continues. Reconnect to continue.',
  },
  'job.schedulerActive': { es: 'Hay un proceso activo ejecutando la revisión en el servidor.', en: 'An active process is running the review on the server.' },
  'job.schedulerIdle': { es: 'Ningún proceso del servidor la está ejecutando ahora.', en: 'No server process is running it right now.' },
  'job.lastFailure': { es: 'Último fallo en segundo plano ({action}): {code}', en: 'Last background failure ({action}): {code}' },
  'job.conditions': { es: 'Condiciones registradas', en: 'Recorded conditions' },
  'job.stoppingReasons': { es: 'Propuestas pospuestas o rechazadas', en: 'Deferred or rejected proposals' },
  'job.proceduresUnavailable': { es: 'Procedimiento no verificado ({code})', en: 'Procedure not verified ({code})' },

  'state.queued': { es: 'en cola', en: 'queued' },
  'state.running': { es: 'en curso', en: 'running' },
  'state.completed': { es: 'terminada', en: 'completed' },
  'state.partial': { es: 'parcial', en: 'partial' },
  'state.failed': { es: 'fallida', en: 'failed' },
  'state.cancelled': { es: 'cancelada', en: 'cancelled' },
  'state.outcome-unknown': { es: 'resultado desconocido', en: 'outcome unknown' },
  'state.outcome-unknown.note': {
    es: 'El proveedor pudo haber terminado el trabajo; no se sabe. Se conserva lo retenido y no se reintenta solo.',
    en: 'The provider may have finished the work; it is not known. What was retained is kept and nothing is retried automatically.',
  },

  'tasks.heading': { es: 'Tareas', en: 'Tasks' },
  'task.kind': { es: 'tipo', en: 'kind' },
  'task.dependsOn': { es: 'depende de', en: 'depends on' },
  'task.blockedBy': { es: 'bloqueada por', en: 'blocked by' },
  'task.interrupted': { es: 'Se interrumpió antes de terminar y se volverá a ejecutar al reanudar.', en: 'It was interrupted before finishing and will run again on resume.' },
  'task.error': { es: 'Error', en: 'Error' },
  'task.noResult': { es: 'Sin resultado retenido.', en: 'No retained result.' },
  'task.retainedResult': { es: 'Resultado retenido', en: 'Retained result' },
  'task.retainedPartial': { es: 'Resultado parcial retenido', en: 'Retained partial result' },
  'task.claims.zero': {
    es: 'La tarea terminó y no reportó afirmaciones. Eso no demuestra que no haya nada relevante.',
    en: 'The task finished and reported no claims. That does not show that nothing is relevant.',
  },
  'task.claims.count': { es: '{n} afirmación(es) reportada(s)', en: '{n} claim(s) reported' },
  'task.claims.partialCount': { es: '{n} afirmación(es) en un resultado parcial', en: '{n} claim(s) in a partial result' },
  'task.claims.show': { es: 'Ver afirmaciones', en: 'Show claims' },
  'task.claims.untrusted': { es: 'El texto de las afirmaciones viene del modelo; revísalo contra las fuentes.', en: 'The claim text comes from the model; check it against the sources.' },
  'task.claims.unreadable': { es: 'Hay un resultado retenido sin una lista de afirmaciones legible.', en: 'A result is retained without a readable list of claims.' },
  'task.status': { es: 'estado reportado', en: 'reported status' },
  'task.graphValid': { es: 'Grafo de afirmaciones validado', en: 'Claim graph validated' },
  'task.graphNotValid': { es: 'Grafo de afirmaciones no validado', en: 'Claim graph not validated' },
  'task.issues': { es: '{n} aviso(s) de la etapa', en: '{n} stage notice(s)' },
  'task.rawNotRetained': {
    es: 'Esta app no pudo guardar la respuesta cruda del proveedor en su propio servicio. Las afirmaciones retenidas siguen disponibles. Esto no dice qué conservó o no el proveedor externo.',
    en: 'This app could not save the provider\'s raw response in its own service. The retained claims remain available. This does not say what the external provider did or did not keep.',
  },

  'retained.heading': { es: 'Lo que conserva esta revisión', en: 'What this review retains' },
  'retained.sources': { es: 'Fuentes', en: 'Sources' },
  'retained.version': { es: 'versión', en: 'version' },
  'retained.length': { es: 'longitud', en: 'length' },
  'retained.hash': { es: 'huella SHA-256', en: 'SHA-256 fingerprint' },
  'retained.provenance': { es: 'procedencia', en: 'provenance' },
  'retained.dossier': { es: 'Identidad del conjunto', en: 'Set identity' },
  'retained.context': { es: 'Contexto', en: 'Context' },
  'retained.contextAbsent': { es: 'Sin contexto: no se indicó nada.', en: 'No context: nothing was stated.' },
  'retained.showText': { es: 'Ver el texto exacto', en: 'Show the exact text' },
  'changeImpact.note': { es: 'El servidor reporta información de cambios respecto a una revisión previa (no se detalla en esta pantalla).', en: 'The server reports change information against a previous review (not detailed on this screen).' },

  // ── S9c: one explicit "Review documents" action
  'action.review': { es: 'Revisar documentos', en: 'Bring a guide' },
  'action.reviewing': { es: 'Revisando…', en: 'Reviewing…' },
  'action.reviewNote': {
    es: 'Un solo clic guarda las fuentes en el servidor de esta app y de inmediato inicia la revisión con el modelo.',
    en: 'This button opens an invitation and sends nothing. Only "Send selected sources for AI review" there saves the sources on this app\'s server and starts the review with the model.',
  },
  'revision.link': {
    es: 'Es una revisión de la anterior (mostrar qué afirmaciones se ven afectadas por el cambio)',
    en: 'This is a revision of the previous review (show which claims the change affects)',
  },
  'revision.linkNote': {
    es: 'Solo se vincula si las fuentes o el contexto cambiaron. Si son idénticos se reabre la misma revisión, sin vincularla consigo misma.',
    en: 'It is linked only if the sources or the context changed. If they are identical the same review is reopened, not linked to itself.',
  },
  'err.http.previous-job-not-found': {
    es: 'La revisión anterior ya no está en el servidor. Descarta el enlace local o desmarca «Es una revisión de la anterior».',
    en: 'The previous review is no longer on the server. Discard the local link or untick "This is a revision of the previous review".',
  },
  'err.http.previous-job-unavailable': {
    es: 'No se pudo leer la revisión anterior en el servidor, así que no se creó nada. Desmarca «Es una revisión de la anterior» para continuar sin vincular.',
    en: 'The previous review could not be read on the server, so nothing was created. Untick "This is a revision of the previous review" to continue without linking.',
  },
  'err.http.lineage-conflict': {
    es: 'Esa revisión ya está vinculada de otra forma y no se cambió su historial.',
    en: 'That review is already linked differently and its history was not changed.',
  },
  'err.http.invalid-previous-job-id': { es: 'El enlace a la revisión anterior no es válido.', en: 'The link to the previous review is not valid.' },

  // ── S9c: results
  'ev.heading': { es: 'Resultados de la revisión', en: 'Review results' },
  'ev.disclaimer': {
    es: 'Lo que sigue es la lectura de un modelo de IA: no es una conclusión legal ni una certificación. Que una cita aparezca localizada solo quiere decir que ese texto está en esa posición de la fuente; no confirma que la interpretación sea correcta.',
    en: 'What follows is the reading of an AI model: it is not a legal conclusion or a certification. A quote shown as located only means that this text is at that position of the source; it does not confirm that the interpretation is correct.',
  },
  'ev.outcome.notStarted': { es: 'La revisión aún no ha empezado, así que todavía no hay resultados.', en: 'The review has not started yet, so there are no results yet.' },
  'ev.outcome.inProgress': {
    es: 'La revisión está en curso. Todavía no hay afirmaciones retenidas; eso no significa que no vayan a aparecer.',
    en: 'The review is in progress. No claims are retained yet; that does not mean none will appear.',
  },
  'ev.outcome.completeZero': {
    es: 'La revisión terminó técnicamente y no reportó afirmaciones. Eso no demuestra que no haya nada relevante en los documentos.',
    en: 'The review finished technically and reported no claims. That does not show that nothing in the documents is relevant.',
  },
  'ev.outcome.unknown': {
    es: 'No se sabe qué habría encontrado la revisión: no terminó o no retuvo afirmaciones. Esto no equivale a cero hallazgos.',
    en: 'It is not known what the review would have found: it did not finish or retained no claims. This is not the same as zero findings.',
  },
  'ev.outcome.unreadable': {
    es: 'Hay un resultado retenido, pero no se puede leer con el formato esperado, así que no se muestra como hallazgos. Los detalles técnicos siguen disponibles abajo.',
    en: 'A result is retained, but it cannot be read in the expected format, so it is not shown as findings. The technical details remain available below.',
  },
  'ev.incomplete': {
    es: 'La revisión no está completa o quedó recortada: lo que se muestra puede ser parcial y partes de los documentos pueden no haberse leído.',
    en: 'The review is not complete or was cut short: what is shown may be partial and parts of the documents may not have been read.',
  },
  'ev.stages.heading': { es: 'Estado de las etapas', en: 'Stage status' },
  'ev.stage.global': { es: 'Lectura global', en: 'Global reading' },
  'ev.stage.specialist': { es: 'Lectura especializada', en: 'Specialist reading' },
  'ev.stage.omission': { es: 'Búsqueda de omisiones', en: 'Omission check' },
  'ev.stage.challenge': { es: 'Objeciones', en: 'Challenge' },
  'ev.stage.reconcile': { es: 'Reconciliación final', en: 'Final reconciliation' },
  'ev.stage.adviser': { es: 'Asesoría de planificación', en: 'Planning advice' },
  'ev.stage.executor': { es: 'Ejecución de lo planificado', en: 'Execution of the plan' },
  'ev.stage.settle': { es: 'Paso local de orden', en: 'Local ordering step' },
  'ev.stage.other': { es: 'Etapa', en: 'Stage' },
  'ev.stage.numbered': { es: '{name} ({i} de {n})', en: '{name} ({i} of {n})' },
  'ev.stage.claimsCount': { es: '{n} afirmación(es)', en: '{n} claim(s)' },
  'ev.stage.partialRecord': { es: 'resultado parcial retenido', en: 'partial result retained' },
  'ev.stage.noClaimsComplete': { es: 'Terminó y no reportó afirmaciones propias.', en: 'It finished and reported no claims of its own.' },
  'ev.stage.noClaimsOther': { es: 'No retuvo afirmaciones.', en: 'It retained no claims.' },
  'ev.stage.truncated': { es: 'La salida se cortó por límite de longitud.', en: 'The output was cut off by a length limit.' },
  'ev.stage.reported': { es: 'Estado que reporta la etapa', en: 'Status the stage reports' },
  'ev.final.heading': { es: 'Conclusiones de la reconciliación final', en: 'Conclusions of the final reconciliation' },
  'ev.final.note': {
    es: 'Es la etapa que reconcilia las lecturas anteriores. Sigue siendo salida del modelo, no un veredicto.',
    en: 'This is the stage that reconciles the earlier readings. It is still model output, not a verdict.',
  },
  'ev.final.emptyButProvisional': {
    es: 'La reconciliación final no conservó afirmaciones. Las lecturas de etapas anteriores aparecen aparte como provisionales.',
    en: 'The final reconciliation kept no claims. The readings of earlier stages appear separately as provisional.',
  },
  'ev.final.none': { es: 'La reconciliación final terminó sin afirmaciones propias.', en: 'The final reconciliation ended with no claims of its own.' },
  'ev.prov.heading': { es: 'Lecturas provisionales por etapa', en: 'Provisional readings by stage' },
  'ev.prov.note': {
    es: 'No hay una reconciliación final utilizable. Cada lectura se muestra por separado y con su etapa: no se combinan, no son un consenso y pueden contradecirse.',
    en: 'There is no usable final reconciliation. Each reading is shown separately with its stage: they are not combined, are not a consensus and may contradict each other.',
  },
  'ev.prov.reconcileUnavailable': {
    es: 'La reconciliación final no está disponible o no terminó.',
    en: 'The final reconciliation is not available or did not finish.',
  },
  'ev.earlier.summary': { es: 'Lecturas de etapas anteriores (provisionales)', en: 'Readings of earlier stages (provisional)' },
  'ev.claim.n': { es: 'Afirmación {n}', en: 'Claim {n}' },
  'ev.claim.noAssertion': { es: '(esta afirmación no trae texto)', en: '(this claim carries no text)' },
  'ev.claim.unchecked': {
    es: 'El motor no pudo comprobar la ubicación de alguna cita de esta afirmación. No es una valoración de su contenido.',
    en: 'The engine could not check the location of at least one quote of this claim. It is not an assessment of its content.',
  },
  'ev.claim.noEvidence': { es: 'No aportó citas.', en: 'No quotes were provided.' },
  'ev.claim.evidenceSummary': { es: 'Citas, condiciones y detalle', en: 'Quotes, conditions and detail' },
  'ev.claim.counts': { es: '{s} a favor, {c} en contra o que matizan', en: '{s} supporting, {c} against or qualifying' },
  'ev.field.actor': { es: 'Quién', en: 'Who' },
  'ev.field.scope': { es: 'Alcance', en: 'Scope' },
  'ev.field.conditions': { es: 'Condiciones', en: 'Conditions' },
  'ev.field.exceptions': { es: 'Excepciones', en: 'Exceptions' },
  'ev.field.missingPremises': { es: 'Premisas que faltan', en: 'Missing premises' },
  'ev.field.alternatives': { es: 'Otras interpretaciones posibles', en: 'Other possible readings' },
  'ev.field.supporting': { es: 'Citas que la respaldan', en: 'Quotes that support it' },
  'ev.field.counter': { es: 'Citas en contra o que la matizan', en: 'Quotes against it or qualifying it' },
  'ev.field.detail': { es: 'Más detalle del modelo', en: 'More model detail' },
  'ev.field.evidence': { es: 'Citas de este punto', en: 'Quotes for this point' },
  'ev.span.source': { es: 'Fuente', en: 'Source' },
  'ev.span.version': { es: 'versión', en: 'version' },
  'ev.span.position': { es: 'posición UTF-16 {start}–{end}', en: 'UTF-16 position {start}–{end}' },
  'ev.span.located': { es: 'Cita localizada en la fuente conservada', en: 'Quote located in the retained source' },
  'ev.span.unavailable': { es: 'Ubicación no disponible', en: 'Location not available' },
  'ev.span.claimed': { es: 'Texto que el modelo dice citar (no localizado)', en: 'Text the model says it quotes (not located)' },
  'ev.span.reason.malformed': { es: 'la cita no trae todos los datos de ubicación', en: 'the quote does not carry all location data' },
  'ev.span.reason.unknown-source': { es: 'no corresponde a ninguna fuente conservada', en: 'it does not match any retained source' },
  'ev.span.reason.version-mismatch': { es: 'la versión no coincide con la fuente conservada', en: 'the version does not match the retained source' },
  'ev.span.reason.hash-mismatch': { es: 'la huella no coincide con la fuente conservada', en: 'the fingerprint does not match the retained source' },
  'ev.span.reason.out-of-range': { es: 'las posiciones quedan fuera del texto de la fuente', en: 'the positions fall outside the source text' },
  'ev.span.reason.literal-mismatch': { es: 'el texto citado no es el que está en esas posiciones de la fuente', en: 'the quoted text is not what sits at those positions of the source' },
  'ev.missing.sources': { es: 'Fuentes que podrían faltar', en: 'Sources that may be missing' },
  'ev.missing.sourcesNote': {
    es: 'Documentos que la lectura señala como mencionados pero no incluidos. Si faltan, las conclusiones pueden ser incompletas.',
    en: 'Documents the reading points to as mentioned but not included. If they are missing, the conclusions may be incomplete.',
  },
  'ev.missing.premises': { es: 'Premisas que faltan', en: 'Missing premises' },
  'ev.disputes.heading': { es: 'Desacuerdos y puntos sin resolver', en: 'Disagreements and unresolved points' },
  'ev.disputes.none': { es: 'Ninguna etapa reportó desacuerdos. Eso no garantiza que no los haya.', en: 'No stage reported disagreements. That does not guarantee there are none.' },
  'ev.dispute.n': { es: 'Desacuerdo {n}', en: 'Disagreement {n}' },
  'ev.dispute.status': { es: 'Estado que reporta el modelo', en: 'Status the model reports' },
  'ev.dispute.about': { es: 'Sobre la afirmación', en: 'About the claim' },
  'ev.objection.heading': { es: 'Objeción abierta sobre esta afirmación', en: 'Open objection to this claim' },
  'ev.objection.note': {
    es: 'Una etapa de la revisión cuestionó esta afirmación y el punto no está resuelto. Es salida del modelo: no demuestra que la objeción ni la afirmación tengan razón.',
    en: 'A stage of the review questioned this claim and the point is not resolved. It is model output: it does not show that either the objection or the claim is right.',
  },
  'ev.objection.from': { es: 'Registrada en: {stage}', en: 'Recorded in: {stage}' },
  'ev.objection.noDetail': {
    es: 'El registro de esta objeción no trae una explicación ni una lectura alternativa.',
    en: 'The record of this objection carries no explanation or alternative reading.',
  },
  'ev.objection.quotes': { es: 'Citas de esta objeción', en: 'Quotes of this objection' },
  'ev.resolutions.heading': { es: 'Resoluciones que propone el modelo', en: 'Resolutions the model proposes' },
  'ev.coverage.heading': { es: 'Qué fuentes examinó la lectura', en: 'Which sources the reading examined' },
  'ev.coverage.examined': { es: 'examinada', en: 'examined' },
  'ev.coverage.unknown': { es: 'sin determinar', en: 'undetermined' },
  'ev.coverage.mismatch': { es: 'no coincide con la fuente conservada', en: 'does not match the retained source' },
  'ev.calc.heading': { es: 'Cálculos con fuentes', en: 'Sourced calculations' },
  'ev.calc.note': {
    es: 'Un cálculo es condicional a las premisas registradas. No establece que la cláusula aplique ni un efecto legal.',
    en: 'A calculation is conditional on the recorded premises. It does not establish that the clause applies or any legal effect.',
  },
  'ev.calc.quantity': { es: 'Cantidad', en: 'Quantity' },
  'ev.calc.deadline': { es: 'Plazo', en: 'Deadline' },
  'ev.calc.computed': { es: 'calculado, condicional a las premisas', en: 'computed, conditional on the premises' },
  'ev.calc.unresolved': { es: 'sin resolver', en: 'unresolved' },
  'ev.calc.invalid': { es: 'no válido', en: 'invalid' },
  'ev.calc.value': { es: 'Resultado', en: 'Result' },
  'ev.calc.date': { es: 'Fecha', en: 'Date' },
  'ev.calc.noValue': { es: 'No hay valor ni fecha: el cálculo no se completó.', en: 'There is no value or date: the calculation was not completed.' },
  'ev.calc.operation': { es: 'Operación', en: 'Operation' },
  'ev.calc.operands': { es: 'Datos tomados de las fuentes', en: 'Data taken from the sources' },
  'ev.calc.premises': { es: 'Premisas registradas', en: 'Recorded premises' },
  'ev.calc.optional': { es: 'Premisas opcionales sin resolver', en: 'Unresolved optional premises' },
  'ev.calc.pending': { es: 'Premisas pendientes', en: 'Pending premises' },
  'ev.calc.issues': { es: 'Motivos', en: 'Reasons' },
  'ev.calc.anchor': { es: 'Fecha de partida', en: 'Starting date' },
  'ev.calc.duration': { es: 'Duración', en: 'Duration' },
  'ev.calc.convention': { es: 'Convención de conteo', en: 'Counting convention' },
  'ev.calc.qualification': { es: 'Citas que lo matizan', en: 'Quotes that qualify it' },
  'ev.calc.basis': { es: 'Citas de la base del cálculo', en: 'Quotes at the basis of the calculation' },
  'ev.calc.unreadable': { es: '{n} resultado(s) de cálculo no se pudieron leer y no se muestran.', en: '{n} calculation result(s) could not be read and are not shown.' },
  'ev.calc.role': { es: 'papel', en: 'role' },
  'ev.premise.required': { es: 'requerida', en: 'required' },
  'ev.premise.optional': { es: 'opcional', en: 'optional' },
  'ev.premise.status': { es: 'estado', en: 'status' },
  'ev.premise.supplied': { es: 'dada por ti', en: 'supplied by you' },
  'ev.premise.source-supported': { es: 'respaldada por una cita', en: 'backed by a quote' },
  'ev.premise.unresolved': { es: 'sin resolver', en: 'unresolved' },
  'ev.premise.contradicted': { es: 'contradicha', en: 'contradicted' },
  'ev.retention.booking': {
    es: 'El registro de gasto de una llamada al proveedor no quedó guardado en este servicio. Su estado real es desconocido y no se hizo ninguna petición nueva al modelo.',
    en: 'The spend record of a provider call was not saved by this service. Its real state is unknown and no new request was made to the model.',
  },
  'ev.retention.outcomeUnknown': {
    es: 'Hay llamadas al proveedor cuyo resultado no se conoce. No se reintentan solas.',
    en: 'Some provider calls have an unknown outcome. They are not retried automatically.',
  },
  'ev.stageError': { es: 'Esta etapa terminó con un error: {code}', en: 'This stage ended with an error: {code}' },
  'impact.heading': { es: 'Cambios respecto a la revisión anterior', en: 'Changes since the previous review' },
  'impact.note': {
    es: 'Es información mecánica sobre qué entradas cambiaron. «Sin cambios» no significa que la afirmación se haya vuelto a verificar ni que siga siendo cierta.',
    en: 'This is mechanical information about which inputs changed. "Unchanged" does not mean the claim was verified again or that it is still true.',
  },
  'impact.unavailable': { es: 'No se pudo calcular el efecto del cambio ({reason}).', en: 'The effect of the change could not be computed ({reason}).' },
  'impact.unreadable': { es: 'La información de cambios que reporta el servidor no se puede leer.', en: 'The change information the server reports cannot be read.' },
  'impact.stale': { es: 'Afirmaciones anteriores afectadas por el cambio', en: 'Previous claims affected by the change' },
  'impact.unchanged': { es: 'Afirmaciones anteriores sin cambios en sus entradas rastreadas', en: 'Previous claims with no change in their tracked inputs' },
  'impact.claimsNote': {
    es: 'Se muestran los identificadores de afirmación de la revisión anterior; esta pantalla no conserva su texto.',
    en: 'Claim identifiers of the previous review are shown; this screen does not keep their text.',
  },
  'impact.reason.context-changed': { es: 'cambió el contexto', en: 'the context changed' },
  'impact.reason.source-removed': { es: 'se quitó la fuente {doc}', en: 'source {doc} was removed' },
  'impact.reason.source-changed': { es: 'cambió la fuente {doc} ({fields})', en: 'source {doc} changed ({fields})' },
  'impact.reason.dossier-changed': { es: 'cambió el conjunto de fuentes', en: 'the set of sources changed' },
  'impact.reason.upstream-stale': { es: 'depende de la afirmación {claim}, que quedó afectada', en: 'it depends on claim {claim}, which was affected' },
  'impact.reason.other': { es: 'motivo registrado: {code}', en: 'recorded reason: {code}' },
  'impact.dossier.added': { es: 'añadidas: {list}', en: 'added: {list}' },
  'impact.dossier.removed': { es: 'quitadas: {list}', en: 'removed: {list}' },
  'impact.dossier.reordered': { es: 'cambió el orden', en: 'the order changed' },
  'src.heading': { es: 'Documentos revisados', en: 'Reviewed documents' },
  'src.openText': { es: 'Ver el texto exacto', en: 'Show the exact text' },
  'ctx.facts.heading': { es: 'Contexto que indicaste', en: 'Context you stated' },
  'ctx.facts.none': { es: 'No indicaste contexto.', en: 'You stated no context.' },
  'ctx.facts.truncated': { es: 'Hay más datos de contexto que no se muestran aquí.', en: 'There is more context data that is not shown here.' },
  'ctx.fact.knownFacts.partyType': { es: 'Aceptas como', en: 'You accept as' },
  'ctx.fact.knownFacts.country': { es: 'País o región', en: 'Country or region' },
  'ctx.fact.knownFacts.usage': { es: 'Uso previsto', en: 'Intended use' },
  'ctx.fact.explanation': { es: 'Explicación', en: 'Explanation' },
  'ctx.fact.intendedUse': { es: 'Uso previsto', en: 'Intended use' },
  'ctx.value.personal': { es: 'Persona', en: 'An individual' },
  'ctx.value.organization': { es: 'Organización', en: 'An organization' },
  'ctx.value.other': { es: 'Otro', en: 'Other' },
  'prov.heading': { es: 'Detalles técnicos y procedencia', en: 'Technical details and provenance' },
  'prov.intro': {
    es: 'Es opcional: identificadores, etapas, huellas y datos de ejecución. Nada de esto indica que la lectura sea correcta.',
    en: 'This is optional: identifiers, stages, fingerprints and run data. None of it indicates that the reading is correct.',
  },
  'prov.stages': { es: 'Etapas y tareas', en: 'Stages and tasks' },
  'prov.previousJob': { es: 'Revisión anterior vinculada', en: 'Linked previous review' },
  'prov.taskId': { es: 'tarea', en: 'task' },
  'prov.noRecord': { es: 'Sin resultado retenido.', en: 'No retained result.' },
  'prov.unreadableRecord': { es: 'Hay un resultado retenido, pero no se pudo leer con el formato esperado.', en: 'A result is retained but could not be read in the expected format.' },
  'prov.extra': { es: 'Campos adicionales de la etapa', en: 'Additional stage fields' },
  'prov.stageNotices': { es: 'Avisos de la etapa', en: 'Stage notices' },

  // ── S9d: keep this review locally
  'save.heading': { es: 'Conservar esta revisión', en: 'Keep this review' },
  'save.btn': { es: 'Guardar esta revisión en este dispositivo', en: 'Save this review on this device' },
  'save.note': {
    es: 'Guarda una copia exacta de lo que ves ahora (documentos, contexto, resultados y el estado observado) solo en este navegador. Para conservar también los PDF originales, puede leerlos del servidor de esta app (solo lectura). No envía tus textos a ningún modelo y no inicia, reanuda ni ejecuta trabajo de revisión.',
    en: 'Saves an exact copy of what you see now (documents, context, results and the observed state) only in this browser. To also keep the original PDFs, it may read them from this app\'s server (read-only). It sends your text to no model and does not start, resume or run any review work.',
  },
  'save.saving': { es: 'Guardando…', en: 'Saving…' },
  'save.saved': {
    es: 'Guardada. Se conservó el estado observado ({state}) a las {time}.',
    en: 'Saved. The observed state ({state}) at {time} was kept.',
  },
  'save.duplicate': {
    es: 'Esta misma versión ya estaba guardada ({time}); no se duplicó.',
    en: 'This exact version was already saved ({time}); it was not duplicated.',
  },
  'save.error.unavailable': {
    es: 'Este navegador no permite guardar localmente. No se guardó nada.',
    en: 'This browser does not allow saving locally. Nothing was saved.',
  },
  'save.error.quota': {
    es: 'No hay espacio local suficiente. No se guardó nada y lo guardado antes sigue igual.',
    en: 'There is not enough local space. Nothing was saved and what was saved before is unchanged.',
  },
  'save.error.index-damaged': {
    es: 'El índice local de revisiones guardadas está dañado. No se guardó nada para no perder lo que haya; revísalo en «Guardados».',
    en: 'The local index of saved reviews is damaged. Nothing was saved so nothing there is lost; check it in "Saved".',
  },
  'save.error.invalid': {
    es: 'Esta revisión no pasó la verificación de huellas y longitudes, así que no se guardó.',
    en: 'This review did not pass the fingerprint and length check, so it was not saved.',
  },
  'save.error.existing-damaged': {
    es: 'Ya hay una copia dañada de esta misma versión; no se sobrescribió. Elimínala en «Guardados».',
    en: 'A damaged copy of this same version already exists; it was not overwritten. Delete it in "Saved".',
  },
  'save.error.write-failed': {
    es: 'No se pudo escribir en el almacenamiento local. No se guardó nada y lo anterior sigue igual.',
    en: 'Local storage could not be written. Nothing was saved and what was there before is unchanged.',
  },
  'save.error.verify-failed': {
    es: 'Se escribió, pero al releerla no pasó la verificación, así que se revirtió. No se guardó nada.',
    en: 'It was written, but did not pass verification when read back, so it was reverted. Nothing was saved.',
  },
  'rx.btn': { es: 'Exportar informe HTML', en: 'Export HTML report' },
  'rx.note': {
    es: 'El informe se genera en este dispositivo y se descarga como archivo. No se sube ni se comparte.',
    en: 'The report is generated on this device and downloaded as a file. It is not uploaded or shared.',
  },
  'rx.done': { es: 'Se descargó {file}.', en: 'Downloaded {file}.' },
  'rx.fail': { es: 'No se pudo exportar el informe. No se descargó nada.', en: 'The report could not be exported. Nothing was downloaded.' },

  // ── S9d: retained (offline) view
  'ret.heading': { es: 'Revisión guardada (copia sin conexión)', en: 'Saved review (offline copy)' },
  'ret.banner': {
    es: 'Copia guardada en este dispositivo el {time}. Se muestra sin conexión: por sí sola no inicia, reanuda ni consulta nada.',
    en: 'Copy saved on this device on {time}. It is shown offline: by itself it starts, resumes and queries nothing.',
  },
  'ret.observed': {
    es: 'Estado observado al guardar: {state} (revisión {rev} del trabajo).',
    en: 'State observed when saved: {state} (revision {rev} of the job).',
  },
  'ret.tense': {
    es: 'Todo lo que sigue describe ese momento: «en curso» o «sin iniciar» indica cómo estaba entonces, no cómo está ahora.',
    en: 'Everything below describes that moment: "in progress" or "not started" says how it was then, not how it is now.',
  },
  'ret.unfinished': {
    es: 'Al guardarse, la revisión no estaba terminada. Pudo avanzar o terminar después; esta copia no lo sabe y no se actualiza sola.',
    en: 'When saved, the review was not finished. It may have progressed or finished since; this copy does not know and does not update itself.',
  },
  'ret.unknown': {
    es: 'Al guardarse, el resultado de al menos una tarea era desconocido. No se presenta como terminada.',
    en: 'When saved, the outcome of at least one task was unknown. It is not presented as finished.',
  },
  'ret.back': { es: 'Volver a guardados', en: 'Back to saved' },
  'ret.check': { es: 'Consultar el estado actual en el servidor', en: 'Check the current state on the server' },
  'ret.checkNote': {
    es: 'Es solo una lectura: no inicia trabajo y no reemplaza esta copia.',
    en: 'This is a read only: it starts no work and does not replace this copy.',
  },
  'ret.checking': { es: 'Consultando…', en: 'Checking…' },
  'ret.live': {
    es: 'El servidor informa ahora: {state}, revisión {rev}. Esta copia no cambió.',
    en: 'The server now reports: {state}, revision {rev}. This copy did not change.',
  },
  'ret.liveNewer': {
    es: 'El servidor tiene una revisión distinta de la que guardaste. Para conservarla, reconecta desde el inicio y guarda de nuevo.',
    en: 'The server has a different revision from the one you saved. To keep it, reconnect from the start and save again.',
  },
  'ret.liveError': { es: 'La consulta falló; tu copia guardada sigue intacta.', en: 'The check failed; your saved copy is intact.' },

  // ── S9d: Saved screen
  'sv.heading': { es: 'Revisiones de varios documentos guardadas', en: 'Saved multi-document reviews' },
  'sv.empty': { es: 'No hay revisiones de varios documentos guardadas en este dispositivo.', en: 'There are no saved multi-document reviews on this device.' },
  'sv.indexDamaged': {
    es: 'El índice local de estas revisiones está dañado. Abajo se muestra lo que se pudo leer; no se asume que no haya más.',
    en: 'The local index of these reviews is damaged. What could be read is shown below; it is not assumed that there is nothing more.',
  },
  'sv.unavailable': {
    es: 'Este navegador no permite leer el almacenamiento local de estas revisiones.',
    en: 'This browser does not allow reading the local storage of these reviews.',
  },
  'sv.errors': { es: 'Copias que no se pueden abrir', en: 'Copies that cannot be opened' },
  'sv.err.unavailable': { es: 'almacenamiento no disponible', en: 'storage unavailable' },
  'sv.err.missing': { es: 'está en el índice pero falta el registro', en: 'listed in the index but the record is missing' },
  'sv.err.unreadable': { es: 'el registro no se puede leer', en: 'the record cannot be read' },
  'sv.err.schema': { es: 'el registro no tiene el formato esperado', en: 'the record does not have the expected format' },
  'sv.err.checksum': { es: 'la suma de verificación no coincide (registro alterado o dañado)', en: 'the checksum does not match (record altered or damaged)' },
  'sv.err.envelope': { es: 'la revisión retenida no tiene la estructura esperada', en: 'the retained review does not have the expected structure' },
  'sv.err.identity': { es: 'las huellas, longitudes o identidades no coinciden', en: 'fingerprints, lengths or identities do not match' },
  'sv.err.not-indexed': { es: 'existe pero no está en el índice', en: 'it exists but is not in the index' },
  'sv.savedAt': { es: 'Guardada', en: 'Saved' },
  'sv.observed': { es: 'Estado al guardar', en: 'State when saved' },
  'sv.revision': { es: 'Revisión del trabajo', en: 'Job revision' },
  'sv.docs': { es: '{n} documento(s)', en: '{n} document(s)' },
  'sv.open': { es: 'Abrir copia', en: 'Open copy' },
  'sv.delete': { es: 'Eliminar', en: 'Delete' },
  'sv.delete.confirm': { es: '¿Eliminar esta copia guardada?', en: 'Delete this saved copy?' },
  'sv.delete.yes': { es: 'Sí, eliminar', en: 'Yes, delete' },
  'sv.delete.no': { es: 'Conservar', en: 'Keep' },
  'sv.deleteFailed': { es: 'No se pudo eliminar la copia.', en: 'The copy could not be deleted.' },
  'sv.eraseFailed': {
    es: 'No se pudieron borrar todas las revisiones guardadas. Revisa la lista de arriba.',
    en: 'Not all saved reviews could be erased. Check the list above.',
  },
  'sv.openError': {
    es: 'No se pudo abrir la copia: {reason}. No se muestra nada como verificado.',
    en: 'The copy could not be opened: {reason}. Nothing is shown as verified.',
  },

  // ── S9d: HTML report
  'ex.title': { es: 'Informe de revisión de Haunted Terms', en: 'Haunted Terms review report' },
  'ex.subtitle.retained': { es: 'Copia guardada en este dispositivo el {time}.', en: 'Copy saved on this device on {time}.' },
  'ex.subtitle.live': { es: 'Estado leído desde la página el {time} (sin guardar).', en: 'State read from the page on {time} (not saved).' },
  'ex.status': { es: 'Estado observado', en: 'Observed state' },
  'ex.statusNote': {
    es: 'Es el estado en ese momento ({time}); pudo cambiar después y este informe no lo actualiza.',
    en: 'This is the state at that moment ({time}); it may have changed since and this report does not update it.',
  },
  'ex.notCompleted': {
    es: 'ESTA REVISIÓN NO ESTÁ COMPLETA (estado: {state}). Lo siguiente es solo lo retenido hasta ese momento.',
    en: 'THIS REVIEW IS NOT COMPLETE (state: {state}). What follows is only what was retained up to that moment.',
  },
  'ex.outcomeUnknown': {
    es: 'El resultado de al menos una tarea es desconocido. Este informe no la presenta como terminada.',
    en: 'The outcome of at least one task is unknown. This report does not present it as finished.',
  },
  'ex.semantic': {
    es: 'No se ha hecho ninguna evaluación semántica de esta lectura (garantía semántica: ninguna). Una cita localizada solo indica que ese texto está en esa posición de la fuente.',
    en: 'No semantic assessment of this reading has been done (semantic assurance: none). A located quote only indicates that this text is at that position of the source.',
  },
  'ex.outcome.inProgress': {
    es: 'En el momento observado la revisión estaba en curso y aún no había afirmaciones retenidas; no se sabe si aparecieron después.',
    en: 'At the observed moment the review was in progress and no claims were retained yet; it is not known whether any appeared later.',
  },
  'ex.unlocatedNote': {
    es: 'Las citas marcadas «ubicación no disponible» no pudieron comprobarse contra las fuentes conservadas; se muestran sin darlas por localizadas.',
    en: 'Quotes marked "location not available" could not be checked against the retained sources; they are shown without being treated as located.',
  },
  'ex.ids': { es: 'Identidades y procedimiento', en: 'Identities and procedure' },
  'ex.procedure': { es: 'Versión del procedimiento', en: 'Procedure version' },
  'ex.procStatus': { es: 'Estado del procedimiento', en: 'Procedure status' },
  'ex.models': { es: 'Modelo(s) que informan los registros retenidos', en: 'Model(s) reported by the retained records' },
  'ex.modelsNone': { es: 'Ningún registro retenido informa el modelo.', en: 'No retained record reports the model.' },
  'ex.sources': { es: 'Documentos originales (texto exacto, sin traducir)', en: 'Original documents (exact text, untranslated)' },
  'ex.prov.known': { es: 'Procedencia registrada: {kind}', en: 'Recorded provenance: {kind}' },
  'ex.prov.file': { es: 'archivo {name}', en: 'file {name}' },
  'ex.prov.unknown': { es: 'Procedencia: no registrada', en: 'Provenance: not recorded' },
  'ex.prov.unreadable': { es: 'Procedencia: hay un registro, pero no se puede leer', en: 'Provenance: a record exists but cannot be read' },
  'ex.ctx.absent': { es: 'No se indicó contexto (el campo está ausente).', en: 'No context was stated (the field is absent).' },
  'ex.ctx.null': { es: 'El contexto está registrado como nulo: se desconoce.', en: 'The context is recorded as null: it is unknown.' },
  'ex.retention': { es: 'Retención de la respuesta cruda, por etapa', en: 'Raw response retention, by stage' },
  'ex.ret.noWarning': {
    es: 'No se reportó advertencia de retención. Eso no prueba que la respuesta cruda se conservó.',
    en: 'No retention warning was reported. That does not prove the raw response was kept.',
  },
  'ex.footer': {
    es: 'Generado en este navegador. No contiene scripts ni enlaces ni recursos externos. Información general, no asesoría legal.',
    en: 'Generated in this browser. It contains no scripts, links or external resources. General information, not legal advice.',
  },

  // ── S10a: continuous original-source reader
  'fr.open': { es: 'Abrir documento original completo', en: 'Open the complete original document' },
  // Card citation: the source quote shown next to a result's assertion (English on every entry).
  'ev.cite.support': { es: 'Supporting source', en: 'Supporting source' },
  'ev.cite.rule': { es: 'Source of the rule', en: 'Source of the rule' },
  'ev.cite.counterpart': { es: 'Source of the exception or limitation', en: 'Source of the exception or limitation' },
  'ev.cite.quoted': { es: 'Source quoted in this card', en: 'Source quoted in this card' },
  'ev.cite.alternative': { es: 'Source quoted in an alternative reading', en: 'Source quoted in an alternative reading' },
  'ev.cite.preview': { es: 'Start of a longer quote. The full quote is in the source.', en: 'Start of a longer quote. The full quote is in the source.' },
  'ev.cite.open': { es: 'Open original', en: 'Open original' },
  'ev.cite.openAria': { es: 'Open original: {quote}', en: 'Open original: {quote}' },
  'fr.openQuote': { es: 'Ver en el documento original', en: 'View in the original document' },
  'fr.aria': { es: 'Lector del documento original', en: 'Original document reader' },
  'fr.heading': { es: 'Documento original', en: 'Original document' },
  'fr.close': { es: 'Volver a la revisión', en: 'Back to the review' },
  'fr.select': { es: 'Documento que estás leyendo', en: 'Document you are reading' },
  'fr.note': {
    es: 'Es el texto completo y exacto que se conservó de este documento, sin traducir. Ubicar una cita aquí solo muestra dónde está ese texto; no indica que la cláusula te aplique ni que la lectura de la revisión sea correcta.',
    en: 'This is the complete, exact text retained for this document, untranslated. Locating a quote here only shows where that text is; it does not mean the clause applies to you or that the review\'s reading is correct.',
  },
  'fr.legend': {
    es: 'Resaltado: subrayado continuo = cita de apoyo; subrayado punteado = contraevidencia; si se superponen, se muestran ambos. El texto no cambia.',
    en: 'Highlighting: solid underline = supporting quote; dotted underline = counter-evidence; where they overlap both show. The text does not change.',
  },
  'fr.textLabel': { es: 'Texto completo de {title}', en: 'Complete text of {title}' },
  'fr.details': { es: 'Procedencia y detalles técnicos del documento', en: 'Document provenance and technical details' },
  'fr.layoutNote': {
    es: 'Se muestra el texto conservado, sin la maquetación original (columnas, tipografía, imágenes ni páginas).',
    en: 'The retained text is shown, without the original layout (columns, typography, images or pages).',
  },
  'fr.citations.heading': { es: 'Citas ubicadas en este documento', en: 'Quotes located in this document' },
  'fr.citations.none': {
    es: 'Ninguna cita verificada de esta revisión apunta a este documento. Puedes leerlo completo de todos modos.',
    en: 'No verified quote of this review points to this document. You can still read all of it.',
  },
  'fr.citations.more': {
    es: 'Se listan las primeras {n}; todas siguen resaltadas en el texto.',
    en: 'The first {n} are listed; all of them remain highlighted in the text.',
  },
  'fr.citation.item': { es: '{role}, posición {start}–{end}', en: '{role}, position {start}–{end}' },
  'fr.role.support': { es: 'Cita de apoyo', en: 'Supporting quote' },
  'fr.role.counter': { es: 'Contraevidencia', en: 'Counter-evidence' },
  'fr.goto': { es: 'Ir a esta cita', en: 'Go to this quote' },
  'fr.target.current': { es: 'Cita abierta: posición {start}–{end}.', en: 'Open quote: position {start}–{end}.' },
  'fr.target.stale': {
    es: 'La cita que abriste ya no se puede ubicar con certeza en este documento. No se resalta nada como ubicado.',
    en: 'The quote you opened can no longer be located with certainty in this document. Nothing is highlighted as located.',
  },
  'fr.target.elsewhere': {
    es: 'La cita que abriste pertenece a otro documento de esta revisión: {title}.',
    en: 'The quote you opened belongs to another document of this review: {title}.',
  },
  'fr.unavailable.heading': { es: 'El texto original no está disponible', en: 'The original text is not available' },
  'fr.unavailable.missing-text': {
    es: 'Esta copia no conserva el texto de este documento.',
    en: 'This copy does not keep the text of this document.',
  },
  'fr.unavailable.empty-text': {
    es: 'El texto conservado de este documento está vacío.',
    en: 'The retained text of this document is empty.',
  },
  'fr.unavailable.length-mismatch': {
    es: 'El texto conservado no coincide con la longitud registrada; podría estar dañado. No se muestra como contrato.',
    en: 'The retained text does not match the recorded length; it may be damaged. It is not shown as the contract.',
  },
  'fr.unavailable.hash-mismatch': {
    es: 'El texto conservado no coincide con su huella SHA-256 registrada; podría estar dañado. No se muestra como contrato.',
    en: 'The retained text does not match its recorded SHA-256 fingerprint; it may be damaged. It is not shown as the contract.',
  },
  'fr.unavailable.unknown-document': {
    es: 'Ese documento ya no está en esta revisión.',
    en: 'That document is no longer in this review.',
  },
  'fr.integrity.checking': { es: 'Comprobando la huella del texto…', en: 'Checking the text fingerprint…' },
  'fr.integrity.ok': {
    es: 'La huella SHA-256 del texto coincide con la registrada.',
    en: 'The text SHA-256 fingerprint matches the recorded one.',
  },
  'fr.integrity.unchecked': {
    es: 'Este navegador no pudo recomprobar la huella; se muestra el texto conservado sin esa comprobación.',
    en: 'This browser could not recheck the fingerprint; the retained text is shown without that check.',
  },
  'fr.noDocuments': { es: 'No hay documentos originales conservados en esta revisión.', en: 'No original documents are kept in this review.' },

  // ── S10b: literal search in the original
  'fr.search.heading': { es: 'Buscar en el texto original', en: 'Search the original text' },
  'fr.search.label': { es: 'Texto a buscar', en: 'Text to search for' },
  'fr.search.note': {
    es: 'Búsqueda literal: no distingue mayúsculas ni acentos. No busca por significado ni por sinónimos, y no modifica el documento.',
    en: 'Literal search: it ignores upper/lower case and accents. It does not search by meaning or synonyms, and it does not change the document.',
  },
  'fr.search.scope': { es: 'Dónde buscar', en: 'Where to search' },
  'fr.search.scope.choose': { es: 'Elige dónde buscar', en: 'Choose where to search' },
  'fr.search.scope.all': { es: 'Todos los documentos de la revisión', en: 'All documents in the review' },
  'fr.search.prev': { es: 'Coincidencia anterior', en: 'Previous match' },
  'fr.search.next': { es: 'Coincidencia siguiente', en: 'Next match' },
  'fr.search.hint': {
    es: 'Escribe para buscar. Enter va a la coincidencia siguiente y Mayús+Enter a la anterior.',
    en: 'Type to search. Enter goes to the next match and Shift+Enter to the previous one.',
  },
  'fr.search.zero': { es: 'Sin coincidencias para esta búsqueda en el alcance elegido.', en: 'No matches for this search in the chosen scope.' },
  'fr.search.zeroIncomplete': {
    es: 'Sin coincidencias en lo que se pudo buscar. No se pudo buscar en: {titles}; ahí no se sabe si hay coincidencias.',
    en: 'No matches in what could be searched. It could not be searched in: {titles}; there it is not known whether there are matches.',
  },
  'fr.search.count': { es: '{n} coincidencia(s) en {d} documento(s).', en: '{n} match(es) in {d} document(s).' },
  'fr.search.position': {
    es: 'Coincidencia {i} de {n}, en {title}, posición {start}–{end}.',
    en: 'Match {i} of {n}, in {title}, position {start}–{end}.',
  },
  'fr.search.truncated': {
    es: 'Hay más coincidencias; solo se resaltan y recorren las primeras {n}.',
    en: 'There are more matches; only the first {n} are highlighted and stepped through.',
  },
  'fr.search.partial': {
    es: 'No se pudo buscar en: {titles}. Eso no es lo mismo que no tener coincidencias.',
    en: 'It could not be searched in: {titles}. That is not the same as having no matches.',
  },
  'fr.search.unavailable.no-scope': { es: 'Elige dónde buscar para poder hacerlo.', en: 'Choose where to search to be able to do it.' },
  'fr.search.unavailable.unknown-document': {
    es: 'El documento elegido ya no está en esta revisión; la búsqueda no está disponible.',
    en: 'The chosen document is no longer in this review; search is not available.',
  },
  'fr.search.unavailable.no-sources': {
    es: 'Esta revisión no conserva documentos originales; la búsqueda no está disponible.',
    en: 'This review keeps no original documents; search is not available.',
  },
  'fr.search.unavailable.source-unavailable': {
    es: 'El texto de ese alcance no está disponible o aún no se verificó; la búsqueda no está disponible. Eso no significa que no haya coincidencias.',
    en: 'The text of that scope is not available or has not been verified yet; search is not available. That does not mean there are no matches.',
  },

  // ── S10b: tour of verified quotes
  'fr.tour.heading': { es: 'Recorrido por citas ubicadas', en: 'Tour of located quotes' },
  'fr.tour.note': {
    es: 'Pasa de una cita ubicada a la siguiente en el orden de los documentos y de sus posiciones en el texto. Incluye citas de apoyo y contraevidencia. No es un orden de importancia.',
    en: 'Moves from one located quote to the next in the order of the documents and of their positions in the text. It includes supporting quotes and counter-evidence. It is not an order of importance.',
  },
  'fr.tour.prev': { es: 'Cita anterior', en: 'Previous quote' },
  'fr.tour.next': { es: 'Cita siguiente', en: 'Next quote' },
  'fr.tour.position': { es: 'Cita {i} de {n}.', en: 'Quote {i} of {n}.' },
  'fr.tour.ready': { es: '{n} cita(s) ubicada(s) en el recorrido.', en: '{n} located quote(s) in the tour.' },
  'fr.tour.none': {
    es: 'Ninguna cita de esta revisión se pudo ubicar de forma verificada; no hay recorrido.',
    en: 'No quote of this review could be located in a verified way; there is no tour.',
  },
  'fr.tour.unlocated': {
    es: '{n} cita(s) no se pudieron ubicar y no forman parte del recorrido; no se les inventó una posición.',
    en: '{n} quote(s) could not be located and are not part of the tour; no position was made up for them.',
  },
  'fr.tour.start': { es: 'Recorrer las citas ubicadas en el original', en: 'Tour the located quotes in the original' },

  // ── S10c: what has been shown on screen
  'ev.shown.heading': { es: 'Mostrado en pantalla', en: 'Shown on screen' },
  'ev.shown.note': {
    es: 'Esto solo registra qué hallazgos ya aparecieron en tu pantalla. No significa que los hayas leído, entendido ni aceptado, ni verifica su contenido. Es una ayuda opcional para orientarte, no un requisito.',
    en: 'This only records which findings have already appeared on your screen. It does not mean you read, understood or accepted them, and it does not verify their content. It is an optional aid to orient you, not a requirement.',
  },
  'ev.shown.none': {
    es: 'Esta vista no tiene hallazgos que mostrar, así que no hay nada que contar. Eso no indica que el documento no tenga cláusulas relevantes.',
    en: 'This view has no findings to show, so there is nothing to count. That does not mean the document has no relevant clauses.',
  },
  'ev.shown.noneShown': {
    es: 'Aún no se ha mostrado en pantalla ninguno de los {total} hallazgos. Pendientes: {pending}.',
    en: 'None of the {total} findings has been shown on screen yet. Pending: {pending}.',
  },
  'ev.shown.partial': {
    es: 'Mostrados en pantalla: {shown} de {total}. Pendientes de mostrarse: {pending}.',
    en: 'Shown on screen: {shown} of {total}. Still to be shown: {pending}.',
  },
  'ev.shown.all': {
    es: 'Los {total} hallazgos ya se mostraron en pantalla. Eso no significa que se hayan leído, entendido ni aceptado.',
    en: 'All {total} findings have been shown on screen. That does not mean they were read, understood or accepted.',
  },
  'ev.shown.earlierNote': {
    es: 'Las lecturas anteriores que están cerradas siguen pendientes hasta que las abras y aparezcan en pantalla.',
    en: 'Earlier readings that are closed stay pending until you open them and they appear on screen.',
  },
  'ev.shown.unsupported': {
    es: 'Este navegador no puede detectar qué aparece en pantalla, así que no se registra nada y todo sigue pendiente.',
    en: 'This browser cannot detect what appears on screen, so nothing is recorded and everything stays pending.',
  },
  'ev.shown.restored': {
    es: 'Se recuperó lo que ya se había mostrado en pantalla para esta misma revisión y estos mismos documentos.',
    en: 'What had already been shown on screen for this same review and these same documents was restored.',
  },
  'ev.shown.corrupt': {
    es: 'El registro guardado de lo mostrado está dañado. Solo se cuenta lo que aparezca en esta sesión y el registro dañado no se reemplaza hasta que lo restablezcas.',
    en: 'The saved record of what was shown is damaged. Only what appears in this session is counted and the damaged record is not replaced until you reset it.',
  },
  'ev.shown.unavailable': {
    es: 'Este navegador no permite guardar lo mostrado en pantalla. Solo se cuenta en esta sesión.',
    en: 'This browser does not allow saving what was shown on screen. It is only counted in this session.',
  },
  'ev.shown.writeFailed': {
    es: 'No se pudo guardar lo mostrado en pantalla en este dispositivo; se conserva solo mientras esta página siga abierta.',
    en: 'What was shown on screen could not be saved on this device; it is kept only while this page stays open.',
  },
  'ev.shown.reset': { es: 'Restablecer lo mostrado en pantalla', en: 'Reset what was shown on screen' },
  'ev.shown.resetNote': {
    es: 'Solo borra este registro local; no cambia la revisión ni sus documentos.',
    en: 'This only clears this local record; it does not change the review or its documents.',
  },
} as const

export type ReviewKey = keyof typeof M

/** Plain lookup with {name} substitution. Values are escaped by the renderer (text nodes only). */
export function rt(lang: Lang, key: ReviewKey, vars?: Record<string, string | number>): string {
  const entry = M[key]
  let s: string = lang === 'en' ? entry.en : entry.es
  if (vars) for (const k of Object.keys(vars)) s = s.split(`{${k}}`).join(String(vars[k]))
  return s
}

/** Presentation only: an ISO timestamp in the UI language. An unparsable value is shown exactly as stored. */
export function formatObservedTime(lang: Lang, iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return iso
  return new Date(t).toLocaleString(lang === 'es' ? 'es-MX' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' })
}

/** All keys (for parity checks and for the delivery record). */
export const REVIEW_KEYS = Object.keys(M) as ReviewKey[]

const INGEST_KEYS: Record<string, ReviewKey> = {
  EMPTY_INPUT: 'ingest.EMPTY_INPUT',
  INPUT_TOO_LARGE: 'ingest.INPUT_TOO_LARGE',
  ENCODING_ERROR: 'ingest.ENCODING_ERROR',
  INJECTION_DETECTED: 'ingest.INJECTION_DETECTED',
  UNSUPPORTED_FORMAT: 'ingest.UNSUPPORTED_FORMAT',
  PDF_NO_TEXT: 'ingest.PDF_NO_TEXT',
  PDF_PARSE_ERROR: 'ingest.PDF_PARSE_ERROR',
  READ_ERROR: 'ingest.READ_ERROR',
}

export function ingestMessage(lang: Lang, code: string): string {
  const key = INGEST_KEYS[code]
  return key ? rt(lang, key) : rt(lang, 'ingest.READ_ERROR')
}

export function problemMessage(lang: Lang, p: ReviewProblem): string {
  const key = `problem.${p.code}` as ReviewKey
  return key in M ? rt(lang, key) : rt(lang, 'err.generic', { code: p.code })
}

/** Concise status line for one source's original visual evidence; '' when there is none to report (paste, .txt). */
export function visualMessage(lang: Lang, s: VisualStatus): string {
  switch (s.status) {
    case 'none':
      return ''
    case 'retained':
      return rt(lang, 'source.visual.retained', { n: s.pageCount })
    case 'detached-text-edited':
      return rt(lang, 'source.visual.detached')
    case 'unavailable':
      return rt(lang, `source.visual.unavailable.${s.reason}` as ReviewKey)
  }
}

/**
 * Reason line for a refused start, from this catalog only. The server's free text is not used here: after a
 * successful create it could wrongly read as if nothing had been sent.
 */
export function startRefusalReason(lang: Lang, e: ReviewClientError): string {
  const key = `err.http.${e.code ?? ''}` as ReviewKey
  const reason = e.kind === 'http' && e.code && START_REASON_CODES.has(e.code) && key in M
    ? rt(lang, key)
    : rt(lang, 'err.generic', { code: e.code ?? String(e.status ?? e.kind) })
  return rt(lang, 'start.reason', { reason })
}

/** Refusal codes whose catalog sentence stays true after a successful create (none says "nothing was created"). */
const START_REASON_CODES: ReadonlySet<string> = new Set([
  'job-not-found',
  'origin-not-allowed',
  'review-engine-unavailable',
  'job-locked',
  'job-record-corrupt',
  'job-record-unreadable',
  'storage-unavailable',
  'procedure-unavailable',
  'procedure-snapshot-unavailable',
  'provider-not-configured',
  'spend-not-authorized',
  'spend-ceiling-not-configured',
  'ledger-unreadable',
])

/** Human message for a client error. Server-provided text is used as-is (it is bilingual). */
export function clientErrorMessage(lang: Lang, e: ReviewClientError): string {
  switch (e.kind) {
    case 'not-configured':
      return rt(lang, 'err.not-configured')
    case 'network':
      return rt(lang, 'err.network')
    case 'timeout':
      return rt(lang, 'err.timeout')
    case 'invalid-response':
      return rt(lang, 'err.invalid-response')
    case 'identity-mismatch':
      return rt(lang, 'err.identity-mismatch')
    case 'aborted':
      return ''
    case 'cancel-acknowledged': {
      // The cancellation WAS applied; the view/lineage being unavailable is a separate sentence.
      const ack = e.ack
      if (!ack) return sl(lang, 'rev.cancel.ack')
      const viewKey = ack.unavailable.part === 'lineage' ? 'rev.cancel.view.lineage' : ack.unavailable.part === 'job-record' ? 'rev.cancel.view.job-record' : 'rev.cancel.view.unknown'
      return [
        sl(lang, 'rev.cancel.ack'),
        ...(ack.jobState !== undefined ? [sl(lang, 'rev.cancel.state', { state: ack.jobState })] : []),
        sl(lang, viewKey, { code: ack.unavailable.code }),
        sl(lang, 'rev.cancel.stale'),
      ].join(' ')
    }
    case 'http': {
      if (e.message) return lang === 'en' ? e.message.en : e.message.es
      const key = `err.http.${e.code ?? ''}` as ReviewKey
      if (e.code && key in M) return rt(lang, key)
      return rt(lang, 'err.generic', { code: e.code ?? String(e.status ?? '') })
    }
  }
}
