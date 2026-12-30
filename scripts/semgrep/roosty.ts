// Examples for roosty.yml in this folder, checked by `make semgrep`.
// This file is never built or shipped.
declare const el: HTMLElement, frame: HTMLIFrameElement, fromEmail: string, range: Range

// ruleid: roosty-html-sink
el.innerHTML = fromEmail
// ruleid: roosty-html-sink
el.innerHTML += fromEmail
// ruleid: roosty-html-sink
el.outerHTML = fromEmail
// ruleid: roosty-html-sink
frame.srcdoc = fromEmail
// ruleid: roosty-html-sink
el.insertAdjacentHTML('beforeend', fromEmail)
// ruleid: roosty-html-sink
document.write(fromEmail)
// ruleid: roosty-html-sink
range.createContextualFragment(fromEmail)
// ok: roosty-html-sink
el.textContent = fromEmail
// ok: roosty-html-sink
const copy = el.innerHTML

// ruleid: roosty-dynamic-code
eval(fromEmail)
// ruleid: roosty-dynamic-code
new Function('a', fromEmail)
// ruleid: roosty-dynamic-code
setTimeout('alert(1)', 10)
// ok: roosty-dynamic-code
setTimeout(() => copy.length, 10)

// ruleid: roosty-link-from-data
window.open(fromEmail, '_blank')
// ruleid: roosty-link-from-data
location.href = fromEmail
// ruleid: roosty-link-from-data
location.assign(fromEmail)
// ok: roosty-link-from-data
location.href = '/login'
// ok: roosty-link-from-data
window.open('/api/export', '_blank')
