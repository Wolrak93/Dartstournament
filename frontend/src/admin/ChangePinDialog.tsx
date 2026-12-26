import { useEffect, useId, useState, type FormEvent } from 'react'
import { changeAdminPin } from '../api/client'
import { setAdminToken } from './adminAuth'
import PinInput from './PinInput'
import { newPinError } from './pinRules'
import './admin.css'

export default function ChangePinDialog({ onClose }: { onClose: () => void }) {
  const titleId = useId()
  const [current, setCurrent] = useState('')
  const [pin, setPin] = useState('')
  const [repeated, setRepeated] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isSending, setIsSending] = useState(false)

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose])

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    const problem = newPinError(pin, repeated)
    setError(problem)
    if (problem !== null) return
    setIsSending(true)
    try {
      const { token } = await changeAdminPin(current, pin)
      setAdminToken(token)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ändern fehlgeschlagen')
      setCurrent('')
      setIsSending(false)
    }
  }

  return (
    <div className="admin-overlay">
      <form
        className="admin-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={handleSubmit}
      >
        <h2 id={titleId}>Admin-PIN ändern</h2>
        <PinInput label="Bisherige PIN" value={current} onChange={setCurrent} autoFocus />
        <PinInput label="Neue PIN" value={pin} onChange={setPin} />
        <PinInput label="Neue PIN wiederholen" value={repeated} onChange={setRepeated} />
        {error !== null && (
          <p className="admin-error" role="alert">
            {error}
          </p>
        )}
        <div className="admin-dialog__actions">
          <button type="button" className="admin-btn admin-btn--quiet" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="admin-btn" disabled={isSending || current.length < 4}>
            Speichern
          </button>
        </div>
      </form>
    </div>
  )
}
