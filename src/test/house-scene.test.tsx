// @vitest-environment jsdom
/**
 * House scene: the import/run stage and the topic rooms reflect real state only. Synthetic text; local only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as localRead from '../lib/local-read'
import { useState } from 'preact/hooks'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { DossierInput } from '../components/DossierInput'
import { STAGE_STILL, UploadScene, stageOf } from '../components/HouseScene'
import { emptyDraft, type ReviewDraft } from '../lib/review-types'

const SENTENCE = 'The renter must pay the invoice within ten days.'

function Harness() {
  const [draft, setDraftState] = useState<ReviewDraft>(emptyDraft())
  return (
    <DossierInput
      draft={draft}
      setDraft={(u) => setDraftState((d) => u(d))}
      problems={[]}
      error={null}
      pending={null}
      configured={false}
      hasHandle={false}
      handleProblem={null}
      onPrepare={() => {}}
      onReconnect={() => {}}
      onDiscardHandle={() => {}}
      onBack={() => {}}
      remoteOff
      lang="en"
      catalog={{} as never}
    />
  )
}

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
})
afterEach(() => cleanup())

const stage = (): HTMLElement => document.querySelector('[data-ht-scene="upload"]') as HTMLElement
const action = (a: string): HTMLButtonElement => document.querySelector(`[data-ht-scene-action="${a}"]`) as HTMLButtonElement

describe('stage mapping', () => {
  it('maps each real state to one of the four existing stills', () => {
    expect(stageOf({ includedCount: 0, running: false, hasRead: false, current: false })).toBe('empty')
    expect(stageOf({ includedCount: 1, running: false, hasRead: false, current: false })).toBe('ready')
    expect(stageOf({ includedCount: 1, running: true, hasRead: false, current: false })).toBe('reading')
    expect(stageOf({ includedCount: 1, running: false, hasRead: true, current: true })).toBe('read')
    expect(stageOf({ includedCount: 1, running: false, hasRead: true, current: false })).toBe('stale')
    expect(Object.values(STAGE_STILL).sort()).toEqual(['dark', 'hall', 'hall', 'lit', 'threshold'])
  })
})

describe('upload scene', () => {
  it('reports import problems as text and keeps the stage honest', () => {
    render(
      <UploadScene stage="empty" sourceCount={0} includedCount={0} characters={0} importing={false} issueCount={2} runLabel="Run local read" openFileLabel="Open contract file" pasteLabel="Add pasted text" runDisabled onOpenFile={() => {}} onPaste={() => {}} onRun={() => {}} />,
    )
    expect(stage().dataset.htStage).toBe('empty')
    expect(stage().textContent).toMatch(/2 files or texts could not be added/)
    expect(action('run').disabled).toBe(true)
    // Decorative art carries no text and is hidden from assistive technology.
    expect(stage().querySelector('.house-scene__art')?.getAttribute('aria-hidden')).toBe('true')
    expect(stage().querySelector('img')?.getAttribute('alt')).toBe('')
  })
})

describe('import to results in the real DossierInput', () => {
  it('starts empty, then lights up for a real immediate read and offers the topic rooms', async () => {
    render(<Harness />)
    expect(stage().dataset.htStage).toBe('empty')
    expect(action('run').disabled).toBe(true)
    expect(screen.getAllByRole('button', { name: 'Run local read' })).toHaveLength(1)

    fireEvent.input(document.getElementById('review-composer-text') as HTMLTextAreaElement, { target: { value: SENTENCE } })
    fireEvent.click(screen.getByRole('button', { name: 'Add as a source' }))
    await waitFor(() => expect(stage().dataset.htStage).toBe('ready'))
    expect(stage().dataset.htStill).toBe('hall')
    expect(action('run').disabled).toBe(false)

    fireEvent.click(action('run'))
    await waitFor(() => expect(stage().dataset.htStage).toBe('read'))
    expect(stage().dataset.htStill).toBe('lit')
    expect(stage().textContent).toMatch(/1 paragraph\./)

    const rooms = document.querySelector('[data-ht-rooms]') as HTMLElement
    const door = rooms.querySelector('[data-ht-door="payments"]') as HTMLElement
    expect(door).not.toBeNull()
    const link = door.querySelector('a') as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('#local-read-group-payments')
    // The passage cited under the door is the literal source text.
    expect(document.getElementById('local-read-group-payments')).not.toBeNull()
    fireEvent.click(link)
    expect(door.dataset.active).toBe('true')
    expect(link.getAttribute('aria-current')).toBe('true')
  })

  it('routes "Go to the local read" to the scene action, then to the results heading', async () => {
    render(<Harness />)
    const jump = screen.getByRole('button', { name: 'Go to the local read' })
    // Nothing included: Run is disabled, so the file action takes focus.
    fireEvent.click(jump)
    expect(document.activeElement).toBe(action('file'))

    fireEvent.input(document.getElementById('review-composer-text') as HTMLTextAreaElement, { target: { value: SENTENCE } })
    fireEvent.click(screen.getByRole('button', { name: 'Add as a source' }))
    await waitFor(() => expect(stage().dataset.htStage).toBe('ready'))
    fireEvent.click(jump)
    expect(document.activeElement).toBe(action('run'))
    expect(screen.getAllByRole('button', { name: 'Run local read' })).toHaveLength(1)

    fireEvent.click(action('run'))
    await waitFor(() => expect(stage().dataset.htStage).toBe('read'))
    fireEvent.click(jump)
    expect(document.activeElement).toBe(document.getElementById('local-read-results-heading'))
  })

  it('keeps focus on the results heading and scrolls its arrival block into view', async () => {
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
    render(<Harness />)
    fireEvent.input(document.getElementById('review-composer-text') as HTMLTextAreaElement, { target: { value: SENTENCE } })
    fireEvent.click(screen.getByRole('button', { name: 'Add as a source' }))
    await waitFor(() => expect(stage().dataset.htStage).toBe('ready'))
    fireEvent.click(action('run'))
    await waitFor(() => expect(stage().dataset.htStage).toBe('read'))
    const heading = document.getElementById('local-read-results-heading') as HTMLElement
    await waitFor(() => expect(document.activeElement).toBe(heading))
    expect(scrolled).toContain(heading.closest('[data-ht-arrival]'))
  })

  it('recovers with a local error and retry when processing throws, showing no result', async () => {
    const buildSpy = vi.spyOn(localRead, 'buildLocalRead').mockImplementationOnce(() => {
      throw new Error('boom')
    })
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    render(<Harness />)
    fireEvent.input(document.getElementById('review-composer-text') as HTMLTextAreaElement, { target: { value: SENTENCE } })
    fireEvent.click(screen.getByRole('button', { name: 'Add as a source' }))
    await waitFor(() => expect(stage().dataset.htStage).toBe('ready'))
    fireEvent.click(action('run'))
    await waitFor(() => expect(document.querySelector('[data-ht-local-error]')).not.toBeNull())
    expect(stage().dataset.htStage).toBe('ready')
    expect(action('run').disabled).toBe(false)
    expect(document.getElementById('local-read-results-heading')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry local read' }))
    await waitFor(() => expect(stage().dataset.htStage).toBe('read'))
    expect(document.querySelector('[data-ht-local-error]')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
    buildSpy.mockRestore()
    vi.unstubAllGlobals()
  })

  it('hides the result and says so when the draft changes after a read', async () => {
    render(<Harness />)
    fireEvent.input(document.getElementById('review-composer-text') as HTMLTextAreaElement, { target: { value: SENTENCE } })
    fireEvent.click(screen.getByRole('button', { name: 'Add as a source' }))
    await waitFor(() => expect(stage().dataset.htStage).toBe('ready'))
    fireEvent.click(action('run'))
    await waitFor(() => expect(stage().dataset.htStage).toBe('read'))
    fireEvent.input(document.getElementById('review-source-text') as HTMLTextAreaElement, { target: { value: `${SENTENCE} Changed.` } })
    await waitFor(() => expect(stage().dataset.htStage).toBe('stale'))
    expect(document.querySelector('[data-ht-rooms]')).toBeNull()
  })
})

describe('wave 1: someone else has a key', () => {
  type Cue = { __htPlayCue?: unknown }
  const add = async (): Promise<void> => {
    fireEvent.input(document.getElementById('review-composer-text') as HTMLTextAreaElement, { target: { value: SENTENCE } })
    fireEvent.click(screen.getByRole('button', { name: 'Add as a source' }))
    await waitFor(() => expect(stage().dataset.htStage).toBe('ready'))
  }
  afterEach(() => {
    delete (window as unknown as Cue).__htPlayCue
    vi.unstubAllGlobals()
  })

  it('shows the closed door only while busy, turns the key once on success, opens the first passage and returns focus', async () => {
    const cue = vi.fn()
    ;(window as unknown as Cue).__htPlayCue = cue
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    render(<Harness />)
    await add()
    expect(document.querySelector('[data-ht-busy-door]')).toBeNull()
    fireEvent.click(action('run'))
    expect(stage().dataset.htStage).toBe('reading')
    const door = document.querySelector('[data-ht-busy-door]') as HTMLElement
    expect(door.getAttribute('aria-hidden')).toBe('true')
    expect(door.querySelector('.house-scene__door-light')).not.toBeNull()
    expect(cue).not.toHaveBeenCalled()
    await waitFor(() => expect(stage().dataset.htStage).toBe('read'))
    expect(document.querySelector('[data-ht-busy-door]')).toBeNull()
    expect(cue).toHaveBeenCalledTimes(1)
    expect(cue.mock.calls[0][0]).toBe('hinge')

    const first = document.querySelector('[data-ht-first-door]') as HTMLElement
    expect(first.dataset.htFirstDoorState).toBe('passage')
    expect(first.textContent).toContain(SENTENCE)
    const open = first.querySelector('[data-ht-first-door-open]') as HTMLButtonElement
    expect(open.textContent).toBe('Open in original')
    open.focus()
    fireEvent.click(open)
    const viewer = document.querySelector('[data-ht-local-original]') as HTMLElement
    expect(viewer).not.toBeNull()
    fireEvent.keyDown(viewer, { key: 'Escape' })
    await waitFor(() => expect(document.activeElement).toBe(open))
    expect(document.querySelector('[data-ht-local-original]')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('never turns the key on failure', async () => {
    const cue = vi.fn()
    ;(window as unknown as Cue).__htPlayCue = cue
    const spy = vi.spyOn(localRead, 'buildLocalRead').mockImplementationOnce(() => {
      throw new Error('boom')
    })
    render(<Harness />)
    await add()
    fireEvent.click(action('run'))
    await waitFor(() => expect(document.querySelector('[data-ht-local-error]')).not.toBeNull())
    expect(cue).not.toHaveBeenCalled()
    expect(document.querySelector('[data-ht-busy-door]')).toBeNull()
    spy.mockRestore()
  })

  it('says so when a read has no passage to open', async () => {
    const empty = { documents: [], passages: [], groups: [], passageCount: 0 } as unknown as localRead.LocalRead
    const spy = vi.spyOn(localRead, 'buildLocalRead').mockReturnValueOnce(empty)
    render(<Harness />)
    await add()
    fireEvent.click(action('run'))
    await waitFor(() => expect(stage().dataset.htStage).toBe('read'))
    const first = document.querySelector('[data-ht-first-door]') as HTMLElement
    expect(first.dataset.htFirstDoorState).toBe('none')
    expect(first.querySelector('button')).toBeNull()
    spy.mockRestore()
  })
})
