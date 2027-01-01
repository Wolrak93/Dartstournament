import { useRef, useState, type ReactNode } from 'react'
import CameraStatus from '../../camera/CameraStatus'
import UnsurePicker from '../../camera/UnsurePicker'
import type { CameraEntry } from '../../camera/useCameraEntry'
import { DOUBLE_TAP_MS, slotLabel, slotText, useCameraSlots } from '../../camera/useCameraSlots'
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
  camera?: CameraEntry
  /** False while it is nobody's turn. */
  canConfirm: boolean
  /** Also called when the cameras fill in darts. */
  onDartsChange: (darts: DartField[]) => void
  onConfirm: (darts: DartField[]) => void
}

/** Fields and buttons for one visit. Render it with a new key to clear the darts. */
export default function DartPad({
  children,
  busy,
  camera,
  canConfirm,
  onDartsChange,
  onConfirm,
}: DartPadProps) {
  const entry = useCameraSlots(camera, onDartsChange)
  const { slots, darts, isFull } = entry
  const [band, setBand] = useState<Band>('Single')

  const enter = (field: DartField) => {
    entry.chooseField(field)
    setBand('Single')
  }

  // The neighbours disappear after the choice, and the bands move under the finger
  const pickedAt = useRef(-Infinity)
  const pick = (field: DartField) => {
    pickedAt.current = performance.now()
    enter(field)
  }

  return (
    <section className="referee-entry" aria-label="Eingabe">
      {/* Above the score: a tap on a slot must not hit its button */}
      {camera && <CameraStatus camera={camera} hasCameraDarts={entry.hasCameraDarts} />}
      {children({ total: entry.total, count: darts.length })}
      <ol className="referee-slots" aria-label="Darts">
        {[0, 1, 2].map((index) => {
          const slot = slots.at(index)
          const text = slot ? slotText(slot) : '–'
          if (!camera?.isOn) return <li key={index}>{text}</li>
          return (
            <li key={index}>
              <button
                type="button"
                className={slot?.isUnsure ? 'referee-unsure' : undefined}
                aria-label={slotLabel(index, slot)}
                aria-pressed={slot !== undefined && index === entry.active}
                onClick={() => entry.selectSlot(index)}
                disabled={busy}
              >
                {text}
              </button>
            </li>
          )
        })}
      </ol>
      {entry.unsureSlot !== null && !busy && (
        <UnsurePicker slot={entry.unsureSlot} onChoose={pick} />
      )}
      <div className="referee-bands" role="group" aria-label="Feldart">
        {(Object.keys(NUMBERS) as Band[]).map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={band === name}
            onClick={() => {
              if (performance.now() - pickedAt.current >= DOUBLE_TAP_MS) setBand(name)
            }}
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
            onClick={() => enter(field)}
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
            onClick={() => enter(field)}
            disabled={busy || isFull}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="referee-actions">
        <button type="button" onClick={entry.deleteDart} disabled={busy || darts.length === 0}>
          Löschen
        </button>
        <button
          type="button"
          className={`referee-primary${entry.confirmText ? ' referee-primary--unsure' : ''}`}
          onClick={() => entry.confirm(() => onConfirm(darts))}
          disabled={busy || darts.length === 0 || !canConfirm}
        >
          {entry.confirmText ?? 'Bestätigen'}
        </button>
      </div>
    </section>
  )
}
