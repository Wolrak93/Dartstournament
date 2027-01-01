import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Player } from '../api/types'
import type { Side } from '../quickmatch/engine'
import { saveMatch } from '../quickmatch/storage'
import VersusScreen from '../quickmatch/VersusScreen'
import { acceptHost, lastState, phoneDoes } from './fakeMainScreen'
import { COMPUTER, GUEST, LARS, makeQuickmatch, visit } from './quickmatchFixtures'

vi.mock('../api/client', () => ({
  WS_BASE: 'ws://test',
  getPlayers: vi.fn(),
  playerPhotoUrl: (path: string) => `/static/${path}`,
}))

import { getPlayers } from '../api/client'

const LARS_DATA: Player = {
  id: 1, name: 'Lars', photo_path: 'Lars.png', music_path: null, championship_count: 0,
  nickname: 'The Wall', fun_fact: null, best_performance: null, has_pin: true, is_spectator: false,
}

const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const side = (name: string) => within(screen.getByRole('group', { name }))

async function open(sides: [Side, Side] | null = [LARS, GUEST]) {
  if (sides !== null) saveMatch(makeQuickmatch({ sides }))
  const view = render(
    <MemoryRouter initialEntries={['/quickmatch/versus']}>
      <Routes>
        <Route path="/quickmatch/versus" element={<VersusScreen />} />
        <Route path="/quickmatch/play" element={<p>Spielbildschirm</p>} />
        <Route path="/quickmatch" element={<p>Setup</p>} />
      </Routes>
    </MemoryRouter>,
  )
  await wait()
  return view
}

const isOver = () => screen.queryByText('Spielbildschirm') !== null

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  localStorage.clear()
  vi.mocked(getPlayers).mockResolvedValue([LARS_DATA])
})

afterEach(() => vi.useRealTimers())

it('shows photo, name and nickname of a player and a silhouette for a guest', async () => {
  await open()
  expect(side('Lars').getByRole('img', { name: 'Lars' })).toHaveAttribute('src', '/static/Lars.png')
  expect(side('Lars').getByText('Lars')).toBeInTheDocument()
  expect(side('Lars').getByText('„The Wall“')).toBeInTheDocument()
  expect(side('Gast').getByTestId('silhouette')).toBeInTheDocument()
  expect(side('Gast').queryByRole('img')).toBeNull()
})

it('shows a robot and the average of the computer', async () => {
  await open([COMPUTER, LARS])
  expect(side('Computer').getByTestId('robot')).toBeInTheDocument()
  expect(side('Computer').getByText('Average ca. 40')).toBeInTheDocument()
})

it('shows a silhouette for a player without a photo or nickname', async () => {
  vi.mocked(getPlayers).mockResolvedValue([{ ...LARS_DATA, photo_path: null, nickname: null }])
  await open()
  expect(side('Lars').getByTestId('silhouette')).toBeInTheDocument()
  expect(side('Lars').queryByText(/„/)).toBeNull()
})

it('goes on by itself after four seconds', async () => {
  await open()
  await wait(3900)
  expect(isOver()).toBe(false)
  await wait(100)
  expect(isOver()).toBe(true)
})

it('goes on at once with a tap', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Weiter zum Spiel' }), { detail: 1 })
  await wait()
  expect(isOver()).toBe(true)
})

it('is not skipped by a double click on the start button', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Weiter zum Spiel' }), { detail: 2 })
  await wait()
  expect(isOver()).toBe(false)
})

it('works without the player data', async () => {
  vi.mocked(getPlayers).mockRejectedValue(new Error('Offline'))
  await open()
  expect(side('Lars').getByTestId('silhouette')).toBeInTheDocument()
  await wait(4000)
  expect(isOver()).toBe(true)
})

it('leads to the setup without a match', async () => {
  await open(null)
  expect(screen.getByText('Setup')).toBeInTheDocument()
})

it('keeps the connection of the phone', async () => {
  saveMatch({ ...makeQuickmatch({}), rematchOf: 'before' })
  await open(null)
  acceptHost('Mike')
  expect(lastState()).toMatchObject({ status: 'versus', match: 'test', rematch_of: 'before' })
  expect(phoneDoes('visit', visit('1 1 1'))).toBe(false)
})
