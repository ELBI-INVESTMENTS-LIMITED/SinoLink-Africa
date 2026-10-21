import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { roleName } from '../lib/roles'
import type { Metrics, Profile } from '../lib/types'


// A button plus a popover that closes on outside click, Escape, and route changes.
function Popover({ icon, name, badge, children }: { icon: ReactNode; name: string; badge?: number; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  return (
    <div className="pop" ref={ref}>
      <button className="icon-btn" aria-haspopup="true" aria-expanded={open} aria-label={badge ? `${name} (${badge} new)` : name} onClick={() => setOpen((v) => !v)}>
        {icon}
        {!!badge && <span className="badge" aria-hidden="true">{badge > 9 ? '9+' : badge}</span>}
      </button>
      {open && <div className="pop-menu">{children(() => setOpen(false))}</div>}
    </div>
  )
}

const Svg = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)
const BellIcon = () => <Svg><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></Svg>
const GearIcon = () => <Svg><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></Svg>

function Notifications() {
  // Operational alerts (FR-ADM-08) come with the dashboard metrics; there is no separate notification feed yet.
  const { data } = useQuery({ queryKey: ['metrics'], queryFn: () => api<Metrics>('/admin/metrics'), refetchInterval: 60_000 })
  const alerts = data?.alerts ?? []
  const urgent = alerts.filter((a) => a.level !== 'info').length
  const when = (at: string) => (Number.isNaN(Date.parse(at)) ? at : new Date(at).toLocaleString([], { hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric' }))

  return (
    <Popover icon={<BellIcon />} name="Notifications" badge={urgent}>
      {(close) => (
        <>
          <div className="pop-head">Notifications</div>
          {alerts.length === 0 ? (
            <p className="pop-empty">You're all caught up.</p>
          ) : (
            <ul className="alerts pop-list">
              {alerts.map((a) => (
                <li key={a.id} className={a.level}>
                  <span className="dot" aria-hidden />
                  <span>{a.text}</span>
                  <time>{when(a.at)}</time>
                </li>
              ))}
            </ul>
          )}
          <Link className="pop-item" to="/" onClick={close}>Open dashboard</Link>
        </>
      )}
    </Popover>
  )
}

function ProfileMenu() {
  const { logout } = useAuth()
  const nav = useNavigate()
  const { data } = useQuery({ queryKey: ['me'], queryFn: () => api<Profile>('/auth/me'), staleTime: 5 * 60_000 })
  const email = data?.email ?? ''
  const initial = (email || '?').charAt(0).toUpperCase()

  return (
    <Popover icon={<span className="avatar" aria-hidden="true">{initial}</span>} name="Account menu">
      {(close) => (
        <>
          <div className="pop-head">
            <strong>{email || 'Loading…'}</strong>
            <span className="muted">{data ? roleName(data.role) : ''}</span>
          </div>
          <Link className="pop-item" to="/settings" onClick={close}>Account settings</Link>
          <button className="pop-item" onClick={async () => { close(); await logout(); nav('/login', { replace: true }) }}>Sign out</button>
        </>
      )}
    </Popover>
  )
}

export default function Topbar({ title }: { title: string }) {
  const { role } = useAuth()
  return (
    <header className="topbar">
      <p className="crumb">Console <span aria-hidden="true">/</span> <strong>{title}</strong></p>
      <div className="topbar-actions">
        <Notifications />
        {role === 'ADMIN_SUPER' ? (
          <Link className="icon-btn" to="/config" aria-label="Platform settings" title="Platform settings"><GearIcon /></Link>
        ) : (
          <Link className="icon-btn" to="/settings" aria-label="Account settings" title="Account settings"><GearIcon /></Link>
        )}
        <ProfileMenu />
      </div>
    </header>
  )
}
