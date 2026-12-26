import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import StandingsScreen from '../screens/StandingsScreen'
import type { KOBracketResponse, MatchRead, StandingEntry, Player } from '../api/types'

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('../contexts/TournamentContext', () => ({
  useTournament: () => ({
    tournamentId: 1,
    currentMatchId: null,
    setTournamentId: vi.fn(),
    setCurrentMatchId: vi.fn(),
  }),
}))

vi.mock('../api/client', () => ({
  API_BASE: 'http://localhost:8000',
  WS_BASE: 'ws://localhost:8000',
  playerPhotoUrl: (path: string) => `http://localhost:8000/static/${path}`,
  getPlayers: vi.fn(),
  getStandings: vi.fn(),
  getNextMatches: vi.fn(),
  getRumble: vi.fn(() => Promise.resolve(null)),
  getTournamentById: vi.fn(),
  triggerNextRound: vi.fn(),
  startKOPhase: vi.fn(),
}))

vi.mock('../hooks/useWebSocket', () => ({
  useWebSocket: vi.fn(() => ({ lastEvent: null, isConnected: false })),
}))

import {
  getPlayers,
  getStandings,
  getNextMatches,
  getTournamentById,
  startKOPhase,
  triggerNextRound,
} from '../api/client'
import { useWebSocket } from '../hooks/useWebSocket'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MOCK_PLAYERS: Player[] = Array.from({ length: 9 }, (_, i) => ({
  id: i + 1,
  name: `Player ${i + 1}`,
  photo_path: null,
  music_path: null,
  championship_count: 0, nickname: null, fun_fact: null, best_performance: null, has_pin: true, is_spectator: false,
}))

function makeStandings(): StandingEntry[] {
  return MOCK_PLAYERS.map((p, i) => ({
    rank: i + 1,
    player_id: p.id,
    reg_points: (9 - i) * 2.5,
    bonus_points: (9 - i) * 10,
    avg_score: 80 - i * 5,
    total_points: (9 - i) * 2.5 + (9 - i) * 0.1,
    wins: 9 - i,
    games_played: 9,
  }))
}

function standingsPage() {
  return (
    <MemoryRouter initialEntries={['/standings']}>
      <Routes>
        <Route path="/standings" element={<StandingsScreen />} />
        <Route path="/next-matches" element={<p>Next matches</p>} />
        <Route path="/bracket" element={<p>Bracket</p>} />
      </Routes>
    </MemoryRouter>
  )
}

