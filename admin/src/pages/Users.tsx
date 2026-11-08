import { useState, type FormEvent } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'

interface UserRow { id: string; email: string | null; phone: string | null; role: string; status: string; createdAt: string }
interface Page<T> { items: T[]; next_cursor: string | null }
interface UserDetail extends UserRow {
  profile: {
    displayName: string
    businessName: string | null
    countryCode: string
    city: string | null
    languages: string[]
    availability: string
    serviceLanes: string[]
    transportModes: string[]
  } | null
  kyc: { status: string; version: number; submittedAt: string | null; decidedAt: string | null; payoutAccountHolderName: string | null } | null
  sessions: { id: string; device: string | null; createdAt: string }[]
  activity: { seq: string; ts: string; action: string; actorRole: string | null }[]
}

const ROLES = ['BUYER_INDIVIDUAL', 'BUYER_BUSINESS', 'AGENT', 'SUPPLIER', 'LOGISTICS', 'ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE', 'ADMIN_COMPLIANCE', 'ADMIN_ANALYST']
const ADMIN_ROLES = ROLES.filter((r) => r.startsWith('ADMIN_'))
const STATUSES = ['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED']
const label = (s: string) => s.replace(/_/g, ' ').toLowerCase()

function StatusPill({ status }: { status: string }) {
  return <span className={status === 'ACTIVE' ? 'pill' : status === 'PENDING_VERIFICATION' ? 'pill warn' : 'pill late'}>{label(status)}</span>
}

function UserPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { role } = useAuth()
  const qc = useQueryClient()
  const { data, error } = useQuery({ queryKey: ['user', id], queryFn: () => api<UserDetail>(`/admin/users/${id}`) })
  const [reason, setReason] = useState('')
  const canAct = role === 'ADMIN_SUPER' || role === 'ADMIN_SUPPORT'
  const change = useMutation({
    mutationFn: (status: string) => api(`/admin/users/${id}/status`, { method: 'POST', body: JSON.stringify({ status, reason }) }),
    onSuccess: () => {
      setReason('')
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
          {['AGENT', 'SUPPLIER', 'LOGISTICS'].includes(data.role) && data.profile && (
            <section className="card">
              <h4>Agent profile</h4>
              <p>{data.profile.displayName}{data.profile.businessName ? ` · ${data.profile.businessName}` : ''}</p>
              <p className="muted">{data.profile.city ? `${data.profile.city}, ` : ''}{data.profile.countryCode} · {label(data.profile.availability)}</p>
              {data.profile.serviceLanes.length > 0 && <p className="muted">Lanes: {data.profile.serviceLanes.join(', ')}</p>}
              {data.profile.transportModes.length > 0 && <p className="muted">Modes: {data.profile.transportModes.join(', ')}</p>}
              <p><strong>KYC:</strong> {data.kyc ? label(data.kyc.status) : 'not started'}</p>
              {data.kyc?.payoutAccountHolderName && <p className="muted">Payout holder: {data.kyc.payoutAccountHolderName}</p>}
            </section>
          )}

          {canAct && (
            <form onSubmit={(e) => e.preventDefault()}>
              <div className="field">
                <label htmlFor="reason">Reason (required, recorded in the audit trail)</label>
                <input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} minLength={5} maxLength={500} />
              </div>
              <div className="actions">
                {data.status !== 'ACTIVE' && <button className="btn" disabled={reason.length < 5 || change.isPending} onClick={() => change.mutate('ACTIVE')}>Activate</button>}
                {data.status !== 'SUSPENDED' && <button className="btn danger" disabled={reason.length < 5 || change.isPending} onClick={() => change.mutate('SUSPENDED')}>Suspend</button>}
                {data.status !== 'DEACTIVATED' && <button className="btn danger" disabled={reason.length < 5 || change.isPending} onClick={() => change.mutate('DEACTIVATED')}>Deactivate</button>}
              </div>
              {change.error && <p className="error" role="alert">{change.error.message}</p>}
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

export default function Users({ agentOnly = false }: { agentOnly?: boolean }) {
  const { role: me } = useAuth()
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [role, setRole] = useState('')
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  const list = useInfiniteQuery({
    queryKey: [agentOnly ? 'agents' : 'users', term, role, status],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '20' })
      if (term) p.set('q', term)
      if (role && !agentOnly) p.set('role', role)
      if (status) p.set('status', status)
      if (pageParam) p.set('cursor', pageParam)
      return api<Page<UserRow>>(`/admin/${agentOnly ? 'agents' : 'users'}?${p}`)
    },
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  })
  const rows = list.data?.pages.flatMap((p) => p.items) ?? []

  return (
    <>
      <div className="head">
        <h2>{agentOnly ? 'Agents' : 'Users'}</h2>
        {me === 'ADMIN_SUPER' && <button className="btn" onClick={() => setCreating(true)}>New administrator</button>}
      </div>
      {creating && <CreateAdmin onDone={() => setCreating(false)} />}
      <form className="filters" onSubmit={(e) => { e.preventDefault(); setTerm(q.trim()) }} role="search">
        <input aria-label="Search by email or phone" placeholder="Search email or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        {!agentOnly && <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}><option value="">All roles</option>{ROLES.map((r) => <option key={r} value={r}>{label(r)}</option>)}</select>}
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
                  <td>{u.email ?? u.phone}</td><td>{label(u.role)}</td><td><StatusPill status={u.status} /></td><td>{new Date(u.createdAt).toLocaleDateString()}</td>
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
