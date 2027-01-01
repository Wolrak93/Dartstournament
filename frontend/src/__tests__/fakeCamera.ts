/** Stands in for the backend at the other end of /ws/camera. */
import { act } from '@testing-library/react'
import { vi } from 'vitest'
import type { CameraDart } from '../camera/slots'
import type { CameraState } from '../camera/useCameraEntry'

interface Entry {
  game: string
  leg: number
  visit: number
}

type Message = { type: string; dart?: number; opened?: boolean } & Partial<Entry>

/** Replaces WebSocket in all tests, see test-setup.ts: none may reach a real backend. */
export class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  url: string
  sent: Message[] = []

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  send(text: string) {
    this.sent.push(JSON.parse(text) as Message)
  }

  close() {
    // onclose is driven by the tests.
  }
}

const socket = () => {
  const last = FakeWebSocket.instances.filter(({ url }) => url.endsWith('/ws/camera')).at(-1)
  if (last === undefined) throw new Error('No connection to the cameras')
  return last
}

export const sent = (type: string) => socket().sent.filter((message) => message.type === type)

/** The entries that were sent, e.g. "match:1 1 4 opened" for game, leg and visit. */
export const sentEntries = () =>
  sent('entry').map(
    ({ game, leg, visit, opened }) => `${game} ${leg} ${visit}${opened ? ' opened' : ''}`,
  )

export const removedDarts = () => sent('remove').map((message) => message.dart)

/** A dart is unsure if it has neighbours. */
export const dart = (id: number, field: string, ...neighbours: string[]): CameraDart => ({
  id,
  field,
  sure: neighbours.length === 0,
  neighbours,
})

const NO_ENTRY = { game: null, leg: null, visit: null }

/** The answer of the backend, normally for the last entry that was sent. */
export function report(
  darts: CameraDart[],
  state: CameraState = 'ready',
  entry?: Entry | typeof NO_ENTRY,
) {
  const { game, leg, visit } = entry ?? sent('entry').at(-1) ?? NO_ENTRY
  const data = { state, game, leg, visit, darts }
  act(() => socket().onmessage?.({ data: JSON.stringify({ type: 'camera', data }) }))
}

/** The page without the line of the cameras */
export function withoutCameraLine(container: HTMLElement): string {
  const copy = container.cloneNode(true) as HTMLElement
  const line = copy.querySelector('.camera-status')
  ;(line?.closest('.camera-bar') ?? line)?.remove()
  return copy.innerHTML
}

/** The confirm button ignores taps for a moment. Needs a fake clock for `performance`. */
export const passLock = (ms = 700) => act(() => vi.advanceTimersByTime(ms))

/** Connects to the backend with the cameras switched on. */
export function switchOn(darts: CameraDart[] = [], state: CameraState = 'ready') {
  act(() => socket().onopen?.())
  // Like the backend, first without an entry. Showing this also runs all effects that are
  // still due, so afterwards the entry has been sent.
  report([], state)
  report(darts, state)
}

/** Accepts the connection that replaces a lost one. */
export function acceptAgain(darts: CameraDart[]) {
  act(() => socket().onopen?.())
  report([], 'ready', NO_ENTRY)
  report(darts)
}

/** Ends the connection. The result connects again, without waiting for 3 s. */
export function disconnect(): (darts: CameraDart[]) => void {
  let connect = () => {}
  const timer = vi.spyOn(window, 'setTimeout').mockImplementationOnce((callback) => {
    connect = callback as () => void
    return 0 as unknown as ReturnType<typeof setTimeout>
  })
  act(() => socket().onclose?.())
  timer.mockRestore()
  return (darts) => {
    act(() => connect())
    acceptAgain(darts)
  }
}
