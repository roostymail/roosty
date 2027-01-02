// Sample data for tests, with the fictional personas of the project.
import type { Body, Mailbox, Summary } from '../lib/api'

export const MARINA = { name: 'Marina Gonçalves', email: 'marina@roosty.test' }
export const ANA = { name: 'Ana Ribeiro', email: 'ana@roosty.test' }

export const boxes = (): Mailbox[] => [
  { id: 'INBOX', name: 'INBOX', role: 'inbox', total: 3, unread: 2 },
  { id: 'Drafts', name: 'Drafts', role: 'drafts', total: 0, unread: 0 },
  { id: 'Archive', name: 'Archive', role: 'archive', total: 0, unread: 0 },
  { id: 'Projetos', name: 'Projetos', total: 1, unread: 0 },
]

/** Every system folder, as a server with all of them has. */
export const allBoxes = (): Mailbox[] => [
  { id: 'INBOX', name: 'INBOX', role: 'inbox', total: 3, unread: 2 },
  { id: 'Drafts', name: 'Drafts', role: 'drafts', total: 1, unread: 0 },
  { id: 'Sent', name: 'Sent', role: 'sent', total: 1, unread: 0 },
  { id: 'Archive', name: 'Archive', role: 'archive', total: 1, unread: 0 },
  { id: 'Junk', name: 'Junk', role: 'junk', total: 1, unread: 0 },
  { id: 'Trash', name: 'Trash', role: 'trash', total: 1, unread: 0 },
  { id: 'Projetos', name: 'Projetos', total: 1, unread: 0 },
]

export function summary(id: number, patch: Partial<Summary> = {}): Summary {
  return {
    id, mailbox: 'INBOX', from: [ANA], to: [MARINA], subject: `Assunto ${id}`, date: '2026-10-01T12:00:00Z',
    preview: `Prévia ${id}`, unread: true, flagged: false, answered: false, hasAttachment: false, size: 1200, ...patch,
  }
}

export function bodyOf(m: Summary, patch: Partial<Body> = {}, message: Partial<Body['message']> = {}): Body {
  return {
    message: {
      subject: m.subject, from: m.from, to: m.to, cc: [], replyTo: [], date: m.date, messageId: `<${m.id}@roosty.test>`,
      references: '', text: `Texto ${m.id}`, attachments: [], flagged: m.flagged, ...message,
    },
    html: '', hasHtml: false, blocked: 0, trackers: 0, remoteAllowed: false, ...patch,
  }
}
