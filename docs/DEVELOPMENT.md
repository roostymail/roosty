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
| `ROOSTY_DEBUG` | `false` | Verbose logs |

Values set through environment variables are shown locked in the admin panel.

Put Roosty behind a reverse proxy with HTTPS in production (Traefik, Caddy or Nginx). Session cookies are marked `Secure` when the request arrives over HTTPS or with `X-Forwarded-Proto: https`.

## Tests

```sh
make test
```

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

## Logs

Logs never contain passwords, session cookies, message subjects or message content. Two tests keep it that way: one runs the real flows with every log line captured and searches for the secrets it used, the other reviews every logging call in the source. The only secret printed on purpose is the first-run setup code, once, so the operator can read it.

