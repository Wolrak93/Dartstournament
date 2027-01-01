import { act, renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCameraEntry } from '../camera/useCameraEntry'

class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  url: string
  sent: Record<string, unknown>[] = []
  isClosed = false

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  send(text: string) {
    this.sent.push(JSON.parse(text) as Record<string, unknown>)
  }

  close() {
    // onclose is driven by the tests.
    this.isClosed = true
  }
}

type Entry = Parameters<typeof useCameraEntry>[0]

const FIRST: Entry = { game: 'match:12', leg: 1, visit: 0 }
const T20 = { id: 1798805349106, field: 'T20', sure: true, neighbours: ['20'] }

const socket = (index = 0) => FakeWebSocket.instances[index]
const open = (index = 0) => act(() => socket(index).onopen?.())

const answer = (entry: Entry, darts = [T20], state = 'ready', index = 0) =>
  act(() => {
    const data = { state, game: null, leg: null, visit: null, ...entry, darts }
    socket(index).onmessage?.({ data: JSON.stringify({ type: 'camera', data }) })
  })

const reconnect = () => {
  act(() => socket(0).onclose?.())
  act(() => vi.advanceTimersByTime(3000))
}

const render = (entry: Entry, wrapper?: typeof StrictMode) =>
  renderHook((props: { entry: Entry }) => useCameraEntry(props.entry), {
    initialProps: { entry },
    wrapper,
  })

const entryMessage = (opened: boolean, entry: Entry) => ({
  type: 'entry',
  client: expect.any(String),
  opened,
  ...entry,
})

