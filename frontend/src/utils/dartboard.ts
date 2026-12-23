/**
 * Dartboard geometry and simulated throws for the throw profile page.
 *
 * Positions are in mm, the centre is 0/0, y points down as in SVG. The checkouts
 * themselves are calculated by the backend (app/services/dartboard.py).
 */

export interface Point {
  x: number
  y: number
}

// Numbers clockwise, starting at the top
export const SEGMENTS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]

export const RADIUS = {
  bullseye: 6.35,
  bull: 15.9,
  tripleInner: 99,
  tripleOuter: 107,
  doubleInner: 162,
  doubleOuter: 170,
}

/** Radii of the aiming points; a single is aimed at its large outer area. */
const AIM_RADIUS = { single: 134.5, double: 166, triple: 103 }

/** Position on the circle; `segment` counts clockwise and may be fractional. */
export function polar(radius: number, segment: number): Point {
  const angle = (segment * Math.PI) / 10
  return { x: radius * Math.sin(angle), y: -radius * Math.cos(angle) }
}

function numberAt({ x, y }: Point): number {
  const degrees = (Math.atan2(x, -y) * 180) / Math.PI
  return SEGMENTS[Math.floor(((degrees + 369) % 360) / 18)]
}

/** Index of the segment of a field such as "20", "D16" or "T19". */
export function segmentOf(field: string): number {
  return SEGMENTS.indexOf(Number(field.replace(/\D/g, '')))
}

/** Field and points of a dart. "Bull" stands for bull and bullseye. */
export function scoreAt(point: Point): { field: string | null; points: number } {
  const radius = Math.hypot(point.x, point.y)
  if (radius <= RADIUS.bullseye) return { field: 'Bull', points: 50 }
  if (radius <= RADIUS.bull) return { field: 'Bull', points: 25 }
  if (radius > RADIUS.doubleOuter) return { field: null, points: 0 }
  const number = numberAt(point)
  if (radius >= RADIUS.tripleInner && radius <= RADIUS.tripleOuter) {
    return { field: `T${number}`, points: 3 * number }
  }
  if (radius >= RADIUS.doubleInner) return { field: `D${number}`, points: 2 * number }
  return { field: `${number}`, points: number }
}

/** Field for a tap. The rings are too narrow for a finger, so their zones are wider. */
export function fieldFromTap(point: Point): string {
  const radius = Math.hypot(point.x, point.y)
  const number = numberAt(point)
  if (radius < 30) return 'Bull'
  if (radius < 85) return `${number}`
  if (radius < 121) return `T${number}`
  if (radius < 150) return `${number}`
  return `D${number}`
}

export function aimPoint(field: string): Point {
  if (field === 'Bull') return { x: 0, y: 0 }
  if (field.startsWith('T')) return polar(AIM_RADIUS.triple, segmentOf(field))
  if (field.startsWith('D')) return polar(AIM_RADIUS.double, segmentOf(field))
  return polar(AIM_RADIUS.single, segmentOf(field))
}

/**
 * Normally distributed sample with sigma = 1. The fixed seed keeps the pattern, so
 * that moving the slider only changes the spread.
 */
function createSample(size: number): Point[] {
  let seed = 7
  const random = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  return Array.from({ length: size }, () => {
    const radius = Math.sqrt(-2 * Math.log(random()))
    const angle = 2 * Math.PI * random()
    return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) }
  })
}

const SAMPLE = createSample(4000)

export function simulateThrows(field: string, sigma: number, count = SAMPLE.length): Point[] {
  const aim = aimPoint(field)
  return SAMPLE.slice(0, count).map(({ x, y }) => ({ x: aim.x + sigma * x, y: aim.y + sigma * y }))
}

/** How many of 100 throws at a field hit it. */
export function hitsPerHundred(field: string, sigma: number): number {
  const throws = simulateThrows(field, sigma)
  return (100 * throws.filter((point) => scoreAt(point).field === field).length) / throws.length
}

/** Expected 3-dart average when always aiming at the treble 20. */
export function averageOnT20(sigma: number): number {
  const throws = simulateThrows('T20', sigma)
  return (3 * throws.reduce((sum, point) => sum + scoreAt(point).points, 0)) / throws.length
}
