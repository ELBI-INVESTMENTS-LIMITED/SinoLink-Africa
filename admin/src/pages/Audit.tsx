import { useState } from 'react'
import { useInfiniteQuery, useMutation } from '@tanstack/react-query'
import { api } from '../lib/api'

interface Entry { seq: string; ts: string; actorId: string | null; actorRole: string | null; action: string; entityType: string; entityId: string | null; correlationId: string | null }
interface Page { items: Entry[]; next_cursor: string | null }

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
  const rows = list.data?.pages.flatMap((p) => p.items) ?? []

  return (
    <>
      <div className="head">
        <h2>Audit trail</h2>
        <button className="btn ghost" disabled={verify.isPending} onClick={() => verify.mutate()}>Verify integrity</button>
      </div>
      {verify.data && (
        <p className={verify.data.ok ? 'ok' : 'error'} role="status">
          {verify.data.ok ? 'Hash chain intact.' : `Chain broken at record ${verify.data.brokenAt}.`}
        </p>
      )}
      {verify.error && <p className="error" role="alert">{verify.error.message}</p>}
      <form className="filters" onSubmit={(e) => { e.preventDefault(); setApplied({ action: action.trim(), entityType: entityType.trim() }) }} role="search">
        <input aria-label="Action" placeholder="Action, e.g. USER_STATUS_CHANGED" value={action} onChange={(e) => setAction(e.target.value)} />
        <input aria-label="Entity type" placeholder="Entity, e.g. User" value={entityType} onChange={(e) => setEntityType(e.target.value)} />
        <button className="btn">Filter</button>
      </form>
      <section className="card">
        {list.error && <p className="error" role="alert">{list.error.message}</p>}
        <table>
          <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Entity</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.seq}>
                <td>{new Date(r.ts).toLocaleString()}</td>
                <td>{r.actorRole?.replace(/_/g, ' ').toLowerCase() ?? 'system'}</td>
                <td><code>{r.action}</code></td>
                <td>{r.entityType}{r.entityId ? ` · ${r.entityId.slice(0, 8)}` : ''}</td>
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
