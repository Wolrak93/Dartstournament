import { act, render, screen } from '@testing-library/react'
import type { ComponentType } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import BracketScreen from '../screens/BracketScreen'
import LightningScreen from '../screens/LightningScreen'
import NextMatchesScreen from '../screens/NextMatchesScreen'
import StandingsScreen from '../screens/StandingsScreen'

vi.mock('../contexts/TournamentContext', () => ({ useTournament: () => ({ tournamentId: 1 }) }))
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))
// The data does not matter here: every request stays unanswered.
vi.mock('../api/client', () => {
  const pending = () => new Promise(() => {})
  return {
    playerPhotoUrl: (path: string) => path,
    getBetting: pending,
    getKOBracket: pending,
    getLightning: pending,
    getNextMatches: pending,
    getPlayers: pending,
    getRumble: pending,
    getStandings: pending,
    getTournamentById: pending,
    startKOPhase: pending,
    startNextKORound: pending,
    triggerNextRound: pending,
  }
})

let onEvent: ((event: WsEvent) => void) | undefined

const SCREENS: [string, ComponentType][] = [
  ['standings', StandingsScreen],
  ['next matches', NextMatchesScreen],
  ['bracket', BracketScreen],
  ['Lightning Round', LightningScreen],
]

describe('opening a refereed match', () => {
  beforeEach(() => {
    vi.mocked(useWebSocket).mockImplementation((channel, id, callback) => {
      if (channel === 'tournament' && id === 1) onEvent = callback
      return { lastEvent: null, isConnected: true }
    })
  })

  function renderOverview(Screen: ComponentType) {
    render(
      <MemoryRouter initialEntries={['/overview']}>
        <Routes>
          <Route path="/overview" element={<Screen />} />
          <Route path="/rumble/1" element={<p>Rumble</p>} />
          <Route path="/bull-throw/5" element={<p>Bull throw of match 5</p>} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it.each(SCREENS)('leaves the %s screen after the bull throw on a phone', (_name, Screen) => {
    renderOverview(Screen)
    act(() => onEvent?.({ type: 'referee_update', data: { tournament_id: 1, match_id: 5 } }))
    expect(screen.queryByText('Bull throw of match 5')).not.toBeInTheDocument()
    act(() => onEvent?.({ type: 'match_opened', data: { tournament_id: 1, match_id: 5 } }))
    expect(screen.getByText('Bull throw of match 5')).toBeInTheDocument()
  })

  it.each(SCREENS)('leaves the %s screen when a phone starts the Rumble', (_name, Screen) => {
    renderOverview(Screen)
    act(() => onEvent?.({ type: 'rumble_update', data: { tournament_id: 1, rumble_id: 1 } }))
    expect(screen.queryByText('Rumble', { selector: 'p' })).not.toBeInTheDocument()
    act(() => onEvent?.({ type: 'rumble_opened', data: { tournament_id: 1, rumble_id: 1 } }))
    expect(screen.getByText('Rumble', { selector: 'p' })).toBeInTheDocument()
  })
})
