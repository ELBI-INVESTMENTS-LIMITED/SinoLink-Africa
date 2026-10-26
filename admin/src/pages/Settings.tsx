import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { roleName } from '../lib/roles'
import type { Profile } from '../lib/types'

interface SessionRow { id: string; device: string | null; createdAt: string }

export default function Settings() {
  const qc = useQueryClient()
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Profile>('/auth/me') })
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api<SessionRow[]>('/auth/sessions') })
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/auth/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sessions'] }),
  })
  const p = me.data

  return (
    <>
      <h2>Account settings</h2>
      <section className="card">
        <h3>Your account</h3>
        {me.error && <p className="error" role="alert">{me.error.message}</p>}
        {p && (
          <dl className="facts">
            <dt>Email</dt><dd>{p.email ?? '—'}</dd>
            <dt>Role</dt><dd>{roleName(p.role)}</dd>
            <dt>Two-step verification</dt><dd><span className={p.mfaEnabled ? 'pill' : 'pill late'}>{p.mfaEnabled ? 'On' : 'Off'}</span></dd>
            <dt>Member since</dt><dd>{new Date(p.createdAt).toLocaleDateString()}</dd>
          </dl>
        )}
        <p className="muted">To change your password, sign out and use "Forgot password?" on the sign-in page.</p>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <h3>Active sessions</h3>
        {sessions.error && <p className="error" role="alert">{sessions.error.message}</p>}
        <table>
          <thead><tr><th>Device</th><th>Signed in</th><th></th></tr></thead>
          <tbody>
            {sessions.data?.map((s) => (
              <tr key={s.id}>
                <td>{s.device ?? 'Unknown'} {s.id === p?.sessionId && <span className="pill">This device</span>}</td>
                <td>{new Date(s.createdAt).toLocaleString()}</td>
                <td>{s.id !== p?.sessionId && <button className="btn ghost" disabled={revoke.isPending} onClick={() => revoke.mutate(s.id)}>Sign out</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {revoke.error && <p className="error" role="alert">{revoke.error.message}</p>}
      </section>

      {p?.role === 'ADMIN_SUPER' && (
        <p style={{ marginTop: 16 }}><Link to="/config">Platform configuration →</Link></p>
      )}
    </>
  )
}
