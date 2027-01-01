import { describe, expect, it } from 'vitest'
import {
  NO_SLOTS,
  choose,
  receive,
  remove,
  select,
  skip,
  typedSince,
  unsureCount,
  type CameraDart,
  type Slots,
} from '../camera/slots'
import { fieldByLabel } from '../utils/dartFields'

const dart = (id: number, field: string, sure = true, neighbours: string[] = []): CameraDart => ({
  id,
  field,
  sure,
  neighbours,
})

const labels = (state: Slots) => state.slots.map((slot) => slot.field.label)
const pick = (state: Slots, label: string, time = 0) =>
  choose(state, fieldByLabel(label), time)

const THREE = [dart(1, 'T20'), dart(2, '5'), dart(3, 'D18')]
const FOUR = [...THREE, dart(4, 'BE')]

describe('fieldByLabel', () => {
  it.each([
    ['0', 0, 'miss'],
    ['7', 7, 'single'],
    ['D18', 36, 'double'],
    ['T20', 60, 'triple'],
    ['B', 25, 'bull'],
    ['BE', 50, 'bullseye'],
  ])('finds %s', (label, value, band) => {
    expect(fieldByLabel(label)).toMatchObject({ label, value, band })
  })

  it('rejects a label that is on no button', () => {
    expect(() => fieldByLabel('T21')).toThrow('T21')
  })
})

describe('receive', () => {
  it('fills the slots in the order of the darts', () => {
    const state = receive(NO_SLOTS, THREE)
    expect(labels(state)).toEqual(['T20', '5', 'D18'])
    expect(state.slots.map((slot) => slot.cameraId)).toEqual([1, 2, 3])
    expect(state.active).toBe(3)
  })

  it('keeps the doubt and the neighbours of an unsure dart', () => {
    const state = receive(NO_SLOTS, [dart(1, '5', false, ['20', 'T5'])])
    expect(state.slots[0]).toEqual({
      field: fieldByLabel('5'),
      cameraId: 1,
      isUnsure: true,
      neighbours: [fieldByLabel('20'), fieldByLabel('T5')],
    })
    expect(state.active).toBe(1)
  })

  it('adds nothing for the same list again', () => {
    const state = receive(NO_SLOTS, THREE.slice(0, 2))
    expect(receive(state, THREE.slice(0, 2))).toBe(state)
  })

  it('keeps the slots if the list is empty, e.g. after a restart of the backend', () => {
    const state = receive(NO_SLOTS, THREE)
    expect(receive(state, [])).toBe(state)
  })

  it('puts later camera darts behind a dart entered by hand', () => {
    let state = receive(NO_SLOTS, [dart(1, 'T20')])
    state = pick(state, 'B0')
    state = receive(state, [dart(1, 'T20'), dart(2, '19')])
    expect(labels(state)).toEqual(['T20', 'B0', '19'])
    expect(state.slots[1].cameraId).toBeNull()
  })

  it('never overwrites a slot that was corrected', () => {
    let state = receive(NO_SLOTS, [dart(1, 'T20')])
    state = pick(select(state, 0), 'T1')
    state = receive(state, [dart(1, 'T20'), dart(2, '5')])
    expect(labels(state)).toEqual(['T1', '5'])
  })

  it('leaves the selection of a filled slot alone', () => {
    let state = select(receive(NO_SLOTS, [dart(1, 'T20')]), 0)
    state = receive(state, THREE)
    expect(state.active).toBe(0)
  })

  it('fills everything again into empty slots after a reload', () => {
    const darts = [dart(1, 'T20'), dart(2, '5', false, ['20']), dart(3, 'D18'), dart(4, 'BE')]
    const state = receive(NO_SLOTS, darts)
    expect(labels(state)).toEqual(['T20', '5', 'D18'])
    expect(state.slots.map((slot) => slot.cameraId)).toEqual([1, 2, 3])
    expect(state.slots.map((slot) => slot.isUnsure)).toEqual([false, true, false])
    expect(state.active).toBe(3)
  })

  it('lets a fourth dart wait until a slot gets free', () => {
    let state = receive(NO_SLOTS, FOUR)
    expect(labels(state)).toEqual(['T20', '5', 'D18'])
    state = receive(remove(state, 0), FOUR)
    expect(labels(state)).toEqual(['5', 'D18', 'BE'])
    expect(state.slots.map((slot) => slot.cameraId)).toEqual([2, 3, 4])
  })
})

