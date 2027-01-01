import { useState } from 'react'
import type { Visit } from './useCameraEntry'

/**
 * Holds the entry of another leg back while a visit is being saved or corrected.
 *
 * At this time, the state of the match can already show the next leg although the screen does
 * not know yet that it has to show the result of the last one. The entry of the next leg
 * would end the last one for the cameras: its darts would be missing in a correction, and
 * darts thrown before the start of the leg would count.
 *
 * @param entry - null while this device enters no visit
 */
export function useOpenLeg(entry: Visit | null, isBusy: boolean): Visit | null {
  const [openLeg, setOpenLeg] = useState<number | null>(null)
  if (entry === null || entry.leg === openLeg) return entry
  if (isBusy) return null
  setOpenLeg(entry.leg)
  return entry
}
