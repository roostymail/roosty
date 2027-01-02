import { fireEvent, render, screen } from '@solidjs/testing-library'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Branding } from '../../lib/api'
import { me, setBrand, setMe, type Prefs } from '../../lib/state'
import { THEMES } from '../../lib/theme'
import { fakeServer, type FakeServer } from '../../test/server'
import Settings from './Settings'
import { screen as appScreen, setScreen } from './store'

const prefs = () => me()!.prefs
const branding = (patch: Partial<Branding> = {}) =>
  setBrand({
    name: 'Correio Exemplo', accent: '', defaultTheme: 'claro', themes: [], loginTitle: '', loginMessage: '',
    links: { support: '', privacy: '' }, customCss: '', logos: [], version: '0.1.0-teste', setupNeeded: false, ...patch,
  })

let srv: FakeServer
function open(p: Prefs = {}, section?: string) {
  setMe({ email: 'marina@roosty.test', prefs: p })
  const view = render(() => <Settings />)
  if (section) fireEvent.click(screen.getByText(section, { selector: '.nav-item' }))
  return view
}
const on = (c: HTMLElement, selector: string) => Array.from(c.querySelectorAll(selector)).filter((b) => b.classList.contains('on')).map((b) => b.textContent)

beforeEach(() => {
  branding()
  setScreen('settings')
  srv = fakeServer()
  srv.route('PUT /api/prefs', () => ({ body: { ok: true } }))
  vi.useFakeTimers()
})

describe('Settings: appearance', () => {
  it('offers every theme and marks the one in use', () => {
    const { container } = open({ theme: 'bege' })
    expect(container.querySelectorAll('.theme-card')).toHaveLength(THEMES.length)
    const pressed = container.querySelectorAll('.theme-card[aria-pressed="true"]')
    expect(Array.from(pressed).map((b) => b.textContent)).toEqual([THEMES.find((t) => t.id === 'bege')!.name])
  })

  it('offers only the themes the instance allows', () => {
    branding({ themes: ['claro', 'bege'], defaultTheme: 'bege' })
    const { container } = open({ theme: 'navy' })
    expect(container.querySelectorAll('.theme-card')).toHaveLength(2)
    expect(container.querySelector('.theme-card[aria-pressed="true"]')!.textContent).toBe(THEMES.find((t) => t.id === 'bege')!.name)
  })

  it('picking a theme applies it and saves it', async () => {
    const { container } = open({ theme: 'claro' })
    const other = THEMES.find((t) => t.id !== 'claro')!
    fireEvent.click(screen.getByText(other.name))
    expect(prefs().theme).toBe(other.id)
    expect(container.querySelector('.theme-card[aria-pressed="true"]')!.textContent).toBe(other.name)
    await vi.advanceTimersByTimeAsync(500)
    expect(srv.requests).toEqual([{ route: 'PUT /api/prefs', body: { theme: other.id } }])
  })

  it('an accent color can be picked and put back to the default', () => {
    const { container } = open()
    expect(on(container, '.swatch')).toEqual(['Padrão'])
    fireEvent.click(screen.getByLabelText('Cor #3D63DD'))
    expect(prefs().accent).toBe('#3D63DD')
    expect(container.querySelectorAll('.swatch.on')).toHaveLength(1)
    expect(container.querySelector('.swatch.on')!.getAttribute('aria-label')).toBe('Cor #3D63DD')
    fireEvent.click(screen.getByText('Padrão'))
    expect(prefs().accent).toBe('')
  })

  it('takes a typed color only when it is a real one', () => {
    const { container } = open({ accent: '#3D63DD' })
    const hex = container.querySelector('#accent-hex') as HTMLInputElement
    expect(hex.value).toBe('#3D63DD')
    for (const bad of ['vermelho', '#12', '#GGGGGG', 'url(https://rastreador.exemplo.test)', '#fff;background:red']) {
      fireEvent.change(hex, { target: { value: bad } })
      expect(prefs().accent, bad).toBe('#3D63DD')
    }
    fireEvent.change(hex, { target: { value: '  #8A4B2A ' } })
    expect(prefs().accent).toBe('#8A4B2A')
  })

  it('warns when the color is too weak against the background', () => {
    const { container } = open({ theme: 'claro', accent: '#3D63DD' })
    const note = () => Array.from(container.querySelectorAll('p.small')).find((p) => p.textContent!.startsWith('Contraste'))!
    expect(note().classList.contains('warn')).toBe(false)
    fireEvent.change(container.querySelector('#accent-hex')!, { target: { value: '#FFFFF0' } })
    expect(note().classList.contains('warn')).toBe(true)
    expect(note().textContent).toContain('baixo, escolha uma cor mais forte')
  })

  it('density and text size show the choice and change the page', () => {
    const { container } = open()
    expect(on(container, '.seg button')).toEqual(['Confortável', 'Normal'])
    fireEvent.click(screen.getByText('Compacta'))
    fireEvent.click(screen.getByText('Grande'))
    expect(on(container, '.seg button')).toEqual(['Compacta', 'Grande'])
    expect([prefs().density, prefs().fontSize]).toEqual(['compact', 'large'])
    expect([document.documentElement.dataset.density, document.documentElement.dataset.fontSize]).toEqual(['compact', 'large'])
  })
})

