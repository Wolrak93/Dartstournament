import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import NextMatchesPanel from '../components/NextMatchesPanel'
import type { MatchRead, RumbleState } from '../api/types'

vi.mock('../api/client', () => ({
  getBetting: vi.fn(),
  getNextMatches: vi.fn(),
  getRumble: vi.fn(),
  playerPhotoUrl: (path: string) => `http://localhost:8000/static/${path}`,
}))

import { getBetting, getNextMatches, getRumble } from '../api/client'
import {
  makeBettingMatch,
  makeBettingRumble,
  makeClosedMatch,
  makeClosedRumble,
  makeOverview,
} from './bettingFixtures'
import { makeFinishedRumble, makeRumble } from './rumbleFixtures'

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

function renderPanel(
  matches: MatchRead[],
  overview = makeOverview(),
  rumble: RumbleState | null = null,
) {
  vi.mocked(getRumble).mockResolvedValue(rumble)
  vi.mocked(getBetting).mockResolvedValue(overview)
  vi.mocked(getNextMatches).mockResolvedValue(matches)
  return render(
    <MemoryRouter>
      <NextMatchesPanel tournamentId={1} playerMap={{}} lastWsEvent={null} />
    </MemoryRouter>,
  )
}

describe('NextMatchesPanel — labels', () => {
  it('tells the final apart from the third-place match', async () => {
    renderPanel([
      makeMatch({ id: 7, round_type: 'ko', round_number: 3 }),
      makeMatch({ id: 8, round_type: 'ko', round_number: 3, legs_to_win: 2 }),
    ])
    expect(await screen.findByText('Finale')).toBeInTheDocument()
    expect(screen.getByText('Spiel um Platz 3')).toBeInTheDocument()
  })
})

describe('NextMatchesPanel — matchLink routing', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('links a pending KO match to /walkon/:id', async () => {
    renderPanel([makeMatch({ id: 5, round_type: 'ko', status: 'pending' })])

    const link = await screen.findByRole('link', { name: /starten/i })
    expect(link).toHaveAttribute('href', '/walkon/5')
  })

  it('links a pending lightning match to /walkon/:id', async () => {
    renderPanel([makeMatch({ id: 6, round_type: 'lightning', status: 'pending' })])

    const link = await screen.findByRole('link', { name: /starten/i })
    expect(link).toHaveAttribute('href', '/walkon/6')
  })

  it('links a pending vorrunde match to /bull-throw/:id', async () => {
    renderPanel([makeMatch({ id: 7, round_type: 'vorrunde', status: 'pending' })])

    const link = await screen.findByRole('link', { name: /starten/i })
    expect(link).toHaveAttribute('href', '/bull-throw/7')
  })

  it('links a bull_throw KO match to /bull-throw/:id (walk-on already done)', async () => {
    renderPanel([makeMatch({ id: 8, round_type: 'ko', status: 'bull_throw' })])

    const link = await screen.findByRole('link', { name: /starten/i })
    expect(link).toHaveAttribute('href', '/bull-throw/8')
  })

  it('links an in_progress match to /score/:id', async () => {
    renderPanel([makeMatch({ id: 3, status: 'in_progress' })])

    const link = await screen.findByRole('link', { name: /fortsetzen/i })
    expect(link).toHaveAttribute('href', '/score/3')
  })
})

describe('NextMatchesPanel — Rumble', () => {
  const final = makeMatch({ id: 8, round_type: 'ko', round_number: 3, legs_to_win: 2 })
  const lightning = makeMatch({ id: 6, round_type: 'lightning', round_number: 2 })
  const labels = () => screen.getAllByTestId('nm-round-label').map((el) => el.textContent)

  it('lists the Rumble before the final', async () => {
    renderPanel([lightning, final], makeOverview(), makeRumble({ status: 'pending' }))
    expect(await screen.findByText('4 Spieler')).toBeInTheDocument()
    expect(labels()).toEqual(['Lightning · Runde 2', 'Rumble', 'Finale'])
    expect(screen.getAllByRole('link', { name: 'Starten' })[1]).toHaveAttribute('href', '/rumble/1')
  })

  it('goes on with a running Rumble, also without other matches', async () => {
    renderPanel([], makeOverview(), makeRumble())
    const link = await screen.findByRole('link', { name: 'Fortsetzen' })
    expect(link).toHaveAttribute('href', '/rumble/1')
  })

  it('leaves out a finished Rumble', async () => {
    renderPanel([final], makeOverview(), makeFinishedRumble())
    expect(await screen.findByText('Finale')).toBeInTheDocument()
    expect(labels()).toEqual(['Finale'])
  })
})

describe('NextMatchesPanel — betting', () => {
  it('shows the pot of open matches only', async () => {
    renderPanel(
      [makeMatch({ id: 1 }), makeMatch({ id: 2 }), makeMatch({ id: 3 })],
      makeOverview({
        matches: [
          makeBettingMatch({ match_id: 1, pot: 95, bet_count: 1 }),
          makeBettingMatch({ match_id: 2, pot: 130, bet_count: 3 }),
          makeClosedMatch({ match_id: 3 }),
        ],
      }),
    )
    expect(await screen.findByText('Topf 95 ¥$ · 1 Wette')).toBeInTheDocument()
    expect(screen.getByText('Topf 130 ¥$ · 3 Wetten')).toBeInTheDocument()
    expect(screen.queryByText(/Topf 170/)).not.toBeInTheDocument()
  })

  it('shows the pot next to the Rumble until it starts', async () => {
    const open = makeOverview({ rumble: makeBettingRumble({ pot: 450, bet_count: 1 }) })
    const { unmount } = renderPanel([], open, makeRumble({ status: 'pending' }))
    expect(await screen.findByText('Topf 450 ¥$ · 1 Wette')).toBeInTheDocument()
    unmount()

    renderPanel([], makeOverview({ rumble: makeClosedRumble() }), makeRumble())
    expect(await screen.findByRole('link', { name: 'Fortsetzen' })).toBeInTheDocument()
    expect(screen.queryByText(/Topf/)).not.toBeInTheDocument()
  })
})
