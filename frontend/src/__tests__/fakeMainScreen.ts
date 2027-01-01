/** Stands in for the backend at the other end of /ws/quickmatch/host. */
import { act } from '@testing-library/react'
import type { LiveQuickmatchState, PendingDart, QuickmatchAction } from '../api/types'
import { FakeWebSocket } from './fakeCamera'

export type HostMessage =
  | { type: 'state'; state: LiveQuickmatchState }
  | { type: 'answer'; id: number; done: boolean }
  | { type: 'take_over' }

const sockets = () =>
  FakeWebSocket.instances.filter(({ url }) => url === 'ws://test/ws/quickmatch/host')

export const hostSocket = () => {
  const last = sockets().at(-1)
  if (last === undefined) throw new Error('The main screen has not connected')
  return last
}

/** Everything that the main screen has sent on its current connection. */
export const published = () => hostSocket().sent as unknown as HostMessage[]

export const publishedStates = () =>
  published().flatMap((message) => (message.type === 'state' ? [message.state] : []))

export const lastState = () => {
  const last = publishedStates().at(-1)
  if (last === undefined) throw new Error('Nothing published')
  return last
}

export const tell = (message: object) =>
  act(() => hostSocket().onmessage?.({ data: JSON.stringify(message) }))

/** Announces who has the entry, and the darts for the visit that is shown. */
export function giveControl(
  controller: string | null,
  darts: PendingDart[] = [],
  visit: Partial<Pick<LiveQuickmatchState, 'match' | 'total_visits'>> = {},
) {
  const { match, total_visits } = lastState()
  tell({ type: 'control', controller, match, total_visits, darts, ...visit })
}

/** Accepts the connection. Nobody else has the entry, if not told otherwise. */
export function acceptHost(controller: string | null = null) {
  act(() => hostSocket().onopen?.())
  giveControl(controller)
}

let actionId = 0

/** An action of the phone for the state that is shown. Returns whether it was done. */
export function phoneDoes(
  action: QuickmatchAction['action'],
  darts: QuickmatchAction['darts'] = [],
  seen: Partial<QuickmatchAction> = {},
): boolean {
  const { match, total_visits } = lastState()
  actionId += 1
  tell({ type: 'action', id: actionId, match, total_visits, action, darts, ...seen })
  const answer = published().find(
    (message) => message.type === 'answer' && message.id === actionId,
  )
  if (answer?.type !== 'answer') throw new Error('No answer')
  return answer.done
}
