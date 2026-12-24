import type { BettingMatch, BetSide, MobileBet } from '../../api/types'
import { formatStake } from '../../utils/money'
import { roundLabel, teamName } from './bettingLabels'
import StakeForm, { type StakeFormActions } from './StakeForm'

/** Bet that is being entered but not placed yet. */
export interface BetDraft {
  matchId: number
  side: BetSide
  amount: string
}

const SIDES: BetSide[] = [1, 2]

interface BetCardProps extends StakeFormActions {
  match: BettingMatch
  isOwnMatch: boolean
  bet: MobileBet | undefined
  draft: BetDraft | null
  available: number
  onDraftChange: (draft: BetDraft | null) => void
}

/** Open match: tapping a name expands the card with the stake input. */
export default function BetCard({
  match,
  isOwnMatch,
  bet,
  draft,
  available,
  onDraftChange,
  ...actions
}: BetCardProps) {
  const isLocked = isOwnMatch || (bet !== undefined && draft === null)

  const selectSide = (side: BetSide) =>
    onDraftChange({ matchId: match.match_id, side, amount: draft?.amount ?? '' })

  return (
    <article className="bet-card">
      <div className="bet-card-top">
        <span>{roundLabel(match)}</span>
        <span className="bet-pot">{`Topf ${formatStake(match.pot)}`}</span>
      </div>

      <div className="bet-teams">
        {SIDES.map((side) =>
          isLocked ? (
            <span key={side} className="bet-team bet-team--locked">
              {teamName(match, side)}
            </span>
          ) : (
            <button
              key={side}
              type="button"
              className="bet-team"
              aria-pressed={draft?.side === side}
              onClick={() => selectSide(side)}
            >
              {teamName(match, side)}
            </button>
          ),
        )}
      </div>

      {isOwnMatch && (
        <p className="bet-note">Dein eigenes Match – hier kannst du nicht wetten.</p>
      )}

      {bet !== undefined && draft === null && (
        <div className="bet-current">
          <span>{`${formatStake(bet.amount)} auf ${teamName(match, bet.side)}`}</span>
          <button
            type="button"
            className="bet-link"
            onClick={() =>
              onDraftChange({
                matchId: match.match_id,
                side: bet.side,
                amount: String(bet.amount),
              })
            }
          >
            Ändern
          </button>
        </div>
      )}

      {draft !== null && (
        <StakeForm
          {...actions}
          amount={draft.amount}
          pickName={teamName(match, draft.side)}
          available={available}
          placedStake={bet?.amount ?? null}
          onAmountChange={(amount) => onDraftChange({ ...draft, amount })}
          onCancel={() => onDraftChange(null)}
        />
      )}
    </article>
  )
}
