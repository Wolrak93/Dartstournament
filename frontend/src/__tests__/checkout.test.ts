import { describe, expect, it } from 'vitest'
import { canCheckout, currentCheckoutText, currentFinishText } from '../utils/checkout'

const standard = (left: number, dartsLeft: number, singleOut: boolean) =>
  currentCheckoutText(
    { checkout_suggestion: null, checkout_plan: null, single_out_mode: singleOut },
    left + 20,
    { total: 20, count: 3 - dartsLeft },
  )

describe('canCheckout', () => {
  const numbers = Array.from({ length: 20 }, (_, index) => index + 1)
  const doubles = [...numbers.map((n) => n * 2), 50]
  const fields = [0, 25, ...doubles, ...numbers, ...numbers.map((n) => n * 3)]

  it.each([1, 2, 3])('knows every Double-Out finish with %i darts', (dartsLeft) => {
    let possible = new Set(doubles)
    for (let dart = 1; dart < dartsLeft; dart += 1) {
      possible = new Set([...possible].flatMap((rest) => fields.map((field) => rest + field)))
    }
    for (let rest = -5; rest <= 200; rest += 1) {
      expect([rest, canCheckout(rest, dartsLeft)]).toEqual([rest, possible.has(rest)])
    }
  })

  it('needs a dart', () => {
    expect(canCheckout(20, 0)).toBe(false)
  })
})

describe('finish in this visit', () => {
  const state = { finish_plan: { 3: { 100: 'T20 D20' }, 2: { 80: '20 D20' }, 1: {} } }

  it.each([
    ['before the first dart', 0, 0, 'Jetzt: T20 D20'],
    ['after a dart', 20, 1, 'Jetzt: 20 D20'],
    ['without an entry', 60, 1, null],
    ['after the last dart', 60, 3, null],
  ])('%s', (_name, total, count, text) => {
    expect(currentFinishText(state, 100, { total, count })).toBe(text)
  })
})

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
