import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuickmatchAdvice } from '../api/types'
import QuickmatchScreen from '../quickmatch/QuickmatchScreen'
import type { QuickmatchSettings } from '../quickmatch/engine'
import { loadMatch, saveMatch } from '../quickmatch/storage'
import { COMPUTER, GUEST, LARS, makeQuickmatch, visit } from './quickmatchFixtures'

vi.mock('../api/client', () => ({
  getQuickmatchAdvice: vi.fn(),
  throwComputerVisit: vi.fn(),
}))

const audio = vi.hoisted(() => ({
  playScore: vi.fn(), playBust: vi.fn(), playWin: vi.fn(), playGameOn: vi.fn(), stop: vi.fn(),
}))
vi.mock('../hooks/useAudio', () => ({ useAudio: () => audio }))

import { getQuickmatchAdvice, throwComputerVisit } from '../api/client'

const NO_ADVICE: QuickmatchAdvice = {
  checkout_suggestion: null, checkout_plan: {}, finish_plan: {},
}

/** Lets time pass and handles all answers that are due. */
const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

async function open(settings: Partial<QuickmatchSettings> = {}, visits: string[] = []) {
  saveMatch(makeQuickmatch(settings, visits))
  const view = render(
    <MemoryRouter initialEntries={['/quickmatch/play']}>
      <Routes>
        <Route path="/quickmatch/play" element={<QuickmatchScreen />} />
        <Route path="/quickmatch/versus" element={<p>Versus</p>} />
        <Route path="/quickmatch" element={<p>Setup</p>} />
        <Route path="/" element={<p>Startseite</p>} />
      </Routes>
    </MemoryRouter>,
  )
  await wait()
  return view
}

const button = (name: string) => screen.getByRole('button', { name })
const findButton = (name: string) => screen.queryByRole('button', { name })

async function click(name: string) {
  fireEvent.click(button(name))
  await wait()
}

/** Enters a visit, e.g. "T20 1 D20". By text, as roles are slow with 60 field buttons. */
async function enter(darts: string) {
  for (const label of [...darts.split(' '), '✓']) {
    const target = screen.getByText(label, { selector: 'button' })
    expect(target).toBeEnabled()
    expect(target).toBeVisible()
    fireEvent.click(target)
  }
  await wait()
}

const panel = (name: string) => screen.getByRole('group', { name })
const visits = () => loadMatch()?.visits.length
const computerDarts = () =>
  screen.getAllByRole('listitem').map((item) => item.textContent).join(' ')

const UNDO = 'Letzten Wurf korrigieren'
const AGAINST_COMPUTER = { sides: [LARS, COMPUTER] } satisfies Partial<QuickmatchSettings>
const POPUP = 'Single-Out!'

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  localStorage.clear()
  vi.mocked(getQuickmatchAdvice).mockResolvedValue(NO_ADVICE)
  vi.mocked(throwComputerVisit).mockResolvedValue(visit('20 5 1'))
})

afterEach(() => vi.useRealTimers())

describe('two humans', () => {
  it('plays a leg up to the result', async () => {
    await open()
    expect(audio.playGameOn).toHaveBeenCalledTimes(1)
    expect(panel('Lars')).toHaveAttribute('aria-current', 'true')

    await enter('T20')
    expect(audio.playScore).toHaveBeenLastCalledWith(60)
    expect(panel('Lars')).toHaveTextContent('41')
    expect(panel('Gast')).toHaveAttribute('aria-current', 'true')

    await enter('T20 T20')
    expect(audio.playBust).toHaveBeenCalledTimes(1)
    expect(panel('Gast')).toHaveTextContent('101')

    await enter('1 D20')
    expect(audio.playWin).toHaveBeenCalledWith()
    expect(screen.getByText('Sieger: Lars')).toBeInTheDocument()
    expect(screen.getByText('Lars: 0 Rest, Average 50.50')).toBeInTheDocument()
    expect(screen.getByText('Gast: 101 Rest, Average 0.00')).toBeInTheDocument()
    expect(findButton('T20')).toBeNull()
  })

  it('shows the points of the darts that are entered', async () => {
    await open()
    fireEvent.click(button('T20'))
    expect(panel('Lars')).toHaveTextContent('(41)')
    await click('✓')
    expect(panel('Gast')).not.toHaveTextContent('(')
  })

  it.each([
    [1, 1, null, null], [2, 1, 'Legs', null], [1, 2, null, 'Sätze'], [2, 2, 'Legs', 'Sätze'],
  ])('shows legs and sets only if they matter: %d, %d', async (legsToWin, setsToWin, legs, sets) => {
    await open({ legsToWin, setsToWin })
    expect(screen.queryByText('Legs') !== null).toBe(legs !== null)
    expect(screen.queryByText('Sätze') !== null).toBe(sets !== null)
  })

  it('pauses after a leg; the other side starts the next one', async () => {
    await open({ legsToWin: 2 }, ['T20', '0'])
    await enter('1 D20')
    expect(screen.getByText('Leg gewonnen: Lars')).toBeInTheDocument()
    expect(screen.getByText('Gast beginnt das nächste Leg.')).toBeInTheDocument()
    audio.playGameOn.mockClear()
    await click('Leg starten')
    expect(audio.playGameOn).toHaveBeenCalledTimes(1)
    expect(panel('Gast')).toHaveAttribute('aria-current', 'true')
    expect(screen.queryByText('Leg gewonnen: Lars')).toBeNull()
  })

  it('announces a set and shows the sets in the result', async () => {
    await open({ setsToWin: 2 }, ['T20', '0'])
    await enter('1 D20')
    expect(screen.getByText('Satz gewonnen: Lars')).toBeInTheDocument()
    await click('Leg starten')
    await enter('0')
    await enter('T20')
    await enter('0')
    await enter('1 D20')
    expect(screen.getByText(/^Lars: 2 Sätze, Average/)).toBeInTheDocument()
    expect(screen.getByText(/^Gast: 0 Sätze, Average/)).toBeInTheDocument()
  })

  it('shows the pause again if the last visit of the leg is entered again', async () => {
    await open({ legsToWin: 2 }, ['T20', '0', '1 D20'])
    expect(audio.playGameOn).not.toHaveBeenCalled()
    await click('Leg starten')
    await click(UNDO)
    await enter('1 D20')
    expect(screen.getByText('Leg gewonnen: Lars')).toBeInTheDocument()
  })

  it('does not go back to the pause if a visit of the new leg is corrected', async () => {
    await open({ legsToWin: 2 }, ['T20', '0', '1 D20'])
    await click('Leg starten')
    await enter('20')
    await click(UNDO)
    expect(screen.queryByText('Leg gewonnen: Lars')).toBeNull()
    expect(panel('Gast')).toHaveTextContent('101')
  })

  it('corrects the last visit of the match', async () => {
    await open({}, ['T20', '0', '1 D20'])
    await click(UNDO)
    expect(audio.stop).toHaveBeenCalled()
    expect(screen.queryByText('Sieger: Lars')).toBeNull()
    expect(panel('Lars')).toHaveTextContent('41')
  })

  it('has nothing to correct at first', async () => {
    await open()
    expect(findButton(UNDO)).toBeNull()
  })
})

