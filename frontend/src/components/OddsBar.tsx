import type { BettingOverview } from '../api/types'
import { formatOdds, formatStake } from '../utils/money'
import './OddsBar.css'

interface OddsBarProps {
  overview: BettingOverview | null
  matchId: number
}

/** Reveals the odds as soon as betting is closed; renders nothing before. */
export default function OddsBar({ overview, matchId }: OddsBarProps) {
  const match = overview?.matches.find((candidate) => candidate.match_id === matchId)
  if (match === undefined || match.odds1 === null || match.odds2 === null) return null

  return (
    <div className="odds-bar">
      <div className="odds-bar-side">
        <span>{match.team1_name}</span>
        <strong>{formatOdds(match.odds1)}</strong>
      </div>
      <div className="odds-bar-center">
        <span>Wetten geschlossen</span>
        <span className="odds-bar-pot">{`Topf ${formatStake(match.pot)}`}</span>
      </div>
      <div className="odds-bar-side odds-bar-side--right">
        <span>{match.team2_name}</span>
        <strong>{formatOdds(match.odds2)}</strong>
      </div>
    </div>
  )
}
