import { Fragment, useState } from 'react'
import { getMobileBracket } from '../../api/client'
import type {
  MobileBracketMatch,
  MobileBracketRound,
  MobileNebenrundeMatch,
  RumbleState,
} from '../../api/types'
import RumbleLive from '../RumbleLive'
import TournamentData from '../TournamentData'
import './BracketPage.css'

type Tab = 'ko' | 'nebenrunde'
type BracketMatch = MobileBracketMatch | MobileNebenrundeMatch

const TABS: { id: Tab; label: string }[] = [
  { id: 'ko', label: 'KO' },
  { id: 'nebenrunde', label: 'Nebenrunde' },
]

function PlayerName({ name, winner }: { name: string | null; winner: string | null }) {
  const isWinner = name !== null && name === winner
  return (
    <span className={isWinner ? 'mobile-bracket-player mobile-bracket-player--winner' : 'mobile-bracket-player'}>
      {name ?? '?'}
      {isWinner && (
        <span role="img" aria-label="Sieger">
          🏆
        </span>
      )}
    </span>
  )
}

// Only the final has a leg score.
function legScore(match: BracketMatch): string | null {
  if (!('legs_p1' in match) || !match.legs_p1 && !match.legs_p2) return null
  return `${match.legs_p1} : ${match.legs_p2}`
}

function Round({ label, matches }: { label: string; matches: BracketMatch[] }) {
  return (
    <section aria-label={label}>
      <h2 className="mobile-heading">{label}</h2>
      <ul className="mobile-list">
        {matches.map((match, index) => (
          <li
            key={match.match_id ?? `open-${index}`}
            className={match.is_completed ? 'mobile-bracket-match mobile-bracket-match--completed' : 'mobile-bracket-match'}
          >
            <PlayerName name={match.player1_name} winner={match.winner_name} />
            {legScore(match) !== null ? (
              <span className="mobile-bracket-legs">{legScore(match)}</span>
            ) : (
              <span className="mobile-bracket-vs">vs</span>
            )}
            <PlayerName name={match.player2_name} winner={match.winner_name} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function KORounds({
  rounds,
  rumble,
}: {
  rounds: MobileBracketRound[]
  rumble: RumbleState | null
}) {
  if (rounds.length === 0) {
    return <p className="mobile-hint">Das KO-Bracket beginnt nach der Vorrunde.</p>
  }
  return rounds.map(({ label, matches }) => (
    <Fragment key={label}>
      {label === 'Finale' && rumble !== null && (
        <section aria-label="Rumble">
          <h2 className="mobile-heading">Rumble</h2>
          <RumbleLive state={rumble} />
        </section>
      )}
      <Round label={label} matches={matches} />
    </Fragment>
  ))
}

function NebenrundeRounds({ matches }: { matches: MobileNebenrundeMatch[] }) {
  if (matches.length === 0) {
    return <p className="mobile-hint">Die Nebenrunde beginnt nach der Vorrunde.</p>
  }
  const roundNumbers = [...new Set(matches.map((match) => match.round_number))]
  return roundNumbers.map((number) => (
    <Round
      key={number}
      label={`Runde ${number}`}
      matches={matches.filter((match) => match.round_number === number)}
    />
  ))
}

export default function BracketPage() {
  const [tab, setTab] = useState<Tab>('ko')

  return (
    <TournamentData load={getMobileBracket} errorText="Bracket konnte nicht geladen werden.">
      {(data) => data.has_lightning ? (
        <>
          <div className="mobile-bracket-tabs" role="tablist">
            {TABS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`bracket-tab-${id}`}
                aria-selected={tab === id}
                aria-controls="bracket-panel"
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div
            className="mobile-page"
            role="tabpanel"
            id="bracket-panel"
            aria-labelledby={`bracket-tab-${tab}`}
          >
            {tab === 'ko' ? (
              <KORounds rounds={data.ko_rounds} rumble={data.rumble} />
            ) : (
              <NebenrundeRounds matches={data.nebenrunde} />
            )}
          </div>
        </>
      ) : (
        <div className="mobile-page">
          <KORounds rounds={data.ko_rounds} rumble={data.rumble} />
        </div>
      )}
    </TournamentData>
  )
}
