import { useState, type FormEvent } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, tokenStore } from '../lib/api'
import { useAuth } from '../lib/auth'

interface UserRow { id: string; email: string | null; phone: string | null; role: string; status: string; createdAt: string }
interface Page<T> { items: T[]; next_cursor: string | null }
interface UserDetail extends UserRow {
  sessions: { id: string; device: string | null; createdAt: string }[]
  activity: { seq: string; ts: string; action: string; actorRole: string | null }[]
}

const ROLES = ['BUYER_INDIVIDUAL', 'BUYER_BUSINESS', 'AGENT', 'SUPPLIER', 'LOGISTICS', 'ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE', 'ADMIN_COMPLIANCE', 'ADMIN_ANALYST']
const ADMIN_ROLES = ROLES.filter((r) => r.startsWith('ADMIN_'))
const STATUSES = ['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED']
const label = (s: string) => s.replace(/_/g, ' ').toLowerCase()

// The id of the account signed in here, read from the access token, so the panel can say "this is you".
function myId(): string | null {
  try {
    const part = tokenStore.get()?.accessToken.split('.')[1]
    if (!part) return null
    return JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))).sub ?? null
  } catch {
    return null
  }
}

function StatusPill({ status }: { status: string }) {
  return <span className={status === 'ACTIVE' ? 'pill' : status === 'PENDING_VERIFICATION' ? 'pill warn' : 'pill late'}>{label(status)}</span>
}

function UserPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { role } = useAuth()
  const qc = useQueryClient()
  const { data, error } = useQuery({ queryKey: ['user', id], queryFn: () => api<UserDetail>(`/admin/users/${id}`) })
  const [reason, setReason] = useState('')
  const mine = id === myId()
  const canAct = (role === 'ADMIN_SUPER' || role === 'ADMIN_SUPPORT') && !mine
  const ready = reason.trim().length >= 5
  const [done, setDone] = useState('')
  const [problem, setProblem] = useState('') // what is missing, shown when a button is pressed too early
  // A button never sits dead: if the reason is missing, or no new role is picked, it says so and points at the box.
  const needReason = () => {
    if (ready) return false
    setDone('')
    setProblem('Write a reason first, at least 5 characters. It is kept in the audit trail.')
    document.getElementById('reason')?.focus()
    return true
  }
  const [newRole, setNewRole] = useState('')
  const isAdminUser = !!data && ADMIN_ROLES.includes(data.role)
  const reassign = useMutation({
    mutationFn: (r: string) => api(`/admin/users/${id}/role`, { method: 'POST', body: JSON.stringify({ role: r, reason: reason.trim() }) }),
    onMutate: () => setDone(''),
    onSuccess: (_d, r) => {
      setReason('')
      setNewRole('')
      setDone(`Role changed to ${label(r)}. They are signed out and sign in again with it.`)
      qc.invalidateQueries({ queryKey: ['user', id] })
      qc.invalidateQueries({ queryKey: ['users'] })
    },
  })
  const resetMfa = useMutation({
    mutationFn: () => api(`/admin/users/${id}/reset-mfa`, { method: 'POST', body: JSON.stringify({ reason: reason.trim() }) }),
    onMutate: () => setDone(''),
    onSuccess: () => {
      setReason('')
      setDone('Authenticator removed. They are signed out and set up a new one the next time they sign in.')
      qc.invalidateQueries({ queryKey: ['user', id] })
    },
  })
  const change = useMutation({
    mutationFn: (status: string) => api(`/admin/users/${id}/status`, { method: 'POST', body: JSON.stringify({ status, reason: reason.trim() }) }),
    onMutate: () => setDone(''),
    onSuccess: (_d, status) => {
      setReason('')
      setDone(`Account is now ${label(status)}.`)
      qc.invalidateQueries({ queryKey: ['user', id] })
      qc.invalidateQueries({ queryKey: ['users'] })
    },
  })

  return (
    <aside className="card panel" aria-label="User details">
      <button className="btn ghost" onClick={onClose}>Close</button>
      {error && <p className="error" role="alert">{error.message}</p>}
      {data && (
        <>
          <h3>{data.email ?? data.phone}</h3>
          <p><StatusPill status={data.status} /> <span className="muted">{label(data.role)}</span></p>
          <p className="muted">Registered {new Date(data.createdAt).toLocaleString()} · {data.sessions.length} active session(s)</p>

          {mine && <p className="muted"><strong>This is the account you are signed in with.</strong> You cannot suspend, deactivate or change the role of your own account. Sign in as another administrator to do that.</p>}
          {canAct && (
            <form onSubmit={(e) => e.preventDefault()}>
              <div className="field">
                <label htmlFor="reason">Reason (required, recorded in the audit trail)</label>
                <input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} minLength={5} maxLength={500} placeholder="For example: repeated chargebacks" />
                {problem && <p className="error" role="alert" style={{ margin: '6px 0 0' }}>{problem}</p>}
              </div>
              <div className="actions">
                {data.status !== 'ACTIVE' && <button className="btn" disabled={change.isPending} onClick={() => { setProblem(''); if (!needReason()) change.mutate('ACTIVE') }}>Activate</button>}
                {data.status !== 'SUSPENDED' && <button className="btn danger" disabled={change.isPending} onClick={() => { setProblem(''); if (!needReason()) change.mutate('SUSPENDED') }}>Suspend</button>}
                {data.status !== 'DEACTIVATED' && <button className="btn danger" disabled={change.isPending} onClick={() => { setProblem(''); if (!needReason()) change.mutate('DEACTIVATED') }}>Deactivate</button>}
              </div>
              {change.error && <p className="error" role="alert">{change.error.message}</p>}
              {role === 'ADMIN_SUPER' && isAdminUser && (
                <div className="field" style={{ marginTop: 16 }}>
                  <label htmlFor="newrole">Administrator role</label>
                  <select id="newrole" value={newRole || data.role} onChange={(e) => setNewRole(e.target.value)}>
                    {ADMIN_ROLES.map((r) => <option key={r} value={r}>{label(r)}</option>)}
                  </select>
                  <div className="actions" style={{ marginTop: 8 }}>
                    <button className="btn" disabled={reassign.isPending} onClick={() => {
                      setProblem('')
                      if (!newRole || newRole === data.role) { setDone(''); setProblem('Choose a different role in the list first.'); return }
                      if (!needReason()) reassign.mutate(newRole)
                    }}>Change role</button>
                  </div>
                  <p className="muted" style={{ margin: '6px 0 0' }}>Uses the reason above. The person is signed out and signs in again with the new role.</p>
                  {reassign.error && <p className="error" role="alert">{reassign.error.message}</p>}
                </div>
              )}
              {role === 'ADMIN_SUPER' && isAdminUser && (
                <div className="field" style={{ marginTop: 16 }}>
                  <label>Lost authenticator</label>
                  <div className="actions" style={{ marginTop: 8 }}>
                    <button className="btn" disabled={resetMfa.isPending} onClick={() => { setProblem(''); if (!needReason()) resetMfa.mutate() }}>Reset authenticator (MFA)</button>
                  </div>
                  <p className="muted" style={{ margin: '6px 0 0' }}>Uses the reason above. Removes their authenticator and signs them out; they set up a new one at next sign-in.</p>
                  {resetMfa.error && <p className="error" role="alert">{resetMfa.error.message}</p>}
                </div>
              )}
              {done && !change.error && <p role="status" style={{ color: 'var(--ok, #15803d)' }}>{done}</p>}
            </form>
          )}

          <h4>Recent activity</h4>
          {data.activity.length === 0 ? <p className="muted">None recorded.</p> : (
            <ul className="plain">
              {data.activity.map((a) => <li key={a.seq}><code>{a.action}</code> <time>{new Date(a.ts).toLocaleString()}</time></li>)}
            </ul>
          )}
        </>
      )}
    </aside>
  )
}

