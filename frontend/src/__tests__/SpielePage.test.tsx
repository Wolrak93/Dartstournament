import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { claimReferee, getMatchState, getMobileMatches } from '../api/client'
import type { MatchStateResponse, MobileLiveMatch, MobileMatchesResponse } from '../api/types'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import { setToken } from '../mobile/mobileAuth'
import SpielePage from '../mobile/screens/SpielePage'

vi.mock('../api/client', () => ({
  getMobileMatches: vi.fn(),
  getMatchState: vi.fn(),
  claimReferee: vi.fn(),
}))
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))

const NO_REFEREE = { referee_id: null, referee_name: null, can_referee: false }

const LIVE: MobileLiveMatch = {
  match_id: 5,
  round_type: 'vorrunde',
  player1_id: 1,
  player1_name: 'Lars',
  player2_id: 2,
  player2_name: 'Mike',
  player3_id: null,
  player3_name: null,
  player4_id: null,
  player4_name: null,
  ...NO_REFEREE,
}

const NO_PARTNERS = { player3_name: null, player4_name: null }

const makeMatches = (overrides: Partial<MobileMatchesResponse> = {}): MobileMatchesResponse => ({
  tournament_id: 1,
  live: [LIVE],
  upcoming: [
    { match_id: 6, round_type: 'ko', player1_name: 'Jonas', player2_name: 'Lena', ...NO_PARTNERS, ...NO_REFEREE },
  ],
  completed: [
    { match_id: 3, round_type: 'vorrunde', player1_name: 'Philipp', player2_name: 'Henrik', winner_name: 'Philipp', ...NO_PARTNERS },
    { match_id: 4, round_type: 'lightning', player1_name: 'Jens', player2_name: 'Janni', winner_name: 'Janni', ...NO_PARTNERS },
  ],
  ...overrides,
})

const makeState = (overrides: Partial<MatchStateResponse> = {}): MatchStateResponse => ({
  match_id: 5,
  status: 'in_progress',
  round_type: 'vorrunde',
  starting_player_id: 1,
  current_player_id: 2,
  remaining_p1: 201,
  remaining_p2: 241,
  legs_to_win: 1,
  current_leg: 1,
  legs_p1: 0,
  legs_p2: 0,
  visit_count_p1: 2,
  visit_count_p2: 1,
  visit_count_p3: null,
  visit_count_p4: null,
  avg_p1: 50,
  avg_p2: 60,
  avg_p3: null,
  avg_p4: null,
  last_visit_total: 60,
  single_out_mode: false,
  checkout_suggestion: null,
  checkout_plan: null,
  total_visits: 0,
  betting_closed: true,
  referee_id: null,
  referee_name: null,
  ...overrides,
})

// Latest event per channel, as returned by the mocked useWebSocket.
let events: { match: WsEvent | null; tournament: WsEvent | null }

const page = () => (
  <MemoryRouter initialEntries={['/mobile/spiele']}>
    <Routes>
      <Route path="/mobile/spiele" element={<SpielePage />} />
      <Route path="/mobile/schiedsrichter/5" element={<p>Entry of match 5</p>} />
      <Route path="/mobile/schiedsrichter/6" element={<p>Entry of match 6</p>} />
    </Routes>
  </MemoryRouter>
)

