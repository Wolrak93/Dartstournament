import { useState } from 'react'
import type { MatchRead, MatchStateResponse } from '../../api/types'
import { currentCheckoutText } from '../../utils/checkout'
import { DOUBLE_ROW, SINGLE_ROW, TRIPLE_ROW, type DartField } from '../../utils/dartFields'
import { playerName, teamIds, teamName, type PlayerMap } from './teams'

type Band = 'Single' | 'Double' | 'Triple'

// The rows of the laptop: a special field, the numbers 1 to 20, the bull (not in triples).
const NUMBERS: Record<Band, DartField[]> = {
  Single: SINGLE_ROW.slice(1, 21),
  Double: DOUBLE_ROW.slice(1, 21),
  Triple: TRIPLE_ROW.slice(1, 21),
}
const SPECIAL_FIELDS: [string, DartField][] = [
  ['0', SINGLE_ROW[0]],
  ['Bull', SINGLE_ROW[21]],
  ['Bullseye', DOUBLE_ROW[21]],
  ['Bounce', DOUBLE_ROW[0]],
  ['Robin Hood', TRIPLE_ROW[0]],
]

interface DartEntryProps {
  match: MatchRead
  state: MatchStateResponse
  players: PlayerMap
  busy: boolean
  onDartsChange: (darts: DartField[]) => void
  onConfirm: (darts: DartField[]) => void
}

/** Entry of one visit. Render it with a new key for every visit to clear the darts. */
export default function DartEntry({
  match,
  state,
  players,
  busy,
  onDartsChange,
  onConfirm,
}: DartEntryProps) {
  const [darts, setDarts] = useState<DartField[]>([])
  const [band, setBand] = useState<Band>('Single')

  const [team1, team2] = teamIds(match)
  const currentId = state.current_player_id
  const isTeam1 = currentId !== null && team1.includes(currentId)
  const pending = darts.reduce((sum, dart) => sum + dart.value, 0)
  const checkout = currentCheckoutText(
    state,
    isTeam1 ? state.remaining_p1 : state.remaining_p2,
    { total: pending, count: darts.length },
  )

  const change = (next: DartField[]) => {
    setDarts(next)
    onDartsChange(next)
  }

  const add = (field: DartField) => {
    change([...darts, field])
    setBand('Single')
  }

  const renderTeam = (ids: number[], remaining: number, isActive: boolean) => (
    <div className={`referee-score${isActive ? ' referee-score--active' : ''}`}>
      <span className="referee-score-name">{teamName(players, ids)}</span>
      <span className="referee-score-points">
        <span>{remaining}</span>
        {isActive && darts.length > 0 && <small>{`(${remaining - pending})`}</small>}
      </span>
    </div>
  )

  const isFull = darts.length === 3

  return (
    <section className="referee-entry" aria-label="Eingabe">
      <div className="referee-scores" role="group" aria-label="Spielstand">
        {renderTeam(team1, state.remaining_p1, isTeam1)}
        {renderTeam(team2, state.remaining_p2, !isTeam1)}
      </div>
      <p className="referee-throw">
        <strong>{`${playerName(players, currentId)} wirft`}</strong>
        {state.single_out_mode && ' · Single-Out'}
        {checkout !== null && ` · ${checkout}`}
      </p>
      <ol className="referee-slots" aria-label="Darts">
        {[0, 1, 2].map((index) => (
          <li key={index}>{darts[index]?.label ?? '–'}</li>
        ))}
      </ol>
      <div className="referee-bands" role="group" aria-label="Feldart">
        {(Object.keys(NUMBERS) as Band[]).map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={band === name}
            onClick={() => setBand(name)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="referee-grid">
        {NUMBERS[band].map((field) => (
          <button
            key={field.label}
            type="button"
            onClick={() => add(field)}
            disabled={busy || isFull}
          >
            {field.label}
          </button>
        ))}
        {SPECIAL_FIELDS.map(([name, field]) => (
          <button
            key={name}
            type="button"
            className="referee-special"
            onClick={() => add(field)}
            disabled={busy || isFull}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="referee-actions">
        <button
          type="button"
          onClick={() => change(darts.slice(0, -1))}
          disabled={busy || darts.length === 0}
        >
          Löschen
        </button>
        <button
          type="button"
          className="referee-primary"
          onClick={() => onConfirm(darts)}
          disabled={busy || darts.length === 0 || currentId === null}
        >
          Bestätigen
        </button>
      </div>
    </section>
  )
}
