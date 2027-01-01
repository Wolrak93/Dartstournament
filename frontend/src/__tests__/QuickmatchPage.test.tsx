import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/ApiError'
import {
  claimQuickmatch,
  getLiveQuickmatch,
  getQuickmatchAdvice,
  releaseQuickmatch,
  sendQuickmatchAction,
  sendQuickmatchDarts,
} from '../api/client'
import type { LiveQuickmatch } from '../api/types'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import { setToken } from '../mobile/mobileAuth'
import QuickmatchPage from '../mobile/quickmatch/QuickmatchPage'
import { dart, sentEntries, switchOn } from './fakeCamera'
import { makeLive } from './liveQuickmatchFixtures'

vi.mock('../api/client', () => ({
  WS_BASE: 'ws://test',
  claimQuickmatch: vi.fn(),
  getLiveQuickmatch: vi.fn(),
  getQuickmatchAdvice: vi.fn(),
  releaseQuickmatch: vi.fn(),
  sendQuickmatchAction: vi.fn(),
  sendQuickmatchDarts: vi.fn(),
}))
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))

let lastEvent: WsEvent | null

/** What the server returns from now on. */
const serve = (quickmatch: LiveQuickmatch | null) =>
  vi.mocked(getLiveQuickmatch).mockResolvedValue({ quickmatch })

const page = () => (
  <MemoryRouter initialEntries={['/mobile/quickmatch']}>
    <Routes>
      <Route path="/mobile/quickmatch" element={<QuickmatchPage />} />
      <Route path="/mobile/spiele" element={<p>Spiele page</p>} />
    </Routes>
  </MemoryRouter>
)

const tap = async (...names: string[]) => {
  for (const name of names) await userEvent.click(await screen.findByRole('button', { name }))
}
const CONTROL = { controller_id: null, controller_name: null }
const COMPUTER = { kind: 'computer', name: 'Computer', player_id: null } as const
const LARS = { kind: 'human', name: 'Lars', player_id: 1 } as const

/** Opens the page and returns a function that tells it about a new state. */
async function open(quickmatch: LiveQuickmatch | null = makeLive()) {
  serve(quickmatch)
  const { rerender } = render(page())
  await waitFor(() => expect(screen.queryByText('Lädt…')).toBeNull())
  return async (next: LiveQuickmatch | null) => {
    serve(next)
    lastEvent = { type: 'quickmatch_update', data: undefined }
    await act(async () => rerender(page()))
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  lastEvent = null
  localStorage.clear()
  setToken('t', 7, 'Lena')
  vi.mocked(useWebSocket).mockImplementation(() => ({ lastEvent, isConnected: true }))
  vi.mocked(getQuickmatchAdvice).mockResolvedValue({
    checkout_suggestion: { text: 'T20 T19 D12' },
    checkout_plan: { 2: { 81: 'T19 D12' } },
    finish_plan: { 2: { 81: 'T15 D18' } },
  })
  for (const action of [
    claimQuickmatch, releaseQuickmatch, sendQuickmatchAction, sendQuickmatchDarts,
  ]) {
    vi.mocked(action as () => Promise<void>).mockResolvedValue()
  }
})

