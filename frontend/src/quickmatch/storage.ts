import { randomId } from '../utils/randomId'
import { replay, type Quickmatch } from './engine'

const STORAGE_KEY = 'quickmatch'

/** Also kept after the end: the setup starts with the settings of the last match. */
export function saveMatch(match: Quickmatch): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(match))
}

/** The running or last match; null if there is none or if it is unreadable. */
export function loadMatch(): Quickmatch | null {
  try {
    const match = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Quickmatch
    if (match.settings.sides.length !== 2) return null
    replay(match) // throws if something is missing
    if (match.id === undefined) {
      // Stored by an older version
      match.id = randomId()
      saveMatch(match)
    }
    return match
  } catch {
    return null
  }
}
