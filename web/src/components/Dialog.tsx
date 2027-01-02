import { createSignal, createUniqueId, onCleanup, onMount, Show } from 'solid-js'

// Questions the app asks in its own window instead of the browser's
// prompt() and confirm(): they follow the theme, work on touch screens, can
// explain a wrong answer and do not freeze the page. One at a time.

export interface TextQuestion {
  title: string
  label: string
  placeholder?: string
  /** Text the field starts with, selected. */
  value?: string
  /** Label of the button that accepts. */
  confirm?: string
  /** Returns what is wrong with the answer, or nothing when it is fine. */
  validate?: (value: string) => string | undefined
}

export interface YesNoQuestion {
  title: string
  message: string
  confirm?: string
  /** The action destroys something: the focus starts on Cancel. */
  danger?: boolean
}

type Open =
  | { kind: 'text'; q: TextQuestion; done: (answer: string | null) => void }
  | { kind: 'confirm'; q: YesNoQuestion; done: (answer: boolean) => void }

const [open, setOpen] = createSignal<Open | null>(null)

/** True while a question is on screen. Page shortcuts must not run then. */
export const dialogOpen = () => open() !== null

function close(o: Open, answer: string | boolean | null) {
  if (open() === o) setOpen(null)
  if (o.kind === 'text') o.done(typeof answer === 'string' ? answer : null)
  else o.done(answer === true)
}

function ask(make: (done: (a: any) => void) => Open): Promise<any> {
  dismissDialog()
  return new Promise((done) => setOpen(make(done)))
}

/** Takes the question off the screen, unanswered. */
export function dismissDialog() {
  const o = open()
  if (o) close(o, null)
}

/** Asks for a line of text. Answers null when the user gives up. */
export const askText = (q: TextQuestion): Promise<string | null> => ask((done) => ({ kind: 'text', q, done }))

/** Asks yes or no. Answers false when the user gives up. */
export const askConfirm = (q: YesNoQuestion): Promise<boolean> => ask((done) => ({ kind: 'confirm', q, done }))

function Box(props: { o: Open }) {
  const o = props.o
  const titleId = createUniqueId()
  const textId = createUniqueId()
  const errorId = createUniqueId()
  const inputId = createUniqueId()
  const [value, setValue] = createSignal(o.kind === 'text' ? o.q.value ?? '' : '')
  const [error, setError] = createSignal('')
  let box!: HTMLDivElement
  let input: HTMLInputElement | undefined
  let cancel!: HTMLButtonElement
  let accept!: HTMLButtonElement
  let opener: Element | null = null

  const focusable = () => Array.from(box.querySelectorAll<HTMLElement>('input, button:not([disabled])'))
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close(o, null)
    } else if (e.key === 'Tab') {
      // Keep the focus inside: wrap at both ends, and pull it back in if it got out.
      const list = focusable()
      const first = list[0]
      const last = list[list.length - 1]
      const at = document.activeElement
      if (!box.contains(at) || (e.shiftKey && at === first) || (!e.shiftKey && at === last)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
  }

  onMount(() => {
    opener = document.activeElement
    document.addEventListener('keydown', onKey, true)
    if (input) {
      input.focus()
      input.select()
    } else (o.kind === 'confirm' && o.q.danger ? cancel : accept).focus()
  })
  onCleanup(() => {
    document.removeEventListener('keydown', onKey, true)
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
  })

  const submit = (e: Event) => {
    e.preventDefault()
    if (o.kind === 'confirm') return close(o, true)
    const v = value().trim()
    if (!v) return
    const problem = o.q.validate?.(v)
    if (problem) {
      setError(problem)
      input?.focus()
      return
    }
    close(o, v)
  }

  return (
    <div class="modal-scrim dialog-scrim" onMouseDown={(e) => e.target === e.currentTarget && close(o, null)}>
      <div ref={box} class="modal dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={o.kind === 'confirm' ? textId : undefined}>
        <form onSubmit={submit} novalidate>
          <h2 id={titleId}>{o.q.title}</h2>
          <Show when={o.kind === 'text' && o.q} fallback={<p id={textId} class="dialog-text">{(o.q as YesNoQuestion).message}</p>}>
            {(q) => (
              <div class="field">
                <label for={inputId}>{q().label}</label>
                <input
                  ref={input} id={inputId} type="text" value={value()} placeholder={q().placeholder} autocomplete="off" spellcheck={false}
                  aria-invalid={error() ? 'true' : 'false'} aria-describedby={error() ? errorId : undefined}
                  onInput={(e) => { setValue(e.currentTarget.value); setError('') }}
                />
                <Show when={error()}><span id={errorId} class="field-error" role="alert">{error()}</span></Show>
              </div>
            )}
          </Show>
          <div class="dialog-actions">
            <button ref={cancel} type="button" class="btn" onClick={() => close(o, null)}>Cancelar</button>
            <button
              ref={accept} type="submit" class="btn" classList={{ primary: !(o.kind === 'confirm' && o.q.danger), danger: o.kind === 'confirm' && !!o.q.danger }}
              disabled={o.kind === 'text' && !value().trim()}
            >{o.q.confirm || 'OK'}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

/** Where the questions are drawn. Mounted once, at the top of the app. */
export function Dialogs() {
  return <Show when={open()} keyed>{(o) => <Box o={o} />}</Show>
}
