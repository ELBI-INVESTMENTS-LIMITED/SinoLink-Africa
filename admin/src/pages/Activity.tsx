import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import { Chip, PageHead } from '../components/ui'
import { AiAssist } from '../components/AiAssist'

type Tab = 'requests' | 'quotations' | 'shipments'
type Row = Record<string, string | number | null>

const COLUMNS: Record<Tab, { key: string; label: string }[]> = {
  requests: [{ key: 'title', label: 'Request' }, { key: 'buyer', label: 'Buyer' }, { key: 'quantity', label: 'Qty' }, { key: 'destinationCountry', label: 'To' }, { key: 'providers', label: 'Sent to' }, { key: 'quotations', label: 'Quotes' }, { key: 'status', label: 'Status' }, { key: 'createdAt', label: 'Created' }],
  quotations: [{ key: 'requestTitle', label: 'Request' }, { key: 'provider', label: 'Provider' }, { key: 'currentVersion', label: 'Version' }, { key: 'status', label: 'Status' }, { key: 'createdAt', label: 'Created' }],
  shipments: [{ key: 'orderReference', label: 'Order' }, { key: 'carrier', label: 'Carrier' }, { key: 'mode', label: 'Mode' }, { key: 'trackingRef', label: 'Tracking' }, { key: 'partner', label: 'Logistics partner' }, { key: 'status', label: 'Status' }, { key: 'eta', label: 'ETA' }],
}

// FR-ADM-03: read-only monitoring of requests, quotations and shipments. Names only, no contact details.
export default function Activity() {
  const [tab, setTab] = useState<Tab>('requests')
  const [params] = useSearchParams()
  const [status, setStatus] = useState((params.get('status') ?? '').toUpperCase()) // the dashboard cards link here with ?status=OPEN
  const [picked, setPicked] = useState<string | null>(null)
  const { data, error, isLoading } = useQuery({ queryKey: ['activity', tab, status], queryFn: () => api<{ items: Row[] }>(`/admin/${tab}?limit=50${status ? `&status=${status}` : ''}`) })
  const items = data?.items ?? []
  const cell = (r: Row, k: string) => {
    const v = r[k]
    if (k === 'providers' && r.noProvider) return <Chip tone="orange">No provider</Chip>
    if (v === null || v === undefined || v === '') return '—'
    if (k === 'providers') return `${v} providers`
    if (k === 'status') return <Chip tone="blue">{String(v).replace(/_/g, ' ').toLowerCase()}</Chip>
    if (k === 'createdAt' || k === 'eta') return String(v).slice(0, 10)
    return String(v)
  }
  return (
    <>
      <PageHead title="Activity" lede="Requests, quotations and shipments across the platform. Read only." />
      <div className="tabs-row">
        {(['requests', 'quotations', 'shipments'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'chip-btn on' : 'chip-btn'} onClick={() => { setTab(t); setStatus(''); setPicked(null) }}>{t[0].toUpperCase() + t.slice(1)}</button>
        ))}
        <input aria-label="Filter by status" placeholder="Status, e.g. OPEN" value={status} onChange={(e) => setStatus(e.target.value.toUpperCase())} style={{ maxWidth: 200 }} />
      </div>
      {error && <p className="error" role="alert">{error.message}</p>}
      <div className="card">
        <table>
          <thead><tr>{COLUMNS[tab].map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
          <tbody>
            {items.map((r) => <tr key={String(r.id)} className={tab === 'requests' ? 'row' : undefined} onClick={() => tab === 'requests' && setPicked(String(r.id))}>{COLUMNS[tab].map((c) => <td key={c.key}>{cell(r, c.key)}</td>)}</tr>)}
          </tbody>
        </table>
        {!isLoading && items.length === 0 && <p className="empty">Nothing found.</p>}
      </div>
      {tab === 'requests' && picked && (
        <AiAssist key={picked} title="Category suggestion" hint="Suggests categories from the words of the selected request. A hint only." button="Suggest categories" endpoint={`/admin/ai/request-category/${picked}`} entityType="SourcingRequest" entityId={picked} />
      )}
      {tab === 'requests' && !picked && items.length > 0 && <p className="muted">Select a request to get a category suggestion.</p>}
    </>
  )
}
