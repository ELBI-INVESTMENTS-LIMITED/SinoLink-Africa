import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import type { Metrics } from '../lib/types'
import { PageHead, Stat, type Tone } from '../components/ui'
import { useMoney } from '../lib/money'
import LineChart from '../components/LineChart'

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

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening' }

export default function Dashboard() {
  const { data, isLoading, error } = useQuery({ queryKey: ['metrics'], queryFn: () => api<Metrics>('/admin/metrics') })
  const money = useMoney()

  return (
    <>
      <section className="dash-banner" aria-label="Summary">
        <div>
          <p className="dash-hello">{greeting()}</p>
          <h2>Dashboard</h2>
          <p className="dash-sub">What needs attention across buyers, providers, orders and money.</p>
        </div>
        {data && (
          <ul className="dash-chips">
            <li><strong>{data.kpis.pendingKyc ?? 0}</strong> KYC waiting</li>
            <li><strong>{data.kpis.openDisputes ?? 0}</strong> open disputes</li>
            <li><strong>{data.alerts.length}</strong> {data.alerts.length === 1 ? 'alert' : 'alerts'}</li>
          </ul>
        )}
      </section>
      {error && <p className="error" role="alert">Could not load metrics: {error.message}</p>}
      <div className="stats colorful">
        {KPIS.map((k) => (
          <Stat key={k.key} label={k.label} value={isLoading || !data ? '—' : (data.kpis[k.key] ?? 0).toLocaleString()} icon={k.icon} tone={k.tone} to={k.to} />
        ))}
      </div>

      {data && (
        <div className="dash-grid">
          <section className="card dash-chart c-blue">
            <h3>Orders, last 7 days</h3>
            <p className="muted" style={{ margin: '0 0 8px' }}>Orders placed and orders paid each day.</p>
            <LineChart
              title="Orders, last 7 days"
              unit="orders"
              data={data.daily.map((d) => ({ ...d, paid: d.paid ?? 0 }))}
              series={[
                { key: 'orders', label: 'Placed', color: 'var(--primary)' },
                { key: 'paid', label: 'Paid', color: 'var(--green)', dashed: true },
              ]}
            />
          </section>

          <div className="dash-side">
            <section className="card c-green">
              <h3>Value paid, last 7 days</h3>
              {(data.paidValue ?? []).length === 0 && <p className="muted">No payments in the last 7 days.</p>}
              <ul className="paidlist">
                {(data.paidValue ?? []).map((p) => (
                  <li key={p.currency}><strong>{money(p.totalMinor, p.currency)}</strong><span className="muted">{p.orders} {p.orders === 1 ? 'order' : 'orders'}</span></li>
                ))}
              </ul>
              {(data.paidValue ?? []).length > 1 && <p className="muted" style={{ marginBottom: 0 }}>Kept per currency; currencies are not added together.</p>}
            </section>

            <section className={`card ${data.alerts.some((a) => a.level === 'error') ? 'c-red' : data.alerts.length ? 'c-orange' : 'c-green'}`}>
              <h3>Needs attention</h3>
              <ul className="alerts">
                {data.alerts.length === 0 && <li className="info"><span className="dot" aria-hidden /><span>Nothing needs attention</span><span /></li>}
                {data.alerts.map((a) => (
                  <li key={a.id} className={a.level}>
                    <span className="dot" aria-hidden />
                    <span>{a.text}</span>
                    <time>{new Date(a.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <section className="card dash-wide table-card c-violet">
            <h3 style={{ padding: '4px 4px 0' }}>KYC queue</h3>
            <table>
              <thead>
                <tr><th>Applicant</th><th>Role</th><th>Submitted</th><th>Waiting</th></tr>
              </thead>
              <tbody>
                {data.kyc.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}</td>
                    <td>{r.role.replace(/_/g, ' ').toLowerCase()}</td>
                    <td>{r.submitted ? new Date(r.submitted).toLocaleString() : ''}</td>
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