describe('SpielePage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    events = { match: null, tournament: null }
    localStorage.clear()
    setToken('t', 7, 'Lena')
    vi.mocked(useWebSocket).mockImplementation((channel) => ({
      lastEvent: channel === 'rumble' ? null : events[channel],
      isConnected: true,
    }))
    vi.mocked(getMobileMatches).mockResolvedValue(makeMatches())
    vi.mocked(getMatchState).mockResolvedValue(makeState())
  })

  it('shows the live match with remaining scores and who is throwing', async () => {
    render(page())
    const live = await screen.findByRole('region', { name: /live/i })
    expect(await within(live).findByText('201')).toBeInTheDocument()
    expect(within(live).getByText('241')).toBeInTheDocument()
    expect(within(live).getByText('Lars')).toBeInTheDocument()
    expect(within(live).getByText('Mike')).toBeInTheDocument()
    expect(within(live).getByText('Aufnahme 2, Mike am Wurf')).toBeInTheDocument()
    expect(useWebSocket).toHaveBeenCalledWith('match', 5)
  })

  it('refreshes the score when a match event arrives', async () => {
    const { rerender } = render(page())
    await screen.findByText('241')
    vi.mocked(getMatchState).mockResolvedValue(makeState({ remaining_p2: 181, current_player_id: 1 }))
    events.match = { type: 'score_update', data: {} }
    rerender(page())
    expect(await screen.findByText('181')).toBeInTheDocument()
    expect(screen.queryByText('241')).not.toBeInTheDocument()
  })

  it('refreshes the match list when a tournament event arrives', async () => {
    const { rerender } = render(page())
    await screen.findByText('201')
    vi.mocked(getMobileMatches).mockResolvedValue(makeMatches({ live: [] }))
    events.tournament = { type: 'matches_update', data: {} }
    rerender(page())
    expect(await screen.findByText('Gerade läuft kein Match.')).toBeInTheDocument()
    expect(useWebSocket).toHaveBeenCalledWith('tournament', 1)
  })

  it('shows upcoming matches with their round', async () => {
    render(page())
    const upcoming = await screen.findByRole('region', { name: 'Nächste Matches' })
    expect(within(upcoming).getByText('Jonas vs Lena')).toBeInTheDocument()
    expect(within(upcoming).getByText('KO')).toBeInTheDocument()
  })

  it('shows completed matches with their winner, latest first', async () => {
    render(page())
    const completed = await screen.findByRole('region', { name: 'Abgeschlossen' })
    const rows = within(completed).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('Jens vs Janni')
    expect(rows[1]).toHaveTextContent('Philipp vs Henrik')
    expect(within(rows[1]).getByText('Philipp')).toBeInTheDocument()
  })

  it('shows both partners in doubles and counts visits per team', async () => {
    vi.mocked(getMobileMatches).mockResolvedValue(
      makeMatches({
        live: [{ ...LIVE, player3_id: 3, player3_name: 'Jens', player4_id: 4, player4_name: 'Lena' }],
        upcoming: [],
        completed: [],
      }),
    )
    vi.mocked(getMatchState).mockResolvedValue(
      makeState({ current_player_id: 4, visit_count_p1: 1, visit_count_p2: 1, visit_count_p3: 1, visit_count_p4: 0 }),
    )
    render(page())
    expect(await screen.findByText('Lars & Jens')).toBeInTheDocument()
    expect(screen.getByText('Mike & Lena')).toBeInTheDocument()
    expect(await screen.findByText('Aufnahme 2, Lena am Wurf')).toBeInTheDocument()
  })

  it('explains when there is no tournament and opens no connection', async () => {
    vi.mocked(getMobileMatches).mockResolvedValue({ tournament_id: null, live: [], upcoming: [], completed: [] })
    render(page())
    expect(await screen.findByText('Zurzeit gibt es kein aktives Turnier.')).toBeInTheDocument()
    expect(useWebSocket).not.toHaveBeenCalled()
  })

  it('offers a retry when loading fails', async () => {
    vi.mocked(getMobileMatches).mockRejectedValueOnce(new Error('offline'))
    render(page())
    expect(await screen.findByRole('alert')).toHaveTextContent('Spiele konnten nicht geladen werden.')
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByText('Jonas vs Lena')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('shows the leg score of the final', async () => {
    vi.mocked(getMobileMatches).mockResolvedValue(
      makeMatches({ live: [{ ...LIVE, round_type: 'ko' }] }),
    )
    vi.mocked(getMatchState).mockResolvedValue(
      makeState({ round_type: 'ko', legs_to_win: 2, current_leg: 2, legs_p1: 1 }),
    )
    render(page())
    expect(await screen.findByText('Finale, Leg 2')).toBeInTheDocument()
    expect(screen.getByText('Legs 1 : 0')).toBeInTheDocument()
  })

  describe('referee', () => {
    const UPCOMING = makeMatches().upcoming[0]
    const VOLUNTEER = { name: 'Ich bin Schiedsrichter' }

    it('offers the role for live and upcoming matches', async () => {
      vi.mocked(getMobileMatches).mockResolvedValue(
        makeMatches({
          live: [{ ...LIVE, can_referee: true }],
          upcoming: [{ ...UPCOMING, can_referee: true }],
        }),
      )
      render(page())
      expect(await screen.findAllByRole('button', VOLUNTEER)).toHaveLength(2)
    })

    it('does not offer it to guests and players of the match', async () => {
      render(page())
      await screen.findByText('Jonas vs Lena')
      expect(screen.queryByRole('button', VOLUNTEER)).not.toBeInTheDocument()
    })

    it('opens the entry after volunteering', async () => {
      vi.mocked(getMobileMatches).mockResolvedValue(
        makeMatches({ upcoming: [{ ...UPCOMING, can_referee: true }] }),
      )
      vi.mocked(claimReferee).mockResolvedValue()
      render(page())
      await userEvent.click(await screen.findByRole('button', VOLUNTEER))
      expect(claimReferee).toHaveBeenCalledWith(6)
      expect(await screen.findByText('Entry of match 6')).toBeInTheDocument()
    })

    it('shows who was faster', async () => {
      vi.mocked(getMobileMatches)
        .mockResolvedValueOnce(makeMatches({ upcoming: [{ ...UPCOMING, can_referee: true }] }))
        .mockResolvedValue(
          makeMatches({ upcoming: [{ ...UPCOMING, referee_id: 2, referee_name: 'Mike' }] }),
        )
      vi.mocked(claimReferee).mockRejectedValue(new Error('Mike ist schon Schiedsrichter.'))
      render(page())
      await userEvent.click(await screen.findByRole('button', VOLUNTEER))
      expect(await screen.findByRole('alert')).toHaveTextContent('Mike ist schon Schiedsrichter.')
      expect(await screen.findByText('Schiedsrichter: Mike')).toBeInTheDocument()
      expect(screen.queryByRole('button', VOLUNTEER)).not.toBeInTheDocument()
    })

    it('lets Joachim take over', async () => {
      vi.mocked(getMobileMatches).mockResolvedValue(
        makeMatches({
          live: [{ ...LIVE, referee_id: 2, referee_name: 'Mike', can_referee: true }],
        }),
      )
      vi.mocked(claimReferee).mockResolvedValue()
      render(page())
      await userEvent.click(await screen.findByRole('button', { name: 'Übernehmen' }))
      expect(await screen.findByText('Entry of match 5')).toBeInTheDocument()
    })

    it('links the own match to the entry', async () => {
      vi.mocked(getMobileMatches).mockResolvedValue(
        makeMatches({ live: [{ ...LIVE, referee_id: 7, referee_name: 'Lena' }] }),
      )
      render(page())
      await userEvent.click(await screen.findByRole('link', { name: 'Zur Eingabe' }))
      expect(screen.getByText('Entry of match 5')).toBeInTheDocument()
    })
  })
})
