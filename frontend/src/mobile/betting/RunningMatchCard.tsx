import type { BettingMatch, BetSide } from '../../api/types'
import { formatOdds, formatStake } from '../../utils/money'
import { roundLabel, teamName } from './bettingLabels'

const SIDES: BetSide[] = [1, 2]

/** Match after closing: odds and all bets are public. */
export default function RunningMatchCard({
  match,
  ownId,
}: {
  match: BettingMatch
  ownId: number
}) {
  const odds = { 1: match.odds1, 2: match.odds2 }

  return (
    <article className="bet-card bet-card--running">
      <div className="bet-card-top">
        <span>{`${roundLabel(match)} · geschlossen`}</span>
        <span className="bet-pot">{`Topf ${formatStake(match.pot)}`}</span>
      </div>
      <div className="bet-teams">
        {SIDES.map((side) => (
          <div key={side} className="bet-side">
            <span className="bet-side-name">{teamName(match, side)}</span>
            <span className="bet-odds">{formatOdds(odds[side] ?? 0)}</span>
            <ul className="bet-stakes">
              {match.stakes
                .filter((stake) => stake.side === side)
                .map((stake) => (
                  <li key={stake.player_id}>
                    <span>
                      {stake.name}
                      {stake.player_id === ownId && ' (du)'}
                      {stake.is_system && ' 🎁'}
                    </span>
                    <span>{stake.amount}</span>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="bet-note">🎁 = Einsatz vom System für die Spieler</p>
    </article>
  )
}
