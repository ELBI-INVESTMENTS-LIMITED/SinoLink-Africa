import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { api, download } from '../lib/api'

interface ReportInfo { id: string; title: string; description: string; dated: boolean }
interface Column { key: string; label: string; type: 'text' | 'int' | 'money' | 'date' }
interface Result {
  title: string; generatedAt: string; period: { from: string; to: string } | null
  columns: Column[]; rows: Record<string, string | number | null>[]; note?: string; truncated?: boolean
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10)
const PREVIEW_ROWS = 200

export default function Reports() {
  const { id: selected } = useParams() // /reports/:id opens one report; /reports lists them
  const [from, setFrom] = useState(isoDay(new Date(Date.now() - 29 * 86_400_000)))
  const [to, setTo] = useState(isoDay(new Date()))
  const { data: list, error: listError } = useQuery({ queryKey: ['reports'], queryFn: () => api<ReportInfo[]>('/admin/reports') })
  const current = list?.find((r) => r.id === selected)
  const qs = (format?: string) => {
    const p = new URLSearchParams()
    if (current?.dated) { p.set('from', from); p.set('to', to) }
    if (format) p.set('format', format)
    const s = p.toString()
    return s ? `?${s}` : ''
  }

  const run = useMutation({ mutationFn: () => api<Result>(`/admin/reports/${selected}${qs()}`) })
  const save = useMutation({ mutationFn: (format: string) => download(`/admin/reports/${selected}${qs(format)}`) })
  const result = run.data
  useEffect(() => { run.reset() }, [selected]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <h2>Reports</h2>
      {listError && <p className="error" role="alert">{listError.message}</p>}
      {!selected && (
        <div className="panels">
          {list?.map((r) => (
            <Link key={r.id} to={`/reports/${r.id}`} className="card report-card">
              <strong>{r.title}</strong>
              <span className="muted">{r.description}</span>
            </Link>
          ))}
          {list?.length === 0 && <p className="muted">Your role has no reports.</p>}
        </div>
      )}
      {selected && list && !current && <p role="alert" className="error">That report does not exist, or your role cannot open it. <Link to="/reports">Back to all reports</Link></p>}

      {current && (
        <section className="card">
          <p style={{ margin: 0 }}><Link to="/reports">← All reports</Link></p>
          <h3>{current.title}</h3>
          <p className="muted">{current.description}</p>
          <form className="report-form" onSubmit={(e) => { e.preventDefault(); run.mutate() }}>
            {current.dated && (
              <>
                <div className="field"><label htmlFor="rf">From</label><input id="rf" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} required /></div>
                <div className="field"><label htmlFor="rt">To</label><input id="rt" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required /></div>
              </>
            )}
            <button className="btn" disabled={run.isPending}>{run.isPending ? 'Running…' : 'Run report'}</button>
            {(['csv', 'xlsx', 'pdf'] as const).map((f) => (
              <button type="button" key={f} className="btn ghost" disabled={save.isPending} onClick={() => save.mutate(f)}>Download {f.toUpperCase()}</button>
            ))}
          </form>
          {(run.error || save.error) && <p className="error" role="alert">{(run.error ?? save.error)?.message}</p>}
          <p className="muted">Downloads are recorded in the audit trail.</p>

          {result && (
            <>
              {result.note && <p role="status"><span className={result.truncated ? 'pill warn' : 'pill'}>{result.note}</span></p>}
              <p className="muted">{result.rows.length} rows{result.period ? ` · ${result.period.from} to ${result.period.to}` : ''}{result.rows.length > PREVIEW_ROWS ? ` · showing the first ${PREVIEW_ROWS}; download for everything` : ''}</p>
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead><tr>{result.columns.map((c) => <th key={c.key} style={c.type === 'money' || c.type === 'int' ? { textAlign: 'right' } : undefined}>{c.label}</th>)}</tr></thead>
                  <tbody>
                    {result.rows.slice(0, PREVIEW_ROWS).map((row, i) => (
                      <tr key={i}>{result.columns.map((c) => <td key={c.key} style={c.type === 'money' || c.type === 'int' ? { textAlign: 'right' } : undefined}>{row[c.key] ?? ''}</td>)}</tr>
                    ))}
                    {result.rows.length === 0 && <tr><td colSpan={result.columns.length} className="muted">No data for this period.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </>
  )
}
