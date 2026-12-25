import { useEffect, useRef } from 'react'
import './SpecialEventPopup.css'

/** Longer than a special event: nobody should miss the new rule. */
const DISPLAY_MS = 3000

/** Announces the start of Single-Out in the style of the special events. */
export function SingleOutPopup({ onDone }: { onDone: () => void }) {
  // Always hold the latest onDone without restarting the timer
  const onDoneRef = useRef(onDone)
  useEffect(() => {
    onDoneRef.current = onDone
  })

  useEffect(() => {
    const timer = setTimeout(() => onDoneRef.current(), DISPLAY_MS)
    return () => clearTimeout(timer)
  }, [])

  return (
    <div className="event-popup" role="status" aria-live="assertive">
      <div className="event-popup-card event-popup-card--single-out">
        <div className="event-popup-name">Single-Out!</div>
        <div className="event-popup-text">Ab jetzt zählt jedes Feld als Finish</div>
      </div>
    </div>
  )
}
