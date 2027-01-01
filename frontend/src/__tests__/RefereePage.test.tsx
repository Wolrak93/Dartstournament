import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getMatch,
  getMatchState,
  getPlayers,
  refereeBullThrow,
  refereeRecordVisit,
  refereeStartMatch,
  refereeUndoVisit,
  releaseReferee,
  sendPendingBullThrow,
  sendPendingDarts,
} from '../api/client'
import type { MatchRead, MatchStateResponse, Player } from '../api/types'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import { setToken } from '../mobile/mobileAuth'
import RefereePage from '../mobile/referee/RefereePage'
import {
  dart,
  disconnect,
  removedDarts,
  passLock,
  report,
  sent,
  sentEntries,
  switchOn,
  withoutCameraLine,
} from './fakeCamera'

vi.mock('../api/client', () => ({
  WS_BASE: 'ws://test',
  getMatch: vi.fn(),
  getMatchState: vi.fn(),
  getPlayers: vi.fn(),
  refereeBullThrow: vi.fn(),
  refereeRecordVisit: vi.fn(),
  refereeStartMatch: vi.fn(),
  refereeUndoVisit: vi.fn(),
  releaseReferee: vi.fn(),
  sendPendingBullThrow: vi.fn(),
  sendPendingDarts: vi.fn(),
}))
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))

const MATCH: MatchRead = {
  id: 1,
  tournament_id: 1,
  round_type: 'vorrunde',
  round_number: 1,
  player1_id: 10,
  player2_id: 20,
  player3_id: null,
  player4_id: null,
  starting_score_p1: 301,
  starting_score_p2: 301,
  legs_to_win: 1,
  winner_id: null,
  starting_player_id: 10,
  second_player_id: null,
  status: 'in_progress',
  referee_id: 7,
}

const STATE: MatchStateResponse = {
  match_id: 1,
  status: 'in_progress',
  round_type: 'vorrunde',
  starting_player_id: 10,
  current_player_id: 10,
  remaining_p1: 181,
  remaining_p2: 240,
  legs_to_win: 1,
  current_leg: 1,
  legs_p1: 0,
  legs_p2: 0,
  visit_count_p1: 2,
  visit_count_p2: 2,
  visit_count_p3: null,
  visit_count_p4: null,
  avg_p1: 60,
  avg_p2: 30,
  avg_p3: null,
  avg_p4: null,
  last_visit_total: 60,
  single_out_mode: false,
  checkout_suggestion: null,
  checkout_plan: null,
  finish_plan: {},
  total_visits: 4,
  betting_closed: true,
  referee_id: 7,
  referee_name: 'Lena',
}

const PLAYERS: Player[] = [
  [7, 'Lena'],
  [10, 'Lars'],
  [20, 'Mike'],
  [30, 'Jonas'],
  [40, 'Elina'],
].map(([id, name]) => ({
  id: id as number,
  name: name as string,
  photo_path: null,
  music_path: null,
  championship_count: 0,
  nickname: null, fun_fact: null, best_performance: null, has_pin: true, is_spectator: false,
}))

let lastEvent: WsEvent | null

/** What the server returns from now on. */
function serve(state: Partial<MatchStateResponse> = {}, match: Partial<MatchRead> = {}) {
  vi.mocked(getMatchState).mockResolvedValue({ ...STATE, ...state })
  vi.mocked(getMatch).mockResolvedValue({
    ...MATCH,
    ...(state.status !== undefined && { status: state.status }),
    ...match,
  })
}

const page = () => (
  <MemoryRouter initialEntries={['/mobile/schiedsrichter/1']}>
    <Routes>
      <Route path="/mobile/schiedsrichter/:matchId" element={<RefereePage />} />
      <Route path="/mobile/spiele" element={<p>Spiele page</p>} />
    </Routes>
  </MemoryRouter>
)

const tap = async (name: string) => userEvent.click(await screen.findByRole('button', { name }))
const slots = () => screen.getAllByRole('listitem').map((item) => item.textContent)

