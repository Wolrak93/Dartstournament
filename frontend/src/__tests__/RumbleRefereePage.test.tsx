import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getRumbleState,
  refereeRecordRumbleVisit,
  refereeStartRumble,
  refereeUndoRumbleVisit,
  releaseRumbleReferee,
  sendRumblePendingDarts,
} from '../api/client'
import type { RumbleState } from '../api/types'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import { setToken } from '../mobile/mobileAuth'
import RumbleRefereePage from '../mobile/referee/RumbleRefereePage'
import { dart, passLock, report, sentEntries, switchOn } from './fakeCamera'
import { makeFinishedRumble, makeFinishRumble, makeRumble } from './rumbleFixtures'

vi.mock('../api/client', () => ({
  WS_BASE: 'ws://test',
  getRumbleState: vi.fn(),
  refereeRecordRumbleVisit: vi.fn(),
  refereeStartRumble: vi.fn(),
  refereeUndoRumbleVisit: vi.fn(),
  releaseRumbleReferee: vi.fn(),
  sendRumblePendingDarts: vi.fn(),
}))
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))

const REFEREE = { referee_id: 7, referee_name: 'Lena' }

let lastEvent: WsEvent | null

/** What the server returns from now on. */
const serve = (state: RumbleState) =>
  vi.mocked(getRumbleState).mockResolvedValue({ ...REFEREE, ...state, ...REFEREE })

const page = () => (
  <MemoryRouter initialEntries={['/mobile/rumble/1']}>
    <Routes>
      <Route path="/mobile/rumble/:rumbleId" element={<RumbleRefereePage />} />
      <Route path="/mobile/spiele" element={<p>Spiele page</p>} />
    </Routes>
  </MemoryRouter>
)

const tap = async (name: string) => userEvent.click(await screen.findByRole('button', { name }))
const entry = () => screen.findByRole('region', { name: 'Eingabe' })

/** Anna has checked out, so Ben and Dora are out and Cem is next. */
function afterCheckout(): RumbleState {
  const state = makeFinishRumble({ current_player_id: 3, total_visits: 5 })
  const [anna, ben, cem, dora] = state.players
  state.players = [
    { ...anna, target: null, remaining: null, visits_left: 0, is_safe: true },
    { ...ben, out_position: 1 },
    cem,
    { ...dora, out_position: 1 },
  ]
  return state
}

