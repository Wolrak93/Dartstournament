import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import BullThrowScreen from '../screens/BullThrowScreen'
import { TournamentProvider } from '../contexts/TournamentContext'
import type { BullThrowResponse, MatchRead, Player } from '../api/types'

// ---------------------------------------------------------------------------
// Module mock — must be declared at top level (hoisted by vitest)
// ---------------------------------------------------------------------------

vi.mock('../api/client', () => ({
  API_BASE: 'http://localhost:8000',
  WS_BASE: 'ws://localhost:8000',
  playerPhotoUrl: (path: string) => `http://localhost:8000/static/${path}`,
  getMatch: vi.fn(),
  getPlayers: vi.fn(),
  openMatch: vi.fn(),
  recordBullThrow: vi.fn(),
  startMatch: vi.fn(),
  getBetting: vi.fn(),
  endRefereeRole: vi.fn(),
}))

vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))

import {
  endRefereeRole,
  getBetting,
  getMatch,
  getPlayers,
  openMatch,
  recordBullThrow,
  startMatch,
} from '../api/client'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import { makeBettingMatch, makeClosedMatch, makeOverview } from './bettingFixtures'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeMatch(overrides: Partial<MatchRead> = {}): MatchRead {
  return {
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
    starting_player_id: null,
    second_player_id: null,
    status: 'pending',
    referee_id: null,
    ...overrides,
  }
}

function makePlayer(id: number, name: string): Player {
  return { id, name, photo_path: null, music_path: null, championship_count: 0, nickname: null, fun_fact: null, best_performance: null, has_pin: true, is_spectator: false }
}

function makeBullResult(starterId: number, order: number[]): BullThrowResponse {
  return { starting_player_id: starterId, play_order: order }
}

const cardOf = (name: string) => screen.getByText(name).closest('.bull-player-card')

