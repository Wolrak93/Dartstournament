import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import BracketScreen from '../screens/BracketScreen'
import type { KOBracketResponse, KOMatchupRead, Player } from '../api/types'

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
  getKOBracket: vi.fn(),
  getNextMatches: vi.fn(),
  getRumble: vi.fn(),
  startNextKORound: vi.fn(),
}))

vi.mock('../hooks/useWebSocket', () => ({
  useWebSocket: vi.fn(() => ({ lastEvent: null, isConnected: false })),
}))

import { getPlayers, getKOBracket, getNextMatches, getRumble, startNextKORound } from '../api/client'
import { useWebSocket } from '../hooks/useWebSocket'
import { makeFinishedRumble, makeRumble, makeRumblePlayer } from './rumbleFixtures'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MOCK_PLAYERS: Player[] = Array.from({ length: 8 }, (_, i) => ({
  id: i + 1,
  name: ['Alice', 'Bob', 'Carol', 'Dave', 'Eve', 'Frank', 'Grace', 'Hank'][i],
  photo_path: null,
  music_path: null,
  championship_count: 0, nickname: null, fun_fact: null, best_performance: null, has_pin: true, is_spectator: false,
}))

function makeMatchup(
  id: number,
  stage: KOMatchupRead['stage'],
  p1: number,
  p2: number,
  winnerId: number | null = null,
): KOMatchupRead {
  return {
    match_id: id,
    stage,
    player1_id: p1,
    player2_id: p2,
    starting_score_p1: 501,
    starting_score_p2: 501,
    status: winnerId !== null ? 'finished' : 'pending',
    winner_id: winnerId,
    legs_p1: null,
    legs_p2: null,
  }
}

function makeFullBracket(): KOBracketResponse {
  return {
    qualified_players: [],
    quarter_finals: [
      makeMatchup(1, 'qf', 1, 2),
      makeMatchup(2, 'qf', 3, 4),
      makeMatchup(3, 'qf', 5, 6),
      makeMatchup(4, 'qf', 7, 8),
    ],
    semi_finals: [
      makeMatchup(5, 'sf', 1, 3),
      makeMatchup(6, 'sf', 5, 7),
    ],
    final: makeMatchup(7, 'final', 1, 5),
    third_place: makeMatchup(8, 'third_place', 3, 7),
    lightning_player_ids: [],
  }
}

