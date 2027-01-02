/** Download address of one attachment of a message. */
export function attachmentHref(mailbox: string, id: number, part: number): string {
  return `/api/attachment?m=${encodeURIComponent(mailbox)}&id=${id}&part=${part}`
}

/** Address of a message exactly as the mail server has it (an .eml file). The server only ever sends it as a download. */
export function rawHref(mailbox: string, id: number): string {
  return `/api/raw?m=${encodeURIComponent(mailbox)}&id=${id}`
}
