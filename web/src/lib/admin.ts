export interface SecurityOption { value: string; label: string }

// Connection security choices for the mail server fields. The unencrypted
// option only exists in development mode (ROOSTY_DEV=true on the server); it
// stays visible when it is already the stored value so the field shows the truth.
export function securityOptions(dev: boolean, current: string): SecurityOption[] {
  const list: SecurityOption[] = [
    { value: 'tls', label: 'SSL/TLS' },
    { value: 'starttls', label: 'STARTTLS' },
  ]
  if (dev || current === 'none') list.push({ value: 'none', label: 'Nenhuma (só desenvolvimento)' })
  return list
}
