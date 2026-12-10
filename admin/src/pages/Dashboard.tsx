import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import type { Metrics } from '../lib/types'
import { PageHead, Stat, type Tone } from '../components/ui'
import { useMoney } from '../lib/money'

// FR-ADM-01 KPIs, served by GET /admin/metrics.
const KPIS: { key: keyof Metrics['kpis']; label: string; icon: string; tone: Tone; to: string }[] = [
  { key: 'registeredUsers', label: 'Registered users', icon: 'users', tone: 'blue', to: '/users' },
  { key: 'pendingKyc', label: 'Pending KYC', icon: 'shield', tone: 'orange', to: '/kyc' },
  { key: 'activeRequests', label: 'Active requests', icon: 'file', tone: 'violet', to: '/activity?status=OPEN' },
  { key: 'activeOrders', label: 'Active orders', icon: 'box', tone: 'blue', to: '/orders' },
  { key: 'paymentsToday', label: 'Payments today', icon: 'wallet', tone: 'green', to: '/payments' },
  { key: 'openDisputes', label: 'Open disputes', icon: 'scale', tone: 'red', to: '/disputes' },
  { key: 'unroutedRequests', label: 'Requests with no provider', icon: 'file', tone: 'orange', to: '/activity?status=OPEN' },
]

function OrdersChart({ data }: { data: Metrics['daily'] }) {
  if (!data.length) return <p className="muted">No orders yet.</p>
  const max = Math.max(1, ...data.map((d) => d.orders))
  const w = 480, h = 180, pad = 28
  const bw = (w - pad * 2) / data.length
  return (
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Orders per day, last 7 days" className="chart">
      {data.map((d, i) => {
        const bh = ((h - pad * 2) * d.orders) / max
        const x = pad + i * bw + bw * 0.2
        return (
          <g key={d.day}>
            <rect x={x} y={h - pad - bh} width={bw * 0.6} height={bh} rx={4} fill="var(--primary)" />
            <text x={x + bw * 0.3} y={h - pad - bh - 6} textAnchor="middle" className="chart-v">{d.orders}</text>
            <text x={x + bw * 0.3} y={h - 8} textAnchor="middle" className="chart-l">{d.day}</text>
          </g>
        )
      })}
    </svg>
  )
}

export default function Dashboard() {
  const { data, isLoading, error } = useQuery({ queryKey: ['metrics'], queryFn: () => api<Metrics>('/admin/metrics') })
  const money = useMoney()

  return (
    <>
      <PageHead title="Dashboard" lede="What needs attention across buyers, providers, orders and money." />
      {error && <p className="error" role="alert">Could not load metrics: {error.message}</p>}
      <div className="stats">
        {KPIS.map((k) => (
          <Stat key={k.key} label={k.label} value={isLoading || !data ? '—' : (data.kpis[k.key] ?? 0).toLocaleString()} icon={k.icon} tone={k.tone} to={k.to} />
        ))}
      </div>

      {data && (
        <div className="panels">
          <section className="card">
            <h3>Orders, last 7 days</h3>
            <OrdersChart data={data.daily} />
          </section>

          <section className="card">
            <h3>Value paid, last 7 days</h3>
            {(data.paidValue ?? []).length === 0 && <p className="muted">No payments in the last 7 days.</p>}
            <ul className="alerts">
              {(data.paidValue ?? []).map((p) => (
                <li key={p.currency} className="info"><span className="dot" aria-hidden /><span><strong>{money(p.totalMinor, p.currency)}</strong> from {p.orders} {p.orders === 1 ? 'order' : 'orders'}</span><span /></li>
              ))}
            </ul>
            <p className="muted">Kept per currency; amounts in different currencies are not added together.</p>
          </section>

          <section className="card">
            <h3>Alerts</h3>
            <ul className="alerts">
              {data.alerts.length === 0 && <li className="info"><span className="dot" aria-hidden /><span>No active alerts</span><span /></li>}
              {data.alerts.map((a) => (
                <li key={a.id} className={a.level}>
                  <span className="dot" aria-hidden />
                  <span>{a.text}</span>
                  <time>{a.at}</time>
                </li>
              ))}
            </ul>
          </section>

          <section className="card wide">
            <h3>KYC queue</h3>
            <table>
              <thead>
                <tr><th>Applicant</th><th>Role</th><th>Submitted</th><th>Waiting</th></tr>
              </thead>
              <tbody>
                {data.kyc.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}</td>
                    <td>{r.role}</td>
                    <td>{r.submitted}</td>
                    <td><span className={r.waitingHours > 24 ? 'pill late' : 'pill'}>{r.waitingHours}h</span></td>
                  </tr>
                ))}
              {data.kyc.length === 0 && <tr><td colSpan={4} className="muted">Queue is empty.</td></tr>}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </>
  )
}
