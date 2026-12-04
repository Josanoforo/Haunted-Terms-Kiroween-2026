/**
 * HouseScene — the house treatment of the reader's import and results screens.
 *
 * Presentation only. Every state shown here is passed in from the real draft/read state (nothing is
 * timed, simulated or stored). The four wide stills are the existing house-tour stills, copied
 * unchanged to public/assets/house/. They are decorative (alt="", aria-hidden): the real state is
 * always the live text beside them. No resident art is used: a topic keyword group is not a finding,
 * so no resident may stand for it. All strings here are interface wording only; contract text never
 * passes through this file except as nothing (counts and labels only).
 */

import type { ComponentChildren } from 'preact'
import { assetUrl } from '../lib/asset-url'

export type SceneStage = 'empty' | 'ready' | 'reading' | 'stale' | 'read'

/** Which still dresses which real state. Pure, so it can be tested without rendering. */
export const STAGE_STILL: Record<SceneStage, 'threshold' | 'hall' | 'dark' | 'lit'> = {
  empty: 'threshold', // nothing added: the door is ajar
  ready: 'hall', // sources are in, no read yet: the corridor
  reading: 'dark', // the local read is actually running: unlit lantern
  stale: 'hall', // the draft changed after a read: back to the corridor
  read: 'lit', // a read exists for exactly this draft: lit lantern
}

const STILL_URL = (name: string): string => assetUrl(`assets/house/${name}.webp`)

export function stageOf(p: { includedCount: number; running: boolean; hasRead: boolean; current: boolean }): SceneStage {
  if (p.running) return 'reading'
  if (p.hasRead && p.current) return 'read'
  if (p.hasRead && !p.current) return 'stale'
  return p.includedCount === 0 ? 'empty' : 'ready'
}

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
}

interface UploadSceneProps {
  stage: SceneStage
  sourceCount: number
  includedCount: number
  characters: number
  /** A file import is in progress (real). */
  importing: boolean
  /** Count of import problems currently listed on the screen. */
  issueCount: number
  /** Paragraph count of the current read, when stage is 'read'. */
  paragraphs?: number
  /** Real wording for the stale note (already localized by the caller). */
  staleText?: string
  runLabel: string
  openFileLabel: string
  pasteLabel: string
  runDisabled: boolean
  onOpenFile: () => void
  onPaste: () => void
  onRun: () => void
}

function statusText(p: UploadSceneProps): string {
  const lines: string[] = []
  switch (p.stage) {
    case 'empty':
      lines.push(p.sourceCount === 0 ? 'No contract added yet. Open a TXT or PDF file, or paste the text.' : 'Every source is switched off. Include one to read it.')
      break
    case 'ready':
      lines.push(`${plural(p.includedCount, 'source', 'sources')} ready, ${plural(p.characters, 'character', 'characters')}. Nothing has been read yet.`)
      break
    case 'reading':
      lines.push('Reading in this browser.')
      break
    case 'stale':
      lines.push(p.staleText ?? 'The draft changed since the last read. Run the local read again.')
      break
    case 'read':
      lines.push(`Read finished for this draft: ${plural(p.paragraphs ?? 0, 'paragraph', 'paragraphs')}. The topic rooms are below.`)
      break
  }
  if (p.importing) lines.push('Importing a file.')
  if (p.issueCount > 0) lines.push(`${plural(p.issueCount, 'file or text', 'files or texts')} could not be added. Details are under Sources.`)
  return lines.join(' ')
}

