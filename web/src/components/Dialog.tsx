import { createMemo, createSignal, createUniqueId, For, onCleanup, onMount, Show } from 'solid-js'
import Icon from './Icon'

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

export interface ChoiceQuestion {
  title: string
  /** Label of the field that filters the options. */
  label: string
  placeholder?: string
  options: { id: string; label: string; icon?: string }[]
  /** Said when nothing matches what was typed. */
  empty?: string
  /** Offers what was typed as a new option; returns the label of that offer. */
  create?: (text: string) => string
}
export interface TextToShow {
  title: string
  /** Shown exactly as it is, as text. */
  text: string
  /** A line above the text, for what the reader must know about it. */
  note?: string
  /** A second button, which leaves the text open. */
  action?: { label: string; run: () => void }
}

/** One of the options, or the text typed for a new one. */
export type Choice = { id: string } | { create: string }

type Open =
  | { kind: 'text'; q: TextQuestion; done: (answer: string | null) => void }
  | { kind: 'confirm'; q: YesNoQuestion; done: (answer: boolean) => void }
  | { kind: 'choice'; q: ChoiceQuestion; done: (answer: Choice | null) => void }
  | { kind: 'show'; q: TextToShow; done: () => void }

const [open, setOpen] = createSignal<Open | null>(null)

/** True while a question is on screen. Page shortcuts must not run then. */
export const dialogOpen = () => open() !== null

