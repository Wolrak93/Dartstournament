import { useEffect, useEffectEvent } from 'react'
import { DartGrid, type DartFieldSelectorProps } from '../components/DartFieldSelector'
// With its ending: without it, Windows finds cameraStatus.ts.
import CameraStatus from './CameraStatus.tsx'
import UnsurePicker from './UnsurePicker'
import type { CameraEntry } from './useCameraEntry'
import { slotLabel, slotText, useCameraSlots } from './useCameraSlots'
import './entry.css'

interface CameraFieldSelectorProps extends Omit<DartFieldSelectorProps, 'clearOnConfirm'> {
  camera: CameraEntry
}

/**
 * Entry of a visit on the main screen while the cameras are on. Only a new key clears the
 * darts, so they are still there if saving fails.
 */
export default function CameraFieldSelector({
  camera,
  onConfirm,
  onDartsChange,
  disabled,
}: CameraFieldSelectorProps) {
  // The parent must neither keep the darts of the entry before nor leave these to the next
  // one. Before useCameraSlots, as its effect reports the darts that are already there.
  const clear = useEffectEvent(() => onDartsChange(0, 0))
  useEffect(() => {
    clear()
    return () => clear()
  }, [])

  const entry = useCameraSlots(camera, (changed, total) => onDartsChange(total, changed.length))
  const { slots, darts } = entry

  const slotClass = (index: number) =>
    [
      'dart-slot',
      index === entry.active && 'dart-slot--active',
      index < slots.length && 'dart-slot--filled',
      slots.at(index)?.isUnsure && 'dart-slot--unsure',
    ]
      .filter(Boolean)
      .join(' ')

  return (
    <div className="dart-selector dart-selector--camera" aria-label="Dart-Feld-Auswahl">
      <div className="camera-bar">
        <CameraStatus camera={camera} />
        {entry.unsureSlot !== null && !disabled && (
          <UnsurePicker slot={entry.unsureSlot} onChoose={entry.chooseField} />
        )}
      </div>
      <div className="dart-slots">
        {[0, 1, 2].map((index) => {
          const slot = slots.at(index)
          return (
            <button
              key={index}
              type="button"
              className={slotClass(index)}
              onClick={() => entry.selectSlot(index)}
              disabled={disabled}
              aria-label={slotLabel(index, slot)}
            >
              <span className="dart-slot-number">Dart {index + 1}</span>
              <span className="dart-slot-value">{slot ? slotText(slot) : '—'}</span>
              {slot && <span className="dart-slot-pts">{slot.field.value} pts</span>}
            </button>
          )
        })}
        <div className="dart-slots-actions">
          <button
            type="button"
            className="dart-btn dart-btn--del"
            onClick={entry.deleteDart}
            disabled={disabled || darts.length === 0}
            aria-label="DEL"
          >
            DEL
          </button>
          <button
            type="button"
            className={`dart-btn dart-btn--confirm${entry.confirmText ? ' dart-btn--unsure' : ''}`}
            onClick={() =>
              entry.confirm(() => onConfirm([0, 1, 2].map((index) => darts.at(index) ?? null)))
            }
            disabled={disabled || darts.length === 0}
          >
            {entry.confirmText ?? '✓'}
          </button>
        </div>
      </div>
      <DartGrid onSelect={entry.chooseField} disabled={disabled || entry.isFull} />
    </div>
  )
}
