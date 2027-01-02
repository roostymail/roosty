# Running Roosty Mail locally

## With Docker (recommended)

Requirements: Docker with Compose.

```sh
docker compose up --build -d
```

This starts three containers:

| Service | What it does |
|---|---|
| `roosty` | Roosty Mail on http://localhost:8080 |
| `greenmail` | A test IMAP/SMTP server with two mailboxes |
| `seed` | Delivers 7 sample emails once (including an XSS test message) |

Test accounts:

| Email | Password |
|---|---|
| `marina@roosty.test` | `roosty123` |
| `ana@roosty.test` | `roosty123` |

First run:

1. Open http://localhost:8080/admin/setup.
2. Enter the setup code `roosty-local-setup` (in production the code is random and printed in `docker compose logs roosty`).
3. Create the admin account and finish the wizard. The mail server fields are locked because they come from environment variables in `docker-compose.yml`.
4. Sign in to the webmail at http://localhost:8080 with one of the test accounts.

Send mail between `marina@` and `ana@` to see real-time delivery. Reset everything with `docker compose down -v`.

## Without Docker

Requirements: Go 1.27+, Node 22+.

```sh
docker compose -f deploy/dev/compose.mail.yml up -d   # test mail server + sample emails on ports 3143/3025
make web                                              # build the web app into the Go embed folder
cd server && ROOSTY_DEV=true ROOSTY_IMAP_HOST=127.0.0.1 ROOSTY_IMAP_PORT=3143 ROOSTY_IMAP_SECURITY=none \
  ROOSTY_SMTP_HOST=127.0.0.1 ROOSTY_SMTP_PORT=3025 ROOSTY_SMTP_SECURITY=none \
  ROOSTY_LISTEN=:8090 go run ./cmd/roosty
```

For frontend work, run `npm run dev` in `web/` (Vite on :5173 proxies `/api` to :8090).

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `ROOSTY_LISTEN` | `:8080` | HTTP listen address |
| `ROOSTY_DATA_DIR` | `./data` (`/data` in Docker) | SQLite database, uploads and logos |
| `ROOSTY_SETUP_TOKEN` | random | First-run setup code |
| `ROOSTY_IMAP_HOST` / `_PORT` / `_SECURITY` | | IMAP server; security is `tls` or `starttls` (`none` only with `ROOSTY_DEV=true`) |
| `ROOSTY_DEV` | | `true` enables development mode, which allows mail servers without encryption. Never set it in production: passwords would travel in clear text |
| `ROOSTY_SMTP_HOST` / `_PORT` / `_SECURITY` | | SMTP submission server |
| `ROOSTY_TLS_SKIP_VERIFY` | `false` | Accept invalid certificates (testing only) |
| `ROOSTY_ACCESS_MODE` | `domains` | `domains` or `list` |
| `ROOSTY_ALLOWED_DOMAINS` | | Comma-separated domains allowed to sign in |
| `ROOSTY_ALLOWED_ACCOUNTS` | | Comma-separated addresses (with `list` mode) |
| `ROOSTY_BRAND_NAME` / `ROOSTY_BRAND_ACCENT` / `ROOSTY_DEFAULT_THEME` | | Branding defaults |
| `ROOSTY_LOGIN_MAX_PER_IP` | `20` | Sign-in attempts accepted from one address in 10 minutes |
| `ROOSTY_LOGIN_MAX_PER_ACCOUNT` | `8` | Sign-in attempts accepted for one account in 10 minutes |
| `ROOSTY_TRUSTED_PROXIES` | `1` | Reverse proxies in front of Roosty that add to `X-Forwarded-For`. Set `0` when Roosty is reached directly |
| `ROOSTY_DEBUG` | `false` | Verbose logs |

Values set through environment variables are shown locked in the admin panel.

Put Roosty behind a reverse proxy with HTTPS in production (Traefik, Caddy or Nginx). Session cookies are marked `Secure` when the request arrives over HTTPS or with `X-Forwarded-Proto: https`.

## Tests

```sh
make test
```

### Interface tests

