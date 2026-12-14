import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { Chip, Icon, PageHead, Stat } from '../components/ui'
import { AiAssist } from '../components/AiAssist'

interface CaseRow {
  id: string; status: string; submittedAt: string | null; version: number; documentCount: number
  applicant: { email: string | null; phone: string | null; role: string } | null
}
interface CaseDetail {
  id: string; status: string; decisionReason: string | null
  applicant: { email: string | null; phone: string | null; role: string } | null
  documents: { id: string; docType: string; scanStatus: string; expiryDate: string | null; uploadedAt: string }[]
  checklist: { id: string; docType: string; required: boolean }[]
  autoCheck: { at: string; vendor: string | null; outcome: 'PASS' | 'FAIL' | 'REVIEW'; reasons: string[]; decided: boolean } | null
}

const label = (s: string) => s.replace(/_/g, ' ').toLowerCase()
const hoursSince = (iso: string | null) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000) : 0)
const who = (a: { email: string | null; phone: string | null } | null) => a?.email ?? a?.phone ?? 'Unknown applicant'

function CasePanel({ id }: { id: string }) {
  const qc = useQueryClient()
  const { data, error } = useQuery({ queryKey: ['kyc-case', id], queryFn: () => api<CaseDetail>(`/admin/kyc/cases/${id}`) })
  const [reason, setReason] = useState('')
  const [notice, setNotice] = useState('')
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['kyc-case', id] })
    qc.invalidateQueries({ queryKey: ['kyc-cases'] })
    qc.invalidateQueries({ queryKey: ['metrics'] })
  }
  const claim = useMutation({ mutationFn: () => api(`/admin/kyc/cases/${id}/claim`, { method: 'POST' }), onSuccess: refresh })
  const decide = useMutation({
    mutationFn: (decision: string) => api(`/admin/kyc/cases/${id}/decision`, { method: 'POST', body: JSON.stringify({ decision, reason }) }),
    onSuccess: () => { setReason(''); refresh() },
  })
  const view = useMutation({
    mutationFn: (docId: string) => api<{ url: string | null }>(`/admin/kyc/cases/${id}/documents/${docId}`),
    onSuccess: (r) => (r.url ? window.open(r.url, '_blank', 'noopener') : setNotice('View recorded in the audit trail. File preview is unavailable until document storage is connected.')),
  })
  const open = data && (data.status === 'SUBMITTED' || data.status === 'UNDER_REVIEW')
  const uploaded = (type: string) => data?.documents.find((d) => d.docType === type)
  const missing = data?.checklist.filter((c) => c.required && !uploaded(c.docType)) ?? []
  const extra = data?.documents.filter((d) => !data.checklist.some((c) => c.docType === d.docType)) ?? []
  const cleared = data ? data.checklist.filter((c) => uploaded(c.docType)?.scanStatus === 'CLEAN').length : 0

  return (
    <aside className="detail" aria-label="KYC case">
      {error && <p className="error" role="alert">{error.message}</p>}
      {data && (
        <>
          <section className="card">
            <div className="detail-head">
              <span className="tile blue"><Icon name="shield" size={24} /></span>
              <div>
                <h3>{who(data.applicant)}</h3>
                <Chip tone={data.status === 'APPROVED' ? 'green' : data.status === 'REJECTED' ? 'red' : 'orange'}>{label(data.status)}</Chip>{' '}
                <span className="muted">{label(data.applicant?.role ?? '')}</span>
              </div>
            </div>
            {data.decisionReason && <p className="muted">Last decision: {data.decisionReason}</p>}
          </section>

          {data.autoCheck && (
            <section className="card" aria-label="Automatic check">
              <div className="page-head" style={{ marginBottom: 8 }}>
                <h3 style={{ margin: 0 }}>Automatic check</h3>
                <Chip tone={data.autoCheck.outcome === 'PASS' ? 'green' : data.autoCheck.outcome === 'FAIL' ? 'red' : 'orange'}>
                  {data.autoCheck.outcome === 'PASS' ? 'Looks fine' : data.autoCheck.outcome === 'FAIL' ? 'Problem found' : 'Needs a person'}
                </Chip>
              </div>
              <ul style={{ margin: '0 0 8px', paddingLeft: 18 }}>{data.autoCheck.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
              <p className="muted" style={{ margin: 0 }}>
                {data.autoCheck.vendor ?? 'Verifier'}, {new Date(data.autoCheck.at).toLocaleString()}.{' '}
                {data.autoCheck.decided ? 'This result decided the case automatically.' : 'Advice only: you make the decision.'}
              </p>
            </section>
          )}

          <AiAssist title="Pre-screen" hint="A check of the record: what is missing, unscanned, duplicated or expiring. It does not read the documents; you decide." button="Pre-screen this case" endpoint={`/admin/ai/kyc-prescreen/${id}`} entityType="KycCase" entityId={id} />

          <section className="card">
            <div className="page-head" style={{ marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>Document checklist</h3>
              <Chip tone={missing.length ? 'orange' : 'green'}>{cleared} of {data.checklist.length} cleared</Chip>
            </div>
            {data.checklist.length === 0 && data.documents.length === 0 && <p className="empty">No documents uploaded.</p>}
            {data.checklist.map((c) => {
              const d = uploaded(c.docType)
              return (
                <div key={c.id} className={d ? 'docrow' : 'docrow missing'}>
                  <span className={d ? 'tile green' : 'tile orange'} style={{ width: 38, height: 38 }}><Icon name={d ? 'check' : 'alert'} size={20} /></span>
                  <div className="grow">
                    <strong>{c.docType}</strong>
                    <small>{d ? `Uploaded ${d.uploadedAt.slice(0, 10)}${d.expiryDate ? ` · expires ${d.expiryDate.slice(0, 10)}` : ''}` : c.required ? 'Required, not uploaded' : 'Optional, not uploaded'}</small>
                  </div>
                  {d && <Chip tone={d.scanStatus === 'CLEAN' ? 'green' : 'red'}>{label(d.scanStatus)}</Chip>}
                  {d && <button className="btn ghost" disabled={view.isPending} onClick={() => view.mutate(d.id)}>View</button>}
                </div>
              )
            })}
            {extra.map((d) => (
              <div key={d.id} className="docrow">
                <span className="tile violet" style={{ width: 38, height: 38 }}><Icon name="file" size={20} /></span>
                <div className="grow"><strong>{d.docType}</strong><small>Extra document</small></div>
                <Chip tone={d.scanStatus === 'CLEAN' ? 'green' : 'red'}>{label(d.scanStatus)}</Chip>
                <button className="btn ghost" disabled={view.isPending} onClick={() => view.mutate(d.id)}>View</button>
              </div>
            ))}
            {missing.length > 0 && <p className="error">Missing required: {missing.map((m) => m.docType).join(', ')}</p>}
            {notice && <p className="muted" role="status">{notice}</p>}
          </section>

          {open && (
            <section className="actionbar">
              {data.status === 'SUBMITTED' && <div><button className="btn ghost" disabled={claim.isPending} onClick={() => claim.mutate()}>Claim for review</button></div>}
              <div className="field">
                <label htmlFor="kr">Reason (required for every decision)</label>
                <input id="kr" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
              </div>
              <div className="actions">
                <button className="btn danger" disabled={reason.length < 5 || decide.isPending} onClick={() => decide.mutate('REJECT')}>Reject</button>
                <button className="btn ghost" disabled={reason.length < 5 || decide.isPending} onClick={() => decide.mutate('REQUEST_INFO')}>Request info</button>
                <button className="btn accent" disabled={reason.length < 5 || decide.isPending} onClick={() => decide.mutate('APPROVE')}>Approve</button>
              </div>
            </section>
          )}
          {(claim.error || decide.error || view.error) && <p className="error" role="alert">{(claim.error ?? decide.error ?? view.error)?.message}</p>}
        </>
      )}
    </aside>
  )
}

export default function Kyc() {
  const [selected, setSelected] = useState<string | null>(null)
  const [filter, setFilter] = useState<'ALL' | 'SUBMITTED' | 'UNDER_REVIEW'>('ALL')
  const { data, error, isLoading } = useQuery({ queryKey: ['kyc-cases'], queryFn: () => api<{ items: CaseRow[] }>('/admin/kyc/cases?limit=50') })
  const items = data?.items ?? []
  const shown = items.filter((c) => filter === 'ALL' || c.status === filter)
  const oldest = items.reduce((m, c) => Math.max(m, hoursSince(c.submittedAt)), 0)

  return (
    <>
      <PageHead title="KYC queue" lede="Review verification documents, then approve, ask for more, or reject. Every decision needs a reason and is audited." />
      <div className="stats">
        <Stat label="In the queue" value={items.length} hint="Cases waiting for a decision" icon="shield" tone="blue" />
        <Stat label="Under review" value={items.filter((c) => c.status === 'UNDER_REVIEW').length} hint="Claimed by a reviewer" icon="clock" tone="orange" />
        <Stat label="Longest wait" value={`${oldest}h`} hint={oldest > 24 ? 'Over the 24-hour target' : 'Within the 24-hour target'} icon="alert" tone={oldest > 24 ? 'red' : 'green'} />
      </div>
      <div className="workbench">
        <section>
          <div className="tabs-row">
            {([['ALL', 'All'], ['SUBMITTED', 'New'], ['UNDER_REVIEW', 'Under review']] as const).map(([k, t]) => (
              <button key={k} className={filter === k ? 'chip-btn on' : 'chip-btn'} onClick={() => setFilter(k)}>{t}</button>
            ))}
          </div>
          {error && <p className="error" role="alert">{error.message}</p>}
          <div className="queue">
            {shown.map((c) => (
              <button key={c.id} className={selected === c.id ? 'queue-item on' : 'queue-item'} onClick={() => setSelected(c.id)}>
                <span className="top"><strong>{who(c.applicant)}</strong><Chip tone={hoursSince(c.submittedAt) > 24 ? 'red' : 'blue'}>{hoursSince(c.submittedAt)}h</Chip></span>
                <span className="meta"><span>{label(c.applicant?.role ?? '')}</span><span>{label(c.status)}</span><span>{c.documentCount} docs</span></span>
              </button>
            ))}
            {!isLoading && shown.length === 0 && <p className="empty card">The queue is empty.</p>}
          </div>
        </section>
        {selected ? <CasePanel key={selected} id={selected} /> : <p className="empty card">Choose a case to review it.</p>}
      </div>
    </>
  )
}
