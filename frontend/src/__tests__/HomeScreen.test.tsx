import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import HomeScreen from '../screens/HomeScreen'
import { TournamentProvider, useTournament } from '../contexts/TournamentContext'
import type { Tournament, TournamentStatus } from '../api/types'
import { saveMatch } from '../quickmatch/storage'
import { makeQuickmatch } from './quickmatchFixtures'

vi.mock('../api/client', () => ({
  activateTournament: vi.fn(),
  getTournaments: vi.fn(),
  getTournamentById: () => new Promise(() => {}),
  cloneTournament: vi.fn(),
  deleteTournament: vi.fn(),
  renameTournament: vi.fn(),
}))

import {
  activateTournament,
  cloneTournament,
  deleteTournament,
  getTournaments,
  renameTournament,
} from '../api/client'

function makeTournament(id: number, status: TournamentStatus = 'vorrunde'): Tournament {
  return {
    id,
    name: `Turnier ${id}`,
    created_at: '2026-12-24T23:03:00Z',
    player_count: 9,
    mode: 'swiss',
    status,
    has_lightning: true,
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
          {[
            'setup',
            'standings',
            'bracket',
            'quickmatch',
            'quickmatch/play',
            'cameras',
          ].map((name) => (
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
    vi.stubEnv('TZ', 'Europe/Berlin')
  })

  afterEach(() => vi.unstubAllEnvs())

  it('leads to the setup of a quickmatch', async () => {
    renderHome([])
    await userEvent.click(screen.getByRole('button', { name: 'Quickmatch' }))
    expect(screen.getByText(/^quickmatch /)).toBeInTheDocument()
  })

  it('leads to the cameras', async () => {
    renderHome([])
    await userEvent.click(screen.getByRole('button', { name: 'Kameras' }))
    expect(screen.getByText(/^cameras /)).toBeInTheDocument()
  })

  it('continues a running quickmatch', async () => {
    saveMatch(makeQuickmatch({}, ['T20 0 0']))
    renderHome([])
    await userEvent.click(screen.getByRole('button', { name: 'Quickmatch fortsetzen' }))
    expect(screen.getByText(/^quickmatch\/play /)).toBeInTheDocument()
  })

  it.each([
    ['without a quickmatch', null],
    ['after its end', JSON.stringify(makeQuickmatch({}, ['T20 1 D20']))],
    ['with unreadable data', '{oops'],
  ])('offers nothing to continue %s', (_name, data) => {
    if (data !== null) localStorage.setItem('quickmatch', data)
    renderHome([])
    expect(screen.getByRole('button', { name: 'Quickmatch' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Quickmatch fortsetzen' })).toBeNull()
  })

  it.each<[TournamentStatus, string]>([
    ['pending', 'setup 2'],
    ['vorrunde', 'standings 2'],
    ['ko', 'bracket 2'],
    ['finished', 'standings 2'],
  ])('continues a tournament with the status %s on the right page', async (status, target) => {
    renderHome([makeTournament(1), makeTournament(2, status)])
    await userEvent.click((await card(2)).getByRole('button', { name: 'Fortsetzen' }))
    expect(await screen.findByText(target)).toBeInTheDocument()
    expect(activateTournament).toHaveBeenCalledExactlyOnceWith(2)
  })

  it('stays on the start page if the phones cannot follow', async () => {
    vi.mocked(activateTournament).mockRejectedValue(new Error('Server nicht erreichbar'))
    renderHome([makeTournament(1)])
    await userEvent.click((await card(1)).getByRole('button', { name: 'Fortsetzen' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Server nicht erreichbar')
    expect(localStorage.getItem('main_screen_tournament_id')).toBeNull()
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

  const openRename = async (id: number) => {
    await userEvent.click((await card(id)).getByRole('button', { name: `Turnier ${id} umbenennen` }))
    return screen.getByRole('textbox', { name: 'Name' })
  }

  it('renames only the chosen tournament', async () => {
    vi.mocked(renameTournament).mockResolvedValue({ ...makeTournament(2), name: 'Finale' })
    renderHome([makeTournament(1), makeTournament(2)])

    const input = await openRename(2)
    expect(input).toHaveValue('Turnier 2')
    await userEvent.clear(input)
    await userEvent.type(input, 'Finale{Enter}')

    expect(renameTournament).toHaveBeenCalledExactlyOnceWith(2, 'Finale')
    expect(await screen.findByText('Finale')).toBeInTheDocument()
    expect(screen.getByText('Turnier 1')).toBeInTheDocument()
    expect(screen.queryByText('Turnier 2')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows the date again if the name is removed', async () => {
    vi.mocked(renameTournament).mockResolvedValue({ ...makeTournament(1), name: null })
    renderHome([makeTournament(1)])
    await userEvent.clear(await openRename(1))
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(renameTournament).toHaveBeenCalledExactlyOnceWith(1, '')
    expect(await screen.findByText('Turnier vom 25.12.2026, 00:03')).toBeInTheDocument()
  })

  it.each(['{Escape}', 'cancel'])('keeps the name after leaving with %s', async (way) => {
    renderHome([makeTournament(1)])
    await userEvent.type(await openRename(1), ' neu')
    if (way === 'cancel') await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    else await userEvent.keyboard(way)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(renameTournament).not.toHaveBeenCalled()
    expect(screen.getByText('Turnier 1')).toBeInTheDocument()
  })

  it('keeps the dialog and the typed name if renaming fails', async () => {
    vi.mocked(renameTournament).mockRejectedValue(new Error('Server nicht erreichbar'))
    renderHome([makeTournament(1)])
    const input = await openRename(1)
    await userEvent.type(input, ' neu{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('Server nicht erreichbar')
    expect(input).toHaveValue('Turnier 1 neu')
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled()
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
