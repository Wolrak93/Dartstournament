interface StepperProps {
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}

/** Number with large buttons for minus and plus. */
export default function Stepper({ label, value, min, max, onChange }: StepperProps) {
  return (
    <div className="qm-stepper" role="group" aria-label={label}>
      <span className="qm-stepper-label">{label}</span>
      <button
        type="button"
        aria-label={`${label} verringern`}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        −
      </button>
      <output className="qm-stepper-value">{value}</output>
      <button
        type="button"
        aria-label={`${label} erhöhen`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </div>
  )
}
