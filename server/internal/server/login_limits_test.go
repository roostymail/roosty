package server

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestPeerIP(t *testing.T) {
	cases := []struct {
		name, remote, xff string
		hops              int
		want              string
	}{
		{"direct, no header", "203.0.113.9:1234", "", 1, "203.0.113.9"},
		{"public peer cannot name its own address", "203.0.113.9:1234", "1.2.3.4", 1, "203.0.113.9"},
		{"local proxy", "127.0.0.1:5", "198.51.100.7", 1, "198.51.100.7"},
		{"proxy in a private network", "172.18.0.2:5", "198.51.100.7", 1, "198.51.100.7"},
		{"client wrote the header first, proxy appended the truth", "172.18.0.2:5", "6.6.6.6, 198.51.100.7", 1, "198.51.100.7"},
		{"two proxies", "10.0.0.5:5", "6.6.6.6, 198.51.100.7, 10.0.0.9", 2, "198.51.100.7"},
		{"fewer entries than proxies", "10.0.0.5:5", "198.51.100.7", 2, "198.51.100.7"},
		{"header never trusted with zero proxies", "127.0.0.1:5", "198.51.100.7", 0, "127.0.0.1"},
		{"garbage in the header", "127.0.0.1:5", "not an ip", 1, "127.0.0.1"},
		{"garbage in the trusted position", "127.0.0.1:5", "198.51.100.7, <script>", 1, "127.0.0.1"},
		{"empty entries", "127.0.0.1:5", " , ", 1, "127.0.0.1"},
		{"IPv6 peer and client", "[::1]:80", "2001:db8::1", 1, "2001:db8::1"},
		{"IPv6 public peer", "[2001:db8::9]:80", "1.2.3.4", 1, "2001:db8::9"},
		{"header value with a port is not an address", "127.0.0.1:5", "198.51.100.7:4444", 1, "127.0.0.1"},
	}
	for _, c := range cases {
		if got := peerIP(c.remote, c.xff, c.hops); got != c.want {
			t.Errorf("%s: peerIP(%q, %q, %d) = %q, want %q", c.name, c.remote, c.xff, c.hops, got, c.want)
		}
	}
}

// clock is a hand-moved clock for the limiter.
type clock struct{ t time.Time }

func (c *clock) now() time.Time          { return c.t }
func (c *clock) advance(d time.Duration) { c.t = c.t.Add(d) }

func TestLimiter_ProgressiveDelay(t *testing.T) {
	ck := &clock{t: time.Unix(1_800_000_000, 0)}
	l := newLimiter()
	l.now = ck.now
	const k = "user:a@roosty.test"

	for i := 1; i <= freeFailures; i++ {
		if d := l.retryAfter(k); d != 0 {
			t.Fatalf("attempt %d must be free, got a wait of %v", i, d)
		}
		l.fail(k)
	}
	want := []time.Duration{2 * time.Second, 4 * time.Second, 8 * time.Second, 16 * time.Second}
	for i, w := range want {
		if d := l.retryAfter(k); d != w {
			t.Fatalf("after %d failures: wait = %v, want %v", freeFailures+i, d, w)
		}
		ck.advance(w - time.Second)
		if d := l.retryAfter(k); d != time.Second {
			t.Fatalf("one second before the end: wait = %v, want 1s", d)
		}
		ck.advance(time.Second)
		if d := l.retryAfter(k); d != 0 {
			t.Fatalf("after waiting %v: still %v to wait", w, d)
		}
		l.fail(k)
	}
	if d := l.retryAfter("user:other@roosty.test"); d != 0 {
		t.Errorf("another account is delayed by %v", d)
	}
}

