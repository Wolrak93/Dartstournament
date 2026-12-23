import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { getBetting } from '../api/client'
import BettingScreen from '../screens/BettingScreen'
import { makeOverview } from './bettingFixtures'

vi.mock('../api/client', () => ({ getBetting: vi.fn() }))
vi.mock('../hooks/useWebSocket', () => ({
  useWebSocket: () => ({ lastEvent: null, isConnected: true }),
}))

let tournamentId: number | null
vi.mock('../contexts/TournamentContext', () => ({ useTournament: () => ({ tournamentId }) }))

const renderScreen = () =>
  render(
    <MemoryRouter>
      <BettingScreen />
    </MemoryRouter>,
  )

describe('BettingScreen', () => {
  beforeEach(() => {
    tournamentId = 1
    vi.mocked(getBetting).mockResolvedValue(makeOverview())
  })

  it('shows the leaderboard', async () => {
    renderScreen()
    expect(await screen.findByText('Lena')).toBeInTheDocument()
    expect(screen.getByText('1.142,50 ¥$')).toBeInTheDocument()
    expect(screen.getAllByText('Gast')).toHaveLength(2)
  })

  it('asks for a tournament if none is selected', () => {
    tournamentId = null
    renderScreen()
    expect(screen.getByText(/kein aktives turnier/i)).toBeInTheDocument()
  })
})
