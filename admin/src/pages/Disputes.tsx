import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useMoney } from '../lib/money'
import { Chip, Hero, Icon, PageHead, Stat } from '../components/ui'

interface Row {
  id: string; orderId: string; reason: string; status: string; outcome: string | null; createdAt: string
  firstResponseDue?: string; resolutionDue?: string; firstResponseBreached?: boolean; resolutionBreached?: boolean; buyerBps?: number | null; infoRequest?: string | null
}
const LIVE = ['OPEN', 'UNDER_REVIEW', 'AWAITING_INFO']
interface Detail extends Row {
  requestTitle: string | null; decisionNote: string | null; priorStatus: string
  order: { id: string; status: string; buyerCurrency: string; buyerTotalMinor: string; releasedMinor: string; escrowFrozen: boolean }
  evidence: { id: string; kind: string; carrier: string | null; trackingNumber: string | null; note: string | null; createdAt: string }[]
  approval: { id: string; outcome: string; buyerBps?: number | null; executedAt: string | null } | null
}

interface Suggestion { id: string; output: string; advisor: string; status: string; createdAt: string }

interface ThreadMessage { id: string; from: 'BUYER' | 'PROVIDER'; body: string; flagged: boolean; createdAt: string; attachmentUrls: string[] }

const label = (s: string) => s.replace(/_/g, ' ').toLowerCase()

