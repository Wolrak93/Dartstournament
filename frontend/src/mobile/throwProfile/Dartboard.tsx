import type { MouseEvent } from 'react'
import {
  aimPoint,
  fieldFromTap,
  polar,
  RADIUS,
  SEGMENTS,
  segmentOf,
  type Point,
} from '../../utils/dartboard'

// Half the width of the drawing in mm, including the numbers around the board
const HALF_SIZE = 200
const NUMBER_RADIUS = 184

function ringPath(segment: number, inner: number, outer: number): string {
  const at = (radius: number, position: number) => {
    const { x, y } = polar(radius, position)
    return `${x.toFixed(2)} ${y.toFixed(2)}`
  }
  const [start, end] = [segment - 0.5, segment + 0.5]
  return [
    `M${at(inner, start)}`,
    `L${at(outer, start)}`,
    `A${outer} ${outer} 0 0 1 ${at(outer, end)}`,
    `L${at(inner, end)}`,
    `A${inner} ${inner} 0 0 0 ${at(inner, start)}Z`,
  ].join('')
}

function Segment({ index }: { index: number }) {
  const area = index % 2 === 0 ? 'board-dark' : 'board-light'
  const ring = index % 2 === 0 ? 'board-red' : 'board-green'
  const label = polar(NUMBER_RADIUS, index)
  return (
    <>
      <path className={area} d={ringPath(index, RADIUS.bull, RADIUS.doubleInner)} />
      <path className={ring} d={ringPath(index, RADIUS.tripleInner, RADIUS.tripleOuter)} />
      <path className={ring} d={ringPath(index, RADIUS.doubleInner, RADIUS.doubleOuter)} />
      <text className="board-number" x={label.x} y={label.y}>
        {SEGMENTS[index]}
      </text>
    </>
  )
}

/** Outline of a strong field, slightly larger than the field itself. */
function Mark({ field }: { field: string }) {
  if (field === 'Bull') return <circle className="board-mark" r={RADIUS.bull + 1} />
  const segment = segmentOf(field)
  if (field.startsWith('T')) return <path className="board-mark" d={ringPath(segment, 96, 110)} />
  if (field.startsWith('D')) return <path className="board-mark" d={ringPath(segment, 159, 173)} />
  return (
    <>
      <path className="board-mark" d={ringPath(segment, 18, 97)} />
      <path className="board-mark" d={ringPath(segment, 109, 160)} />
    </>
  )
}

interface DartboardProps {
  target: string
  throws: Point[]
  markedFields: string[]
  onSelect: (field: string) => void
}

/** Dartboard with simulated throws; a tap selects a field. */
export default function Dartboard({ target, throws, markedFields, onSelect }: DartboardProps) {
  const aim = aimPoint(target)

  const handleClick = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const toMm = (offset: number, size: number) => (offset / size - 0.5) * 2 * HALF_SIZE
    onSelect(
      fieldFromTap({
        x: toMm(event.clientX - box.left, box.width),
        y: toMm(event.clientY - box.top, box.height),
      }),
    )
  }

  return (
    <svg
      className="board"
      viewBox={`${-HALF_SIZE} ${-HALF_SIZE} ${2 * HALF_SIZE} ${2 * HALF_SIZE}`}
      role="img"
      aria-label={`Dartboard mit simulierten Würfen auf ${target}`}
      onClick={handleClick}
    >
      <circle className="board-surround" r={HALF_SIZE - 2} />
      {SEGMENTS.map((number, index) => (
        <Segment key={number} index={index} />
      ))}
      <circle className="board-green" r={RADIUS.bull} />
      <circle className="board-red" r={RADIUS.bullseye} />
      {markedFields.map((field) => (
        <Mark key={field} field={field} />
      ))}
      {throws.map(({ x, y }, index) => (
        // The order of the throws never changes.
        <circle key={index} className="board-throw" cx={x} cy={y} r="3.4" />
      ))}
      <path className="board-aim" d={`M${aim.x - 11} ${aim.y}h22M${aim.x} ${aim.y - 11}v22`} />
    </svg>
  )
}
