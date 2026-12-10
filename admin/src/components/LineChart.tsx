import { useId, useState, type KeyboardEvent } from 'react'

export interface Series { key: string; label: string; color: string; dashed?: boolean }
export interface Point { day: string; [key: string]: string | number }

const W = 720, H = 280, L = 40, R = 30, T = 16, B = 34
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const label = (d: string) => { const [m, day] = d.split('-'); return `${MONTHS[Number(m) - 1] ?? m} ${Number(day)}` }

// A rounded upper bound with whole-number steps, so the axis never shows 0.5 orders.
function niceMax(v: number): { max: number; step: number } {
  if (v <= 4) return { max: 4, step: 1 }
  const raw = v / 4
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw
  return { max: step * 4, step }
}

/** A real line chart: gridlines, labelled axes, a crosshair with a tooltip on hover or arrow keys, and a table view. */
export default function LineChart({ title, data, series, unit }: { title: string; data: Point[]; series: Series[]; unit: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const id = useId()
  const peak = Math.max(0, ...data.flatMap((d) => series.map((s) => Number(d[s.key]) || 0)))
  const { max, step } = niceMax(peak)
  const x = (i: number) => L + (data.length <= 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (data.length - 1))
  const y = (v: number) => T + (H - T - B) * (1 - v / max)
  const ticks = Array.from({ length: max / step + 1 }, (_, i) => i * step)
  const path = (k: string) => data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(Number(d[k]) || 0).toFixed(1)}`).join(' ')
  const first = series[0]
  const area = data.length ? `${path(first.key)} L${x(data.length - 1).toFixed(1)} ${y(0)} L${x(0).toFixed(1)} ${y(0)} Z` : ''
  const total = (k: string) => data.reduce((n, d) => n + (Number(d[k]) || 0), 0)
  const empty = peak === 0

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); setHover((h) => Math.min(data.length - 1, (h ?? -1) + 1)) }
    if (e.key === 'ArrowLeft') { e.preventDefault(); setHover((h) => Math.max(0, (h ?? data.length) - 1)) }
    if (e.key === 'Escape') setHover(null)
  }
  const summary = `${title}. ${series.map((s) => `${s.label}: ${total(s.key)} in total`).join('; ')}. Use the arrow keys to read each day.`

  return (
    <div className="linechart">
      <div className="lc-head">
        <ul className="lc-legend" aria-label="Legend">
          {series.map((s) => (
            <li key={s.key}>
              <svg width="26" height="10" aria-hidden="true"><line x1="1" y1="5" x2="25" y2="5" stroke={s.color} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={s.dashed ? '5 4' : undefined} /></svg>
              {s.label} <strong>{total(s.key)}</strong>
            </li>
          ))}
        </ul>
        <button type="button" className="btn ghost lc-toggle" onClick={() => setTable((t) => !t)} aria-pressed={table}>{table ? 'Show chart' : 'Show as table'}</button>
      </div>

      {table ? (
        <table className="lc-table">
          <caption className="sr-only">{title}</caption>
          <thead><tr><th>Day</th>{series.map((s) => <th key={s.key} style={{ textAlign: 'right' }}>{s.label}</th>)}</tr></thead>
          <tbody>{data.map((d) => <tr key={d.day}><td>{label(d.day)}</td>{series.map((s) => <td key={s.key} style={{ textAlign: 'right' }}>{d[s.key]}</td>)}</tr>)}</tbody>
        </table>
      ) : (
        <div className="lc-wrap" tabIndex={0} role="group" aria-label={summary} onKeyDown={onKey} onBlur={() => setHover(null)} onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} className="lc-svg" role="img" aria-hidden="true">
            <defs>
              <linearGradient id={`${id}-fill`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor={first.color} stopOpacity="0.16" />
                <stop offset="1" stopColor={first.color} stopOpacity="0" />
              </linearGradient>
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className={t === 0 ? 'lc-axis' : 'lc-grid'} />
                <text x={L - 8} y={y(t) + 4} textAnchor="end" className="lc-tick">{t}</text>
              </g>
            ))}
            {data.map((d, i) => <text key={d.day} x={x(i)} y={H - 10} textAnchor="middle" className="lc-tick">{label(d.day)}</text>)}
            {!empty && <path d={area} fill={`url(#${id}-fill)`} />}
            {series.map((s) => (
              <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={s.dashed ? '6 5' : undefined} />
            ))}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="lc-cross" />}
            {series.map((s) => data.map((d, i) => (
              <circle key={`${s.key}${i}`} cx={x(i)} cy={y(Number(d[s.key]) || 0)} r={hover === i ? 6 : 3.5} fill={s.color} stroke="#fff" strokeWidth="2" />
            )))}
            {data.map((d, i) => {
              const w = (W - L - R) / Math.max(1, data.length - 1)
              return <rect key={d.day} x={x(i) - w / 2} y={T} width={w} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} onMouseMove={() => setHover(i)} />
            })}
            {empty && <text x={(W + L) / 2} y={(H - B) / 2 + 6} textAnchor="middle" className="lc-empty">No {unit} in this period yet</text>}
          </svg>
          {hover !== null && data[hover] && (
            <div className="lc-tip" role="status" style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover > data.length / 2 ? '-105%' : '5%'})` }}>
              <strong>{label(data[hover].day)}</strong>
              {series.map((s) => (
                <span key={s.key}><i style={{ background: s.color }} aria-hidden="true" />{s.label}: <b>{data[hover][s.key]}</b></span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
