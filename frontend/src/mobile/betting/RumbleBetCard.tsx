import type { BettingRumble, MobileRumbleBet } from '../../api/types'
import { formatStake } from '../../utils/money'
import StakeForm, { type StakeFormActions } from './StakeForm'

/** Bet on the Rumble that is being entered but not placed yet. */
export interface RumbleBetDraft {
  rumbleId: number
  pickId: number
  amount: string
}

interface RumbleBetCardProps extends StakeFormActions {
  rumble: BettingRumble
  ownId: number
  bet: MobileRumbleBet | null
  draft: RumbleBetDraft | null
  available: number
  onDraftChange: (draft: RumbleBetDraft | null) => void
}

/** Open Rumble: everybody may bet on every participant, also on themselves. */
export default function RumbleBetCard({
  rumble,
  ownId,
  bet,
  draft,
  available,
  onDraftChange,
  ...actions
}: RumbleBetCardProps) {
  const nameOf = (playerId: number) =>
    rumble.participants.find((player) => player.player_id === playerId)?.name ?? ''

  const select = (pickId: number, amount: string) =>
    onDraftChange({ rumbleId: rumble.rumble_id, pickId, amount })

  return (
    <article className="bet-card">
      <div className="bet-card-top">
        <span>Rumble</span>
        <span className="bet-pot">{`Topf ${formatStake(rumble.pot)}`}</span>
      </div>

      {bet !== null && draft === null ? (
        <div className="bet-current">
          <span>{`${formatStake(bet.amount)} auf ${nameOf(bet.pick_id)}`}</span>
          <button
            type="button"
            className="bet-link"
            onClick={() => select(bet.pick_id, String(bet.amount))}
          >
            Ändern
          </button>
        </div>
      ) : (
        <>
          <p className="bet-note">Wer gewinnt den Rumble?</p>
          <div className="bet-teams">
            {rumble.participants.map(({ player_id: playerId, name }) => (
              <button
                key={playerId}
                type="button"
                className="bet-team"
                aria-pressed={draft?.pickId === playerId}
                onClick={() => select(playerId, draft?.amount ?? '')}
              >
                {playerId === ownId ? `${name} (du)` : name}
              </button>
            ))}
          </div>
        </>
      )}

      {draft !== null && (
        <StakeForm
          {...actions}
          amount={draft.amount}
          pickName={nameOf(draft.pickId)}
          available={available}
          placedStake={bet?.amount ?? null}
          onAmountChange={(amount) => onDraftChange({ ...draft, amount })}
          onCancel={() => onDraftChange(null)}
        />
      )}
    </article>
  )
}