function close(o: Open, answer: string | boolean | Choice | null) {
  if (open() === o) setOpen(null)
  if (o.kind === 'text') o.done(typeof answer === 'string' ? answer : null)
  else if (o.kind === 'confirm') o.done(answer === true)
  else if (o.kind === 'show') o.done()
  else o.done(answer !== null && typeof answer === 'object' ? answer : null)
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

/** Asks for one of a list, found by typing. Answers null when the user gives up. */
export const askChoice = (q: ChoiceQuestion): Promise<Choice | null> => ask((done) => ({ kind: 'choice', q, done }))

/** Shows a text to read, such as the source of a message. Answers when it is closed. */
export const showText = (q: TextToShow): Promise<void> => ask((done) => ({ kind: 'show', q, done: () => done(undefined) }))

/** What every dialog does with the keyboard: Esc gives up, Tab stays inside, and the focus goes back afterwards. */
function modal(o: Open, box: () => HTMLElement) {
  let opener: Element | null = null
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close(o, null)
    } else if (e.key === 'Tab') {
      // Keep the focus inside: wrap at both ends, and pull it back in if it got out.
      const list = Array.from(box().querySelectorAll<HTMLElement>('input, button:not([disabled]), [tabindex="0"]'))
      const first = list[0]
      const last = list[list.length - 1]
      const at = document.activeElement
      if (!box().contains(at) || (e.shiftKey && at === first) || (!e.shiftKey && at === last)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
  }
  onMount(() => {
    opener = document.activeElement
    document.addEventListener('keydown', onKey, true)
  })
  onCleanup(() => {
    document.removeEventListener('keydown', onKey, true)
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
  })
}

function Box(props: { o: Exclude<Open, { kind: 'choice' | 'show' }> }) {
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

  modal(o, () => box)
  onMount(() => {
    if (input) {
      input.focus()
      input.select()
    } else (o.kind === 'confirm' && o.q.danger ? cancel : accept).focus()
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

/** The same text without case or accents, so "acao" finds "Ação". */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

function Picker(props: { o: Extract<Open, { kind: 'choice' }> }) {
  const o = props.o
  const q = o.q
  const titleId = createUniqueId()
  const inputId = createUniqueId()
  const listId = createUniqueId()
  const [text, setText] = createSignal('')
  const [at, setAt] = createSignal(0)
  let box!: HTMLDivElement
  let input!: HTMLInputElement

  // What is on the list: the options that match, then the offer to create what was typed.
  const rows = createMemo(() => {
    const typed = text().trim()
    const want = fold(typed)
    const found: { key: string; label: string; icon?: string; answer: Choice }[] = q.options
      .filter((x) => fold(x.label).includes(want))
      .map((x) => ({ key: `o:${x.id}`, label: x.label, icon: x.icon, answer: { id: x.id } }))
    if (q.create && typed && !q.options.some((x) => fold(x.label) === want)) {
      found.push({ key: 'new', label: q.create(typed), icon: 'folder', answer: { create: typed } })
    }
    return found
  })
  const rowId = (i: number) => `${listId}-${i}`
  const move = (d: number) => rows().length && setAt((at() + d + rows().length) % rows().length)
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      move(e.key === 'ArrowDown' ? 1 : -1)
      document.getElementById(rowId(at()))?.scrollIntoView?.({ block: 'nearest' })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const row = rows()[at()]
      if (row) close(o, row.answer)
    }
  }

  modal(o, () => box)
  onMount(() => input.focus())

  return (
    <div class="modal-scrim dialog-scrim" onMouseDown={(e) => e.target === e.currentTarget && close(o, null)}>
      <div ref={box} class="modal dialog picker" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>{q.title}</h2>
        <div class="field">
          <label for={inputId}>{q.label}</label>
          <input
            ref={input} id={inputId} type="text" role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
            aria-activedescendant={rows().length ? rowId(at()) : undefined} value={text()} placeholder={q.placeholder} autocomplete="off" spellcheck={false}
            onInput={(e) => { setText(e.currentTarget.value); setAt(0) }} onKeyDown={onKey}
          />
        </div>
        <div id={listId} class="picker-list" role="listbox" aria-label={q.title}>
          <For each={rows()}>
            {(row, i) => (
              <div id={rowId(i())} class="picker-option" classList={{ on: at() === i() }} role="option" aria-selected={at() === i()}
                onMouseMove={() => setAt(i())} onClick={() => close(o, row.answer)}>
                <Show when={row.icon}><Icon name={row.icon!} size={16} /></Show>
                <span>{row.label}</span>
              </div>
            )}
          </For>
        </div>
        <Show when={!rows().length}><p class="dialog-text" role="status">{q.empty || 'Nada encontrado.'}</p></Show>
        <div class="dialog-actions">
          <button type="button" class="btn" onClick={() => close(o, null)}>Cancelar</button>
        </div>
      </div>
    </div>
  )
}

/** A text to read. It is put on the page as text, never as markup: what it holds may have been written by anyone. */
function Viewer(props: { o: Extract<Open, { kind: 'show' }> }) {
  const o = props.o
  const titleId = createUniqueId()
  let box!: HTMLDivElement
  let text!: HTMLPreElement

  modal(o, () => box)
  onMount(() => text.focus())

  return (
    <div class="modal-scrim dialog-scrim" onMouseDown={(e) => e.target === e.currentTarget && close(o, null)}>
      <div ref={box} class="modal dialog viewer" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>{o.q.title}</h2>
        <Show when={o.q.note}><p class="dialog-text">{o.q.note}</p></Show>
        <pre ref={text} class="viewer-text" tabindex="0" aria-label={o.q.title}>{o.q.text}</pre>
        <div class="dialog-actions">
          <Show when={o.q.action}>{(a) => <button type="button" class="btn" onClick={() => a().run()}>{a().label}</button>}</Show>
          <button type="button" class="btn primary" onClick={() => close(o, null)}>Fechar</button>
        </div>
      </div>
    </div>
  )
}

/** Where the questions are drawn. Mounted once, at the top of the app. */
export function Dialogs() {
  return (
    <Show when={open()} keyed>
      {(o) => (o.kind === 'choice' ? <Picker o={o} /> : o.kind === 'show' ? <Viewer o={o} /> : <Box o={o} />)}
    </Show>
  )
}
