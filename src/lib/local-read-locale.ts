/**
 * local-read-locale.ts — bilingual (es/en) labels of the local first read.
 *
 * Only interface wording lives here. Contract text, titles, versions, ids and matched source words
 * are shown exactly as they appear in the source and never pass through this catalog.
 * Neutral Mexican Spanish with "tú".
 */

import type { Lang } from './locale'
import type { LocalReadTopic, SentenceMark } from './local-read'

const M = {
  'lr.heading': { es: 'Lectura local', en: 'Local read' },
  'lr.scope': {
    es: 'Alcance: descubrimiento local de cláusulas por palabras clave. No es una lectura semántica completa ni una evaluación: puede pasar por alto cláusulas o agrupar mal un párrafo. No establece prioridades entre cláusulas, no genera derechos ni es asesoría legal.',
    en: 'Scope: local clause discovery by keywords. It is not a comprehensive semantic reading or an assessment: it can miss clauses or group a paragraph poorly. It sets no priority between clauses, creates no rights and is not legal advice.',
  },
  'lr.disclosure': {
    es: 'La lectura local ocurre solo en este navegador: no usa la red, no llama a ningún proveedor y no guarda ni descarga archivos. Funciona aunque la revisión remota no esté disponible.',
    en: 'The local read happens only in this browser: it uses no network, calls no provider and saves or downloads no files. It works even when the remote review is unavailable.',
  },
  'lr.intro': {
    es: 'Agrupa los párrafos originales completos de las fuentes incluidas según los temas cuyas palabras aparecen en ellos. Un párrafo puede aparecer en varios temas. Los párrafos sin ninguna palabra clave se muestran aparte.',
    en: 'Groups the complete original paragraphs of the included sources under the topics whose words appear in them. A paragraph can appear under several topics. Paragraphs with no keyword are shown separately.',
  },
  'lr.run': { es: 'Hacer lectura local', en: 'Run local read' },
  'lr.rerun': { es: 'Rehacer lectura local', en: 'Redo local read' },
  'lr.running': { es: 'Leyendo…', en: 'Reading…' },
  'lr.error': {
    es: 'La lectura local no se pudo completar en este navegador. No se muestra ningún resultado y no se envió nada. Inténtalo de nuevo.',
    en: 'The local read could not be completed in this browser. No result is shown and nothing was sent. Try again.',
  },
  'lr.retry': { es: 'Reintentar lectura local', en: 'Retry local read' },
  'lr.none': { es: 'Incluye al menos una fuente para hacer la lectura local.', en: 'Include at least one source to run the local read.' },
  'lr.stale': {
    es: 'El borrador cambió desde la última lectura local, así que ese resultado se ocultó. Vuelve a hacer la lectura local para ver el borrador actual.',
    en: 'The draft changed since the last local read, so that result is hidden. Run the local read again to see the current draft.',
  },
  'lr.current': {
    es: 'Resultado para el borrador actual: {docs} fuente(s) incluida(s), {n} párrafo(s).',
    en: 'Result for the current draft: {docs} included source(s), {n} paragraph(s).',
  },

  'lr.docs.heading': { es: 'Fuentes leídas', en: 'Sources read' },
  'lr.docs.item': {
    es: '{paragraphs} párrafo(s): {withTopic} con tema, {unclassified} sin tema detectado.',
    en: '{paragraphs} paragraph(s): {withTopic} with a topic, {unclassified} with no topic detected.',
  },
  'lr.docs.empty': { es: 'Esta fuente no tiene párrafos legibles.', en: 'This source has no readable paragraphs.' },
  'lr.docs.whole': {
    es: 'No se pudo separar esta fuente en párrafos sin perder texto, así que se muestra completa como un solo pasaje.',
    en: 'This source could not be split into paragraphs without losing text, so it is shown whole as a single passage.',
  },
  'lr.version.fingerprint': { es: 'huella del contenido', en: 'content fingerprint' },
  'lr.version.none': { es: 'sin versión indicada', en: 'no version given' },
  'lr.version': { es: 'versión', en: 'version' },

  'lr.purpose.ownership': { es: 'propiedad', en: 'ownership' },
  'lr.purpose.cancellation': { es: 'cancelación', en: 'cancellation' },
  'lr.purpose.renewal': { es: 'renovación y cobros', en: 'renewal and charges' },
  'lr.purpose.charges': { es: 'cobros y precio', en: 'charges and price' },
  'lr.priority.heading': { es: 'Pasajes para leer primero sobre renovación y cobros', en: 'Passages to read first about renewal and charges' },
  'lr.priority.headingCharges': { es: 'Pasajes para leer primero sobre cobros y precio', en: 'Passages to read first about charges and price' },
  'lr.priority.note': {
    es: 'Se destacan por tus palabras. Cada etiqueta solo describe palabras que aparecen en ese pasaje. No dice que un pasaje rija a otro, que un importe sea el de la renovación o el precio vigente, ni que falte algo que no aparece. Una frecuencia o periodo no es un importe. Si las fuentes no contienen renovación, aviso, plazo o importe, no se supone ninguno. Mostrar pasajes juntos no los vincula legalmente. Distingue el alcance por la cita y el párrafo completo.',
    en: 'They are highlighted because of your words. Each label only describes words that appear in that passage. It does not say one passage governs another, that an amount is the renewal amount or the current price, or that anything absent is missing. A frequency or period is not an amount. If the sources contain no renewal, notice, deadline or amount, none is assumed. Showing passages together does not link them legally. Judge the scope by the citation and the full paragraph.',
  },
  'lr.priority.cue.renewal': { es: 'Menciona renovación', en: 'Mentions renewal' },
  'lr.priority.cue.notice': { es: 'Menciona aviso o plazo', en: 'Mentions notice or deadline' },
  'lr.priority.cue.charge': { es: 'Menciona cobro, precio o tarifa', en: 'Mentions a charge, price or fee' },
  'lr.priority.cue.amount': { es: 'Menciona un importe', en: 'Mentions a monetary amount' },
  'lr.priority.cue.frequency': { es: 'Menciona una frecuencia o periodo', en: 'Mentions a frequency or period' },
  'lr.purpose.first': { es: 'Primer pasaje según tus palabras', en: 'First passage for your words' },
  'lr.purpose.note': {
    es: 'Orden según tus palabras ({purposes}): los temas y párrafos que mencionan esa idea se muestran primero. Refleja lo que escribiste en el uso previsto, no un hallazgo contractual ni una conclusión sobre lo que significa. No se quitó ni cambió ningún párrafo; solo cambió el orden.',
    en: 'Order based on your words ({purposes}): topics and paragraphs that mention that idea are shown first. It reflects what you wrote as intended use, not a contractual finding or a conclusion about what it means. No paragraph was removed or changed; only the order differs.',
  },

  'lr.door.heading': { es: 'Primera puerta: un pasaje para abrir', en: 'First door: a passage to open' },
  'lr.door.note': {
    es: 'El primer pasaje de esta lectura, tal como está en el original. No es un hallazgo.',
    en: 'The first passage of this read, exactly as it is in the original. It is not a finding.',
  },
  'lr.door.none': { es: 'Esta lectura no encontró ningún pasaje que abrir en el original.', en: 'This read found no passage to open in the original.' },
  'lr.busy.label': { es: 'Puerta cerrada: leyendo en este navegador', en: 'Closed door: reading in this browser' },
  'lr.results.heading': { es: 'Resultados de la lectura local', en: 'Local read results' },
  'lr.nav.label': { es: 'Temas de esta lectura', en: 'Topics in this read' },
  'lr.nav.intro': {
    es: 'Temas con párrafos. Elige uno para abrirlo e ir a él.',
    en: 'Topics with paragraphs. Choose one to open it and go to it.',
  },
  'lr.nav.none': { es: 'Ningún párrafo tiene palabras de ningún tema.', en: 'No paragraph has words of any topic.' },
  'lr.supporting.heading': { es: 'Fuentes, cobertura y relaciones', en: 'Sources, coverage and relationships' },
  'lr.groups.heading': { es: 'Temas', en: 'Topics' },
  'lr.groups.openAll': { es: 'Abrir todos los temas', en: 'Open all topics' },
  'lr.groups.closeAll': { es: 'Cerrar todos los temas', en: 'Close all topics' },
  'lr.group.count': { es: '{n} párrafo(s)', en: '{n} paragraph(s)' },
  'lr.group.goto': { es: 'Ir a este tema', en: 'Go to this topic' },
  'lr.group.empty': { es: 'Ningún párrafo tiene palabras de este tema.', en: 'No paragraph has words of this topic.' },

  'lr.topic.payments': { es: 'Pagos y cobros', en: 'Payments and charges' },
  'lr.topic.termination': { es: 'Terminación, cancelación y suspensión', en: 'Termination, cancellation and suspension' },
  'lr.topic.data': { es: 'Datos, contenido y propiedad', en: 'Data, content and ownership' },
  'lr.topic.disputes': { es: 'Disputas, reclamaciones y responsabilidad', en: 'Disputes, claims and liability' },
  'lr.topic.deadlines': { es: 'Plazos y fechas', en: 'Deadlines and dates' },
  'lr.topic.obligations': { es: 'Obligaciones y prohibiciones', en: 'Obligations and prohibitions' },
  'lr.topic.exceptions': { es: 'Condiciones y excepciones', en: 'Conditions and exceptions' },
  'lr.topic.unclassified': { es: 'Sin tema detectado', en: 'No topic detected' },

  'lr.passage.show': { es: 'Mostrar el párrafo completo', en: 'Show the full paragraph' },
  'lr.passage.cite': { es: 'Cita', en: 'Citation' },
  'lr.passage.citeLine': {
    es: 'Documento «{title}», {versionLabel} {version}, párrafo {number} de {total}, caracteres {start}–{end}.',
    en: 'Document "{title}", {versionLabel} {version}, paragraph {number} of {total}, characters {start}–{end}.',
  },
  'lr.passage.citeLineNoVersion': {
    es: 'Documento «{title}», {versionLabel}, párrafo {number} de {total}, caracteres {start}–{end}.',
    en: 'Document "{title}", {versionLabel}, paragraph {number} of {total}, characters {start}–{end}.',
  },
  'lr.passage.context': {
    es: 'Contexto: este es el párrafo {number} de {total} de esta fuente, copiado tal cual. Aparece aquí por palabras suyas que coinciden con: {topics}. Es un indicio de dónde mirar, no una conclusión sobre lo que significa.',
    en: 'Context: this is paragraph {number} of {total} of this source, copied as written. It appears here because words in it match: {topics}. It is a hint about where to look, not a conclusion about what it means.',
  },
  'lr.passage.contextNone': {
    es: 'Contexto: este es el párrafo {number} de {total} de esta fuente, copiado tal cual. Ninguna palabra clave de los temas coincide con él; puede ser relevante igualmente, léelo completo.',
    en: 'Context: this is paragraph {number} of {total} of this source, copied as written. No topic keyword matches it; it may still matter, so read it in full.',
  },
  'lr.passage.matched': { es: 'Palabras de la fuente que activaron «{topic}»', en: 'Source words that triggered "{topic}"' },
  'lr.passage.marked': { es: 'Frases con redacción de condición, exclusión, plazo o excepción por alcance (texto de la fuente)', en: 'Sentences with condition, exclusion, deadline or scoped-exception wording (source text)' },
  'lr.passage.markedNote': {
    es: 'Se muestran con las palabras exactas de la fuente. Que una frase aparezca aquí no dice cuál cláusula prevalece ni a quién favorece.',
    en: 'They are shown in the source\'s exact words. A sentence appearing here does not say which clause prevails or whom it favors.',
  },
  'lr.passage.alsoIn': { es: 'También aparece en: {topics}.', en: 'It also appears under: {topics}.' },
  'lr.passage.whole': { es: 'Fuente completa (sin separar en párrafos).', en: 'Whole source (not split into paragraphs).' },

  'lr.orig.open': { es: 'Abrir en el original', en: 'Open in original' },
  'lr.orig.chars': { es: 'caracteres {start}–{end}', en: 'characters {start}–{end}' },
  'lr.orig.back': { es: 'Volver al pasaje', en: 'Back to the passage' },
  'lr.orig.heading': { es: 'Texto completo de la fuente', en: 'Full text of the source' },
  'lr.orig.source': { es: 'Fuente', en: 'Source' },
  'lr.orig.textNote': {
    es: 'Este es el texto completo de esta fuente tal como se leyó en este navegador, con los párrafos vecinos. Nada se envía fuera de este dispositivo.',
    en: 'This is the full text of this source as read in this browser, with its neighboring paragraphs. Nothing leaves this device.',
  },
  'lr.orig.pdfNote': {
    es: 'Texto plano extraído del PDF, no las páginas originales. Puede diferir de lo que se ve en el PDF. Nada se envía fuera de este dispositivo.',
    en: 'Plain extracted text from the PDF, not the original pages. It can differ from what the PDF shows. Nothing leaves this device.',
  },
  'lr.orig.where': {
    es: 'Resaltado: caracteres {start}–{end} de {total} de esta fuente, en la posición exacta que seleccionaste.',
    en: 'Highlighted: characters {start}–{end} of {total} in this source, at the exact position you selected.',
  },
  'lr.orig.mismatch': {
    es: 'No se pudo confirmar la posición exacta de este texto en la fuente, así que no se resalta nada. Se muestra el texto completo sin marcar.',
    en: 'The exact position of this text in the source could not be confirmed, so nothing is highlighted. The full text is shown unmarked.',
  },
  'lr.orig.textLabel': { es: 'Texto completo de «{title}»', en: 'Full text of "{title}"' },
  'lr.route.label': { es: 'Tu ruta en la lectura', en: 'Your route through the read' },
  'lr.route.source': { es: 'Fuente', en: 'Source' },
  'lr.route.sources': { es: '{n} fuentes', en: '{n} sources' },
  'lr.route.topic': { es: 'Tema', en: 'Topic' },
  'lr.route.topicOpen': { es: 'Tema abierto', en: 'Open topic' },
  'lr.route.topicsOpen': { es: '{n} temas abiertos', en: '{n} topics open' },
  'lr.route.topicNone': { es: 'ninguno abierto todavía', en: 'none open yet' },
  'lr.route.results': { es: 'Resultados', en: 'Results' },
  'lr.route.position': { es: 'Posición {start}–{end}', en: 'Position {start}–{end}' },

  'lr.mark.condition': { es: 'Condición', en: 'Condition' },
  'lr.mark.exclusion': { es: 'Exclusión', en: 'Exclusion' },
  'lr.mark.deadline': { es: 'Plazo o fecha', en: 'Deadline or date' },
  'lr.mark.override': { es: 'Excepción por alcance', en: 'Scoped exception wording' },

  'lr.clock.heading': { es: 'Comparar dos ventanas horarias', en: 'Compare two time windows' },
  'lr.clock.format': {
    es: 'Solo detecta horas en formato 24 h (HH:MM) unidas por un conector explícito: «de [las] HH:MM a [las] HH:MM», «desde … hasta …», «entre [las] HH:MM y [las] HH:MM», «from … to …», «between … and …» o un guion (08:00-10:00). Muestra la expresión horaria tal como está escrita; no indica que sea un horario permitido. Solo rangos del mismo día hacia adelante. No detecta AM/PM, segundos, marcas de tiempo ISO, otros formatos, rangos que cruzan la medianoche ni los que están en una oración con una negación.',
    en: 'It only detects 24-hour times (HH:MM) joined by an explicit connector: "from HH:MM to HH:MM", "between HH:MM and HH:MM", "de [las] … a [las] …", "desde … hasta …", "entre [las] … y [las] …" or a dash (08:00-10:00). It shows the clock expression as written; it does not say the time is an allowed schedule. Only forward, same-day ranges. It does not detect AM/PM, seconds, ISO timestamps, other formats, ranges that cross midnight or ranges in a sentence containing a negation.',
  },
  'lr.clock.none': { es: 'No se detectó ninguna ventana horaria en este formato en las fuentes leídas.', en: 'No time window in this format was detected in the sources read.' },
  'lr.clock.count': { es: '{n} ventana(s) horaria(s) detectada(s). Elige dos distintas.', en: '{n} time window(s) detected. Choose two different ones.' },
  'lr.clock.pick': { es: 'Elegir', en: 'Choose' },
  'lr.clock.where': {
    es: '«{title}», {versionLabel}, párrafo {number} de {total}, caracteres {start}–{end}',
    en: '"{title}", {versionLabel}, paragraph {number} of {total}, characters {start}–{end}',
  },
  'lr.clock.first': { es: 'Primera ventana elegida', en: 'First chosen window' },
  'lr.clock.second': { es: 'Segunda ventana elegida', en: 'Second chosen window' },
  'lr.clock.clear': { es: 'Limpiar selección', en: 'Clear selection' },
  'lr.clock.need': { es: 'Elige una segunda ventana para ver el resultado.', en: 'Choose a second window to see the result.' },
  'lr.clock.assume': {
    es: 'Suponiendo que ambas horas son del mismo día y de la misma referencia horaria:',
    en: 'Assuming both times are on the same day and use the same time basis:',
  },
  'lr.clock.separate': {
    es: 'las ventanas están separadas: no se cruzan. Entre {firstEnds} y {nextStarts} hay {gap} min.',
    en: 'the windows are separate: they do not overlap. Between {firstEnds} and {nextStarts} there are {gap} min.',
  },
  'lr.clock.touch': {
    es: 'las ventanas solo se tocan en {at}: una termina donde empieza la otra. La fuente no dice si el extremo está incluido, así que esto no se cuenta como cruce.',
    en: 'the windows only touch at {at}: one ends where the other starts. The source does not say whether the endpoint is included, so this is not counted as an overlap.',
  },
  'lr.clock.overlap': {
    es: 'las ventanas se cruzan de {from} a {to} ({minutes} min).',
    en: 'the windows overlap from {from} to {to} ({minutes} min).',
  },
  'lr.clock.caveat': {
    es: 'Esto compara solo las horas mostradas. No dice si las cláusulas se contradicen, cuál prevalece ni si aplican a ti. Lee ambos párrafos completos.',
    en: 'This compares only the displayed times. It does not say whether the clauses conflict, which one prevails or whether they apply to you. Read both paragraphs in full.',
  },
} as const

export type LocalReadKey = keyof typeof M

function fill(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole))
}

/** Interface text in the chosen language. Parameter values are inserted literally. */
export function lr(lang: Lang, key: LocalReadKey, params?: Readonly<Record<string, string | number>>): string {
  return fill(M[key][lang], params)
}

export function topicLabel(lang: Lang, topic: LocalReadTopic | 'unclassified'): string {
  return lr(lang, `lr.topic.${topic}` as LocalReadKey)
}

export function markLabel(lang: Lang, mark: SentenceMark): string {
  return lr(lang, `lr.mark.${mark}` as LocalReadKey)
}
