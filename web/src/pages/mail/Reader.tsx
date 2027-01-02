import DOMPurify from 'dompurify'
import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js'
import { batch } from '../../lib/api'
import { formatSize, fullDate, initials, toast, updatePrefs, me } from '../../lib/state'
import Icon from '../../components/Icon'
import { attachmentHref as hrefFor } from '../../lib/attachments'
import { punycodeForm, senderLabel, senderWarnings } from '../../lib/sender'
import type { Attachment } from '../../lib/api'
import { body, bodyLoading, closeMessage, moveTo, openMessage, selected, setFlag, view, setFrameDrawn, roleBox } from './store'
import { openComposer } from './Composer'
import { deleteMessage } from './actions'

const FRAME_CSS = `
html,body{margin:0;padding:0;background:transparent}
body{padding:4px 2px;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1a1a1a;overflow-wrap:anywhere}
img{max-width:100%;height:auto}
img[data-blocked]{display:inline-block;min-width:28px;min-height:20px;background:repeating-linear-gradient(45deg,#eee,#eee 6px,#f6f6f6 6px,#f6f6f6 12px);border-radius:4px}
table{max-width:100%}
pre.plain{white-space:pre-wrap;font:inherit;margin:0}
blockquote{margin:0 0 0 8px;padding-left:12px;border-left:3px solid #ddd;color:#555}
a{color:#2457c5}
`

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

