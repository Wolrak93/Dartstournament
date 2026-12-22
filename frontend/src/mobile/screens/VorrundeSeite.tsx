import { getMobileStandings } from '../../api/client'
import type { MobileStandingEntry } from '../../api/types'
import TournamentData from '../TournamentData'
import './VorrundeSeite.css'

const KO_SPOTS_BY_POINTS = 6

const rowClass = ({ rank, ko_qualified: qualified }: MobileStandingEntry): string => {
  if (!qualified) return ''
  return rank <= KO_SPOTS_BY_POINTS ? 'vorrunde-row--points' : 'vorrunde-row--bonus'
}

export default function VorrundeSeite() {
  return (
    <TournamentData load={getMobileStandings} errorText="Tabelle konnte nicht geladen werden.">
      {(data) => (
        <section aria-label="Vorrunde">
          <h2 className="mobile-heading">Vorrunde</h2>
          <table className="vorrunde-table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col" className="vorrunde-name">
                  Name
                </th>
                <th scope="col">W/L</th>
                <th scope="col">Avg</th>
                <th scope="col">Pkt</th>
                <th scope="col">Bonus</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((entry) => (
                <tr key={entry.player_id} className={rowClass(entry)}>
                  <td>{entry.rank}</td>
                  <td className="vorrunde-name">{entry.name}</td>
                  <td>{`${entry.wins}/${entry.losses}`}</td>
                  <td>{entry.avg_score.toFixed(1)}</td>
                  <td className="vorrunde-points">{entry.total_points.toFixed(2)}</td>
                  <td>{entry.bonus_points}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="vorrunde-legend">
            <li className="vorrunde-legend--points">Platz 1–6: im KO über Punkte</li>
            <li className="vorrunde-legend--bonus">Platz 7–8: im KO über Bonus</li>
          </ul>
        </section>
      )}
    </TournamentData>
  )
}
