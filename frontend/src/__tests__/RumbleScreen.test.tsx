import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  endRumbleRefereeRole,
  getPlayers,
  getRumbleState,
  openRumble,
  recordRumbleVisit,
  startRumble,
  undoRumbleVisit,
} from '../api/client'
import type { Player, SpecialEventItem } from '../api/types'
import { useAudio } from '../hooks/useAudio'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import RumbleScreen from '../screens/RumbleScreen'
import { dart, passLock, report, sentEntries, switchOn } from './fakeCamera'
import { makeFinishedRumble, makeFinishRumble, makeRumble, makeRumbleVisit } from './rumbleFixtures'

vi.mock('../api/client', () => ({
  WS_BASE: 'ws://test',
  playerPhotoUrl: (path: string) => `/static/${path}`,
  endRumbleRefereeRole: vi.fn(),
  getPlayers: vi.fn(),
  getRumbleState: vi.fn(),
  openRumble: vi.fn(),
  recordRumbleVisit: vi.fn(),
  startRumble: vi.fn(),
  undoRumbleVisit: vi.fn(),
}))
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))
vi.mock('../hooks/useAudio', () => ({ useAudio: vi.fn() }))

const audio = {
  playScore: vi.fn(), playBust: vi.fn(), playWin: vi.fn(), playGameOn: vi.fn(), stop: vi.fn(),
}
const BULL: SpecialEventItem = { event_type: 'bull', bonus_value: 0, count: 1, tournament_count: 3 }
const NAMES = ['Anna', 'Ben', 'Cem', 'Dora']

let onEvent: ((event: WsEvent) => void) | undefined
/** Delivers an event of the Rumble channel. */
const emit = (type: string, data: object = {}) =>
  act(async () => onEvent?.({ type, data: { rumble_id: 1, ...data } }))

async function renderScreen() {
  render(
    <MemoryRouter initialEntries={['/rumble/1']}>
      <Routes>
        <Route path="/rumble/:rumbleId" element={<RumbleScreen />} />
        <Route path="/bracket" element={<p>Bracket page</p>} />
      </Routes>
    </MemoryRouter>,
  )
  await screen.findByRole('heading', { name: 'Rumble' })
}

const button = (name: string) => screen.getByRole('button', { name })
const click = (name: string) => userEvent.click(button(name))

