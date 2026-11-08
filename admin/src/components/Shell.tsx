import { NavLink, Navigate, Outlet, useLocation } from 'react-router-dom'
import Topbar from './Topbar'
import { useAuth } from '../lib/auth'

// Nav entries per FR-ADM / SRS §4.1. `roles` limits visibility; the server still enforces access.
const NAV = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/kyc', label: 'KYC queue', roles: ['ADMIN_SUPER', 'ADMIN_COMPLIANCE'] },
  { to: '/users', label: 'Users', roles: ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_COMPLIANCE', 'ADMIN_ANALYST'] },
  { to: '/agents', label: 'Agents', roles: ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_COMPLIANCE', 'ADMIN_ANALYST'] },
  { to: '/orders', label: 'Orders', roles: ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE', 'ADMIN_ANALYST'] },
  { to: '/payments', label: 'Payouts', roles: ['ADMIN_SUPER', 'ADMIN_FINANCE'] },
  { to: '/disputes', label: 'Disputes', roles: ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE'] },
  { to: '/message-reports', label: 'Message reports', roles: ['ADMIN_SUPER', 'ADMIN_SUPPORT'] },
  { to: '/listings', label: 'Listings', roles: ['ADMIN_SUPER', 'ADMIN_SUPPORT'] },
  { to: '/master', label: 'Master data' },
  { to: '/config', label: 'Configuration', roles: ['ADMIN_SUPER'] },
  { to: '/reports', label: 'Reports' },
  { to: '/audit', label: 'Audit trail', roles: ['ADMIN_SUPER', 'ADMIN_COMPLIANCE'] },
]

export default function Shell() {
  const { role } = useAuth()
  const { pathname } = useLocation()
  if (!role) return <Navigate to="/login" replace />
  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Main">
        <h1><img src="/logo.png" alt="SinoLink Africa" /></h1>
        {NAV.filter((n) => !n.roles || n.roles.includes(role)).map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end}>{n.label}</NavLink>
        ))}
      </nav>
      <div className="content">
        <Topbar title={NAV.find((n) => (n.end ? pathname === n.to : pathname.startsWith(n.to)))?.label ?? (pathname === '/settings' ? 'Account settings' : 'Console')} />
        <main className="main"><Outlet /></main>
      </div>
    </div>
  )
}
