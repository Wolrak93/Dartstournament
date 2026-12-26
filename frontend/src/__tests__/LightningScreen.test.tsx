import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LightningScreen from '../screens/LightningScreen'
import type { LightningMatchRead, Player } from '../api/types'

let hasLightning = true
vi.mock('../contexts/TournamentContext', () => ({
  useTournament: () => ({ tournamentId: 1, hasLightning }),
}))
vi.mock('../api/client', () => ({
  playerPhotoUrl: (path: string) => path,
  getPlayers: vi.fn(),
  getLightning: vi.fn(),
}))
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))

import { getLightning, getPlayers } from '../api/client'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'

const PLAYERS: Player[] = ['Lars', 'Mike', 'Henrik', 'Jonas'].map((name, i) => ({
  id: i + 1,
  name,
  photo_path: null,
  music_path: null,
  championship_count: 0,
  nickname: null, fun_fact: null, best_performance: null, has_pin: true, is_spectator: false,
}))

const running: LightningMatchRead = {
  match_id: 10,
  round_number: 1,
  player1_id: 1,
  player2_id: 2,
  status: 'in_progress',
  winner_id: null,
}
const next: LightningMatchRead = {
  match_id: 11,
  round_number: 2,
  player1_id: 3,
  player2_id: 4,
  status: 'pending',
  winner_id: null,
}

// A new element each time, otherwise React skips the update.
const page = () => (
  <MemoryRouter>
    <LightningScreen />
  </MemoryRouter>
)
const receive = (lastEvent: WsEvent | null) =>
  vi.mocked(useWebSocket).mockReturnValue({ lastEvent, isConnected: true })

describe('LightningScreen', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    hasLightning = true
    receive(null)
    vi.mocked(getPlayers).mockResolvedValue(PLAYERS)
  })

  it('groups the matches by round', async () => {
    vi.mocked(getLightning).mockResolvedValue({ matches: [running, next] })
    render(page())
    const first = within((await screen.findByText('KO-Runde 1')).parentElement as HTMLElement)
    const second = within(screen.getByText('KO-Runde 2').parentElement as HTMLElement)
    expect(await first.findByText('Lars')).toBeInTheDocument()
    expect(first.getByText('Läuft')).toBeInTheDocument()
    expect(second.getByText('Jonas')).toBeInTheDocument()
    expect(second.getByText('Ausstehend')).toBeInTheDocument()
    expect(screen.queryByText(/Sieger/)).not.toBeInTheDocument()
  })

  it('shows the winner as soon as the match is finished', async () => {
    vi.mocked(getLightning).mockResolvedValue({ matches: [running] })
    const { rerender } = render(page())
    await screen.findByText('Läuft')

    vi.mocked(getLightning).mockResolvedValue({
      matches: [{ ...running, status: 'finished', winner_id: 2 }],
    })
    receive({ type: 'standings_update', data: {} })
    rerender(page())
    expect(await screen.findByText('Sieger: Mike')).toBeInTheDocument()
  })

  it('does not announce matches in a tournament without a Lightning Round', async () => {
    hasLightning = false
    vi.mocked(getLightning).mockResolvedValue({ matches: [] })
    render(page())
    expect(await screen.findByText(/ohne Lightning Round gespielt/)).toBeInTheDocument()
    expect(screen.queryByText(/beginnt, wenn/)).not.toBeInTheDocument()
  })

  it('explains when the first matches appear', async () => {
    vi.mocked(getLightning).mockResolvedValue({ matches: [] })
    render(page())
    expect(await screen.findByText(/beginnt, wenn/)).toBeInTheDocument()
  })
})
