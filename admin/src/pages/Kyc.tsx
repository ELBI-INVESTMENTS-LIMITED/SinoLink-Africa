import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'

interface CaseRow {
  id: string; status: string; submittedAt: string | null; version: number; documentCount: number
  applicant: { email: string | null; phone: string | null; role: string } | null
}
interface CaseDetail {
  id: string; status: string; decisionReason: string | null
  applicant: { email: string | null; phone: string | null; role: string } | null
  documents: { id: string; docType: string; scanStatus: string; expiryDate: string | null; uploadedAt: string }[]
  checklist: { id: string; docType: string; required: boolean }[]
}

const label = (s: string) => s.replace(/_/g, ' ').toLowerCase()
const hoursSince = (iso: string | null) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000) : 0)

function CasePanel({ id, onClose }: { id: string; onClose: () => void }) {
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
  const missing = data?.checklist.filter((c) => c.required && !data.documents.some((d) => d.docType === c.docType)) ?? []

  return (
    <aside className="card panel" aria-label="KYC case">
      <button className="btn ghost" onClick={onClose}>Close</button>
      {error && <p className="error" role="alert">{error.message}</p>}
      {data && (
        <>
          <h3>{data.applicant?.email ?? data.applicant?.phone ?? 'Unknown applicant'}</h3>
          <p><span className="pill">{label(data.status)}</span> <span className="muted">{label(data.applicant?.role ?? '')}</span></p>
          {data.decisionReason && <p className="muted">Last decision: {data.decisionReason}</p>}

          <h4>Documents</h4>
          {data.documents.length === 0 ? <p className="muted">No documents uploaded.</p> : (
            <ul className="plain">
              {data.documents.map((d) => (
                <li key={d.id}>
                  {d.docType} <span className={d.scanStatus === 'CLEAN' ? 'pill' : 'pill late'}>{label(d.scanStatus)}</span>{' '}
                  <button className="btn ghost" disabled={view.isPending} onClick={() => view.mutate(d.id)}>View</button>
                </li>
              ))}
            </ul>
          )}
          {missing.length > 0 && <p className="error">Missing required: {missing.map((m) => m.docType).join(', ')}</p>}
          {notice && <p className="muted" role="status">{notice}</p>}

          {open && (
            <>
              {data.status === 'SUBMITTED' && <button className="btn ghost" disabled={claim.isPending} onClick={() => claim.mutate()}>Claim for review</button>}
              <div className="field">
                <label htmlFor="kr">Reason (required for every decision)</label>
                <input id="kr" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
              </div>
              <div className="actions">
                <button className="btn" disabled={reason.length < 5 || decide.isPending} onClick={() => decide.mutate('APPROVE')}>Approve</button>
                <button className="btn ghost" disabled={reason.length < 5 || decide.isPending} onClick={() => decide.mutate('REQUEST_INFO')}>Request info</button>
                <button className="btn danger" disabled={reason.length < 5 || decide.isPending} onClick={() => decide.mutate('REJECT')}>Reject</button>
              </div>
            </>
          )}
          {(claim.error || decide.error || view.error) && <p className="error" role="alert">{(claim.error ?? decide.error ?? view.error)?.message}</p>}
        </>
      )}
    </aside>
  )
}

export default function Kyc() {
  const [selected, setSelected] = useState<string | null>(null)
  const { data, error, isLoading } = useQuery({ queryKey: ['kyc-cases'], queryFn: () => api<{ items: CaseRow[] }>('/admin/kyc/cases?limit=50') })

  return (
    <>
      <h2>KYC queue</h2>
      <div className={selected ? 'split' : ''}>
        <section className="card">
          {error && <p className="error" role="alert">{error.message}</p>}
          <table>
            <thead><tr><th>Applicant</th><th>Role</th><th>Status</th><th>Docs</th><th>Waiting</th></tr></thead>
            <tbody>
              {data?.items.map((c) => (
                <tr key={c.id} className="row" tabIndex={0} onClick={() => setSelected(c.id)} onKeyDown={(e) => e.key === 'Enter' && setSelected(c.id)}>
                  <td>{c.applicant?.email ?? c.applicant?.phone ?? '—'}</td>
                  <td>{label(c.applicant?.role ?? '')}</td>
                  <td>{label(c.status)}</td>
                  <td>{c.documentCount}</td>
                  <td><span className={hoursSince(c.submittedAt) > 24 ? 'pill late' : 'pill'}>{hoursSince(c.submittedAt)}h</span></td>
                </tr>
              ))}
              {!isLoading && data?.items.length === 0 && <tr><td colSpan={5} className="muted">The queue is empty.</td></tr>}
            </tbody>
          </table>
        </section>
        {selected && <CasePanel key={selected} id={selected} onClose={() => setSelected(null)} />}
      </div>
    </>
  )
}
