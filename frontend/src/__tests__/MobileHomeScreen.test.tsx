import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { getLiveQuickmatch, getMobileMatches } from '../api/client'
import type { MobileLiveMatch, MobileMatchesResponse } from '../api/types'
import { setToken } from '../mobile/mobileAuth'
import HomeScreen from '../mobile/screens/HomeScreen'
import { makeLive } from './liveQuickmatchFixtures'
import { makeRumble } from './rumbleFixtures'

vi.mock('../api/client', () => ({
  getLiveQuickmatch: vi.fn(),
  getMobileMatches: vi.fn(),
}))

const makeMatches = (liveCount: number): MobileMatchesResponse => ({
  tournament_id: 1,
  has_lightning: true,
  live: Array.from(
    { length: liveCount },
    (_, i): MobileLiveMatch => ({
      match_id: i + 1,
      round_type: 'vorrunde',
      player1_id: 1,
      player1_name: 'Lars',
      player2_id: 2,
      player2_name: 'Mike',
      player3_id: null,
      player3_name: null,
      player4_id: null,
      player4_name: null,
      referee_id: null,
      referee_name: null,
      can_referee: false,
    }),
  ),
  upcoming: [],
  completed: [],
  rumble: null,
})

const renderHome = () =>
  render(
    <MemoryRouter initialEntries={['/mobile']}>
      <Routes>
        <Route path="/mobile" element={<HomeScreen />} />
        <Route path="/mobile/spiele" element={<p>Spiele page</p>} />
      </Routes>
    </MemoryRouter>,
  )

describe('Mobile HomeScreen', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(getMobileMatches).mockResolvedValue(makeMatches(0))
    vi.mocked(getLiveQuickmatch).mockResolvedValue({ quickmatch: null })
  })

  it('renders all 6 tiles', async () => {
    renderHome()
    expect(await screen.findByText('Kein Match aktiv')).toBeInTheDocument()
    for (const label of ['Spiele', 'Vorrunde', 'KO-Bracket', 'Statistiken', 'Profil', 'Wetten']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })

  it.each([
    [/^spiele/i, '/mobile/spiele'],
    [/vorrunde/i, '/mobile/vorrunde'],
    [/ko-bracket/i, '/mobile/bracket'],
    [/statistiken/i, '/mobile/statistiken'],
    [/profil/i, '/mobile/profil'],
    [/wetten/i, '/mobile/wetten'],
  ])('tile %s links to %s', async (name, path) => {
    renderHome()
    await screen.findByText('Kein Match aktiv')
    expect(screen.getByRole('link', { name })).toHaveAttribute('href', path)
  })

  it.each([
    [true, 'KO + Nebenrunde'],
    [false, 'KO-Runde'],
  ])('mentions the Nebenrunde only if there is one (%s)', async (has_lightning, text) => {
    vi.mocked(getMobileMatches).mockResolvedValue({ ...makeMatches(0), has_lightning })
    renderHome()
    await screen.findByText('Kein Match aktiv')
    expect(screen.getByRole('link', { name: /ko-bracket/i })).toHaveTextContent(text)
    expect(screen.queryAllByText(/Nebenrunde/)).toHaveLength(has_lightning ? 1 : 0)
  })

  it('shows who is logged in', async () => {
    setToken('token', 4, 'Lars')
    renderHome()
    expect(await screen.findByText('Eingeloggt als Lars')).toBeInTheDocument()
  })

  it('opens the target page on tap', async () => {
    renderHome()
    await userEvent.click(await screen.findByRole('link', { name: /^spiele/i }))
    expect(screen.getByText('Spiele page')).toBeInTheDocument()
  })

  it.each([
    [1, '1 Match aktiv'],
    [2, '2 Matches aktiv'],
  ])('shows the live match count for %i', async (count, text) => {
    vi.mocked(getMobileMatches).mockResolvedValue(makeMatches(count))
    renderHome()
    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('does not claim zero live matches when loading fails', async () => {
    vi.mocked(getMobileMatches).mockRejectedValue(new Error('offline'))
    renderHome()
    expect(await screen.findByText('Live-Stand nicht verfügbar')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^spiele/i })).toBeInTheDocument()
  })

  it.each([
    ['in_progress', '1 Match aktiv'],
    ['pending', 'Kein Match aktiv'],
  ] as const)('counts only a running Rumble as a match (%s)', async (status, text) => {
    vi.mocked(getMobileMatches).mockResolvedValue({
      ...makeMatches(0),
      rumble: { state: makeRumble({ status }), can_referee: false },
    })
    renderHome()
    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it.each([
    [makeLive(), '1 Match aktiv'],
    [makeLive({ status: 'finished' }), 'Kein Match aktiv'],
    [makeLive({ is_open: false }), 'Kein Match aktiv'],
  ])('counts a running quickmatch (%#)', async (quickmatch, text) => {
    vi.mocked(getLiveQuickmatch).mockResolvedValue({ quickmatch })
    renderHome()
    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('does not need the quickmatch', async () => {
    vi.mocked(getLiveQuickmatch).mockRejectedValue(new TypeError('offline'))
    renderHome()
    expect(await screen.findByText('Kein Match aktiv')).toBeInTheDocument()
  })
})
