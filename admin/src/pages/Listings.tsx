import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'

type Status = 'PENDING_REVIEW' | 'PUBLISHED' | 'HIDDEN' | 'REJECTED'
type Decision = 'APPROVE' | 'REJECT' | 'HIDE' | 'RESTORE'

interface Listing {
  id: string
  title: string
  description: string
  currency: string
  minOrderQty: number
  availability: string
  specifications: { name: string; value: string }[]
  priceTiers: { minQty: number; unitPriceMinor: string }[]
  status: Status | 'DRAFT'
  decisionReason: string | null
  supplier: string
  images: { id: string; url: string }[]
}

const TABS: { status: Status; label: string }[] = [
  { status: 'PENDING_REVIEW', label: 'Waiting for review' },
  { status: 'PUBLISHED', label: 'Published' },
  { status: 'HIDDEN', label: 'Hidden' },
  { status: 'REJECTED', label: 'Rejected' },
]

// What an administrator may do from each status (FR-CAT-02); the server enforces the same table.
const ACTIONS: Record<string, { decision: Decision; label: string; danger?: boolean }[]> = {
  PENDING_REVIEW: [{ decision: 'APPROVE', label: 'Approve and publish' }, { decision: 'REJECT', label: 'Reject', danger: true }],
  PUBLISHED: [{ decision: 'HIDE', label: 'Hide', danger: true }],
  HIDDEN: [{ decision: 'RESTORE', label: 'Restore' }],
}

const label = (s: string) => s.replace(/_/g, ' ').toLowerCase()
const price = (minor: string, cur: string) => `${cur} ${(Number(minor) / 100).toFixed(2)}`

// FR-CAT-02: approve, reject or hide supplier listings, always with a reason that is kept in the audit trail.
function ListingCard({ listing }: { listing: Listing }) {
  const qc = useQueryClient()
  const [reason, setReason] = useState('')
  const decide = useMutation({
    mutationFn: (decision: Decision) => api(`/admin/listings/${listing.id}/decision`, { method: 'POST', body: JSON.stringify({ decision, reason }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-listings'] }),
  })
  const actions = ACTIONS[listing.status] ?? []

  return (
    <article className="card" aria-label={listing.title}>
      <h3>{listing.title}</h3>
      <p className="muted">
        {listing.supplier} · minimum {listing.minOrderQty} · {label(listing.availability)}
      </p>
      {listing.images.length > 0 && (
        <div className="actions">
          {listing.images.map((i) => <img key={i.id} src={i.url} alt="" width={96} height={96} style={{ objectFit: 'cover', borderRadius: 8 }} />)}
        </div>
      )}
      <p>{listing.description}</p>
      {listing.priceTiers.length > 0 && (
        <p><strong>Price tiers:</strong> {listing.priceTiers.map((t) => `${t.minQty}+ at ${price(t.unitPriceMinor, listing.currency)}`).join(' · ')}</p>
      )}
      {listing.specifications.length > 0 && (
        <ul className="plain">{listing.specifications.map((s) => <li key={s.name}><strong>{s.name}:</strong> {s.value}</li>)}</ul>
      )}
      {listing.decisionReason && <p className="muted">Last decision: {listing.decisionReason}</p>}
      {actions.length > 0 && (
        <>
          <div className="field">
            <label htmlFor={`why-${listing.id}`}>Reason (the supplier sees it, and it is recorded in the audit trail)</label>
            <input id={`why-${listing.id}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          </div>
          <div className="actions">
            {actions.map((a) => (
              <button key={a.decision} className={a.danger ? 'btn danger' : 'btn'} disabled={reason.trim().length < 5 || decide.isPending} onClick={() => decide.mutate(a.decision)}>
                {a.label}
              </button>
            ))}
          </div>
        </>
      )}
      {decide.error && <p className="error" role="alert">{decide.error.message}</p>}
    </article>
  )
}

export default function Listings() {
  const [status, setStatus] = useState<Status>('PENDING_REVIEW')
  const { data, error, isLoading } = useQuery({ queryKey: ['admin-listings', status], queryFn: () => api<Listing[]>(`/admin/listings?status=${status}`) })

  return (
    <>
      <h2>Catalogue listings</h2>
      <p className="muted">The catalogue is optional. It appears to buyers and suppliers only while the setting <code>flag.catalogue</code> is <code>{'{"enabled": true}'}</code> under Configuration.</p>
      <div className="actions">
        {TABS.map((t) => (
          <button key={t.status} className={status === t.status ? 'btn' : 'btn ghost'} onClick={() => setStatus(t.status)}>{t.label}</button>
        ))}
      </div>
      {error && <p className="error" role="alert">{error.message}</p>}
      <div className="stack">
        {data?.map((l) => <ListingCard key={l.id} listing={l} />)}
        {!isLoading && data?.length === 0 && <p className="muted">No {label(status)} listings.</p>}
      </div>
    </>
  )
}
