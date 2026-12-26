import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { getMobileMe } from '../api/client'
import type { MobileProfileResponse } from '../api/types'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import { isLoggedIn, setToken } from '../mobile/mobileAuth'
import ProfilPage from '../mobile/screens/ProfilPage'

vi.mock('../api/client', () => ({ API_BASE: '/api', getMobileMe: vi.fn() }))
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))
vi.mock('../mobile/throwProfile/ThrowProfileSection', () => ({
  default: () => <h2>Spielstärke-Profil</h2>,
}))

const makeProfile = (overrides: Partial<MobileProfileResponse> = {}): MobileProfileResponse => ({
  tournament_id: 1,
  player_id: 4,
  name: 'Lars',
  is_spectator: false,
  photo_url: '/static/Lars.png',
  nickname: 'Nordhornet',
  fun_fact: 'schreibt Protokoll',
  rank: 3,
  ko_standing: null,
  is_rumble_winner: false,
  total_points: 4.7244,
  bonus_points: 430,
  wins: 5,
  losses: 2,
  avg_score: 72.44,
  count_180: 6,
  ...overrides,
})

const renderProfile = () =>
  render(
    <MemoryRouter initialEntries={['/mobile/profil']}>
      <Routes>
        <Route path="/mobile/profil" element={<ProfilPage />} />
        <Route path="/mobile/login" element={<p>Login page</p>} />
      </Routes>
    </MemoryRouter>,
  )

const statValue = (label: string) => screen.getByText(label).nextElementSibling?.textContent

let lastEvent: WsEvent | null

describe('ProfilPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    lastEvent = null
    vi.mocked(useWebSocket).mockImplementation(() => ({ lastEvent, isConnected: true }))
    vi.mocked(getMobileMe).mockResolvedValue(makeProfile())
  })

  it('shows photo, name, nickname and fun fact', async () => {
    renderProfile()
    expect(await screen.findByRole('heading', { name: 'Lars' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Lars' })).toHaveAttribute('src', '/api/static/Lars.png')
    expect(screen.getByText('„Nordhornet“')).toBeInTheDocument()
    expect(screen.getByText('schreibt Protokoll')).toBeInTheDocument()
  })

  it('shows the current standing and the stats', async () => {
    renderProfile()
    expect(await screen.findByText('Platz 3')).toBeInTheDocument()
    expect(screen.getByText('4.72 Punkte in der Vorrunde')).toBeInTheDocument()
    expect(statValue('Siege / Niederlagen')).toBe('5 / 2')
    expect(statValue('Average')).toBe('72.4')
    expect(statValue('180er')).toBe('6')
    expect(statValue('Bonuspunkte')).toBe('430')
  })

  it('shows the KO standing instead of the Vorrunde rank once the KO phase runs', async () => {
    vi.mocked(getMobileMe).mockResolvedValue(makeProfile({ ko_standing: 'Im Halbfinale' }))
    renderProfile()
    expect(await screen.findByText('Im Halbfinale')).toBeInTheDocument()
    expect(screen.getByText('Vorrunde: Platz 3 mit 4.72 Punkten')).toBeInTheDocument()
    expect(screen.queryByText('Platz 3')).not.toBeInTheDocument()
  })

  it('offers the throw profile to players, also without a tournament', async () => {
    vi.mocked(getMobileMe).mockResolvedValue(makeProfile({ tournament_id: null, rank: null }))
    renderProfile()
    expect(await screen.findByRole('heading', { name: 'Spielstärke-Profil' })).toBeInTheDocument()
  })

  it('hides the throw profile from spectators', async () => {
    vi.mocked(getMobileMe).mockResolvedValue(makeProfile({ is_spectator: true, rank: null }))
    renderProfile()
    expect(await screen.findByRole('heading', { name: 'Lars' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Spielstärke-Profil' })).not.toBeInTheDocument()
  })

  it('shows the player without a photo, texts or tournament', async () => {
    vi.mocked(getMobileMe).mockResolvedValue(
      makeProfile({
        name: 'Gast',
        photo_url: null,
        nickname: null,
        fun_fact: null,
        tournament_id: null,
        rank: null,
      }),
    )
    renderProfile()
    expect(await screen.findByRole('heading', { name: 'Gast' })).toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByText(/„|null/)).not.toBeInTheDocument()
    expect(screen.getByText('Zurzeit gibt es kein aktives Turnier.')).toBeInTheDocument()
    expect(screen.queryByText('Average')).not.toBeInTheDocument()
  })

  it('tells spectators that they do not take part', async () => {
    vi.mocked(getMobileMe).mockResolvedValue(makeProfile({ rank: null }))
    renderProfile()
    expect(await screen.findByText('Du spielst in diesem Turnier nicht mit.')).toBeInTheDocument()
    expect(screen.queryByText('Average')).not.toBeInTheDocument()
  })

  it('logs out, even if the profile cannot be loaded', async () => {
    setToken('token', 4, 'Lars')
    vi.mocked(getMobileMe).mockRejectedValue(new Error('Invalid token'))
    renderProfile()
    await screen.findByRole('alert')
    await userEvent.click(screen.getByRole('button', { name: 'Abmelden' }))
    expect(screen.getByText('Login page')).toBeInTheDocument()
    expect(isLoggedIn()).toBe(false)
  })

  it('shows the title of the Rumble winner next to the KO result', async () => {
    vi.mocked(getMobileMe).mockResolvedValue(
      makeProfile({ ko_standing: 'Im Halbfinale verloren', is_rumble_winner: true }),
    )
    renderProfile()
    expect(await screen.findByText('Rumble-Sieger')).toBeInTheDocument()
    expect(screen.getByText('Im Halbfinale verloren')).toBeInTheDocument()
  })
})
