import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { getMobileStats } from '../api/client'
import type { MobilePlayerStats, MobileStatsResponse } from '../api/types'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import StatisticsPage from '../mobile/screens/StatisticsPage'

vi.mock('../api/client', () => ({ getMobileStats: vi.fn() }))
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))

const makePlayer = (
  id: number,
  name: string,
  avg: number,
  events: Record<string, number> = {},
): MobilePlayerStats => ({
  player_id: id,
  name,
  avg_score: avg,
  wins: 1,
  losses: 1,
  bonus_points: 0,
  event_counts: events,
})

const makeStats = (): MobileStatsResponse => ({
  tournament_id: 1,
  players: [
    makePlayer(1, 'Lars', 80, { '180_geworfen': 2, tripel_20: 5, kack_rest: 1 }),
    makePlayer(2, 'Mike', 40, { '180_geworfen': 1, bounce: 3 }),
    makePlayer(3, 'Lena', 0),
  ],
  totals: { '180_geworfen': 3, tripel_20: 5, kack_rest: 1, bounce: 3 },
})

/** Value shown for an event, e.g. in <dt>180er</dt><dd>3</dd>. */
const eventCount = (label: string) => screen.getByText(label).nextElementSibling?.textContent

const averages = () =>
  within(screen.getByRole('list', { name: 'Top Averages' })).getAllByRole('listitem')

let lastEvent: WsEvent | null

describe('StatisticsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    lastEvent = null
    vi.mocked(useWebSocket).mockImplementation(() => ({ lastEvent, isConnected: true }))
    vi.mocked(getMobileStats).mockResolvedValue(makeStats())
  })

  it('ranks all players by average with bars relative to the best one', async () => {
    render(<StatisticsPage />)
    await screen.findByRole('list', { name: 'Top Averages' })
    expect(averages().map((row) => row.textContent)).toEqual(['Lars80.0', 'Mike40.0', 'Lena0.0'])
    const widths = averages().map(
      (row) => row.querySelector<HTMLElement>('.stats-bar')?.style.width,
    )
    expect(widths).toEqual(['100%', '50%', '0%'])
  })

  it('shows the event totals of all players by default', async () => {
    render(<StatisticsPage />)
    expect(await screen.findByRole('combobox', { name: 'Spieler' })).toHaveDisplayValue('Alle Spieler')
    expect(eventCount('180er')).toBe('3')
    expect(eventCount('Tripel 20')).toBe('5')
    expect(eventCount('Bounce')).toBe('3')
    expect(eventCount('Bulls Eye')).toBe('0')
  })

  it('lists the other events only if they happened', async () => {
    render(<StatisticsPage />)
    await screen.findByRole('combobox')
    expect(eventCount('Kack-Rest')).toBe('1')
    expect(screen.queryByText('Shanghai')).not.toBeInTheDocument()
  })

  it('shows the events of the selected player and highlights the bar', async () => {
    render(<StatisticsPage />)
    await userEvent.selectOptions(await screen.findByRole('combobox'), 'Mike')
    expect(eventCount('180er')).toBe('1')
    expect(eventCount('Tripel 20')).toBe('0')
    expect(screen.queryByText('Kack-Rest')).not.toBeInTheDocument()
    expect(averages()).toHaveLength(3)
    expect(averages().map((row) => row.getAttribute('aria-current'))).toEqual([null, 'true', null])
  })

  it('works before the first throw', async () => {
    vi.mocked(getMobileStats).mockResolvedValue({
      tournament_id: 1,
      players: [makePlayer(1, 'Lars', 0)],
      totals: {},
    })
    render(<StatisticsPage />)
    await screen.findByRole('list', { name: 'Top Averages' })
    expect(averages()[0].querySelector<HTMLElement>('.stats-bar')?.style.width).toBe('0%')
    expect(eventCount('180er')).toBe('0')
  })

  it('keeps the selected player when new data arrives', async () => {
    const { rerender } = render(<StatisticsPage />)
    await userEvent.selectOptions(await screen.findByRole('combobox'), 'Mike')
    const next = makeStats()
    next.players[1].event_counts['180_geworfen'] = 7
    vi.mocked(getMobileStats).mockResolvedValue(next)
    lastEvent = { type: 'standings_update', data: {} }
    rerender(<StatisticsPage />)
    expect(await screen.findByText('7')).toBeInTheDocument()
    expect(screen.getByRole('combobox')).toHaveDisplayValue('Mike')
  })
})
