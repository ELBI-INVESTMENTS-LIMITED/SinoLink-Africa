// Dev-only sample data so the dashboard can be reviewed before the backend exists.
export const DEMO_TOKEN = 'demo'

export interface Metrics {
  kpis: { registeredUsers: number; pendingKyc: number; activeRequests: number; activeOrders: number; paymentsToday: number; openDisputes: number }
  usersByRole?: Record<string, number>
  daily: { day: string; orders: number; gmv: number }[]
  kyc: { id: string; name: string; role: string; submitted: string; waitingHours: number }[]
  alerts: { id: string; level: 'warn' | 'error' | 'info'; text: string; at: string }[]
}

const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const orders = [14, 19, 17, 24, 28, 21, 31]

export const demoMetrics: Metrics = {
  kpis: { registeredUsers: 1284, pendingKyc: 17, activeRequests: 63, activeOrders: 41, paymentsToday: 9, openDisputes: 3 },
  daily: days.map((day, i) => ({ day, orders: orders[i], gmv: orders[i] * 1850 })),
  kyc: [
    { id: 'k1', name: 'Amina Nakato', role: 'Partner', submitted: 'Today 09:14', waitingHours: 3 },
    { id: 'k2', name: 'Li Wei Trading Co.', role: 'Partner', submitted: 'Today 07:02', waitingHours: 5 },
    { id: 'k3', name: 'Joseph Okello', role: 'Buyer', submitted: 'Yesterday 18:40', waitingHours: 18 },
    { id: 'k4', name: 'Chen Logistics Ltd', role: 'Partner', submitted: 'Yesterday 11:25', waitingHours: 25 },
    { id: 'k5', name: 'Grace Mukasa', role: 'Buyer', submitted: '2 days ago', waitingHours: 49 },
  ],
  alerts: [
    { id: 'a1', level: 'error', text: 'Payment webhook signature failed 2 times in the last hour', at: '10:42' },
    { id: 'a2', level: 'warn', text: '5 KYC cases are waiting longer than 24 hours', at: '09:00' },
    { id: 'a3', level: 'warn', text: 'Dispute #D-0031 has had no admin response for 2 days', at: '08:15' },
    { id: 'a4', level: 'info', text: 'FX rate CNY/UGX refreshed', at: '06:00' },
  ],
}

export function demoResponse(path: string): unknown {
  if (path.startsWith('/admin/metrics')) return demoMetrics
  if (path.startsWith('/auth/logout')) return undefined
  throw new Error(`No demo data for ${path}`)
}
