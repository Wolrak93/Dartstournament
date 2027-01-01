/** The three darts of a visit, filled by the cameras and by hand. */
import type { CameraDart as StatusDart } from '../api/types'
import { fieldByLabel, type DartField } from '../utils/dartFields'

export interface CameraDart extends StatusDart {
  id: number
}

export interface Slot {
  field: DartField
  // null: entered by hand
  cameraId: number | null
  isUnsure: boolean
  // Nearest first
  neighbours: DartField[]
  // Time of the last entry by hand
  typedAt?: number
}

export interface Slots {
  // Without gaps, at most three
  slots: Slot[]
  // The next free slot, or a filled one that the user has selected
  active: number
  // Camera darts that had a slot or were skipped; they are never added (again), even if deleted
  seen: number[]
}

const MAX_SLOTS = 3

export const NO_SLOTS: Slots = { slots: [], active: 0, seen: [] }

const isSelected = (state: Slots) => state.active < state.slots.length

const fromCamera = (dart: CameraDart): Slot => ({
  field: fieldByLabel(dart.field),
  cameraId: dart.id,
  isUnsure: !dart.sure,
  neighbours: dart.neighbours.map(fieldByLabel),
})

/** Adds the new camera darts. Those without a free slot wait for a later call. */
export function receive(state: Slots, darts: CameraDart[]): Slots {
  const added = darts
    .filter((dart) => !state.seen.includes(dart.id))
    .slice(0, MAX_SLOTS - state.slots.length)
  if (added.length === 0) return state
  const slots = [...state.slots, ...added.map(fromCamera)]
  return {
    slots,
    active: isSelected(state) ? state.active : slots.length,
    seen: [...state.seen, ...added.map((dart) => dart.id)],
  }
}

/** Never fills in these darts, because they have already been entered by hand. */
export function skip(state: Slots, darts: CameraDart[]): Slots {
  const skipped = darts.map(({ id }) => id).filter((id) => !state.seen.includes(id))
  return skipped.length === 0 ? state : { ...state, seen: [...state.seen, ...skipped] }
}

/** Whether a dart is in a slot that was entered or changed by hand since then. */
export function typedSince(state: Slots, time: number): boolean {
  return state.slots.some(({ typedAt }) => typedAt !== undefined && typedAt >= time)
}

/** A field entered by hand: replaces the selected slot, otherwise fills the next one. */
export function choose(state: Slots, field: DartField, time: number): Slots {
  if (state.active >= MAX_SLOTS) return state
  const old = state.slots[state.active]
  const slot: Slot =
    old === undefined
      ? { field, cameraId: null, isUnsure: false, neighbours: [], typedAt: time }
      : { ...old, field, isUnsure: false, typedAt: time }
  const slots = [...state.slots]
  slots[state.active] = slot
  return { ...state, slots, active: slots.length }
}

export function select(state: Slots, index: number): Slots {
  return { ...state, active: Math.min(index, state.slots.length) }
}

/** Deletes a dart; the later ones move up. */
export function remove(state: Slots, index: number): Slots {
  if (state.slots[index] === undefined) return state
  const slots = state.slots.filter((_, i) => i !== index)
  let active = slots.length
  if (isSelected(state) && index !== state.active) {
    active = index < state.active ? state.active - 1 : state.active
  }
  return { ...state, slots, active }
}

export function unsureCount(state: Slots): number {
  return state.slots.filter((slot) => slot.isUnsure).length
}