describe('skip', () => {
  it('never fills in these darts, but later ones', () => {
    const typed = pick(NO_SLOTS, 'T20')
    const state = skip(typed, [dart(1, 'T20')])
    expect(state.slots).toBe(typed.slots)
    expect(labels(receive(state, [dart(1, 'T20'), dart(2, '5')]))).toEqual(['T20', '5'])
  })

  it('leaves the darts alone that have a slot', () => {
    const state = receive(NO_SLOTS, THREE)
    expect(skip(state, THREE)).toBe(state)
    expect(labels(skip(state, FOUR))).toEqual(['T20', '5', 'D18'])
  })
})

describe('typedSince', () => {
  const camera = receive(NO_SLOTS, [dart(1, 'T20')])

  it.each<[string, Slots, boolean]>([
    ['nothing', NO_SLOTS, false],
    ['a camera dart', camera, false],
    ['a dart typed before', pick(camera, '5', 9), false],
    ['a dart typed then', pick(camera, '5', 10), true],
    ['a dart typed before and corrected then', pick(select(pick(camera, '5', 9), 1), '1', 11), true],
    ['a camera dart corrected then', pick(select(camera, 0), 'T1', 11), true],
    ['a dart typed and deleted', remove(pick(camera, '5', 11), 1), false],
  ])('looks at the darts in the slots: %s', (_, state, expected) => {
    expect(typedSince(state, 10)).toBe(expected)
  })
})

describe('choose', () => {
  it('fills the next free slot by hand', () => {
    const state = pick(pick(NO_SLOTS, 'T20'), '5')
    expect(labels(state)).toEqual(['T20', '5'])
    expect(state.slots[0]).toMatchObject({ cameraId: null, isUnsure: false, neighbours: [] })
    expect(state.active).toBe(2)
  })

  it('replaces the selected slot, keeps its camera dart and goes on with the free one', () => {
    let state = receive(NO_SLOTS, THREE.slice(0, 2))
    state = pick(select(state, 0), 'T1')
    expect(labels(state)).toEqual(['T1', '5'])
    expect(state.slots[0].cameraId).toBe(1)
    expect(state.active).toBe(2)
  })

  it.each(['5', '20'])('makes an unsure dart sure with the field %s', (label) => {
    const state = receive(NO_SLOTS, [dart(1, '5', false, ['20'])])
    const chosen = pick(select(state, 0), label)
    expect(chosen.slots[0]).toMatchObject({ cameraId: 1, isUnsure: false })
    expect(chosen.slots[0].field.label).toBe(label)
  })

  it('does nothing with three filled slots and none selected', () => {
    const state = receive(NO_SLOTS, THREE)
    expect(pick(state, '1')).toBe(state)
  })
})

describe('select', () => {
  it('goes back to the free slot if an empty one is tapped', () => {
    const state = select(receive(NO_SLOTS, [dart(1, 'T20')]), 0)
    expect(select(state, 2).active).toBe(1)
  })
})

describe('remove', () => {
  it('moves the later darts up', () => {
    const state = remove(receive(NO_SLOTS, THREE), 1)
    expect(labels(state)).toEqual(['T20', 'D18'])
    expect(state.active).toBe(2)
  })

  it('does not bring a deleted camera dart back', () => {
    const state = remove(receive(NO_SLOTS, THREE), 1)
    expect(labels(receive(state, THREE))).toEqual(['T20', 'D18'])
  })

  it('keeps the selected dart selected', () => {
    const state = remove(select(receive(NO_SLOTS, THREE), 2), 0)
    expect(state.active).toBe(1)
    expect(state.slots[state.active].field.label).toBe('D18')
  })

  it('selects the free slot after the selected dart was removed', () => {
    const state = remove(select(receive(NO_SLOTS, THREE), 0), 0)
    expect(state.active).toBe(2)
  })

  it('ignores an empty slot', () => {
    const state = receive(NO_SLOTS, [dart(1, 'T20')])
    expect(remove(state, 1)).toBe(state)
  })
})

it('counts the unsure darts', () => {
  const darts = [dart(1, '5', false), dart(2, '20'), dart(3, '1', false)]
  expect(unsureCount(NO_SLOTS)).toBe(0)
  expect(unsureCount(receive(NO_SLOTS, darts))).toBe(2)
})