function CreateAdmin({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient()
  const [form, setForm] = useState({ email: '', role: 'ADMIN_SUPPORT', password: '' })
  const create = useMutation({
    mutationFn: () => api('/admin/admins', { method: 'POST', body: JSON.stringify(form) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['users'] }); onDone() },
  })
  const submit = (e: FormEvent) => { e.preventDefault(); create.mutate() }
  return (
    <form className="card" onSubmit={submit}>
      <h3>New administrator</h3>
      <div className="field"><label htmlFor="ae">Email</label><input id="ae" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
      <div className="field"><label htmlFor="ar">Role</label>
        <select id="ar" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{ADMIN_ROLES.map((r) => <option key={r} value={r}>{label(r)}</option>)}</select></div>
      <div className="field"><label htmlFor="ap">Temporary password (min 12 characters)</label><input id="ap" type="password" minLength={12} required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" /></div>
      {create.error && <p className="error" role="alert">{create.error.message}</p>}
      <div className="actions"><button className="btn" disabled={create.isPending}>Create</button><button type="button" className="btn ghost" onClick={onDone}>Cancel</button></div>
    </form>
  )
}

export default function Users() {
  const { role: me } = useAuth()
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [role, setRole] = useState('')
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  const list = useInfiniteQuery({
    queryKey: ['users', term, role, status],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '20' })
      if (term) p.set('q', term)
      if (role) p.set('role', role)
      if (status) p.set('status', status)
      if (pageParam) p.set('cursor', pageParam)
      return api<Page<UserRow>>(`/admin/users?${p}`)
    },
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  })
  const rows = list.data?.pages.flatMap((p) => p.items) ?? []

  return (
    <>
      <div className="head">
        <h2>Users</h2>
        {me === 'ADMIN_SUPER' && <button className="btn" onClick={() => setCreating(true)}>New administrator</button>}
      </div>
      {creating && <CreateAdmin onDone={() => setCreating(false)} />}
      <form className="filters" onSubmit={(e) => { e.preventDefault(); setTerm(q.trim()) }} role="search">
        <input aria-label="Search by email or phone" placeholder="Search email or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}><option value="">All roles</option>{ROLES.map((r) => <option key={r} value={r}>{label(r)}</option>)}</select>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
        <button className="btn">Search</button>
      </form>
      <div className={selected ? 'split' : ''}>
        <section className="card">
          {list.error && <p className="error" role="alert">{list.error.message}</p>}
          <table>
            <thead><tr><th>Account</th><th>Role</th><th>Status</th><th>Registered</th></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id} className="row" onClick={() => setSelected(u.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSelected(u.id)}>
                  <td>{u.email ?? u.phone}{u.id === myId() ? <span className="muted"> (you)</span> : null}</td><td>{label(u.role)}</td><td><StatusPill status={u.status} /></td><td>{new Date(u.createdAt).toLocaleDateString()}</td>
                </tr>
              ))}
              {!list.isLoading && rows.length === 0 && <tr><td colSpan={4} className="muted">No users match.</td></tr>}
            </tbody>
          </table>
          {list.hasNextPage && <button className="btn ghost" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</button>}
        </section>
        {selected && <UserPanel key={selected} id={selected} onClose={() => setSelected(null)} />}
      </div>
    </>
  )
}
