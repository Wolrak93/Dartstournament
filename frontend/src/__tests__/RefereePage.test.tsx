import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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

vi.mock('../api/client', () => ({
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