describe('Single-Out', () => {
  it('is announced once per leg', async () => {
    await open({ finish: 'switch', switchAfter: 1, legsToWin: 2 })
    expect(screen.getByRole('group', { name: 'Lars' })).toHaveTextContent('0 / 1')
    await enter('T20')
    await enter('0')
    expect(screen.getByText(POPUP)).toBeInTheDocument()
    expect(button('T20')).toBeDisabled()
    await wait(3000)
    expect(screen.queryByText(POPUP)).toBeNull()
    await enter('20') // 21 left
    expect(screen.queryByText(POPUP)).toBeNull()
    await enter('0')
    await enter('1 20')
    await click('Leg starten')
    expect(screen.queryByText(POPUP)).toBeNull()
    await enter('0')
    await enter('0')
    expect(screen.getByText(POPUP)).toBeInTheDocument()
  })

  it('is announced only at the start if the whole match is Single-Out', async () => {
    await open({ finish: 'single', legsToWin: 2 })
    expect(screen.getByText(POPUP)).toBeInTheDocument()
    await wait(3000)
    await enter('T20 T7 20')
    await click('Leg starten')
    expect(screen.queryByText(POPUP)).toBeNull()
  })
})

describe('computer', () => {
  it('throws dart by dart and passes the turn', async () => {
    await open(AGAINST_COMPUTER)
    await enter('T20')
    expect(throwComputerVisit).toHaveBeenCalledWith(40, 101, false)
    expect(computerDarts()).toBe('— — —')
    expect(findButton('T20')).toBeNull()
    await wait(1000)
    expect(computerDarts()).toBe('20 — —')
    expect(panel('Computer')).toHaveTextContent('(81)')
    await wait(1000)
    await wait(1000)
    expect(computerDarts()).toBe('20 5 1')
    expect(visits()).toBe(1)
    await wait(1000)
    expect(visits()).toBe(2)
    expect(audio.playScore).toHaveBeenLastCalledWith(26)
    expect(panel('Computer')).toHaveTextContent('75')
    expect(button('T20')).toBeEnabled()
    expect(throwComputerVisit).toHaveBeenCalledTimes(1)
  })

  it('stops if the visit before it is corrected', async () => {
    await open(AGAINST_COMPUTER)
    await enter('T20')
    await wait(1500)
    await click(UNDO)
    expect(visits()).toBe(0)
    await wait(10000)
    expect(visits()).toBe(0)
    expect(panel('Lars')).toHaveTextContent('101')
  })

  it('starts from the beginning after a correction', async () => {
    await open(AGAINST_COMPUTER)
    await enter('T20')
    await wait(1500)
    await click(UNDO)
    await enter('20')
    expect(computerDarts()).toBe('— — —')
    await wait(4000)
    expect(visits()).toBe(2)
  })

  it('throws first without offering a correction', async () => {
    await open({ sides: [COMPUTER, GUEST] })
    expect(findButton(UNDO)).toBeNull()
    await wait(4000)
    expect(visits()).toBe(1)
    expect(findButton(UNDO)).toBeNull()
  })

  it('waits for the start of the next leg and for the popup', async () => {
    const settings = { ...AGAINST_COMPUTER, finish: 'single', legsToWin: 2 } as const
    await open(settings, ['T20', '0', '1 D20'])
    await wait(10000)
    expect(throwComputerVisit).not.toHaveBeenCalled()
    await click('Leg starten')
    expect(screen.getByText(POPUP)).toBeInTheDocument()
    expect(throwComputerVisit).not.toHaveBeenCalled()
    await wait(3000)
    expect(throwComputerVisit).toHaveBeenCalledWith(40, 101, true)
  })

  it('can try again after an error', async () => {
    vi.mocked(throwComputerVisit).mockRejectedValueOnce(new Error('Offline'))
    await open(AGAINST_COMPUTER)
    await enter('T20')
    expect(screen.getByRole('alert')).toHaveTextContent('Der Computer kann nicht werfen: Offline')
    await click('Erneut versuchen')
    expect(screen.queryByRole('alert')).toBeNull()
    await wait(4000)
    expect(visits()).toBe(2)
  })

  it('does not throw after the page was left', async () => {
    const view = await open(AGAINST_COMPUTER, ['T20'])
    await wait(1500)
    view.unmount()
    await wait(10000)
    expect(visits()).toBe(1)
  })
})

