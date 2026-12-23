import type { BettingMatch, BetSide, MobileBet } from '../../api/types'
import { formatStake } from '../../utils/money'
import { roundLabel, teamName } from './bettingLabels'

/** Bet that is being entered but not placed yet. */
export interface BetDraft {
  matchId: number
  side: BetSide
  amount: string
}

const SIDES: BetSide[] = [1, 2]
const QUICK_STAKES = [10, 50, 100]

interface BetCardProps {
  match: BettingMatch
  isOwnMatch: boolean
  bet: MobileBet | undefined
  draft: BetDraft | null
  available: number
  busy: boolean
  error: string | null
  onDraftChange: (draft: BetDraft | null) => void
  onPlace: (draft: BetDraft) => void
  onWithdraw: (matchId: number) => void
}

/** Open match: tapping a name expands the card with the stake input. */
export default function BetCard({
  match,
  isOwnMatch,
  bet,
  draft,
  available,
  busy,
  error,
  onDraftChange,
  onPlace,
  onWithdraw,
}: BetCardProps) {
  // The stake of the current bet is available again when it is changed.
  const maxStake = Math.max(0, Math.floor(available) + (bet?.amount ?? 0))
  const stake = Number(draft?.amount ?? 0)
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
        <div className="bet-form">
          <label className="bet-amount">
            Einsatz in ¥$
            <input
              inputMode="numeric"
              autoComplete="off"
              value={draft.amount}
              onChange={(event) =>
                onDraftChange({ ...draft, amount: event.target.value.replace(/\D/g, '') })
              }
            />
          </label>
          <div className="bet-chips">
            {QUICK_STAKES.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() =>
                  onDraftChange({ ...draft, amount: String(Math.min(maxStake, stake + value)) })
                }
              >
                {`+${value}`}
              </button>
            ))}
            <button
              type="button"
              onClick={() => onDraftChange({ ...draft, amount: String(maxStake) })}
            >
              All-in
            </button>
          </div>
          {stake > maxStake && (
            <p className="bet-note">{`Du kannst höchstens ${formatStake(maxStake)} setzen.`}</p>
          )}
          {error !== null && (
            <p className="bet-error" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className="bet-submit"
            disabled={busy || stake < 1 || stake > maxStake}
            onClick={() => onPlace(draft)}
          >
            {`${formatStake(stake)} auf ${teamName(match, draft.side)} setzen`}
          </button>
          <div className="bet-form-links">
            {bet !== undefined && (
              <button
                type="button"
                className="bet-link"
                disabled={busy}
                onClick={() => onWithdraw(match.match_id)}
              >
                Wette zurückziehen
              </button>
            )}
            <button type="button" className="bet-link" onClick={() => onDraftChange(null)}>
              Abbrechen
            </button>
          </div>
        </div>
      )}
    </article>
  )
}
