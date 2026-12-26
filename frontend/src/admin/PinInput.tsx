interface Props {
  label: string
  value: string
  onChange: (pin: string) => void
  autoFocus?: boolean
}

export default function PinInput({ label, value, onChange, autoFocus = false }: Props) {
  return (
    <label className="admin-field">
      <span>{label}</span>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={8}
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, ''))}
        autoFocus={autoFocus}
      />
    </label>
  )
}
