import type { Address } from './api'

// The mail server marks what looks deceptive about a sender (see
// server/internal/mail/sender.go). These helpers decide what to show.

const has = (a: Address | undefined, code: string) => !!a?.warn?.includes(code)

/** Short label for lists and buttons. A name that claims to be another
 * address is never shown in place of the real one. */
export function senderLabel(a: Address | undefined): string {
  if (!a) return '(desconhecido)'
  if (has(a, 'name-is-address')) return a.email || '(desconhecido)'
  return a.name || a.email || '(desconhecido)'
}

/** The address with its domain in punycode, when that differs from what is shown. */
export function punycodeForm(a: Address | undefined): string {
  if (!a?.ascii || a.ascii.toLowerCase() === a.email.toLowerCase()) return ''
  return a.ascii
}

/** Warnings to show above a message, in the order they matter. An
 * international domain alone is not a warning: its punycode form is shown
 * next to the address instead. */
export function senderWarnings(a: Address | undefined): string[] {
  const out: string[] = []
  if (has(a, 'name-is-address')) {
    out.push(`O nome deste remetente mostra um endereço diferente do verdadeiro. Quem enviou foi ${a!.email}.`)
  }
  if (has(a, 'lookalike')) {
    out.push(`O domínio deste remetente mistura alfabetos ou usa letras parecidas com as nossas, um truque comum para imitar endereços conhecidos. Endereço real: ${a!.ascii || a!.email}.`)
  }
  if (has(a, 'hidden-chars')) {
    out.push('O nome ou o endereço deste remetente tinha caracteres invisíveis, que foram removidos.')
  }
  return out
}
