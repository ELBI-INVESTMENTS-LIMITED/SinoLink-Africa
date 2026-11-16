import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useMoney } from '../lib/money'
import { Chip, Hero, Icon, PageHead, Stat } from '../components/ui'

interface Row { id: string; orderId: string; reason: string; status: string; outcome: string | null; createdAt: string }
interface Detail extends Row {
  requestTitle: string | null; decisionNote: string | null; priorStatus: string
  order: { id: string; status: string; buyerCurrency: string; buyerTotalMinor: string; releasedMinor: string; escrowFrozen: boolean }
  evidence: { id: string; kind: string; carrier: string | null; trackingNumber: string | null; note: string | null; createdAt: string }[]
  approval: { id: string; outcome: string; executedAt: string | null } | null
}

const label = (s: string) => s.replace(/_/g, ' ').toLowerCase()

function Panel({ id }: { id: string }) {
  const { role } = useAuth()
  const qc = useQueryClient()
  const money = useMoney()
  const { data, error } = useQuery({ queryKey: ['dispute', id], queryFn: () => api<Detail>(`/admin/disputes/${id}`) })
  const [note, setNote] = useState('')
  const [choice, setChoice] = useState<'RELEASE' | 'REFUND'>('REFUND')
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
    <aside className="detail" aria-label="Dispute">
      {error && <p className="error" role="alert">{error.message}</p>}
      {data && (
        <>
          <Hero
            icon="lock"
            title={data.order.escrowFrozen ? 'Funds frozen' : 'Escrow'}
            aside={<><span className="big">{money(BigInt(data.order.buyerTotalMinor) - BigInt(data.order.releasedMinor), data.order.buyerCurrency)}</span><small>of {money(data.order.buyerTotalMinor, data.order.buyerCurrency)} still held</small></>}
          >
            {data.order.escrowFrozen ? 'Nothing is paid out until this dispute is settled.' : 'Held until the order is settled.'}
          </Hero>

          <section className="card">
            <div className="detail-head">
              <span className="tile red"><Icon name="scale" size={24} /></span>
              <div>
                <h3>{data.requestTitle ?? 'Order'}</h3>
                <Chip tone={open ? 'orange' : 'green'}>{label(data.status)}</Chip> <span className="muted">order {label(data.order.status)}</span>
              </div>
            </div>
            <p style={{ marginBottom: 0 }}><strong>Reason:</strong> {data.reason}</p>
          </section>

          <section className="card">
            <h3 style={{ marginTop: 0 }}>Shipment evidence</h3>
            {data.evidence.length === 0 ? <p className="muted">None recorded.</p> : data.evidence.map((e) => (
              <div key={e.id} className="docrow">
                <span className="tile blue" style={{ width: 38, height: 38 }}><Icon name="box" size={20} /></span>
                <div className="grow">
                  <strong>{label(e.kind)}</strong>
                  <small>{[e.carrier, e.trackingNumber, e.note].filter(Boolean).join(' · ') || 'No details'}</small>
                </div>
                <small className="muted">{e.createdAt.slice(0, 16).replace('T', ' ')}</small>
              </div>
            ))}
          </section>

          {open && !data.approval && canPropose && (
            <section className="card">
              <h3 style={{ marginTop: 0 }}>Propose an outcome</h3>
              <div className="options">
                <button type="button" className={choice === 'REFUND' ? 'option on' : 'option'} onClick={() => setChoice('REFUND')}>
                  <span className="tile red" style={{ width: 38, height: 38 }}><Icon name="swap" size={20} /></span>
                  <span><strong>Refund the buyer</strong><small>Return what is still held in escrow to the buyer.</small></span>
                </button>
                <button type="button" className={choice === 'RELEASE' ? 'option on' : 'option'} onClick={() => setChoice('RELEASE')}>
                  <span className="tile green" style={{ width: 38, height: 38 }}><Icon name="check" size={20} /></span>
                  <span><strong>Release to the provider</strong><small>Pay out what is held, as for a completed order.</small></span>
                </button>
              </div>
              <div className="field" style={{ marginTop: 14 }}>
                <label htmlFor="dn">Reasoning (recorded in the audit trail)</label>
                <input id="dn" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
              </div>
              <div className="actions">
                <button className="btn accent" disabled={note.length < 10 || decide.isPending} onClick={() => decide.mutate(choice)}>{choice === 'REFUND' ? 'Propose refund' : 'Propose release'}</button>
              </div>
              <p className="muted">Nothing moves until a different finance administrator approves.</p>
            </section>
          )}
          {open && data.approval && (
            <section className="actionbar">
              <h3 style={{ margin: 0 }}>Awaiting approval</h3>
              <p style={{ margin: 0 }}>Proposed outcome: <strong>{data.approval.outcome === 'RELEASE' ? 'release to provider' : 'refund buyer'}</strong>{data.decisionNote && <> — {data.decisionNote}</>}</p>
              {canApprove
                ? <div><button className="btn accent" disabled={approve.isPending} onClick={() => approve.mutate(data.approval!.id)}>Approve and execute</button></div>
                : <p className="muted" style={{ margin: 0 }}>A finance administrator must approve this.</p>}
            </section>
          )}
          {!open && <p className="card">Resolved: {data.outcome === 'RELEASE' ? 'released to provider' : 'refunded to buyer'}.</p>}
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
  const items = data?.items ?? []

  return (
    <>
      <PageHead title="Disputes" lede="Disputes freeze escrow. Propose an outcome, then a different finance administrator approves it before any money moves." />
      <div className="stats">
        <Stat label={status === 'OPEN' ? 'Open disputes' : 'Resolved disputes'} value={isLoading ? '—' : items.length} hint="In this list" icon="scale" tone={status === 'OPEN' ? 'orange' : 'green'} />
      </div>
      <div className="tabs-row">
        <button className={status === 'OPEN' ? 'chip-btn on' : 'chip-btn'} onClick={() => setStatus('OPEN')}>Open</button>
        <button className={status === 'RESOLVED' ? 'chip-btn on' : 'chip-btn'} onClick={() => setStatus('RESOLVED')}>Resolved</button>
      </div>
      <div className="workbench">
        <section>
          {error && <p className="error" role="alert">{error.message}</p>}
          <div className="queue">
            {items.map((d) => (
              <button key={d.id} className={selected === d.id ? 'queue-item on' : 'queue-item'} onClick={() => setSelected(d.id)}>
                <span className="top"><strong>{d.reason.length > 48 ? d.reason.slice(0, 48) + '…' : d.reason}</strong><Chip tone={d.outcome ? 'green' : 'orange'}>{d.outcome ? label(d.outcome) : label(d.status)}</Chip></span>
                <span className="meta"><span>Opened {d.createdAt.slice(0, 10)}</span></span>
              </button>
            ))}
            {!isLoading && items.length === 0 && <p className="empty card">No {status.toLowerCase()} disputes.</p>}
          </div>
        </section>
        {selected ? <Panel key={selected} id={selected} /> : <p className="empty card">Choose a dispute to open it.</p>}
      </div>
    </>
  )
}
