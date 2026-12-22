import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { getMobileStandings } from '../api/client'
import type { MobileStandingEntry, MobileStandingsResponse } from '../api/types'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import VorrundeSeite from '../mobile/screens/VorrundeSeite'

vi.mock('../api/client', () => ({ getMobileStandings: vi.fn() }))
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))

const makeEntry = (rank: number, overrides: Partial<MobileStandingEntry> = {}): MobileStandingEntry => ({
  rank,
  player_id: rank,
  name: `Player ${rank}`,
  wins: 1,
  losses: 2,
  avg_score: 40,
  reg_points: 1,
  total_points: 1.4,
  bonus_points: 10,
  ko_qualified: rank <= 8,
  ...overrides,
})

const makeStandings = (first: Partial<MobileStandingEntry> = {}): MobileStandingsResponse => ({
  tournament_id: 1,
  phase: 'vorrunde',
  entries: Array.from({ length: 9 }, (_, i) => makeEntry(i + 1, i === 0 ? first : {})),
})

let lastEvent: WsEvent | null

describe('VorrundeSeite', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    lastEvent = null
    vi.mocked(useWebSocket).mockImplementation(() => ({ lastEvent, isConnected: true }))
    vi.mocked(getMobileStandings).mockResolvedValue(
      makeStandings({ name: 'Lars', wins: 4, losses: 1, avg_score: 72.44, total_points: 4.7244, bonus_points: 430 }),
    )
  })

  it('shows all values of a player', async () => {
    render(<VorrundeSeite />)
    const row = await screen.findByRole('row', { name: /lars/i })
    const cells = within(row).getAllByRole('cell').map((cell) => cell.textContent)
    expect(cells).toEqual(['1', 'Lars', '4/1', '72.4', '4.72', '430'])
  })

  it('marks ranks 1-6 and 7-8 differently and leaves the rest unmarked', async () => {
    render(<VorrundeSeite />)
    await screen.findByText('Lars')
    const rows = screen.getAllByRole('row').slice(1)
    rows.slice(0, 6).forEach((row) => expect(row).toHaveClass('vorrunde-row--points'))
    rows.slice(6, 8).forEach((row) => expect(row).toHaveClass('vorrunde-row--bonus'))
    expect(rows[8]).not.toHaveClass('vorrunde-row--points')
    expect(rows[8]).not.toHaveClass('vorrunde-row--bonus')
    expect(screen.getByText('Platz 1–6: im KO über Punkte')).toBeInTheDocument()
    expect(screen.getByText('Platz 7–8: im KO über Bonus')).toBeInTheDocument()
  })

  it('refreshes when a tournament event arrives', async () => {
    const { rerender } = render(<VorrundeSeite />)
    await screen.findByText('Lars')
    vi.mocked(getMobileStandings).mockResolvedValue(makeStandings({ name: 'Mike' }))
    lastEvent = { type: 'standings_update', data: {} }
    rerender(<VorrundeSeite />)
    expect(await screen.findByText('Mike')).toBeInTheDocument()
  })
})
