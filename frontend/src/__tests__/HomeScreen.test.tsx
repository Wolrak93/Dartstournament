import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import HomeScreen from '../screens/HomeScreen'
import { TournamentProvider, useTournament } from '../contexts/TournamentContext'
import type { Tournament, TournamentStatus } from '../api/types'

vi.mock('../api/client', () => ({
  getTournaments: vi.fn(),
  cloneTournament: vi.fn(),
  deleteTournament: vi.fn(),
}))

import { cloneTournament, deleteTournament, getTournaments } from '../api/client'

function makeTournament(id: number, status: TournamentStatus = 'vorrunde'): Tournament {
  return {
    id,
    name: `Turnier ${id}`,
    created_at: '2026-12-24T18:00:00',
    player_count: 9,
    mode: 'swiss',
    status,
  }
}

function Target({ name }: { name: string }) {
  return <p>{`${name} ${useTournament().tournamentId}`}</p>
}

function renderHome(tournaments: Tournament[]) {
  vi.mocked(getTournaments).mockResolvedValue(tournaments)
  render(
    <MemoryRouter>
      <TournamentProvider>
        <Routes>
          <Route path="/" element={<HomeScreen />} />
          {['setup', 'standings', 'bracket'].map((name) => (
            <Route key={name} path={`/${name}`} element={<Target name={name} />} />
          ))}
        </Routes>
      </TournamentProvider>
    </MemoryRouter>,
  )
}

const card = async (id: number) =>
  within((await screen.findByText(`Turnier ${id}`)).closest('li') as HTMLElement)

describe('HomeScreen', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    localStorage.clear()
  })

  it.each<[TournamentStatus, string]>([
    ['pending', 'setup 2'],
    ['vorrunde', 'standings 2'],
    ['ko', 'bracket 2'],
    ['finished', 'standings 2'],
  ])('continues a tournament with the status %s on the right page', async (status, target) => {
    renderHome([makeTournament(1), makeTournament(2, status)])
    await userEvent.click((await card(2)).getByRole('button', { name: 'Fortsetzen' }))
    expect(screen.getByText(target)).toBeInTheDocument()
  })

  it('opens the copy, not the original', async () => {
    vi.mocked(cloneTournament).mockResolvedValue(makeTournament(7, 'ko'))
    renderHome([makeTournament(1, 'ko')])
    await userEvent.click((await card(1)).getByRole('button', { name: 'Klonen' }))
    expect(cloneTournament).toHaveBeenCalledExactlyOnceWith(1)
    expect(await screen.findByText('bracket 7')).toBeInTheDocument()
  })

  it('deletes only after the question', async () => {
    vi.mocked(deleteTournament).mockResolvedValue(undefined)
    renderHome([makeTournament(1), makeTournament(2)])

    await userEvent.click((await card(2)).getByRole('button', { name: 'Löschen' }))
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(deleteTournament).not.toHaveBeenCalled()
    expect(screen.queryByText('Turnier löschen?')).not.toBeInTheDocument()

    await userEvent.click((await card(2)).getByRole('button', { name: 'Löschen' }))
    await userEvent.click(screen.getByRole('button', { name: 'Ja, löschen' }))
    expect(deleteTournament).toHaveBeenCalledExactlyOnceWith(2)
    expect(screen.queryByText('Turnier 2')).not.toBeInTheDocument()
    expect(screen.getByText('Turnier 1')).toBeInTheDocument()
  })

  it.each([
    [1, '2'],
    [2, null],
  ])('forgets the open tournament 2 only if it is deleted (deleting %i)', async (id, stored) => {
    localStorage.setItem('main_screen_tournament_id', '2')
    vi.mocked(deleteTournament).mockResolvedValue(undefined)
    renderHome([makeTournament(1), makeTournament(2)])
    await userEvent.click((await card(id)).getByRole('button', { name: 'Löschen' }))
    await userEvent.click(screen.getByRole('button', { name: 'Ja, löschen' }))
    await waitFor(() => expect(screen.queryByText(`Turnier ${id}`)).not.toBeInTheDocument())
    expect(localStorage.getItem('main_screen_tournament_id')).toBe(stored)
  })

  it('keeps the tournament in the list if deleting fails', async () => {
    vi.mocked(deleteTournament).mockRejectedValue(new Error('Server nicht erreichbar'))
    renderHome([makeTournament(1)])
    await userEvent.click((await card(1)).getByRole('button', { name: 'Löschen' }))
    await userEvent.click(screen.getByRole('button', { name: 'Ja, löschen' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Server nicht erreichbar')
    expect(screen.getByText('Turnier 1')).toBeInTheDocument()
  })

  it('says that there are no tournaments yet', async () => {
    renderHome([])
    expect(await screen.findByText('Noch keine Turniere vorhanden.')).toBeInTheDocument()
  })

  it('shows why the tournaments could not be loaded', async () => {
    vi.mocked(getTournaments).mockRejectedValue(new Error('Failed to fetch'))
    render(
      <MemoryRouter>
        <TournamentProvider>
          <HomeScreen />
        </TournamentProvider>
      </MemoryRouter>,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to fetch')
    expect(screen.queryByText('Noch keine Turniere vorhanden.')).not.toBeInTheDocument()
  })
})