describe('RumbleRefereePage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    lastEvent = null
    localStorage.clear()
    setToken('t', 7, 'Lena')
    vi.mocked(useWebSocket).mockImplementation(() => ({ lastEvent, isConnected: true }))
    for (const action of [
      refereeRecordRumbleVisit,
      refereeStartRumble,
      refereeUndoRumbleVisit,
      releaseRumbleReferee,
      sendRumblePendingDarts,
    ]) {
      vi.mocked(action as () => Promise<void>).mockResolvedValue()
    }
    serve(makeRumble())
  })

  it('starts the Rumble', async () => {
    serve(makeRumble({ status: 'pending' }))
    render(page())
    const order = await screen.findByRole('list', { name: 'Reihenfolge' })
    expect(within(order).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Anna',
      'Ben',
      'Cem',
      'Dora',
    ])
    expect(screen.queryByRole('button', { name: /korrigieren/ })).not.toBeInTheDocument()
    serve(makeRumble())
    await tap('Rumble starten')
    expect(refereeStartRumble).toHaveBeenCalledWith(1)
    expect(await entry()).toBeInTheDocument()
  })

  it('shows the finish for this visit in finish mode', async () => {
    serve(makeFinishRumble({ finish_plan: { 3: { 40: '20 D10' } } }))
    render(page())
    expect(await screen.findByText('Jetzt: 20 D10')).toBeInTheDocument()
  })

  it('shows the task in setup mode', async () => {
    serve(makeFinishRumble({ current_player_id: 2, checkout_suggestion: null }))
    render(page())
    expect(await entry()).toHaveTextContent('Ben braucht 61+')
    expect(screen.getByRole('group', { name: 'Spielstand' })).toHaveTextContent('Hürde60')
    await tap('20')
    expect(screen.getByRole('group', { name: 'Spielstand' })).toHaveTextContent('20 geworfen')
    expect(await entry()).toHaveTextContent('Ben · noch min 41')
  })

  it('shows the task in finish mode and follows the darts', async () => {
    serve(makeFinishRumble())
    render(page())
    expect(await entry()).toHaveTextContent('Anna · noch 3 Aufnahmen · D20')
    expect(screen.getByRole('group', { name: 'Spielstand' })).toHaveTextContent('Rest 40Finish40')
    expect(await entry()).not.toHaveTextContent('Hürde')
    await tap('20')
    expect(await entry()).toHaveTextContent('D10')
    expect(screen.getByRole('group', { name: 'Spielstand' })).toHaveTextContent('Rest 20Finish40')
    expect(sendRumblePendingDarts).toHaveBeenCalledWith(1, 4, [{ label: '20', value: 20 }])
    await tap('Triple')
    await tap('T20')
    expect(screen.getByRole('group', { name: 'Spielstand' })).toHaveTextContent('Überworfen')
  })

  it('sends the visit with the known visits', async () => {
    serve(makeFinishRumble())
    render(page())
    await tap('Double')
    await tap('D20')
    serve(afterCheckout())
    await tap('Bestätigen')
    expect(refereeRecordRumbleVisit).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        player_id: 1,
        dart1: 40,
        dart_bands: ['double', 'miss', 'miss'],
        known_visits: 4,
      }),
    )
    // The darts are cleared for the next player.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Bestätigen' })).toBeDisabled())
  })

  it('does not send a saved checkout again', async () => {
    serve(makeFinishRumble())
    vi.mocked(refereeRecordRumbleVisit).mockRejectedValue(new TypeError('Failed to fetch'))
    render(page())
    await tap('Double')
    await tap('D20')
    serve(afterCheckout())
    await tap('Bestätigen')
    expect(await screen.findByText('Raus: Ben, Dora')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(refereeRecordRumbleVisit).toHaveBeenCalledTimes(1)
  })

  it('keeps the darts and shows the error when offline', async () => {
    vi.mocked(refereeRecordRumbleVisit).mockRejectedValue(new TypeError('Failed to fetch'))
    render(page())
    await tap('20')
    await tap('Bestätigen')
    expect(await screen.findByRole('alert')).toHaveTextContent('Keine Verbindung')
    expect(screen.getByRole('list', { name: 'Darts' })).toHaveTextContent('20')
  })

  it('names the players who are out until the next visit', async () => {
    serve(makeFinishRumble())
    render(page())
    await tap('Double')
    await tap('D20')
    serve(afterCheckout())
    await tap('Bestätigen')
    expect(await screen.findByRole('status')).toHaveTextContent('Raus: Ben, Dora')
    await tap('1')
    serve({ ...afterCheckout(), current_player_id: 1, total_visits: 6 })
    await tap('Bestätigen')
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
  })

  it('shows the winner and ends with "Fertig"', async () => {
    serve(makeFinishedRumble())
    render(page())
    expect(await screen.findByText('Rumble-Sieger: Cem')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /abgeben/ })).not.toBeInTheDocument()
    await tap('Fertig')
    expect(releaseRumbleReferee).toHaveBeenCalledWith(1)
    expect(await screen.findByText('Spiele page')).toBeInTheDocument()
  })

  it('corrects the last checkout after the end', async () => {
    serve(makeFinishedRumble())
    render(page())
    await screen.findByText('Rumble-Sieger: Cem')
    serve(afterCheckout())
    await tap('↩ Letzten Wurf korrigieren')
    expect(refereeUndoRumbleVisit).toHaveBeenCalledWith(1, 6)
    expect(await entry()).toHaveTextContent('Cem')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('leaves the entry when the role is lost', async () => {
    const { rerender } = render(page())
    await entry()
    vi.mocked(getRumbleState).mockResolvedValue(
      makeRumble({ referee_id: 5, referee_name: 'Joachim' }),
    )
    lastEvent = { type: 'referee_update', data: {} }
    rerender(page())
    expect(await screen.findByText('Joachim ist jetzt Schiedsrichter.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Eingabe' })).not.toBeInTheDocument()
  })

  it('offers a retry when loading fails', async () => {
    vi.mocked(getRumbleState).mockRejectedValueOnce(new Error('offline'))
    render(page())
    await tap('Erneut versuchen')
    expect(await entry()).toBeInTheDocument()
  })

  it('shows the saved visit even while a newer event still loads', async () => {
    serve(makeFinishRumble())
    const { rerender } = render(page())
    await tap('Double')
    await tap('D20')
    let answer: (state: RumbleState) => void = () => undefined
    vi.mocked(getRumbleState)
      .mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
      .mockReturnValue(new Promise(() => undefined))
    await tap('Bestätigen')
    lastEvent = { type: 'rumble_visit', data: {} }
    rerender(page())
    answer({ ...afterCheckout(), ...REFEREE })
    await waitFor(async () => expect(await entry()).toHaveTextContent('Cem'))
  })

  describe('with cameras', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['performance'] })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    const findSlot = (name: string) => screen.findByRole('button', { name })

    it('enters a visit and corrects an unsure dart', async () => {
      serve(makeFinishRumble())
      render(page())
      await entry()
      switchOn([dart(1, '5', 'D20')])
      expect(sentEntries()).toEqual(['rumble:1 1 4 opened'])
      expect(screen.getByText('Kamera bereit')).toBeInTheDocument()
      await tap('Dart 1: 5, unsicher')
      const picker = within(screen.getByRole('group', { name: 'Welches Feld?' }))
      await userEvent.click(picker.getByRole('button', { name: 'D20' }))
      await waitFor(() =>
        expect(sendRumblePendingDarts).toHaveBeenLastCalledWith(1, 4, [
          { label: 'D20', value: 40 },
        ]),
      )
      serve(afterCheckout())
      passLock()
      await tap('Bestätigen')
      expect(refereeRecordRumbleVisit).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ dart1: 40, dart_bands: ['double', 'miss', 'miss'] }),
      )
      expect(await findSlot('Dart 1: leer')).toBeInTheDocument()
      expect(sentEntries()).toEqual(['rumble:1 1 4 opened', 'rumble:1 1 5'])
      report([dart(2, '19')])
      expect(await findSlot('Dart 1: 19')).toBeInTheDocument()
    })

    it('sends no entry before the start', async () => {
      serve(makeRumble({ status: 'pending' }))
      render(page())
      await screen.findByRole('button', { name: 'Rumble starten' })
      switchOn()
      expect(sentEntries()).toEqual([])
      serve(makeRumble())
      await tap('Rumble starten')
      await entry()
      expect(sentEntries()).toEqual(['rumble:1 1 0 opened'])
    })

    it('looks as before with the cameras off', async () => {
      const { container } = render(page())
      await entry()
      const before = container.innerHTML
      switchOn([], 'off')
      expect(container.innerHTML).toBe(before)
    })
  })
})
