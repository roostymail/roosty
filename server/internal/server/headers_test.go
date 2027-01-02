package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Cross-origin isolation (SEC-04): no other site may hold a window reference
// to Roosty, load its responses as a resource, or have Roosty load resources
// that did not opt in.
func TestIsolationHeaders_OnEveryKindOfResponse(t *testing.T) {
	ts, _ := newTestServer(t, "")
	c := newClient(t, ts.URL)
	for _, path := range []string{"/", "/assets/app.js", "/api/branding", "/api/me", "/api/nope", "/healthz", "/branding/logo/light", "/img/a/b", "/api/attachment?m=INBOX&id=1&part=1"} {
		_, _, h := c.do("GET", path, "", false)
		for k, want := range map[string]string{
			"Cross-Origin-Opener-Policy":   "same-origin",
			"Cross-Origin-Resource-Policy": "same-origin",
			"Cross-Origin-Embedder-Policy": "require-corp",
		} {
			if got := h.Get(k); got != want {
				t.Errorf("GET %s: %s = %q, want %q", path, k, got, want)
			}
		}
	}
}

// Every API answer, including the ones the router or the middleware write
// (404, 405, 401, 403), must tell browsers and proxies not to store it.
func TestAPI_NeverStored(t *testing.T) {
	ts, _ := newTestServer(t, "tok")
	c := newClient(t, ts.URL)
	cases := []struct {
		method, path, body string
		protect            bool
	}{
		{"GET", "/api/branding", "", false},
		{"GET", "/api/setup/status", "", false},
		{"GET", "/api/me", "", false},                     // 401
		{"GET", "/api/admin/settings", "", false},         // 401
		{"GET", "/api/nope", "", false},                   // 404
		{"DELETE", "/api/me", "", true},                   // 405 from the router
		{"POST", "/api/auth/login", `{}`, false},          // 403 CSRF
		{"POST", "/api/auth/login", `{"email":"x"`, true}, // 400 bad JSON
		{"POST", "/api", `{"calls":[]}`, true},            // 401
		{"GET", "/api/events", "", false},                 // 401
		{"POST", "/api/upload", "", true},                 // 401
		{"POST", "/api/admin/login", `{"username":"a","password":"b"}`, true},
	}
	for _, tc := range cases {
		code, _, h := c.do(tc.method, tc.path, tc.body, tc.protect)
		if got := h.Get("Cache-Control"); got != "no-store" {
			t.Errorf("%s %s (%d): Cache-Control = %q, want no-store", tc.method, tc.path, code, got)
		}
	}
}

// Message content that is cached for speed (attachments, inline images,
// proxied images) must never be cacheable by a shared proxy.
func TestMailContent_NeverPubliclyCached(t *testing.T) {
	ts, _ := newTestServer(t, "")
	c := newClient(t, ts.URL)
	for _, path := range []string{"/api/attachment?m=INBOX&id=1&part=1", "/api/inline?m=INBOX&id=1&cid=x", "/api/raw?m=INBOX&id=1", "/img/a/b"} {
		code, _, h := c.do("GET", path, "", false)
		cc := h.Get("Cache-Control")
		if cc == "" || strings.Contains(cc, "public") {
			t.Errorf("GET %s (%d): Cache-Control = %q, want no-store or private", path, code, cc)
		}
		if code == http.StatusOK {
			t.Errorf("GET %s answered 200 without a session", path)
		}
	}
}

// The default comes from the middleware, so an API handler that forgets to set
// Cache-Control is still never stored.
func TestAPI_NoStoreIsTheDefaultForHandlersThatSetNothing(t *testing.T) {
	_, srv := newTestServer(t, "")
	bare := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("x")) })
	for path, want := range map[string]string{"/api/future": "no-store", "/api": "no-store", "/img/a/b": "no-store", "/assets/app.js": ""} {
		rec := httptest.NewRecorder()
		srv.secureHeaders(bare).ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		if got := rec.Header().Get("Cache-Control"); got != want {
			t.Errorf("%s: Cache-Control = %q, want %q", path, got, want)
		}
	}
}
