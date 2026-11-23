import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { Chip, Hero, Icon, PageHead, Stat } from '../components/ui'

interface Item {
  id: string; orderId: string; rating: number; comment: string | null; kind: string; reviewer: string; reviewee: string
  createdAt: string; hiddenAt: string | null; hiddenReason: string | null
}

// FR-REV-04: reviews that break policy (abuse, contact details, spam) are removed with a reason. A removed review stops
// counting toward the person's rating and is no longer shown, but it is kept for the record.
export default function Reviews() {
  const qc = useQueryClient()
  const [removed, setRemoved] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const { data, error, isLoading } = useQuery({ queryKey: ['admin-reviews', removed], queryFn: () => api<{ items: Item[] }>(`/admin/reviews?limit=50&hidden=${removed}`) })
  const remove = useMutation({
    mutationFn: (id: string) => api(`/admin/reviews/${id}/remove`, { method: 'POST', body: JSON.stringify({ reason }) }),
    onSuccess: () => { setRemoving(null); setReason(''); qc.invalidateQueries({ queryKey: ['admin-reviews'] }) },
  })
  const items = data?.items ?? []

  return (
    <>
      <PageHead title="Reviews" lede="Remove a review that breaks the rules. Its stars stop counting and it disappears from the provider's page." />
      <Hero icon="flag" title={removed ? 'Removed reviews' : 'Recent reviews'} aside={<span className="big">{isLoading ? '—' : items.length}</span>}>
        {removed ? 'Each shows why it was removed.' : 'Newest first. Removing one asks for a reason, which goes to the audit trail.'}
      </Hero>
      <div className="stats">
        <Stat label="Shown" value={isLoading ? '—' : items.length} hint="In this list" icon="flag" tone="blue" />
      </div>
      <div className="tabs-row">
        <button className={!removed ? 'chip-btn on' : 'chip-btn'} onClick={() => setRemoved(false)}>Recent</button>
        <button className={removed ? 'chip-btn on' : 'chip-btn'} onClick={() => setRemoved(true)}>Removed</button>
      </div>
      {error && <p className="error" role="alert">{error.message}</p>}
      {remove.error && <p className="error" role="alert">{remove.error.message}</p>}
      {items.map((r) => (
        <section key={r.id} className="card">
          <div className="detail-head">
            <span className="tile orange"><Icon name="flag" size={24} /></span>
            <div>
              <h3>{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)} <span className="muted">{r.kind === 'LOGISTICS' ? 'logistics partner' : 'order'} review</span></h3>
              <Chip tone="blue">{r.reviewer} → {r.reviewee}</Chip> <span className="muted">{r.createdAt.slice(0, 10)}</span>
            </div>
          </div>
          <p style={{ whiteSpace: 'pre-wrap' }}>{r.comment || <span className="muted">(no comment)</span>}</p>
          {r.hiddenAt && <p className="muted">Removed {r.hiddenAt.slice(0, 10)}: {r.hiddenReason}</p>}
          {!removed && (removing === r.id ? (
            <>
              <div className="field">
                <label htmlFor={`r-${r.id}`}>Why is it being removed?</label>
                <input id={`r-${r.id}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
              </div>
              <div className="actions">
                <button className="btn accent" disabled={reason.trim().length < 5 || remove.isPending} onClick={() => remove.mutate(r.id)}>Remove review</button>
                <button className="btn ghost" onClick={() => setRemoving(null)}>Cancel</button>
              </div>
            </>
          ) : <button className="btn ghost" onClick={() => { setRemoving(r.id); setReason('') }}>Remove</button>)}
        </section>
      ))}
      {!isLoading && items.length === 0 && <p className="empty card">{removed ? 'Nothing has been removed.' : 'No reviews yet.'}</p>}
    </>
  )
}
