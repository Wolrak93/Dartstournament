import { useState } from 'react'
import { getMobileStats } from '../../api/client'
import type { MobilePlayerStats, MobileStatsResponse } from '../../api/types'
import { EVENT_LABELS } from '../eventLabels'
import TournamentData from '../TournamentData'
import './StatisticsPage.css'

const HIGHLIGHTS = ['180_geworfen', 'bullseye', 'tripel_20', 'bounce']

// Players arrive sorted by average, best first.
function TopAverages({
  players,
  selectedId,
}: {
  players: MobilePlayerStats[]
  selectedId: number | null
}) {
  const best = Math.max(...players.map((player) => player.avg_score), 0)
  return (
    <ol
      className={selectedId === null ? 'stats-averages' : 'stats-averages stats-averages--filtered'}
      aria-label="Top Averages"
    >
      {players.map(({ player_id: id, name, avg_score: avg }) => (
        <li key={id} aria-current={id === selectedId ? 'true' : undefined}>
          <span className="stats-name">{name}</span>
          <span className="stats-track" aria-hidden="true">
            <span
              className="stats-bar"
              style={{ width: best > 0 ? `${(avg / best) * 100}%` : '0%' }}
            />
          </span>
          <span className="stats-value">{avg.toFixed(1)}</span>
        </li>
      ))}
    </ol>
  )
}

function Events({ counts }: { counts: Record<string, number> }) {
  const others = Object.entries(counts)
    .filter(([type, count]) => count > 0 && !HIGHLIGHTS.includes(type))
    .sort(([, a], [, b]) => b - a)
  return (
    <>
      <dl className="mobile-stat-grid">
        {HIGHLIGHTS.map((type) => (
          <div key={type} className="mobile-stat">
            <dt>{EVENT_LABELS[type]}</dt>
            <dd>{counts[type] ?? 0}</dd>
          </div>
        ))}
      </dl>
      {others.length > 0 && (
        <dl className="stats-events">
          {others.map(([type, count]) => (
            <div key={type} className="mobile-row">
              <dt>{EVENT_LABELS[type] ?? type}</dt>
              <dd>{count}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  )
}

function Statistics({ data }: { data: MobileStatsResponse }) {
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const selected = data.players.find((player) => player.player_id === selectedId)

  return (
    <>
      <label className="stats-filter">
        Spieler
        <select
          value={selected?.player_id ?? ''}
          onChange={(e) => setSelectedId(e.target.value === '' ? null : Number(e.target.value))}
        >
          <option value="">Alle Spieler</option>
          {data.players.map(({ player_id: id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <section>
        <h2 className="mobile-heading">Top Averages</h2>
        <TopAverages players={data.players} selectedId={selected?.player_id ?? null} />
      </section>
      <section>
        <h2 className="mobile-heading">Besondere Ereignisse</h2>
        <Events counts={selected?.event_counts ?? data.totals} />
      </section>
    </>
  )
}

export default function StatisticsPage() {
  return (
    <TournamentData load={getMobileStats} errorText="Statistiken konnten nicht geladen werden.">
      {(data) => <Statistics data={data} />}
    </TournamentData>
  )
}
