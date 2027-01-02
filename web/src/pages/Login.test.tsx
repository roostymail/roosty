import { fireEvent, render, screen } from '@solidjs/testing-library'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Branding } from '../lib/api'
import { setBrand } from '../lib/state'
import { fakeServer, settle } from '../test/server'
import Login from './Login'

const branding = (patch: Partial<Branding> = {}) =>
  setBrand({
    name: 'Roosty Mail', accent: '', defaultTheme: 'claro', themes: [], loginTitle: '', loginMessage: '',
    links: { support: '', privacy: '' }, customCss: '', logos: [], version: 't', setupNeeded: false, ...patch,
  })

function fill(container: HTMLElement, email: string, password: string) {
  fireEvent.input(container.querySelector('#login-email')!, { target: { value: email } })
  fireEvent.input(container.querySelector('#login-password')!, { target: { value: password } })
}

describe('Login', () => {
  let where: { href: string }
  beforeEach(() => {
    branding()
    where = { href: '/login' }
    vi.stubGlobal('location', where)
  })

  it('sends what was typed and goes to the mailbox', async () => {
    const srv = fakeServer()
    srv.route('POST /api/auth/login', () => ({ body: { ok: true } }))
    const { container } = render(() => <Login />)
    fill(container, 'marina@roosty.test', 'senha-de-teste')
    fireEvent.submit(container.querySelector('form')!)
    await settle()
    expect(srv.requests).toEqual([{ route: 'POST /api/auth/login', body: { email: 'marina@roosty.test', password: 'senha-de-teste', remember: true } }])
    expect(where.href).toBe('/')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('sends the choice of not staying signed in', async () => {
    const srv = fakeServer()
    srv.route('POST /api/auth/login', () => ({ body: { ok: true } }))
    const { container } = render(() => <Login />)
    fill(container, 'marina@roosty.test', 'senha-de-teste')
    fireEvent.click(container.querySelector('#login-remember')!)
    fireEvent.submit(container.querySelector('form')!)
    await settle()
    expect(srv.requests[0].body.remember).toBe(false)
  })

  it('shows the refusal of the server and stays on the page', async () => {
    const srv = fakeServer()
    srv.route('POST /api/auth/login', () => ({ status: 401, body: { error: 'email ou senha incorretos' } }))
    const { container } = render(() => <Login />)
    fill(container, 'marina@roosty.test', 'errada')
    fireEvent.submit(container.querySelector('form')!)
    await settle()
    expect(screen.getByRole('alert').textContent).toBe('email ou senha incorretos')
    expect(where.href).toBe('/login')
    const button = screen.getByRole('button', { name: 'Entrar' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
  })

  it('blocks a second attempt while the first is on its way', async () => {
    const srv = fakeServer()
    srv.route('POST /api/auth/login', () => ({ status: 429, body: { error: 'muitas tentativas, aguarde' } }))
    const { container } = render(() => <Login />)
    fill(container, 'marina@roosty.test', 'errada')
    fireEvent.submit(container.querySelector('form')!)
    const button = container.querySelector('button[type=submit]') as HTMLButtonElement
    expect([button.disabled, button.textContent]).toEqual([true, 'Entrando…'])
    await settle()
    expect(screen.getByRole('alert').textContent).toBe('muitas tentativas, aguarde')
  })

  it('clears the old error when trying again', async () => {
    const srv = fakeServer()
    srv.route('POST /api/auth/login', () => ({ status: 401, body: { error: 'email ou senha incorretos' } }))
    const { container } = render(() => <Login />)
    fill(container, 'marina@roosty.test', 'errada')
    fireEvent.submit(container.querySelector('form')!)
    await settle()
    srv.route('POST /api/auth/login', () => ({ body: { ok: true } }))
    fireEvent.submit(container.querySelector('form')!)
    expect(screen.queryByRole('alert')).toBeNull()
    await settle()
    expect(where.href).toBe('/')
  })

  it('uses the texts and links of the instance, as text', () => {
    branding({ loginTitle: 'Correio da <b>Empresa</b>', loginMessage: 'Fale com o suporte.', links: { support: 'https://ajuda.exemplo.test', privacy: '' } })
    const { container } = render(() => <Login />)
    expect(screen.getByRole('heading').textContent).toBe('Correio da <b>Empresa</b>')
    expect(container.querySelector('h1 b')).toBeNull()
    const help = screen.getByText('Ajuda') as HTMLAnchorElement
    expect([help.getAttribute('href'), help.rel, help.target]).toEqual(['https://ajuda.exemplo.test', 'noopener noreferrer', '_blank'])
    expect(screen.queryByText('Privacidade')).toBeNull()
  })

  it('points to the first setup only while the instance is not configured', () => {
    const { unmount } = render(() => <Login />)
    expect(screen.queryByText('Abrir configuração inicial')).toBeNull()
    unmount()
    branding({ setupNeeded: true })
    render(() => <Login />)
    expect(screen.getByText('Abrir configuração inicial').getAttribute('href')).toBe('/admin/setup')
  })
})
