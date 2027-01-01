import type { VisitRequest } from '../api/types'

export interface DartField {
  label: string
  value: number
  band: string
  isBounce: boolean
  isRobinHood: boolean
}

export const SINGLE_ROW: DartField[] = [
  { label: '0', value: 0, band: 'miss', isBounce: false, isRobinHood: false },
  ...Array.from({ length: 20 }, (_, i) => ({
    label: String(i + 1),
    value: i + 1,
    band: 'single',
    isBounce: false,
    isRobinHood: false,
  })),
  { label: 'B', value: 25, band: 'bull', isBounce: false, isRobinHood: false },
]

export const DOUBLE_ROW: DartField[] = [
  { label: 'B0', value: 0, band: 'miss', isBounce: true, isRobinHood: false },
  ...Array.from({ length: 20 }, (_, i) => ({
    label: `D${i + 1}`,
    value: (i + 1) * 2,
    band: 'double',
    isBounce: false,
    isRobinHood: false,
  })),
  { label: 'BE', value: 50, band: 'bullseye', isBounce: false, isRobinHood: false },
]

export const TRIPLE_ROW: DartField[] = [
  { label: 'R0', value: 0, band: 'miss', isBounce: false, isRobinHood: true },
  ...Array.from({ length: 20 }, (_, i) => ({
    label: `T${i + 1}`,
    value: (i + 1) * 3,
    band: 'triple',
    isBounce: false,
    isRobinHood: false,
  })),
]

const ALL_FIELDS = [...SINGLE_ROW, ...DOUBLE_ROW, ...TRIPLE_ROW]

/** The field of a label on the buttons, e.g. of a dart reported by the cameras. */
export function fieldByLabel(label: string): DartField {
  const field = ALL_FIELDS.find((candidate) => candidate.label === label)
  if (field === undefined) throw new Error(`Unknown field ${label}`)
  return field
}

/** Label of a dart on the buttons, e.g. "T20", "BE" or "0" for a miss. */
export function dartLabel(value: number, band: string): string {
  const field = ALL_FIELDS.find((candidate) => candidate.band === band && candidate.value === value)
  return field?.label ?? String(value)
}

/** Builds the request for a visit; missing darts count as misses. */
export function toVisitRequest(
  darts: (DartField | null)[],
  playerId: number,
  knownVisits?: number,
): VisitRequest {
  const all = [0, 1, 2].map((index) => darts[index] ?? null)
  return {
    player_id: playerId,
    dart1: all[0]?.value ?? 0,
    dart2: all[1]?.value ?? 0,
    dart3: all[2]?.value ?? 0,
    bounce_flags: all.map((dart) => dart?.isBounce ?? false),
    robin_hood_flags: all.map((dart) => dart?.isRobinHood ?? false),
    dart_bands: all.map((dart) => dart?.band ?? 'miss'),
    known_visits: knownVisits,
  }
}
