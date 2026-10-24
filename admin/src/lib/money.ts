import { useQuery } from '@tanstack/react-query'
import { api } from './api'

// Amounts arrive as integer minor-unit strings; the currency master data says where the decimal point goes.
export function useMoney() {
  const { data } = useQuery({ queryKey: ['currencies'], queryFn: () => api<{ code: string; minorUnit: number }[]>('/admin/master/currencies'), staleTime: 300_000 })
  return (minor: string | number | bigint, currency: string) => {
    const exp = data?.find((c) => c.code === currency)?.minorUnit ?? 2
    const neg = String(minor).startsWith('-')
    const digits = String(minor).replace('-', '').padStart(exp + 1, '0')
    const whole = digits.slice(0, digits.length - exp).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    return `${currency} ${neg ? '-' : ''}${whole}${exp ? '.' + digits.slice(digits.length - exp) : ''}`
  }
}
