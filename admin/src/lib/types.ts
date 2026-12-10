// Shapes returned by the admin API.
export interface Metrics {
  kpis: { registeredUsers: number; pendingKyc: number; activeRequests: number; activeOrders: number; paymentsToday: number; openDisputes: number; unroutedRequests: number }
  usersByRole?: Record<string, number>
  daily: { day: string; orders: number; paid?: number }[]
  paidValue?: { currency: string; totalMinor: string; orders: number }[]
  kyc: { id: string; name: string; role: string; submitted: string; waitingHours: number }[]
  alerts: { id: string; level: 'warn' | 'error' | 'info'; text: string; at: string }[]
}

export interface Profile {
  id: string
  email: string | null
  phone: string | null
  role: string
  createdAt: string
  mfaEnabled: boolean
  sessionId: string
}
