import { formatStake } from '../../utils/money'

const QUICK_STAKES = [10, 50, 100]

/** What both kinds of bet card pass on to the form. */
export interface StakeFormActions {
  busy: boolean
  error: string | null
  onPlace: (amount: number) => void
  onWithdraw: () => void
}

interface StakeFormProps extends StakeFormActions {
  amount: string
  /** The bet is on this person or team. */
  pickName: string
  available: number
  /** Stake of the bet that is being changed, null for a new bet */
  placedStake: number | null
  onAmountChange: (amount: string) => void
  onCancel: () => void
}

export default function StakeForm({
  amount,
  pickName,
  available,
  placedStake,
  busy,
  error,
  onAmountChange,
  onPlace,
  onWithdraw,
  onCancel,
}: StakeFormProps) {
  // The stake of the current bet is available again when it is changed.
  const maxStake = Math.max(0, Math.floor(available) + (placedStake ?? 0))
  const stake = Number(amount)

  return (
    <div className="bet-form">
      <label className="bet-amount">
        Einsatz in ¥$
        <input
          inputMode="numeric"
          autoComplete="off"
          value={amount}
          onChange={(event) => onAmountChange(event.target.value.replace(/\D/g, ''))}
        />
      </label>
      <div className="bet-chips">
        {QUICK_STAKES.map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => onAmountChange(String(Math.min(maxStake, stake + value)))}
          >
            {`+${value}`}
          </button>
        ))}
        <button type="button" onClick={() => onAmountChange(String(maxStake))}>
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
        onClick={() => onPlace(stake)}
      >
        {`${formatStake(stake)} auf ${pickName} setzen`}
      </button>
      <div className="bet-form-links">
        {placedStake !== null && (
          <button type="button" className="bet-link" disabled={busy} onClick={onWithdraw}>
            Wette zurückziehen
          </button>
        )}
        <button type="button" className="bet-link" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </div>
  )
}
