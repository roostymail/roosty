import { describe, expect, it } from 'vitest'
import { rawHref, attachmentHref } from './attachments'

describe('attachmentHref', () => {
  it('builds the download address of a message part', () => {
    expect(attachmentHref('INBOX', 42, 3)).toBe('/api/attachment?m=INBOX&id=42&part=3')
  })

  it('escapes folder names so they cannot add or change parameters', () => {
    expect(attachmentHref('Arquivo/2026 & mais?part=9#x', 7, 1)).toBe('/api/attachment?m=Arquivo%2F2026%20%26%20mais%3Fpart%3D9%23x&id=7&part=1')
  })
})

describe('rawHref', () => {
  it('is the address of the message as the server has it, with the folder name escaped', () => {
    expect(rawHref('INBOX', 42)).toBe('/api/raw?m=INBOX&id=42')
    expect(rawHref('Arquivo/2026 & mais?id=9#x', 7)).toBe('/api/raw?m=Arquivo%2F2026%20%26%20mais%3Fid%3D9%23x&id=7')
  })
})
