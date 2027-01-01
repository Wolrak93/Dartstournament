import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CameraFieldSelector from '../camera/CameraFieldSelector'
import type { CameraDart } from '../camera/slots'
import type { CameraState } from '../camera/useCameraEntry'
import { dart, passLock } from './fakeCamera'

const removeDart = vi.fn()
const reportEmpty = vi.fn()
const onConfirm = vi.fn()

interface Props {
  darts: CameraDart[]
  state?: CameraState
  disabled?: boolean
  visit?: number
  missingSince?: number | null
}

/** Shows what the parent was told last. */
function Entry({
  darts,
  state = 'ready',
  disabled = false,
  visit = 0,
  missingSince = null,
}: Props) {
  const [text, setText] = useState('0 in 0')
  return (
    <>
      <p data-testid="reported">{text}</p>
      <CameraFieldSelector
        key={visit}
        camera={{
          state,
          isOn: true,
          isConnected: missingSince === null,
          missingSince,
          darts,
          removeDart,
          reportEmpty,
          takeOver: vi.fn(),
        }}
        onConfirm={onConfirm}
        onDartsChange={(total, count) => setText(`${total} in ${count}`)}
        disabled={disabled}
      />
    </>
  )
}

const reported = () => screen.getByTestId('reported').textContent
const click = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const slots = () =>
  screen.getAllByRole('button', { name: /^Dart/ }).map((slot) => slot.getAttribute('aria-label'))
const findPicker = () => screen.queryByRole('group', { name: 'Welches Feld?' })

