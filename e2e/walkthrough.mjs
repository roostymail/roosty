// End-to-end walkthrough against a fresh stack (make e2e): setup wizard, login,
// reading, privacy, XSS isolation, attachments, reply, folders, dialogs, themes, mobile.
import puppeteer from 'puppeteer-core'

import { mkdirSync } from 'node:fs'

const B = process.env.ROOSTY_URL || 'http://localhost:8080'
const SETUP_CODE = process.env.ROOSTY_SETUP_TOKEN || 'roosty-local-setup'
const OUT = new URL('./artifacts/', import.meta.url).pathname
mkdirSync(OUT, { recursive: true })
const CHROME = process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome')
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-first-run', '--no-default-browser-check', '--no-sandbox'],
})
let failures = 0
const errors = []
const page = await browser.newPage()
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
// The app asks its questions in its own dialogs: a browser prompt or confirm is an error.
page.on('dialog', (d) => { errors.push('diálogo do navegador: ' + d.message()); d.dismiss() })
await page.setViewport({ width: 1440, height: 900 })
const shot = (n) => page.screenshot({ path: OUT + n + '.png' })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const clickText = async (sel, text) => {
  const els = await page.$$(sel)
  for (const el of els) {
    const t = await el.evaluate((e) => e.textContent.trim())
    if (t.includes(text)) { await el.click(); return true }
  }
  throw new Error(`não achei ${sel} com "${text}"`)
}
const step = async (name, fn) => {
  try { await fn(); console.log('OK  ', name) } catch (e) { failures++; console.log('FAIL', name, '-', e.message, (e.stack || '').split('\n').find((l) => l.includes('walkthrough.mjs:'))?.trim() || ''); await shot('fail-' + name.replace(/\W+/g, '-')) }
}

