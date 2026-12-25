import type { RumblePlayer, RumbleState } from '../api/types'
import { canCheckout } from '../utils/checkout'
import { remainingText, visitsLeftText } from '../utils/rumble'
import './RumblePlayerList.css'

interface RumblePlayerListProps {
  state: RumbleState
  /** Player ID → URL */
  photos?: Map<number, string>
  /** Darts that the current player has thrown, but nobody has confirmed. */
  pending?: { total: number; count: number }
}

const NO_DARTS = { total: 0, count: 0 }

/** Who is out if the current player finishes in this visit; nobody if that is impossible. */
function atRisk(state: RumbleState, pending: { total: number; count: number }): number[] {
  const current = state.players.find((p) => p.player_id === state.current_player_id)
  if (current == null || current.remaining === null) return []
  const left = current.remaining - pending.total
  // 0 left: the finish is entered, but not confirmed yet
  return left === 0 || canCheckout(left, 3 - pending.count) ? state.at_risk_ids : []
}

function PlayerName({ player, photos }: { player: RumblePlayer; photos?: Map<number, string> }) {
  const photo = photos?.get(player.player_id)
  return (
    <>
      {photo !== undefined && <img className="rumble-photo" src={photo} alt="" />}
      {/* Keeps the names aligned if only some players have a photo. */}
      {photo === undefined && photos !== undefined && <span className="rumble-photo" />}
      <span className="rumble-name">{player.name}</span>
    </>
  )
}

/** Live status of all players: those still in by the order of play, then who is out. */
export default function RumblePlayerList({
  state,
  photos,
  pending = NO_DARTS,
}: RumblePlayerListProps) {
  const atRiskIds = atRisk(state, pending)
  const stillIn = state.players.filter((player) => player.out_position === null)
  const out = state.players
    .filter((player) => player.out_position !== null)
    .sort((a, b) => (b.out_position ?? 0) - (a.out_position ?? 0))

  return (
    <div className="rumble-list">
      <ol className="rumble-players" aria-label="Im Spiel">
        {stillIn.map((player) => {
          const isCurrent = player.player_id === state.current_player_id
          const isAtRisk = atRiskIds.includes(player.player_id)
          const isFinishing = player.remaining !== null
          return (
            <li
              key={player.player_id}
              className={`rumble-player${isCurrent ? ' rumble-player--current' : ''}${isAtRisk ? ' rumble-player--at-risk' : ''}`}
              aria-current={isCurrent ? 'true' : undefined}
              title={isAtRisk ? 'Scheidet bei einem Finish aus' : undefined}
            >
              <PlayerName player={player} photos={photos} />
              {state.status !== 'finished' && (
                <>
                  <span className={`rumble-mode${isFinishing ? ' rumble-mode--finish' : ''}`}>
                    {isFinishing ? 'FINISH' : 'SETUP'}
                  </span>
                  <span className="rumble-score">
                    {player.remaining !== null
                      ? remainingText(player.remaining, isCurrent ? pending.total : 0, player.target)
                      : `braucht ${state.hurdle + 1}+`}
                  </span>
                  <span className="rumble-note">
                    {isFinishing && visitsLeftText(player.visits_left)}
                    {player.is_safe && (
                      <span className="rumble-safe">{`SAFE (${player.last_checkout})`}</span>
                    )}
                  </span>
                </>
              )}
            </li>
          )
        })}
      </ol>
      {out.length > 0 && (
        <div className="rumble-out">
          <span className="rumble-out-label">Raus</span>
          <ol aria-label="Raus">
            {out.map((player) => (
              <li key={player.player_id}>
                <PlayerName player={player} photos={photos} />
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  )
}
