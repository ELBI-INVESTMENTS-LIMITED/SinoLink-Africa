import { createContext, useContext, useState, type ReactNode } from 'react'
import { api, tokenStore, type Tokens } from './api'
import { DEMO_TOKEN } from './demo'

export const ADMIN_ROLES = ['ADMIN_SUPER', 'ADMIN_SUPPORT', 'ADMIN_FINANCE', 'ADMIN_COMPLIANCE', 'ADMIN_ANALYST']

export type MfaStep = { step: 'setup' | 'verify'; mfaToken: string }

interface AuthState {
  role: string | null
  login(identifier: string, password: string): Promise<MfaStep | null>
  mfaSetup(mfaToken: string): Promise<{ secret: string; otpauthUri: string }>
  mfaComplete(step: MfaStep, code: string): Promise<void>
  logout(): Promise<void>
  enterDemo(): void
}

const Ctx = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [role, setRole] = useState<string | null>(tokenStore.get()?.role ?? null)

  const value: AuthState = {
    role,
    async login(identifier, password) {
      const t = await api<Tokens & { mfaRequired?: boolean; mfaSetupRequired?: boolean; mfaToken?: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password, device: 'admin-web' }),
      })
      // Administrators always continue to MFA before they get tokens (FR-AUTH-07).
      if (t.mfaToken) return { step: t.mfaSetupRequired ? 'setup' : 'verify', mfaToken: t.mfaToken }
      // Non-admin accounts must never get a dashboard session (FR-AUTH-08).
      if (!ADMIN_ROLES.includes(t.role)) {
        await api('/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${t.accessToken}` } }).catch(() => {})
        throw new Error('This account does not have administrator access')
      }
      tokenStore.set(t)
      setRole(t.role)
      return null
    },
    mfaSetup: (mfaToken) => api('/auth/mfa/setup', { method: 'POST', body: JSON.stringify({ mfaToken }) }),
    async mfaComplete({ step, mfaToken }, code) {
      const t = await api<Tokens>(step === 'setup' ? '/auth/mfa/enable' : '/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ mfaToken, code }),
      })
      tokenStore.set(t)
      setRole(t.role)
    },
    enterDemo() {
      tokenStore.set({ accessToken: DEMO_TOKEN, refreshToken: DEMO_TOKEN, role: 'ADMIN_SUPER' })
      setRole('ADMIN_SUPER')
    },
    async logout() {
      await api('/auth/logout', { method: 'POST' }).catch(() => {})
      tokenStore.set(null)
      setRole(null)
    },
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth outside AuthProvider')
  return c
}
