import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import ScoreEntryScreen from '../screens/ScoreEntryScreen'
import { TournamentProvider } from '../contexts/TournamentContext'
import type { MatchRead, MatchStateResponse, Player, VisitResponse } from '../api/types'
import { splitTotal } from '../utils/dartUtils'
import { dart, passLock, report, sentEntries, switchOn, withoutCameraLine } from './fakeCamera'

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('../api/client', () => ({
  API_BASE: 'http://localhost:8000',
  WS_BASE: 'ws://localhost:8000',
  playerPhotoUrl: (path: string) => `http://localhost:8000/static/${path}`,
  getMatch: vi.fn(),
  getPlayers: vi.fn(),
  getMatchState: vi.fn(),
  getMatchVisits: vi.fn(),
  undoLastVisit: vi.fn(),
  recordVisit: vi.fn(),
  endRefereeRole: vi.fn(),
}))

vi.mock('../hooks/useWebSocket', () => ({
  useWebSocket: vi.fn(() => ({ lastEvent: null, isConnected: false })),
}))

vi.mock('../hooks/useAudio', () => ({
  useAudio: vi.fn(() => ({
    playScore: vi.fn(), playBust: vi.fn(), playWin: vi.fn(), playGameOn: vi.fn(), stop: vi.fn(),
  })),
}))

import {
  endRefereeRole,
  getMatch,
  getPlayers,
  getMatchState,
  getMatchVisits,
  recordVisit,
  undoLastVisit,
} from '../api/client'
import { useAudio } from '../hooks/useAudio'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'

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
    starting_player_id: 10,
    second_player_id: null,
    status: 'in_progress',
    referee_id: null,
    ...overrides,
  }
}

function makeMatchState(overrides: Partial<MatchStateResponse> = {}): MatchStateResponse {
  return {
    match_id: 1,
    status: 'in_progress',
    round_type: 'vorrunde',
    starting_player_id: 10,
    current_player_id: 10,
    remaining_p1: 301,
    remaining_p2: 301,
    legs_to_win: 1,
    current_leg: 1,
    legs_p1: 0,
    legs_p2: 0,
    visit_count_p1: 0,
    visit_count_p2: 0,
    visit_count_p3: null,
    visit_count_p4: null,
    avg_p1: 0,
    avg_p2: 0,
    avg_p3: null,
    avg_p4: null,
    last_visit_total: null,
    single_out_mode: false,
    checkout_suggestion: null,
    checkout_plan: null,
    finish_plan: {},
    total_visits: 0,
    betting_closed: true,
    referee_id: null,
    referee_name: null,
    ...overrides,
  }
}

function makePlayer(id: number, name: string): Player {
  return { id, name, photo_path: null, music_path: null, championship_count: 0, nickname: null, fun_fact: null, best_performance: null, has_pin: true, is_spectator: false }
}

function makeVisitResponse(overrides: Partial<VisitResponse> = {}): VisitResponse {
  return {
    visit_id: 1,
    player_id: 10,
    visit_number: 1,
    total: 60,
    is_bust: false,
    remaining_after: 241,
    leg_finished: false,
    legs_p1: 0,
    legs_p2: 0,
    match_finished: false,
    winner_id: null,
    special_events: [],
    ...overrides,
  }
}

function renderScoreEntry(matchId = '1') {
  return render(
    <MemoryRouter initialEntries={[`/score/${matchId}`]}>
      <TournamentProvider>
        <Routes>
          <Route path="/score/:matchId" element={<ScoreEntryScreen />} />
          <Route path="/standings" element={<div>Standings</div>} />
          <Route path="/bracket" element={<div>Bracket</div>} />
        </Routes>
      </TournamentProvider>
    </MemoryRouter>,
  )
}

