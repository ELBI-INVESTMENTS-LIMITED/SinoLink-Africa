import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

// Small shared pieces for the admin site: line icons, a statistic card, a navy highlight panel and a coloured chip.
// Colours come from the approved admin screens (navy, orange, tinted blues) and live in index.css.

const PATHS: Record<string, ReactNode> = {
  dashboard: <><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></>,
  shield: <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.5-3.5 3-5.5 6.5-5.5s6 2 6.5 5.5" /><circle cx="17" cy="9" r="2.5" /><path d="M17.5 14.5c2.5.3 4 2 4.5 5" /></>,
  box: <><path d="M21 8l-9-5-9 5v8l9 5 9-5z" /><path d="M3 8l9 5 9-5M12 13v8" /></>,
  wallet: <><path d="M3 7a2 2 0 0 1 2-2h13v4" /><rect x="3" y="7" width="18" height="13" rx="2" /><circle cx="16.5" cy="13.5" r="1.3" /></>,
  chat: <path d="M4 5h16v11H9l-5 4z" />,
  scale: <><path d="M12 3v18M6 21h12M5 7h14" /><path d="M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z" /></>,
  flag: <path d="M5 21V4M5 4h11l-2 4 2 4H5" />,
  tag: <><path d="M3 12V4h8l10 10-8 8z" /><circle cx="7.5" cy="8.5" r="1.2" /></>,
  database: <><ellipse cx="12" cy="6" rx="8" ry="3" /><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" /></>,
  sliders: <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4" />,
  chart: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  history: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></>,
  file: <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6M8 14h8M8 18h5" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  lock: <><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  check: <><circle cx="12" cy="12" r="9" /><path d="M8 12.5l3 3 5-6" /></>,
  alert: <><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18h0" /></>,
  swap: <path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />,
}

export function Icon({ name, size = 20 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name] ?? PATHS.file}
    </svg>
  )
}

export type Tone = 'blue' | 'orange' | 'green' | 'red' | 'violet'

// A statistic: small label, big figure, a hint line, and a coloured icon tile.
// With `to`, the whole card is a link to the page that holds the detail behind the figure.
export function Stat({ label, value, hint, icon, tone = 'blue', to }: { label: string; value: ReactNode; hint?: ReactNode; icon: string; tone?: Tone; to?: string }) {
  const inner = (
    <>
      <div>
        <div className="stat-l">{label}</div>
        <div className="stat-v">{value}</div>
        {hint && <div className="stat-h">{hint}</div>}
      </div>
      <span className={`tile ${tone}`}><Icon name={icon} size={22} /></span>
    </>
  )
  return to ? <Link to={to} className={`stat stat-link tone-${tone}`}>{inner}</Link> : <div className={`stat tone-${tone}`}>{inner}</div>
}

// The navy panel for the figure or promise that matters most on a page.
export function Hero({ icon, title, children, aside }: { icon: string; title: ReactNode; children?: ReactNode; aside?: ReactNode }) {
  return (
    <section className="hero">
      <span className="tile orange"><Icon name={icon} size={26} /></span>
      <div className="hero-body">
        <h3>{title}</h3>
        {children && <p>{children}</p>}
      </div>
      {aside && <div className="hero-aside">{aside}</div>}
    </section>
  )
}

export function PageHead({ title, lede, actions }: { title: string; lede?: string; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h2>{title}</h2>
        {lede && <p className="lede">{lede}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  )
}

export function Chip({ tone = 'blue', children }: { tone?: Tone | 'mute'; children: ReactNode }) {
  return <span className={`chip ${tone}`}>{children}</span>
}
