import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { getBetting } from '../api/client'
import CertificatesScreen from '../screens/CertificatesScreen'
import { makeOverview } from './bettingFixtures'

vi.mock('../api/client', () => ({ getBetting: vi.fn() }))

let tournamentId: number | null
vi.mock('../contexts/TournamentContext', () => ({ useTournament: () => ({ tournamentId }) }))

const renderScreen = () =>
  render(
    <MemoryRouter>
      <CertificatesScreen />
    </MemoryRouter>,
  )

describe('CertificatesScreen', () => {
  beforeEach(() => {
    tournamentId = 1
    vi.mocked(getBetting).mockResolvedValue(makeOverview({ is_finished: true }))
  })

  it('creates one certificate for each of the top 3', async () => {
    renderScreen()
    const pages = await screen.findAllByRole('article')
    expect(pages).toHaveLength(3)
    expect(within(pages[0]).getByText('Lena')).toBeInTheDocument()
    expect(within(pages[0]).getByText('1. Platz der ¥$-Rangliste')).toBeInTheDocument()
    expect(within(pages[0]).getByText('1.142,50 ¥$')).toBeInTheDocument()
    expect(within(pages[0]).getByText('Backsberger Open 2027')).toBeInTheDocument()
    expect(screen.queryByText('Ben')).not.toBeInTheDocument()
  })

  it('includes everybody who shares a rank', async () => {
    const [first, second, third, fourth] = makeOverview().leaderboard
    vi.mocked(getBetting).mockResolvedValue(
      makeOverview({
        is_finished: true,
        tournament_name: null,
        leaderboard: [first, second, third, { ...fourth, rank: 3, total: 1020 }],
      }),
    )
    renderScreen()
    expect(await screen.findAllByRole('article')).toHaveLength(4)
    expect(screen.getAllByText('Backsberger Open')).toHaveLength(4)
  })

  it('opens the print dialog', async () => {
    const print = vi.fn()
    vi.stubGlobal('print', print)
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Drucken' }))
    expect(print).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })

  it('has nothing to print while the tournament is running', async () => {
    vi.mocked(getBetting).mockResolvedValue(makeOverview())
    renderScreen()
    expect(await screen.findByText(/erst nach dem turnier/i)).toBeInTheDocument()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
  })

  it('asks for a tournament if none is selected', () => {
    tournamentId = null
    renderScreen()
    expect(screen.getByText(/kein turnier ausgewählt/i)).toBeInTheDocument()
    expect(screen.queryByText(/erst nach dem turnier/i)).not.toBeInTheDocument()
  })
})
