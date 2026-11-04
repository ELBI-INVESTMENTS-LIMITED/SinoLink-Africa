import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'

interface Person { id: string; role: string | null; name: string }
interface Report {
  id: string
  threadId: string
  reason: string
  messageBody: string | null
  status: 'OPEN' | 'REVIEWED'
  createdAt: string
  reviewedAt: string | null
  reviewNote: string | null
  reporter: Person
  reported: Person
}

const roleLabel = (r: string | null) => (r ? r.replace(/_/g, ' ').toLowerCase() : 'unknown')

// FR-MSG-06: reports people have made about a conversation. The reported message is a copy kept at report time, so
// nothing here opens the private thread. Acting on the account itself is done from the Users page.
function ReportCard({ report }: { report: Report }) {
  const qc = useQueryClient()
  const [note, setNote] = useState('')
  const review = useMutation({
    mutationFn: () => api(`/admin/message-reports/${report.id}/review`, { method: 'POST', body: JSON.stringify({ note }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['message-reports'] }),
  })

  return (
    <article className="card" aria-label={`Report about ${report.reported.name}`}>
      <p>
        <strong>{report.reported.name}</strong> <span className="muted">({roleLabel(report.reported.role)})</span> was reported by{' '}
        <strong>{report.reporter.name}</strong> <span className="muted">({roleLabel(report.reporter.role)}) · {report.createdAt.slice(0, 16).replace('T', ' ')}</span>
      </p>
      <p><strong>Reason:</strong> {report.reason}</p>
      {report.messageBody && <blockquote>{report.messageBody}</blockquote>}
      {report.status === 'OPEN' ? (
        <>
          <div className="field">
            <label htmlFor={`note-${report.id}`}>What you did (recorded in the audit trail)</label>
            <input id={`note-${report.id}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </div>
          <div className="actions">
            <button className="btn" disabled={note.trim().length < 5 || review.isPending} onClick={() => review.mutate()}>Mark reviewed</button>
          </div>
          {review.error && <p className="error" role="alert">{review.error.message}</p>}
        </>
      ) : (
        <p className="muted">Reviewed {report.reviewedAt?.slice(0, 10)}{report.reviewNote ? `: ${report.reviewNote}` : ''}</p>
      )}
    </article>
  )
}

export default function MessageReports() {
  const [status, setStatus] = useState<'OPEN' | 'REVIEWED'>('OPEN')
  const { data, error, isLoading } = useQuery({ queryKey: ['message-reports', status], queryFn: () => api<Report[]>(`/admin/message-reports?status=${status}`) })

  return (
    <>
      <h2>Message reports</h2>
      <div className="actions">
        <button className={status === 'OPEN' ? 'btn' : 'btn ghost'} onClick={() => setStatus('OPEN')}>Open</button>
        <button className={status === 'REVIEWED' ? 'btn' : 'btn ghost'} onClick={() => setStatus('REVIEWED')}>Reviewed</button>
      </div>
      {error && <p className="error" role="alert">{error.message}</p>}
      <div className="stack">
        {data?.map((r) => <ReportCard key={r.id} report={r} />)}
        {!isLoading && data?.length === 0 && <p className="muted">No {status.toLowerCase()} reports.</p>}
      </div>
    </>
  )
}
