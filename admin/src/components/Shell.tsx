import { NavLink, Navigate, Outlet, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import Topbar from './Topbar'
import { Icon } from './ui'
import { useAuth } from '../lib/auth'
import { api } from '../lib/api'
import type { Metrics } from '../lib/types'

// Nav entries per FR-ADM / SRS §4.1. `roles` limits visibility; the server still enforces access.
const NAV: { to: string; label: string; icon: string; end?: boolean; roles?: string[]; badge?: 'pendingKyc' | 'openDisputes' }[] = [
  { to: '/', label: 'Dashboard', icon: 'dashboard', end: true },
  { to: '/kyc', label: 'KYC queue', icon: 'shield', roles: ['ADMIN_SUPER', 'ADMIN_COMPLIANCE'], badge: 'pendingKyc' },
  { to: '/users', label: 'Users', icon: 'users', roles: ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_COMPLIANCE', 'ADMIN_ANALYST'] },
  { to: '/orders', label: 'Orders', icon: 'box', roles: ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE', 'ADMIN_ANALYST'] },
  { to: '/activity', label: 'Activity', icon: 'history', roles: ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_ANALYST'] },
  { to: '/payments', label: 'Payouts', icon: 'wallet', roles: ['ADMIN_SUPER', 'ADMIN_FINANCE'] },
  { to: '/exceptions', label: 'Exceptions', icon: 'alert', roles: ['ADMIN_SUPER', 'ADMIN_FINANCE'] },
  { to: '/disputes', label: 'Disputes', icon: 'scale', roles: ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE'], badge: 'openDisputes' },
  { to: '/reviews', label: 'Reviews', icon: 'flag', roles: ['ADMIN_SUPER', 'ADMIN_SUPPORT'] },
  { to: '/message-reports', label: 'Message reports', icon: 'flag', roles: ['ADMIN_SUPER', 'ADMIN_SUPPORT'] },
  { to: '/listings', label: 'Listings', icon: 'tag', roles: ['ADMIN_SUPER', 'ADMIN_SUPPORT'] },
  { to: '/master', label: 'Master data', icon: 'database' },
  { to: '/messages', label: 'Messages', icon: 'chat', roles: ['ADMIN_SUPER'] },
  { to: '/config', label: 'Configuration', icon: 'sliders', roles: ['ADMIN_SUPER'] },
  { to: '/reports', label: 'Reports', icon: 'chart' },
  { to: '/audit', label: 'Audit trail', icon: 'history', roles: ['ADMIN_SUPER', 'ADMIN_COMPLIANCE'] },
]

export default function Shell() {
  const { role } = useAuth()
  const { pathname } = useLocation()
  const metrics = useQuery({ queryKey: ['metrics'], queryFn: () => api<Metrics>('/admin/metrics'), refetchInterval: 60_000, enabled: !!role })
  if (!role) return <Navigate to="/login" replace />
  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Main">
        <h1><img src="/logo.png" alt="SinoLink Africa" /></h1>
        {NAV.filter((n) => !n.roles || n.roles.includes(role)).map((n) => {
          const count = n.badge ? metrics.data?.kpis[n.badge] ?? 0 : 0
          return (
            <NavLink key={n.to} to={n.to} end={n.end}>
              <Icon name={n.icon} size={19} />
              <span className="nav-label">{n.label}</span>
              {count > 0 && <span className="nav-badge">{count > 99 ? '99+' : count}</span>}
            </NavLink>
          )
        })}
      </nav>
      <div className="content">
        <Topbar title={NAV.find((n) => (n.end ? pathname === n.to : pathname.startsWith(n.to)))?.label ?? (pathname === '/settings' ? 'Account settings' : 'Admin')} />
        <main className="main"><Outlet /></main>
      </div>
    </div>
  )
}
