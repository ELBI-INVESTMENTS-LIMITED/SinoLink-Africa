import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import QRCode from 'qrcode'
import { useAuth, type MfaStep } from '../lib/auth'
import { api } from '../lib/api'
import AuthArt from '../components/AuthArt'

const EMAIL_KEY = 'sla_admin_email'
const MIN_PASSWORD = 10 // matches the backend rule

// Only the email is remembered, never a session or token: admin sign-ins stay tied to the tab.
const savedEmail = () => {
  try {
    return localStorage.getItem(EMAIL_KEY) ?? ''
  } catch {
    return ''
  }
}
const saveEmail = (email: string | null) => {
  try {
    if (email) localStorage.setItem(EMAIL_KEY, email)
    else localStorage.removeItem(EMAIL_KEY)
  } catch {
    /* storage unavailable: nothing to remember */
  }
}

function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
        <circle cx="15" cy="20" r="11" fill="none" stroke="#0b5d4b" strokeWidth="4" />
        <circle cx="25" cy="20" r="11" fill="none" stroke="#f2a900" strokeWidth="4" />
      </svg>
      <span>SinoLink<b>Africa</b></span>
    </div>
  )
}

interface PasswordFieldProps {
  id: string
  label: string
  value: string
  onChange(v: string): void
  autoComplete: string
  minLength?: number
}

function PasswordField({ id, label, value, onChange, autoComplete, minLength }: PasswordFieldProps) {
  const [show, setShow] = useState(false)
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="pw-wrap">
        <input id={id} type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} minLength={minLength} required />
        <button type="button" className="pw-toggle" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
            <circle cx="12" cy="12" r="3" />
            {show && <path d="M3 3l18 18" />}
          </svg>
        </button>
      </div>
    </div>
  )
}

type View = 'signin' | 'forgot' | 'reset'

export default function Login() {
  const { role, login, mfaSetup, mfaComplete } = useAuth()
  const nav = useNavigate()
  const [view, setView] = useState<View>('signin')
  const [identifier, setIdentifier] = useState(savedEmail)
  const [remember, setRemember] = useState(() => savedEmail() !== '')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [mfa, setMfa] = useState<MfaStep | null>(null)
  const [secret, setSecret] = useState('')
  const [qr, setQr] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  if (role) return <Navigate to="/" replace />

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  const go = (v: View) => {
    setView(v)
    setError('')
    setCode('')
    setNewPassword('')
  }

  const submitPassword = (e: FormEvent) => {
    e.preventDefault()
    return run(async () => {
      setNotice('')
      const next = await login(identifier.trim(), password)
      saveEmail(remember ? identifier.trim() : null)
      if (!next) return nav('/', { replace: true })
      setMfa(next)
      if (next.step === 'setup') {
        const setup = await mfaSetup(next.mfaToken)
        setSecret(setup.secret)
        // Rendered locally so the secret is never sent to a third-party QR service.
        setQr(await QRCode.toDataURL(setup.otpauthUri, { width: 220, margin: 1, errorCorrectionLevel: 'M' }))
      }
    })
  }

  const submitCode = (e: FormEvent) => {
    e.preventDefault()
    return run(async () => {
      await mfaComplete(mfa!, code)
      nav('/', { replace: true })
    })
  }

  // The API answers the same whether or not the account exists, so this screen never reveals which emails are registered.
  const submitForgot = (e: FormEvent) => {
    e.preventDefault()
    return run(async () => {
      await api('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ identifier: identifier.trim() }) })
      go('reset')
      setNotice('If that account exists, a reset code is on its way. It expires in 10 minutes.')
    })
  }

  const submitReset = (e: FormEvent) => {
    e.preventDefault()
    return run(async () => {
      await api('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ identifier: identifier.trim(), code, newPassword }),
      })
      setPassword('')
      go('signin')
      setNotice('Password updated. Sign in with your new password.')
    })
  }

  return (
    <main className="auth">
      <div className="auth-card">
        <section className="auth-panel">
          <Brand />
          {mfa ? (
            <form className="auth-form" onSubmit={submitCode}>
              <h1>Two-step verification</h1>
              {mfa.step === 'verify' && <p className="lede">Enter the 6-digit code from your authenticator app.</p>}
              {mfa.step === 'setup' && (
                <>
                  <p>Administrator accounts require an authenticator app. Scan this QR code with Google Authenticator, Authy or similar, then enter the 6-digit code it shows.</p>
                  {qr ? <img className="qr" src={qr} width={220} height={220} alt="QR code for your authenticator app" /> : <p className="muted">Generating code…</p>}
                  <details>
                    <summary>Can't scan? Enter the key manually</summary>
                    <p><code className="secret">{secret || '…'}</code></p>
                  </details>
                </>
              )}
              <div className="field">
                <label htmlFor="code">6-digit code</label>
                <input id="code" inputMode="numeric" pattern="\d{6}" maxLength={6} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
              </div>
              {error && <p className="error" role="alert">{error}</p>}
              <div className="actions">
                <button className="btn" disabled={busy}>{busy ? 'Checking…' : mfa.step === 'setup' ? 'Enable and sign in' : 'Verify'}</button>
                <button type="button" className="btn ghost" onClick={() => { setMfa(null); setCode(''); setError('') }}>Back</button>
              </div>
            </form>
          ) : view === 'signin' ? (
            <form className="auth-form" onSubmit={submitPassword}>
              <h1>Welcome back</h1>
              <p className="lede">Sign in to the administration console.</p>
              {notice && <p className="ok-note" role="status">{notice}</p>}
              <div className="field">
                <label htmlFor="id">Email</label>
                <input id="id" type="email" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" required />
              </div>
              <PasswordField id="pw" label="Password" value={password} onChange={setPassword} autoComplete="current-password" />
              <div className="row-between">
                <label className="check">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember my email
                </label>
                <button type="button" className="link" onClick={() => { go('forgot'); setNotice('') }}>Forgot password?</button>
              </div>
              {error && <p className="error" role="alert">{error}</p>}
              <button className="btn" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
            </form>
          ) : view === 'forgot' ? (
            <form className="auth-form" onSubmit={submitForgot}>
              <h1>Reset your password</h1>
              <p className="lede">Enter your account email and we'll send you a 6-digit code.</p>
              <div className="field">
                <label htmlFor="fid">Email</label>
                <input id="fid" type="email" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" required autoFocus />
              </div>
              {error && <p className="error" role="alert">{error}</p>}
              <div className="actions">
                <button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send code'}</button>
                <button type="button" className="btn ghost" onClick={() => go('signin')}>Back</button>
              </div>
            </form>
          ) : (
            <form className="auth-form" onSubmit={submitReset}>
              <h1>Choose a new password</h1>
              {notice && <p className="ok-note" role="status">{notice}</p>}
              <div className="field">
                <label htmlFor="rcode">6-digit code</label>
                <input id="rcode" inputMode="numeric" pattern="\d{6}" maxLength={6} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
              </div>
              <PasswordField id="npw" label={`New password (at least ${MIN_PASSWORD} characters)`} value={newPassword} onChange={setNewPassword} autoComplete="new-password" minLength={MIN_PASSWORD} />
              {error && <p className="error" role="alert">{error}</p>}
              <div className="actions">
                <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Update password'}</button>
                <button type="button" className="btn ghost" onClick={() => { go('signin'); setNotice('') }}>Cancel</button>
              </div>
            </form>
          )}
          <p className="auth-foot">Authorised administrators only. Activity is logged.</p>
        </section>
        <AuthArt />
      </div>
    </main>
  )
}
