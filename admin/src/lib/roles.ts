const NAMES: Record<string, string> = {
  ADMIN_SUPER: 'Super Administrator',
  ADMIN_SUPPORT: 'Operations / Support',
  ADMIN_FINANCE: 'Finance',
  ADMIN_COMPLIANCE: 'Compliance / KYC',
  ADMIN_ANALYST: 'Analyst (read-only)',
}

export const roleName = (role: string) => NAMES[role] ?? role.replace(/_/g, ' ').toLowerCase()
