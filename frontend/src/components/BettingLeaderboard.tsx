import type { BettingLeaderboardEntry } from '../api/types'
import { formatMoney } from '../utils/money'
import './BettingLeaderboard.css'

const MEDALS: Record<number, string> = { 1: '🥇', 2: '🥈', 3: '🥉' }

interface BettingLeaderboardProps {
  entries: BettingLeaderboardEntry[]
  /** Highlights the row of the logged-in person. */
  ownId?: number
}

export default function BettingLeaderboard({ entries, ownId }: BettingLeaderboardProps) {
  return (
    <ol className="betting-ranking">
      {entries.map((entry) => {
        const isOwn = entry.player_id === ownId
        return (
          <li
            key={entry.player_id}
            className={`betting-ranking-row${isOwn ? ' betting-ranking-row--own' : ''}`}
          >
            <span className="betting-ranking-rank">{MEDALS[entry.rank] ?? `${entry.rank}.`}</span>
            <span className="betting-ranking-name">{isOwn ? `${entry.name} (du)` : entry.name}</span>
            {entry.is_guest && <span className="betting-ranking-guest">Gast</span>}
            <span className="betting-ranking-total">{formatMoney(entry.total)}</span>
          </li>
        )
      })}
    </ol>
  )
}