describe('CameraFieldSelector', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers({ toFake: ['performance'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('fills the slots and reports the score', async () => {
    const { rerender } = render(<Entry darts={[]} />)
    expect(slots()).toEqual(['Dart 1: leer', 'Dart 2: leer', 'Dart 3: leer'])
    expect(screen.getByRole('button', { name: '✓' })).toBeDisabled()
    rerender(<Entry darts={[dart(1, 'T20')]} />)
    expect(reported()).toBe('60 in 1')
    await click('5')
    expect(reported()).toBe('65 in 2')
    await click('✓') // too early
    expect(onConfirm).not.toHaveBeenCalled()
    passLock()
    await click('✓')
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ label: 'T20' }),
      expect.objectContaining({ label: '5' }),
      null,
    ])
    // The parent gives it a new key after saving; until then the darts stay.
    expect(slots()).toEqual(['Dart 1: T20', 'Dart 2: 5', 'Dart 3: leer'])
  })

  it('marks an unsure dart until a field is chosen', async () => {
    render(<Entry darts={[dart(1, 'T20'), dart(2, '5', '20'), dart(3, '1', '18')]} />)
    expect(screen.getByRole('button', { name: 'Dart 2: 5, unsicher' })).toHaveTextContent('5 ?')
    expect(screen.getByRole('button', { name: 'Bestätigen (2 unsicher)' })).toBeEnabled()
    await click('Dart 1: T20')
    expect(findPicker()).toBeNull()
    await click('Dart 2: 5, unsicher')
    const names = within(findPicker()!).getAllByRole('button').map((field) => field.textContent)
    expect(names).toEqual(['5', '20'])
    await userEvent.click(within(findPicker()!).getByRole('button', { name: '20' }))
    expect(findPicker()).toBeNull()
    expect(reported()).toBe('81 in 3')
    await click('Dart 3: 1, unsicher')
    await click('D18') // one of the normal fields
    expect(slots()).toEqual(['Dart 1: T20', 'Dart 2: 20', 'Dart 3: D18'])
    expect(screen.getByRole('button', { name: '✓' })).toBeEnabled()
    expect(removeDart).not.toHaveBeenCalled()
  })

  it('accepts no field if all slots are full and none is selected', async () => {
    render(<Entry darts={[dart(1, '1'), dart(2, '2'), dart(3, '3')]} />)
    expect(screen.getByRole('button', { name: 'T20' })).toBeDisabled()
    await click('Dart 1: 1')
    await click('T20')
    expect(slots()).toEqual(['Dart 1: T20', 'Dart 2: 2', 'Dart 3: 3'])
  })

  it('deletes the selected dart, otherwise the last one', async () => {
    render(<Entry darts={[dart(1, '1'), dart(2, '2')]} />)
    await click('3')
    await click('DEL')
    expect(removeDart).not.toHaveBeenCalled() // entered by hand
    await click('Dart 1: 1')
    await click('DEL')
    expect(removeDart).toHaveBeenCalledExactlyOnceWith(1)
    expect(slots()).toEqual(['Dart 1: 2', 'Dart 2: leer', 'Dart 3: leer'])
    expect(reported()).toBe('2 in 1')
  })

  it('takes camera darts, but no others, while it is disabled', () => {
    const { rerender } = render(<Entry darts={[]} disabled />)
    rerender(<Entry darts={[dart(1, '5', '20')]} disabled />)
    expect(reported()).toBe('5 in 1')
    for (const name of ['Dart 1: 5, unsicher', 'DEL', 'Bestätigen (1 unsicher)', 'T20']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
  })

  it('starts with the darts that are there, also in StrictMode', () => {
    render(<Entry darts={[dart(1, 'T20')]} />, { wrapper: StrictMode })
    expect(reported()).toBe('60 in 1')
  })

  it('takes its darts back when it makes room for the next visit', () => {
    const { rerender } = render(<Entry darts={[dart(1, 'T20')]} />)
    rerender(<Entry darts={[]} visit={1} />)
    expect(reported()).toBe('0 in 0')
  })

  it('does not fill in darts again that were corrected or typed during an outage', async () => {
    const landed = [dart(1, '1'), dart(2, '5')]
    const { rerender } = render(<Entry darts={landed.slice(0, 1)} />)
    rerender(<Entry darts={landed.slice(0, 1)} missingSince={performance.now()} />)
    expect(
      screen.getByText('Keine Verbindung zur Kamera – bitte von Hand eingeben'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Board ist leer' })).toBeNull()
    await click('Dart 1: 1')
    await click('T20')
    rerender(<Entry darts={landed} />)
    expect(slots()).toEqual(['Dart 1: T20', 'Dart 2: leer', 'Dart 3: leer'])
    rerender(<Entry darts={[...landed, dart(3, '19')]} />)
    expect(slots()).toEqual(['Dart 1: T20', 'Dart 2: 19', 'Dart 3: leer'])
  })

  it('counts darts typed before the outage was noticed, but not before the last message', async () => {
    const { rerender } = render(<Entry darts={[]} />)
    await click('1')
    passLock(10)
    const lastMessage = performance.now()
    rerender(<Entry darts={[]} missingSince={lastMessage} />)
    rerender(<Entry darts={[dart(1, 'T20')]} />)
    expect(slots()).toEqual(['Dart 1: 1', 'Dart 2: T20', 'Dart 3: leer'])
    passLock(10)
    await click('5')
    rerender(<Entry darts={[dart(1, 'T20')]} missingSince={lastMessage + 5} />)
    rerender(<Entry darts={[dart(1, 'T20'), dart(2, '5')]} />)
    expect(slots()).toEqual(['Dart 1: 1', 'Dart 2: T20', 'Dart 3: 5'])
    await click('Dart 1: 1')
    await click('DEL')
    expect(slots()).toEqual(['Dart 1: T20', 'Dart 2: 5', 'Dart 3: leer'])
  })

  it('shows the state of the cameras', async () => {
    const { rerender } = render(<Entry darts={[]} state="board_unknown" />)
    expect(screen.getByText('Board leeren, dann tippen')).toBeInTheDocument()
    await click('Board ist leer')
    expect(reportEmpty).toHaveBeenCalledTimes(1)
    rerender(<Entry darts={[]} state="stopped" />)
    expect(screen.getByText('Kamera ausgefallen – bitte von Hand eingeben')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Board ist leer' })).toBeNull()
  })

  describe('button "Board ist leer"', () => {
    const QUESTION = 'Board wirklich leer?'

    it('asks first if the board is known to be empty', async () => {
      render(<Entry darts={[]} />)
      await click('Board ist leer')
      expect(screen.getByText(QUESTION)).toBeInTheDocument()
      expect(screen.queryByText('Kamera bereit')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Board ist leer' })).toBeNull()
      await click('Nein')
      expect(screen.queryByText(QUESTION)).toBeNull()
      expect(reportEmpty).not.toHaveBeenCalled()
      await click('Board ist leer')
      passLock()
      await click('Ja')
      expect(reportEmpty).toHaveBeenCalledTimes(1)
      expect(screen.queryByText(QUESTION)).toBeNull()
      expect(screen.getByText('Kamera bereit')).toBeInTheDocument()
    })

    it('does not take the second tap of a double tap as the answer', async () => {
      render(<Entry darts={[]} />)
      await click('Board ist leer')
      passLock(699)
      await click('Ja')
      expect(reportEmpty).not.toHaveBeenCalled()
      passLock(1)
      await click('Ja')
      expect(reportEmpty).toHaveBeenCalledTimes(1)
    })

    it('needs one tap if the board is unknown, except with camera darts in the slots', async () => {
      const { rerender } = render(<Entry darts={[]} state="board_unknown" />)
      await click('5')
      await click('Board ist leer')
      expect(reportEmpty).toHaveBeenCalledTimes(1)
      rerender(<Entry darts={[dart(1, 'T20')]} state="board_unknown" />)
      await click('Board ist leer')
      expect(screen.getByText(QUESTION)).toBeInTheDocument()
      expect(reportEmpty).toHaveBeenCalledTimes(1)
    })

    it.each<[string, Props]>([
      ['another state', { darts: [], state: 'board_unknown' }],
      ['the next visit', { darts: [], visit: 1 }],
      ['a lost connection', { darts: [], missingSince: 0 }],
    ])('forgets the question with %s', async (_, props) => {
      const { rerender } = render(<Entry darts={[]} />)
      await click('Board ist leer')
      expect(screen.getByText(QUESTION)).toBeInTheDocument()
      rerender(<Entry {...props} />)
      expect(screen.queryByText(QUESTION)).toBeNull()
      rerender(<Entry darts={[]} />)
      expect(screen.queryByText(QUESTION)).toBeNull()
      expect(screen.getByRole('button', { name: 'Board ist leer' })).toBeInTheDocument()
    })
  })
})