describe('entry', () => {
  it('sends a visit, with misses for darts that were not thrown', async () => {
    await open()
    expect(useWebSocket).toHaveBeenCalledWith('quickmatch', 'live')
    expect(screen.getByRole('group', { name: 'Spielstand' })).toHaveTextContent('Lars141Gast201')
    expect(await screen.findByText(/T20 T19 D12/)).toHaveTextContent('Lars wirft · T20 T19 D12')
    expect(getQuickmatchAdvice).toHaveBeenCalledWith(1, 141, false)

    await tap('Triple', 'T20')
    expect(screen.getByText('(81)')).toBeInTheDocument()
    expect(screen.getByText('Lars wirft').parentElement).toHaveTextContent('T19 D12')
    expect(screen.getByText('Jetzt: T15 D18')).toBeInTheDocument()
    await waitFor(() =>
      expect(sendQuickmatchDarts).toHaveBeenLastCalledWith('qm', 2, [{ label: 'T20', value: 60 }]),
    )

    serve(makeLive({ total_visits: 3, current: 1, remaining: [81, 201] }))
    await tap('Bestätigen')
    expect(sendQuickmatchAction).toHaveBeenCalledExactlyOnceWith({
      match: 'qm',
      total_visits: 2,
      action: 'visit',
      darts: [
        { value: 60, band: 'triple' },
        { value: 0, band: 'miss' },
        { value: 0, band: 'miss' },
      ],
    })
    expect(await screen.findByText('Gast wirft')).toBeInTheDocument()
    expect(getQuickmatchAdvice).toHaveBeenLastCalledWith(null, 201, false)
    expect(screen.getByRole('button', { name: 'Bestätigen' })).toBeDisabled()
  })

  it('clears the darts on the main screen that it has lost itself, e.g. by a reload', async () => {
    await open()
    await waitFor(() => expect(sendQuickmatchDarts).toHaveBeenCalledExactlyOnceWith('qm', 2, []))
  })

  it('shows Single-Out, legs and sets', async () => {
    await open(
      makeLive({ single_out: true, legs_to_win: 2, sets_to_win: 2, legs: [1, 0], sets: [0, 1] }),
    )
    expect(screen.getByText(/Lars wirft/).parentElement).toHaveTextContent('· Single-Out')
    expect(screen.getByText('Sätze 0 : 1')).toBeInTheDocument()
    expect(screen.getByText('Legs 1 : 0')).toBeInTheDocument()
  })

  it('corrects the last visit', async () => {
    await open()
    serve(makeLive({ total_visits: 1, current: 1, can_undo: false }))
    await tap('↩ Letzten Wurf korrigieren')
    expect(sendQuickmatchAction).toHaveBeenCalledWith({
      match: 'qm', total_visits: 2, action: 'undo', darts: [],
    })
    expect(await screen.findByText('Gast wirft')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /korrigieren/ })).toBeNull()
  })

  it('takes the darts of the cameras', async () => {
    const update = await open()
    switchOn([dart(1, 'T20')])
    expect(sentEntries()).toEqual(['quickmatch:qm 1 2 opened'])
    expect(screen.getByText('(81)')).toBeInTheDocument()
    await update(makeLive({ total_visits: 3, leg: 2, current: 1 }))
    expect(sentEntries().at(-1)).toBe('quickmatch:qm 2 3')
  })

  it('shows the darts of the computer and waits', async () => {
    const sides: LiveQuickmatch['sides'] = [LARS, COMPUTER]
    const update = await open(makeLive({ sides, current: 1, computer_darts: ['T20', '5'] }))
    const darts = screen.getByRole('list', { name: 'Darts des Computers' })
    expect(within(darts).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'T20', '5', '–',
    ])
    expect(screen.getByText('Computer wirft …')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Eingabe' })).toBeNull()
    expect(getQuickmatchAdvice).not.toHaveBeenCalled()
    await update(makeLive({ sides, total_visits: 3 }))
    expect(screen.getByRole('region', { name: 'Eingabe' })).toBeInTheDocument()
  })
})

describe('between and after the legs', () => {
  it('starts the next leg', async () => {
    await open(makeLive({ status: 'leg_done', legs_to_win: 2, legs: [1, 0], current: 1 }))
    expect(screen.getByText('Legs 1 : 0')).toBeInTheDocument()
    expect(screen.getByText('Gast beginnt das nächste Leg.')).toBeInTheDocument()
    serve(makeLive({ legs_to_win: 2, legs: [1, 0], current: 1 }))
    await tap('Leg starten')
    expect(vi.mocked(sendQuickmatchAction).mock.calls[0][0].action).toBe('next_leg')
    expect(await screen.findByText('Gast wirft')).toBeInTheDocument()
  })

  it('starts the rematch and keeps the entry', async () => {
    const update = await open(makeLive({ status: 'finished', winner: 1 }))
    expect(screen.getByText('Sieger: Gast')).toBeInTheDocument()
    serve(makeLive({ match: 'next', rematch_of: 'qm', status: 'versus', total_visits: 0, can_undo: false }))
    await tap('Revanche')
    expect(vi.mocked(sendQuickmatchAction).mock.calls[0][0].action).toBe('rematch')
    expect(await screen.findByText('Gleich geht es los …')).toBeInTheDocument()
    await update(makeLive({ match: 'next', total_visits: 0, can_undo: false }))
    expect(screen.getByRole('region', { name: 'Eingabe' })).toBeInTheDocument()
  })
})

