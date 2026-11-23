import { useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useMoney } from '../lib/money'

interface Row { id: string; reference?: string | null; status: string; requestTitle: string | null; buyer: string | null; provider: string | null; buyerCurrency: string; buyerTotalMinor: string; createdAt: string }
interface Page<T> { items: T[]; next_cursor: string | null }
interface Detail extends Row {
  currency: string; totalMinor: string; feeMinor: string; releasedMinor: string; escrowFrozen: boolean
  paidAt: string | null; deliveredAt: string | null; completedAt: string | null; shipToCountry: string | null
  history: { id: string; fromState: string | null; toState: string; note: string | null; createdAt: string }[]
  shipment: null | {
    carrier: string | null; mode: string | null; trackingRef: string | null; status: string; etd: string | null; eta: string | null
    events: { id: string; status: string; note: string | null; createdAt: string }[]
  }
  disputes: { id: string; status: string; reason: string; createdAt: string }[]
  payments: { id: string; status: string; amountMinor: string; currency: string; createdAt: string }[]
}

const STATUSES = ['AWAITING_PAYMENT', 'PAID', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'DISPUTED', 'CANCELLED', 'REFUNDED']
const label = (s: string) => s.replace(/_/g, ' ').toLowerCase()
const when = (s: string) => new Date(s).toLocaleString()

function StatusPill({ status }: { status: string }) {
  const cls = status === 'COMPLETED' || status === 'DELIVERED' ? 'pill' : status === 'DISPUTED' || status === 'CANCELLED' || status === 'REFUNDED' ? 'pill late' : 'pill warn'
  return <span className={cls}>{label(status)}</span>
}

function Panel({ id, onClose }: { id: string; onClose: () => void }) {
  const money = useMoney()
  const { data, error } = useQuery({ queryKey: ['order', id], queryFn: () => api<Detail>(`/admin/orders/${id}`) })
  return (
    <aside className="card panel" aria-label="Order details">
      <button className="btn ghost" onClick={onClose}>Close</button>
      {error && <p className="error" role="alert">{error.message}</p>}
      {data && (
        <>
          <h3>{data.requestTitle ?? 'Order'}</h3>
          <p><StatusPill status={data.status} /> {data.escrowFrozen && <span className="pill warn">escrow frozen</span>}</p>
          <p className="muted">Buyer {data.buyer} · Provider {data.provider}{data.shipToCountry ? ` · ships to ${data.shipToCountry}` : ''}</p>
          <p>
            Total {money(data.buyerTotalMinor, data.buyerCurrency)} · released {money(data.releasedMinor, data.buyerCurrency)}
            {data.currency !== data.buyerCurrency && <span className="muted"> (quoted {money(data.totalMinor, data.currency)})</span>}
          </p>
          <p className="muted">Created {when(data.createdAt)}{data.paidAt && ` · paid ${when(data.paidAt)}`}{data.deliveredAt && ` · delivered ${when(data.deliveredAt)}`}{data.completedAt && ` · completed ${when(data.completedAt)}`}</p>

          <h4>Status history</h4>
          <ul className="plain">
            {data.history.map((h) => <li key={h.id}>{h.fromState ? `${label(h.fromState)} → ` : ''}{label(h.toState)}{h.note ? ` · ${h.note}` : ''}<time>{when(h.createdAt)}</time></li>)}
          </ul>

          <h4>Shipment</h4>
          {!data.shipment ? <p className="muted">Not shipped yet.</p> : (
            <>
              <p>{[data.shipment.carrier, data.shipment.mode && label(data.shipment.mode), data.shipment.trackingRef].filter(Boolean).join(' · ') || 'No carrier details'} <StatusPill status={data.shipment.status} /></p>
              {(data.shipment.etd || data.shipment.eta) && <p className="muted">{data.shipment.etd && `Departs ${data.shipment.etd.slice(0, 10)}`}{data.shipment.etd && data.shipment.eta && ' · '}{data.shipment.eta && `Arrives ${data.shipment.eta.slice(0, 10)}`}</p>}
              <ul className="plain">
                {data.shipment.events.map((e) => <li key={e.id}>{label(e.status)}{e.note ? ` · ${e.note}` : ''}<time>{when(e.createdAt)}</time></li>)}
              </ul>
            </>
          )}

          <h4>Payments</h4>
          {data.payments.length === 0 ? <p className="muted">None.</p> : (
            <ul className="plain">{data.payments.map((p) => <li key={p.id}>{money(p.amountMinor, p.currency)} · {label(p.status)}<time>{when(p.createdAt)}</time></li>)}</ul>
          )}

          <h4>Disputes</h4>
          {data.disputes.length === 0 ? <p className="muted">None.</p> : (
            <ul className="plain">{data.disputes.map((d) => <li key={d.id}>{label(d.status)} · {d.reason}<time>{when(d.createdAt)}</time></li>)}</ul>
          )}
        </>
      )}
    </aside>
  )
}

export default function Orders() {
  const money = useMoney()
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState<string | null>(null)

  const list = useInfiniteQuery({
    queryKey: ['orders', term, status],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '20' })
      if (term) p.set('q', term)
      if (status) p.set('status', status)
      if (pageParam) p.set('cursor', pageParam)
      return api<Page<Row>>(`/admin/orders?${p}`)
    },
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  })
  const rows = list.data?.pages.flatMap((p) => p.items) ?? []

  return (
    <>
      <div className="head"><h2>Orders</h2></div>
      <form className="filters" onSubmit={(e) => { e.preventDefault(); setTerm(q.trim()) }} role="search">
        <input aria-label="Search by order number" placeholder="Order number" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
        <button className="btn">Search</button>
      </form>
      <div className={selected ? 'split' : ''}>
        <section className="card">
          {list.error && <p className="error" role="alert">{list.error.message}</p>}
          <table>
            <thead><tr><th>Order</th><th>Buyer</th><th>Provider</th><th>Total</th><th>Status</th><th>Created</th></tr></thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id} className="row" onClick={() => setSelected(o.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSelected(o.id)}>
                  <td>{o.requestTitle ?? o.id.slice(0, 8)}{o.reference && <><br /><span className="muted">{o.reference}</span></>}</td><td>{o.buyer}</td><td>{o.provider}</td>
                  <td>{money(o.buyerTotalMinor, o.buyerCurrency)}</td><td><StatusPill status={o.status} /></td><td>{new Date(o.createdAt).toLocaleDateString()}</td>
                </tr>
              ))}
              {!list.isLoading && rows.length === 0 && <tr><td colSpan={6} className="muted">No orders match.</td></tr>}
            </tbody>
          </table>
          {list.hasNextPage && <button className="btn ghost" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</button>}
        </section>
        {selected && <Panel key={selected} id={selected} onClose={() => setSelected(null)} />}
      </div>
    </>
  )
}
