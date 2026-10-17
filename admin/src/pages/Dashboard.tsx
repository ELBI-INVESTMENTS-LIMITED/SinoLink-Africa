// FR-ADM-01 KPIs. Values are wired to GET /admin/metrics once that endpoint exists.
const KPIS = ['Registered users', 'Pending KYC', 'Active requests', 'Active orders', 'Payments today', 'Open disputes']

export default function Dashboard() {
  return (
    <>
      <h2>Dashboard</h2>
      <div className="grid">
        {KPIS.map((k) => (
          <div key={k} className="card kpi">
            <div className="v">—</div>
            <div className="l">{k}</div>
          </div>
        ))}
      </div>
    </>
  )
}
