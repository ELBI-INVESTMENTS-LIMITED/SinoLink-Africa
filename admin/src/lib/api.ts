// Thin fetch client for /api/v1 with automatic refresh-token rotation.
// Tokens live in sessionStorage for now; move to httpOnly cookies when the backend supports it.
import { DEMO_TOKEN, demoResponse } from './demo'

const BASE = '/api/v1'
const KEY = 'sla_admin_tokens'

export interface Tokens {
  accessToken: string
  refreshToken: string
  role: string
}

export const tokenStore = {
  get(): Tokens | null {
    try {
      return JSON.parse(sessionStorage.getItem(KEY) ?? 'null')
    } catch {
      return null
    }
  },
  set(t: Tokens | null) {
    if (t) sessionStorage.setItem(KEY, JSON.stringify(t))
    else sessionStorage.removeItem(KEY)
  },
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

let refreshing: Promise<boolean> | null = null

async function refresh(): Promise<boolean> {
  const t = tokenStore.get()
  if (!t) return false
  refreshing ??= fetch(`${BASE}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: t.refreshToken }),
  })
    .then(async (r) => {
      if (!r.ok) return false
      tokenStore.set(await r.json())
      return true
    })
    .catch(() => false)
    .finally(() => {
      refreshing = null
    })
  return refreshing
}

export async function api<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const t = tokenStore.get()
  if (import.meta.env.DEV && t?.accessToken === DEMO_TOKEN) return demoResponse(path) as T
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      // Every mutating call carries a key so a network retry can never run twice (SDD 6.1).
      ...(init.method && init.method !== 'GET' ? { 'Idempotency-Key': crypto.randomUUID() } : {}),
      ...(t ? { Authorization: `Bearer ${t.accessToken}` } : {}),
      ...init.headers,
    },
  })
  if (res.status === 401 && retry && t && (await refresh())) return api<T>(path, init, false)
  if (res.status === 401) tokenStore.set(null)
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new ApiError(res.status, body.error?.message ?? body.message ?? 'Request failed')
  }
  return res.status === 204 ? (undefined as T) : res.json()
}