function renderBracket() {
  return render(
    <MemoryRouter initialEntries={['/bracket']}>
      <BracketScreen />
    </MemoryRouter>,
  )
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('BracketScreen', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(useWebSocket).mockReturnValue({ lastEvent: null, isConnected: false })
    vi.mocked(getPlayers).mockResolvedValue(MOCK_PLAYERS)
    vi.mocked(getKOBracket).mockResolvedValue(makeFullBracket())
    vi.mocked(getNextMatches).mockResolvedValue([])
    vi.mocked(getRumble).mockResolvedValue(null)
  })

  it('renders all 8 bracket slots (4 QF + 2 SF + Final + 3rd place)', async () => {
    renderBracket()

    await waitFor(() => {
      expect(screen.getAllByTestId('bracket-match')).toHaveLength(8)
    })
  })

  it('displays player names in QF matches', async () => {
    renderBracket()

    // Alice, Bob, Carol all appear (Bob is only in QF1; use getByText for Bob)
    await waitFor(() => expect(screen.getAllByText('Alice').length).toBeGreaterThan(0))
    expect(screen.getByText('Bob')).toBeInTheDocument()
    expect(screen.getAllByText('Carol').length).toBeGreaterThan(0)
  })

  it('highlights the winner in a finished match', async () => {
    const bracket = makeFullBracket()
    // QF1: Alice (id=1) wins vs Bob (id=2)
    bracket.quarter_finals[0] = makeMatchup(1, 'qf', 1, 2, 1)
    vi.mocked(getKOBracket).mockResolvedValue(bracket)

    renderBracket()

    await waitFor(() => expect(screen.getAllByText('Alice').length).toBeGreaterThan(0))

    // Alice appears in QF1 (winner), SF1, and Final — at least one should be marked winner
    const aliceElements = screen.getAllByText('Alice')
    const winnerAlice = aliceElements.find(el =>
      el.closest('.bracket-player')?.classList.contains('bracket-player--winner'),
    )
    expect(winnerAlice).toBeDefined()

    // Bob is only in QF1 and should NOT be the winner
    const bobEl = screen.getByText('Bob').closest('.bracket-player')
    expect(bobEl).not.toHaveClass('bracket-player--winner')
  })

  it('shows empty-state message when bracket is not yet available', async () => {
    vi.mocked(getKOBracket).mockRejectedValue(new Error('not started'))

    renderBracket()

    await waitFor(() => {
      expect(
        screen.getByText('Das KO-Bracket beginnt nach der Vorrunde.'),
      ).toBeInTheDocument()
    })
  })

  it('shows placeholders for SF/Final/Rumble when not yet determined', async () => {
    const bracket = makeFullBracket()
    bracket.semi_finals = []
    bracket.final = null
    bracket.third_place = null
    vi.mocked(getKOBracket).mockResolvedValue(bracket)

    renderBracket()

    await waitFor(() => expect(screen.getAllByTestId('bracket-match')).toHaveLength(8))
    expect(screen.getByRole('heading', { name: 'Rumble' })).toBeInTheDocument()
    // TBD text should appear for the 3 unfilled matches (SF×2, Final)
    const tbdElements = screen.getAllByText('TBD')
    // Each TbdMatch renders 2 × "TBD" (player1 + player2)
    expect(tbdElements).toHaveLength(6)
  })

  it('re-fetches bracket on bracket_update WebSocket event', async () => {
    const { rerender } = renderBracket()

    await waitFor(() => expect(getKOBracket).toHaveBeenCalledTimes(1))

    vi.mocked(useWebSocket).mockReturnValue({
      lastEvent: { type: 'bracket_update', data: { tournament_id: 1 } },
      isConnected: true,
    })

    rerender(
      <MemoryRouter initialEntries={['/bracket']}>
        <BracketScreen />
      </MemoryRouter>,
    )

    await waitFor(() => expect(getKOBracket).toHaveBeenCalledTimes(2))
  })

  // Bracket in which the lower ID wins every match up to the given stage.
  function makeBracketAfter(stage: 'qf' | 'sf'): KOBracketResponse {
    const finish = (m: KOMatchupRead) =>
      makeMatchup(m.match_id, m.stage, m.player1_id, m.player2_id, m.player1_id)
    const full = makeFullBracket()
    return {
      ...full,
      quarter_finals: full.quarter_finals.map(finish),
      semi_finals: stage === 'sf' ? full.semi_finals.map(finish) : [],
      final: null,
      third_place: null,
    }
  }

  it('offers the semi-finals only when all quarter-finals are finished', async () => {
    const bracket = makeBracketAfter('qf')
    bracket.quarter_finals[3] = makeMatchup(4, 'qf', 7, 8)
    vi.mocked(getKOBracket).mockResolvedValue(bracket)
    renderBracket()
    await waitFor(() => expect(screen.getByText('Hank')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /starten/i })).not.toBeInTheDocument()
  })

  it('starts the semi-finals and shows them', async () => {
    vi.mocked(getKOBracket).mockResolvedValue(makeBracketAfter('qf'))
    const next = makeBracketAfter('qf')
    next.semi_finals = makeFullBracket().semi_finals
    vi.mocked(startNextKORound).mockResolvedValue(next)
    renderBracket()
    const startButton = await screen.findByRole('button', { name: 'Halbfinale starten' })
    // Above the bracket: below it the button would be off-screen on the touch PC.
    expect(
      startButton.compareDocumentPosition(screen.getByText('Viertelfinale')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await userEvent.click(startButton)
    expect(startNextKORound).toHaveBeenCalledWith(1)
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /starten/i })).not.toBeInTheDocument(),
    )
    // Alice: quarter-final and semi-final
    expect(screen.getAllByText('Alice')).toHaveLength(2)
  })

  it('labels the button "Finale & Rumble starten"', async () => {
    vi.mocked(getKOBracket).mockResolvedValue(makeBracketAfter('sf'))
    renderBracket()
    expect(
      await screen.findByRole('button', { name: 'Finale & Rumble starten' }),
    ).toBeInTheDocument()
  })

  it.each([
    ['before the start', makeRumble({ status: 'pending' }), '4 Spieler'],
    [
      'while it is running',
      makeRumble({
        hurdle: 60,
        players: [1, 2, 3, 4].map((id) =>
          makeRumblePlayer({ player_id: id, out_position: id === 4 ? 1 : null }),
        ),
      }),
      '3 noch dabei · Hürde 60',
    ],
    ['after the end', makeFinishedRumble(), 'Rumble-Sieger: Cem'],
  ])('shows the Rumble at the place of the third-place match %s', async (_when, rumble, text) => {
    vi.mocked(getKOBracket).mockResolvedValue({ ...makeFullBracket(), third_place: null })
    vi.mocked(getRumble).mockResolvedValue(rumble)
    renderBracket()
    // Also after the end: the last visit can still be corrected there.
    expect(await screen.findByRole('link', { name: text })).toHaveAttribute('href', '/rumble/1')
    expect(screen.getByRole('heading', { name: 'Rumble' })).toBeInTheDocument()
    expect(screen.queryByText('3. Platz')).not.toBeInTheDocument()
  })

  it('still shows an older third-place match', async () => {
    renderBracket()
    expect(await screen.findByRole('heading', { name: '3. Platz' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Rumble' })).not.toBeInTheDocument()
  })

  it('reloads the Rumble when it changes', async () => {
    vi.mocked(useWebSocket).mockReturnValue({
      lastEvent: { type: 'rumble_update', data: { tournament_id: 1, rumble_id: 1 } },
      isConnected: true,
    })
    renderBracket()
    await waitFor(() => expect(getRumble).toHaveBeenCalledTimes(2))
  })

  it('shows an error and keeps the button when starting fails', async () => {
    vi.mocked(getKOBracket).mockResolvedValue(makeBracketAfter('qf'))
    vi.mocked(startNextKORound).mockRejectedValue(new Error('Serverfehler'))
    renderBracket()
    await userEvent.click(await screen.findByRole('button', { name: 'Halbfinale starten' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Serverfehler')
    expect(screen.getByRole('button', { name: 'Halbfinale starten' })).toBeEnabled()
  })

  it('re-fetches the bracket when a match finishes elsewhere', async () => {
    vi.mocked(useWebSocket).mockReturnValue({
      lastEvent: { type: 'standings_update', data: { tournament_id: 1 } },
      isConnected: true,
    })
    renderBracket()
    await waitFor(() => expect(getKOBracket).toHaveBeenCalledTimes(2))
  })

  it('shows the leg score of the final once a leg is played', async () => {
    vi.mocked(getKOBracket).mockResolvedValue({
      ...makeFullBracket(),
      final: { ...makeMatchup(7, 'final', 1, 3), legs_p1: 1, legs_p2: 0 },
      third_place: { ...makeMatchup(8, 'third_place', 5, 7) },
    })
    renderBracket()
    expect(await screen.findByText('1 : 0')).toBeInTheDocument()
  })

  // -------------------------------------------------------------------------
  // Podium
  // -------------------------------------------------------------------------

  const podium = () => screen.queryByRole('region', { name: 'Siegerehrung' })
  const finishedFinal = makeMatchup(7, 'final', 1, 5, 5)

  it('shows the winner, the runner-up and the Rumble winner after the tournament', async () => {
    vi.mocked(getPlayers).mockResolvedValue(
      MOCK_PLAYERS.map((p) => (p.id === 5 ? { ...p, photo_path: 'eve.png' } : p)),
    )
    vi.mocked(getKOBracket).mockResolvedValue({
      ...makeFullBracket(),
      final: finishedFinal,
      third_place: null,
    })
    vi.mocked(getRumble).mockResolvedValue(makeFinishedRumble())
    renderBracket()

    await waitFor(() => expect(podium()).toBeInTheDocument())
    const places = within(podium()!).getAllByRole('listitem')
    expect(places).toHaveLength(3)
    expect(places[0]).toHaveTextContent('TurniersiegerEve')
    expect(places[1]).toHaveTextContent('2. PlatzAlice')
    expect(places[2]).toHaveTextContent('Rumble-SiegerCarol')
    expect(within(places[0]).getByRole('img', { name: 'Eve' })).toHaveAttribute(
      'src',
      'http://localhost:8000/static/eve.png',
    )
    // Without a photo only the name is shown
    expect(within(places[1]).queryByRole('img')).not.toBeInTheDocument()
  })

  it.each([
    ['the final', makeMatchup(7, 'final', 1, 5), makeFinishedRumble()],
    ['the Rumble', finishedFinal, makeRumble()],
  ])('shows no podium while %s is still open', async (_what, final, rumble) => {
    vi.mocked(getKOBracket).mockResolvedValue({ ...makeFullBracket(), final, third_place: null })
    vi.mocked(getRumble).mockResolvedValue(rumble)
    renderBracket()
    await screen.findByRole('link', { name: /Rumble-Sieger|noch dabei/ })
    expect(podium()).not.toBeInTheDocument()
  })

  it('shows the third place on the podium of an older tournament', async () => {
    vi.mocked(getKOBracket).mockResolvedValue({
      ...makeFullBracket(),
      final: finishedFinal,
      third_place: makeMatchup(8, 'third_place', 3, 7, 7),
    })
    renderBracket()
    await waitFor(() => expect(podium()).toBeInTheDocument())
    const places = within(podium()!).getAllByRole('listitem')
    expect(places[2]).toHaveTextContent('3. PlatzGrace')
    expect(within(podium()!).queryByText('Rumble-Sieger')).not.toBeInTheDocument()
  })
})