function textToHtml(t: string) {
  const esc = escapeHtml(t)
  const linked = esc.replace(/\bhttps?:\/\/[^\s<>"']+/g, (u) => `<a href="${u}" rel="noopener noreferrer">${u}</a>`)
  return `<pre class="plain">${linked}</pre>`
}

/** Email HTML is sanitized on the server and again here, then rendered in a
 *  sandboxed iframe without script permission and with its own CSP. */
function MailFrame(props: { html: string }) {
  let frame!: HTMLIFrameElement
  let ro: ResizeObserver | undefined
  const doc = () => {
    const clean = DOMPurify.sanitize(props.html, {
      FORBID_TAGS: ['style', 'svg', 'math', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed'],
      FORBID_ATTR: ['srcset'],
      ALLOW_DATA_ATTR: true,
    })
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'"><base target="_blank"><style>${FRAME_CSS}</style></head><body>${clean}</body></html>`
  }
  const fit = () => {
    const d = frame.contentDocument
    if (d?.documentElement) frame.style.height = `${d.documentElement.scrollHeight + 4}px`
  }
  createEffect(() => {
    setFrameDrawn(false)
    frame.srcdoc = doc()
  })
  const onLoad = () => {
    fit()
    setFrameDrawn(true)
    ro?.disconnect()
    const d = frame.contentDocument
    if (d?.body) {
      ro = new ResizeObserver(fit)
      ro.observe(d.body)
      d.querySelectorAll('img').forEach((img) => img.addEventListener('load', fit))
    }
  }
  onCleanup(() => {
    ro?.disconnect()
    setFrameDrawn(false)
  })
  return <iframe ref={frame} class="mail-frame" title="Conteúdo do email" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" onLoad={onLoad} />
}

export default function Reader() {
  const m = selected
  const b = body
  const sender = () => b()?.message.from[0] || m()?.from[0]
  const trust = async () => {
    const email = sender()?.email
    if (!email) return
    try {
      await batch([['Sender/trust', { email }, 't']])
      const list = [...(me()?.prefs.trustedSenders || []), email.toLowerCase()]
      updatePrefs({ trustedSenders: list })
      toast(`Imagens de ${email} serão sempre exibidas`)
      openMessage(m()!, true)
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  // A draft is known by the folder it is in, whatever the server calls it and whatever list is on the screen.
  const isDraft = () => !!m() && roleBox('drafts')?.id === m()!.mailbox
  const attachmentHref = (part: number) => hrefFor(m()!.mailbox, m()!.id, part)
  // The dangerous attachment whose warning is open, if any. Closed when another message opens.
  const [risky, setRisky] = createSignal<Attachment>()
  createEffect(() => { m(); setRisky(undefined) })

  return (
    <section class="reader" aria-label="Leitura">
      <Show
        when={m()}
        fallback={
          <div class="empty">
            <Icon name="mailOpen" size={40} />
            <p class="empty-title">Selecione uma mensagem</p>
            <p class="muted">Escolha um email na lista para ler aqui.</p>
          </div>
        }
      >
        <div class="reader-bar">
          <button class="icon-btn mobile-only" aria-label="Voltar" onClick={closeMessage}><Icon name="arrowLeft" /></button>
          <div class="reader-actions desktop-only">
            <Show when={!isDraft()} fallback={<button class="pill" disabled={!b()} onClick={() => openComposer('draft')}><Icon name="pencil" size={16} />Continuar escrevendo</button>}>
              <button class="pill" onClick={() => openComposer('reply')}><Icon name="reply" size={16} />Responder</button>
              <button class="pill" onClick={() => openComposer('replyAll')}><Icon name="replyAll" size={16} />Responder a todos</button>
              <button class="pill" onClick={() => openComposer('forward')}><Icon name="forward" size={16} />Encaminhar</button>
            </Show>
          </div>
          <span class="grow" />
          <button class="icon-btn" title="Arquivar (e)" aria-label="Arquivar" onClick={() => moveTo(m()!, 'archive', 'Mensagem arquivada')}><Icon name="archive" /></button>
          <button class="icon-btn" title="Spam (!)" aria-label="Marcar como spam" onClick={() => moveTo(m()!, 'junk', 'Movida para Spam')}><Icon name="alert" /></button>
          <button class="icon-btn danger" title="Excluir (#)" aria-label="Excluir" onClick={() => deleteMessage(m()!)}><Icon name="trash" /></button>
          <button class="icon-btn" title="Marcar como não lida" aria-label="Marcar como não lida" onClick={() => { setFlag(m()!, 'seen', false); closeMessage() }}><Icon name="mail" /></button>
          <button class="icon-btn desktop-only" title="Fechar" aria-label="Fechar" onClick={closeMessage}><Icon name="x" /></button>
        </div>
        <div class="reader-scroll">
          <div class="reader-head">
            <h1 class="subject">
              {m()!.subject || '(sem assunto)'}
              <button class={`icon-btn star ${m()!.flagged ? 'on' : ''}`} aria-label="Favorito" onClick={() => setFlag(m()!, 'flagged', !m()!.flagged)}><Icon name="star" /></button>
            </h1>
            <div class="sender">
              <span class="avatar accent">{initials(senderLabel(sender()))}</span>
              <div class="sender-info">
                <div>
                  <b>{senderLabel(sender())}</b>{' '}
                  <Show when={sender()?.name && senderLabel(sender()) !== sender()?.email}><span class="muted sender-address">&lt;{sender()?.email}&gt;</span></Show>
                  <Show when={punycodeForm(sender())}><span class="muted small sender-punycode"> ({punycodeForm(sender())})</span></Show>
                </div>
                <div class="muted small">para {(b()?.message.to || m()!.to).map((a) => a.name || a.email).join(', ') || 'mim'}
                  <Show when={b()?.message.cc?.length}> · cc {b()!.message.cc.map((a) => a.name || a.email).join(', ')}</Show>
                </div>
              </div>
              <span class="muted small date">{fullDate(m()!.date)}</span>
            </div>
          </div>
          <Show when={senderWarnings(sender()).length}>
            <div class="banner warn sender-warning" role="alert">
              <Icon name="alert" size={18} />
              <div><For each={senderWarnings(sender())}>{(w) => <p>{w}</p>}</For></div>
            </div>
          </Show>
          <Show when={b()?.message.truncated}>
            <div class="privacy" role="status">
              <Icon name="alert" size={18} />
              <span class="grow">Esta mensagem é grande ou complexa demais. Parte do conteúdo não foi carregada.</span>
            </div>
          </Show>
          <Show when={b() && (b()!.blocked > 0 || b()!.trackers > 0) && !b()!.remoteAllowed}>
            <div class="privacy">
              <Icon name="shield" size={18} class="accent-text" />
              <span class="grow">
                {b()!.blocked > 0 ? `${b()!.blocked} ${b()!.blocked === 1 ? 'imagem remota oculta' : 'imagens remotas ocultas'}` : ''}
                {b()!.blocked > 0 && b()!.trackers > 0 ? ' e ' : ''}
                {b()!.trackers > 0 ? `${b()!.trackers} ${b()!.trackers === 1 ? 'rastreador bloqueado' : 'rastreadores bloqueados'}` : ''} para proteger sua privacidade.
              </span>
              <Show when={b()!.blocked > 0}>
                <button class="chip-btn" onClick={() => openMessage(m()!, true)}>Mostrar imagens</button>
                <button class="chip-btn ghost desktop-only" onClick={trust}>Sempre deste remetente</button>
              </Show>
            </div>
          </Show>
          <Show when={b()} fallback={<div class="paper loading"><div class="skeleton" /><div class="skeleton short" /><div class="skeleton" /></div>}>
            <div class="paper" classList={{ dim: bodyLoading() }}>
              <MailFrame html={b()!.hasHtml ? b()!.html : textToHtml(b()!.message.text || '')} />
            </div>
            <Show when={b()!.message.attachments.length}>
              <div class="attachments">
                <For each={b()!.message.attachments}>
                  {(a) => (
                    <Show
                      when={a.dangerous}
                      fallback={
                        <a class="att" href={attachmentHref(a.index)} download={a.name}>
                          <Icon name="file" size={16} /><span class="att-name">{a.name}</span><span class="muted small">{formatSize(a.size)}</span>
                        </a>
                      }
                    >
                      {/* No direct link: a dangerous file is only downloaded after the warning below. */}
                      <button class="att risky" aria-expanded={risky()?.index === a.index} onClick={() => setRisky(risky()?.index === a.index ? undefined : a)}>
                        <Icon name="alert" size={16} /><span class="att-name">{a.name}</span><span class="muted small">{formatSize(a.size)}</span>
                      </button>
                    </Show>
                  )}
                </For>
              </div>
              <Show when={risky()}>
                <div class="att-warning" role="alert">
                  <p><strong>{risky()!.name}</strong> pode executar programas no seu computador. Só baixe se você conhece o remetente e estava esperando este arquivo.</p>
                  <div class="att-warning-actions">
                    <button class="btn" onClick={() => setRisky(undefined)}>Cancelar</button>
                    <a class="btn danger" href={attachmentHref(risky()!.index)} download={risky()!.name} onClick={() => setRisky(undefined)}>Baixar mesmo assim</a>
                  </div>
                </div>
              </Show>
            </Show>
          </Show>
          <Show when={!isDraft()}>
            <button class="quick-reply desktop-only" onClick={() => openComposer('reply')}>
              <Icon name="reply" /><span>Responder para {senderLabel(sender())}…</span>
            </button>
          </Show>
        </div>
        <div class="reader-bottom mobile-only">
          <Show when={!isDraft()} fallback={<button class="btn primary" disabled={!b()} onClick={() => openComposer('draft')}><Icon name="pencil" size={16} />Continuar escrevendo</button>}>
            <button class="btn primary" onClick={() => openComposer('reply')}><Icon name="reply" size={16} />Responder</button>
            <button class="btn" onClick={() => openComposer('forward')}><Icon name="forward" size={16} />Encaminhar</button>
          </Show>
        </div>
      </Show>
    </section>
  )
}
