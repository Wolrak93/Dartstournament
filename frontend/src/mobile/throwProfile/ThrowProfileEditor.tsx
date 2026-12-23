import { useState } from 'react'
import { deleteThrowProfile, saveThrowProfile } from '../../api/client'
import type { ThrowProfile } from '../../api/types'
import { averageOnT20, hitsPerHundred, simulateThrows } from '../../utils/dartboard'
import Dartboard from './Dartboard'

type Tab = 'normal' | 'strong'

const TABS: { id: Tab; label: string; hint: string; slider: string }[] = [
  {
    id: 'normal',
    label: 'Normale Felder',
    hint: 'So streuen deine Würfe. Tippe auf das Board, um das Ziel zu wechseln.',
    slider: 'Normale Streuung',
  },
  {
    id: 'strong',
    label: 'Starke Felder',
    hint: 'Tippe auf die Felder, die dir besonders liegen: Single, Doppel, Triple oder Bull.',
    slider: 'Streuung auf starke Felder',
  },
]

const DEFAULT_PROFILE: ThrowProfile = { sigma: 30, strong_sigma: 20, strong_fields: [] }
const VISIBLE_THROWS = 100

const fieldName = (field: string) => (/^\d/.test(field) ? `die einfache ${field}` : field)

function hitText(field: string, sigma: number): string {
  const hits = Math.round(hitsPerHundred(field, sigma))
  return hits < 1
    ? `Weniger als 1 von 100 Würfen trifft ${fieldName(field)}`
    : `Etwa ${hits} von 100 Würfen treffen ${fieldName(field)}`
}

interface ThrowProfileEditorProps {
  /** null: the player still uses the standard suggestions. */
  saved: ThrowProfile | null
  onSaved: (profile: ThrowProfile | null) => void
}

export default function ThrowProfileEditor({ saved, onSaved }: ThrowProfileEditorProps) {
  const [draft, setDraft] = useState<ThrowProfile>(saved ?? DEFAULT_PROFILE)
  const [tab, setTab] = useState<Tab>('normal')
  const [target, setTarget] = useState('T20')
  const [confirmReset, setConfirmReset] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const isStrong = tab === 'strong'
  const sigma = isStrong ? draft.strong_sigma : draft.sigma
  const { hint, slider } = TABS.find(({ id }) => id === tab) ?? TABS[0]

  const change = (changes: Partial<ThrowProfile>) => {
    setDraft((current) => ({ ...current, ...changes }))
    setMessage(null)
  }

  const changeTab = (next: Tab) => {
    setTab(next)
    if (next === 'strong' && draft.strong_fields.length > 0) setTarget(draft.strong_fields[0])
  }

  // Strong fields are never less accurate than normal ones.
  const changeSigma = (value: number) =>
    change(
      isStrong
        ? { strong_sigma: Math.min(value, draft.sigma) }
        : { sigma: value, strong_sigma: Math.min(value, draft.strong_sigma) },
    )

  const removeField = (field: string) =>
    change({ strong_fields: draft.strong_fields.filter((other) => other !== field) })

  const selectField = (field: string) => {
    if (isStrong && !draft.strong_fields.includes(field)) {
      change({ strong_fields: [...draft.strong_fields, field] })
    } else if (isStrong && field === target) {
      removeField(field)
    }
    setTarget(field)
  }

  const submit = async (action: () => Promise<void>, onSuccess: () => void) => {
    setBusy(true)
    setMessage(null)
    setError(null)
    try {
      await action()
      onSuccess()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Das hat nicht geklappt.')
    } finally {
      setBusy(false)
      setConfirmReset(false)
    }
  }

  const save = () =>
    submit(
      () => saveThrowProfile(draft),
      () => {
        onSaved(draft)
        setMessage('Gespeichert. Deine Checkouts gelten ab sofort.')
      },
    )

  const reset = () =>
    submit(deleteThrowProfile, () => {
      onSaved(null)
      setDraft(DEFAULT_PROFILE)
      setMessage('Du bekommst wieder die Standard-Vorschläge.')
    })

  return (
    <div className="throw-profile">
      <div className="throw-tabs" role="tablist" aria-label="Spielstärke">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => changeTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="mobile-hint">{hint}</p>
      <Dartboard
        target={target}
        throws={simulateThrows(target, sigma, VISIBLE_THROWS)}
        markedFields={isStrong ? draft.strong_fields : []}
        onSelect={selectField}
      />
      <div className="throw-result">
        <strong>{hitText(target, sigma)}</strong>
        {!isStrong && <span>{`Average auf T20: etwa ${Math.round(averageOnT20(sigma))}`}</span>}
      </div>
      <label className="throw-slider">
        <span className="throw-slider-label">
          <span>{slider}</span>
          <span>{`${sigma} mm`}</span>
        </span>
        <input
          type="range"
          min={10}
          max={60}
          value={sigma}
          aria-label={slider}
          aria-valuetext={`${sigma} Millimeter`}
          onChange={(event) => changeSigma(Number(event.target.value))}
        />
        <span className="throw-slider-ends" aria-hidden="true">
          <span>genau</span>
          <span>ungenau</span>
        </span>
      </label>
      {isStrong && draft.strong_fields.length === 0 && (
        <p className="mobile-hint">Noch kein starkes Feld gewählt.</p>
      )}
      {isStrong && draft.strong_fields.length > 0 && (
        <ul className="throw-fields" aria-label="Deine starken Felder">
          {draft.strong_fields.map((field) => (
            <li key={field}>
              <button
                type="button"
                aria-label={`${field} entfernen`}
                onClick={() => removeField(field)}
              >
                {field} ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      {error !== null && (
        <p className="throw-error" role="alert">
          {error}
        </p>
      )}
      {message !== null && (
        <p className="throw-message" role="status">
          {message}
        </p>
      )}
      <button type="button" className="throw-save" disabled={busy} onClick={() => void save()}>
        {busy ? 'Wird berechnet…' : 'Speichern'}
      </button>
      {saved !== null && !confirmReset && (
        <button type="button" className="throw-reset" onClick={() => setConfirmReset(true)}>
          Zurück zu Standard-Vorschlägen
        </button>
      )}
      {saved !== null && confirmReset && (
        <div className="throw-confirm">
          <p>Dein Profil wird gelöscht. Sicher?</p>
          <button type="button" disabled={busy} onClick={() => void reset()}>
            Ja, löschen
          </button>
          <button type="button" onClick={() => setConfirmReset(false)}>
            Abbrechen
          </button>
        </div>
      )}
    </div>
  )
}
