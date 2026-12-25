import { describe, expect, it } from 'vitest'
import { currentCheckoutText } from '../utils/checkout'

const standard = (left: number, dartsLeft: number, singleOut: boolean) =>
  currentCheckoutText(
    { checkout_suggestion: null, checkout_plan: null, single_out_mode: singleOut },
    left + 20,
    { total: 20, count: 3 - dartsLeft },
  )

describe('standard checkouts in the middle of a visit', () => {
  it.each([
    [157, 2, false, 'T20 T19 → Rest 40'],
    [97, 1, false, 'T19 → Rest 40'],
    [97, 2, false, 'T19 D20'],
    [157, 2, true, 'T20 T20 → Rest 37'],
    [97, 1, true, 'T20 → Rest 37'],
    [60, 1, true, 'T20'],
  ])('%i left with %i darts, single-out %s: %s', (left, darts, singleOut, text) => {
    expect(standard(left, darts, singleOut)).toBe(text)
  })

  it('shows nothing after a bust', () => {
    expect(standard(1, 2, false)).toBeNull()
    expect(standard(0, 2, true)).toBeNull()
    expect(standard(-5, 1, true)).toBeNull()
  })
})
