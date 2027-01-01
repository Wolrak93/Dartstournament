import type { MatchRead, MatchStateResponse } from '../../api/types'
import type { CameraEntry } from '../../camera/useCameraEntry'
import { currentCheckoutText, currentFinishText } from '../../utils/checkout'
import type { DartField } from '../../utils/dartFields'
import DartPad, { type PendingScore } from './DartPad'
import { playerName, teamIds, teamName, type PlayerMap } from './teams'

interface DartEntryProps {
  match: MatchRead
  state: MatchStateResponse
  players: PlayerMap
  busy: boolean
  camera?: CameraEntry
  onDartsChange: (darts: DartField[]) => void
  onConfirm: (darts: DartField[]) => void
}

/** Entry of one visit in a match, with the score of both teams. */
export default function DartEntry({
  match,
  state,
  players,
  busy,
  camera,
  onDartsChange,
  onConfirm,
}: DartEntryProps) {
  const [team1, team2] = teamIds(match)
  const currentId = state.current_player_id
  const isTeam1 = currentId !== null && team1.includes(currentId)

  const renderTeam = (
    ids: number[],
    remaining: number,
    isActive: boolean,
    pending: PendingScore,
  ) => (
    <div className={`referee-score${isActive ? ' referee-score--active' : ''}`}>
      <span className="referee-score-name">{teamName(players, ids)}</span>
      <span className="referee-score-points">
        <span>{remaining}</span>
        {isActive && pending.count > 0 && <small>{`(${remaining - pending.total})`}</small>}
      </span>
    </div>
  )

  return (
    <DartPad
      busy={busy}
      camera={camera}
      canConfirm={currentId !== null}
      onDartsChange={onDartsChange}
      onConfirm={onConfirm}
    >
      {(pending) => {
        const remaining = isTeam1 ? state.remaining_p1 : state.remaining_p2
        const checkout = currentCheckoutText(state, remaining, pending)
        const finish = currentFinishText(state, remaining, pending)
        return (
          <>
            <div className="referee-scores" role="group" aria-label="Spielstand">
              {renderTeam(team1, state.remaining_p1, isTeam1, pending)}
              {renderTeam(team2, state.remaining_p2, !isTeam1, pending)}
            </div>
            <p className="referee-throw">
              <strong>{`${playerName(players, currentId)} wirft`}</strong>
              {state.single_out_mode && ' · Single-Out'}
              {checkout !== null && ` · ${checkout}`}
            </p>
            {/* Always there, so that the buttons do not move */}
            <p className="referee-throw referee-finish">{finish ?? '\u00A0'}</p>
          </>
        )
      }}
    </DartPad>
  )
}
