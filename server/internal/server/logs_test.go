package server

import (
	"bytes"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"log/slog"
	"net/url"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
)

// Logs must never carry passwords, session cookies, tokens, subjects or
// message content (SEC-17). Two guards: a run of the real flows with every log
// line captured, and a review of every logging call in the source.

type syncBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

// captureLogs sends everything logged during the test, debug level included,
// to a buffer.
func captureLogs(t *testing.T) *syncBuffer {
	t.Helper()
	buf := &syncBuffer{}
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(buf, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })
	return buf
}

// assertNoSecrets fails for every secret found in the captured logs.
func assertNoSecrets(t *testing.T, logs string, secrets map[string]string) {
	t.Helper()
	for name, secret := range secrets {
		if secret == "" {
			t.Errorf("%s is empty: the test would prove nothing", name)
			continue
		}
		if strings.Contains(logs, secret) {
			t.Errorf("%s leaked into the logs:\n%s", name, linesWith(logs, secret))
		}
	}
}

func linesWith(logs, needle string) string {
	var out []string
	for _, l := range strings.Split(logs, "\n") {
		if strings.Contains(l, needle) {
			out = append(out, "  "+l)
		}
	}
	return strings.Join(out, "\n")
}

func cookieValues(t *testing.T, c *client) map[string]string {
	t.Helper()
	u, _ := url.Parse(c.base)
	out := map[string]string{}
	for _, ck := range c.http.Jar.Cookies(u) {
		out["cookie "+ck.Name] = ck.Value
	}
	return out
}

func TestLogs_NoSecretsInSetupAdminAndLoginFlows(t *testing.T) {
	logs := captureLogs(t)
	const (
		setupToken = "setup-tok-7Jq2mX9v"
		adminPass  = "Adm1n-Pass-kT83vQz"
		wrongPass  = "Wr0ng-Pass-p0Lm55x"
		userPass   = "Us3r-Pass-9fGh2LwQ"
	)
	ts, _ := newTestServer(t, setupToken)
	c := newClient(t, ts.URL)

	settingsJSON := `{"mail":{"imap":{"host":"127.0.0.1","port":1,"security":"tls"},"smtp":{"host":"127.0.0.1","port":1,"security":"tls"}},"access":{"mode":"domains","domains":["roosty.test"]}}`
	c.do("POST", "/api/setup/complete", `{"token":"`+wrongPass+`","username":"admin","password":"`+adminPass+`"}`, true)
	if code, body, _ := c.do("POST", "/api/setup/complete", `{"token":"`+setupToken+`","username":"admin","password":"`+adminPass+`","settings":`+settingsJSON+`}`, true); code != 200 {
		t.Fatalf("setup: %d %v", code, body)
	}
	c.do("POST", "/api/admin/logout", "", true)
	c.do("POST", "/api/admin/login", `{"username":"admin","password":"`+wrongPass+`"}`, true)
	if code, body, _ := c.do("POST", "/api/admin/login", `{"username":"admin","password":"`+adminPass+`"}`, true); code != 200 {
		t.Fatalf("admin login: %d %v", code, body)
	}
	c.do("GET", "/api/admin/settings", "", false)
	c.do("PUT", "/api/admin/settings", `{"branding":{"name":"<script>`+adminPass+`</script>"}}`, true)
	c.do("POST", "/api/admin/test", settingsJSON, true)
	// The mail server is unreachable, so this login ends in a logged error.
	c.do("POST", "/api/auth/login", `{"email":"marina@roosty.test","password":"`+userPass+`"}`, true)
	c.do("POST", "/api/auth/login", `{"email":"marina@roosty.test","password":"`+userPass+`","bogus":true}`, true)

	out := logs.String()
	if !strings.Contains(out, "imap login") {
		t.Fatalf("the failed mail login was not logged, so this test saw nothing:\n%s", out)
	}
	secrets := map[string]string{"admin password": adminPass, "wrong password": wrongPass, "user password": userPass}
	for k, v := range cookieValues(t, c) {
		secrets[k] = v
	}
	if len(secrets) < 4 {
		t.Fatal("no session cookie to look for")
	}
	assertNoSecrets(t, out, secrets)

	// The setup code is printed on purpose, once, so the operator can read it.
	if n := strings.Count(out, setupToken); n != 1 {
		t.Errorf("setup code appears %d times in the logs, want exactly once (the first-run line):\n%s", n, linesWith(out, setupToken))
	}
}

// sensitiveName matches identifiers and attribute keys that must not reach a
// logging call.
var sensitiveName = regexp.MustCompile(`(?i)passw|secret|creds|cookie|authoriz|token|subject|body|html|sealed|preview|snippet|raw`)

// The one logging call allowed to carry a token: the first-run setup code.
const setupLogMessage = "first-run setup required"

func TestLogs_NoLoggingCallMentionsSensitiveValues(t *testing.T) {
	root := filepath.Join("..", "..") // the server module
	fset := token.NewFileSet()
	calls := 0
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return err
		}
		f, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			return err
		}
		ast.Inspect(f, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			sel, ok := call.Fun.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			pkg, ok := sel.X.(*ast.Ident)
			if !ok || (pkg.Name != "slog" && pkg.Name != "log") || len(call.Args) == 0 {
				return true
			}
			calls++
			if lit, ok := call.Args[0].(*ast.BasicLit); ok && strings.Contains(lit.Value, setupLogMessage) {
				return true
			}
			for _, arg := range call.Args[1:] {
				ast.Inspect(arg, func(n ast.Node) bool {
					name := ""
					switch v := n.(type) {
					case *ast.Ident:
						name = v.Name
					case *ast.BasicLit:
						if v.Kind == token.STRING {
							name, _ = strconv.Unquote(v.Value)
						}
					}
					if name != "" && sensitiveName.MatchString(name) {
						t.Errorf("%s: logging call mentions %q; log an identifier or a count instead", fset.Position(call.Pos()), name)
					}
					return true
				})
			}
			return true
		})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if calls < 5 {
		t.Fatalf("found only %d logging calls: the walk is not reading the source", calls)
	}
}
