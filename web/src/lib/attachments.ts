/** Download address of one attachment of a message. */
export function attachmentHref(mailbox: string, id: number, part: number): string {
  return `/api/attachment?m=${encodeURIComponent(mailbox)}&id=${id}&part=${part}`
}