describe('RumbleScreen', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(useAudio).mockReturnValue(audio)
    vi.mocked(useWebSocket).mockImplementation((channel, id, callback) => {
      if (channel === 'rumble' && id === 1) onEvent = callback
      return { lastEvent: null, isConnected: true }
    })
    vi.mocked(getPlayers).mockResolvedValue(
      NAMES.map((name, index) => ({ id: index + 1, name, photo_path: `${name}.png` }) as Player),
    )
    vi.mocked(getRumbleState).mockResolvedValue(makeRumble())
    vi.mocked(recordRumbleVisit).mockResolvedValue(makeRumbleVisit())
    vi.mocked(undoRumbleVisit).mockResolvedValue()
    vi.mocked(endRumbleRefereeRole).mockResolvedValue()
    vi.mocked(openRumble).mockResolvedValue()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // ---- start ----

  it('lets referees volunteer from now on', async () => {
    vi.mocked(getRumbleState).mockResolvedValue(makeRumble({ status: 'pending' }))
    await renderScreen()
    expect(openRumble).toHaveBeenCalledTimes(1)
    expect(openRumble).toHaveBeenCalledWith(1)
  })

  it('shows the order before the start and starts', async () => {
    vi.mocked(getRumbleState).mockResolvedValue(makeRumble({ status: 'pending' }))
    vi.mocked(startRumble).mockResolvedValue(makeRumble())
    await renderScreen()
    const items = screen.getAllByRole('listitem').map((item) => item.textContent)
    expect(items.map((text, index) => text.includes(NAMES[index]))).toEqual([true, true, true, true])
    expect(screen.queryByRole('button', { name: 'DEL' })).not.toBeInTheDocument()
    expect(audio.playGameOn).not.toHaveBeenCalled()

    vi.mocked(getRumbleState).mockResolvedValue(makeRumble())
    await click('Rumble starten')
    expect(startRumble).toHaveBeenCalledWith(1)
    expect(await screen.findByRole('button', { name: 'DEL' })).toBeInTheDocument()
    expect(audio.playGameOn).toHaveBeenCalledTimes(1)
  })

  it('shows why the start has failed', async () => {
    vi.mocked(getRumbleState).mockResolvedValue(makeRumble({ status: 'pending' }))
    vi.mocked(startRumble).mockRejectedValue(new Error('Die Eingabe läuft gerade über das Handy.'))
    await renderScreen()
    await click('Rumble starten')
    expect(await screen.findByRole('alert')).toHaveTextContent('über das Handy')
    expect(button('Rumble starten')).toBeEnabled()
  })

  // ---- entry ----

  it('sends the visit of the current player', async () => {
    await renderScreen()
    await click('T20')
    vi.mocked(getRumbleState).mockResolvedValue(makeRumble({ total_visits: 1, current_player_id: 2, hurdle: 60 }))
    await click('✓')
    expect(recordRumbleVisit).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ player_id: 1, known_visits: 0, dart1: 60, dart_bands: ['triple', 'miss', 'miss'] }),
    )
    await waitFor(() => expect(screen.getByLabelText('Dart 1: leer')).toBeInTheDocument())
    expect(screen.getByLabelText('Hürde 60')).toBeInTheDocument()
  })

  it.each([
    ['score', makeRumbleVisit(), 'playScore'],
    ['bust', makeRumbleVisit({ is_bust: true, total: 0, new_target: null }), 'playBust'],
    ['checkout', makeRumbleVisit({ is_checkout: true, eliminated_ids: [2] }), 'playWin'],
  ] as const)('announces a %s', async (_name, visit, sound) => {
    vi.mocked(recordRumbleVisit).mockResolvedValue(visit)
    await renderScreen()
    await click('T20')
    await click('✓')
    await waitFor(() => expect(audio[sound]).toHaveBeenCalledTimes(1))
    if (sound === 'playScore') expect(audio.playScore).toHaveBeenCalledWith(60)
    const others = (['playScore', 'playBust', 'playWin'] as const).filter((name) => name !== sound)
    others.forEach((name) => expect(audio[name]).not.toHaveBeenCalled())
  })

  it('keeps the entered darts if saving fails', async () => {
    vi.mocked(recordRumbleVisit).mockRejectedValue(new Error('Keine Verbindung'))
    await renderScreen()
    await click('T20')
    await click('✓')
    expect(await screen.findByRole('alert')).toHaveTextContent('Keine Verbindung')
    expect(screen.getByLabelText('Dart 1: T20')).toBeInTheDocument()
    await waitFor(() => expect(button('✓')).toBeEnabled())
  })

  it('shows the suggestion only in finish mode', async () => {
    vi.mocked(getRumbleState).mockResolvedValue(
      makeFinishRumble({ finish_plan: { 3: { 40: '20 D10' } } }),
    )
    await renderScreen()
    const checkout = () => screen.queryByLabelText('Checkout-Vorschlag')
    const finish = () => screen.queryByLabelText('Finish in dieser Aufnahme')
    expect(checkout()).toHaveTextContent('D20')
    expect(finish()).toHaveTextContent('Jetzt: 20 D10')
    await click('20')
    expect(checkout()).toHaveTextContent('D10')
    expect(finish()).not.toBeInTheDocument()

    vi.mocked(getRumbleState).mockResolvedValue(
      makeFinishRumble({ current_player_id: 2, total_visits: 5, checkout_suggestion: null }),
    )
    await emit('checkout_update')
    expect(checkout()).not.toBeInTheDocument()
    await click('20')
    expect(checkout()).not.toBeInTheDocument()
  })

  it('shows the points that are still needed in setup mode', async () => {
    await renderScreen()
    expect(screen.getByLabelText('Hürde 26')).toBeInTheDocument()
    expect(screen.getByText('noch min 27')).toBeInTheDocument()
    await click('14')
    expect(screen.getByText('noch min 13')).toBeInTheDocument()
    expect(screen.getByText('14 geworfen')).toBeInTheDocument()
    await click('12')
    expect(screen.getByText('noch min 1')).toBeInTheDocument()
    await click('1')
    expect(screen.getByText('Hürde geschafft')).toBeInTheDocument()
  })

  it('shows the own rest instead of the hurdle in finish mode', async () => {
    vi.mocked(getRumbleState).mockResolvedValue(makeFinishRumble())
    await renderScreen()
    expect(screen.getByLabelText('Finish 40')).toBeInTheDocument()
    expect(screen.queryByText('Hürde')).not.toBeInTheDocument()
    expect(screen.queryByText(/noch min/)).not.toBeInTheDocument()
    await click('20')
    expect(screen.getByLabelText('Rest von 40 20')).toBeInTheDocument()
    await click('T20')
    expect(screen.getByLabelText('Überworfen 40')).toBeInTheDocument()
  })

  it('corrects the last visit', async () => {
    vi.mocked(getRumbleState).mockResolvedValue(makeFinishedRumble())
    await renderScreen()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    vi.mocked(getRumbleState).mockResolvedValue(makeFinishRumble())
    await click('↩ Letzten Wurf korrigieren')
    expect(undoRumbleVisit).toHaveBeenCalledWith(1, 6)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('offers no correction before the first visit', async () => {
    await renderScreen()
    expect(screen.queryByRole('button', { name: /korrigieren/ })).not.toBeInTheDocument()
  })

  // ---- eliminations ----

  const elimination = makeRumbleVisit({ is_checkout: true, eliminated_ids: [2, 4] })

  it('shows who is out after the popups', async () => {
    await renderScreen()
    vi.useFakeTimers()
    await emit('rumble_visit', { ...elimination, source: 'phone', special_events: [BULL] })
    expect(screen.getByRole('status')).toHaveTextContent('Bull')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await act(async () => vi.advanceTimersByTime(2000))
    const dialog = within(screen.getByRole('dialog', { name: 'Raus!' }))
    expect(dialog.getByText('Ben')).toBeInTheDocument()
    expect(dialog.getByText('Dora')).toBeInTheDocument()
    expect(dialog.getByAltText('Ben')).toHaveAttribute('src', '/static/Ben.png')
  })

  it('closes the overlay by itself', async () => {
    await renderScreen()
    vi.useFakeTimers()
    await emit('rumble_visit', { ...elimination, source: 'phone' })
    await act(async () => vi.advanceTimersByTime(5900))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await act(async () => vi.advanceTimersByTime(200))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('closes the overlay with "Weiter"', async () => {
    await renderScreen()
    await emit('rumble_visit', { ...elimination, source: 'phone' })
    await click('Weiter')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('goes on while the overlay is visible', async () => {
    await renderScreen()
    await emit('rumble_visit', { ...elimination, source: 'phone' })
    await emit('rumble_visit', { ...makeRumbleVisit({ player_id: 3, total: 41 }), source: 'phone' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(audio.playScore).toHaveBeenCalledTimes(1)
    expect(audio.playScore).toHaveBeenCalledWith(41)
  })

  it('shows the full time for an elimination that follows another one', async () => {
    await renderScreen()
    vi.useFakeTimers()
    await emit('rumble_visit', { ...elimination, source: 'phone' })
    await act(async () => vi.advanceTimersByTime(4000))
    await emit('rumble_visit', { ...elimination, eliminated_ids: [3], source: 'phone' })
    await act(async () => vi.advanceTimersByTime(4000))
    expect(within(screen.getByRole('dialog')).getByText('Cem')).toBeInTheDocument()
  })

  it('shows the winner', async () => {
    vi.mocked(getRumbleState).mockResolvedValue(makeFinishedRumble())
    await renderScreen()
    const dialog = screen.getByRole('dialog', { name: 'Rumble-Sieger: Cem' })
    expect(within(dialog).getByAltText('Cem')).toBeInTheDocument()
    expect(audio.playGameOn).not.toHaveBeenCalled()
    await click('Zum Bracket')
    expect(screen.getByText('Bracket page')).toBeInTheDocument()
  })

  it('shows only the winner after the last checkout', async () => {
    await renderScreen()
    vi.mocked(getRumbleState).mockResolvedValue(makeFinishedRumble())
    const last = makeRumbleVisit({ player_id: 3, is_checkout: true, eliminated_ids: [1], winner_id: 3 })
    await emit('rumble_visit', { ...last, source: 'phone' })
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByRole('dialog', { name: 'Rumble-Sieger: Cem' })).toBeInTheDocument()
  })

  describe('song of the winner', () => {
    const last = makeRumbleVisit({ player_id: 3, is_checkout: true, eliminated_ids: [1], winner_id: 3 })

    beforeEach(() => {
      vi.mocked(getPlayers).mockResolvedValue(
        NAMES.map((name, index) => ({ id: index + 1, name, photo_path: null, music_path: `${name}.mp3` } as Player)),
      )
    })

    it('is played after the last checkout entered on the phone', async () => {
      await renderScreen()
      vi.mocked(getRumbleState).mockResolvedValue(makeFinishedRumble())
      await emit('rumble_visit', { ...last, source: 'phone' })
      expect(audio.playWin).toHaveBeenCalledExactlyOnceWith('Cem.mp3')
      expect(audio.stop).not.toHaveBeenCalled()
    })

    it('is played after the last checkout entered on the main screen', async () => {
      vi.mocked(recordRumbleVisit).mockResolvedValue(last)
      await renderScreen()
      await click('T20')
      vi.mocked(getRumbleState).mockResolvedValue(makeFinishedRumble())
      await click('✓')
      expect(await screen.findByRole('dialog', { name: 'Rumble-Sieger: Cem' })).toBeInTheDocument()
      expect(audio.playWin).toHaveBeenCalledExactlyOnceWith('Cem.mp3')
    })

    it('is not played after any other checkout', async () => {
      await renderScreen()
      await emit('rumble_visit', { ...elimination, source: 'phone' })
      expect(audio.playWin).toHaveBeenCalledExactlyOnceWith(null)
    })

    it('stops when the last visit is corrected on the main screen', async () => {
      vi.mocked(getRumbleState).mockResolvedValue(makeFinishedRumble())
      await renderScreen()
      expect(audio.playWin).not.toHaveBeenCalled()
      vi.mocked(getRumbleState).mockResolvedValue(makeRumble())
      await userEvent.click(screen.getByRole('button', { name: /korrigieren/ }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(audio.stop).toHaveBeenCalledTimes(1)
    })

    it.each(['visit_undone', 'rumble_state'])('stops after a correction (%s)', async (type) => {
      await renderScreen()
      vi.mocked(getRumbleState).mockResolvedValue(makeFinishedRumble())
      await emit('rumble_visit', { ...last, source: 'phone' })
      vi.mocked(getRumbleState).mockResolvedValue(makeRumble())
      await emit(type)
      expect(audio.stop).toHaveBeenCalledTimes(1)
    })
  })

  // ---- phone referee ----

  const withReferee = { referee_id: 9, referee_name: 'Lena' }

  it('follows the phone', async () => {
    vi.mocked(getRumbleState).mockResolvedValue(makeFinishRumble(withReferee))
    await renderScreen()
    await emit('darts_pending', { darts: [{ label: '20', value: 20 }] })
    expect(within(screen.getByLabelText('Darts vom Handy')).getByText('20')).toBeInTheDocument()
    expect(screen.getByText('Rest 20 von 40')).toBeInTheDocument()

    await emit('rumble_visit', { ...makeRumbleVisit({ total: 20 }), source: 'phone' })
    expect(audio.playScore).toHaveBeenCalledTimes(1)
    expect(within(screen.getByLabelText('Darts vom Handy')).queryByText('20')).not.toBeInTheDocument()
  })

  it('does not repeat its own visit', async () => {
    await renderScreen()
    const loads = vi.mocked(getRumbleState).mock.calls.length
    await emit('rumble_visit', { ...elimination, special_events: [BULL], source: 'laptop' })
    expect(getRumbleState).toHaveBeenCalledTimes(loads + 1)
    expect(audio.playWin).not.toHaveBeenCalled()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('replaces the entry with the referee', async () => {
    vi.mocked(getRumbleState).mockResolvedValue(makeFinishRumble(withReferee))
    await renderScreen()
    expect(screen.getByText('Schiedsrichter: Lena')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'DEL' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /korrigieren/ })).not.toBeInTheDocument()

    vi.mocked(getRumbleState).mockResolvedValue(makeFinishRumble())
    await click('Eingabe übernehmen')
    expect(endRumbleRefereeRole).toHaveBeenCalledWith(1)
    expect(await screen.findByRole('button', { name: 'DEL' })).toBeInTheDocument()
  })

  it('lets only the referee start', async () => {
    vi.mocked(getRumbleState).mockResolvedValue(makeRumble({ status: 'pending', ...withReferee }))
    await renderScreen()
    expect(screen.queryByRole('button', { name: 'Rumble starten' })).not.toBeInTheDocument()

    vi.mocked(getRumbleState).mockResolvedValue(makeRumble(withReferee))
    await emit('rumble_state')
    expect(audio.playGameOn).toHaveBeenCalledTimes(1)
  })

  it('takes back a visit with the phone', async () => {
    await renderScreen()
    await emit('rumble_visit', { ...elimination, source: 'phone' })
    await emit('visit_undone')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('leaves the finished Rumble when the referee is done', async () => {
    vi.mocked(getRumbleState).mockResolvedValue(makeFinishedRumble(withReferee))
    await renderScreen()
    await emit('referee_update', { referee_id: null, referee_name: null, released_by: 'phone' })
    expect(screen.getByText('Bracket page')).toBeInTheDocument()
  })

  it('shows an error if the Rumble cannot be loaded', async () => {
    vi.mocked(getRumbleState).mockRejectedValue(new Error('Rumble 1 not found'))
    render(
      <MemoryRouter initialEntries={['/rumble/1']}>
        <Routes>
          <Route path="/rumble/:rumbleId" element={<RumbleScreen />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Rumble 1 not found')
  })

  // ---- cameras ----

  describe('with cameras', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['performance'] })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('enters a visit', async () => {
      vi.mocked(getRumbleState).mockResolvedValue(makeFinishRumble())
      await renderScreen()
      switchOn([dart(1, '20', '5')])
      expect(sentEntries()).toEqual(['rumble:1 1 4 opened'])
      expect(screen.getByText('Kamera bereit')).toBeInTheDocument()
      expect(screen.getByLabelText('Rest von 40 20')).toBeInTheDocument()
      vi.mocked(getRumbleState).mockResolvedValue(
        makeFinishRumble({ total_visits: 5, current_player_id: 3 }),
      )
      passLock()
      await click('Bestätigen (1 unsicher)')
      expect(recordRumbleVisit).toHaveBeenCalledExactlyOnceWith(
        1,
        expect.objectContaining({ player_id: 1, known_visits: 4, dart1: 20 }),
      )
      expect(await screen.findByLabelText('Finish 60')).toBeInTheDocument()
      expect(button('Dart 1: leer')).toBeInTheDocument()
      report([dart(2, '19')])
      expect(screen.getByLabelText('Rest von 60 41')).toBeInTheDocument()
      expect(sentEntries()).toEqual(['rumble:1 1 4 opened', 'rumble:1 1 5'])
    })

    it('keeps the darts and the score if saving fails', async () => {
      vi.mocked(recordRumbleVisit).mockRejectedValue(new Error('Keine Verbindung'))
      await renderScreen()
      switchOn([dart(1, '20')])
      passLock()
      await click('✓')
      expect(await screen.findByRole('alert')).toHaveTextContent('Keine Verbindung')
      expect(button('Dart 1: 20')).toBeInTheDocument()
      expect(screen.getByText('20 geworfen')).toBeInTheDocument()
    })

    it('enters nothing before the start', async () => {
      vi.mocked(getRumbleState).mockResolvedValue(makeRumble({ status: 'pending' }))
      await renderScreen()
      switchOn()
      expect(sentEntries()).toEqual([])
    })

    it('leaves the cameras to the phone and gets the darts after taking over', async () => {
      vi.mocked(getRumbleState).mockResolvedValue(makeRumble(withReferee))
      await renderScreen()
      switchOn([], 'elsewhere')
      expect(sentEntries()).toEqual([])
      vi.mocked(getRumbleState).mockResolvedValue(makeRumble())
      await click('Eingabe übernehmen')
      await screen.findByRole('button', { name: 'DEL' })
      expect(sentEntries()).toEqual(['rumble:1 1 0 opened'])
      report([dart(1, 'T20')])
      expect(screen.getByText('60 geworfen')).toBeInTheDocument()
      // The event can be slower than the answer to the takeover.
      await emit('referee_update', { referee_id: null, referee_name: null, released_by: 'laptop' })
      expect(button('Dart 1: T20')).toBeInTheDocument()
      expect(screen.getByText('60 geworfen')).toBeInTheDocument()

      vi.mocked(getRumbleState).mockResolvedValue(makeRumble(withReferee))
      await emit('referee_update', { ...withReferee, released_by: null })
      vi.mocked(getRumbleState).mockResolvedValue(makeRumble())
      await click('Eingabe übernehmen')
      await screen.findByRole('button', { name: 'DEL' })
      expect(screen.queryByText('60 geworfen')).not.toBeInTheDocument()
    })

    it('takes the cameras over from another device', async () => {
      await renderScreen()
      switchOn([], 'elsewhere')
      expect(screen.getByText('Kamera wird an einem anderen Gerät benutzt')).toBeInTheDocument()
      await click('Hier benutzen')
      expect(sentEntries()).toEqual(['rumble:1 1 0 opened', 'rumble:1 1 0 opened'])
      report([dart(1, 'T20')])
      expect(screen.queryByText('Kamera wird an einem anderen Gerät benutzt')).toBeNull()
      expect(button('Dart 1: T20')).toBeInTheDocument()
    })

    it('looks as before with the cameras off', async () => {
      await renderScreen()
      const before = document.body.innerHTML
      switchOn([], 'off')
      expect(document.body.innerHTML).toBe(before)
    })
  })
})
