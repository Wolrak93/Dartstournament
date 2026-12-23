import { describe, expect, it } from 'vitest'
import { formatMoney, formatOdds, formatProfit, formatStake } from '../utils/money'

describe('money', () => {
  it('formats amounts the German way', () => {
    expect(formatMoney(1142.5)).toBe('1.142,50 ¥$')
    expect(formatStake(1500)).toBe('1.500 ¥$')
    expect(formatOdds(170 / 110)).toBe('1,55')
  })

  it('always shows the sign of a profit', () => {
    expect(formatProfit(54.55)).toBe('+54,55 ¥$')
    expect(formatProfit(-30)).toBe('−30,00 ¥$')
    expect(formatProfit(0)).toBe('±0,00 ¥$')
  })
})
