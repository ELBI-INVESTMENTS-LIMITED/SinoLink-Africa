import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { Chip } from './ui'

interface Suggestion { id: string; output: string; advisor: string; status: string; createdAt: string }

// FR-ADM-10: an advisory suggestion for one record. It never changes the record; a person accepts or dismisses it,
// and every request and decision is in the audit trail.
export function AiAssist({ title, hint, button, endpoint, entityType, entityId }: { title: string; hint: string; button: string; endpoint: string; entityType: string; entityId: string }) {
  const qc = useQueryClient()
  const key = ['ai', entityType, entityId]
  const list = useQuery({ queryKey: key, queryFn: () => api<Suggestion[]>(`/admin/ai/suggestions?entityType=${entityType}&entityId=${entityId}`) })
  const draft = useMutation({ mutationFn: () => api(endpoint, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: key }) })
  const decide = useMutation({
    mutationFn: (v: { sid: string; accept: boolean }) => api(`/admin/ai/suggestions/${v.sid}/decide`, { method: 'POST', body: JSON.stringify({ accept: v.accept }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  })
  const latest = (list.data ?? [])[0]
  return (
    <section className="card">
      <h3 style={{ marginTop: 0 }}>{title} <Chip tone="blue">advisory</Chip></h3>
      <p className="muted">{hint}</p>
      {latest && (
        <div>
          <p style={{ whiteSpace: 'pre-wrap' }}>{latest.output}</p>
          <p className="muted">Drafted by {latest.advisor} · {latest.createdAt.slice(0, 16).replace('T', ' ')} · {latest.status.toLowerCase()}</p>
          {latest.status === 'PENDING' && (
            <div className="actions">
              <button className="btn" disabled={decide.isPending} onClick={() => decide.mutate({ sid: latest.id, accept: true })}>Useful</button>
              <button className="btn ghost" disabled={decide.isPending} onClick={() => decide.mutate({ sid: latest.id, accept: false })}>Dismiss</button>
            </div>
          )}
        </div>
      )}
      {(draft.error || decide.error) && <p className="error" role="alert">{(draft.error ?? decide.error)?.message}</p>}
      <button className="btn" disabled={draft.isPending} onClick={() => draft.mutate()}>{latest ? `${button} again` : button}</button>
    </section>
  )
}
