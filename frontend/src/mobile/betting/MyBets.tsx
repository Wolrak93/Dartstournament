import type { BettingMatch, MobileBet, MobileBettingResponse } from '../../api/types'
import { formatOdds, formatProfit, formatStake } from '../../utils/money'
import { opponentName, teamName } from './bettingLabels'

const describeBet = (match: BettingMatch, bet: MobileBet): string => {
  const odds = bet.side === 1 ? match.odds1 : match.odds2
  const parts = [`gegen ${opponentName(match, bet.side)}`]
  if (bet.payout !== null) parts.push(formatStake(bet.amount))
  parts.push(odds !== null ? `Quote ${formatOdds(odds)}` : 'Quote noch offen')
  return parts.join(' · ')
}

const profitClass = (profit: number): string =>
  profit < 0 ? 'my-bet-value my-bet-value--loss' : 'my-bet-value my-bet-value--win'

export default function MyBets({ data }: { data: MobileBettingResponse }) {
  const matches = new Map(data.matches.map((match) => [match.match_id, match]))
  const rows = data.my_bets.flatMap((bet) => {
    const match = matches.get(bet.match_id)
    return match !== undefined ? [{ bet, match }] : []
  })
  const open = rows.filter(({ bet }) => bet.payout === null)
  // Latest result first
  const settled = rows.filter(({ bet }) => bet.payout !== null).reverse()

  return (
    <>
      <section>
        <h2 className="mobile-heading">{`Offen · ${formatStake(data.open_stakes)} gesetzt`}</h2>
        {open.length === 0 && <p className="mobile-hint">Du hast gerade keine offenen Wetten.</p>}
        <ul className="mobile-list">
          {open.map(({ bet, match }) => (
            <li key={bet.match_id} className="mobile-row">
              <span>
                <strong>{teamName(match, bet.side)}</strong>
                <small className="my-bet-details">{describeBet(match, bet)}</small>
              </span>
              <span className="my-bet-value">{formatStake(bet.amount)}</span>
            </li>
          ))}
        </ul>
      </section>

      {settled.length > 0 && (
        <section>
          <h2 className="mobile-heading">Abgerechnet</h2>
          <ul className="mobile-list">
            {settled.map(({ bet, match }) => {
              const profit = (bet.payout ?? 0) - bet.amount
              return (
                <li key={bet.match_id} className="mobile-row">
                  <span>
                    <strong>{teamName(match, bet.side)}</strong>
                    <small className="my-bet-details">{describeBet(match, bet)}</small>
                  </span>
                  <span className={profitClass(profit)}>{formatProfit(profit)}</span>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {data.my_winnings.length > 0 && (
        <section>
          <h2 className="mobile-heading">Einnahmen aus eigenen Siegen</h2>
          <ul className="mobile-list">
            {data.my_winnings.map(({ match_id: matchId, payout }) => {
              const match = matches.get(matchId)
              return (
                <li key={matchId} className="mobile-row">
                  <span>{match !== undefined && `${match.team1_name} – ${match.team2_name}`}</span>
                  <span className={profitClass(payout)}>{formatProfit(payout)}</span>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </>
  )
}