describe('useCameraEntry', () => {
  beforeEach(() => {
    FakeWebSocket.instances = []
    vi.stubGlobal('WebSocket', FakeWebSocket)
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('is off until the backend says otherwise', () => {
    const { result } = render(FIRST)
    expect(socket().url).toMatch(/\/ws\/camera$/)
    expect(result.current).toMatchObject({ state: 'off', isOn: false, darts: [] })
  })

  it.each([
    ['off', false],
    ['elsewhere', false],
    ['starting', true],
    ['ready', true],
    ['stopped', true],
  ])('reports the state %s', (state, isOn) => {
    const { result } = render(FIRST)
    open()
    answer(FIRST, [], state)
    expect(result.current).toMatchObject({ state, isOn })
  })

  it('opens the entry once the connection is there', () => {
    render(FIRST)
    expect(socket().sent).toEqual([])
    open()
    expect(socket().sent).toEqual([entryMessage(true, FIRST)])
  })

  it('goes on with the next visit and a new leg without opening again', () => {
    const { rerender } = render(FIRST)
    open()
    answer(FIRST)
    rerender({ entry: { ...FIRST!, visit: 1 } })
    rerender({ entry: { ...FIRST!, leg: 2 } })
    expect(socket().sent.slice(1)).toEqual([
      entryMessage(false, { ...FIRST!, visit: 1 }),
      entryMessage(false, { ...FIRST!, leg: 2 }),
    ])
  })

  it('sends nothing for the same entry in a new object', () => {
    const { rerender } = render(FIRST)
    open()
    rerender({ entry: { ...FIRST! } })
    expect(socket().sent).toHaveLength(1)
  })

  it('opens another game', () => {
    const { rerender } = render(FIRST)
    open()
    const other = { game: 'rumble:3', leg: 1, visit: 0 }
    rerender({ entry: other })
    expect(socket().sent[1]).toEqual(entryMessage(true, other))
  })

  it('sends no entry without one and opens it when it appears', () => {
    const { result, rerender } = render(null)
    open()
    answer(null)
    expect(socket().sent).toEqual([])
    expect(result.current.darts).toEqual([])
    rerender({ entry: FIRST })
    rerender({ entry: null })
    rerender({ entry: FIRST })
    expect(socket().sent).toEqual([entryMessage(true, FIRST), entryMessage(true, FIRST)])
  })

  it('uses the same client id for every entry of the page', () => {
    render(FIRST)
    render(FIRST)
    open(0)
    open(1)
    expect(socket(0).sent[0].client).toBe(socket(1).sent[0].client)
    expect(socket(0).sent[0].client).not.toBe('')
  })

  it('does not need a secure context for the client id', async () => {
    // Phones open the page with http, where crypto.randomUUID does not exist.
    vi.stubGlobal('crypto', {})
    vi.resetModules()
    const module = await import('../camera/useCameraEntry')
    renderHook(() => module.useCameraEntry(FIRST))
    open()
    expect(socket().sent[0].client).not.toBe('')
  })

  it('gives the darts of the current visit only', () => {
    const { result, rerender } = render(FIRST)
    open()
    answer(FIRST)
    expect(result.current.darts).toEqual([T20])
    const next = { ...FIRST!, visit: 1 }
    rerender({ entry: next })
    expect(result.current.darts).toEqual([])
    answer(FIRST)
    expect(result.current.darts).toEqual([])
    answer(next)
    expect(result.current.darts).toEqual([T20])
  })

  it.each([
    ['game', { game: 'match:13' }],
    ['leg', { leg: 2 }],
    ['visit', { visit: 1 }],
  ])('ignores the darts of another %s', (_, other) => {
    const { result } = render(FIRST)
    open()
    answer({ ...FIRST!, ...other })
    expect(result.current.darts).toEqual([])
  })

  it('waits for a new answer after going back to a visit', () => {
    const { result, rerender } = render(FIRST)
    open()
    answer(FIRST)
    rerender({ entry: { ...FIRST!, visit: 1 } })
    rerender({ entry: FIRST })
    expect(result.current.darts).toEqual([])
  })

  it('keeps state and darts while the connection is lost and enters again', () => {
    const { result } = render(FIRST)
    open()
    answer(FIRST)
    act(() => socket().onclose?.())
    expect(result.current).toMatchObject({ state: 'ready', darts: [T20] })
    act(() => vi.advanceTimersByTime(2999))
    expect(FakeWebSocket.instances).toHaveLength(1)
    act(() => vi.advanceTimersByTime(1))
    open(1)
    expect(socket(1).sent).toEqual([entryMessage(false, FIRST)])
  })

  it('sends only the newest visit after a reconnect', () => {
    const { rerender } = render(FIRST)
    open()
    answer(FIRST)
    act(() => socket().onclose?.())
    rerender({ entry: { ...FIRST!, visit: 1 } })
    rerender({ entry: { ...FIRST!, visit: 2 } })
    act(() => vi.advanceTimersByTime(3000))
    open(1)
    expect(socket(0).sent).toHaveLength(1)
    expect(socket(1).sent).toEqual([entryMessage(false, { ...FIRST!, visit: 2 })])
  })

  it('still opens a game that was opened while the connection was lost', () => {
    const { rerender } = render(FIRST)
    open()
    act(() => socket().onclose?.())
    const other = { game: 'match:13', leg: 1, visit: 0 }
    rerender({ entry: other })
    act(() => vi.advanceTimersByTime(3000))
    open(1)
    expect(socket(1).sent).toEqual([entryMessage(true, other)])
  })

  it.each<[string, (() => void) | null, boolean]>([
    ['again without an answer', null, true],
    ['again if only an older entry was answered', () => answer({ ...FIRST!, visit: 7 }), true],
    ['again if the answer came before the entry', () => answer(null), true],
    ['only once with an answer', () => answer(FIRST), false],
    ['only once if another device has the darts', () => answer(null, [], 'elsewhere'), false],
  ])('opens the entry %s on a connection that dies', (_, respond, opened) => {
    render(FIRST)
    open()
    respond?.()
    reconnect()
    open(1)
    expect(socket(1).sent).toEqual([entryMessage(opened, FIRST)])
  })

  it('is connected again only after the answer to the current entry', () => {
    const { result, rerender } = render(FIRST)
    expect(result.current.isConnected).toBe(true) // nothing is lost yet
    open()
    answer(FIRST)
    act(() => socket().onclose?.())
    expect(result.current).toMatchObject({ isConnected: false, isOn: true, darts: [T20] })
    act(() => vi.advanceTimersByTime(3000))
    open(1)
    const next = { ...FIRST!, visit: 1 }
    rerender({ entry: next })
    for (const entry of [null, FIRST]) {
      answer(entry, [], 'ready', 1)
      expect(result.current.isConnected).toBe(false)
    }
    answer(next, [T20], 'ready', 1)
    expect(result.current).toMatchObject({ isConnected: true, darts: [T20] })
    rerender({ entry: { ...FIRST!, visit: 2 } })
    expect(result.current.isConnected).toBe(true)
  })

  it.each([
    ['without an entry', null, 'ready'],
    ['if another device has the darts', FIRST, 'elsewhere'],
  ])('is connected again after the first message %s', (_, entry, state) => {
    const { result } = render(entry)
    open()
    reconnect()
    open(1)
    expect(result.current.isConnected).toBe(false)
    answer(null, [], state, 1)
    expect(result.current.isConnected).toBe(true)
  })

  it('reports a deleted dart and an empty board', () => {
    const { result } = render(FIRST)
    open()
    act(() => {
      result.current.removeDart(T20.id)
      result.current.reportEmpty()
    })
    expect(socket().sent.slice(1)).toEqual([
      { type: 'remove', dart: T20.id },
      { type: 'board_empty' },
    ])
  })

  const remove = { type: 'remove', dart: T20.id }

  it('sends a dart deleted while disconnected after the entry, but no empty board', () => {
    const { result } = render(FIRST)
    open()
    answer(FIRST)
    act(() => socket().onclose?.())
    act(() => {
      result.current.removeDart(T20.id)
      result.current.reportEmpty()
    })
    act(() => vi.advanceTimersByTime(3000))
    open(1)
    expect(socket(0).sent).toHaveLength(1)
    expect(socket(1).sent).toEqual([entryMessage(false, FIRST), remove])
  })

  it('sends a deletion again that may have gone into a dead connection', () => {
    const { result, rerender } = render(FIRST)
    open()
    answer(FIRST)
    act(() => result.current.removeDart(T20.id))
    const next = { ...FIRST!, visit: 1 }
    rerender({ entry: next })
    expect(socket().sent.slice(1)).toEqual([remove, entryMessage(false, next)])
    reconnect()
    open(1)
    expect(socket(1).sent).toEqual([entryMessage(false, next), remove])
  })

  it('keeps a deletion until the entry can be sent', () => {
    const { result, rerender } = render(FIRST)
    open()
    act(() => result.current.removeDart(T20.id))
    rerender({ entry: null })
    reconnect()
    open(1)
    expect(socket(1).sent).toEqual([])
    rerender({ entry: FIRST })
    expect(socket(1).sent).toEqual([entryMessage(true, FIRST), remove])
  })

  it('forgets the deletions when another game starts', () => {
    const { result, rerender } = render(FIRST)
    open()
    act(() => result.current.removeDart(T20.id))
    const other = { game: 'match:13', leg: 1, visit: 0 }
    rerender({ entry: other })
    answer(other)
    reconnect()
    open(1)
    expect(socket(1).sent).toEqual([entryMessage(false, other)])
  })

  it('opens the entry once with the double effects of StrictMode', () => {
    render(FIRST, StrictMode)
    expect(FakeWebSocket.instances).toHaveLength(2)
    expect(socket(0).isClosed).toBe(true)
    open(0)
    open(1)
    expect(socket(0).sent).toEqual([])
    expect(socket(1).sent).toEqual([entryMessage(true, FIRST)])
  })

  it('stays closed after the page has been left', () => {
    const { unmount } = render(FIRST)
    open()
    unmount()
    expect(socket().isClosed).toBe(true)
    reconnect()
    expect(FakeWebSocket.instances).toHaveLength(1)
  })

  describe('the cameras used by another device', () => {
    const entries = (index = 0) => socket(index).sent.filter(({ type }) => type === 'entry')

    it('are taken over with the current entry', () => {
      const { result, rerender } = render(FIRST)
      open()
      answer(FIRST)
      answer(null, [], 'elsewhere')
      const next = { ...FIRST!, visit: 1 }
      rerender({ entry: next })
      answer(null, [], 'elsewhere')
      expect(result.current).toMatchObject({ state: 'elsewhere', isOn: false, darts: [] })
      act(() => result.current.takeOver())
      expect(socket().sent.at(-1)).toEqual(entryMessage(true, next))
      answer(next)
      expect(result.current).toMatchObject({ state: 'ready', isOn: true, darts: [T20] })
      // Back at the other device, and here again
      answer(null, [], 'elsewhere')
      act(() => result.current.takeOver())
      answer(next)
      expect(result.current.state).toBe('ready')
      expect(entries().map(({ opened }) => opened)).toEqual([true, false, true, true])
      reconnect()
      open(1)
      expect(socket(1).sent).toEqual([entryMessage(false, next)])
    })

    it('are taken over after the reconnect if the connection is lost', () => {
      const { result } = render(FIRST)
      open()
      answer(null, [], 'elsewhere')
      act(() => socket().onclose?.())
      act(() => result.current.takeOver())
      act(() => vi.advanceTimersByTime(3000))
      open(1)
      expect(socket(1).sent).toEqual([entryMessage(true, FIRST)])
    })

    it('are not taken over without an entry', () => {
      const { result } = render(null)
      open()
      act(() => result.current.takeOver())
      expect(socket().sent).toEqual([])
    })

    it('send no darts to this one', () => {
      const { result } = render(FIRST)
      open()
      vi.advanceTimersByTime(100)
      answer(null, [], 'elsewhere')
      const since = performance.now()
      vi.advanceTimersByTime(100)
      answer(null, [], 'elsewhere')
      expect(result.current).toMatchObject({ isConnected: true, missingSince: since })
      answer(FIRST)
      expect(result.current.missingSince).toBeNull()
    })

    it('are expected here as soon as this device opens an entry', () => {
      const { result, rerender } = render(FIRST)
      open()
      answer(FIRST)
      rerender({ entry: null })
      answer(null, [], 'elsewhere')
      rerender({ entry: FIRST })
      expect(result.current.state).toBe('starting')
      answer(FIRST)
      expect(result.current.state).toBe('ready')
    })
  })

  describe('a dead connection', () => {
    const PING = { type: 'ping' }
    const pings = (index = 0) => socket(index).sent.filter(({ type }) => type === 'ping').length
    const pong = (index = 0) => act(() => socket(index).onmessage?.({ data: '{"type": "pong"}' }))
    const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms))
    const show = (isVisible: boolean) =>
      act(() => {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(
          isVisible ? 'visible' : 'hidden',
        )
        document.dispatchEvent(new Event('visibilitychange'))
      })
    const start = (wrapper?: typeof StrictMode) => {
      const view = render(FIRST, wrapper)
      const index = FakeWebSocket.instances.length - 1
      open(index)
      answer(FIRST, [T20], 'ready', index)
      return view
    }
    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('is noticed without an answer to the ping, and replaced at once', () => {
      const { result } = start()
      pass(4999)
      expect(pings()).toBe(0)
      pass(1)
      expect(socket().sent.at(-1)).toEqual(PING)
      pass(2999)
      expect(result.current.isConnected).toBe(true)
      expect(FakeWebSocket.instances).toHaveLength(1)
      pass(1)
      expect(result.current).toMatchObject({ isConnected: false, darts: [T20] })
      expect(socket().isClosed).toBe(true)
      expect(FakeWebSocket.instances).toHaveLength(2)
      open(1)
      expect(socket(1).sent).toEqual([entryMessage(false, FIRST)])
      answer(FIRST, [T20], 'ready', 1)
      expect(result.current.isConnected).toBe(true)
      pass(5000)
      expect([pings(0), pings(1)]).toEqual([1, 1])
    })

    it('is not assumed while messages arrive', () => {
      const { result } = start()
      for (let round = 1; round <= 4; round += 1) {
        pass(round === 1 ? 5000 : 2001)
        expect(pings()).toBe(round)
        pass(2999)
        if (round % 2 === 0) pong()
        else answer(FIRST)
      }
      pass(2000)
      expect(result.current.isConnected).toBe(true)
      expect(FakeWebSocket.instances).toHaveLength(1)
    })

    it('has no effect any more with its late events', () => {
      const { result } = start()
      pass(8000)
      open(1)
      answer(FIRST, [], 'ready', 1)
      open(0)
      answer(FIRST, [T20], 'stopped', 0)
      act(() => socket(0).onclose?.())
      pass(3000)
      expect(result.current).toMatchObject({ state: 'ready', isConnected: true, darts: [] })
      expect(FakeWebSocket.instances).toHaveLength(2)
      act(() => result.current.reportEmpty())
      expect(socket(1).sent.at(-1)).toEqual({ type: 'board_empty' })
    })

    it('is looked for at once when the page is visible again', () => {
      const { result } = start()
      show(false)
      expect(pings()).toBe(0)
      show(true)
      expect(pings()).toBe(1)
      pass(2999)
      expect(result.current.isConnected).toBe(true)
      pass(1)
      expect(result.current.isConnected).toBe(false)
      expect(FakeWebSocket.instances).toHaveLength(2)
    })

    it('is replaced at once when the page is visible again', () => {
      start()
      act(() => socket().onclose?.())
      show(false)
      expect(FakeWebSocket.instances).toHaveLength(1)
      show(true)
      expect(FakeWebSocket.instances).toHaveLength(2)
      pass(3000)
      expect(FakeWebSocket.instances).toHaveLength(2) // not once more by the timer
    })

    it('is not assumed because of a timer in a hidden page', () => {
      const { result } = start()
      pass(5000)
      show(false)
      pass(3000)
      expect(result.current.isConnected).toBe(true)
      pass(1000)
      show(true)
      pass(2999)
      expect(result.current.isConnected).toBe(true)
      pong()
      pass(1)
      expect(result.current.isConnected).toBe(true)
      expect(FakeWebSocket.instances).toHaveLength(1)
    })

    it('is not assumed because of a timer that a sleeping device has delayed', () => {
      const { result } = start()
      pass(5000)
      vi.setSystemTime(Date.now() + 60_000)
      pass(3000) // the answer can still wait behind this timer
      expect(result.current.isConnected).toBe(true)
      expect(pings()).toBe(2)
      pass(3000)
      expect(result.current.isConnected).toBe(false)
    })

    it('hides darts since its last message', () => {
      const { result } = start()
      expect(result.current.missingSince).toBeNull()
      pass(1000)
      pong()
      const last = performance.now()
      pass(4000 + 3000)
      expect(result.current.missingSince).toBe(last)
      // The next one does not get an answer either
      open(1)
      pass(1000)
      act(() => socket(1).onclose?.())
      expect(result.current.missingSince).toBe(last)
      pass(3000)
      open(2)
      answer(FIRST, [T20], 'ready', 2)
      expect(result.current.missingSince).toBeNull()
    })

    it('is replaced only once with the double effects of StrictMode', () => {
      start(StrictMode)
      expect(FakeWebSocket.instances).toHaveLength(2)
      pass(8000)
      expect([pings(0), pings(1)]).toEqual([0, 1])
      expect(FakeWebSocket.instances).toHaveLength(3)
    })

    it.each<[string, () => void]>([
      ['a connection', () => undefined],
      ['a ping without an answer', () => pass(5000)],
      ['a lost connection', () => act(() => socket().onclose?.())],
    ])('leaves no timer behind after %s', (_, happen) => {
      const { unmount } = start()
      happen()
      unmount()
      expect(vi.getTimerCount()).toBe(0)
      const sent = socket().sent.length
      show(true)
      expect(socket().sent).toHaveLength(sent)
      expect(FakeWebSocket.instances).toHaveLength(1)
    })
  })

  it('ignores other messages', () => {
    const { result } = render(FIRST)
    open()
    act(() => socket().onmessage?.({ data: '{"type": "pong"}' }))
    expect(result.current.state).toBe('off')
  })
})
