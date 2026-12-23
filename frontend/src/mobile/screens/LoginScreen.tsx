import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getPlayers, mobileLogin } from '../../api/client'
import type { Player } from '../../api/types'
import { setToken } from '../mobileAuth'
import RegisterForm from './RegisterForm'

export default function LoginScreen() {
  const navigate = useNavigate()
  const [players, setPlayers] = useState<Player[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [registering, setRegistering] = useState(false)

  useEffect(() => {
    getPlayers().then((ps) => {
      setPlayers(ps)
      if (ps.length > 0) setSelectedId(ps[0].id)
    })
  }, [])

  const handlePinInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value.replace(/\D/g, '').slice(0, 4)
    setPin(v)
  }

  const handleSubmit = async () => {
    if (!selectedId || pin.length !== 4) return
    setLoading(true)
    setError(null)
    try {
      const resp = await mobileLogin(selectedId, pin)
      setToken(resp.token, resp.player_id, resp.name)
      navigate('/mobile')
    } catch {
      setError('Ungültige PIN. Bitte nochmal versuchen.')
    } finally {
      setLoading(false)
    }
  }

  if (registering) return <RegisterForm onCancel={() => setRegistering(false)} />

  return (
    <div style={{ maxWidth: 320, margin: '60px auto', textAlign: 'center' }}>
      <div style={{ fontSize: 40, marginBottom: 8 }}>🎯</div>
      <h1 style={{ margin: '0 0 4px', fontSize: 22, letterSpacing: 'normal' }}>Backsberger Open</h1>
      <p style={{ color: '#888', marginBottom: 24 }}>Wer bist du?</p>

      <div style={{ marginBottom: 16, textAlign: 'left' }}>
        <label style={{ color: '#888', fontSize: 12, display: 'block', marginBottom: 4 }}>NAME</label>
        <select
          value={selectedId ?? ''}
          onChange={(e) => setSelectedId(Number(e.target.value))}
          style={{ width: '100%', padding: '10px', background: '#1e3a5f', color: '#4fc3f7', border: 'none', borderRadius: 6, fontSize: 14 }}
        >
          {players.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </div>

      <div style={{ marginBottom: 20, textAlign: 'left' }}>
        <label style={{ color: '#888', fontSize: 12, display: 'block', marginBottom: 4 }}>PIN</label>
        <input
          type="password"
          inputMode="numeric"
          maxLength={4}
          value={pin}
          onChange={handlePinInput}
          placeholder="••••"
          style={{ width: '100%', padding: '10px', background: '#222', color: '#fff', border: 'none', borderRadius: 6, fontSize: 20, textAlign: 'center', boxSizing: 'border-box' }}
        />
      </div>

      {error && <p style={{ color: '#f44336', marginBottom: 12 }}>{error}</p>}

      <button
        onClick={handleSubmit}
        disabled={loading || pin.length !== 4 || !selectedId}
        style={{ width: '100%', padding: 12, background: '#1e3a5f', color: '#4fc3f7', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 'bold', cursor: 'pointer' }}
        aria-label="Anmelden"
      >
        {loading ? 'Lädt…' : 'Anmelden'}
      </button>

      <p style={{ margin: '24px 0 10px' }}>Zum ersten Mal hier?</p>
      <button
        type="button"
        onClick={() => setRegistering(true)}
        style={{ width: '100%', padding: 12, background: 'none', color: '#4fc3f7', border: '1px solid #4fc3f7', borderRadius: 8, fontSize: 14, fontWeight: 'bold', cursor: 'pointer' }}
      >
        Als Zuschauer mitmachen
      </button>
    </div>
  )
}
