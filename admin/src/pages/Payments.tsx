import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useMoney } from '../lib/money'

interface Payout {
  id: string; orderId: string; providerId: string; providerName: string | null; kind?: string; amountMinor: string; currency: string
  status: string; reference: string | null; createdAt: string; paidAt: string | null
}

// Finance work queue: providers owed money after an order completes or a dispute is settled for them.
export default function Payments() {
  const qc = useQueryClient()
  const money = useMoney()
  const [status, setStatus] = useState('PENDING')
  const [paying, setPaying] = useState<string | null>(null)
  const [reference, setReference] = useState('')
  const { data, error, isLoading } = useQuery({ queryKey: ['payouts', status], queryFn: () => api<{ items: Payout[] }>(`/admin/payouts?limit=50&status=${status}`) })

  const paid = useMutation({
    mutationFn: (id: string) => api(`/admin/payouts/${id}/paid`, {
      method: 'POST',
      // A fresh key per click: the server rejects a second payment of the same payout either way.
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ reference }),
    }),
    onSuccess: () => { setPaying(null); setReference(''); qc.invalidateQueries({ queryKey: ['payouts'] }) },
  })

  return (
    <>
      <h2>Payouts</h2>
      <div className="actions">
        <button className={status === 'PENDING' ? 'btn' : 'btn ghost'} onClick={() => setStatus('PENDING')}>Pending</button>
        <button className={status === 'PAID' ? 'btn' : 'btn ghost'} onClick={() => setStatus('PAID')}>Paid</button>
      </div>
      <section className="card">
        {error && <p className="error" role="alert">{error.message}</p>}
        {paid.error && <p className="error" role="alert">{paid.error.message}</p>}
        <table>
          <thead><tr><th>Provider</th><th>Amount</th><th>Created</th><th>{status === 'PAID' ? 'Reference' : ''}</th></tr></thead>
          <tbody>
            {data?.items.map((p) => (
              <tr key={p.id}>
                <td>{p.providerName ?? p.providerId.slice(0, 8)}{p.kind === 'LOGISTICS' ? ' (logistics partner)' : ''}</td>
                <td>{money(p.amountMinor, p.currency)}</td>
                <td>{p.createdAt.slice(0, 10)}</td>
                <td>
                  {p.status === 'PAID' ? <>{p.reference} <span className="muted">{p.paidAt?.slice(0, 10)}</span></> : paying === p.id ? (
                    <span className="actions">
                      <input aria-label="Payment reference" placeholder="Bank or mobile-money reference" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
                      <button className="btn" disabled={reference.trim().length < 3 || paid.isPending} onClick={() => paid.mutate(p.id)}>Confirm paid</button>
                      <button className="btn ghost" onClick={() => setPaying(null)}>Cancel</button>
                    </span>
                  ) : <button className="btn ghost" onClick={() => { setPaying(p.id); setReference('') }}>Mark paid</button>}
                </td>
              </tr>
            ))}
            {!isLoading && data?.items.length === 0 && <tr><td colSpan={4} className="muted">No {status.toLowerCase()} payouts.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  )
}