const renderStandings = () => render(standingsPage())

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('StandingsScreen', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(useWebSocket).mockReturnValue({ lastEvent: null, isConnected: false })
    vi.mocked(getPlayers).mockResolvedValue(MOCK_PLAYERS)
    vi.mocked(getStandings).mockResolvedValue(makeStandings())
    vi.mocked(getNextMatches).mockResolvedValue([])
    vi.mocked(getTournamentById).mockResolvedValue({
      id: 1,
      mode: 'fixed',
      status: 'vorrunde',
      player_count: 9,
      has_lightning: true,
      swiss_rounds_left: 0,
    })
  })

  it('renders standings table with player names in rank order', async () => {
    renderStandings()

    await waitFor(() => expect(screen.getByText('Player 1')).toBeInTheDocument())
    expect(screen.getByText('Player 9')).toBeInTheDocument()

    // Rank 1 row comes before rank 9
    const rows = screen.getAllByRole('row')
    // rows[0] is the thead row; data rows start at index 1
    expect(rows[1]).toHaveTextContent('1')
    expect(rows[1]).toHaveTextContent('Player 1')
    expect(rows[9]).toHaveTextContent('9')
    expect(rows[9]).toHaveTextContent('Player 9')
  })

  it('highlights top 6 rows with KO qualifier class', async () => {
    renderStandings()

    await waitFor(() => expect(screen.getByText('Player 1')).toBeInTheDocument())

    const dataRows = screen.getAllByRole('row').slice(1)
    for (let i = 0; i < 6; i++) {
      expect(dataRows[i]).toHaveClass('standings-row--ko')
    }
  })

  it('highlights rows 7 and 8 with wildcard class', async () => {
    renderStandings()

    await waitFor(() => expect(screen.getByText('Player 1')).toBeInTheDocument())

    const dataRows = screen.getAllByRole('row').slice(1)
    expect(dataRows[6]).toHaveClass('standings-row--wildcard')
    expect(dataRows[7]).toHaveClass('standings-row--wildcard')
  })

  it('does not apply KO or wildcard class to rank 9 and beyond', async () => {
    renderStandings()

    await waitFor(() => expect(screen.getByText('Player 1')).toBeInTheDocument())

    const dataRows = screen.getAllByRole('row').slice(1)
    expect(dataRows[8]).not.toHaveClass('standings-row--ko')
    expect(dataRows[8]).not.toHaveClass('standings-row--wildcard')
  })

  it('re-fetches standings when a standings_update WebSocket event fires', async () => {
    const { rerender } = renderStandings()

    await waitFor(() => expect(getStandings).toHaveBeenCalledTimes(1))

    vi.mocked(useWebSocket).mockReturnValue({
      lastEvent: { type: 'standings_update', data: { tournament_id: 1 } },
      isConnected: true,
    })

    rerender(standingsPage())

    await waitFor(() => expect(getStandings).toHaveBeenCalledTimes(2))
  })

  it('offers the KO start only during the Vorrunde', async () => {
    const { unmount } = renderStandings()
    expect(await screen.findByRole('button', { name: /KO-Runde/i })).toBeInTheDocument()
    unmount()

    vi.mocked(getTournamentById).mockResolvedValue({
      id: 1,
      mode: 'fixed',
      status: 'ko',
      player_count: 9,
      has_lightning: true,
      swiss_rounds_left: 0,
    })
    renderStandings()
    await waitFor(() => expect(screen.getByText('Player 1')).toBeInTheDocument())
    await waitFor(() => expect(getTournamentById).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('button', { name: /KO-Runde/i })).not.toBeInTheDocument()
  })

  it.each(['fixed', 'swiss'] as const)(
    'does not mention the Nebenrunde without a Lightning Round (%s)',
    async (mode) => {
      vi.mocked(getTournamentById).mockResolvedValue({
        id: 1,
        mode,
        status: 'vorrunde',
        player_count: 9,
        has_lightning: false,
        swiss_rounds_left: 0,
      })
      renderStandings()
      expect(await screen.findByRole('button', { name: 'KO-Runde starten' })).toBeInTheDocument()
      expect(screen.queryByText(/Nebenrunde/)).not.toBeInTheDocument()
    },
  )

  describe('KO start in Swiss mode', () => {
    const KO_START = 'KO-Runde & Nebenrunde starten'
    const NEXT_ROUND = 'Nächste Swiss Runde starten'

    function renderSwiss(roundsLeft: number) {
      vi.mocked(getTournamentById).mockResolvedValue({
        id: 1,
        mode: 'swiss',
        status: 'vorrunde',
        player_count: 9,
        has_lightning: true,
        swiss_rounds_left: roundsLeft,
      })
      vi.mocked(startKOPhase).mockResolvedValue({} as KOBracketResponse)
      renderStandings()
    }

    it.each([
      [1, /es fehlt noch 1 Swiss-Runde\./i],
      [2, /es fehlen noch 2 Swiss-Runden\./i],
    ])('asks first while %i rounds are missing', async (roundsLeft, text) => {
      renderSwiss(roundsLeft)
      await userEvent.click(await screen.findByRole('button', { name: KO_START }))

      expect(screen.getByRole('alertdialog')).toHaveTextContent(text)
      expect(startKOPhase).not.toHaveBeenCalled()

      await userEvent.click(screen.getByRole('button', { name: 'Trotzdem starten' }))
      expect(startKOPhase).toHaveBeenCalledExactlyOnceWith(1)
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })

    it.each(['button', 'Escape'])('can be cancelled with the %s', async (way) => {
      renderSwiss(2)
      await userEvent.click(await screen.findByRole('button', { name: KO_START }))
      expect(screen.getByRole('button', { name: 'Abbrechen' })).toHaveFocus()

      if (way === 'button') {
        await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
      } else {
        await userEvent.keyboard('{Escape}')
      }
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(startKOPhase).not.toHaveBeenCalled()
    })

    it('starts at once after the last round and offers no further round', async () => {
      renderSwiss(0)
      const start = await screen.findByRole('button', { name: KO_START })
      expect(screen.queryByRole('button', { name: NEXT_ROUND })).not.toBeInTheDocument()

      await userEvent.click(start)
      expect(startKOPhase).toHaveBeenCalledExactlyOnceWith(1)
    })

    it('shows the matches of the next round', async () => {
      renderSwiss(1)
      vi.mocked(triggerNextRound).mockResolvedValue([{ id: 5 } as MatchRead])
      await userEvent.click(await screen.findByRole('button', { name: NEXT_ROUND }))
      expect(triggerNextRound).toHaveBeenCalledExactlyOnceWith(1)
      expect(await screen.findByText('Next matches')).toBeInTheDocument()
    })

    it.each([
      [NEXT_ROUND, triggerNextRound],
      [KO_START, startKOPhase],
    ])('stays on the page and shows the error if "%s" fails', async (name, request) => {
      renderSwiss(name === KO_START ? 0 : 1)
      vi.mocked(request).mockRejectedValue(new Error('Runde 2 läuft noch.'))
      await userEvent.click(await screen.findByRole('button', { name }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Runde 2 läuft noch.')
      expect(screen.getByRole('button', { name })).toBeEnabled()
    })
  })
})
