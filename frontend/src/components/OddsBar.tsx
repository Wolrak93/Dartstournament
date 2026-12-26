import type { BettingOverview } from '../api/types'
import { formatOdds, formatStake } from '../utils/money'
import './OddsBar.css'

interface OddsBarProps {
  overview: BettingOverview | null
  matchId: number
  /** Shows the bar with these names before the odds are known; otherwise it appears later. */
  names?: [string, string]
}

/** Reveals the odds as soon as betting is closed. */
export default function OddsBar({ overview, matchId, names }: OddsBarProps) {
  const match = overview?.matches.find((candidate) => candidate.match_id === matchId)
  const isRevealed = match !== undefined && match.odds1 !== null && match.odds2 !== null
  if (!isRevealed && names === undefined) return null

  const [name1, name2] = isRevealed ? [match.team1_name, match.team2_name] : (names ?? [])
  const oddsText = (odds: number | null | undefined) =>
    isRevealed && odds != null ? formatOdds(odds) : 'Quote ???'

  return (
    <section className="odds-bar" aria-label="Quoten">
      <div className="odds-bar-side">
        <span>{name1}</span>
        <strong>{oddsText(match?.odds1)}</strong>
      </div>
      <div className="odds-bar-center">
        {isRevealed && (
          <>
            <span>Wetten geschlossen</span>
            <span className="odds-bar-pot">{`Topf ${formatStake(match.pot)}`}</span>
          </>
        )}
        {!isRevealed && match?.is_open && (
          <span className="odds-bar-last-chance">Letzte Chance zu wetten!</span>
        )}
      </div>
      <div className="odds-bar-side odds-bar-side--right">
        <strong>{oddsText(match?.odds2)}</strong>
        <span>{name2}</span>
      </div>
    </section>
  )
}
