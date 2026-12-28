interface ScorePanelProps {
  name: string
  isActive: boolean
  remaining: number
  average: number
  /** Points of the darts that are thrown right now. */
  pendingTotal: number
  /** State of the switch to Single-Out, null if the match has none. */
  singleOut: { visits: number; after: number } | null
  checkout: string | null
  finish: string | null
}

/** One side of the match, in the look of the tournament matches. */
export default function ScorePanel({
  name,
  isActive,
  remaining,
  average,
  pendingTotal,
  singleOut,
  checkout,
  finish,
}: ScorePanelProps) {
  const isSingleOut = singleOut !== null && singleOut.visits >= singleOut.after
  // Without a text, the lines keep their place.
  const line = (className: string, text: string | null) => (
    <div className={className} style={{ visibility: text === null ? 'hidden' : 'visible' }}>
      {text ?? '\u00A0'}
    </div>
  )

  return (
    <div
      role="group"
      aria-label={name}
      aria-current={isActive}
      className={`score-team${isActive ? ' score-team--active' : ''}`}
    >
      <div className="score-team-players">
        <div className={`score-player-row${isActive ? ' score-player-row--active' : ''}`}>
          {isActive && <span className="score-active-arrow">{'>'}</span>}
          <span className="score-player-name">{name}</span>
          <span className="score-player-avg">{average.toFixed(2)}</span>
          {singleOut !== null && (
            <span className={`score-so-badge${isSingleOut ? ' score-so-badge--active' : ''}`}>
              {isSingleOut
                ? '✓ SO'
                : `${String(singleOut.visits)} / ${String(singleOut.after)}`}
            </span>
          )}
        </div>
      </div>
      <div className="score-remaining">
        {remaining}
        {pendingTotal > 0 && (
          <span className="score-last-visit">({remaining - pendingTotal})</span>
        )}
      </div>
      <div className="score-suggestions">
        {line('score-checkout', checkout)}
        {line('score-finish', finish)}
      </div>
    </div>
  )
}
