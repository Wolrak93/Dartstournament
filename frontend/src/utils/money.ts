const twoDecimals = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const noDecimals = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 })

/** Balance or payout, e.g. "1.142,50 ¥$". */
export const formatMoney = (amount: number): string => `${twoDecimals.format(amount)} ¥$`

/** Stake or pot in whole ¥$, e.g. "1.500 ¥$". */
export const formatStake = (amount: number): string => `${noDecimals.format(amount)} ¥$`

export const formatOdds = (odds: number): string => twoDecimals.format(odds)

/** Profit with its sign, e.g. "+54,55 ¥$". */
export const formatProfit = (amount: number): string => {
  let sign = '±'
  if (amount > 0) sign = '+'
  if (amount < 0) sign = '−'
  return `${sign}${formatMoney(Math.abs(amount))}`
}