`npm test` in `web/` runs Vitest with jsdom. Files end in `.test.ts`, or `.test.tsx` when they render a component with [Solid Testing Library](https://github.com/solidjs/solid-testing-library).

- `src/test/server.ts` stands in for the Roosty server: `fakeServer({ 'Email/query': (args) => ... })` answers API calls, resolves `#key` references like the real one and keeps what was asked, so a test checks both what the screen shows and what was sent.
- `src/test/data.ts` has sample folders and messages with the project's fictional personas.
- `src/test/setup.ts` unmounts components after each test.

Test what the user sees and what reaches the server, not signals or internals. A test that passes on the first run proves little: break the code it covers and watch it fail before trusting it.

### Interface building blocks

Two pieces in `web/src/components/` are shared by every screen. Use them instead of the browser's own `prompt`, `confirm` or context menu; the browser walkthrough fails if a native dialog shows up.

- `Dialog.tsx`: `askText({ title, label, validate })` answers the typed text or `null`; `askConfirm({ title, message, danger })` answers yes or no; `askChoice({ title, label, options, create })` picks one of a list by typing; `showText({ title, text, note, action })` shows a text to read, always as text. One dialog at a time, focus kept inside and given back afterwards.
- `Menu.tsx`: `openMenu({ at, label, entries })` opens a context menu at a pointer position or below an element. Entries are actions, separators and one level of submenus; the keyboard follows the ARIA menu pattern.

What a message offers in its menu, folder by folder (`messageMenu`), and what a folder offers (`folderMenu`), is in `web/src/pages/mail/actions.ts`. Actions that take messages out of the list can be undone for a few seconds (`undoLast` in `store.ts`).

Lists that refresh (messages, folders) are drawn by id, not by object: a row or a folder button stays the same element when its data changes, so it keeps the keyboard focus and a click in progress.

Printing uses the `@media print` rules at the end of `styles.css`, which leave only the open message on the page. The message as the mail server has it comes from `GET /api/raw`, which only ever answers with a download.

## Security analysis

`make sast` runs two checks that CI also runs on every pull request:

- **gosec** (`make gosec`) reviews the Go code. A finding is fixed or, when it is a false alarm, marked on its line with `#nosec <rule> -- <reason>`. The reason is required.
- **Semgrep** (`make semgrep`, needs Docker) runs the project's own rules in `scripts/semgrep/roosty.yml`. They are decisions of this codebase, each with one reviewed place where it is allowed, if any: no HTML written into the page, no code built from strings, no navigation to an address taken from data, no outbound HTTP request outside the image proxy client, no starting other programs, no SQL assembled from pieces, no values marked as safe HTML. Each rule has examples next to it (`roosty.ts`, `roosty.tsx`, `roosty.go`) that are checked before the scan. A new exception is a line in the rule's `paths.exclude` and needs a security review.

Generic bug patterns are left to CodeQL, staticcheck and govulncheck.

## Container hardening

The image runs as an unprivileged user on a distroless base without a shell. Both `docker-compose.yml` and the deployment example in [`deploy/compose.example.yml`](../deploy/compose.example.yml) add the rest:

| Setting | Why |
|---|---|
| `read_only: true` | The root filesystem cannot be changed. The app only writes to the `/data` volume |
| `tmpfs: /tmp` | Scratch space in memory, gone on restart |
| `cap_drop: [ALL]` | The server listens on a high port and needs no Linux capability |
| `security_opt: no-new-privileges:true` | A process can never gain more privileges than it started with |

`scripts/check-hardening.sh` verifies a running container or a compose file. It runs in `make e2e` and in CI, so the browser walkthrough always exercises the app under these limits.

## HTTP security headers

Roosty sets these on every response, so a reverse proxy does not need to add them:

| Header | Value | Why |
|---|---|---|
| `Content-Security-Policy` | own origin only, no inline scripts | Scripts from an email or another site never run |
| `Cross-Origin-Opener-Policy` | `same-origin` | Other sites cannot keep a reference to a Roosty window |
| `Cross-Origin-Resource-Policy` | `same-origin` | Other sites cannot load Roosty responses as images, scripts or frames |
| `Cross-Origin-Embedder-Policy` | `require-corp` | Roosty only loads resources that opted in; remote images go through its own proxy |
| `Cache-Control` | `no-store` on the API | Mail data is never kept by the browser or a proxy. Attachments and images use a `private` cache |
| `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy` | strict values | No sniffing, no referrer, no framing by other sites, no device access |

One header belongs to the reverse proxy, because only it knows that the site is served over HTTPS: **HSTS**. Add it there once HTTPS works on the final domain:

```
Strict-Transport-Security: max-age=31536000; includeSubDomains
```

With Caddy that is `header Strict-Transport-Security "max-age=31536000; includeSubDomains"`; with nginx, `add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;`.

## Sign-in limits

Three things slow down password guessing:

- **Per address and per account.** At most 20 attempts from one address and 8 for one account in 10 minutes, both adjustable with the variables above. The administrator sign-in allows 10 attempts from one address in 15 minutes.
- **Progressive delay.** After three failures in a row for the same account from the same address, each further failure doubles the wait before the next attempt: 2 s, 4 s, 8 s and so on, up to 15 minutes. The answer is `429` with a `Retry-After` header. A successful sign-in clears it, and failures are forgotten after an hour. It is counted per account and address together, so someone guessing from elsewhere does not delay the owner of the account.
- **No hints about who has an account.** A wrong password, an address outside the allowed domains and a blocked account all get the same `401` and the same message, after about the same time. An unknown administrator name costs one password check, like a known one.

The client address comes from the connection. `X-Forwarded-For` is written by whoever sends the request, so it is read only when the connection comes from this machine or a private network, and only the entry added by your own proxy counts (the last one, or the N-th from the end with `ROOSTY_TRUSTED_PROXIES=N`). If Roosty is published without a reverse proxy, set `ROOSTY_TRUSTED_PROXIES=0` so the header is never read. Your proxy must append to the header or overwrite it, which is what Traefik, Caddy and Nginx (`$proxy_add_x_forwarded_for`) do.

The counters live in memory: they start again when the server restarts and are not shared between copies of the server.

## Sender checks

The name and address of a sender are written by whoever sends the message. The mail package cleans them and marks what looks deceptive (`server/internal/mail/sender.go`); the interface decides what to show (`web/src/lib/sender.ts`).

| Mark | When | What the reader sees |
|---|---|---|
| `name-is-address` | The name is, or carries, an email address other than the real one | The real address in place of the name, in the list and in the message, and a warning |
| `lookalike` | A domain label mixes alphabets, is written only in Cyrillic letters that look Latin, or is punycode that does not decode | A warning with the address in punycode |
| `hidden-chars` | Control, invisible or text-direction characters were removed from the name or address | A warning |
| `idn` | The domain uses international characters and none of the above | No warning; the punycode form next to the address |

## Logs

Logs never contain passwords, session cookies, message subjects or message content. Two tests keep it that way: one runs the real flows with every log line captured and searches for the secrets it used, the other reviews every logging call in the source. The only secret printed on purpose is the first-run setup code, once, so the operator can read it.