describe('RefereePage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    lastEvent = null
    localStorage.clear()
    setToken('t', 7, 'Lena')
    vi.mocked(useWebSocket).mockImplementation(() => ({ lastEvent, isConnected: true }))
    vi.mocked(getPlayers).mockResolvedValue(PLAYERS)
    for (const action of [
      refereeBullThrow,
      refereeRecordVisit,
      refereeStartMatch,
      refereeUndoVisit,
      releaseReferee,
      sendPendingBullThrow,
      sendPendingDarts,
    ]) {
      vi.mocked(action as () => Promise<void>).mockResolvedValue()
    }
    serve()
  })

  describe('bull throw', () => {
    const PENDING = {
      status: 'pending',
      total_visits: 0,
      starting_player_id: null,
      current_player_id: null,
    } as const
    const THROWN = { ...PENDING, status: 'bull_throw', starting_player_id: 10 } as const
    const DOUBLES = { player3_id: 30, player4_id: 40 }

    it('records the bull throw and starts the match', async () => {
      serve(PENDING)
      render(page())
      expect(await screen.findByRole('button', { name: 'Auswerten' })).toBeDisabled()
      await tap('Lars')
      serve(THROWN)
      await tap('Auswerten')
      expect(refereeBullThrow).toHaveBeenCalledWith(1, { winner_id: 10 })
      expect(await screen.findByText('Lars wirft zuerst!')).toBeInTheDocument()
      serve()
      await tap('Weiter')
      expect(refereeStartMatch).toHaveBeenCalledWith(1)
      expect(await screen.findByRole('button', { name: 'Bestätigen' })).toBeInTheDocument()
    })

    it('recognises a bull throw that was saved although the answer got lost', async () => {
      serve(PENDING)
      vi.mocked(refereeBullThrow).mockImplementation(() => {
        serve(THROWN)
        return Promise.reject(new TypeError('Failed to fetch'))
      })
      render(page())
      await tap('Lars')
      await tap('Auswerten')
      expect(await screen.findByText('Lars wirft zuerst!')).toBeInTheDocument()
      await waitFor(() => expect(screen.getByRole('button', { name: 'Weiter' })).toBeEnabled())
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('asks for the best opponent in doubles', async () => {
      serve(PENDING, DOUBLES)
      render(page())
      await tap('Elina')
      expect(screen.getByRole('button', { name: 'Auswerten' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Mike' })).toBeDisabled()
      await tap('Jonas')
      await tap('Auswerten')
      expect(refereeBullThrow).toHaveBeenCalledWith(1, {
        best_player_id: 40,
        best_opponent_id: 30,
      })
    })

    it('allows changing the best player in doubles', async () => {
      serve(PENDING, DOUBLES)
      render(page())
      await tap('Elina')
      await tap('Elina ✓ Bester')
      expect(screen.getByRole('button', { name: 'Mike' })).toBeEnabled()
    })

    it('marks the best player and the best opponent differently', async () => {
      serve(PENDING, DOUBLES)
      render(page())
      await tap('Elina')
      await tap('Jonas')
      const best = screen.getByRole('button', { name: 'Elina ✓ Bester' })
      const opponent = screen.getByRole('button', { name: 'Jonas ✓ Bester Gegner' })
      expect(best).toHaveAttribute('aria-pressed', 'true')
      expect(opponent).toHaveAttribute('aria-pressed', 'true')
      expect(opponent.className).not.toBe(best.className)
    })

    it('sends every selection to the laptop', async () => {
      serve(PENDING, DOUBLES)
      render(page())
      const expectSent = (best: number | null, opponent: number | null) =>
        waitFor(() =>
          expect(sendPendingBullThrow).toHaveBeenLastCalledWith(1, {
            best_player_id: best,
            best_opponent_id: opponent,
          }),
        )
      // After a reload of the phone, the laptop must not show the old selection.
      await screen.findByRole('button', { name: 'Elina' })
      await expectSent(null, null)
      await tap('Elina')
      await expectSent(40, null)
      await tap('Jonas')
      await expectSent(40, 30)
      await tap('Reset')
      await expectSent(null, null)
    })

    it('sends no selection before the walk-on and after the bull throw', async () => {
      serve({ ...PENDING, round_type: 'ko', betting_closed: false }, { round_type: 'ko' })
      const { unmount } = render(page())
      await screen.findByText('Startet zuerst die Einlaufmusik am Laptop.')
      unmount()
      serve(THROWN)
      render(page())
      await screen.findByText('Lars wirft zuerst!')
      expect(sendPendingBullThrow).not.toHaveBeenCalled()
    })

    it('clears a wrong selection with Reset', async () => {
      serve(PENDING)
      render(page())
      await tap('Lars')
      await tap('Reset')
      expect(screen.getByText('Auswahl zurückgesetzt — bitte neu auswählen.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Auswerten' })).toBeDisabled()
    })

    it('waits for the walk-on in KO matches', async () => {
      serve({ ...PENDING, round_type: 'ko', betting_closed: false }, { round_type: 'ko' })
      const { rerender } = render(page())
      expect(
        await screen.findByText('Startet zuerst die Einlaufmusik am Laptop.'),
      ).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Lars' })).not.toBeInTheDocument()

      serve({ ...PENDING, round_type: 'ko' }, { round_type: 'ko' })
      lastEvent = { type: 'match_state', data: {} }
      rerender(page())
      expect(await screen.findByRole('button', { name: 'Lars' })).toBeInTheDocument()
    })

    it('does not wait in the Vorrunde', async () => {
      serve({ ...PENDING, betting_closed: false })
      render(page())
      expect(await screen.findByRole('button', { name: 'Lars' })).toBeInTheDocument()
    })

    it('continues after the bull throw on reload', async () => {
      serve(THROWN)
      render(page())
      expect(await screen.findByText('Lars wirft zuerst!')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Weiter' })).toBeInTheDocument()
    })
  })

  describe('entry', () => {
    it('enters a visit', async () => {
      render(page())
      await tap('Triple')
      await tap('T20')
      await tap('5')
      await tap('0')
      await tap('Bestätigen')
      expect(refereeRecordVisit).toHaveBeenCalledWith(1, {
        player_id: 10,
        dart1: 60,
        dart2: 5,
        dart3: 0,
        bounce_flags: [false, false, false],
        robin_hood_flags: [false, false, false],
        dart_bands: ['triple', 'single', 'miss'],
        known_visits: 4,
      })
    })

    it('offers bull, bullseye, bounce and Robin Hood', async () => {
      render(page())
      await tap('Bull')
      await tap('Bullseye')
      await tap('Bounce')
      expect(slots()).toEqual(['B', 'BE', 'B0'])
      await tap('Löschen')
      await tap('Robin Hood')
      expect(slots()).toEqual(['B', 'BE', 'R0'])
    })

    it('returns to Single after a double', async () => {
      render(page())
      await tap('Double')
      await tap('D16')
      expect(screen.getByRole('button', { name: 'Single' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByRole('button', { name: '16' })).toBeInTheDocument()
    })

    it('accepts no fourth dart', async () => {
      render(page())
      for (const name of ['1', '2', '3']) await tap(name)
      expect(screen.getByRole('button', { name: '4' })).toBeDisabled()
      expect(slots()).toEqual(['1', '2', '3'])
    })

    it('sends every dart to the laptop', async () => {
      render(page())
      await tap('Triple')
      await tap('T20')
      expect(sendPendingDarts).toHaveBeenLastCalledWith(1, 4, [{ label: 'T20', value: 60 }])
      await tap('Löschen')
      await waitFor(() => expect(sendPendingDarts).toHaveBeenLastCalledWith(1, 4, []))
    })

    it('sends only the newest darts after a slow request', async () => {
      let answer = () => {}
      vi.mocked(sendPendingDarts).mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve
        }),
      )
      render(page())
      for (const name of ['1', '2', '3']) await tap(name)
      expect(sendPendingDarts).toHaveBeenCalledTimes(1)
      answer()
      await waitFor(() => expect(sendPendingDarts).toHaveBeenCalledTimes(2))
      expect(vi.mocked(sendPendingDarts).mock.lastCall?.[2]).toHaveLength(3)
    })

    it('does not send an empty list after confirming', async () => {
      render(page())
      await tap('5')
      serve({ total_visits: 5, current_player_id: 20 })
      await tap('Bestätigen')
      await screen.findByText(/Mike wirft/)
      expect(sendPendingDarts).toHaveBeenCalledTimes(1)
    })

    it('ignores errors of the display', async () => {
      vi.mocked(sendPendingDarts).mockRejectedValue(new Error('offline'))
      render(page())
      await tap('5')
      await tap('7')
      expect(slots()).toEqual(['5', '7', '–'])
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('updates score and checkout after every dart', async () => {
      serve({
        remaining_p1: 100,
        checkout_suggestion: { darts: [], is_finish: true, leave: 0, text: 'T20 D20' },
        finish_plan: { 3: { 100: '20 D20 D20' } },
      })
      render(page())
      expect(await screen.findByText(/T20 D20/)).toBeInTheDocument()
      expect(screen.getByText('Jetzt: 20 D20 D20')).toBeInTheDocument()
      await tap('Triple')
      await tap('T20')
      expect(screen.getByText('(40)')).toBeInTheDocument()
      expect(screen.queryByText(/T20 D20/)).not.toBeInTheDocument()
      expect(screen.queryByText(/Jetzt/)).not.toBeInTheDocument()
      expect(screen.getByText(/D20/)).toBeInTheDocument()
    })

    it('keeps the darts and shows the error when offline', async () => {
      vi.mocked(refereeRecordVisit).mockRejectedValue(new TypeError('Failed to fetch'))
      render(page())
      await tap('5')
      await tap('Bestätigen')
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Keine Verbindung. Bitte versuche es noch einmal.',
      )
      expect(slots()).toEqual(['5', '–', '–'])
      expect(screen.getByRole('button', { name: 'Bestätigen' })).toBeEnabled()
    })

    it('recognises a visit that was saved although the answer got lost', async () => {
      vi.mocked(refereeRecordVisit).mockImplementation(() => {
        serve({ total_visits: 5, current_player_id: 20 })
        return Promise.reject(new TypeError('Failed to fetch'))
      })
      render(page())
      await tap('5')
      await tap('Bestätigen')
      await screen.findByText(/Mike wirft/)
      expect(slots()).toEqual(['–', '–', '–'])
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    })

    it('drops the connection error when a later load shows the saved visit', async () => {
      const { rerender } = render(page())
      await tap('5')
      vi.mocked(refereeRecordVisit).mockRejectedValue(new TypeError('Failed to fetch'))
      vi.mocked(getMatchState).mockRejectedValue(new TypeError('Failed to fetch'))
      await tap('Bestätigen')
      expect(await screen.findByRole('alert')).toHaveTextContent('Keine Verbindung.')

      serve({ total_visits: 5, current_player_id: 20 })
      lastEvent = { type: 'match_state', data: {} }
      rerender(page())
      await screen.findByText(/Mike wirft/)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('keeps the connection error when a later load shows no change', async () => {
      const { rerender } = render(page())
      await tap('5')
      vi.mocked(refereeRecordVisit).mockRejectedValue(new TypeError('Failed to fetch'))
      vi.mocked(getMatchState).mockRejectedValue(new TypeError('Failed to fetch'))
      await tap('Bestätigen')
      await screen.findByRole('alert')

      serve({ remaining_p2: 239 })
      lastEvent = { type: 'match_state', data: {} }
      rerender(page())
      await screen.findByText('239')
      expect(screen.getByRole('alert')).toBeInTheDocument()
      expect(slots()).toEqual(['5', '–', '–'])
    })

    it('drops the darts when the score changed', async () => {
      const { rerender } = render(page())
      await tap('5')
      serve({ total_visits: 3, current_player_id: 20 })
      lastEvent = { type: 'visit_undone', data: {} }
      rerender(page())
      await screen.findByText(/Mike wirft/)
      expect(slots()).toEqual(['–', '–', '–'])
    })

    it('keeps the darts when only the checkout changed', async () => {
      const { rerender } = render(page())
      await tap('5')
      serve({ checkout_plan: { 2: { 176: 'T20 T20' } } })
      lastEvent = { type: 'checkout_update', data: {} }
      rerender(page())
      expect(await screen.findByText(/T20 T20/)).toBeInTheDocument()
      expect(slots()).toEqual(['5', '–', '–'])
    })

    it('ignores a second tap while saving', async () => {
      vi.mocked(refereeRecordVisit).mockReturnValue(new Promise(() => {}))
      render(page())
      await tap('5')
      await userEvent.dblClick(screen.getByRole('button', { name: 'Bestätigen' }))
      expect(refereeRecordVisit).toHaveBeenCalledTimes(1)
    })

    it('corrects the last visit', async () => {
      render(page())
      await tap('↩ Letzten Wurf korrigieren')
      expect(refereeUndoVisit).toHaveBeenCalledWith(1, 4)
    })

    it('offers no correction before the first visit', async () => {
      serve({ total_visits: 0 })
      render(page())
      expect(await screen.findByRole('button', { name: 'Bestätigen' })).toBeDisabled()
      expect(
        screen.queryByRole('button', { name: '↩ Letzten Wurf korrigieren' }),
      ).not.toBeInTheDocument()
    })
  })

  describe('with cameras', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['performance'] })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    const CONFIRM_UNSURE = 'Bestätigen (1 unsicher)'
    const EMPTY = ['Dart 1: leer', 'Dart 2: leer', 'Dart 3: leer']
    const slotNames = () =>
      within(screen.getByRole('list', { name: 'Darts' }))
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label'))
    const findPicker = () => screen.queryByRole('group', { name: 'Welches Feld?' })
    const open = async (...cameras: Parameters<typeof switchOn>) => {
      const view = render(page())
      await screen.findByRole('button', { name: 'Bestätigen' })
      switchOn(...cameras)
      return view
    }
    /** What the laptop was told. */
    const pendingDarts = () =>
      vi
        .mocked(sendPendingDarts)
        .mock.calls.map(([, , darts]) => darts.map(({ label }) => label).join(' '))

    it.each(['off', 'elsewhere'] as const)('looks as before in the state "%s"', async (state) => {
      const { container } = render(page())
      await screen.findByRole('button', { name: 'Bestätigen' })
      const before = container.innerHTML
      switchOn([], state)
      expect(state === 'off' ? container.innerHTML : withoutCameraLine(container)).toBe(before)
      expect(within(screen.getByRole('list', { name: 'Darts' })).queryByRole('button')).toBeNull()
      report([dart(1, 'T20')], state)
      expect(slots()).toEqual(['–', '–', '–'])
      expect(sendPendingDarts).not.toHaveBeenCalled()
    })

    it('fills in the darts, shows them on the laptop and saves them', async () => {
      await open()
      expect(sentEntries()).toEqual(['match:1 1 4 opened'])
      expect(screen.getByText('Kamera bereit')).toBeInTheDocument()
      expect(slotNames()).toEqual(EMPTY)
      expect(sendPendingDarts).not.toHaveBeenCalled()

      report([dart(1, 'T20')])
      report([dart(1, 'T20')]) // the same message again
      expect(slotNames()).toEqual(['Dart 1: T20', 'Dart 2: leer', 'Dart 3: leer'])
      expect(screen.getByText('(121)')).toBeInTheDocument()
      await waitFor(() => expect(pendingDarts()).toEqual(['T20']))
      report([dart(1, 'T20'), dart(2, '5'), dart(3, 'BE')])
      await waitFor(() => expect(pendingDarts()).toEqual(['T20', 'T20 5 BE']))
      expect(sendPendingDarts).toHaveBeenLastCalledWith(1, 4, [
        { label: 'T20', value: 60 },
        { label: '5', value: 5 },
        { label: 'BE', value: 50 },
      ])
      expect(screen.getByRole('button', { name: '7' })).toBeDisabled()

      passLock()
      await tap('Bestätigen')
      expect(refereeRecordVisit).toHaveBeenCalledExactlyOnceWith(1, {
        player_id: 10,
        dart1: 60,
        dart2: 5,
        dart3: 50,
        bounce_flags: [false, false, false],
        robin_hood_flags: [false, false, false],
        dart_bands: ['triple', 'single', 'bullseye'],
        known_visits: 4,
      })
    })

    it('reports darts once in StrictMode', async () => {
      render(<StrictMode>{page()}</StrictMode>)
      await screen.findByRole('button', { name: 'Bestätigen' })
      switchOn([dart(1, 'T20')])
      expect(slotNames()[0]).toBe('Dart 1: T20')
      await waitFor(() => expect(pendingDarts()).toEqual(['T20']))
      expect(sentEntries()).toEqual(['match:1 1 4 opened'])
    })

    it('marks an unsure dart and offers the neighbours', async () => {
      await open([dart(1, 'T20'), dart(2, '5', '20', 'T5')])
      const unsure = screen.getByRole('button', { name: 'Dart 2: 5, unsicher' })
      expect(unsure).toHaveTextContent('5 ?')
      expect(findPicker()).toBeNull()
      expect(screen.getByRole('button', { name: CONFIRM_UNSURE })).toBeEnabled()

      await userEvent.click(unsure)
      const picker = within(findPicker()!)
      expect(picker.getAllByRole('button').map((button) => button.textContent)).toEqual([
        '5', '20', 'T5',
      ])
      await userEvent.click(picker.getByRole('button', { name: '20' }))
      expect(slotNames()).toEqual(['Dart 1: T20', 'Dart 2: 20', 'Dart 3: leer'])
      expect(findPicker()).toBeNull()
      expect(screen.getByRole('button', { name: 'Bestätigen' })).toBeEnabled()
      await waitFor(() => expect(pendingDarts()).toEqual(['T20 5', 'T20 20']))

      // The slot is not overwritten, and nothing was deleted.
      report([dart(1, 'T20'), dart(2, '5', '20', 'T5'), dart(3, '1')])
      expect(slotNames()).toEqual(['Dart 1: T20', 'Dart 2: 20', 'Dart 3: 1'])
      expect(removedDarts()).toEqual([])
    })

    it('ignores the second tap on a neighbour, which hits the bands', async () => {
      await open([dart(1, '5', '20')])
      await tap('Triple') // works at once without such a choice
      await tap('Dart 1: 5, unsicher')
      await userEvent.click(within(findPicker()!).getByRole('button', { name: '20' }))
      const triple = screen.getByRole('button', { name: 'Triple' })
      await userEvent.click(triple)
      passLock(699)
      await userEvent.click(triple)
      expect(triple).toHaveAttribute('aria-pressed', 'false')
      passLock(1)
      await userEvent.click(triple)
      expect(triple).toHaveAttribute('aria-pressed', 'true')
    })

    it('accepts the detected field of an unsure dart', async () => {
      await open([dart(1, '5', '20')])
      await tap('Dart 1: 5, unsicher')
      await userEvent.click(within(findPicker()!).getByRole('button', { name: '5' }))
      expect(slotNames()[0]).toBe('Dart 1: 5')
      // The same darts are not sent again.
      expect(pendingDarts()).toEqual(['5'])
    })

    it('confirms a visit with an unsure dart', async () => {
      await open([dart(1, '5', '20')])
      passLock()
      await tap(CONFIRM_UNSURE)
      expect(refereeRecordVisit).toHaveBeenCalledWith(1, expect.objectContaining({ dart1: 5 }))
    })

    it('corrects any dart with the normal fields', async () => {
      await open([dart(1, '1'), dart(2, '2'), dart(3, '3')])
      await tap('Dart 2: 2')
      expect(screen.getByRole('button', { name: 'Dart 2: 2' })).toHaveAttribute(
        'aria-pressed', 'true',
      )
      await tap('Triple')
      await tap('T19')
      expect(slotNames()).toEqual(['Dart 1: 1', 'Dart 2: T19', 'Dart 3: 3'])
      expect(removedDarts()).toEqual([])
      expect(screen.getByRole('button', { name: '7' })).toBeDisabled()
    })

    it('takes a bounce between two camera darts', async () => {
      await open([dart(1, 'T20')])
      await tap('Bounce')
      report([dart(1, 'T20'), dart(2, '5')])
      expect(slotNames()).toEqual(['Dart 1: T20', 'Dart 2: B0', 'Dart 3: 5'])
      passLock()
      await tap('Bestätigen')
      expect(refereeRecordVisit).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          dart1: 60, dart2: 0, dart3: 5, bounce_flags: [false, true, false],
        }),
      )
    })

    it('deletes the selected dart, otherwise the last one', async () => {
      const darts = [dart(1, 'T20'), dart(2, '5'), dart(3, '1'), dart(4, '7')]
      await open(darts)
      await tap('Dart 1: T20')
      await tap('Löschen')
      // The darts move up, and the fourth one gets a slot.
      expect(slotNames()).toEqual(['Dart 1: 5', 'Dart 2: 1', 'Dart 3: 7'])
      await tap('Löschen')
      expect(slotNames()).toEqual(['Dart 1: 5', 'Dart 2: 1', 'Dart 3: leer'])
      expect(removedDarts()).toEqual([1, 4])
      report(darts) // crossed with the message
      expect(slotNames()).toEqual(['Dart 1: 5', 'Dart 2: 1', 'Dart 3: leer'])
    })

    it('moves a waiting dart up after a dart entered by hand is deleted', async () => {
      await open()
      await tap('1')
      report([dart(1, '2'), dart(2, '3'), dart(3, '4')])
      await tap('Dart 1: 1')
      await tap('Löschen')
      expect(slotNames()).toEqual(['Dart 1: 2', 'Dart 2: 3', 'Dart 3: 4'])
      expect(removedDarts()).toEqual([])
    })

    it('tells the laptop when the last dart is gone', async () => {
      await open([dart(1, 'T20')])
      await tap('Löschen')
      await waitFor(() => expect(pendingDarts()).toEqual(['T20', '']))
    })

    it('starts the next visit empty', async () => {
      const old = [dart(1, 'T20'), dart(2, '5', '20')]
      await open(old)
      serve({ total_visits: 5, current_player_id: 20 })
      passLock()
      await tap(CONFIRM_UNSURE)
      await screen.findByText(/Mike wirft/)
      expect(slotNames()).toEqual(EMPTY)
      report(old, 'ready', { game: 'match:1', leg: 1, visit: 4 }) // on its way before
      expect(slotNames()).toEqual(EMPTY)
      expect(sentEntries()).toEqual(['match:1 1 4 opened', 'match:1 1 5'])
      report([dart(3, '19')])
      expect(slotNames()[0]).toBe('Dart 1: 19')
      await waitFor(() => expect(pendingDarts()).toEqual(['T20 5', '19']))
    })

    it('keeps the darts if saving fails', async () => {
      vi.mocked(refereeRecordVisit).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      await open([dart(1, 'T20'), dart(2, '5', '20')])
      passLock()
      await tap(CONFIRM_UNSURE)
      expect(await screen.findByRole('alert')).toHaveTextContent('Keine Verbindung.')
      expect(slotNames()).toEqual(['Dart 1: T20', 'Dart 2: 5, unsicher', 'Dart 3: leer'])
      serve({ total_visits: 5, current_player_id: 20 })
      passLock()
      await tap(CONFIRM_UNSURE)
      await screen.findByText(/Mike wirft/)
      expect(slotNames()).toEqual(EMPTY)
      expect(refereeRecordVisit).toHaveBeenCalledTimes(2)
    })

    it('ignores a double tap while darts of the next player wait', async () => {
      await open([dart(1, 'T20')])
      passLock()
      serve({ total_visits: 5, current_player_id: 20 })
      await tap('Bestätigen')
      await screen.findByText(/Mike wirft/)
      report([dart(2, '19')])
      await tap('Bestätigen')
      passLock(699)
      await tap('Bestätigen')
      expect(refereeRecordVisit).toHaveBeenCalledTimes(1)
      expect(slotNames()[0]).toBe('Dart 1: 19')
      passLock(1)
      await tap('Bestätigen')
      expect(refereeRecordVisit).toHaveBeenCalledTimes(2)
      expect(refereeRecordVisit).toHaveBeenLastCalledWith(
        1,
        expect.objectContaining({ player_id: 20, dart1: 19, known_visits: 5 }),
      )
    })

    it('saves once, and accepts only camera darts meanwhile', async () => {
      vi.mocked(refereeRecordVisit).mockReturnValue(new Promise(() => {}))
      await open([dart(1, 'T20')])
      passLock()
      await userEvent.dblClick(screen.getByRole('button', { name: 'Bestätigen' }))
      expect(refereeRecordVisit).toHaveBeenCalledTimes(1)
      expect(refereeRecordVisit).toHaveBeenCalledWith(1, expect.objectContaining({ dart2: 0 }))
      expect(screen.getByRole('button', { name: 'Dart 1: T20' })).toBeDisabled()
      report([dart(1, 'T20'), dart(2, '5')])
      expect(slotNames()[1]).toBe('Dart 2: 5')
    })

    it('brings the darts back for a correction', async () => {
      const first = [dart(1, 'T20')]
      const second = [dart(2, '19')]
      await open(first)
      const confirm = async () => {
        serve({ total_visits: 5, current_player_id: 20 })
        passLock()
        await tap('Bestätigen')
        await screen.findByText(/Mike wirft/)
        report(second)
        expect(slotNames()[0]).toBe('Dart 1: 19')
      }
      await confirm()
      serve()
      await tap('↩ Letzten Wurf korrigieren')
      await screen.findByText(/Lars wirft/)
      expect(slotNames()).toEqual(EMPTY)
      report(first)
      expect(slotNames()[0]).toBe('Dart 1: T20')
      await confirm()
      expect(sentEntries()).toEqual([
        'match:1 1 4 opened', 'match:1 1 5', 'match:1 1 4', 'match:1 1 5',
      ])
    })

    it('keeps typed darts if the cameras are switched on, and all darts if they stop', async () => {
      render(page())
      await tap('5')
      switchOn([dart(1, 'T20')])
      expect(slotNames()).toEqual(['Dart 1: 5', 'Dart 2: T20', 'Dart 3: leer'])
      await tap('Dart 1: 5')
      report([dart(1, 'T20')], 'off')
      expect(slots()).toEqual(['5', 'T20', '–'])
      await tap('7') // appended: nothing can be selected any more
      expect(slots()).toEqual(['5', 'T20', '7'])
    })

    it('still marks an unsure dart if the cameras are switched off', async () => {
      await open([dart(1, '5', '20')])
      report([dart(1, '5', '20')], 'off')
      expect(slots()).toEqual(['5 ?', '–', '–'])
      expect(screen.getByRole('button', { name: CONFIRM_UNSURE })).toBeEnabled()
    })

    it('sends no entry before the match and without the role', async () => {
      serve({ status: 'bull_throw' })
      const { rerender } = render(page())
      await screen.findByRole('button', { name: 'Weiter' })
      switchOn()
      expect(sentEntries()).toEqual([])
      serve()
      await tap('Weiter')
      expect(await screen.findByText('Kamera bereit')).toBeInTheDocument()
      expect(sentEntries()).toEqual(['match:1 1 4 opened'])

      serve({ referee_id: 5, referee_name: 'Joachim' })
      lastEvent = { type: 'referee_update', data: {} }
      rerender(page())
      await screen.findByText('Joachim ist jetzt Schiedsrichter.')
      serve({ total_visits: 5 })
      lastEvent = { type: 'referee_update', data: {} }
      rerender(page())
      await screen.findByRole('button', { name: 'Bestätigen' })
      expect(sentEntries()).toEqual(['match:1 1 4 opened', 'match:1 1 5 opened'])
    })

    it('opens the next leg only when it is started', async () => {
      const final = { round_type: 'ko', legs_to_win: 2 } as const
      const nextLeg = { ...final, current_leg: 2, legs_p1: 1, total_visits: 5, remaining_p1: 501 }
      serve(final, final)
      const { rerender } = await open([dart(1, 'D20')])
      // The event of the own visit is faster than the answer to the request.
      let saved: () => void = () => undefined
      vi.mocked(refereeRecordVisit).mockReturnValueOnce(
        new Promise((resolve) => { saved = resolve }),
      )
      passLock()
      await tap('Bestätigen')
      serve(nextLeg, final)
      lastEvent = { type: 'score_update', data: {} }
      rerender(page())
      await screen.findByText('501')
      saved()
      await screen.findByText('Leg 1 ist beendet.')
      expect(sentEntries()).toEqual(['match:1 1 4 opened'])

      // A correction goes back to the same visit: the backend still has its darts.
      serve(final, final)
      await tap('↩ Letzten Wurf korrigieren')
      await screen.findByRole('button', { name: 'Bestätigen' })
      expect(sentEntries()).toEqual(['match:1 1 4 opened', 'match:1 1 4 opened'])
      report([dart(1, 'D20')])
      serve(nextLeg, final)
      passLock()
      await tap('Bestätigen')
      await tap('Leg 2 starten')
      expect(sentEntries().slice(2)).toEqual(['match:1 2 5 opened'])
      expect(sendPendingDarts).toHaveBeenLastCalledWith(1, 5, [])
    })

    it.each([
      ['ready', 'Kamera bereit'],
      ['starting', 'Kamera startet ...'],
      ['board_unknown', 'Board leeren, dann tippen'],
      ['no_picture', 'Kamera ohne Bild – bitte von Hand eingeben'],
      ['restless', 'Kamera sieht zu viel Bewegung – bitte von Hand eingeben'],
      ['recalibrate', 'Kamera neu kalibrieren – bitte von Hand eingeben'],
      ['stopped', 'Kamera ausgefallen – bitte von Hand eingeben'],
    ] as const)('shows the state "%s"', async (state, text) => {
      await open([], state)
      expect(screen.getByText(text)).toBeInTheDocument()
      const hasButton = state === 'ready' || state === 'board_unknown'
      expect(screen.queryByRole('button', { name: 'Board ist leer' }) !== null).toBe(hasButton)
      await tap('5')
      expect(slotNames()[0]).toBe('Dart 1: 5')
    })

    it('does not fill in darts again that were typed during an outage', async () => {
      await open()
      const connect = disconnect()
      expect(
        screen.getByText('Keine Verbindung zur Kamera – bitte von Hand eingeben'),
      ).toBeInTheDocument()
      expect(screen.queryByText('Kamera bereit')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Board ist leer' })).toBeNull()
      await tap('Triple')
      await tap('T20')
      connect([dart(1, 'T20')])
      expect(screen.getByText('Kamera bereit')).toBeInTheDocument()
      expect(slotNames()).toEqual(['Dart 1: T20', 'Dart 2: leer', 'Dart 3: leer'])
      report([dart(1, 'T20'), dart(2, '5')])
      expect(slotNames()).toEqual(['Dart 1: T20', 'Dart 2: 5', 'Dart 3: leer'])
    })

    it('fills in the darts of an outage if the typed ones were deleted again', async () => {
      await open()
      const connect = disconnect()
      await tap('5')
      await tap('Löschen')
      connect([dart(1, 'T20')])
      expect(slotNames()).toEqual(['Dart 1: T20', 'Dart 2: leer', 'Dart 3: leer'])
    })

    it('fills in the darts of an outage if nothing was typed', async () => {
      await open([dart(1, '1')])
      const connect = disconnect()
      await tap('Löschen') // a false alarm
      connect([dart(1, '1'), dart(2, 'T20'), dart(3, '5')])
      expect(slotNames()).toEqual(['Dart 1: T20', 'Dart 2: 5', 'Dart 3: leer'])
      // The rule only counts for the outage itself.
      await tap('7')
      await tap('Löschen')
      report([dart(1, '1'), dart(2, 'T20'), dart(3, '5'), dart(4, '19')])
      expect(slotNames()).toEqual(['Dart 1: T20', 'Dart 2: 5', 'Dart 3: 19'])
    })

    it('takes the cameras over from another device and loses them again', async () => {
      await open([], 'elsewhere')
      for (const id of [1, 2]) {
        expect(screen.getByText('Kamera wird an einem anderen Gerät benutzt')).toBeInTheDocument()
        await tap('Hier benutzen')
        report([dart(id, 'T20')])
        expect(screen.queryByText('Kamera wird an einem anderen Gerät benutzt')).toBeNull()
        expect(slotNames()[id - 1]).toBe(`Dart ${id}: T20`)
        report([], 'elsewhere', { game: null, leg: null, visit: null })
      }
      expect(sentEntries()).toEqual(Array(3).fill('match:1 1 4 opened'))
    })

    it('shows darts once that were typed while another device used the cameras', async () => {
      await open([], 'elsewhere')
      passLock(10)
      await tap('5')
      await tap('Hier benutzen')
      report([dart(1, '5')])
      expect(slotNames()).toEqual(['Dart 1: 5', 'Dart 2: leer', 'Dart 3: leer'])
      report([dart(1, '5'), dart(2, '20')])
      expect(slotNames()).toEqual(['Dart 1: 5', 'Dart 2: 20', 'Dart 3: leer'])
    })

    it('says first that the connection is lost', async () => {
      await open([], 'elsewhere')
      disconnect()
      expect(
        screen.getByText('Keine Verbindung zur Kamera – bitte von Hand eingeben'),
      ).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Hier benutzen' })).toBeNull()
    })

    it('reports the empty board', async () => {
      await open([], 'board_unknown')
      await tap('Board ist leer')
      expect(sent('board_empty')).toHaveLength(1)
    })

    it('asks before darts in the board are taken as empty', async () => {
      const { rerender } = await open()
      await tap('Board ist leer')
      expect(screen.getByText('Board wirklich leer?')).toBeInTheDocument()
      await tap('Nein')
      expect(screen.queryByText('Board wirklich leer?')).toBeNull()
      expect(sent('board_empty')).toHaveLength(0)
      await tap('Board ist leer')
      passLock()
      await tap('Ja')
      expect(sent('board_empty')).toHaveLength(1)

      report([dart(1, 'T20')], 'board_unknown')
      await tap('Board ist leer')
      expect(screen.getByText('Board wirklich leer?')).toBeInTheDocument()
      expect(sent('board_empty')).toHaveLength(1)
      serve({ total_visits: 5 })
      lastEvent = { type: 'visit_recorded', data: {} }
      rerender(page())
      await screen.findByRole('button', { name: 'Dart 1: leer' })
      expect(screen.queryByText('Board wirklich leer?')).toBeNull()
    })

    it('keeps the button of the cameras away from the slots', async () => {
      await open()
      const button = screen.getByRole('button', { name: 'Board ist leer' })
      const score = screen.getByRole('group', { name: 'Spielstand' })
      const isBefore = (a: Node, b: Node) =>
        Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
      expect(isBefore(button, score)).toBe(true)
      expect(isBefore(score, screen.getByRole('list', { name: 'Darts' }))).toBe(true)
    })
  })

  describe('end of leg and match', () => {
    const FINAL = { round_type: 'ko', legs_to_win: 2 } as const

    it('starts the next leg', async () => {
      serve(FINAL, FINAL)
      render(page())
      await tap('5')
      serve({ ...FINAL, current_leg: 2, legs_p1: 1, total_visits: 5 }, FINAL)
      await tap('Bestätigen')
      expect(await screen.findByText('Leg 1 ist beendet.')).toBeInTheDocument()
      expect(screen.getByText('Stand 1 : 0')).toBeInTheDocument()
      await tap('Leg 2 starten')
      expect(sendPendingDarts).toHaveBeenLastCalledWith(1, 5, [])
      expect(screen.getByRole('button', { name: 'Bestätigen' })).toBeInTheDocument()
    })

    it('finishes the match', async () => {
      serve({ status: 'finished' }, { winner_id: 20 })
      render(page())
      expect(await screen.findByText('Sieger: Mike')).toBeInTheDocument()
      await tap('Fertig')
      expect(releaseReferee).toHaveBeenCalledWith(1)
      expect(await screen.findByText('Spiele page')).toBeInTheDocument()
    })

    it('names both winners in doubles', async () => {
      serve({ status: 'finished' }, { winner_id: 40, player3_id: 30, player4_id: 40 })
      render(page())
      expect(await screen.findByText('Sieger: Mike & Elina')).toBeInTheDocument()
    })

    it('corrects the last visit after the match', async () => {
      serve({ status: 'finished' }, { winner_id: 20 })
      render(page())
      await screen.findByText('Sieger: Mike')
      serve({ total_visits: 3 })
      await tap('↩ Letzten Wurf korrigieren')
      expect(refereeUndoVisit).toHaveBeenCalledWith(1, 4)
      expect(await screen.findByRole('button', { name: 'Bestätigen' })).toBeInTheDocument()
    })
  })

  describe('role', () => {
    it('hands the role back after a confirmation', async () => {
      render(page())
      await tap('Schiedsrichter abgeben')
      expect(releaseReferee).not.toHaveBeenCalled()
      await tap('Abbrechen')
      await tap('Schiedsrichter abgeben')
      await tap('Ja, abgeben')
      expect(releaseReferee).toHaveBeenCalledWith(1)
      expect(await screen.findByText('Spiele page')).toBeInTheDocument()
    })

    it('names the new referee when the role is lost', async () => {
      const { rerender } = render(page())
      await tap('5')
      serve({ referee_id: 5, referee_name: 'Joachim' })
      lastEvent = { type: 'referee_update', data: {} }
      rerender(page())
      expect(await screen.findByText('Joachim ist jetzt Schiedsrichter.')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Bestätigen' })).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('link', { name: 'Zu den Spielen' }))
      expect(screen.getByText('Spiele page')).toBeInTheDocument()
    })

    it('explains a role ended by the laptop', async () => {
      serve({ referee_id: null, referee_name: null })
      render(page())
      expect(await screen.findByText('Du bist nicht mehr Schiedsrichter.')).toBeInTheDocument()
    })

    it('resumes the entry after a reload', async () => {
      render(page())
      const score = await screen.findByRole('group', { name: 'Spielstand' })
      expect(within(score).getByText('181')).toBeInTheDocument()
      expect(within(score).getByText('240')).toBeInTheDocument()
      expect(useWebSocket).toHaveBeenCalledWith('match', 1)
    })

    it('offers a retry when loading fails', async () => {
      vi.mocked(getMatchState).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      render(page())
      await tap('Erneut versuchen')
      expect(await screen.findByRole('button', { name: 'Bestätigen' })).toBeInTheDocument()
    })
  })

  it('shows the saved visit even while a newer event still loads', async () => {
    const { rerender } = render(page())
    await tap('20')
    let answer: (state: MatchStateResponse) => void = () => undefined
    vi.mocked(getMatchState)
      .mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
      .mockReturnValue(new Promise(() => undefined))
    await tap('Bestätigen')
    lastEvent = { type: 'visit_recorded', data: {} }
    rerender(page())
    answer({ ...STATE, current_player_id: 20, total_visits: 5 })
    expect(await screen.findByText('Mike wirft')).toBeInTheDocument()
  })
})