func TestLimiter_DelayIsCappedAndForgotten(t *testing.T) {
	ck := &clock{t: time.Unix(1_800_000_000, 0)}
	l := newLimiter()
	l.now = ck.now
	const k = "user:a@roosty.test"
	for i := 0; i < 60; i++ {
		l.fail(k)
	}
	if d := l.retryAfter(k); d != maxFailDelay {
		t.Errorf("wait after 60 failures = %v, want the cap %v", d, maxFailDelay)
	}
	l.reset(k)
	if d := l.retryAfter(k); d != 0 {
		t.Errorf("a successful login must clear the delay, still %v", d)
	}
	for i := 0; i < 10; i++ {
		l.fail(k)
	}
	ck.advance(failMemory + time.Second)
	if d := l.retryAfter(k); d != 0 {
		t.Errorf("failures older than %v must be forgotten, still %v", failMemory, d)
	}
	l.fail(k)
	if d := l.retryAfter(k); d != 0 {
		t.Errorf("first failure after forgetting must be free, got %v", d)
	}
}

func TestLimiter_DoesNotGrowWithoutBound(t *testing.T) {
	ck := &clock{t: time.Unix(1_800_000_000, 0)}
	l := newLimiter()
	l.now = ck.now
	for i := 0; i < 3*sweepEvery; i++ {
		k := "user:" + strconv.Itoa(i) + "@x.test"
		l.allow(k, 5, time.Minute)
		l.fail(k)
		ck.advance(time.Second)
	}
	ck.advance(failMemory + time.Hour)
	for i := 0; i < sweepEvery+1; i++ {
		l.allow("ip:203.0.113.1", 1_000_000, time.Minute)
	}
	l.mu.Lock()
	hits, fails := len(l.hits), len(l.fails)
	l.mu.Unlock()
	if hits > 1 || fails > 0 {
		t.Errorf("expired entries were kept: %d windows, %d failure records", hits, fails)
	}
}

func loginAs(c *client, email, pass string) (int, map[string]any, http.Header) {
	return c.do("POST", "/api/auth/login", `{"email":"`+email+`","password":"`+pass+`"}`, true)
}

const genericLoginError = "email ou senha incorretos"

// An address that is not allowed, or blocked, must get the same answer as a
// wrong password: otherwise the login form tells who has an account here.
func TestLogin_DeniedAddressLooksLikeWrongPassword(t *testing.T) {
	ts, srv := newTestServer(t, "")
	srv.sleep = func(time.Duration) {}
	if err := srv.st.SetBlocked("bloqueada@roosty.test", true); err != nil {
		t.Fatal(err)
	}
	for _, email := range []string{"alguem@outro-dominio.test", "bloqueada@roosty.test"} {
		code, body, _ := loginAs(newClient(t, ts.URL), email, "qualquer-senha")
		if code != http.StatusUnauthorized || body["error"] != genericLoginError {
			t.Errorf("%s: got %d %v, want 401 %q", email, code, body, genericLoginError)
		}
	}
}

func TestLogin_DeniedAddressTakesAsLongAsARealAttempt(t *testing.T) {
	ts, srv := newTestServer(t, "")
	var slept []time.Duration
	srv.sleep = func(d time.Duration) { slept = append(slept, d) }
	loginAs(newClient(t, ts.URL), "alguem@outro-dominio.test", "x")
	if len(slept) != 1 || slept[0] < minDeniedDelay {
		t.Errorf("denied address answered without the delay of a real attempt: %v", slept)
	}
}