describe('problems', () => {
  const visitOnce = async () => tap('20', 'Bestätigen')

  it('recognises a visit whose answer got lost', async () => {
    for (const error of [new TypeError('offline'), new ApiError('Zu spät', 'no_answer')]) {
      vi.mocked(sendQuickmatchAction).mockRejectedValueOnce(error)
    }
    const update = await open()
    serve(makeLive({ total_visits: 3, current: 1 }))
    await visitOnce()
    expect(await screen.findByText('Gast wirft')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()

    // The main screen needs longer than the request
    await visitOnce()
    expect(await screen.findByRole('alert')).toHaveTextContent('Zu spät')
    await update(makeLive({ total_visits: 4 }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows a refused action together with the new state', async () => {
    const text = 'Der Spielstand hat sich geändert. Bitte prüfe ihn.'
    vi.mocked(sendQuickmatchAction).mockRejectedValue(new ApiError(text, 'stale_visit'))
    await open()
    serve(makeLive({ total_visits: 3, current: 1 }))
    await visitOnce()
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    expect(screen.getByText('Gast wirft')).toBeInTheDocument()
  })

  it('loads again after a failure', async () => {
    vi.mocked(getLiveQuickmatch).mockRejectedValueOnce(new TypeError('offline'))
    vi.mocked(getLiveQuickmatch).mockResolvedValue({ quickmatch: makeLive() })
    render(page())
    expect(await screen.findByRole('alert')).toHaveTextContent('konnte nicht geladen werden')
    await tap('Erneut versuchen')
    expect(await screen.findByText('Lars wirft')).toBeInTheDocument()
  })

  it('loads again when the phone is unlocked', async () => {
    await open()
    serve(makeLive({ total_visits: 3, current: 1 }))
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(await screen.findByText('Gast wirft')).toBeInTheDocument()
  })
})

describe('without the entry', () => {
  it('hands it back', async () => {
    await open()
    await tap('Eingabe abgeben', 'Ja, abgeben')
    expect(releaseQuickmatch).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Spiele page')).toBeInTheDocument()
  })

  it('can take it again from another phone or the main screen', async () => {
    const update = await open()
    await update(makeLive({ controller_id: 2, controller_name: 'Mike' }))
    expect(screen.getByText('Mike hat gerade die Eingabe.')).toBeInTheDocument()
    await update(makeLive(CONTROL))
    expect(screen.getByText('Der Hauptbildschirm hat gerade die Eingabe.')).toBeInTheDocument()

    vi.mocked(claimQuickmatch).mockRejectedValueOnce(new ApiError('Nicht offen.', 'not_open'))
    await tap('Eingabe übernehmen')
    expect(await screen.findByRole('alert')).toHaveTextContent('Nicht offen.')
    serve(makeLive())
    await tap('Eingabe übernehmen')
    expect(await screen.findByRole('region', { name: 'Eingabe' })).toBeInTheDocument()
  })

  it('waits while the main screen is closed', async () => {
    const update = await open(makeLive({ is_open: false }))
    expect(screen.getByText(/auf dem Hauptbildschirm gerade nicht offen/)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Eingabe' })).toBeNull()
    await update(makeLive())
    expect(screen.getByRole('region', { name: 'Eingabe' })).toBeInTheDocument()
  })

  it('says that there is no quickmatch', async () => {
    await open(null)
    expect(screen.getByText('Gerade läuft kein Quickmatch.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Zu den Spielen' })).toBeInTheDocument()
  })
})
