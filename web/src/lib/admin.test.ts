import { describe, expect, it } from 'vitest'
import { securityOptions } from './admin'

describe('securityOptions', () => {
  it('offers only encrypted options outside dev mode', () => {
    expect(securityOptions(false, 'tls').map((o) => o.value)).toEqual(['tls', 'starttls'])
  })

  it('adds the unencrypted option in dev mode', () => {
    expect(securityOptions(true, 'tls').map((o) => o.value)).toEqual(['tls', 'starttls', 'none'])
  })

  it('keeps showing "none" when it is the current value, so the field never displays a wrong choice', () => {
    expect(securityOptions(false, 'none').map((o) => o.value)).toEqual(['tls', 'starttls', 'none'])
  })
})
