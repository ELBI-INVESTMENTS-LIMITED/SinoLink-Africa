import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import QRCode from 'qrcode'
import { useAuth, type MfaStep } from '../lib/auth'
import AuthArt from '../components/AuthArt'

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

export default function Login() {
  const { role, login, mfaSetup, mfaComplete } = useAuth()
  const nav = useNavigate()
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [mfa, setMfa] = useState<MfaStep | null>(null)
  const [secret, setSecret] = useState('')
  const [qr, setQr] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (role) return <Navigate to="/" replace />

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed')
    } finally {
      setBusy(false)
    }
  }

  const submitPassword = (e: FormEvent) => {
    e.preventDefault()
    return run(async () => {
      const next = await login(identifier, password)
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

  return (
    <main className="auth">
      <div className="auth-card">
      <section className="auth-panel">
      <Brand />
      {!mfa ? (
        <form className="auth-form" onSubmit={submitPassword}>
          <h1>Welcome back</h1>
          <p className="lede">Sign in to the administration console.</p>
          <div className="field">
            <label htmlFor="id">Email</label>
            <input id="id" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" required />
          </div>
          <div className="field">
            <label htmlFor="pw">Password</label>
            <div className="pw-wrap">
              <input id="pw" type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
              <button type="button" className="pw-toggle" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide password' : 'Show password'} aria-pressed={showPw}>
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                  <circle cx="12" cy="12" r="3" />
                  {showPw && <path d="M3 3l18 18" />}
                </svg>
              </button>
            </div>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
      ) : (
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
      )}
      <p className="auth-foot">Authorised administrators only. Activity is logged.</p>
      </section>
      <AuthArt />
      </div>
    </main>
  )
}
