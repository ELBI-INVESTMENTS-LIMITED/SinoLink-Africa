import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { Chip, Hero, Icon, PageHead, Stat } from '../components/ui'

interface Item { id: string; kind: string; ref: string; detail: string; status: string; note: string | null; createdAt: string; resolvedAt: string | null }

const KIND: Record<string, { title: string; tone: 'red' | 'orange' | 'blue' }> = {
  PAYMENT_UNKNOWN_AT_PLATFORM: { title: 'Gateway settled a payment we do not have', tone: 'red' },
  PAYMENT_MISSING_AT_GATEWAY: { title: 'Captured here, not settled by the gateway', tone: 'orange' },
  PAYMENT_AMOUNT_MISMATCH: { title: 'Amount differs from the gateway', tone: 'orange' },
  AUDIT_CHAIN_BROKEN: { title: 'Audit trail does not verify', tone: 'red' },
}

// What the nightly jobs found that a person must look at: payments that disagree with the gateway's settlement records,
// and a broken audit chain. Signing one off needs a note saying what was found and done.
export default function Exceptions() {
  const qc = useQueryClient()
  const [status, setStatus] = useState<'OPEN' | 'RESOLVED'>('OPEN')
  const [closing, setClosing] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const { data, error, isLoading } = useQuery({ queryKey: ['exceptions', status], queryFn: () => api<{ items: Item[] }>(`/admin/exceptions?limit=50&status=${status}`) })
  const resolve = useMutation({
    mutationFn: (id: string) => api(`/admin/exceptions/${id}/resolve`, { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ note }) }),
    onSuccess: () => { setClosing(null); setNote(''); qc.invalidateQueries({ queryKey: ['exceptions'] }) },
  })
  const items = data?.items ?? []
  const open = status === 'OPEN'

  return (
    <>
      <PageHead title="Exceptions" lede="Differences the nightly checks found between our books and the payment gateway, and any break in the audit trail." />
      <Hero icon="alert" title={open ? 'Waiting for a decision' : 'Signed off'} aside={<span className="big">{isLoading ? '—' : items.length}</span>}>
        {open ? 'Look into each one, then sign it off with a note of what you found.' : 'Each shows who signed it off and why.'}
      </Hero>
      <div className="stats">
        <Stat label="Payment differences" value={isLoading ? '—' : items.filter((i) => i.kind.startsWith('PAYMENT')).length} icon="wallet" tone="orange" />
        <Stat label="Audit trail breaks" value={isLoading ? '—' : items.filter((i) => i.kind === 'AUDIT_CHAIN_BROKEN').length} icon="history" tone="red" />
      </div>
      <div className="tabs-row">
        <button className={open ? 'chip-btn on' : 'chip-btn'} onClick={() => setStatus('OPEN')}>Open</button>
        <button className={!open ? 'chip-btn on' : 'chip-btn'} onClick={() => setStatus('RESOLVED')}>Signed off</button>
      </div>
      {error && <p className="error" role="alert">{error.message}</p>}
      {resolve.error && <p className="error" role="alert">{resolve.error.message}</p>}
      {items.map((i) => {
        const k = KIND[i.kind] ?? { title: i.kind, tone: 'blue' as const }
        return (
          <section key={i.id} className="card">
            <div className="detail-head">
              <span className={`tile ${k.tone}`}><Icon name={i.kind === 'AUDIT_CHAIN_BROKEN' ? 'history' : 'wallet'} size={24} /></span>
              <div>
                <h3>{k.title}</h3>
                <Chip tone={k.tone}>{i.ref}</Chip> <span className="muted">{i.createdAt.slice(0, 10)}</span>
              </div>
            </div>
            <p>{i.detail}</p>
            {i.status === 'RESOLVED' && <p className="muted">Signed off{i.resolvedAt ? ` ${i.resolvedAt.slice(0, 10)}` : ''}: {i.note}</p>}
            {open && (closing === i.id ? (
              <>
                <div className="field">
                  <label htmlFor={`n-${i.id}`}>What did you find, and what was done?</label>
                  <input id={`n-${i.id}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
                </div>
                <div className="actions">
                  <button className="btn accent" disabled={note.trim().length < 5 || resolve.isPending} onClick={() => resolve.mutate(i.id)}>Sign off</button>
                  <button className="btn ghost" onClick={() => setClosing(null)}>Cancel</button>
                </div>
              </>
            ) : <button className="btn ghost" onClick={() => { setClosing(i.id); setNote('') }}>Sign off</button>)}
          </section>
        )
      })}
      {!isLoading && items.length === 0 && <p className="card muted">{open ? 'Nothing needs attention.' : 'Nothing has been signed off yet.'}</p>}
    </>
  )
}
