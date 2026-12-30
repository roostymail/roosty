// Examples for roosty.yml in this folder, checked by `make semgrep`.
// This file is never built or shipped.
declare const fromEmail: string

export function Bad() {
  // ruleid: roosty-html-sink
  return <div class="body" innerHTML={fromEmail} />
}

export function BadWithChildren() {
  // ruleid: roosty-html-sink
  return <span innerHTML={fromEmail}></span>
}

export function BadFrame() {
  // ruleid: roosty-html-sink
  return <iframe sandbox="" srcdoc={fromEmail} />
}

export function Good() {
  // ok: roosty-html-sink
  return <div class="body">{fromEmail}</div>
}
