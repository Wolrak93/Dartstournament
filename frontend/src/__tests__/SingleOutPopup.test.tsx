import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SingleOutPopup } from '../components/SingleOutPopup'

/** Must be kept in sync with the component. */
const DISPLAY_MS = 3000

describe('SingleOutPopup', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('announces Single-Out and what it means', () => {
    render(<SingleOutPopup onDone={vi.fn()} />)
    expect(screen.getByRole('status')).toHaveTextContent('Single-Out!')
    expect(screen.getByRole('status')).toHaveTextContent('Ab jetzt zählt jedes Feld als Finish')
  })

  it('closes by itself, also if the parent renders again in the meantime', () => {
    const onDone = vi.fn()
    const { rerender } = render(<SingleOutPopup onDone={vi.fn()} />)
    act(() => vi.advanceTimersByTime(DISPLAY_MS - 100))
    rerender(<SingleOutPopup onDone={onDone} />)
    expect(onDone).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(100))
    expect(onDone).toHaveBeenCalledTimes(1)
  })
})
