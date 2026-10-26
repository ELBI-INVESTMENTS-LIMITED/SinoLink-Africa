import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useMoney } from '../lib/money'

interface Row { id: string; orderId: string; reason: string; status: string; outcome: string | null; createdAt: string }
interface Detail extends Row {
  requestTitle: string | null; decisionNote: string | null; priorStatus: string
  order: { id: string; status: string; buyerCurrency: string; buyerTotalMinor: string; releasedMinor: string; escrowFrozen: boolean }
  evidence: { id: string; kind: string; carrier: string | null; trackingNumber: string | null; note: string | null; createdAt: string }[]
  approval: { id: string; outcome: string; executedAt: string | null } | null
}

const label = (s: string) => s.replace(/_/g, ' ').toLowerCase()

function Panel({ id, onClose }: { id: string; onClose: () => void }) {
  const { role } = useAuth()
  const qc = useQueryClient()
  const money = useMoney()
  const { data, error } = useQuery({ queryKey: ['dispute', id], queryFn: () => api<Detail>(`/admin/disputes/${id}`) })
  const [note, setNote] = useState('')
  const refresh = () => { qc.invalidateQueries({ queryKey: ['dispute', id] }); qc.invalidateQueries({ queryKey: ['disputes'] }) }
  const decide = useMutation({
    mutationFn: (outcome: string) => api(`/admin/disputes/${id}/decision`, { method: 'POST', body: JSON.stringify({ outcome, note }) }),
    onSuccess: () => { setNote(''); refresh() },
  })
  const approve = useMutation({
    mutationFn: (rrId: string) => api(`/admin/release-requests/${rrId}/approve`, { method: 'POST' }),
    onSuccess: refresh,
  })
  const canPropose = role === 'ADMIN_SUPER' || role === 'ADMIN_SUPPORT'
  const canApprove = role === 'ADMIN_SUPER' || role === 'ADMIN_FINANCE'
  const open = data?.status === 'OPEN'

  return (
    <aside className="card panel" aria-label="Dispute">
      <button className="btn ghost" onClick={onClose}>Close</button>
      {error && <p className="error" role="alert">{error.message}</p>}
      {data && (
        <>
          <h3>{data.requestTitle ?? 'Order'}</h3>
          <p><span className="pill">{label(data.status)}</span> <span className="muted">order {label(data.order.status)}</span></p>
          <p><strong>Reason:</strong> {data.reason}</p>
          <p>
            Held in escrow: {money(BigInt(data.order.buyerTotalMinor) - BigInt(data.order.releasedMinor), data.order.buyerCurrency)}
            {' '}of {money(data.order.buyerTotalMinor, data.order.buyerCurrency)}
            {data.order.escrowFrozen && <> <span className="pill warn">frozen</span></>}
          </p>
          <h4>Shipment evidence</h4>
          {data.evidence.length === 0 ? <p className="muted">None recorded.</p> : (
            <ul className="plain">
              {data.evidence.map((e) => (
                <li key={e.id}>{label(e.kind)}: {[e.carrier, e.trackingNumber, e.note].filter(Boolean).join(' · ')}<time>{e.createdAt.slice(0, 16).replace('T', ' ')}</time></li>
              ))}
            </ul>
          )}

          {open && !data.approval && canPropose && (
            <>
              <h4>Propose an outcome</h4>
              <div className="field">
                <label htmlFor="dn">Reasoning (recorded in the audit trail)</label>
                <input id="dn" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
              </div>
              <div className="actions">
                <button className="btn" disabled={note.length < 10 || decide.isPending} onClick={() => decide.mutate('RELEASE')}>Release to provider</button>
                <button className="btn danger" disabled={note.length < 10 || decide.isPending} onClick={() => decide.mutate('REFUND')}>Refund buyer</button>
              </div>
              <p className="muted">Nothing moves until a different finance administrator approves.</p>
            </>
          )}
          {open && data.approval && (
            <>
              <h4>Awaiting approval</h4>
              <p>Proposed outcome: <strong>{data.approval.outcome === 'RELEASE' ? 'release to provider' : 'refund buyer'}</strong>{data.decisionNote && <> — {data.decisionNote}</>}</p>
              {canApprove
                ? <button className="btn" disabled={approve.isPending} onClick={() => approve.mutate(data.approval!.id)}>Approve and execute</button>
                : <p className="muted">A finance administrator must approve this.</p>}
            </>
          )}
          {!open && <p className="muted">Resolved: {data.outcome === 'RELEASE' ? 'released to provider' : 'refunded to buyer'}.</p>}
          {(decide.error || approve.error) && <p className="error" role="alert">{(decide.error ?? approve.error)?.message}</p>}
        </>
      )}
    </aside>
  )
}

export default function Disputes() {
  const [selected, setSelected] = useState<string | null>(null)
  const [status, setStatus] = useState('OPEN')
  const { data, error, isLoading } = useQuery({ queryKey: ['disputes', status], queryFn: () => api<{ items: Row[] }>(`/admin/disputes?limit=50&status=${status}`) })

  return (
    <>
      <h2>Disputes</h2>
      <div className="actions">
        <button className={status === 'OPEN' ? 'btn' : 'btn ghost'} onClick={() => setStatus('OPEN')}>Open</button>
        <button className={status === 'RESOLVED' ? 'btn' : 'btn ghost'} onClick={() => setStatus('RESOLVED')}>Resolved</button>
      </div>
      <div className={selected ? 'split' : ''}>
        <section className="card">
          {error && <p className="error" role="alert">{error.message}</p>}
          <table>
            <thead><tr><th>Opened</th><th>Reason</th><th>Status</th></tr></thead>
            <tbody>
              {data?.items.map((d) => (
                <tr key={d.id} className="row" tabIndex={0} onClick={() => setSelected(d.id)} onKeyDown={(e) => e.key === 'Enter' && setSelected(d.id)}>
                  <td>{d.createdAt.slice(0, 10)}</td>
                  <td>{d.reason.length > 60 ? d.reason.slice(0, 60) + '…' : d.reason}</td>
                  <td>{d.outcome ? `${label(d.status)} · ${label(d.outcome)}` : label(d.status)}</td>
                </tr>
              ))}
              {!isLoading && data?.items.length === 0 && <tr><td colSpan={3} className="muted">No {status.toLowerCase()} disputes.</td></tr>}
            </tbody>
          </table>
        </section>
        {selected && <Panel key={selected} id={selected} onClose={() => setSelected(null)} />}
      </div>
    </>
  )
}