function renderBullThrow(matchId = '1') {
  return render(
    <MemoryRouter initialEntries={[`/bull-throw/${matchId}`]}>
      <TournamentProvider>
        <Routes>
          <Route path="/bull-throw/:matchId" element={<BullThrowScreen />} />
          <Route path="/score/:matchId" element={<div>Score Screen</div>} />
          <Route path="/walkon/:matchId" element={<div>Walkon Screen</div>} />
        </Routes>
      </TournamentProvider>
    </MemoryRouter>,
  )
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

let onEvent: ((event: WsEvent) => void) | undefined
const emit = (type: string, data: object = {}) =>
  act(async () => onEvent?.({ type, data: { match_id: 1, ...data } }))

describe('BullThrowScreen', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(useWebSocket).mockImplementation((_channel, _id, callback) => {
      onEvent = callback
      return { lastEvent: null, isConnected: true }
    })
    vi.mocked(getBetting).mockResolvedValue(makeOverview({ matches: [makeBettingMatch()] }))
    vi.mocked(startMatch).mockResolvedValue({})
    vi.mocked(openMatch).mockResolvedValue()
  })

  it('lets referees volunteer from now on', async () => {
    vi.mocked(getMatch).mockResolvedValue(makeMatch())
    vi.mocked(getPlayers).mockResolvedValue([makePlayer(10, 'Lars'), makePlayer(20, 'Mike')])
    renderBullThrow()
    await screen.findByText('Lars')
    expect(openMatch).toHaveBeenCalledTimes(1)
    expect(openMatch).toHaveBeenCalledWith(1)
  })

  it('stays usable if the phones cannot be told', async () => {
    vi.mocked(openMatch).mockRejectedValue(new Error('offline'))
    vi.mocked(getMatch).mockResolvedValue(makeMatch())
    vi.mocked(getPlayers).mockResolvedValue([makePlayer(10, 'Lars'), makePlayer(20, 'Mike')])
    renderBullThrow()
    await userEvent.click(await screen.findByText('Lars'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Auswerten' })).toBeEnabled()
  })

  it('renders both player names after loading', async () => {
    vi.mocked(getMatch).mockResolvedValue(makeMatch())
    vi.mocked(getPlayers).mockResolvedValue([makePlayer(10, 'Lars'), makePlayer(20, 'Mike')])

    renderBullThrow()

    await waitFor(() => {
      expect(screen.getByText('Lars')).toBeInTheDocument()
      expect(screen.getByText('Mike')).toBeInTheDocument()
    })
  })

  it('clicking a player card and submitting shows result banner', async () => {
    vi.mocked(getMatch).mockResolvedValue(makeMatch())
    vi.mocked(getPlayers).mockResolvedValue([makePlayer(10, 'Lars'), makePlayer(20, 'Mike')])
    vi.mocked(recordBullThrow).mockResolvedValue(makeBullResult(10, [10, 20]))

    const user = userEvent.setup()
    renderBullThrow()
    await waitFor(() => screen.getByText('Lars'))

    // Click Lars card (player 10) to select as winner
    await user.click(screen.getByRole('button', { name: /lars/i }))
    await user.click(screen.getByRole('button', { name: /auswerten/i }))

    await waitFor(() => {
      expect(recordBullThrow).toHaveBeenCalledWith(1, { winner_id: 10 })
      expect(screen.getByText('Lars wirft zuerst!')).toBeInTheDocument()
    })
  })

  it('clears a wrong selection with Reset without calling the API', async () => {
    vi.mocked(getMatch).mockResolvedValue(makeMatch())
    vi.mocked(getPlayers).mockResolvedValue([makePlayer(10, 'Lars'), makePlayer(20, 'Mike')])

    const user = userEvent.setup()
    renderBullThrow()
    await waitFor(() => screen.getByText('Lars'))

    await user.click(screen.getByRole('button', { name: /lars/i }))
    await user.click(screen.getByRole('button', { name: 'Reset' }))

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Auswahl zurückgesetzt — bitte neu auswählen',
    )
    expect(screen.getByRole('button', { name: 'Reset' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Auswerten' })).toBeDisabled()
    expect(recordBullThrow).not.toHaveBeenCalled()

    // The next selection replaces the message.
    await user.click(screen.getByRole('button', { name: /mike/i }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Auswerten' })).toBeEnabled()
  })

  it('navigates to score screen after clicking Weiter', async () => {
    vi.mocked(getMatch).mockResolvedValue(makeMatch())
    vi.mocked(getPlayers).mockResolvedValue([makePlayer(10, 'Lars'), makePlayer(20, 'Mike')])
    vi.mocked(recordBullThrow).mockResolvedValue(makeBullResult(10, [10, 20]))

    const user = userEvent.setup()
    renderBullThrow()
    await waitFor(() => screen.getByText('Lars'))

    await user.click(screen.getByRole('button', { name: /lars/i }))
    await user.click(screen.getByRole('button', { name: /auswerten/i }))
    await waitFor(() => screen.getByText('Lars wirft zuerst!'))

    await user.click(screen.getByRole('button', { name: /weiter/i }))

    await waitFor(() => {
      expect(startMatch).toHaveBeenCalledWith(1)
      expect(screen.getByText('Score Screen')).toBeInTheDocument()
    })
  })

  it('reveals the odds with the bull throw result', async () => {
    vi.mocked(getMatch).mockResolvedValue(makeMatch())
    vi.mocked(getPlayers).mockResolvedValue([makePlayer(10, 'Lars'), makePlayer(20, 'Mike')])
    vi.mocked(recordBullThrow).mockResolvedValue(makeBullResult(10, [10, 20]))
    const user = userEvent.setup()
    renderBullThrow()

    await user.click(await screen.findByRole('button', { name: /lars/i }))
    expect(screen.queryByText('Wetten geschlossen')).not.toBeInTheDocument()

    vi.mocked(getBetting).mockResolvedValue(makeOverview({ matches: [makeClosedMatch()] }))
    await user.click(screen.getByRole('button', { name: /auswerten/i }))
    expect(await screen.findByText('Wetten geschlossen')).toBeInTheDocument()
    expect(screen.getByText('2,83')).toBeInTheDocument()
  })

  describe('with a referee on the phone', () => {
    beforeEach(() => {
      vi.mocked(getMatch).mockResolvedValue(makeMatch({ referee_id: 7 }))
      vi.mocked(getPlayers).mockResolvedValue([
        makePlayer(7, 'Lena'),
        makePlayer(10, 'Lars'),
        makePlayer(20, 'Mike'),
      ])
    })

    it('locks the selection', async () => {
      renderBullThrow()
      expect(await screen.findByText('Schiedsrichter: Lena')).toBeInTheDocument()
      expect(screen.getByText('Lars')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /lars/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Auswerten' })).not.toBeInTheDocument()
    })

    it('locks the selection when somebody volunteers later', async () => {
      vi.mocked(getMatch).mockResolvedValue(makeMatch())
      renderBullThrow()
      await userEvent.click(await screen.findByRole('button', { name: /lars/i }))
      vi.mocked(getMatch).mockResolvedValue(makeMatch({ referee_id: 7 }))
      await emit('referee_update', { referee_id: 7 })
      expect(await screen.findByText('Schiedsrichter: Lena')).toBeInTheDocument()

      // Back on the laptop, the old selection is gone.
      vi.mocked(getMatch).mockResolvedValue(makeMatch())
      await emit('referee_update', { referee_id: null })
      expect(await screen.findByRole('button', { name: 'Auswerten' })).toBeDisabled()
    })

    it('shows the result of the phone and moves on when the referee starts', async () => {
      renderBullThrow()
      await screen.findByText('Schiedsrichter: Lena')
      vi.mocked(getMatch).mockResolvedValue(
        makeMatch({ referee_id: 7, status: 'bull_throw', starting_player_id: 20 }),
      )
      await emit('match_state', { status: 'bull_throw' })
      expect(await screen.findByText('Mike wirft zuerst!')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Weiter' })).not.toBeInTheDocument()

      vi.mocked(getMatch).mockResolvedValue(
        makeMatch({ referee_id: 7, status: 'in_progress', starting_player_id: 20 }),
      )
      await emit('match_state', { status: 'in_progress' })
      expect(await screen.findByText('Score Screen')).toBeInTheDocument()
      expect(startMatch).not.toHaveBeenCalled()
    })

    it('follows the selection on the phone', async () => {
      renderBullThrow()
      await screen.findByText('Schiedsrichter: Lena')
      await emit('bull_throw_pending', { best_player_id: 20, best_opponent_id: null })
      expect(cardOf('Mike')).toHaveTextContent('✓ Bester')
      expect(cardOf('Lars')).not.toHaveTextContent('Bester')

      await emit('bull_throw_pending', { best_player_id: null, best_opponent_id: null })
      expect(screen.queryByText(/Bester/)).not.toBeInTheDocument()
    })

    it('forgets the selection of the phone when the referee changes', async () => {
      renderBullThrow()
      await screen.findByText('Schiedsrichter: Lena')
      await emit('bull_throw_pending', { best_player_id: 20, best_opponent_id: null })
      await emit('referee_update', { referee_id: 10 })
      expect(screen.queryByText(/Bester/)).not.toBeInTheDocument()
    })

    it('marks the best player and the best opponent differently in doubles', async () => {
      vi.mocked(getMatch).mockResolvedValue(
        makeMatch({ referee_id: 7, player3_id: 30, player4_id: 40 }),
      )
      vi.mocked(getPlayers).mockResolvedValue([
        makePlayer(7, 'Lena'),
        makePlayer(10, 'Lars'),
        makePlayer(20, 'Mike'),
        makePlayer(30, 'Henrik'),
        makePlayer(40, 'Jonas'),
      ])
      renderBullThrow()
      await screen.findByText('Schiedsrichter: Lena')
      await emit('bull_throw_pending', { best_player_id: 30, best_opponent_id: 40 })
      expect(cardOf('Henrik')).toHaveClass('bull-player-card--selected-winner')
      expect(cardOf('Jonas')).toHaveClass('bull-player-card--selected-opponent')
      expect(cardOf('Jonas')).toHaveTextContent('✓ Bester Gegner')

      // The result of the phone also names the second thrower.
      vi.mocked(getMatch).mockResolvedValue(
        makeMatch({
          referee_id: 7,
          player3_id: 30,
          player4_id: 40,
          status: 'bull_throw',
          starting_player_id: 30,
          second_player_id: 40,
        }),
      )
      await emit('match_state', { status: 'bull_throw' })
      expect(await screen.findByText('Henrik wirft zuerst!')).toBeInTheDocument()
      expect(cardOf('Henrik')).toHaveTextContent('Wirft zuerst')
      expect(cardOf('Jonas')).toHaveTextContent('Wirft als 2.')
      expect(cardOf('Lars')).not.toHaveTextContent('Wirft')
    })

    it('returns to the selection after taking over', async () => {
      renderBullThrow()
      await screen.findByText('Schiedsrichter: Lena')
      vi.mocked(endRefereeRole).mockResolvedValue()
      vi.mocked(getMatch).mockResolvedValue(makeMatch())
      await userEvent.click(screen.getByRole('button', { name: 'Eingabe übernehmen' }))
      expect(await screen.findByRole('button', { name: 'Auswerten' })).toBeInTheDocument()
    })
  })

  it('shows an earlier bull throw on opening', async () => {
    vi.mocked(getMatch).mockResolvedValue(
      makeMatch({ status: 'bull_throw', starting_player_id: 10 }),
    )
    vi.mocked(getPlayers).mockResolvedValue([makePlayer(10, 'Lars'), makePlayer(20, 'Mike')])
    renderBullThrow()
    expect(await screen.findByText('Lars wirft zuerst!')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Weiter' }))
    expect(startMatch).toHaveBeenCalledWith(1)
    expect(await screen.findByText('Score Screen')).toBeInTheDocument()
  })

  it.each(['in_progress', 'finished'] as const)('skips a match that is %s', async (status) => {
    vi.mocked(getMatch).mockResolvedValue(makeMatch({ status, starting_player_id: 10 }))
    vi.mocked(getPlayers).mockResolvedValue([makePlayer(10, 'Lars'), makePlayer(20, 'Mike')])
    renderBullThrow()
    expect(await screen.findByText('Score Screen')).toBeInTheDocument()
  })

  it('shows why the bull throw was refused and allows another try', async () => {
    vi.mocked(getMatch).mockResolvedValue(makeMatch())
    vi.mocked(getPlayers).mockResolvedValue([makePlayer(10, 'Lars'), makePlayer(20, 'Mike')])
    vi.mocked(recordBullThrow).mockRejectedValue(new Error('Die Eingabe läuft am Handy.'))
    renderBullThrow()

    await userEvent.click(await screen.findByRole('button', { name: 'Lars' }))
    await userEvent.click(screen.getByRole('button', { name: 'Auswerten' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Die Eingabe läuft am Handy.')
    expect(screen.getByRole('button', { name: 'Auswerten' })).toBeEnabled()
  })

  describe('in doubles', () => {
    // Lars and Henrik play against Mike and Jonas.
    beforeEach(() => {
      vi.mocked(getMatch).mockResolvedValue(makeMatch({ player3_id: 30, player4_id: 40 }))
      vi.mocked(getPlayers).mockResolvedValue([
        makePlayer(10, 'Lars'),
        makePlayer(20, 'Mike'),
        makePlayer(30, 'Henrik'),
        makePlayer(40, 'Jonas'),
      ])
      vi.mocked(recordBullThrow).mockResolvedValue(makeBullResult(40, [40, 30, 20, 10]))
    })

    const card = (name: string) => screen.findByRole('button', { name: new RegExp(name) })
    const submit = () => screen.getByRole('button', { name: 'Auswerten' })

    it('asks for the best player and then for the best opponent', async () => {
      renderBullThrow()
      await userEvent.click(await card('Jonas'))
      expect(submit()).toBeDisabled()
      expect(await card('Mike')).toBeDisabled()

      await userEvent.click(await card('Henrik'))
      await userEvent.click(submit())
      expect(recordBullThrow).toHaveBeenCalledExactlyOnceWith(1, {
        best_player_id: 40,
        best_opponent_id: 30,
      })
      expect(await screen.findByText('Jonas wirft zuerst!')).toBeInTheDocument()
      expect(cardOf('Henrik')).toHaveTextContent('Wirft als 2.')
    })

    it('allows to correct the opponent', async () => {
      renderBullThrow()
      await userEvent.click(await card('Jonas'))
      await userEvent.click(await card('Henrik'))
      await userEvent.click(await card('Lars'))
      await userEvent.click(submit())
      expect(recordBullThrow).toHaveBeenCalledExactlyOnceWith(1, {
        best_player_id: 40,
        best_opponent_id: 10,
      })
    })

    it('starts over after a reset', async () => {
      renderBullThrow()
      await userEvent.click(await card('Jonas'))
      await userEvent.click(await card('Henrik'))
      await userEvent.click(screen.getByRole('button', { name: 'Reset' }))
      expect(submit()).toBeDisabled()
      expect(await card('Mike')).toBeEnabled()

      await userEvent.click(await card('Mike'))
      expect(screen.getByText(/^Schritt 2/)).toBeInTheDocument()
    })
  })
})
