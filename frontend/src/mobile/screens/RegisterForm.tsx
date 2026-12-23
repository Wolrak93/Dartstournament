import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { mobileRegister } from '../../api/client'
import { setToken } from '../mobileAuth'
import './RegisterForm.css'

/** Lets a guest create an own account and logs in directly. */
export default function RegisterForm({ onCancel }: { onCancel: () => void }) {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const trimmedName = name.trim()
  const isComplete = trimmedName !== '' && pin.length === 4

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!isComplete) return
    setLoading(true)
    setError(null)
    try {
      const response = await mobileRegister(trimmedName, pin)
      setToken(response.token, response.player_id, response.name)
      navigate('/mobile')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registrierung fehlgeschlagen.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <form className="register-form" onSubmit={(event) => void handleSubmit(event)}>
      <h1 className="register-title">Als Zuschauer mitmachen</h1>
      <label className="register-field">
        Dein Name
        <input
          value={name}
          maxLength={30}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="register-field">
        Wähle eine PIN (4 Ziffern)
        <input
          value={pin}
          inputMode="numeric"
          autoComplete="off"
          onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))}
        />
      </label>
      {error !== null && (
        <p className="register-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="register-submit" disabled={!isComplete || loading}>
        {loading ? 'Lädt…' : 'Mit 1000 ¥$ starten'}
      </button>
      <p className="register-hint">Merk dir die PIN, du brauchst sie beim nächsten Login.</p>
      <button type="button" className="register-cancel" onClick={onCancel}>
        ← Zurück zum Login
      </button>
    </form>
  )
}
