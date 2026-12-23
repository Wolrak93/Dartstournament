import { describe, expect, it } from 'vitest'
import {
  aimPoint,
  averageOnT20,
  fieldFromTap,
  hitsPerHundred,
  polar,
  scoreAt,
  SEGMENTS,
  simulateThrows,
} from '../utils/dartboard'

const segment = (number: number) => SEGMENTS.indexOf(number)

describe('dartboard', () => {
  it.each([
    [0, 20, 'Bull', 50],
    [10, 20, 'Bull', 25],
    [60, 20, '20', 20],
    [103, 19, 'T19', 57],
    [130, 6, '6', 6],
    [166, 16, 'D16', 32],
    [171, 16, null, 0],
  ])('scores a dart %d mm from the centre in segment %d', (radius, number, field, points) => {
    expect(scoreAt(polar(radius, segment(number)))).toEqual({ field, points })
  })

  it('separates neighbouring segments', () => {
    expect(scoreAt(polar(130, 0.49)).field).toBe('20')
    expect(scoreAt(polar(130, 0.51)).field).toBe('1')
    expect(scoreAt(polar(130, -0.51)).field).toBe('5')
  })

  it.each([
    [10, 'Bull'],
    [60, '7'],
    [90, 'T7'],
    [120, 'T7'],
    [135, '7'],
    [155, 'D7'],
    [195, 'D7'],
  ])('selects a field for a tap %d mm from the centre', (radius, field) => {
    expect(fieldFromTap(polar(radius, segment(7)))).toBe(field)
  })

  it.each(['Bull', '20', 'D16', 'T7'])('aims at the inside of %s', (field) => {
    expect(scoreAt(aimPoint(field)).field).toBe(field)
  })

  it('keeps the pattern of the throws when the spread changes', () => {
    const [near] = simulateThrows('Bull', 10, 1)
    const [far] = simulateThrows('Bull', 20, 1)
    expect(far.x).toBeCloseTo(2 * near.x)
    expect(far.y).toBeCloseTo(2 * near.y)
  })

  // Reference values of the backend (tests/test_dartboard.py uses the same formula)
  it('estimates hits and average', () => {
    expect(hitsPerHundred('Bull', 25)).toBeCloseTo(100 * (1 - Math.exp(-(15.9 ** 2) / 1250)), -0.5)
    expect(hitsPerHundred('D16', 12)).toBeGreaterThan(2 * hitsPerHundred('D16', 25))
    expect(averageOnT20(12)).toBeGreaterThan(averageOnT20(25))
    expect(averageOnT20(25)).toBeGreaterThan(42)
    expect(averageOnT20(25)).toBeLessThan(48)
  })
})
