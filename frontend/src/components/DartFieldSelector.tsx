import { useState } from 'react'
import { DOUBLE_ROW, SINGLE_ROW, TRIPLE_ROW, type DartField } from '../utils/dartFields'
import './DartFieldSelector.css'

interface DartFieldSelectorProps {
  /** Always three entries; null for a dart that was not entered. */
  onConfirm: (darts: (DartField | null)[]) => void
  onDartsChange: (total: number, count: number) => void
  disabled: boolean
  /** false: the parent resets the component with a new key, e.g. after saving. */
  clearOnConfirm?: boolean
}

/** Entry of a visit on the main screen: three slots and one button per field. */
export default function DartFieldSelector({
  onConfirm,
  onDartsChange,
  disabled,
  clearOnConfirm = true,
}: DartFieldSelectorProps) {
  const [darts, setDarts] = useState<(DartField | null)[]>([null, null, null])
  const [activeSlot, setActiveSlot] = useState(0)

  function dartTotal(d: (DartField | null)[]): number {
    return d.reduce((sum, slot) => sum + (slot?.value ?? 0), 0)
  }

  function selectField(field: DartField) {
    if (disabled) return
    setDarts((prev) => {
      const next = [...prev]
      next[activeSlot] = field
      onDartsChange(dartTotal(next), next.filter((d) => d !== null).length)
      return next
    })
    setActiveSlot((prev) => (prev < 2 ? prev + 1 : prev))
  }

  function handleSlotClick(idx: number) {
    if (disabled) return
    setActiveSlot(idx)
  }

  function handleDel() {
    if (disabled) return
    // Clear active slot; if it's empty, go back one and clear that
    setDarts((prev) => {
      const next = [...prev]
      if (next[activeSlot] !== null) {
        next[activeSlot] = null
        onDartsChange(dartTotal(next), next.filter((d) => d !== null).length)
        return next
      }
      if (activeSlot > 0) {
        next[activeSlot - 1] = null
        onDartsChange(dartTotal(next), next.filter((d) => d !== null).length)
        return next
      }
      return next
    })
    setActiveSlot((prev) => {
      if (darts[prev] !== null) return prev
      return prev > 0 ? prev - 1 : 0
    })
  }

  function handleConfirm() {
    onConfirm(darts)
    if (!clearOnConfirm) return
    setDarts([null, null, null])
    onDartsChange(0, 0)
    setActiveSlot(0)
  }

  const hasAnyDart = darts.some((d) => d !== null)

  return (
    <div className="dart-selector" aria-label="Dart-Feld-Auswahl">
      {/* Dart slots */}
      <div className="dart-slots">
        {darts.map((d, i) => (
          <button
            key={i}
            type="button"
            className={`dart-slot${i === activeSlot ? ' dart-slot--active' : ''}${d !== null ? ' dart-slot--filled' : ''}`}
            onClick={() => handleSlotClick(i)}
            disabled={disabled}
            aria-label={`Dart ${i + 1}: ${d?.label ?? 'leer'}`}
          >
            <span className="dart-slot-number">Dart {i + 1}</span>
            <span className="dart-slot-value">{d?.label ?? '—'}</span>
            {d !== null && <span className="dart-slot-pts">{d.value} pts</span>}
          </button>
        ))}
        <div className="dart-slots-actions">
          <button
            type="button"
            className="dart-btn dart-btn--del"
            onClick={handleDel}
            disabled={disabled || !hasAnyDart}
            aria-label="DEL"
          >
            DEL
          </button>
          <button
            type="button"
            className="dart-btn dart-btn--confirm"
            onClick={handleConfirm}
            disabled={disabled || !hasAnyDart}
          >
            ✓
          </button>
        </div>
      </div>

      {/* Field grid */}
      <div className="dart-field-grid">
        <div className="dart-field-row dart-field-row--singles">
          {SINGLE_ROW.map((f) => (
            <button
              key={f.label}
              type="button"
              className="dart-field-btn"
              onClick={() => selectField(f)}
              disabled={disabled}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="dart-field-row dart-field-row--doubles">
          {DOUBLE_ROW.map((f) => (
            <button
              key={f.label}
              type="button"
              className="dart-field-btn dart-field-btn--double"
              onClick={() => selectField(f)}
              disabled={disabled}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="dart-field-row dart-field-row--triples">
          {TRIPLE_ROW.map((f) => (
            <button
              key={f.label}
              type="button"
              className="dart-field-btn dart-field-btn--triple"
              onClick={() => selectField(f)}
              disabled={disabled}
            >
              {f.label}
            </button>
          ))}
          {/* Spacer: no triple bull exists — keeps columns aligned with single/double rows */}
          <div className="dart-field-btn dart-field-btn--spacer" aria-hidden="true" />
        </div>
      </div>
    </div>
  )
}