describe('Settings: account', () => {
  it('shows the address as it is and saves name and signature', async () => {
    const { container } = open({ displayName: 'Marina', signature: 'Marina\nroosty.test' }, 'Conta e assinatura')
    const address = container.querySelector('input[disabled]') as HTMLInputElement
    expect(address.value).toBe('marina@roosty.test')
    const name = container.querySelector('#display-name') as HTMLInputElement
    const signature = container.querySelector('#signature') as HTMLTextAreaElement
    expect([name.value, signature.value]).toEqual(['Marina', 'Marina\nroosty.test'])
    fireEvent.change(name, { target: { value: '  Marina Gonçalves ' } })
    fireEvent.change(signature, { target: { value: 'Marina Gonçalves\n<b>Roosty</b>' } })
    await vi.advanceTimersByTimeAsync(500)
    expect(srv.requests).toEqual([{ route: 'PUT /api/prefs', body: { displayName: 'Marina Gonçalves', signature: 'Marina Gonçalves\n<b>Roosty</b>' } }])
  })
})

describe('Settings: remote content', () => {
  it('lists the trusted senders and removes one', async () => {
    const { container } = open({ trustedSenders: ['ana@roosty.test', 'loja@exemplo.test'] }, 'Conteúdo remoto')
    expect(Array.from(container.querySelectorAll('.list-box-row .grow')).map((r) => r.textContent)).toEqual(['ana@roosty.test', 'loja@exemplo.test'])
    fireEvent.click(container.querySelectorAll('.list-box-row button')[0])
    expect(prefs().trustedSenders).toEqual(['loja@exemplo.test'])
    expect(container.querySelectorAll('.list-box-row')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(500)
    expect(srv.requests).toEqual([{ route: 'PUT /api/prefs', body: { trustedSenders: ['loja@exemplo.test'] } }])
  })

  it('says so when nobody is trusted', () => {
    open({}, 'Conteúdo remoto')
    expect(screen.getByText('Nenhum remetente na lista.')).toBeTruthy()
  })
})

describe('Settings: navigation', () => {
  it('shows the name and version of the instance, with safe outside links', () => {
    const { container } = open({}, 'Sobre')
    expect(container.querySelector('.settings-body p')!.textContent).toContain('Correio Exemplo usa o Roosty Mail 0.1.0-teste')
    for (const a of Array.from(container.querySelectorAll('.settings-body a')) as HTMLAnchorElement[]) {
      expect([a.target, a.rel]).toEqual(['_blank', 'noopener noreferrer'])
    }
  })

  it('marks the open section and goes back to the mail', () => {
    const { container } = open({}, 'Sobre')
    expect(container.querySelector('.nav-item.active')!.textContent).toBe('Sobre')
    fireEvent.click(screen.getByText('Voltar para o email'))
    expect(appScreen()).toBe('mail')
  })
})
