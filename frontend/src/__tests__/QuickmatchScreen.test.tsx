import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuickmatchAdvice } from '../api/types'
import QuickmatchScreen from '../quickmatch/QuickmatchScreen'
import type { QuickmatchSettings } from '../quickmatch/engine'
import { loadMatch, saveMatch } from '../quickmatch/storage'
import { acceptAgain, dart, passLock, report, sentEntries, switchOn, withoutCameraLine } from './fakeCamera'
import {
  acceptHost,
  giveControl,
  hostSocket,
  lastState,
  phoneDoes,
  published,
  publishedStates,
} from './fakeMainScreen'
import { COMPUTER, GUEST, LARS, makeQuickmatch, visit } from './quickmatchFixtures'

vi.mock('../api/client', () => ({
  WS_BASE: 'ws://test',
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

async function open(
  settings: Partial<QuickmatchSettings> = {},
  visits: string[] = [],
  controller: string | null = null,
) {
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
  acceptHost(controller)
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

describe('with cameras', () => {
  const slots = () =>
    screen.getAllByRole('button', { name: /^Dart/ }).map((slot) => slot.getAttribute('aria-label'))
  const EMPTY = ['Dart 1: leer', 'Dart 2: leer', 'Dart 3: leer']
  const id = () => loadMatch()!.id
  const entries = () => sentEntries().map((entry) => entry.replace(`quickmatch:${id()} `, ''))

  it.each(['off', 'elsewhere'] as const)('looks as before in the state "%s"', async (state) => {
    const { container } = await open()
    const before = container.innerHTML
    switchOn([], state)
    report([dart(1, 'T20')], state)
    expect(state === 'off' ? container.innerHTML : withoutCameraLine(container)).toBe(before)
  })

  it('takes the cameras over from another window', async () => {
    await open()
    switchOn([], 'elsewhere')
    expect(screen.getByText('Kamera wird an einem anderen Gerät benutzt')).toBeInTheDocument()
    await click('Hier benutzen')
    expect(entries()).toEqual(['1 0 opened', '1 0 opened'])
    report([dart(1, 'T20')])
    expect(screen.queryByText('Kamera wird an einem anderen Gerät benutzt')).toBeNull()
    expect(slots()[0]).toBe('Dart 1: T20')
  })

  it('plays a leg', async () => {
    await open({ legsToWin: 2 })
    switchOn([dart(1, 'T20')])
    expect(sentEntries()).toEqual([`quickmatch:${id()} 1 0 opened`])
    expect(screen.getByText('Kamera bereit')).toBeInTheDocument()
    expect(panel('Lars')).toHaveTextContent('(41)')
    passLock()
    await click('✓')
    expect(panel('Lars')).toHaveTextContent('41')
    expect(panel('Gast')).not.toHaveTextContent('(')
    expect(slots()).toEqual(EMPTY)
    await click('0')
    passLock()
    await click('✓')
    report([dart(2, '1'), dart(3, '5', 'D20')])
    expect(panel('Lars')).toHaveTextContent('(35)')
    fireEvent.click(button('Dart 2: 5, unsicher'))
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Welches Feld?' })).getByText('D20'),
    )
    passLock()
    await click('✓')
    expect(screen.getByText('Leg gewonnen: Lars')).toBeInTheDocument()
    expect(entries()).toEqual(['1 0 opened', '1 1', '1 2'])
    await click('Leg starten')
    expect(entries().slice(3)).toEqual(['2 3 opened'])
    expect(slots()).toEqual(EMPTY)
  })

  it('jumps over the visits of the computer, and a correction goes back', async () => {
    await open(AGAINST_COMPUTER)
    const first = [dart(1, '20')]
    switchOn(first)
    passLock()
    await click('✓')
    report([dart(2, '1')]) // somebody throws while it is the turn of the computer
    await wait(4000)
    expect(visits()).toBe(2)
    expect(entries()).toEqual(['1 0 opened', '1 2 opened'])
    expect(slots()).toEqual(EMPTY)
    report([dart(3, '19')])
    expect(slots()[0]).toBe('Dart 1: 19')
    await click(UNDO)
    expect(visits()).toBe(0)
    expect(entries().slice(2)).toEqual(['1 0'])
    expect(slots()).toEqual(EMPTY)
    report(first)
    expect(slots()[0]).toBe('Dart 1: 20')
    expect(panel('Lars')).toHaveTextContent('(81)')
  })

  it('ignores a double tap while darts of the next player wait', async () => {
    await open()
    switchOn([dart(1, 'T20')])
    passLock()
    await click('✓')
    report([dart(2, '19')])
    await click('✓')
    passLock(699)
    await click('✓')
    expect(visits()).toBe(1)
    expect(slots()[0]).toBe('Dart 1: 19')
    passLock(1)
    await click('✓')
    expect(visits()).toBe(2)
    expect(panel('Gast')).toHaveTextContent('82')
  })

  it('shows a dart once that was typed before the connection proved dead', async () => {
    await open()
    switchOn()
    await wait(1000)
    await click('T20')
    await wait(6999)
    expect(screen.getByText('Kamera bereit')).toBeInTheDocument()
    await wait(1)
    expect(
      screen.getByText('Keine Verbindung zur Kamera – bitte von Hand eingeben'),
    ).toBeInTheDocument()
    acceptAgain([dart(1, 'T20')])
    expect(screen.getByText('Kamera bereit')).toBeInTheDocument()
    expect(slots()).toEqual(['Dart 1: T20', 'Dart 2: leer', 'Dart 3: leer'])
    report([dart(1, 'T20'), dart(2, '5')])
    expect(slots()[1]).toBe('Dart 2: 5')
  })

  it('goes back to the last visit of a finished match', async () => {
    await open({}, ['T20', '0'])
    switchOn([dart(1, '1'), dart(2, 'D20')])
    passLock()
    await click('✓')
    expect(screen.getByText('Sieger: Lars')).toBeInTheDocument()
    await click(UNDO)
    expect(entries()).toEqual(['1 2 opened', '1 2 opened'])
  })

  it('takes camera darts during the popup', async () => {
    await open({ finish: 'single' })
    expect(screen.getByText(POPUP)).toBeInTheDocument()
    switchOn([dart(1, 'T20')])
    expect(slots()[0]).toBe('Dart 1: T20')
    expect(button('✓')).toBeDisabled()
  })

  it('has another id after a rematch', async () => {
    await open({}, ['T20', '0', '1 D20'])
    const before = id()
    await click('Revanche')
    expect(id()).not.toBe(before)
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

describe('with a phone', () => {
  const PHONE = 'Eingabe am Handy: Mike'
  const phoneDarts = () =>
    within(screen.getByRole('list', { name: 'Darts vom Handy' }))
      .getAllByRole('listitem').map((item) => item.textContent).join(' ')

  it('publishes every change once', async () => {
    await open()
    expect(publishedStates()).toEqual([
      {
        match: 'test', rematch_of: null, status: 'playing', total_visits: 0, leg: 1,
        sides: [
          { kind: 'human', name: 'Lars', player_id: 1 },
          { kind: 'human', name: 'Gast', player_id: null },
        ],
        current: 0, remaining: [101, 101], legs: [0, 0], sets: [0, 0],
        legs_to_win: 1, sets_to_win: 1, single_out: false, can_undo: false, winner: null,
        computer_darts: [],
      },
    ])
    await enter('T20')
    expect(publishedStates()).toHaveLength(2)
    expect(lastState()).toMatchObject({ total_visits: 1, remaining: [41, 101], can_undo: true })
  })

  it('follows the phone and makes the announcements', async () => {
    await open({}, [], 'Mike')
    expect(screen.getByText(PHONE)).toBeInTheDocument()
    expect(screen.getByText('T20', { selector: 'button' })).not.toBeVisible()
    expect(phoneDarts()).toBe('— — —')

    giveControl('Mike', [{ label: 'T20', value: 60 }])
    expect(phoneDarts()).toBe('T20 — —')
    expect(panel('Lars')).toHaveTextContent('(41)')

    expect(phoneDoes('visit', visit('T20 0 0'))).toBe(true)
    expect(audio.playScore).toHaveBeenLastCalledWith(60)
    expect(panel('Lars')).toHaveTextContent('41')
    expect(phoneDarts()).toBe('— — —')
    expect(visits()).toBe(1)
    // The phone loads the state as soon as it has the answer
    expect(published().slice(-2).map(({ type }) => type)).toEqual(['state', 'answer'])
    expect(publishedStates()).toHaveLength(2)
  })

  it('refuses what does not fit', async () => {
    await open({}, [], 'Mike')
    const darts = visit('T20 0 0')
    expect(phoneDoes('visit', darts, { match: 'other' })).toBe(false)
    expect(phoneDoes('visit', darts, { total_visits: 1 })).toBe(false)
    expect(phoneDoes('undo')).toBe(false)
    expect(phoneDoes('next_leg')).toBe(false)
    expect(phoneDoes('rematch')).toBe(false)
    expect(visits()).toBe(0)

    expect(phoneDoes('visit', darts)).toBe(true)
    expect(phoneDoes('visit', darts, { total_visits: 0 })).toBe(false) // sent twice
    expect(visits()).toBe(1)
  })

  it('plays two legs with a correction and a rematch', async () => {
    await open({ legsToWin: 2 }, ['T20 0 0', '0 0 0'], 'Mike')
    audio.playGameOn.mockClear()
    phoneDoes('visit', visit('1 D20 0'))
    expect(lastState()).toMatchObject({ status: 'leg_done', legs: [1, 0], leg: 2 })
    expect(screen.getByText('Leg gewonnen: Lars')).toBeInTheDocument()
    expect(phoneDoes('visit', visit('1 1 1'))).toBe(false)

    expect(phoneDoes('undo')).toBe(true)
    expect(lastState()).toMatchObject({ status: 'playing', total_visits: 2, leg: 1 })
    phoneDoes('visit', visit('1 D20 0'))
    expect(phoneDoes('next_leg')).toBe(true)
    expect(audio.playGameOn).toHaveBeenCalledTimes(1)
    expect(phoneDoes('next_leg')).toBe(false)
    expect(lastState().status).toBe('playing')

    phoneDoes('visit', visit('0 0 0'))
    phoneDoes('visit', visit('T20 0 0'))
    phoneDoes('visit', visit('0 0 0'))
    phoneDoes('visit', visit('1 D20 0'))
    expect(lastState()).toMatchObject({ status: 'finished', winner: 0 })
    expect(screen.getByText('Sieger: Lars')).toBeInTheDocument()

    const messages = published()
    expect(phoneDoes('rematch')).toBe(true)
    expect(messages.slice(-2)).toMatchObject([
      { type: 'state', state: { rematch_of: 'test', status: 'versus', total_visits: 0 } },
      { type: 'answer', done: true },
    ])
    expect(screen.getByText('Versus')).toBeInTheDocument()
    expect(loadMatch()?.rematchOf).toBe('test')
  })

  it('takes the entry back without waiting for the backend', async () => {
    await open({}, [], 'Mike')
    giveControl('Mike', [{ label: 'T20', value: 60 }])
    await click('Eingabe übernehmen')
    expect(published().at(-1)).toEqual({ type: 'take_over' })
    expect(screen.queryByText(PHONE)).toBeNull()
    expect(panel('Lars')).not.toHaveTextContent('(41)')

    // Sent before the backend knew about it
    giveControl('Mike')
    expect(screen.queryByText(PHONE)).toBeNull()
    expect(phoneDoes('visit', visit('T20 0 0'))).toBe(false)
    await enter('T20')
    expect(visits()).toBe(1)

    giveControl(null)
    giveControl('Mike')
    expect(screen.getByText(PHONE)).toBeInTheDocument()
  })

  it('repeats a lost takeover', async () => {
    await open({}, [], 'Mike')
    await click('Eingabe übernehmen')
    act(() => hostSocket().onclose?.())
    await wait(3000)
    act(() => hostSocket().onopen?.())
    expect(published().map(({ type }) => type)).toEqual(['state', 'take_over'])
  })

  it('drops darts of the main screen when a phone takes over', async () => {
    await open()
    fireEvent.click(button('T20'))
    expect(panel('Lars')).toHaveTextContent('(41)')
    giveControl('Mike')
    expect(panel('Lars')).not.toHaveTextContent('(41)')
    await click('Eingabe übernehmen')
    giveControl(null)
    expect(panel('Lars')).not.toHaveTextContent('(41)')
    await enter('20')
    expect(panel('Lars')).toHaveTextContent('81')
  })

  it('ignores darts of another visit', async () => {
    await open({}, [], 'Mike')
    giveControl('Mike', [{ label: 'T20', value: 60 }], { total_visits: 3 })
    expect(phoneDarts()).toBe('— — —')
  })

  it('can be used while the backend is down, and connects again', async () => {
    await open({}, [], 'Mike')
    act(() => hostSocket().onclose?.())
    expect(screen.queryByText(PHONE)).toBeNull()
    await enter('T20')
    await wait(3000)
    acceptHost('Mike')
    expect(lastState().total_visits).toBe(1)
    expect(screen.getByText(PHONE)).toBeInTheDocument()
  })

  it('disconnects when the page is left, as the browser may keep it', async () => {
    await open()
    const left = hostSocket()
    const close = vi.spyOn(left, 'close')
    fireEvent(window, new Event('pagehide'))
    expect(close).toHaveBeenCalledTimes(1)
    act(() => left.onclose?.())
    await wait(10_000)
    expect(hostSocket()).toBe(left)

    fireEvent(window, Object.assign(new Event('pageshow'), { persisted: true })) // back again
    expect(hostSocket()).not.toBe(left)
    acceptHost('Mike')
    expect(screen.getByText(PHONE)).toBeInTheDocument()
  })

  it('keeps its own buttons', async () => {
    await open({}, ['T20 0 0'], 'Mike')
    await click(UNDO)
    expect(lastState().total_visits).toBe(0)
    expect(screen.getByText(PHONE)).toBeInTheDocument()
    expect(button('Hauptmenü')).toBeInTheDocument()
  })

  it('shows the darts of the computer on the phone', async () => {
    await open(AGAINST_COMPUTER, [], 'Mike')
    phoneDoes('visit', visit('T20 0 0'))
    await wait()
    expect(phoneDoes('visit', visit('T20 0 0'))).toBe(false)
    await wait(1000)
    expect(lastState()).toMatchObject({ current: 1, computer_darts: ['20'] })
    expect(screen.getByText(PHONE)).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Darts des Computers' })).toBeInTheDocument()
    await wait(3000)
    expect(lastState()).toMatchObject({ current: 0, total_visits: 2, computer_darts: [] })
  })

  it('leaves the cameras to the phone', async () => {
    await open({}, [], 'Mike')
    act(() => giveControl('Mike'))
    switchOn()
    expect(sentEntries()).toEqual([])
    await click('Eingabe übernehmen')
    expect(sentEntries()).toEqual(['quickmatch:test 1 0 opened'])
  })

  it('claims the cameras only when it is known who enters', async () => {
    saveMatch(makeQuickmatch())
    render(<MemoryRouter><QuickmatchScreen /></MemoryRouter>)
    await wait()
    switchOn()
    expect(sentEntries()).toEqual([])
    acceptHost()
    expect(sentEntries()).toEqual(['quickmatch:test 1 0 opened'])
  })
})