func TestLogin_RepeatedFailuresMustWait(t *testing.T) {
	ts, srv := newTestServer(t, "")
	ck := &clock{t: time.Unix(1_800_000_000, 0)}
	srv.limiter.now = ck.now
	srv.sleep = func(time.Duration) {}
	c := newClient(t, ts.URL)
	for i := 1; i <= freeFailures; i++ {
		if code, _, _ := loginAs(c, "alguem@outro-dominio.test", "x"); code != http.StatusUnauthorized {
			t.Fatalf("attempt %d = %d, want 401", i, code)
		}
	}
	code, body, h := loginAs(c, "alguem@outro-dominio.test", "x")
	if code != http.StatusTooManyRequests {
		t.Fatalf("attempt right after %d failures = %d %v, want 429", freeFailures, code, body)
	}
	if h.Get("Retry-After") != "2" {
		t.Errorf("Retry-After = %q, want 2", h.Get("Retry-After"))
	}
	// an attempt refused for being early does not make the wait longer
	if _, _, h := loginAs(c, "alguem@outro-dominio.test", "x"); h.Get("Retry-After") != "2" {
		t.Errorf("Retry-After after an early attempt = %q, want still 2", h.Get("Retry-After"))
	}
	ck.advance(2 * time.Second)
	if code, _, _ := loginAs(c, "alguem@outro-dominio.test", "x"); code != http.StatusUnauthorized {
		t.Errorf("after waiting = %d, want 401 (a normal failed attempt)", code)
	}
	// someone else, on the same connection, is not delayed
	if code, _, _ := loginAs(c, "outra@outro-dominio.test", "x"); code != http.StatusUnauthorized {
		t.Errorf("another address = %d, want 401", code)
	}
}

func TestLogin_LimitsAreConfigurable(t *testing.T) {
	ts, srv := newTestServerWith(t, Options{LoginMaxPerIP: 3})
	srv.sleep = func(time.Duration) {}
	c := newClient(t, ts.URL)
	for i := 0; i < 3; i++ {
		if code, _, _ := loginAs(c, strconv.Itoa(i)+"@outro-dominio.test", "x"); code != http.StatusUnauthorized {
			t.Fatalf("attempt %d = %d, want 401", i+1, code)
		}
	}
	if code, _, _ := loginAs(c, "9@outro-dominio.test", "x"); code != http.StatusTooManyRequests {
		t.Errorf("4th attempt from one address with a limit of 3 = %d, want 429", code)
	}
}

// With no proxy configured, a client cannot dodge the per-address limit by
// inventing X-Forwarded-For values.
func TestLogin_ForgedForwardedForDoesNotDodgeTheLimit(t *testing.T) {
	_, srv := newTestServerWith(t, Options{LoginMaxPerIP: 3, ProxyHops: -1})
	srv.sleep = func(time.Duration) {}
	last := 0
	for i := 0; i < 5; i++ {
		req := httptest.NewRequest("POST", "/api/auth/login", strings.NewReader(`{"email":"`+strconv.Itoa(i)+`@outro-dominio.test","password":"x"}`))
		req.RemoteAddr = "203.0.113.50:40000"
		req.Header.Set("X-Roosty", "1")
		req.Header.Set("X-Forwarded-For", "198.51.100."+strconv.Itoa(i))
		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, req)
		last = rec.Code
	}
	if last != http.StatusTooManyRequests {
		t.Errorf("5th attempt with a forged header = %d, want 429", last)
	}
}

// An unknown administrator name must cost one password check, like a known
// one: otherwise the response time tells which names exist.
func TestAdminLogin_UnknownNameCostsOnePasswordCheck(t *testing.T) {
	ts, _ := newTestServer(t, "tok")
	c := newClient(t, ts.URL)
	c.do("POST", "/api/setup/complete", `{"token":"tok","username":"admin","password":"long-password-1"}`, true)
	c.do("POST", "/api/admin/logout", "", true)
	calls := 0
	prev := checkPassword
	checkPassword = func(hash, pw string) bool { calls++; return prev(hash, pw) }
	t.Cleanup(func() { checkPassword = prev })

	for _, name := range []string{"admin", "ninguem"} {
		calls = 0
		code, body, _ := c.do("POST", "/api/admin/login", `{"username":"`+name+`","password":"wrong-password-1"}`, true)
		if code != http.StatusUnauthorized || calls != 1 {
			t.Errorf("%s: code=%d password checks=%d body=%v, want 401 and exactly 1 check", name, code, calls, body)
		}
	}
}
