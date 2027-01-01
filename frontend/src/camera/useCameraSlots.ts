import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { DartField } from '../utils/dartFields'
import {
  choose,
  NO_SLOTS,
  receive,
  remove,
  select,
  skip,
  typedSince,
  unsureCount,
  type Slot,
} from './slots'
import type { CameraEntry } from './useCameraEntry'

const SLOTS = 3
/** So long after a change of the buttons, a tap can be the second one of a double tap. */
export const DOUBLE_TAP_MS = 700

/**
 * The darts of one visit, entered by hand and, if they are on, by the cameras. Render the
 * component with a new key for every visit: nothing else clears the slots.
 *
 * @param onDartsChange - called after every change, but not at the start without darts
 */
export function useCameraSlots(
  camera: CameraEntry | undefined,
  onDartsChange: (darts: DartField[], total: number) => void,
) {
  const isOn = camera?.isOn ?? false
  const missingSince = camera?.missingSince ?? null
  const [stored, setStored] = useState(NO_SLOTS)
  // Darts that landed during an outage would appear twice if they were also typed
  const [outage, setOutage] = useState(missingSince)
  if (outage !== missingSince) setOutage(missingSince)
  const isTypedMeanwhile =
    outage !== null && missingSince === null && typedSince(stored, outage)
  const known = isTypedMeanwhile ? skip(stored, camera?.darts ?? []) : stored
  // On every render, as a dart can also wait for a slot that gets free by hand
  const received = isOn ? receive(known, camera!.darts) : known
  if (received !== stored) setStored(received)
  // Without the cameras no slot can be selected, so one selected before does not count
  const entry = isOn ? received : select(received, SLOTS)
  const { slots, active } = entry
  const unsure = unsureCount(entry)

  const darts = slots.map(({ field }) => field)
  const total = darts.reduce((sum, { value }) => sum + value, 0)
  const labels = darts.map(({ label }) => label).join(' ')
  const reported = useRef('')
  const reportDarts = useEffectEvent(() => onDartsChange(darts, total))
  useEffect(() => {
    if (labels === reported.current) return
    reported.current = labels
    reportDarts()
  }, [labels])
  // A component that is mounted again reports again, e.g. in StrictMode
  useEffect(
    () => () => {
      reported.current = ''
    },
    [],
  )

  // The darts of the next player can already wait and appear at once after saving. The second
  // tap of a double tap would then confirm them, although nobody has checked them.
  const shownAt = useRef(0)
  useEffect(() => {
    shownAt.current = performance.now()
  }, [])

  return {
    slots,
    /** The selected slot, otherwise the next free one; 3 if there is none. */
    active,
    /** The selected dart, if it is unsure */
    unsureSlot: slots.find((slot, index) => index === active && slot.isUnsure) ?? null,
    hasCameraDarts: slots.some(({ cameraId }) => cameraId !== null),
    darts,
    total,
    isFull: active >= SLOTS,
    /** Text of the button that confirms a visit with unsure darts, otherwise null */
    confirmText: unsure > 0 ? `Bestätigen (${unsure} unsicher)` : null,
    /** With the cameras, ignores a tap right after the entry of this visit has appeared. */
    confirm: (save: () => void) => {
      if (isOn && performance.now() - shownAt.current < DOUBLE_TAP_MS) return
      save()
    },
    chooseField: (field: DartField) => {
      setStored(choose(entry, field, performance.now()))
    },
    selectSlot: (index: number) => setStored(select(entry, index)),
    /** Deletes the selected dart, otherwise the last one. */
    deleteDart: () => {
      const index = Math.min(active, slots.length - 1)
      const cameraId = slots.at(index)?.cameraId ?? null
      if (cameraId !== null) camera?.removeDart(cameraId)
      setStored(remove(entry, index))
    },
  }
}

/** Name of a slot for screen readers, e.g. "Dart 2: 5, unsicher" */
export function slotLabel(index: number, slot: Slot | undefined): string {
  const unsure = slot?.isUnsure ? ', unsicher' : ''
  return `Dart ${index + 1}: ${slot?.field.label ?? 'leer'}${unsure}`
}

/** An unsure dart must be recognisable without its colour. */
export function slotText(slot: Slot): string {
  return slot.isUnsure ? `${slot.field.label} ?` : slot.field.label
}