describe('suggestions', () => {
  const advice = (text: string): QuickmatchAdvice => ({
    checkout_suggestion: { text },
    checkout_plan: { 2: { 41: '9 D16' } },
    finish_plan: { 3: { 101: 'T17 BE' } },
  })

  it('come from the profile of the player and follow the darts', async () => {
    vi.mocked(getQuickmatchAdvice).mockResolvedValue(advice('T19 12 D16'))
    await open()
    expect(getQuickmatchAdvice).toHaveBeenLastCalledWith(1, 101, false)
    expect(panel('Lars')).toHaveTextContent('T19 12 D16')
    expect(panel('Lars')).toHaveTextContent('Jetzt: T17 BE')
    expect(panel('Gast')).not.toHaveTextContent('D16')
    fireEvent.click(button('T20'))
    expect(panel('Lars')).toHaveTextContent('9 D16')
    await click('✓')
    expect(getQuickmatchAdvice).toHaveBeenLastCalledWith(null, 101, false)
  })

  it('come from the tables if the backend does not answer', async () => {
    vi.mocked(getQuickmatchAdvice).mockRejectedValue(new Error('Offline'))
    await open({ startingPoints: 170 })
    expect(panel('Lars')).toHaveTextContent('T20 T20 BE')
    fireEvent.click(button('T20'))
    expect(panel('Lars')).toHaveTextContent('T20 BE')
    await click('✓')
    expect(visits()).toBe(1)
  })

  it('ignore an answer that comes too late', async () => {
    let answerLate: (value: QuickmatchAdvice) => void = () => undefined
    vi.mocked(getQuickmatchAdvice)
      .mockReturnValueOnce(new Promise((resolve) => { answerLate = resolve }))
      .mockResolvedValue(advice('neu'))
    await open()
    await enter('T20')
    answerLate(advice('alt'))
    await wait()
    expect(panel('Gast')).toHaveTextContent('neu')
    expect(screen.queryByText('alt')).toBeNull()
  })

  it('are not loaded for the computer', async () => {
    await open(AGAINST_COMPUTER, ['T20'])
    expect(getQuickmatchAdvice).not.toHaveBeenCalled()
  })
})

describe('leaving', () => {
  it('continues after a reload', async () => {
    const view = await open()
    await enter('T20')
    view.unmount()
    render(<MemoryRouter><QuickmatchScreen /></MemoryRouter>)
    await wait()
    expect(panel('Lars')).toHaveTextContent('41')
    expect(panel('Gast')).toHaveAttribute('aria-current', 'true')
  })

  it('leads to the start page during a match', async () => {
    await open({}, ['T20'])
    await click('Hauptmenü')
    expect(screen.getByText('Startseite')).toBeInTheDocument()
    expect(visits()).toBe(1)
  })

  it.each([['Neue Einstellungen', 'Setup'], ['Hauptmenü', 'Startseite']])(
    'offers "%s" after the match',
    async (name, target) => {
      await open({}, ['T20', '0', '1 D20'])
      await click(name)
      expect(screen.getByText(target)).toBeInTheDocument()
    },
  )

  it('starts a rematch with the other side', async () => {
    await open({}, ['T20', '0', '1 D20'])
    await click('Revanche')
    expect(screen.getByText('Versus')).toBeInTheDocument()
    expect(loadMatch()).toMatchObject({ firstSide: 1, visits: [] })
    expect(audio.playGameOn).not.toHaveBeenCalled()
  })

  it('leads to the setup without a match', async () => {
    render(
      <MemoryRouter initialEntries={['/quickmatch/play']}>
        <Routes>
          <Route path="/quickmatch/play" element={<QuickmatchScreen />} />
          <Route path="/quickmatch" element={<p>Setup</p>} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByText('Setup')).toBeInTheDocument()
  })
})
