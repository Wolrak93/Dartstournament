import type { DartField } from '../utils/dartFields'
import type { Slot } from './slots'
import './entry.css'

interface UnsurePickerProps {
  slot: Slot
  onChoose: (field: DartField) => void
}

/** The fields that an unsure dart can be in: the detected one first, then the neighbours. */
export default function UnsurePicker({ slot, onChoose }: UnsurePickerProps) {
  return (
    <div className="unsure-picker" role="group" aria-label="Welches Feld?">
      {[slot.field, ...slot.neighbours].map((field) => (
        <button key={field.label} type="button" onClick={() => onChoose(field)}>
          {field.label}
        </button>
      ))}
    </div>
  )
}
