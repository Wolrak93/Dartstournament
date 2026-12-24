import { useState, type ReactNode } from 'react'
import { DOUBLE_ROW, SINGLE_ROW, TRIPLE_ROW, type DartField } from '../../utils/dartFields'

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

export interface PendingScore {
  total: number
  count: number
}

interface DartPadProps {
  /** Display above the fields, given the score of the darts entered so far. */
  children: (pending: PendingScore) => ReactNode
  busy: boolean
  /** False while it is nobody's turn. */
  canConfirm: boolean
  onDartsChange: (darts: DartField[]) => void
  onConfirm: (darts: DartField[]) => void
}

/** Fields and buttons for one visit. Render it with a new key to clear the darts. */
export default function DartPad({
  children,
  busy,
  canConfirm,
  onDartsChange,
  onConfirm,
}: DartPadProps) {
  const [darts, setDarts] = useState<DartField[]>([])
  const [band, setBand] = useState<Band>('Single')

  const change = (next: DartField[]) => {
    setDarts(next)
    onDartsChange(next)
  }

  const add = (field: DartField) => {
    change([...darts, field])
    setBand('Single')
  }

  const isFull = darts.length === 3

  return (
    <section className="referee-entry" aria-label="Eingabe">
      {children({
        total: darts.reduce((sum, dart) => sum + dart.value, 0),
        count: darts.length,
      })}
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
          disabled={busy || darts.length === 0 || !canConfirm}
        >
          Bestätigen
        </button>
      </div>
    </section>
  )
}
