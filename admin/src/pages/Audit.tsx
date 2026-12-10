import { useState } from 'react'
import { useInfiniteQuery, useMutation } from '@tanstack/react-query'
import { api, download } from '../lib/api'
import { Hero, Icon, PageHead, Stat } from '../components/ui'

interface Entry { seq: string; ts: string; actorId: string | null; actorRole: string | null; action: string; entityType: string; entityId: string | null; correlationId: string | null }
interface Page { items: Entry[]; next_cursor: string | null }

const sentence = (code: string) => {
  const t = code.toLowerCase().replace(/_/g, ' ').replace(/\b(ai|mfa|kyc|otp)\b/g, (w) => w.toUpperCase()) // keep acronyms in capitals
  return t.charAt(0).toUpperCase() + t.slice(1)
}
const words = (name: string) => { const t = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1) }

// What the action means at a glance: an icon and colour by kind, a plain sentence (the raw code shows on hover).
function kind(action: string): { icon: string; tone: 'red' | 'green' | 'blue' | 'violet' | 'orange' } {
  if (/(EXPORT|DOWNLOAD)/.test(action)) return { icon: 'file', tone: 'violet' }
  if (/^AI_/.test(action)) return { icon: 'sliders', tone: 'violet' }
  if (/(LOGIN|LOGOUT|MFA|PASSWORD|SESSION|OTP)/.test(action)) return { icon: 'lock', tone: 'blue' }
  if (/(REFUND|RELEASE|PAID|PAYOUT|PAYMENT|ESCROW|FEE)/.test(action)) return { icon: 'wallet', tone: 'red' }
  if (/(FROZEN|SUSPEND|DEACTIVATE|REJECT|EXPIRED|DELETED|REMOVED|BLOCK)/.test(action)) return { icon: 'alert', tone: 'red' }
  if (/(APPROVE|COMPLETED|VERIFIED|ACCEPTED)/.test(action)) return { icon: 'check', tone: 'green' }
  if (/(CREATED|ADDED|SUBMITTED|PLACED)/.test(action)) return { icon: 'file', tone: 'green' }
  if (/DISPUTE/.test(action)) return { icon: 'scale', tone: 'orange' }
  return { icon: 'history', tone: 'blue' }
}

export default function Audit() {
  const [action, setAction] = useState('')
  const [entityType, setEntityType] = useState('')
  const [applied, setApplied] = useState({ action: '', entityType: '' })

  const list = useInfiniteQuery({
    queryKey: ['audit', applied],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' })
      if (applied.action) p.set('action', applied.action)
      if (applied.entityType) p.set('entityType', applied.entityType)
      if (pageParam) p.set('cursor', pageParam)
      return api<Page>(`/admin/audit?${p}`)
    },
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  })
  const verify = useMutation({ mutationFn: () => api<{ ok: boolean; brokenAt: string | null }>('/admin/audit/verify') })
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const save = useMutation({
    mutationFn: (format: string) => {
      const p = new URLSearchParams({ format })
      if (from) p.set('from', from)
      if (to) p.set('to', to)
      return download(`/admin/reports/audit?${p}`)
    },
  })
  const rows = list.data?.pages.flatMap((p) => p.items) ?? []

  const system = rows.filter((r) => !r.actorRole).length

  return (
    <>
      <PageHead
        title="Audit trail"
        lede="Every decision, payout and change, recorded with who did it. Entries are chained so tampering shows up."
        actions={<button className="btn accent" disabled={verify.isPending} onClick={() => verify.mutate()}>Verify integrity</button>}
      />
      {verify.data && (
        <Hero icon={verify.data.ok ? 'check' : 'alert'} title={verify.data.ok ? 'Hash chain intact' : 'Chain broken'}>
          {verify.data.ok ? 'Every record matches the one before it.' : `The chain breaks at record ${verify.data.brokenAt}.`}
        </Hero>
      )}
      {verify.error && <p className="error" role="alert">{verify.error.message}</p>}
      <section className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Export</h3>
        <p className="muted">Download the audit trail for a period. Leave the dates empty for the default period. Every export is recorded here too.</p>
        <div className="filters">
          <input type="date" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} />
          <input type="date" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} />
          {(['csv', 'xlsx', 'pdf'] as const).map((f) => (
            <button key={f} className="btn ghost" disabled={save.isPending} onClick={() => save.mutate(f)}>{f.toUpperCase()}</button>
          ))}
        </div>
        {save.error && <p className="error" role="alert">{save.error.message}</p>}
      </section>
      <div className="stats">
        <Stat label="Entries shown" value={list.isLoading ? '—' : rows.length} hint="Newest first" icon="history" tone="blue" />
        <Stat label="By the system" value={list.isLoading ? '—' : system} hint="No signed-in person" icon="sliders" tone="violet" />
      </div>
      <form className="filters" onSubmit={(e) => { e.preventDefault(); setApplied({ action: action.trim(), entityType: entityType.trim() }) }} role="search">
        <input aria-label="Action" placeholder="Action, e.g. USER_STATUS_CHANGED" value={action} onChange={(e) => setAction(e.target.value)} />
        <input aria-label="Entity type" placeholder="Entity, e.g. User" value={entityType} onChange={(e) => setEntityType(e.target.value)} />
        <button className="btn">Filter</button>
      </form>
      <section className="card table-card">
        {list.error && <p className="error" role="alert">{list.error.message}</p>}
        <table>
          <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Entity</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.seq}>
                <td>{new Date(r.ts).toLocaleString()}</td>
                <td>{r.actorRole?.replace(/_/g, ' ').toLowerCase() ?? 'system'}</td>
                <td>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span className={`tile ${kind(r.action).tone}`} style={{ width: 32, height: 32 }} aria-hidden="true"><Icon name={kind(r.action).icon} size={16} /></span>
                    <strong title={r.action}>{sentence(r.action)}</strong>
                  </div>
                </td>
                <td>{words(r.entityType)}{r.entityId ? ` · ${r.entityId.slice(0, 8)}` : ''}</td>
              </tr>
            ))}
            {!list.isLoading && rows.length === 0 && <tr><td colSpan={4} className="muted">No entries.</td></tr>}
          </tbody>
        </table>
        {list.hasNextPage && <button className="btn ghost" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</button>}
      </section>
    </>
  )
}
