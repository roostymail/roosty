import { describe, expect, it } from 'vitest'
import { punycodeForm, senderLabel, senderWarnings } from './sender'

describe('senderLabel', () => {
  it('shows the name when there is one', () => {
    expect(senderLabel({ name: 'Ana Ribeiro', email: 'ana@roosty.test' })).toBe('Ana Ribeiro')
  })
  it('falls back to the address, then to a placeholder', () => {
    expect(senderLabel({ email: 'ana@roosty.test' })).toBe('ana@roosty.test')
    expect(senderLabel(undefined)).toBe('(desconhecido)')
    expect(senderLabel({ email: '' })).toBe('(desconhecido)')
  })
  it('shows the real address when the name claims to be another one', () => {
    expect(senderLabel({ name: 'suporte@banco.example', email: 'x@golpe.example', warn: ['name-is-address'] })).toBe('x@golpe.example')
  })
  it('keeps the name for warnings that are not about the name', () => {
    expect(senderLabel({ name: 'Loja', email: 'a@açaí.example', ascii: 'a@xn--aa-4iaz.example', warn: ['idn'] })).toBe('Loja')
  })
})

describe('senderWarnings', () => {
  it('has nothing to say about an ordinary sender', () => {
    expect(senderWarnings({ name: 'Ana Ribeiro', email: 'ana@roosty.test' })).toEqual([])
    expect(senderWarnings(undefined)).toEqual([])
  })
  it('names the real address when the name shows another', () => {
    const w = senderWarnings({ name: 'suporte@banco.example', email: 'x@golpe.example', warn: ['name-is-address'] })
    expect(w).toHaveLength(1)
    expect(w[0]).toContain('x@golpe.example')
    expect(w[0]).toMatch(/endereço diferente/)
  })
  it('shows the punycode form of a lookalike domain', () => {
    const w = senderWarnings({ email: 'x@bаnco.example', ascii: 'x@xn--bnco-53d.example', warn: ['lookalike'] })
    expect(w).toHaveLength(1)
    expect(w[0]).toContain('x@xn--bnco-53d.example')
    expect(w[0]).toMatch(/imitar/)
  })
  it('mentions removed invisible characters', () => {
    expect(senderWarnings({ email: 'a@b.test', warn: ['hidden-chars'] })[0]).toMatch(/invisíveis/)
  })
  it('does not raise an alarm for an international domain alone', () => {
    expect(senderWarnings({ email: 'a@açaí.example', ascii: 'a@xn--aa-4iaz.example', warn: ['idn'] })).toEqual([])
  })
  it('gives one message per problem and ignores unknown codes', () => {
    expect(senderWarnings({ email: 'a@b.test', warn: ['hidden-chars', 'name-is-address', 'lookalike', 'something-new'] })).toHaveLength(3)
  })
})

describe('punycodeForm', () => {
  it('is shown next to an international address', () => {
    expect(punycodeForm({ email: 'a@açaí.example', ascii: 'a@xn--aa-4iaz.example', warn: ['idn'] })).toBe('a@xn--aa-4iaz.example')
  })
  it('is not repeated when the address is already written that way', () => {
    expect(punycodeForm({ email: 'a@xn--aa-4iaz.example', ascii: 'a@xn--aa-4iaz.example', warn: ['idn'] })).toBe('')
    expect(punycodeForm({ email: 'A@XN--AA-4IAZ.example', ascii: 'A@xn--aa-4iaz.example', warn: ['idn'] })).toBe('')
  })
  it('is empty for ordinary addresses', () => {
    expect(punycodeForm({ email: 'ana@roosty.test' })).toBe('')
    expect(punycodeForm(undefined)).toBe('')
  })
})
