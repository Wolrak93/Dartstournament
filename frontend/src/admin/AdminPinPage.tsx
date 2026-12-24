import { useState, type FormEvent } from 'react'
import { adminLogin, setFirstAdminPin } from '../api/client'
import { setAdminToken } from './adminAuth'
import PinInput from './PinInput'
import { newPinError } from './pinRules'

interface Props {
  isSetup: boolean
  onUnlock: () => void
}

export default function AdminPinPage({ isSetup, onUnlock }: Props) {
  const [pin, setPin] = useState('')
  const [repeated, setRepeated] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isSending, setIsSending] = useState(false)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    const problem = isSetup ? newPinError(pin, repeated) : null
    setError(problem)
    if (problem !== null) return
    setIsSending(true)
    try {
      const { token } = await (isSetup ? setFirstAdminPin(pin) : adminLogin(pin))
      setAdminToken(token)
      onUnlock()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Entsperren fehlgeschlagen')
      setPin('')
      setRepeated('')
      setIsSending(false)
    }
  }

  return (
    <main className="admin-page admin-pin">
      <h1>Backsberger Open</h1>
      <form onSubmit={handleSubmit}>
        {isSetup && (
          <p>
            Lege eine Admin-PIN mit 4 bis 8 Ziffern fest. Sie schützt diese Startseite, neue
            Turniere und die Spielerverwaltung.
          </p>
        )}
        <PinInput label="Admin-PIN" value={pin} onChange={setPin} autoFocus />
        {isSetup && (
          <PinInput label="Admin-PIN wiederholen" value={repeated} onChange={setRepeated} />
        )}
        {error !== null && (
          <p className="admin-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="admin-btn" disabled={isSending || pin.length < 4}>
          {isSetup ? 'PIN festlegen' : 'Entsperren'}
        </button>
      </form>
    </main>
  )
}
