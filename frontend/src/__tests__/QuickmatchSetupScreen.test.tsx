import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Player } from '../api/types'
import QuickmatchSetupScreen from '../quickmatch/QuickmatchSetupScreen'
import { loadMatch, saveMatch } from '../quickmatch/storage'
import { COMPUTER, GUEST, LARS, makeQuickmatch } from './quickmatchFixtures'

vi.mock('../api/client', () => ({ getPlayers: vi.fn() }))

import { getPlayers } from '../api/client'

function makePlayer(id: number, name: string, isSpectator = false): Player {
  return {
    id, name, photo_path: null, music_path: null, championship_count: 0, nickname: null,
    fun_fact: null, best_performance: null, has_pin: true, is_spectator: isSpectator,
  }
}

async function renderSetup() {
  render(
    <MemoryRouter initialEntries={['/quickmatch']}>
      <Routes>
        <Route path="/quickmatch" element={<QuickmatchSetupScreen />} />
        <Route path="/quickmatch/play" element={<p>Spielbildschirm</p>} />
        <Route path="/" element={<p>Startseite</p>} />
      </Routes>
    </MemoryRouter>,
  )
  await screen.findAllByRole('option', { name: 'Lars' })
}

const side = (number: 1 | 2) => screen.getByLabelText(`Seite ${String(number)}`)
const option = (number: 1 | 2, name: string) =>
  Array.from((side(number) as HTMLSelectElement).options).find((o) => o.text === name)
const button = (name: string) => screen.getByRole('button', { name })
const startButton = () => button('Spiel starten')

async function choose(first: string, second: string) {
  await userEvent.selectOptions(side(1), first)
  await userEvent.selectOptions(side(2), second)
}

async function start() {
  await userEvent.click(startButton())
  expect(screen.getByText('Spielbildschirm')).toBeInTheDocument()
  return loadMatch()
}

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  vi.mocked(getPlayers).mockResolvedValue([
    makePlayer(1, 'Lars'), makePlayer(2, 'Mike'), makePlayer(3, 'Oma', true),
  ])
})

describe('sides', () => {
  it('offers guests, the computer and all players except spectators', async () => {
    await renderSetup()
    const names = Array.from((side(1) as HTMLSelectElement).options).map((o) => o.text)
    expect(names).toEqual(['Spieler wählen', 'Gast', 'Computer', 'Lars', 'Mike'])
  })

  it('needs both sides', async () => {
    await renderSetup()
    expect(startButton()).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('Bitte beide Seiten auswählen')
    await choose('Lars', 'Mike')
    expect(startButton()).toBeEnabled()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('does not offer the same player or a second computer, but a second guest', async () => {
    await renderSetup()
    await choose('Lars', 'Computer')
    expect(option(2, 'Lars')).toBeDisabled()
    expect(option(1, 'Computer')).toBeDisabled()
    await userEvent.selectOptions(side(1), 'Gast')
    expect(option(2, 'Gast')).toBeEnabled()
  })

  it('numbers two guests', async () => {
    await renderSetup()
    await choose('Gast', 'Gast')
    const match = await start()
    expect(match?.settings.sides.map((s) => s.name)).toEqual(['Gast 1', 'Gast 2'])
  })
})

describe('settings', () => {
  it('starts with the defaults', async () => {
    await renderSetup()
    await choose('Lars', 'Gast')
    expect(screen.queryByRole('slider')).toBeNull()
    const match = await start()
    expect(match?.visits).toEqual([])
    expect(match?.settings).toEqual({
      sides: [LARS, GUEST], startingPoints: 501, legsToWin: 1, setsToWin: 1,
      finish: 'double', switchAfter: 15, firstThrow: 'random',
    })
  })

  it('saves everything that was chosen', async () => {
    await renderSetup()
    await choose('Computer', 'Mike')
    expect(screen.getByText('Genauigkeit: Average ca. 40')).toBeInTheDocument()
    await userEvent.click(button('701'))
    await userEvent.click(button('Gewinnlegs erhöhen'))
    await userEvent.click(button('Gewinnlegs erhöhen'))
    await userEvent.click(button('Gewinnlegs verringern'))
    await userEvent.click(button('Gewinnsätze erhöhen'))
    await userEvent.click(button('Wechsel zu Single-Out'))
    await userEvent.click(button('Aufnahmen vor dem Wechsel verringern'))
    await userEvent.click(button('Mike'))
    const match = await start()
    expect(match).toMatchObject({
      firstSide: 1,
      settings: {
        sides: [COMPUTER, { kind: 'human', playerId: 2, name: 'Mike' }],
        startingPoints: 701, legsToWin: 2, setsToWin: 2,
        finish: 'switch', switchAfter: 14, firstThrow: 1,
      },
    })
  })

  it('keeps legs and sets between 1 and 9', async () => {
    await renderSetup()
    expect(button('Gewinnlegs verringern')).toBeDisabled()
    for (let i = 0; i < 8; i += 1) await userEvent.click(button('Gewinnlegs erhöhen'))
    expect(button('Gewinnlegs erhöhen')).toBeDisabled()
  })

  it.each([
    ['100', false], ['101', true], ['1001', true], ['1002', false], ['301.5', false], ['', false],
  ])('checks other starting points: "%s"', async (points, isValid) => {
    await renderSetup()
    await choose('Lars', 'Gast')
    await userEvent.click(button('Andere'))
    const input = screen.getByLabelText('Andere Startpunkte')
    await userEvent.clear(input)
    if (points !== '') await userEvent.type(input, points)
    if (isValid) {
      expect((await start())?.settings.startingPoints).toBe(Number(points))
    } else {
      expect(startButton()).toBeDisabled()
      expect(screen.getByRole('alert')).toHaveTextContent('101 bis 1001')
    }
  })
})

describe('last match', () => {
  it('fills in its settings and warns if it is still running', async () => {
    saveMatch(makeQuickmatch({ sides: [LARS, COMPUTER], startingPoints: 170, legsToWin: 3 }))
    await renderSetup()
    expect(side(1)).toHaveDisplayValue('Lars')
    expect(side(2)).toHaveDisplayValue('Computer')
    expect(screen.getByLabelText('Andere Startpunkte')).toHaveValue(170)
    expect(screen.getByText(/Es läuft noch ein Quickmatch/)).toBeInTheDocument()
  })

  it('does not warn after the end', async () => {
    saveMatch(makeQuickmatch({}, ['T20 1 D20']))
    await renderSetup()
    expect(screen.queryByText(/Es läuft noch ein Quickmatch/)).toBeNull()
  })

  it('leaves the side empty if the player no longer exists', async () => {
    saveMatch(makeQuickmatch({ sides: [{ kind: 'human', playerId: 99, name: 'Weg' }, GUEST] }))
    await renderSetup()
    expect(side(1)).toHaveDisplayValue('Spieler wählen')
    expect(startButton()).toBeDisabled()
  })
})

it('works for a guest and the computer if the players cannot be loaded', async () => {
  vi.mocked(getPlayers).mockRejectedValue(new Error('Offline'))
  render(<MemoryRouter><QuickmatchSetupScreen /></MemoryRouter>)
  expect(await screen.findByText(/Spieler konnten nicht geladen werden/)).toBeInTheDocument()
  await choose('Gast', 'Computer')
  expect(startButton()).toBeEnabled()
})

it('leads back to the start page', async () => {
  await renderSetup()
  await userEvent.click(button('← Zurück zur Übersicht'))
  expect(screen.getByText('Startseite')).toBeInTheDocument()
})
