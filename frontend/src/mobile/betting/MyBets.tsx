import type { MobileBettingResponse } from '../../api/types'
import { formatOdds, formatProfit, formatStake } from '../../utils/money'
import { opponentName, teamName } from './bettingLabels'

/** Own bet on a match or on the Rumble. */
interface BetRow {
  key: string
  title: string
  opponent: string | null
  odds: number | null
  amount: number
  payout: number | null
}

const describeBet = ({ opponent, odds, amount, payout }: BetRow): string => {
  const parts = opponent !== null ? [`gegen ${opponent}`] : []
  if (payout !== null) parts.push(formatStake(amount))
  parts.push(odds !== null ? `Quote ${formatOdds(odds)}` : 'Quote noch offen')
  return parts.join(' · ')
}

const betRows = (data: MobileBettingResponse): BetRow[] => {
  const rows = data.my_bets.flatMap(({ match_id: matchId, side, amount, payout }): BetRow[] => {
    const match = data.matches.find((candidate) => candidate.match_id === matchId)
    if (match === undefined) return []
    return [
      {
        key: `match-${matchId}`,
        title: teamName(match, side),
        opponent: opponentName(match, side),
        odds: side === 1 ? match.odds1 : match.odds2,
        amount,
        payout,
      },
    ]
  })
  const bet = data.my_rumble_bet
  const pick = data.rumble?.participants.find((player) => player.player_id === bet?.pick_id)
  if (bet !== null && pick !== undefined) {
    rows.push({
      key: 'rumble',
      title: `Rumble-Sieger: ${pick.name}`,
      opponent: null,
      odds: pick.odds,
      amount: bet.amount,
      payout: bet.payout,
    })
  }
  return rows
}

const winningRows = (data: MobileBettingResponse) => {
  const rows = data.my_winnings.map(({ match_id: matchId, payout }) => {
    const match = data.matches.find((candidate) => candidate.match_id === matchId)
    const title = match !== undefined ? `${match.team1_name} – ${match.team2_name}` : ''
    return { key: `match-${matchId}`, title, payout }
  })
  if (data.my_rumble_winnings !== null) {
    rows.push({ key: 'rumble', title: 'Rumble', payout: data.my_rumble_winnings })
  }
  return rows
}

const profitClass = (profit: number): string =>
  profit < 0 ? 'my-bet-value my-bet-value--loss' : 'my-bet-value my-bet-value--win'

export default function MyBets({ data }: { data: MobileBettingResponse }) {
  const rows = betRows(data)
  const open = rows.filter(({ payout }) => payout === null)
  // Latest result first
  const settled = rows.filter(({ payout }) => payout !== null).reverse()
  const winnings = winningRows(data)

  return (
    <>
      <section>
        <h2 className="mobile-heading">{`Offen · ${formatStake(data.open_stakes)} gesetzt`}</h2>
        {open.length === 0 && <p className="mobile-hint">Du hast gerade keine offenen Wetten.</p>}
        <ul className="mobile-list">
          {open.map((row) => (
            <li key={row.key} className="mobile-row">
              <span>
                <strong>{row.title}</strong>
                <small className="my-bet-details">{describeBet(row)}</small>
              </span>
              <span className="my-bet-value">{formatStake(row.amount)}</span>
            </li>
          ))}
        </ul>
      </section>

      {settled.length > 0 && (
        <section>
          <h2 className="mobile-heading">Abgerechnet</h2>
          <ul className="mobile-list">
            {settled.map((row) => {
              const profit = (row.payout ?? 0) - row.amount
              return (
                <li key={row.key} className="mobile-row">
                  <span>
                    <strong>{row.title}</strong>
                    <small className="my-bet-details">{describeBet(row)}</small>
                  </span>
                  <span className={profitClass(profit)}>{formatProfit(profit)}</span>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {winnings.length > 0 && (
        <section>
          <h2 className="mobile-heading">Einnahmen aus eigenen Siegen</h2>
          <ul className="mobile-list">
            {winnings.map(({ key, title, payout }) => (
              <li key={key} className="mobile-row">
                <span>{title}</span>
                <span className={profitClass(payout)}>{formatProfit(payout)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