await step('setup: abrir assistente', async () => {
  await page.goto(B + '/admin/setup', { waitUntil: 'networkidle2' })
  await page.waitForSelector('#setup-token')
  await page.type('#setup-token', SETUP_CODE)
  await page.type('#setup-pass', 'roosty-admin-123')
  await page.type('#setup-pass2', 'roosty-admin-123')
  await shot('01-setup-conta')
  await clickText('button', 'Continuar')
})
await step('setup: testar servidor', async () => {
  await clickText('button', 'Testar conexão')
  await page.waitForSelector('.test-result', { timeout: 10000 })
  await wait(300)
  await shot('02-setup-servidor')
  await clickText('button', 'Continuar')
})
await step('setup: domínios e branding', async () => {
  await wait(200); await shot('03-setup-dominios'); await clickText('button', 'Continuar')
  await wait(200); await shot('04-setup-branding'); await clickText('button', 'Continuar')
  await wait(200); await shot('05-setup-revisar')
  await clickText('button', 'Concluir configuração')
  await page.waitForNavigation({ waitUntil: 'networkidle2' })
  await page.waitForSelector('.admin-main h1')
  await shot('06-admin-visao-geral')
})
await step('admin: branding', async () => {
  await clickText('.admin-nav button', 'Branding')
  await wait(400); await shot('07-admin-branding')
  await clickText('.admin-nav button', 'Domínios e contas')
  await wait(400); await shot('08-admin-contas')
})
await step('login do usuário', async () => {
  await page.goto(B + '/login', { waitUntil: 'networkidle2' })
  await page.waitForSelector('#login-email')
  await page.type('#login-email', 'marina@roosty.test')
  await page.type('#login-password', 'roosty123')
  await shot('09-login')
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }), clickText('button', 'Entrar')])
  await page.waitForSelector('.row', { timeout: 10000 })
  await wait(500); await shot('10-caixa-entrada')
})
await step('ler email com rastreador', async () => {
  await clickText('.row', 'Dokploy')
  await page.waitForSelector('.mail-frame', { timeout: 10000 })
  await wait(800); await shot('11-leitura-privacidade')
  await clickText('button', 'Mostrar imagens')
  await wait(1500); await shot('12-imagens-liberadas')
})
await step('email XSS isolado', async () => {
  await clickText('.row', 'XSS')
  await wait(1200)
  const inner = await page.$eval('.mail-frame', (f) => f.contentDocument.body.innerHTML)
  if (/<script|onerror|javascript:|<svg|<form|<iframe/i.test(inner)) throw new Error('conteúdo ativo encontrado: ' + inner.slice(0, 200))
  await shot('13-xss')
})
await step('email com anexo e imagem embutida', async () => {
  await clickText('.row', 'Ana Ribeiro'); await wait(1000); await shot('14-anexo')
  await clickText('.row', 'Novidades'); await wait(1200); await shot('15-cid')
})
await step('anexo perigoso pede confirmação', async () => {
  await clickText('.row', 'Fatura em atraso'); await wait(1000)
  const direct = await page.$$eval('.attachments a[href*="/api/attachment"]', (l) => l.length)
  if (direct) throw new Error('anexo perigoso com link direto de download')
  await clickText('.attachments .att', 'fatura.pdf.exe'); await wait(300)
  const warning = await page.$eval('.att-warning', (e) => e.textContent)
  if (!/pode executar programas/.test(warning)) throw new Error('aviso sem explicação: ' + warning)
  await shot('14b-anexo-perigoso')
  await clickText('.att-warning button', 'Cancelar'); await wait(200)
  if (await page.$('.att-warning')) throw new Error('aviso continuou aberto depois de cancelar')
  await clickText('.attachments .att', 'fatura.pdf.exe'); await wait(200)
  const href = await page.$eval('.att-warning a', (a) => a.getAttribute('href'))
  if (!/^\/api\/attachment\?/.test(href)) throw new Error('confirmação sem link de download: ' + href)
})
await step('remetente enganoso é avisado', async () => {
  const row = await page.$$eval('.row', (rows) => rows.find((r) => r.textContent.includes('Confirme seus dados'))?.querySelector('.row-from')?.textContent)
  if (row !== 'aviso@xn--bnco-53d.example') throw new Error('a lista mostra o nome falso do remetente: ' + row)
  await clickText('.row', 'Confirme seus dados'); await wait(1000)
  const shown = await page.$eval('.sender-info b', (e) => e.textContent)
  if (shown !== 'aviso@xn--bnco-53d.example') throw new Error('o leitor destaca o nome falso: ' + shown)
  const warning = await page.$eval('.sender-warning', (e) => e.textContent)
  if (!/endereço diferente/.test(warning) || !/imitar/.test(warning)) throw new Error('aviso incompleto: ' + warning)
  await shot('14c-remetente-enganoso')
  await clickText('.row', 'Ana Ribeiro'); await wait(800)
  if (await page.$('.sender-warning')) throw new Error('remetente honesto recebeu aviso')
})
await step('responder', async () => {
  await clickText('.row', 'Ana Ribeiro'); await wait(800)
  await clickText('.reader-actions button', 'Responder')
  await page.waitForSelector('.composer-editor')
  await page.click('.composer-editor')
  await page.keyboard.type('Perfeito, obrigado Ana! Enviado pelo Roosty.')
  await wait(300); await shot('16-composer')
  await clickText('.composer-foot button', 'Enviar')
  await page.waitForFunction(() => !document.querySelector('.composer'), { timeout: 10000 })
  await wait(600); await shot('17-enviado')
})
await step('pasta Enviados', async () => {
  await clickText('.nav-item', 'Enviados'); await wait(1200)
  const n = await page.$$eval('.row', (r) => r.length)
  if (n < 1) throw new Error('Enviados vazio')
  await shot('18-enviados')
})
await step('encaminhar com o anexo da mensagem original', async () => {
  await clickText('.nav-item', 'Entrada'); await wait(1200)
  await clickText('.row', 'Ana Ribeiro')
  await page.waitForFunction(() => [...document.querySelectorAll('.reader .att-name')].some((e) => e.textContent.includes('proposta-roosty.pdf')), { timeout: 8000 })
  await clickText('.reader-actions button', 'Encaminhar')
  await page.waitForSelector('.composer-editor')
  const kept = await page.$$eval('.composer-files .att-name', (l) => l.map((e) => e.textContent))
  if (kept.length !== 1 || kept[0] !== 'proposta-roosty.pdf') throw new Error('o anexo da original não está no encaminhamento: ' + JSON.stringify(kept))
  await page.type('#compose-to', 'ana@roosty.test')
  await page.click('.composer-editor', { offset: { x: 12, y: 12 } }) // a primeira linha, acima da mensagem citada
  await page.keyboard.type('Ana, segue de volta a proposta.')
  await wait(300); await shot('18a-encaminhar')
  await clickText('.composer-foot button', 'Enviar')
  await page.waitForFunction(() => !document.querySelector('.composer'), { timeout: 10000 })
  // a cópia em Enviados tem o arquivo, com os mesmos bytes da original
  const original = await page.evaluate(async () => {
    const a = [...document.querySelectorAll('.reader a.att, .reader .att a, .reader a[href*="/api/attachment"]')].find((e) => e.getAttribute('href')?.includes('/api/attachment'))
    return a ? (await (await fetch(a.getAttribute('href'))).arrayBuffer()).byteLength : -1
  })
  await clickText('.nav-item', 'Enviados'); await wait(1200)
  await clickText('.row', 'Fwd: Re: proposta do redesign')
  await page.waitForFunction(() => [...document.querySelectorAll('.reader .att-name')].some((e) => e.textContent.includes('proposta-roosty.pdf')), { timeout: 8000 })
  const sent = await page.evaluate(async () => {
    const a = [...document.querySelectorAll('.reader a[href*="/api/attachment"]')][0]
    return a ? (await (await fetch(a.getAttribute('href'))).arrayBuffer()).byteLength : -1
  })
  if (original <= 0 || sent !== original) throw new Error(`o anexo encaminhado tem ${sent} bytes e o original ${original}`)
  await shot('18a2-encaminhada')
  await page.click('.reader-bar [aria-label="Fechar"]'); await wait(300)
})
await step('nova pasta pelo diálogo', async () => {
  await page.click('.sidebar [aria-label="Nova pasta"]')
  await page.waitForSelector('.modal.dialog input')
  const focused = await page.evaluate(() => document.activeElement === document.querySelector('.modal.dialog input'))
  if (!focused) throw new Error('o campo do diálogo não recebeu o foco')
  await page.keyboard.type('Clientes')
  await wait(200); await shot('18b-nova-pasta')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => [...document.querySelectorAll('.sidebar .nav-item')].some((b) => b.textContent.includes('Clientes')), { timeout: 10000 })
  if (await page.$('.modal.dialog')) throw new Error('o diálogo ficou aberto')
})
await step('link no compositor pelo diálogo', async () => {
  await clickText('.compose-btn', 'Escrever')
  await page.waitForSelector('.composer-editor')
  await page.click('.composer-editor')
  await page.keyboard.type('Veja o site')
  await page.evaluate(() => getSelection().selectAllChildren(document.querySelector('.composer-editor')))
  await page.click('.composer-tools [aria-label="Link"]')
  await page.waitForSelector('.modal.dialog input')
  await page.keyboard.type('roosty.dev')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.modal.dialog [role="alert"]')
  await wait(200); await shot('18c-link-recusado')
  await page.$eval('.modal.dialog input', (el) => el.select())
  await page.keyboard.type('https://roosty.dev')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.composer-editor a[href="https://roosty.dev"]', { timeout: 5000 })
  const linked = await page.$eval('.composer-editor a', (a) => a.textContent)
  if (linked !== 'Veja o site') throw new Error('o link ficou em "' + linked + '", não no texto selecionado')
  const back = await page.evaluate(() => document.querySelector('.composer-editor').contains(document.activeElement) || document.activeElement === document.querySelector('.composer-editor'))
  if (!back) throw new Error('o foco não voltou para o texto da mensagem')
  await shot('18d-link-inserido')
  await page.click('.composer [aria-label="Descartar"]')
})
await step('menu de contexto da mensagem', async () => {
  await clickText('.nav-item', 'Entrada'); await wait(1200)
  const onScreen = async () => {
    const r = await page.$eval('.ctx-menu', (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom, innerWidth, innerHeight] })
    if (r[0] < 0 || r[1] < 0 || r[2] > r[4] || r[3] > r[5]) throw new Error('o menu saiu da tela: ' + r.join(', '))
  }
  // botão direito: abre no ponteiro, com o foco na primeira ação, sem abrir a mensagem
  await clickText('.row', 'GitHub').catch(() => {})
  await page.keyboard.press('u'); await wait(200)
  const row = (await page.$$('.row'))[1]
  await row.click({ button: 'right' })
  await page.waitForSelector('.ctx-menu[role="menu"]')
  const first = await page.evaluate(() => document.activeElement.querySelector('.ctx-label')?.textContent)
  if (first !== 'Abrir') throw new Error('o foco não está na primeira ação: ' + first)
  if (await page.$('.reader .subject')) throw new Error('o clique direito abriu a mensagem')
  await onScreen()
  await wait(150); await shot('18e-menu-contexto')
  await page.keyboard.press('Escape')
  if (await page.$('.ctx-menu')) throw new Error('Esc não fechou o menu')
  // perto da borda de baixo o menu vira para cima
  await page.setViewport({ width: 1440, height: 430 }); await wait(200)
  await (await page.$$('.row'))[2].click({ button: 'right' })
  await page.waitForSelector('.ctx-menu'); await onScreen()
  await shot('18f-menu-na-borda')
  await page.setViewport({ width: 1440, height: 900 }); await wait(200)
  if (await page.$('.ctx-menu')) throw new Error('o menu ficou aberto depois de a janela mudar de tamanho')
  // teclado: Shift+F10 abre, uma letra vai até a ação, Enter escolhe
  const stars = () => page.$$eval('.row .star.on', (l) => l.length)
  const before = await stars()
  await page.focus('.row')
  await page.keyboard.down('Shift'); await page.keyboard.press('F10'); await page.keyboard.up('Shift')
  await page.waitForSelector('.ctx-menu')
  await page.keyboard.press('a')
  const at = await page.evaluate(() => document.activeElement.querySelector('.ctx-label')?.textContent)
  if (at !== 'Adicionar aos favoritos') throw new Error('a letra levou para: ' + at)
  await page.keyboard.press('Enter'); await wait(400)
  if ((await stars()) !== before + 1) throw new Error('a mensagem não foi para os favoritos')
  const back = await page.evaluate(() => document.activeElement.classList.contains('row'))
  if (!back) throw new Error('o foco não voltou para a mensagem')
  // botão "mais ações" e uma ação que tira a mensagem da lista
  const n = await page.$$eval('.row', (r) => r.length)
  let lucas
  for (const r of await page.$$('.row')) if ((await r.evaluate((e) => e.textContent)).includes('Lucas Martins')) lucas = r
  if (!lucas) throw new Error('não achei a mensagem de Lucas Martins')
  await lucas.hover()
  await (await lucas.$('[aria-label="Mais ações"]')).click()
  await page.waitForSelector('.ctx-menu'); await onScreen()
  await clickText('.ctx-item', 'Arquivar')
  await page.waitForFunction((n) => document.querySelectorAll('.row').length === n - 1, { timeout: 5000 }, n)
  await wait(300); await shot('18g-arquivada-pelo-menu')
})
await step('seleção múltipla e ações em lote', async () => {
  await clickText('.nav-item', 'Entrada'); await wait(1200)
  const rowWith = async (text) => {
    for (const r of await page.$$('.row')) if ((await r.evaluate((e) => e.textContent)).includes(text)) return r
    throw new Error('não achei a mensagem: ' + text)
  }
  const count = () => page.$$eval('.row.picked', (l) => l.length)
  const barText = () => page.$eval('.list-head', (e) => e.textContent)
  const total = await page.$$eval('.row', (r) => r.length)
  // caixa de seleção aparece ao passar o mouse; marcar não abre a mensagem
  const news = await rowWith('Roosty Newsletter')
  await news.hover()
  await (await news.$('input.pick')).click()
  if ((await count()) !== 1 || !(await barText()).includes('1 selecionada')) throw new Error('a caixa não selecionou a mensagem')
  if (await page.$('.reader .subject')) throw new Error('selecionar abriu a mensagem')
  // ⌘/Ctrl+clique soma, Shift+clique pega o intervalo
  await page.keyboard.down('Meta'); await (await rowWith('Dokploy')).click(); await page.keyboard.up('Meta')
  if ((await count()) !== 2) throw new Error('⌘+clique não somou à seleção')
  await shot('18h-selecao')
  await page.keyboard.down('Shift'); await (await rowWith('MXroute')).click(); await page.keyboard.up('Shift')
  if ((await count()) < 3) throw new Error('Shift+clique não pegou o intervalo')
  // Esc solta tudo; Ctrl+A pega todas
  await page.keyboard.press('Escape')
  if ((await count()) !== 0) throw new Error('Esc não limpou a seleção')
  await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control')
  if ((await count()) !== total || !(await barText()).includes(total + ' selecionadas')) throw new Error('Ctrl+A não selecionou todas')
  await page.click('[aria-label="Limpar seleção"]')
  // menu de contexto dentro da seleção vale para todas
  await (await (await rowWith('Roosty Newsletter')).$('input.pick')).click()
  await page.keyboard.down('Meta'); await (await rowWith('Financeiro Exemplo')).click(); await page.keyboard.up('Meta')
  await (await rowWith('Financeiro Exemplo')).click({ button: 'right' })
  await page.waitForSelector('.ctx-menu')
  const title = await page.$eval('.ctx-title', (e) => e.textContent)
  if (title !== '2 mensagens') throw new Error('título do menu em lote: ' + title)
  await wait(150); await shot('18i-menu-em-lote')
  await page.keyboard.press('Escape')
  // a barra age nas duas de uma vez
  await page.click('.list-head [aria-label="Excluir"]')
  await page.waitForFunction((n) => document.querySelectorAll('.row').length === n - 2, { timeout: 5000 }, total)
  await page.waitForFunction(() => document.body.textContent.includes('2 mensagens movidas para a Lixeira'), { timeout: 5000 })
  if ((await count()) !== 0) throw new Error('a seleção ficou depois de excluir')
  await shot('18j-excluidas-em-lote')
})
await step('mover para uma pasta, existente e nova', async () => {
  await clickText('.nav-item', 'Entrada'); await wait(1200)
  const rowWith = async (text) => {
    for (const r of await page.$$('.row')) if ((await r.evaluate((e) => e.textContent)).includes(text)) return r
    throw new Error('não achei a mensagem: ' + text)
  }
  const options = () => page.$$eval('.picker-option', (l) => l.map((e) => e.textContent))
  const inFolder = async (folder, text) => {
    await clickText('.nav-item', folder); await wait(1200)
    await rowWith(text)
    await clickText('.nav-item', 'Entrada'); await wait(1200)
  }
  let total = await page.$$eval('.row', (r) => r.length)
  // pelo menu, com o teclado: busca sem acento nem maiúscula, Enter escolhe
  await (await rowWith('Teste de Seguranca')).click({ button: 'right' })
  await page.waitForSelector('.ctx-menu')
  await clickText('.ctx-item', 'Mover para')
  await page.waitForSelector('.picker [role="combobox"]')
  const all = await options()
  if (all.includes('Entrada') || !all.includes('Clientes')) throw new Error('pastas oferecidas: ' + all.join(', '))
  await shot('18k-mover-para')
  await page.keyboard.type('CLIEN')
  if ((await options()).join('|') !== 'Clientes|Criar a pasta “CLIEN”') throw new Error('filtro: ' + (await options()).join('|'))
  await page.keyboard.press('Enter')
  await page.waitForFunction((n) => document.querySelectorAll('.row').length === n - 1, { timeout: 5000 }, total)
  await page.waitForFunction(() => document.body.textContent.includes('Movida para Clientes'), { timeout: 5000 })
  await inFolder('Clientes', 'Teste de Seguranca')
  // atalho v com uma mensagem aberta, criando a pasta na hora
  total = await page.$$eval('.row', (r) => r.length)
  await (await rowWith('aviso@')).click(); await wait(1000)
  await page.keyboard.press('v')
  await page.waitForSelector('.picker [role="combobox"]')
  await page.keyboard.type('Suspeitas')
  if ((await options()).join('|') !== 'Criar a pasta “Suspeitas”') throw new Error('oferta de criar: ' + (await options()).join('|'))
  await shot('18l-mover-criando-pasta')
  await page.keyboard.press('Enter')
  await page.waitForFunction((n) => document.querySelectorAll('.row').length === n - 1, { timeout: 8000 }, total)
  await page.waitForFunction(() => document.body.textContent.includes('Movida para Suspeitas'), { timeout: 5000 })
  await inFolder('Suspeitas', 'aviso@')
})
await step('desfazer', async () => {
  await clickText('.nav-item', 'Entrada'); await wait(1200)
  const rowWith = async (text) => {
    for (const r of await page.$$('.row')) if ((await r.evaluate((e) => e.textContent)).includes(text)) return r
    return null
  }
  const rowsAre = (n) => page.waitForFunction((n) => document.querySelectorAll('.row').length === n, { timeout: 8000 }, n)
  const says = (text) => page.waitForFunction((t) => [...document.querySelectorAll('.toast')].some((e) => e.textContent.includes(t)), { timeout: 8000 }, text)
  const total = await page.$$eval('.row', (r) => r.length)
  // arquivar com o atalho e desfazer pelo botão do aviso
  await (await rowWith('GitHub')).click(); await wait(1000)
  await page.keyboard.press('e')
  await rowsAre(total - 1); await says('Mensagem arquivada')
  await shot('18m-aviso-com-desfazer')
  await clickText('.toast button', 'Desfazer')
  await says('Ação desfeita'); await rowsAre(total)
  if (!(await rowWith('GitHub'))) throw new Error('a mensagem arquivada não voltou para a Entrada')
  // excluir com o atalho e desfazer com Ctrl+Z
  await (await rowWith('Ana Ribeiro')).click(); await wait(1000)
  await page.keyboard.press('#')
  await rowsAre(total - 1); await says('Movida para a Lixeira')
  await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control')
  await says('Ação desfeita'); await rowsAre(total)
  if (!(await rowWith('Ana Ribeiro'))) throw new Error('a mensagem excluída não voltou para a Entrada')
  await clickText('.nav-item', 'Lixeira'); await wait(1200)
  if (await rowWith('Ana Ribeiro')) throw new Error('a mensagem continua na Lixeira depois de desfazer')
  await clickText('.nav-item', 'Entrada'); await wait(1200)
})
await step('ações da pasta: marcar todas como lidas e esvaziar a Lixeira', async () => {
  const says = (text) => page.waitForFunction((t) => [...document.querySelectorAll('.toast')].some((e) => e.textContent.includes(t)), { timeout: 8000 }, text)
  const folderMenu = async () => { await page.click('.list-head [aria-label="Ações da pasta"]'); await page.waitForSelector('.ctx-menu[role="menu"]') }
  // Entrada: todas como lidas, na lista e no contador da barra lateral
  if (!(await page.$('.row.unread'))) throw new Error('o passo precisa de uma mensagem não lida na Entrada')
  await folderMenu()
  await clickText('.ctx-menu [role="menuitem"]', 'Marcar todas como lidas')
  await says('Todas as mensagens marcadas como lidas')
  if (await page.$('.row.unread')) throw new Error('ficou mensagem não lida na lista')
  if (await page.$('.sidebar .nav-item.active .count')) throw new Error('o contador da Entrada não zerou')
  await page.click('.list-head [aria-label="Atualizar"]'); await wait(1200)
  if (await page.$('.row.unread')) throw new Error('o servidor não marcou todas como lidas')
  // Lixeira: esvaziar pergunta antes e apaga tudo
  await clickText('.nav-item', 'Lixeira'); await wait(1200)
  const before = await page.$$eval('.row', (r) => r.length)
  if (!before) throw new Error('o passo precisa de mensagens na Lixeira')
  await folderMenu()
  await shot('18n-acoes-da-pasta')
  await clickText('.ctx-menu [role="menuitem"]', 'Esvaziar Lixeira')
  await page.waitForSelector('.modal.dialog')
  await shot('18o-esvaziar-lixeira')
  if ((await page.$$eval('.row', (r) => r.length)) !== before) throw new Error('esvaziou antes da confirmação')
  await clickText('.modal.dialog button', 'Esvaziar')
  await says('Lixeira esvaziada')
  await page.click('.list-head [aria-label="Atualizar"]'); await wait(1200)
  if (await page.$$eval('.row', (r) => r.length)) throw new Error('a Lixeira não ficou vazia no servidor')
  await clickText('.nav-item', 'Entrada'); await wait(1200)
})
await step('mais ações da mensagem: código-fonte e arquivo .eml', async () => {
  // a mensagem de teste de XSS, movida antes para a pasta Clientes
  await clickText('.nav-item', 'Clientes'); await wait(1200)
  const row = await page.$('.row')
  if (!row) throw new Error('o passo precisa da mensagem de teste na pasta Clientes')
  await row.click({ button: 'right' })
  await page.waitForSelector('.ctx-menu[role="menu"]')
  await clickText('.ctx-menu [role="menuitem"]', 'Mais')
  await page.waitForFunction(() => [...document.querySelectorAll('.ctx-menu [role="menuitem"]')].some((e) => e.textContent.includes('Ver código-fonte')), { timeout: 5000 })
  await shot('18s-submenu-mais')
  await clickText('.ctx-menu [role="menuitem"]', 'Ver código-fonte')
  await page.waitForSelector('.dialog.viewer .viewer-text')
  const seen = await page.$eval('.dialog.viewer .viewer-text', (e) => ({ text: e.textContent, children: e.children.length, focused: document.activeElement === e }))
  if (!/^Subject: /m.test(seen.text) || !seen.text.includes('<script')) throw new Error('o código-fonte não mostra os cabeçalhos e o HTML original como texto')
  if (seen.children || (await page.$('.dialog.viewer script, .dialog.viewer img'))) throw new Error('o código-fonte virou marcação na página')
  if (!seen.focused) throw new Error('o foco não foi para o texto')
  await shot('18t-codigo-fonte')
  // o arquivo .eml sai do servidor só como download
  const eml = await page.evaluate(async () => {
    const m = /id=(\d+)/.exec(performance.getEntriesByType('resource').map((r) => r.name).filter((n) => n.includes('/api/raw?')).pop() || '')
    const res = await fetch(`/api/raw?m=Clientes&id=${m ? m[1] : 0}`)
    return { status: res.status, type: res.headers.get('content-type'), disp: res.headers.get('content-disposition'), csp: res.headers.get('content-security-policy'), sniff: res.headers.get('x-content-type-options') }
  })
  if (eml.status !== 200 || eml.type !== 'message/rfc822' || !/^attachment; filename=mensagem-\d+\.eml$/.test(eml.disp || '') || !(eml.csp || '').includes('sandbox') || eml.sniff !== 'nosniff') {
    throw new Error('o .eml não sai como download protegido: ' + JSON.stringify(eml))
  }
  await page.keyboard.press('Escape')
  if (await page.$('.dialog.viewer')) throw new Error('Esc não fechou o código-fonte')
  await clickText('.nav-item', 'Entrada'); await wait(1200)
})
await step('imprimir uma mensagem', async () => {
  // a impressão de verdade abriria a janela do sistema: aqui ela só é contada, com o que havia na tela na hora
  await page.evaluate(() => {
    window.__prints = []
    window.print = () => {
      const f = document.querySelector('.mail-frame')
      window.__prints.push({ subject: document.querySelector('.reader .subject')?.textContent || '', body: f?.contentDocument?.body?.textContent || '', height: f?.offsetHeight || 0 })
    }
  })
  let target
  for (const r of await page.$$('.row')) if ((await r.evaluate((e) => e.textContent)).includes('Ana Ribeiro')) target = r
  if (!target) throw new Error('o passo precisa da mensagem de Ana Ribeiro na Entrada')
  if (await page.$('.reader .subject')) throw new Error('o passo começa sem mensagem aberta')
  await target.click({ button: 'right' })
  await page.waitForSelector('.ctx-menu[role="menu"]')
  await clickText('.ctx-menu [role="menuitem"]', 'Mais')
  await page.waitForFunction(() => [...document.querySelectorAll('.ctx-menu [role="menuitem"]')].some((e) => e.textContent.includes('Imprimir')), { timeout: 5000 })
  await clickText('.ctx-menu [role="menuitem"]', 'Imprimir')
  await page.waitForFunction(() => window.__prints.length === 1, { timeout: 8000 })
  const printed = (await page.evaluate(() => window.__prints))[0]
  if (!printed.subject.includes('proposta do redesign') || !printed.body.includes('Fechado') || printed.height < 40) {
    throw new Error('imprimiu antes de a mensagem estar na tela: ' + JSON.stringify(printed))
  }
  // no papel: só a mensagem, em preto no branco, do tamanho que precisar
  await page.emulateMediaType('print')
  const paper = await page.evaluate(() => {
    const shown = (sel) => [...document.querySelectorAll(sel)].some((e) => getComputedStyle(e).display !== 'none' && e.getClientRects().length)
    const scroll = getComputedStyle(document.querySelector('.reader-scroll'))
    return {
      chrome: ['.topbar', '.sidebar', '.list', '.reader-bar', '.quick-reply', '.toasts'].filter(shown),
      reader: shown('.reader .subject') && shown('.mail-frame') && shown('.sender'),
      overflow: scroll.overflowY, background: getComputedStyle(document.body).backgroundColor,
    }
  })
  await shot('18u-impressao')
  await page.emulateMediaType('screen')
  if (paper.chrome.length) throw new Error('vai para o papel o que não é da mensagem: ' + paper.chrome.join(', '))
  if (!paper.reader) throw new Error('a mensagem não aparece na impressão')
  if (paper.overflow !== 'visible' || paper.background !== 'rgb(255, 255, 255)') throw new Error('impressão cortada ou com fundo: ' + JSON.stringify(paper))
  await page.keyboard.press('Escape'); await wait(300)
})
await step('menu de contexto das pastas: subpasta, renomear e excluir', async () => {
  const says = (text) => page.waitForFunction((t) => [...document.querySelectorAll('.toast')].some((e) => e.textContent.includes(t)), { timeout: 8000 }, text)
  const folder = async (name) => {
    for (const el of await page.$$('.sidebar .nav-item')) if ((await el.evaluate((e) => e.querySelector('.grow')?.textContent)) === name) return el
    return null
  }
  const listed = (name, yes = true) => page.waitForFunction((n, yes) => [...document.querySelectorAll('.sidebar .nav-item .grow')].some((e) => e.textContent === n) === yes, { timeout: 8000 }, name, yes)
  const menuOf = async (name) => { await (await folder(name)).click({ button: 'right' }); await page.waitForSelector('.ctx-menu[role="menu"]') }
  const typeName = async (text) => {
    await page.waitForSelector('.modal.dialog input')
    await page.$eval('.modal.dialog input', (el) => el.select())
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
  }
  // uma pasta do sistema não pode ser renomeada nem excluída
  await menuOf('Arquivo')
  const system = await page.$$eval('.ctx-menu .ctx-label', (l) => l.map((e) => e.textContent))
  if (system.some((t) => t.includes('Renomear') || t.includes('Excluir pasta'))) throw new Error(`pasta do sistema oferece: ${system.join(', ')}`)
  await page.keyboard.press('Escape')
  // subpasta dentro de uma pasta criada antes
  await menuOf('Clientes')
  await shot('18p-menu-da-pasta')
  await clickText('.ctx-menu [role="menuitem"]', 'Nova subpasta')
  await typeName('Ativos')
  await says('Pasta criada'); await listed('Ativos')
  // com subpasta, a pasta de cima não pode ser excluída
  await menuOf('Clientes')
  const del = await page.$$eval('.ctx-menu [role="menuitem"]', (l) => l.filter((e) => e.textContent.includes('Excluir pasta')).map((e) => e.getAttribute('aria-disabled')))
  if (del[0] !== 'true') throw new Error('"Excluir pasta" deveria estar desativado numa pasta com subpastas')
  await page.keyboard.press('Escape')
  // renomear a pasta aberta: ela continua aberta com o nome novo, e a subpasta vai junto
  await (await folder('Clientes')).click(); await wait(1000)
  await menuOf('Clientes')
  await clickText('.ctx-menu [role="menuitem"]', 'Renomear')
  await typeName('Contas')
  await says('Pasta renomeada'); await listed('Contas'); await listed('Clientes', false); await listed('Ativos')
  await page.waitForFunction(() => document.querySelector('.list-head h2')?.textContent === 'Contas', { timeout: 8000 })
  await shot('18q-pasta-renomeada')
  // excluir a subpasta e depois a pasta aberta: volta para a Entrada
  await menuOf('Ativos')
  await clickText('.ctx-menu [role="menuitem"]', 'Excluir pasta')
  await page.waitForSelector('.modal.dialog')
  await clickText('.modal.dialog button', 'Excluir')
  await says('Pasta excluída'); await listed('Ativos', false)
  await wait(400)
  await menuOf('Contas')
  await clickText('.ctx-menu [role="menuitem"]', 'Excluir pasta')
  await page.waitForSelector('.modal.dialog')
  await shot('18r-excluir-pasta')
  await clickText('.modal.dialog button', 'Excluir')
  await listed('Contas', false)
  await page.waitForFunction(() => document.querySelector('.list-head h2')?.textContent === 'Entrada', { timeout: 8000 })
})
await step('rascunho: salvar, continuar escrevendo e enviar', async () => {
  const drafts = () => page.$$eval('.row', (l) => l.filter((r) => r.textContent.includes('Rascunho do passeio')).length)
  const openDraft = async () => {
    await clickText('.row', 'Rascunho do passeio')
    // o botão só fica disponível quando o texto do rascunho chegou
    await page.waitForFunction(() => [...document.querySelectorAll('.reader-actions button')].some((b) => b.textContent.includes('Continuar escrevendo') && !b.disabled), { timeout: 8000 })
    const answers = await page.$$eval('.reader-actions button', (l) => l.map((b) => b.textContent))
    if (answers.length !== 1) throw new Error('um rascunho não se responde nem se encaminha: ' + answers.join(', '))
    await clickText('.reader-actions button', 'Continuar escrevendo')
    await page.waitForSelector('.composer-editor')
  }
  const closed = () => page.waitForFunction(() => !document.querySelector('.composer'), { timeout: 10000 })
  // escrever e fechar: vira rascunho, com o destinatário e a cópia oculta
  await clickText('.compose-btn', 'Escrever')
  await page.waitForSelector('.composer-editor')
  await page.type('#compose-to', 'ana@roosty.test')
  await clickText('.composer button', 'Cc/Cco')
  await page.type('#compose-bcc', 'Ana Ribeiro <ana@roosty.test>') // quem já recebe: o passo não muda a Entrada
  await page.type('#compose-subject', 'Rascunho do passeio')
  await page.click('.composer-editor', { offset: { x: 12, y: 12 } })
  await page.keyboard.type('Primeira versão.')
  await page.click('.composer [aria-label="Fechar e salvar rascunho"]')
  await closed()
  // a pasta nasce com o primeiro rascunho: aparece na barra lateral assim que a lista de pastas volta
  await page.waitForFunction(() => [...document.querySelectorAll('.sidebar .nav-item')].some((b) => b.textContent.includes('Rascunhos')), { timeout: 10000 })
  await clickText('.nav-item', 'Rascunhos')
  await page.waitForFunction(() => [...document.querySelectorAll('.row')].some((r) => r.textContent.includes('Rascunho do passeio')), { timeout: 10000 })
  // continuar: volta como foi escrito
  await openDraft()
  const back = await page.evaluate(() => ({
    to: document.querySelector('#compose-to').value, bcc: document.querySelector('#compose-bcc')?.value,
    subject: document.querySelector('#compose-subject').value, text: document.querySelector('.composer-editor').textContent,
  }))
  if (back.to !== 'ana@roosty.test' || back.bcc !== 'Ana Ribeiro <ana@roosty.test>' || back.subject !== 'Rascunho do passeio' || !back.text.includes('Primeira versão.')) {
    throw new Error('o rascunho não voltou como foi escrito: ' + JSON.stringify(back))
  }
  await page.click('.composer-editor', { offset: { x: 12, y: 12 } })
  await page.keyboard.down('Control'); await page.keyboard.press('End'); await page.keyboard.up('Control')
  await page.keyboard.type(' Segunda versão.')
  await wait(200); await shot('19a-rascunho-continuado')
  // salvar de novo troca o rascunho, não cria outro
  await page.click('.composer [aria-label="Fechar e salvar rascunho"]')
  await closed()
  await page.waitForFunction(() => !document.querySelector('.reader .subject'), { timeout: 8000 })
  await wait(1200)
  if ((await drafts()) !== 1) throw new Error('salvar de novo deixou ' + (await drafts()) + ' rascunhos')
  // enviar tira o rascunho da pasta
  await openDraft()
  const text = await page.$eval('.composer-editor', (e) => e.textContent)
  if (!text.includes('Primeira versão.') || !text.includes('Segunda versão.')) throw new Error('a segunda versão não foi salva: ' + text)
  await clickText('.composer-foot button', 'Enviar')
  await closed()
  await page.waitForFunction(() => ![...document.querySelectorAll('.row')].some((r) => r.textContent.includes('Rascunho do passeio')), { timeout: 10000 })
  await shot('19b-rascunho-enviado')
  await clickText('.nav-item', 'Entrada'); await wait(1200)
})
await step('configurações: temas', async () => {
  await page.click('.account'); await wait(200)
  await clickText('.menu-item', 'Configurações'); await wait(500)
  await shot('19-config-aparencia')
  for (const t of ['Navy', 'Bege', 'Roxo', 'Preto']) {
    await clickText('.theme-card', t); await wait(300)
  }
  await clickText('.settings-nav button', 'Voltar'); await wait(400)
  await clickText('.nav-item', 'Entrada'); await wait(1200)
  await clickText('.row', 'MXroute'); await wait(1200)
  await shot('20-tema-preto')
})
await step('mobile', async () => {
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  await page.goto(B + '/', { waitUntil: 'networkidle2' })
  await page.waitForSelector('.row'); await wait(500)
  await page.evaluate(() => fetch('/api/prefs', { method: 'PUT', headers: { 'X-Roosty': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: 'bege' }) }))
  await page.reload({ waitUntil: 'networkidle2' }); await page.waitForSelector('.row'); await wait(500)
  await shot('21-mobile-lista')
  await clickText('.row', 'MXroute'); await wait(1200); await shot('22-mobile-leitura')
  await page.click('.reader-bar .icon-btn'); await wait(300)
  await page.click('.topbar .icon-btn'); await wait(400); await shot('23-mobile-menu')
})

console.log('\nErros no console:', errors.length ? errors : 'nenhum')
await browser.close()
if (failures || errors.length) process.exit(1)