/** The layered import/run scene: still, veil, live status and the three actions. */
export function UploadScene(p: UploadSceneProps) {
  const still = STAGE_STILL[p.stage]
  return (
    <section class="house-scene" data-ht-scene="upload" data-ht-stage={p.stage} data-ht-still={still} aria-labelledby="house-scene-title">
      <div class="house-scene__art" aria-hidden="true">
        <img key={still} class="house-scene__still" src={STILL_URL(still)} width={1280} height={720} alt="" decoding="async" draggable={false} />
        <span class="house-scene__veil" />
        <span class="house-scene__glow" />
      </div>
      <div class="house-scene__body">
        <p class="house-scene__kicker">Your contract, on this device</p>
        <h2 id="house-scene-title" class="house-scene__title">Find your way through your own contract.</h2>
        <p class="house-scene__status" role="status" aria-busy={p.stage === 'reading'} data-ht-scene-status="">
          {statusText(p)}
        </p>
        {p.stage === 'reading' && (
          <div class="house-scene__door" data-ht-busy-door="" aria-hidden="true">
            <svg viewBox="0 0 80 120" width="80" height="120" focusable="false">
              <rect class="house-scene__door-leaf" x="8" y="6" width="64" height="114" rx="3" />
              <circle class="house-scene__door-plate" cx="58" cy="66" r="7" />
              <path class="house-scene__door-hole" d="M58 62.5a2.6 2.6 0 0 1 1.3 4.9l.9 4.1h-4.4l.9-4.1a2.6 2.6 0 0 1 1.3-4.9z" />
              <rect class="house-scene__door-light" x="8" y="116" width="64" height="3" />
            </svg>
          </div>
        )}
        <div class="house-scene__actions">
          <button type="button" class="btn btn--primary house-scene__file" data-ht-scene-action="file" disabled={p.importing} aria-busy={p.importing} onClick={p.onOpenFile}>
            {p.openFileLabel}
          </button>
          <button type="button" class="btn btn--secondary house-scene__paste" data-ht-scene-action="paste" onClick={p.onPaste}>
            {p.pasteLabel}
          </button>
          <button type="button" class="btn btn--primary house-scene__run" data-ht-scene-action="run" disabled={p.runDisabled} aria-busy={p.stage === 'reading'} aria-describedby={p.includedCount === 0 ? 'review-local-none' : undefined} onClick={p.onRun}>
            {p.runLabel}
          </button>
        </div>
      </div>
    </section>
  )
}

export interface RoomDoor {
  topic: string
  label: string
  count: number
  open: boolean
  /** Real reading progress for this room (passages the reader opened). Absent: nothing is shown. */
  progress?: { status: 'unvisited' | 'partly' | 'read'; text: string }
}

interface TopicRoomsProps {
  doors: readonly RoomDoor[]
  navLabel: string
  intro: string
  countLabel: (n: string) => string
  numberLocale: string
  onGo: (topic: string) => void
  children?: ComponentChildren
}

/**
 * The topic index as rooms along a corridor: one door per topic that has paragraphs. A door is a real
 * link to its topic group. Open topics show a lit door; the rest stay dark. Count is the real paragraph
 * count of that keyword group, not a finding.
 */
export function TopicRooms({ doors, navLabel, intro, countLabel, numberLocale, onGo, children }: TopicRoomsProps) {
  const openCount = doors.filter((d) => d.open).length
  return (
    <nav class="local-read__nav house-rooms" aria-label={navLabel} data-ht-rooms="" data-ht-rooms-open={openCount}>
      <div class="house-rooms__art" aria-hidden="true">
        <img src={STILL_URL(openCount > 0 ? 'lit' : 'hall')} width={1280} height={720} alt="" decoding="async" loading="lazy" draggable={false} />
        <span class="house-rooms__veil" />
      </div>
      <div class="house-rooms__body">
        <p class="form-hint house-rooms__intro">{intro}</p>
        <ul class="local-read__nav-list house-rooms__list">
          {doors.map((d, i) => {
            const count = d.count.toLocaleString(numberLocale)
            return (
              <li key={d.topic} class="house-door" data-ht-door={d.topic} data-active={d.open ? 'true' : 'false'} data-ht-progress={d.progress?.status} style={`--door-i:${i}`}>
                <a
                  class="local-read__nav-link house-door__link"
                  href={`#local-read-group-${d.topic}`}
                  aria-current={d.open ? 'true' : undefined}
                  aria-label={`${d.label}, ${countLabel(count)}${d.open ? ', open' : ''}${d.progress ? `, ${d.progress.text}` : ''}`}
                  onClick={(e) => {
                    e.preventDefault()
                    onGo(d.topic)
                  }}
                >
                  <span class="house-door__frame" aria-hidden="true"><span class="house-door__leaf" /></span>
                  <span class="local-read__nav-name house-door__name">{d.label}</span>
                  {d.progress && <span class="house-door__status" data-ht-door-status="" aria-hidden="true">{d.progress.text}</span>}
                  <span class="local-read__nav-count house-door__count" aria-hidden="true">{count}</span>
                </a>
              </li>
            )
          })}
        </ul>
        {children}
      </div>
    </nav>
  )
}
