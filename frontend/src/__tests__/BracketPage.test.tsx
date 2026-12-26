import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { getMobileBracket } from '../api/client'
import type { MobileBracketMatch, MobileBracketResponse } from '../api/types'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import BracketPage from '../mobile/screens/BracketPage'
import { makeFinishedRumble, makeFinishRumble } from './rumbleFixtures'

vi.mock('../api/client', () => ({ getMobileBracket: vi.fn(), getRumbleState: vi.fn() }))
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))

const OPEN_SLOT: MobileBracketMatch = {
  match_id: null,
  player1_name: null,
  player2_name: null,
  winner_name: null,
  is_completed: false,
  legs_p1: null,
  legs_p2: null,
}

const NO_LEGS = { legs_p1: null, legs_p2: null }

const makeBracket = (overrides: Partial<MobileBracketResponse> = {}): MobileBracketResponse => ({
  tournament_id: 1,
  has_lightning: true,
  ko_rounds: [
    {
      label: 'Viertelfinale',
      matches: [
        { match_id: 10, player1_name: 'Lars', player2_name: 'Jonas', winner_name: 'Jonas', is_completed: true, ...NO_LEGS },
        { match_id: 11, player1_name: 'Mike', player2_name: 'Henrik', winner_name: null, is_completed: false, ...NO_LEGS },
      ],
    },
    { label: 'Finale', matches: [OPEN_SLOT] },
  ],
  nebenrunde: [
    { match_id: 20, round_number: 1, player1_name: 'Janni', player2_name: 'Elina', winner_name: 'Elina', is_completed: true },
    { match_id: 21, round_number: 2, player1_name: 'Lena', player2_name: 'Janni', winner_name: null, is_completed: false },
  ],
  rumble: null,
  ...overrides,
})

let lastEvent: WsEvent | null

describe('BracketPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    lastEvent = null
    vi.mocked(useWebSocket).mockImplementation(() => ({ lastEvent, isConnected: true }))
    vi.mocked(getMobileBracket).mockResolvedValue(makeBracket())
  })

  it('shows the KO rounds first and marks only the winner', async () => {
    render(<BracketPage />)
    const quarterFinals = await screen.findByRole('region', { name: 'Viertelfinale' })
    expect(screen.getByRole('tab', { name: 'KO' })).toHaveAttribute('aria-selected', 'true')
    const [finished, open] = within(quarterFinals).getAllByRole('listitem')
    expect(within(finished).getByText('Lars')).toBeInTheDocument()
    expect(within(finished).getAllByRole('img', { name: 'Sieger' })).toHaveLength(1)
    expect(within(finished).getByRole('img', { name: 'Sieger' }).parentElement).toHaveTextContent('Jonas')
    expect(within(open).queryByRole('img', { name: 'Sieger' })).not.toBeInTheDocument()
  })

  it('shows the leg score of the final', async () => {
    const final: MobileBracketMatch = {
      match_id: 30, player1_name: 'Lars', player2_name: 'Mike', winner_name: 'Mike', is_completed: true, legs_p1: 1, legs_p2: 2,
    }
    vi.mocked(getMobileBracket).mockResolvedValue(
      makeBracket({ ko_rounds: [{ label: 'Finale', matches: [final] }] }),
    )
    render(<BracketPage />)
    const section = await screen.findByRole('region', { name: 'Finale' })
    expect(within(section).getByText('1 : 2')).toBeInTheDocument()
  })

  it('shows undecided players as question marks', async () => {
    render(<BracketPage />)
    const final = await screen.findByRole('region', { name: 'Finale' })
    expect(within(final).getAllByText('?')).toHaveLength(2)
  })

  it('switches to the Nebenrunde grouped by round', async () => {
    render(<BracketPage />)
    await userEvent.click(await screen.findByRole('tab', { name: 'Nebenrunde' }))
    expect(screen.queryByRole('region', { name: 'Viertelfinale' })).not.toBeInTheDocument()
    const round1 = screen.getByRole('region', { name: 'Runde 1' })
    expect(within(round1).getByRole('img', { name: 'Sieger' }).parentElement).toHaveTextContent('Elina')
    expect(within(screen.getByRole('region', { name: 'Runde 2' })).getByText('Lena')).toBeInTheDocument()
  })

  it('explains empty tabs before the KO phase', async () => {
    vi.mocked(getMobileBracket).mockResolvedValue(makeBracket({ ko_rounds: [], nebenrunde: [] }))
    render(<BracketPage />)
    expect(await screen.findByText('Das KO-Bracket beginnt nach der Vorrunde.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Nebenrunde' }))
    expect(screen.getByText('Die Nebenrunde beginnt nach der Vorrunde.')).toBeInTheDocument()
  })

  it('shows the KO rounds without tabs if there is no Lightning Round', async () => {
    const { rerender } = render(<BracketPage />)
    await userEvent.click(await screen.findByRole('tab', { name: 'Nebenrunde' }))

    // The main screen opens a tournament without a Lightning Round.
    vi.mocked(getMobileBracket).mockResolvedValue(
      makeBracket({ has_lightning: false, nebenrunde: [] }),
    )
    lastEvent = { type: 'active_tournament_changed', data: {} }
    rerender(<BracketPage />)
    expect(await screen.findByRole('region', { name: 'Viertelfinale' })).toBeInTheDocument()
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
    expect(screen.queryByText(/Nebenrunde/)).not.toBeInTheDocument()
  })

  it('refreshes on any tournament event, because a finished KO match sends standings_update', async () => {
    const { rerender } = render(<BracketPage />)
    await screen.findByText('Mike')
    vi.mocked(getMobileBracket).mockResolvedValue(
      makeBracket({
        ko_rounds: [
          { label: 'Viertelfinale', matches: [{ match_id: 11, player1_name: 'Mike', player2_name: 'Henrik', winner_name: 'Henrik', is_completed: true, ...NO_LEGS }] },
        ],
      }),
    )
    lastEvent = { type: 'standings_update', data: {} }
    rerender(<BracketPage />)
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'Sieger' }).parentElement).toHaveTextContent('Henrik'),
    )
  })

  it('shows the Rumble between semi-finals and final', async () => {
    const [quarterFinals, final] = makeBracket().ko_rounds
    vi.mocked(getMobileBracket).mockResolvedValue(
      makeBracket({
        ko_rounds: [quarterFinals, { label: 'Halbfinale', matches: [OPEN_SLOT] }, final],
        rumble: makeFinishRumble(),
      }),
    )
    render(<BracketPage />)
    const rumble = await screen.findByRole('region', { name: 'Rumble' })
    expect(within(rumble).getByText('4 noch dabei · Hürde 60')).toBeInTheDocument()
    expect(within(rumble).getByText('Rest 40')).toBeInTheDocument()
    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
      'Viertelfinale',
      'Halbfinale',
      'Rumble',
      'Finale',
    ])
  })

  it('names the winner of the Rumble', async () => {
    vi.mocked(getMobileBracket).mockResolvedValue(makeBracket({ rumble: makeFinishedRumble() }))
    render(<BracketPage />)
    expect(await screen.findByText('Rumble-Sieger: Cem')).toBeInTheDocument()
  })
})
