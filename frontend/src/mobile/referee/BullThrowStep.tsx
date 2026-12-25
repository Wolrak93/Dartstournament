import { useState } from 'react'
import type { BullThrowRequest, MatchRead, MatchStateResponse } from '../../api/types'
import { playerName, teamIds, type PlayerMap } from './teams'

interface BullThrowStepProps {
  match: MatchRead
  state: MatchStateResponse
  players: PlayerMap
  busy: boolean
  onRecord: (result: BullThrowRequest) => void
  onStart: () => void
}

export default function BullThrowStep({
  match,
  state,
  players,
  busy,
  onRecord,
  onStart,
}: BullThrowStepProps) {
  const [best, setBest] = useState<number | null>(null)
  const [bestOpponent, setBestOpponent] = useState<number | null>(null)
  const [isReset, setIsReset] = useState(false)

  if (state.status === 'bull_throw') {
    return (
      <section className="referee-step">
        <p className="referee-result">
          {`${playerName(players, state.starting_player_id)} wirft zuerst!`}
        </p>
        <button type="button" className="referee-primary" onClick={onStart} disabled={busy}>
          Weiter
        </button>
      </section>
    )
  }

  // The bull throw closes betting, and the laptop would skip the walk-on.
  if (match.round_type !== 'vorrunde' && !state.betting_closed) {
    return <p className="referee-hint">Startet zuerst die Einlaufmusik am Laptop.</p>
  }

  const teams = teamIds(match)
  const isDoubles = match.player3_id !== null
  const isOpponentStep = isDoubles && best !== null
  const bestTeam = teams.find((ids) => best !== null && ids.includes(best))

  const select = (id: number) => {
    setIsReset(false)
    if (id === best) {
      setBest(null)
      setBestOpponent(null)
    } else if (isOpponentStep) {
      setBestOpponent(id)
    } else {
      setBest(id)
    }
  }

  const reset = () => {
    setBest(null)
    setBestOpponent(null)
    setIsReset(true)
  }

  const submit = () => {
    if (best === null) return
    onRecord(
      isDoubles ? { best_player_id: best, best_opponent_id: bestOpponent } : { winner_id: best },
    )
  }

  return (
    <section className="referee-step" aria-label="Bull-Wurf">
      <p className="referee-question">
        {isOpponentStep ? 'Wer vom anderen Team war am nächsten?' : 'Wer war am nächsten am Bull?'}
      </p>
      {isReset && (
        <p className="referee-hint" role="status">
          Auswahl zurückgesetzt — bitte neu auswählen.
        </p>
      )}
      <div className="referee-players">
        {teams.map((ids) => (
          <div key={ids[0]} className="referee-team">
            {ids.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={id === best || id === bestOpponent}
                disabled={busy || (isDoubles && id !== best && bestTeam?.includes(id))}
                onClick={() => select(id)}
              >
                {playerName(players, id)}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="referee-actions">
        <button type="button" onClick={reset} disabled={busy}>
          Reset
        </button>
        <button
          type="button"
          className="referee-primary"
          onClick={submit}
          disabled={busy || best === null || (isDoubles && bestOpponent === null)}
        >
          Auswerten
        </button>
      </div>
    </section>
  )
}