/** Wait for the screen to finish loading (DEL button becomes visible). */
async function waitForLoaded() {
  await waitFor(() => screen.getByRole('button', { name: 'DEL' }))
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

const audio = {
  playScore: vi.fn(), playBust: vi.fn(), playWin: vi.fn(), playGameOn: vi.fn(), stop: vi.fn(),
}

let onEvent: ((event: WsEvent) => void) | undefined
/** Delivers an event of the match channel. */
const emit = (type: string, data: object = {}) =>
  act(async () => onEvent?.({ type, data: { match_id: 1, ...data } }))

describe('ScoreEntryScreen', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(useAudio).mockReturnValue(audio)
    vi.mocked(useWebSocket).mockImplementation((_channel, _id, callback) => {
      onEvent = callback
      return { lastEvent: null, isConnected: true }
    })
    vi.mocked(getMatch).mockResolvedValue(makeMatch())
    vi.mocked(getPlayers).mockResolvedValue([makePlayer(10, 'Lars'), makePlayer(20, 'Mike')])
    vi.mocked(getMatchState).mockResolvedValue(makeMatchState())
    vi.mocked(getMatchVisits).mockResolvedValue([])
    vi.mocked(recordVisit).mockResolvedValue(makeVisitResponse())
  })

  // ---- initial render ----------------------------------------------------------------

  it('renders both player names and remaining scores after loading', async () => {
    renderScoreEntry()
    await waitForLoaded()

    expect(screen.queryAllByText('Lars').length).toBeGreaterThan(0)
    expect(screen.queryAllByText('Mike').length).toBeGreaterThan(0)
    // Both teams start at 301
    expect(screen.getAllByText('301')).toHaveLength(2)
  })

  it('shows player averages (0.00) on initial load', async () => {
    renderScoreEntry()
    await waitForLoaded()

    // Both players start with 0.00 average
    const avgElements = screen.getAllByText('0.00')
    expect(avgElements.length).toBeGreaterThanOrEqual(2)
  })

  // ---- dart field selector ----------------------------------------------------------------

  it('clicking a single field assigns it to dart slot 1', async () => {
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    await user.click(screen.getByRole('button', { name: 'T20' }))

    // Slot 1 shows T20
    expect(screen.getByLabelText('Dart 1: T20')).toBeInTheDocument()
  })

  it('clicking three fields enables CONFIRM', async () => {
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    expect(screen.getByRole('button', { name: '✓' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'T20' }))
    await user.click(screen.getByRole('button', { name: 'T19' }))
    await user.click(screen.getByRole('button', { name: 'D12' }))

    expect(screen.getByRole('button', { name: '✓' })).not.toBeDisabled()
  })

  it('CONFIRM button is disabled when no dart is selected', async () => {
    renderScoreEntry()
    await waitForLoaded()

    expect(screen.getByRole('button', { name: '✓' })).toBeDisabled()
  })

  it('CONFIRM enabled after selecting just one field', async () => {
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    await user.click(screen.getByRole('button', { name: 'T20' }))

    expect(screen.getByRole('button', { name: '✓' })).not.toBeDisabled()
  })

  it('CONFIRM submits visit with selected field values', async () => {
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    // Select T20 (60 pts) as dart 1, leave dart 2 and 3 empty
    await user.click(screen.getByRole('button', { name: 'T20' }))
    await user.click(screen.getByRole('button', { name: '✓' }))

    await waitFor(() => {
      expect(recordVisit).toHaveBeenCalledWith(1, {
        player_id: 10,
        dart1: 60,
        dart2: 0,
        dart3: 0,
        bounce_flags: [false, false, false],
        robin_hood_flags: [false, false, false],
        dart_bands: ['triple', 'miss', 'miss'],
      })
    })
  })

  it('CONFIRM sends multiple dart values when multiple fields selected', async () => {
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    // T20=60, T19=57, D12=24
    await user.click(screen.getByRole('button', { name: 'T20' }))
    await user.click(screen.getByRole('button', { name: 'T19' }))
    await user.click(screen.getByRole('button', { name: 'D12' }))
    await user.click(screen.getByRole('button', { name: '✓' }))

    await waitFor(() => {
      expect(recordVisit).toHaveBeenCalledWith(1, {
        player_id: 10,
        dart1: 60,
        dart2: 57,
        dart3: 24,
        bounce_flags: [false, false, false],
        robin_hood_flags: [false, false, false],
        dart_bands: ['triple', 'triple', 'double'],
      })
    })
  })

  it('B0 (bounce) button sends bounce_flags=true for that dart', async () => {
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    await user.click(screen.getByRole('button', { name: 'B0' }))
    await user.click(screen.getByRole('button', { name: '✓' }))

    await waitFor(() => {
      expect(recordVisit).toHaveBeenCalledWith(1, {
        player_id: 10,
        dart1: 0,
        dart2: 0,
        dart3: 0,
        bounce_flags: [true, false, false],
        robin_hood_flags: [false, false, false],
        dart_bands: ['miss', 'miss', 'miss'],
      })
    })
  })

  it('R0 (robin hood) button sends robin_hood_flags=true for that dart', async () => {
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    await user.click(screen.getByRole('button', { name: 'R0' }))
    await user.click(screen.getByRole('button', { name: '✓' }))

    await waitFor(() => {
      expect(recordVisit).toHaveBeenCalledWith(1, {
        player_id: 10,
        dart1: 0,
        dart2: 0,
        dart3: 0,
        bounce_flags: [false, false, false],
        robin_hood_flags: [true, false, false],
        dart_bands: ['miss', 'miss', 'miss'],
      })
    })
  })

  it('DEL clears the current dart slot', async () => {
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    await user.click(screen.getByRole('button', { name: 'T20' }))
    // Slot 1 now has T20; active slot moved to slot 2
    // Click on slot 1 to re-select it
    await user.click(screen.getByLabelText('Dart 1: T20'))
    // Now DEL clears slot 1
    await user.click(screen.getByRole('button', { name: 'DEL' }))

    expect(screen.getByLabelText('Dart 1: leer')).toBeInTheDocument()
  })

  it('resets dart slots after a successful confirm', async () => {
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    await user.click(screen.getByRole('button', { name: 'T20' }))
    await user.click(screen.getByRole('button', { name: '✓' }))

    await waitFor(() => {
      expect(recordVisit).toHaveBeenCalled()
    })

    // After confirm, CONFIRM should be disabled again (no darts selected)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '✓' })).toBeDisabled()
    })
  })

  // ---- bust special event popup ---------------------------------------------------

  it('shows BUST special event popup when recordVisit returns is_bust=true with bust event', async () => {
    vi.mocked(recordVisit).mockResolvedValue(
      makeVisitResponse({
        is_bust: true,
        special_events: [{ event_type: 'bust', bonus_value: -1, count: 1, tournament_count: 1 }],
      }),
    )
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    await user.click(screen.getByRole('button', { name: 'T20' }))
    await user.click(screen.getByRole('button', { name: '✓' }))

    await waitFor(() => {
      expect(screen.getByText('BUST')).toBeInTheDocument()
    })
  })

  // ---- checkout suggestion --------------------------------------------------------

  it('shows checkout suggestion when remaining <= 170', async () => {
    vi.mocked(getMatchState).mockResolvedValue(
      makeMatchState({
        remaining_p1: 170,
        checkout_suggestion: {
          darts: ['T20', 'T18', 'Bull'],
          is_finish: true,
          leave: 0,
          text: 'T20 T18 Bull',
        },
      }),
    )

    renderScoreEntry()

    await waitFor(() => {
      expect(screen.getByText('T20 T18 Bull')).toBeInTheDocument()
    })
  })

  it('shows the text of the server for non-finish suggestions', async () => {
    vi.mocked(getMatchState).mockResolvedValue(
      makeMatchState({
        remaining_p1: 229,
        checkout_suggestion: {
          darts: ['T20', 'T20', 'T20'],
          is_finish: false,
          leave: 49,
          text: 'T20 T20 T20 → Rest 49',
        },
      }),
    )

    renderScoreEntry()

    await waitFor(() => {
      expect(screen.getByText('T20 T20 T20 → Rest 49')).toBeInTheDocument()
    })
  })

  it('does not show checkout suggestion when remaining > 170', async () => {
    vi.mocked(getMatchState).mockResolvedValue(
      makeMatchState({
        remaining_p1: 180,
        checkout_suggestion: null,
      }),
    )

    renderScoreEntry()
    await waitForLoaded()

    // Checkout is only shown in the team block when activePlayerId matches
    // and checkout_suggestion is non-null; here it's null so nothing to show
    expect(screen.queryByText(/T20.*T18/)).not.toBeInTheDocument()
  })

  it('re-fetches match state on WebSocket score_update to update checkout suggestion', async () => {
    renderScoreEntry()
    await waitForLoaded()
    expect(getMatchState).toHaveBeenCalledTimes(1)
    await emit('score_update', { source: 'laptop', player_id: 10, special_events: [] })

    await waitFor(() => {
      // Called at least twice: initial load + after WS event
      expect(getMatchState).toHaveBeenCalledTimes(2)
    })
  })

  // ---- single-out banner ----------------------------------------------------------

  it('shows single-out banner when single_out_mode=true in vorrunde', async () => {
    vi.mocked(getMatchState).mockResolvedValue(
      makeMatchState({ visit_count_p1: 15, single_out_mode: true }),
    )

    renderScoreEntry()

    await waitFor(() => {
      expect(screen.getByText(/Single-Out aktiv/i)).toBeInTheDocument()
    })
  })

  it('does not show single-out banner before visit 15', async () => {
    vi.mocked(getMatchState).mockResolvedValue(makeMatchState({ visit_count_p1: 14 }))

    renderScoreEntry()
    await waitForLoaded()

    expect(screen.queryByText(/Single-Out aktiv/i)).not.toBeInTheDocument()
  })

  it('shows single-out banner when single_out_mode=true in KO round', async () => {
    vi.mocked(getMatch).mockResolvedValue(makeMatch({ round_type: 'ko' }))
    vi.mocked(getMatchState).mockResolvedValue(
      makeMatchState({ round_type: 'ko', visit_count_p1: 25, single_out_mode: true }),
    )

    renderScoreEntry()

    await waitFor(() => {
      expect(screen.getByText(/Single-Out aktiv/i)).toBeInTheDocument()
    })
  })

  it('updates single-out checkout to the rest of the visit after one dart entered mid-visit', async () => {
    // Remaining 123, single-out active: server suggestion for 3 darts = "T20 T20 S3".
    // After entering S20 (20 pts), remaining → 103, dartsLeft = 2.
    // 103 cannot be finished in 2 darts single-out → expect both darts and the rest.
    vi.mocked(getMatchState).mockResolvedValue(
      makeMatchState({
        remaining_p1: 123,
        single_out_mode: true,
        checkout_suggestion: {
          darts: ['T20', 'T20', 'S3'],
          is_finish: true,
          leave: 0,
          text: 'T20 T20 S3',
        },
      }),
    )

    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    // Initial server suggestion shown
    expect(screen.getByText('T20 T20 S3')).toBeInTheDocument()

    // The entry is blocked while the Single-Out popup is shown
    await waitFor(() => expect(screen.getByRole('button', { name: '20' })).toBeEnabled(), {
      timeout: 4000,
    })

    // Enter single 20 (label "20", value 20) as first dart
    await user.click(screen.getByRole('button', { name: '20' }))

    // Checkout should now show a setup for remaining=103, 2 darts left
    expect(screen.getByText('T20 T14 → Rest 1')).toBeInTheDocument()
    expect(screen.queryByText('T20 T20 S3')).not.toBeInTheDocument()
  })

  // ---- single-out popup -------------------------------------------------------------

  describe('Single-Out popup', () => {
    const popup = () => screen.queryByText('Single-Out!')
    const popupGone = () =>
      waitFor(() => expect(popup()).not.toBeInTheDocument(), { timeout: 4000 })
    const serveState = (overrides: Partial<MatchStateResponse>) =>
      vi.mocked(getMatchState).mockResolvedValue(makeMatchState(overrides))
    const update = (overrides: object = {}) =>
      emit('score_update', {
        source: 'phone', player_id: 20, total: 60, is_bust: false, leg_finished: false,
        match_finished: false, winner_id: null, special_events: [], ...overrides,
      })

    it('appears once when Single-Out begins', async () => {
      serveState({ visit_count_p1: 14, visit_count_p2: 14 })
      renderScoreEntry()
      await waitForLoaded()
      expect(popup()).not.toBeInTheDocument()

      serveState({ visit_count_p1: 15, visit_count_p2: 15, single_out_mode: true })
      await update()
      expect(popup()).toBeInTheDocument()
      await popupGone()

      serveState({ visit_count_p1: 16, visit_count_p2: 15, single_out_mode: true })
      await update()
      expect(popup()).not.toBeInTheDocument()
    })

    it('appears after the special events of the last Double-Out visit', async () => {
      serveState({ visit_count_p1: 15, visit_count_p2: 14 })
      renderScoreEntry()
      await waitForLoaded()

      serveState({ visit_count_p1: 15, visit_count_p2: 15, single_out_mode: true })
      await update({
        special_events: [{ event_type: 'bull', bonus_value: 25, count: 1, tournament_count: 1 }],
      })
      expect(screen.getByRole('status')).toHaveTextContent('Bull')
      expect(popup()).not.toBeInTheDocument()
      expect(await screen.findByText('Single-Out!', {}, { timeout: 3000 })).toBeInTheDocument()
    })

    it('appears right at the start of a Lightning Round match', async () => {
      vi.mocked(getMatch).mockResolvedValue(makeMatch({ round_type: 'lightning' }))
      serveState({ round_type: 'lightning', single_out_mode: true })
      renderScoreEntry()
      expect(await screen.findByText('Single-Out!')).toBeInTheDocument()
    })

    it('appears again if a correction leads back to Double-Out', async () => {
      serveState({ visit_count_p1: 15, visit_count_p2: 15, single_out_mode: true })
      renderScoreEntry()
      await waitForLoaded()
      await popupGone()

      serveState({ visit_count_p1: 15, visit_count_p2: 14, current_player_id: 20 })
      await emit('visit_undone')
      serveState({ visit_count_p1: 15, visit_count_p2: 15, single_out_mode: true })
      await update()
      expect(popup()).toBeInTheDocument()
    })

    it('does not appear for a finished match or after its last visit is corrected', async () => {
      const lightning = { round_type: 'lightning', single_out_mode: true } as const
      vi.mocked(getMatch).mockResolvedValue(makeMatch({ round_type: 'lightning' }))
      serveState(lightning)
      renderScoreEntry()
      await waitForLoaded()
      await popupGone()

      vi.mocked(getMatch).mockResolvedValue(
        makeMatch({ round_type: 'lightning', status: 'finished', winner_id: 10 }),
      )
      serveState({ ...lightning, status: 'finished', current_player_id: null })
      await update({ leg_finished: true, match_finished: true, winner_id: 10 })
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(popup()).not.toBeInTheDocument()

      vi.mocked(getMatch).mockResolvedValue(makeMatch({ round_type: 'lightning' }))
      serveState(lightning)
      await emit('visit_undone')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(popup()).not.toBeInTheDocument()
    })
  })

  // ---- personal checkout plan -------------------------------------------------------

  const personalState = (overrides: Partial<MatchStateResponse> = {}) =>
    makeMatchState({
      remaining_p1: 40,
      checkout_suggestion: { darts: ['8', 'D16'], is_finish: true, leave: 0, text: '8 D16' },
      checkout_plan: { 2: { 32: 'D16', 20: 'D10' }, 1: { 16: '8 → Rest 8' } },
      ...overrides,
    })

  it('follows the personal plan after every dart', async () => {
    vi.mocked(getMatchState).mockResolvedValue(personalState())
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()
    expect(screen.getByText('8 D16')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '8' }))
    expect(screen.getByText('D16', { selector: '.score-checkout' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '16' }))
    expect(screen.getByText('8 → Rest 8')).toBeInTheDocument()
  })

  it('shows the finish for this visit below the normal suggestion', async () => {
    vi.mocked(getMatchState).mockResolvedValue(
      personalState({ finish_plan: { 3: { 40: 'D20' }, 2: { 32: '16 D8' }, 1: {} } }),
    )
    const user = userEvent.setup()
    const { container } = renderScoreEntry()
    await waitForLoaded()
    expect(screen.getByText('Jetzt: D20')).toBeVisible()

    await user.click(screen.getByRole('button', { name: '8' }))
    expect(screen.getByText('D16', { selector: '.score-checkout' })).toBeVisible()
    expect(screen.getByText('Jetzt: 16 D8')).toBeVisible()

    await user.click(screen.getByRole('button', { name: '16' }))
    container.querySelectorAll('.score-finish').forEach((line) => {
      expect(line).not.toBeVisible()
    })
  })

  it('shows nothing instead of a standard checkout if the plan has no entry', async () => {
    vi.mocked(getMatchState).mockResolvedValue(personalState({ checkout_plan: { 2: {}, 1: {} } }))
    const user = userEvent.setup()
    const { container } = renderScoreEntry()
    await waitForLoaded()
    await user.click(screen.getByRole('button', { name: '8' }))
    container.querySelectorAll('.score-checkout').forEach((line) => {
      expect(line).not.toBeVisible()
    })
  })

  it('reloads the suggestions on checkout_update and keeps the entered darts', async () => {
    vi.mocked(getMatchState).mockResolvedValue(
      personalState({ checkout_plan: null, checkout_suggestion: null }),
    )
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()
    await user.click(screen.getByRole('button', { name: '20' }))
    expect(screen.getByText('D10', { selector: '.score-checkout' })).toBeInTheDocument()

    vi.mocked(getMatchState).mockResolvedValue(
      personalState({ checkout_plan: { 2: { 20: '4 D8' }, 1: {} } }),
    )
    await emit('checkout_update')
    expect(await screen.findByText('4 D8')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Dart 1: 20' })).toBeInTheDocument()
  })

  // ---- match finished overlay -----------------------------------------------------

  it('shows match finished overlay when recordVisit returns match_finished=true', async () => {
    vi.mocked(recordVisit).mockResolvedValue(
      makeVisitResponse({ match_finished: true, winner_id: 10, remaining_after: 0 }),
    )
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    await user.click(screen.getByRole('button', { name: 'T20' }))
    await user.click(screen.getByRole('button', { name: '✓' }))

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(screen.getByRole('dialog')).toHaveTextContent('Spiel beendet!')
      expect(screen.getByRole('dialog')).toHaveTextContent('Sieger: Lars')
    })
  })

  it('navigates to standings when "Nächstes Match" is clicked', async () => {
    vi.mocked(recordVisit).mockResolvedValue(
      makeVisitResponse({ match_finished: true, winner_id: 10, remaining_after: 0 }),
    )
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    await user.click(screen.getByRole('button', { name: 'T20' }))
    await user.click(screen.getByRole('button', { name: '✓' }))

    await waitFor(() => screen.getByRole('dialog'))

    await user.click(screen.getByRole('button', { name: /Nächstes Match/i }))

    await waitFor(() => {
      expect(screen.getByText('Standings')).toBeInTheDocument()
    })
  })

  it.each(['ko', 'lightning'] as const)(
    'navigates to the bracket after a %s match',
    async (roundType) => {
      vi.mocked(getMatch).mockResolvedValue(makeMatch({ round_type: roundType }))
      vi.mocked(recordVisit).mockResolvedValue(
        makeVisitResponse({ match_finished: true, winner_id: 10, remaining_after: 0 }),
      )
      const user = userEvent.setup()
      renderScoreEntry()
      await waitForLoaded()
      await user.click(screen.getByRole('button', { name: 'T20' }))
      await user.click(screen.getByRole('button', { name: '✓' }))
      await user.click(await screen.findByRole('button', { name: /Nächstes Match/i }))
      expect(await screen.findByText('Bracket')).toBeInTheDocument()
    },
  )

  // ---- legs (final) ----

  describe('final with legs', () => {
    const finalState = (overrides: Partial<MatchStateResponse> = {}) =>
      makeMatchState({
        round_type: 'ko',
        legs_to_win: 2,
        remaining_p1: 501,
        remaining_p2: 501,
        ...overrides,
      })

    const throwT20 = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole('button', { name: 'T20' }))
      await user.click(screen.getByRole('button', { name: '✓' }))
    }

    /** Finishes leg 1; afterwards the server already reports leg 2. */
    const finishFirstLeg = async () => {
      vi.mocked(recordVisit).mockResolvedValue(
        makeVisitResponse({ remaining_after: 0, leg_finished: true, legs_p1: 1 }),
      )
      const user = userEvent.setup()
      renderScoreEntry()
      await waitForLoaded()
      vi.mocked(getMatchState).mockResolvedValue(
        finalState({ current_leg: 2, legs_p1: 1, current_player_id: 20 }),
      )
      await throwT20(user)
      return { user, dialog: await screen.findByRole('dialog') }
    }

    beforeEach(() => {
      vi.mocked(getMatch).mockResolvedValue(
        makeMatch({ round_type: 'ko', round_number: 3, legs_to_win: 2 }),
      )
      vi.mocked(getMatchState).mockResolvedValue(finalState())
    })

    it('shows the current leg and the leg score', async () => {
      vi.mocked(getMatchState).mockResolvedValue(
        finalState({ current_leg: 3, legs_p1: 1, legs_p2: 1 }),
      )
      renderScoreEntry()
      await waitForLoaded()
      expect(screen.getByText('Finale — Leg 3')).toBeInTheDocument()
      expect(screen.getByText('1 : 1')).toBeInTheDocument()
    })

    it('announces the leg winner and who starts, then continues with the next leg', async () => {
      const { user, dialog } = await finishFirstLeg()
      expect(within(dialog).getByText('Leg 1 gewonnen: Lars')).toBeInTheDocument()
      expect(within(dialog).getByText('Stand 1 : 0')).toBeInTheDocument()
      expect(within(dialog).getByText('Mike beginnt Leg 2.')).toBeInTheDocument()

      await user.click(within(dialog).getByRole('button', { name: 'Leg 2 starten' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByText('Finale — Leg 2')).toBeInTheDocument()
    })

    it('can undo the checkout before the next leg starts', async () => {
      const { user, dialog } = await finishFirstLeg()
      vi.mocked(undoLastVisit).mockResolvedValue({ undone_visit_id: 1, match_id: 1 })
      vi.mocked(getMatchState).mockResolvedValue(finalState({ remaining_p1: 60 }))
      await user.click(within(dialog).getByRole('button', { name: /korrigieren/ }))
      expect(await screen.findByText('Finale — Leg 1')).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('shows the legs instead of the remaining points at the end', async () => {
      vi.mocked(getMatch).mockResolvedValue(
        makeMatch({ round_type: 'ko', legs_to_win: 2, status: 'finished', winner_id: 20 }),
      )
      vi.mocked(getMatchState).mockResolvedValue(
        finalState({ status: 'finished', current_leg: 3, legs_p1: 1, legs_p2: 2 }),
      )
      renderScoreEntry()
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByText('Sieger: Mike')).toBeInTheDocument()
      expect(within(dialog).getByText('Lars: 1 Leg')).toBeInTheDocument()
      expect(within(dialog).getByText('Mike: 2 Legs')).toBeInTheDocument()
    })
  })

  // ---- doubles mode ---------------------------------------------------------------

  it('renders all four player names in doubles mode', async () => {
    vi.mocked(getMatch).mockResolvedValue(
      makeMatch({ player3_id: 30, player4_id: 40, round_type: 'vorrunde' }),
    )
    vi.mocked(getPlayers).mockResolvedValue([
      makePlayer(10, 'Lars'),
      makePlayer(20, 'Mike'),
      makePlayer(30, 'Jonas'),
      makePlayer(40, 'Henrik'),
    ])
    vi.mocked(getMatchState).mockResolvedValue(makeMatchState({ current_player_id: null }))

    renderScoreEntry()

    await waitFor(() => {
      expect(screen.getByText('Lars')).toBeInTheDocument()
      expect(screen.getByText('Jonas')).toBeInTheDocument()
      expect(screen.getByText('Mike')).toBeInTheDocument()
      expect(screen.getByText('Henrik')).toBeInTheDocument()
    })
  })

  it('in doubles mode, CONFIRM is disabled until a player is selected', async () => {
    vi.mocked(getMatch).mockResolvedValue(makeMatch({ player3_id: 30, player4_id: 40 }))
    vi.mocked(getPlayers).mockResolvedValue([
      makePlayer(10, 'Lars'),
      makePlayer(20, 'Mike'),
      makePlayer(30, 'Jonas'),
      makePlayer(40, 'Henrik'),
    ])
    vi.mocked(getMatchState).mockResolvedValue(makeMatchState({ current_player_id: null }))

    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    await user.click(screen.getByRole('button', { name: 'T20' }))

    expect(screen.getByRole('button', { name: '✓' })).toBeDisabled()
  })

  // ---- active player indicator (singles) ------------------------------------------

  it('shows active player indicator arrow in singles mode', async () => {
    renderScoreEntry()
    await waitForLoaded()

    // The ">" arrow is shown before the active player's name
    expect(screen.getByText('>')).toBeInTheDocument()
    expect(screen.queryAllByText('Lars').length).toBeGreaterThan(0)
  })

  // ---- error handling -------------------------------------------------------------

  it('shows an error message when recordVisit fails', async () => {
    vi.mocked(recordVisit).mockRejectedValue(new Error('Verbindungsfehler'))
    const user = userEvent.setup()
    renderScoreEntry()
    await waitForLoaded()

    await user.click(screen.getByRole('button', { name: 'T20' }))
    await user.click(screen.getByRole('button', { name: '✓' }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Verbindungsfehler')
    })
  })

  // ---- cameras --------------------------------------------------------------------

  describe('with cameras', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['performance'] })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    const open = async (...cameras: Parameters<typeof switchOn>) => {
      const view = renderScoreEntry()
      await waitForLoaded()
      switchOn(...cameras)
      return view
    }
    const click = (name: string) => userEvent.click(screen.getByRole('button', { name }))
    const serve = (state: Partial<MatchStateResponse>) =>
      vi.mocked(getMatchState).mockResolvedValue(makeMatchState(state))
    const slots = () =>
      screen.getAllByRole('button', { name: /^Dart/ }).map((s) => s.getAttribute('aria-label'))

    it.each(['off', 'elsewhere'] as const)('looks as before in the state "%s"', async (state) => {
      const { container } = renderScoreEntry()
      await waitForLoaded()
      const before = container.innerHTML
      switchOn([], state)
      report([dart(1, 'T20')], state)
      expect(state === 'off' ? container.innerHTML : withoutCameraLine(container)).toBe(before)
      await click('T19')
      report([dart(1, 'T20')], state)
      expect(slots()).toEqual(['Dart 1: T19', 'Dart 2: leer', 'Dart 3: leer'])
    })

    it('takes the cameras over from another device', async () => {
      renderScoreEntry()
      await waitForLoaded()
      switchOn([], 'elsewhere')
      expect(screen.getByText('Kamera wird an einem anderen Gerät benutzt')).toBeInTheDocument()
      await click('Hier benutzen')
      expect(sentEntries()).toEqual(['match:1 1 0 opened', 'match:1 1 0 opened'])
      report([dart(1, 'T20')])
      expect(screen.queryByText('Kamera wird an einem anderen Gerät benutzt')).toBeNull()
      expect(screen.getByRole('button', { name: 'Dart 1: T20' })).toBeInTheDocument()
    })

    it('fills in the darts, and score and checkout follow', async () => {
      serve({ remaining_p1: 100, total_visits: 4 })
      await open()
      expect(sentEntries()).toEqual(['match:1 1 4 opened'])
      expect(screen.getByText('Kamera bereit')).toBeInTheDocument()
      report([dart(1, 'T20')])
      expect(screen.getByText('(40)')).toBeInTheDocument()
      expect(screen.getByText('D20', { selector: '.score-checkout' })).toBeInTheDocument()
      report([dart(1, 'T20'), dart(2, '5', '20')])
      expect(screen.getByText('(35)')).toBeInTheDocument()
      passLock()
      await click('Bestätigen (1 unsicher)')
      // With the number of visits: the darts stay after an error, and the visit could
      // have been saved nevertheless.
      expect(recordVisit).toHaveBeenCalledExactlyOnceWith(1, {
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

    it('starts the next visit empty, also for the same player', async () => {
      const old = [dart(1, 'T20')]
      await open(old)
      serve({ remaining_p1: 241, total_visits: 1 })
      passLock()
      await click('✓')
      expect(await screen.findByText('241')).toBeInTheDocument()
      report(old, 'ready', { game: 'match:1', leg: 1, visit: 0 }) // on its way before
      expect(slots()).toEqual(['Dart 1: leer', 'Dart 2: leer', 'Dart 3: leer'])
      expect(screen.queryByText('(181)')).not.toBeInTheDocument()
      report([dart(2, '1')])
      expect(screen.getByText('(240)')).toBeInTheDocument()
      expect(sentEntries()).toEqual(['match:1 1 0 opened', 'match:1 1 1'])
    })

    it('keeps the darts and the score if saving fails', async () => {
      vi.mocked(recordVisit).mockRejectedValueOnce(new Error('Verbindungsfehler'))
      await open([dart(1, 'T20')])
      passLock()
      await click('✓')
      expect(await screen.findByRole('alert')).toHaveTextContent('Verbindungsfehler')
      expect(slots()[0]).toBe('Dart 1: T20')
      expect(screen.getByText('(241)')).toBeInTheDocument()
      serve({ remaining_p1: 241, total_visits: 1, current_player_id: 20 })
      passLock()
      await click('✓')
      await screen.findByText('241')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(slots()[0]).toBe('Dart 1: leer')
    })

    it('goes on with the next visit if only the answer to saving was lost', async () => {
      vi.mocked(recordVisit).mockRejectedValueOnce(new Error('Verbindungsfehler'))
      await open([dart(1, 'T20')])
      serve({ remaining_p1: 241, total_visits: 1, current_player_id: 20 })
      passLock()
      await click('✓')
      expect(await screen.findByText('241')).toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveTextContent('Verbindungsfehler')
      expect(slots()).toEqual(['Dart 1: leer', 'Dart 2: leer', 'Dart 3: leer'])
      expect(sentEntries()).toEqual(['match:1 1 0 opened', 'match:1 1 1'])
    })

    it('does not load again after an error with the cameras off', async () => {
      vi.mocked(recordVisit).mockRejectedValueOnce(new Error('Verbindungsfehler'))
      await open([], 'off')
      vi.mocked(getMatchState).mockClear()
      await click('T20')
      await click('✓')
      expect(await screen.findByRole('alert')).toHaveTextContent('Verbindungsfehler')
      expect(getMatchState).not.toHaveBeenCalled()
    })

    it('saves once, without the darts that land meanwhile', async () => {
      vi.mocked(recordVisit).mockReturnValue(new Promise(() => undefined))
      await open([dart(1, 'T20')])
      passLock()
      await userEvent.dblClick(screen.getByRole('button', { name: '✓' }))
      report([dart(1, 'T20'), dart(2, '5')])
      expect(slots()[1]).toBe('Dart 2: 5')
      expect(recordVisit).toHaveBeenCalledExactlyOnceWith(1, expect.objectContaining({ dart2: 0 }))
    })

    it('takes the darts of the next visit during a popup', async () => {
      vi.mocked(recordVisit).mockResolvedValue(
        makeVisitResponse({
          special_events: [
            { event_type: 'tripel', bonus_value: 3, count: 1, tournament_count: 1 },
          ],
        }),
      )
      await open([dart(1, 'T20')])
      // The popup appears before the new score.
      let loaded: () => void = () => undefined
      const next = { remaining_p1: 241, total_visits: 1, current_player_id: 20 }
      vi.mocked(getMatchState).mockReturnValueOnce(
        new Promise((resolve) => { loaded = () => resolve(makeMatchState(next)) }),
      )
      passLock()
      await click('✓')
      await screen.findByText('Tripel')
      expect(slots()).toEqual(['Dart 1: T20', 'Dart 2: leer', 'Dart 3: leer'])
      await act(async () => loaded())
      await screen.findByText('241')
      expect(slots()).toEqual(['Dart 1: leer', 'Dart 2: leer', 'Dart 3: leer'])
      report([dart(2, '19')])
      expect(slots()[0]).toBe('Dart 1: 19')
      expect(screen.getByRole('button', { name: 'Dart 1: 19' })).toBeDisabled()
      expect(screen.getByText('(282)')).toBeInTheDocument()
    })

    it('brings the darts back for a correction', async () => {
      serve({ total_visits: 1, current_player_id: 20 })
      vi.mocked(getMatchVisits).mockResolvedValue([
        {
          visit_id: 1, player_id: 10, visit_number: 1,
          dart1: 60, dart2: 0, dart3: 0, total: 60, is_bust: false,
        },
      ])
      await open([dart(2, '19')])
      vi.mocked(undoLastVisit).mockResolvedValue({ undone_visit_id: 1, match_id: 1 })
      serve({})
      await click('Letzten Wurf rückgängig')
      await waitFor(() => expect(sentEntries()).toEqual(['match:1 1 1 opened', 'match:1 1 0']))
      expect(slots()[0]).toBe('Dart 1: leer')
      report([dart(1, 'T20')])
      expect(screen.getByText('(241)')).toBeInTheDocument()
    })

    it('forgets typed darts and their score when the cameras are switched on', async () => {
      renderScoreEntry()
      await waitForLoaded()
      await click('T20')
      switchOn()
      expect(slots()[0]).toBe('Dart 1: leer')
      expect(screen.queryByText('(241)')).not.toBeInTheDocument()
      report([dart(1, '1')])
      expect(slots()[0]).toBe('Dart 1: 1')
      expect(screen.getByText('(300)')).toBeInTheDocument()
      report([dart(1, '1')], 'off')
      expect(slots()[0]).toBe('Dart 1: leer')
      expect(screen.queryByText('(300)')).not.toBeInTheDocument()
    })

    it('leaves the cameras to the phone and gets the darts after taking over', async () => {
      const referee = { referee_id: 7, referee_name: 'Lena' }
      serve(referee)
      renderScoreEntry()
      await screen.findByText('Schiedsrichter: Lena')
      switchOn([], 'elsewhere')
      expect(sentEntries()).toEqual([])
      expect(screen.queryByText('Kamera bereit')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Hier benutzen' })).toBeNull()

      const takeOver = async () => {
        vi.mocked(endRefereeRole).mockResolvedValue()
        serve({})
        await click('Eingabe übernehmen')
        await waitForLoaded()
        report([dart(1, 'T20')])
        expect(slots()[0]).toBe('Dart 1: T20')
        expect(screen.getByText('(241)')).toBeInTheDocument()
      }
      await takeOver()
      serve(referee)
      await emit('referee_update', { ...referee, released_by: null })
      await screen.findByText('Schiedsrichter: Lena')
      expect(screen.queryByText('(241)')).not.toBeInTheDocument()
      await takeOver()
      expect(sentEntries()).toEqual(['match:1 1 0 opened', 'match:1 1 0 opened'])
    })

    it('sends no entry for a finished match', async () => {
      vi.mocked(getMatch).mockResolvedValue(makeMatch({ status: 'finished', winner_id: 10 }))
      serve({ status: 'finished' })
      renderScoreEntry()
      await screen.findByText('Sieger: Lars')
      switchOn()
      expect(sentEntries()).toEqual([])
    })

    it('opens the next leg only when it is started', async () => {
      const first = { round_type: 'ko', legs_to_win: 2 } as const
      const second = { ...first, current_leg: 2, legs_p1: 1, total_visits: 1 }
      const result = makeVisitResponse({ remaining_after: 0, leg_finished: true, legs_p1: 1 })
      let saved: () => void = () => undefined
      vi.mocked(recordVisit).mockReturnValueOnce(
        new Promise((resolve) => { saved = () => resolve(result) }),
      )
      vi.mocked(getMatch).mockResolvedValue(makeMatch(first))
      serve(first)
      await open([dart(1, 'D20')])
      passLock()
      await click('✓')
      // The event of the own visit is faster than the answer to the request.
      serve(second)
      await emit('score_update', { source: 'laptop', ...result })
      await screen.findByText('Finale — Leg 2')
      await act(async () => saved())
      await screen.findByText('Leg 1 gewonnen: Lars')
      expect(sentEntries()).toEqual(['match:1 1 0 opened'])

      // A correction goes back to the same visit: the backend still has its darts.
      vi.mocked(undoLastVisit).mockResolvedValue({ undone_visit_id: 1, match_id: 1 })
      let loaded: () => void = () => undefined
      vi.mocked(getMatchState).mockReturnValueOnce(
        new Promise((resolve) => { loaded = () => resolve(makeMatchState(first)) }),
      )
      await userEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: /korrigieren/ }),
      )
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      await act(async () => loaded())
      await screen.findByText('Finale — Leg 1')
      expect(sentEntries()).toEqual(['match:1 1 0 opened', 'match:1 1 0 opened'])
      report([dart(1, 'D20')])
      vi.mocked(recordVisit).mockResolvedValue(result)
      serve(second)
      passLock()
      await click('✓')
      await screen.findByRole('dialog')
      await click('Leg 2 starten')
      expect(sentEntries().slice(2)).toEqual(['match:1 2 1 opened'])
    })
  })

  // ---- loading state --------------------------------------------------------------

  it('shows loading indicator initially', () => {
    vi.mocked(getMatch).mockReturnValue(new Promise(() => undefined))
    renderScoreEntry()

    expect(screen.getByText('Lade...')).toBeInTheDocument()
  })

  it('shows error page when match fetch fails', async () => {
    vi.mocked(getMatch).mockRejectedValue(new Error('Match nicht gefunden'))
    renderScoreEntry()

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Match nicht gefunden')
    })
  })

  // ---- referee on the phone --------------------------------------------------------

  describe('with a referee on the phone', () => {
    const REFEREE = { referee_id: 7, referee_name: 'Lena' }
    const serve = (state: Partial<MatchStateResponse>, match: Partial<MatchRead> = {}) => {
      vi.mocked(getMatchState).mockResolvedValue(makeMatchState({ ...REFEREE, ...state }))
      vi.mocked(getMatch).mockResolvedValue(
        makeMatch({
          referee_id: 7,
          ...(state.status !== undefined && { status: state.status }),
          ...match,
        }),
      )
    }
    const visit = (overrides: object = {}) => ({
      source: 'phone',
      player_id: 10,
      total: 60,
      is_bust: false,
      leg_finished: false,
      match_finished: false,
      winner_id: null,
      special_events: [],
      ...overrides,
    })
    const T20 = { label: 'T20', value: 60 }
    const renderWithReferee = async () => {
      renderScoreEntry()
      await screen.findByText('Schiedsrichter: Lena')
    }

    beforeEach(() => serve({}))

    it('replaces the entry with the referee', async () => {
      vi.mocked(getMatchVisits).mockResolvedValue([
        {
          visit_id: 1, player_id: 20, visit_number: 1,
          dart1: 1, dart2: 1, dart3: 1, total: 3, is_bust: false,
        },
      ])
      await renderWithReferee()
      expect(screen.queryByRole('button', { name: 'DEL' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /rückgängig/ })).not.toBeInTheDocument()
    })

    it('shows the darts of the phone with score and checkout', async () => {
      serve({ remaining_p1: 100 })
      await renderWithReferee()
      await emit('darts_pending', { darts: [T20] })
      expect(screen.getByText('T20')).toBeInTheDocument()
      expect(screen.getByText('(40)')).toBeInTheDocument()
      expect(screen.getByText('D20', { selector: '.score-checkout' })).toBeInTheDocument()
      await emit('darts_pending', { darts: [] })
      expect(screen.queryByText('(40)')).not.toBeInTheDocument()
    })

    it('announces a visit once and shows the new score', async () => {
      await renderWithReferee()
      await emit('darts_pending', { darts: [T20] })
      serve({ remaining_p1: 241, current_player_id: 20, total_visits: 1 })
      await emit('score_update', visit())
      expect(await screen.findByText('241')).toBeInTheDocument()
      expect(screen.queryByText('T20')).not.toBeInTheDocument()
      expect(audio.playScore).toHaveBeenCalledTimes(1)
      expect(audio.playScore).toHaveBeenCalledWith(60)
    })

    it('announces a bust', async () => {
      await renderWithReferee()
      await emit('score_update', visit({ is_bust: true, total: 0 }))
      expect(audio.playBust).toHaveBeenCalledTimes(1)
      expect(audio.playScore).not.toHaveBeenCalled()
    })

    it('shows all popups of a visit one after the other', async () => {
      await renderWithReferee()
      await emit(
        'score_update',
        visit({
          special_events: [
            { event_type: 'tripel', bonus_value: 3, count: 1, tournament_count: 4 },
            { event_type: 'tripel_20', bonus_value: 17, count: 1, tournament_count: 2 },
          ],
        }),
      )
      expect(screen.getByText('Tripel')).toBeInTheDocument()
      expect(await screen.findByText('Tripel 20', {}, { timeout: 3000 })).toBeInTheDocument()
    })

    it('does not lose events that arrive together', async () => {
      await renderWithReferee()
      serve({ status: 'finished', remaining_p1: 0 }, { winner_id: 10 })
      await act(async () => {
        const data = visit({ leg_finished: true, match_finished: true, winner_id: 10 })
        onEvent?.({ type: 'score_update', data })
        onEvent?.({ type: 'match_finished', data: { match_id: 1, winner_id: 10 } })
      })
      expect(await screen.findByText('Sieger: Lars')).toBeInTheDocument()
      expect(audio.playWin).toHaveBeenCalledTimes(1)
    })

    it('shows the end of a leg until the phone starts the next one', async () => {
      const final = { round_type: 'ko', legs_to_win: 2 } as const
      serve(final, final)
      await renderWithReferee()
      audio.playGameOn.mockClear()
      serve({ ...final, current_leg: 2, legs_p1: 1, current_player_id: 20 }, final)
      await emit('score_update', visit({ leg_finished: true }))
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByText('Leg 1 gewonnen: Lars')).toBeInTheDocument()
      expect(within(dialog).queryByRole('button', { name: /Leg 2 starten|korrigieren/ })).toBeNull()

      await emit('darts_pending', { darts: [] })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(audio.playGameOn).toHaveBeenCalledTimes(1)
    })

    it('reopens the match after a correction', async () => {
      serve({ status: 'finished' }, { winner_id: 10 })
      renderScoreEntry()
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).queryByRole('button', { name: /korrigieren/ })).toBeNull()
      serve({ remaining_p1: 60 })
      await emit('visit_undone')
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(screen.getByText('60')).toBeInTheDocument()
    })

    it('catches up on a missed correction after reconnecting', async () => {
      serve({ status: 'finished' }, { winner_id: 10 })
      renderScoreEntry()
      await screen.findByRole('dialog')
      serve({ remaining_p1: 60 })
      await emit('match_state', { status: 'in_progress' })
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    })

    it('returns to the entry after taking over', async () => {
      await renderWithReferee()
      await emit('darts_pending', { darts: [T20] })
      vi.mocked(endRefereeRole).mockResolvedValue()
      serve({ referee_id: null, referee_name: null }, { referee_id: null })
      await userEvent.click(screen.getByRole('button', { name: 'Eingabe übernehmen' }))
      expect(endRefereeRole).toHaveBeenCalledWith(1)
      await waitForLoaded()
      expect(screen.getByLabelText('Dart 1: leer')).toBeInTheDocument()
      expect(screen.queryByText('(241)')).not.toBeInTheDocument()
    })

    it('drops half-entered darts of the laptop when somebody volunteers', async () => {
      serve({ referee_id: null, referee_name: null }, { referee_id: null })
      renderScoreEntry()
      await waitForLoaded()
      await userEvent.click(screen.getByRole('button', { name: 'T20' }))
      expect(screen.getByText('(241)')).toBeInTheDocument()
      serve({})
      await emit('referee_update', { ...REFEREE, released_by: null })
      await screen.findByText('Schiedsrichter: Lena')
      await waitFor(() => expect(screen.queryByText('(241)')).not.toBeInTheDocument())

      serve({ referee_id: null, referee_name: null }, { referee_id: null })
      await emit('referee_update', { referee_id: null, referee_name: null, released_by: 'phone' })
      await waitForLoaded()
      expect(screen.queryByText('(241)')).not.toBeInTheDocument()
    })

    it('returns to the overview after "Fertig" on the phone', async () => {
      serve({ status: 'finished' }, { winner_id: 10 })
      renderScoreEntry()
      await screen.findByRole('dialog')
      await emit('referee_update', { referee_id: null, referee_name: null, released_by: 'phone' })
      expect(await screen.findByText('Standings')).toBeInTheDocument()
    })

    it('stays on the result after taking over', async () => {
      serve({ status: 'finished' }, { winner_id: 10 })
      renderScoreEntry()
      const dialog = await screen.findByRole('dialog')
      vi.mocked(endRefereeRole).mockResolvedValue()
      serve({ status: 'finished', referee_id: null, referee_name: null }, { winner_id: 10 })
      await userEvent.click(within(dialog).getByRole('button', { name: 'Eingabe übernehmen' }))
      await emit('referee_update', { referee_id: null, referee_name: null, released_by: 'laptop' })
      expect(await screen.findByRole('button', { name: /korrigieren/ })).toBeInTheDocument()
      expect(screen.queryByText('Standings')).not.toBeInTheDocument()
    })
  })

  describe('song of the winner', () => {
    const won = { leg_finished: true, match_finished: true, winner_id: 10 }
    const fromPhone = { source: 'phone', player_id: 10, total: 60, is_bust: false, special_events: [] }
    const serve = (roundType: MatchRead['round_type'], finished: boolean) => {
      const status = finished ? 'finished' : 'in_progress'
      vi.mocked(getMatch).mockResolvedValue(
        makeMatch({ round_type: roundType, status, winner_id: finished ? 10 : null }),
      )
      vi.mocked(getMatchState).mockResolvedValue(makeMatchState({ round_type: roundType, status }))
    }

    beforeEach(() => {
      vi.mocked(getPlayers).mockResolvedValue([
        { ...makePlayer(10, 'Lars'), music_path: 'Lars.mp3' },
        { ...makePlayer(20, 'Mike'), music_path: 'Mike.mp3' },
      ])
    })

    it('is played after a KO match entered on the main screen', async () => {
      serve('ko', false)
      vi.mocked(recordVisit).mockResolvedValue(makeVisitResponse(won))
      renderScoreEntry()
      await waitForLoaded()
      await userEvent.click(screen.getByRole('button', { name: 'T20' }))
      serve('ko', true)
      await userEvent.click(screen.getByRole('button', { name: '✓' }))
      expect(await screen.findByText('Sieger: Lars')).toBeInTheDocument()
      expect(audio.playWin).toHaveBeenCalledExactlyOnceWith('Lars.mp3')
    })

    it.each([
      ['a KO match', 'ko', won, 'Lars.mp3'],
      ['a KO match won by the opponent', 'ko', { ...won, winner_id: 20 }, 'Mike.mp3'],
      ['a leg of the final', 'ko', { ...won, match_finished: false, winner_id: null }, null],
      ['a match of the Vorrunde', 'vorrunde', won, null],
      ['a Lightning match', 'lightning', won, null],
    ] as const)('phone referee: %s', async (_name, roundType, result, song) => {
      serve(roundType, false)
      renderScoreEntry()
      await waitForLoaded()
      serve(roundType, result.match_finished)
      await emit('score_update', { ...fromPhone, ...result })
      expect(audio.playWin).toHaveBeenCalledExactlyOnceWith(song)
    })

    it('stops when the last visit is corrected on the main screen', async () => {
      serve('ko', true)
      vi.mocked(undoLastVisit).mockResolvedValue({ undone_visit_id: 1, match_id: 1 })
      renderScoreEntry()
      const dialog = await screen.findByRole('dialog')
      expect(audio.playWin).not.toHaveBeenCalled()
      serve('ko', false)
      await userEvent.click(within(dialog).getByRole('button', { name: /korrigieren/ }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(audio.stop).toHaveBeenCalled()
    })

    it.each(['visit_undone', 'match_state'])('stops after a correction (%s)', async (type) => {
      serve('ko', true)
      renderScoreEntry()
      await screen.findByRole('dialog')
      serve('ko', false)
      await emit(type)
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(audio.stop).toHaveBeenCalled()
    })

    it('does not cut off "Game on" when the connection is opened', async () => {
      serve('ko', false)
      renderScoreEntry()
      await waitForLoaded()
      await emit('match_state')
      expect(audio.stop).not.toHaveBeenCalled()
    })
  })

  it('announces an own visit only once', async () => {
    const special = { event_type: 'tripel', bonus_value: 3, count: 1, tournament_count: 1 }
    vi.mocked(recordVisit).mockResolvedValue(makeVisitResponse({ special_events: [special] }))
    renderScoreEntry()
    await waitForLoaded()
    await userEvent.click(screen.getByRole('button', { name: 'T20' }))
    await userEvent.click(screen.getByRole('button', { name: '✓' }))
    await emit('score_update', {
      source: 'laptop', player_id: 10, total: 60, is_bust: false, leg_finished: false,
      match_finished: false, winner_id: null, special_events: [special],
    })
    expect(audio.playScore).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByText('Tripel')).not.toBeInTheDocument(), {
      timeout: 2500,
    })
    // A second popup would follow immediately.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)))
    expect(screen.queryByText('Tripel')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// splitTotal helper tests (unit, no DOM)
// ---------------------------------------------------------------------------

describe('splitTotal helper', () => {
  it.each([
    [0, [0, 0, 0]],
    [26, [26, 0, 0]],
    [60, [60, 0, 0]],
    [61, [60, 1, 0]],
    [120, [60, 60, 0]],
    [121, [60, 60, 1]],
    [180, [60, 60, 60]],
    [140, [60, 60, 20]],
    [100, [60, 40, 0]],
  ])('splitTotal(%i) → %j', (total, expected) => {
    expect(splitTotal(total)).toEqual(expected)
  })

  it.each([0, 26, 60, 61, 120, 121, 180, 140, 100])(
    'splitTotal(%i) sums back to original',
    (total) => {
      const [d1, d2, d3] = splitTotal(total)
      expect(d1 + d2 + d3).toBe(total)
    },
  )

  it.each([0, 26, 60, 61, 120, 121, 180, 140, 100])(
    'splitTotal(%i) all darts are in range 0–60',
    (total) => {
      const darts = splitTotal(total)
      for (const d of darts) {
        expect(d).toBeGreaterThanOrEqual(0)
        expect(d).toBeLessThanOrEqual(60)
      }
    },
  )
})