function Panel({ id }: { id: string }) {
  const { role } = useAuth()
  const qc = useQueryClient()
  const money = useMoney()
  const { data, error } = useQuery({ queryKey: ['dispute', id], queryFn: () => api<Detail>(`/admin/disputes/${id}`) })
  const [note, setNote] = useState('')
  const [choice, setChoice] = useState<'RELEASE' | 'REFUND' | 'SPLIT'>('REFUND')
  const [percent, setPercent] = useState(50)
  const [ask, setAsk] = useState('')
  const refresh = () => { qc.invalidateQueries({ queryKey: ['dispute', id] }); qc.invalidateQueries({ queryKey: ['disputes'] }) }
  const decide = useMutation({
    mutationFn: (outcome: string) => api(`/admin/disputes/${id}/decision`, { method: 'POST', body: JSON.stringify({ outcome, note, ...(outcome === 'SPLIT' ? { buyerPercent: percent } : {}) }) }),
    onSuccess: () => { setNote(''); refresh() },
  })
  const requestInfo = useMutation({
    mutationFn: () => api(`/admin/disputes/${id}/request-info`, { method: 'POST', body: JSON.stringify({ note: ask }) }),
    onSuccess: () => { setAsk(''); refresh() },
  })
  const close = useMutation({ mutationFn: () => api(`/admin/disputes/${id}/close`, { method: 'POST' }), onSuccess: refresh })
  const approve = useMutation({
    mutationFn: (rrId: string) => api(`/admin/release-requests/${rrId}/approve`, { method: 'POST' }),
    onSuccess: refresh,
  })
  // FR-MSG-05: the conversation opens only after the reader says why; the reason is written to the audit log.
  const [why, setWhy] = useState('')
  const [asking, setAsking] = useState(false)
  const thread = useMutation({
    mutationFn: () => api<{ items: ThreadMessage[] }>(`/admin/disputes/${id}/messages`, { method: 'POST', body: JSON.stringify({ reason: why }) }),
    onSuccess: () => setAsking(false),
  })
  // FR-ADM-10: an advisory summary. It never changes the dispute; a person accepts or dismisses it.
  const suggestions = useQuery({ queryKey: ['ai', id], queryFn: () => api<Suggestion[]>(`/admin/ai/suggestions?entityType=Dispute&entityId=${id}`), enabled: role === 'ADMIN_SUPER' || role === 'ADMIN_SUPPORT' })
  const draft = useMutation({ mutationFn: () => api(`/admin/ai/dispute-summary/${id}`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['ai', id] }) })
  const decideAi = useMutation({
    mutationFn: (v: { sid: string; accept: boolean }) => api(`/admin/ai/suggestions/${v.sid}/decide`, { method: 'POST', body: JSON.stringify({ accept: v.accept }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ai', id] }),
  })
  const canPropose = role === 'ADMIN_SUPER' || role === 'ADMIN_SUPPORT'
  const canApprove = role === 'ADMIN_SUPER' || role === 'ADMIN_FINANCE'
  const open = !!data && LIVE.includes(data.status)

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
            {data.infoRequest && <p><strong>Waiting for:</strong> {data.infoRequest}</p>}
            {data.firstResponseDue && (
              <p className="muted" style={{ marginBottom: 0 }}>
                First response due {data.firstResponseDue.slice(0, 16).replace('T', ' ')} {data.firstResponseBreached && <Chip tone="red">late</Chip>} · Resolution due {data.resolutionDue?.slice(0, 16).replace('T', ' ')} {data.resolutionBreached && <Chip tone="red">late</Chip>}
              </p>
            )}
          </section>

          {canPropose && (
            <section className="card">
              <h3 style={{ marginTop: 0 }}>Summary <Chip tone="blue">advisory</Chip></h3>
              <p className="muted">A draft built from the facts of this dispute. It is a suggestion only: you decide.</p>
              {(suggestions.data ?? []).slice(0, 1).map((s) => (
                <div key={s.id}>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{s.output}</p>
                  <p className="muted">Drafted by {s.advisor} · {s.createdAt.slice(0, 16).replace('T', ' ')} · {label(s.status)}</p>
                  {s.status === 'PENDING' && (
                    <div className="actions">
                      <button className="btn" disabled={decideAi.isPending} onClick={() => decideAi.mutate({ sid: s.id, accept: true })}>Useful</button>
                      <button className="btn ghost" disabled={decideAi.isPending} onClick={() => decideAi.mutate({ sid: s.id, accept: false })}>Dismiss</button>
                    </div>
                  )}
                </div>
              ))}
              {(draft.error || decideAi.error) && <p className="error" role="alert">{(draft.error ?? decideAi.error)?.message}</p>}
              <button className="btn" disabled={draft.isPending} onClick={() => draft.mutate()}>{(suggestions.data ?? []).length ? 'Draft a new summary' : 'Draft a summary'}</button>
            </section>
          )}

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

          {canPropose && (
            <section className="card">
              <h3 style={{ marginTop: 0 }}>Conversation</h3>
              {!thread.data && !asking && (
                <>
                  <p className="muted">Buyer and provider messages. Opening them is recorded in the audit trail with your reason.</p>
                  <button className="btn" onClick={() => setAsking(true)}><Icon name="chat" size={16} /> View conversation</button>
                </>
              )}
              {!thread.data && asking && (
                <>
                  <div className="field">
                    <label htmlFor="why">Why do you need to read it?</label>
                    <input id="why" value={why} onChange={(e) => setWhy(e.target.value)} maxLength={500} />
                  </div>
                  <div className="actions">
                    <button className="btn accent" disabled={why.trim().length < 5 || thread.isPending} onClick={() => thread.mutate()}>Open and record</button>
                    <button className="btn" onClick={() => setAsking(false)}>Cancel</button>
                  </div>
                </>
              )}
              {thread.error && <p className="error" role="alert">{thread.error.message}</p>}
              {thread.data && (thread.data.items.length === 0 ? <p className="muted">No messages.</p> : thread.data.items.map((m) => (
                <div key={m.id} className="docrow">
                  <span className={m.from === 'BUYER' ? 'tile blue' : 'tile orange'} style={{ width: 38, height: 38 }}><Icon name="chat" size={20} /></span>
                  <div className="grow">
                    <strong>{m.from === 'BUYER' ? 'Buyer' : 'Provider'}</strong> {m.flagged && <Chip tone="red">may share contact details</Chip>}
                    <small style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{m.body || '(attachment only)'}</small>
                    {m.attachmentUrls.map((u, i) => <a key={u} href={u} target="_blank" rel="noreferrer" style={{ marginRight: 12 }}>Attachment {i + 1}</a>)}
                  </div>
                  <small className="muted">{m.createdAt.slice(0, 16).replace('T', ' ')}</small>
                </div>
              )))}
            </section>
          )}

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
                <button type="button" className={choice === 'SPLIT' ? 'option on' : 'option'} onClick={() => setChoice('SPLIT')}>
                  <span className="tile blue" style={{ width: 38, height: 38 }}><Icon name="scale" size={20} /></span>
                  <span><strong>Split</strong><small>Return part to the buyer and pay the rest to the provider.</small></span>
                </button>
              </div>
              {choice === 'SPLIT' && (
                <div className="field" style={{ marginTop: 14 }}>
                  <label htmlFor="sp">Buyer gets back (percent of what is held)</label>
                  <input id="sp" type="number" min={1} max={99} value={percent} onChange={(e) => setPercent(Number(e.target.value))} />
                </div>
              )}
              <div className="field" style={{ marginTop: 14 }}>
                <label htmlFor="dn">Reasoning (recorded in the audit trail)</label>
                <input id="dn" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
              </div>
              <div className="actions">
                <button className="btn accent" disabled={note.length < 10 || decide.isPending || (choice === 'SPLIT' && (!Number.isInteger(percent) || percent < 1 || percent > 99))} onClick={() => decide.mutate(choice)}>{choice === 'REFUND' ? 'Propose refund' : choice === 'SPLIT' ? `Propose split (${percent}% to buyer)` : 'Propose release'}</button>
              </div>
              <p className="muted">Nothing moves until a different finance administrator approves.</p>
            </section>
          )}
          {open && canPropose && !data.approval && (
            <section className="card">
              <h3 style={{ marginTop: 0 }}>Ask for more information</h3>
              <div className="field">
                <label htmlFor="ri">What do you need from the buyer or provider?</label>
                <input id="ri" value={ask} onChange={(e) => setAsk(e.target.value)} maxLength={1000} />
              </div>
              <div className="actions"><button className="btn" disabled={ask.trim().length < 5 || requestInfo.isPending} onClick={() => requestInfo.mutate()}>Ask both parties</button></div>
            </section>
          )}
          {open && data.approval && (
            <section className="actionbar">
              <h3 style={{ margin: 0 }}>Awaiting approval</h3>
              <p style={{ margin: 0 }}>Proposed outcome: <strong>{data.approval.outcome === 'RELEASE' ? 'release to provider' : data.approval.outcome === 'SPLIT' ? `split, ${(data.approval.buyerBps ?? 0) / 100}% back to the buyer` : 'refund buyer'}</strong>{data.decisionNote && <> — {data.decisionNote}</>}</p>
              {canApprove
                ? <div><button className="btn accent" disabled={approve.isPending} onClick={() => approve.mutate(data.approval!.id)}>Approve and execute</button></div>
                : <p className="muted" style={{ margin: 0 }}>A finance administrator must approve this.</p>}
            </section>
          )}
          {!open && (
            <section className="card">
              <p style={{ marginTop: 0 }}>{data.status === 'CLOSED' ? 'Closed' : 'Resolved'}: {data.outcome === 'RELEASE' ? 'released to provider' : data.outcome === 'SPLIT' ? `split, ${(data.buyerBps ?? 0) / 100}% back to the buyer` : 'refunded to buyer'}.</p>
              {data.status === 'RESOLVED' && canPropose && <button className="btn" disabled={close.isPending} onClick={() => close.mutate()}>Close and file</button>}
            </section>
          )}
          {(decide.error || approve.error || requestInfo.error || close.error) && <p className="error" role="alert">{(decide.error ?? approve.error ?? requestInfo.error ?? close.error)?.message}</p>}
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
                <span className="top"><strong>{d.reason.length > 48 ? d.reason.slice(0, 48) + '…' : d.reason}</strong><Chip tone={LIVE.includes(d.status) ? 'orange' : 'green'}>{LIVE.includes(d.status) ? label(d.status) : label(d.outcome ?? d.status)}</Chip></span>
                <span className="meta"><span>Opened {d.createdAt.slice(0, 10)}</span>{(d.firstResponseBreached || d.resolutionBreached) && <Chip tone="red">{d.resolutionBreached ? 'resolution late' : 'response late'}</Chip>}</span>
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
