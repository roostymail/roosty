package server

import (
	"fmt"
	"math"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Defaults for login attempts in 10 minutes.
const (
	DefaultLoginMaxPerIP      = 20
	DefaultLoginMaxPerAccount = 8
	loginWindow               = 10 * time.Minute
)

// Progressive delay after failed logins: the first freeFailures cost nothing,
// then every failure doubles the wait before the next attempt (2 s, 4 s, 8 s…)
// up to maxFailDelay. A success clears it; failures older than failMemory are
// forgotten.
const (
	freeFailures = 3
	maxFailDelay = 15 * time.Minute
	failMemory   = time.Hour
	sweepEvery   = 1000 // calls between clean-ups of expired entries
)

// minDeniedDelay is the least time a login for an address without access
// takes, so it cannot be told apart from a wrong password by the clock.
const (
	minDeniedDelay     = 150 * time.Millisecond
	maxDeniedDelay     = 3 * time.Second
	defaultDeniedDelay = 300 * time.Millisecond
)

func orDefault(v, def int) int {
	if v == 0 {
		return def
	}
	return v
}

type failState struct {
	n    int
	last time.Time
}

type limiter struct {
	mu    sync.Mutex
	hits  map[string][]time.Time
	fails map[string]failState
	calls int
	now   func() time.Time
}

func newLimiter() *limiter {
	return &limiter{hits: map[string][]time.Time{}, fails: map[string]failState{}, now: time.Now}
}

// allow returns false when key exceeded max attempts within window.
func (l *limiter) allow(key string, max int, window time.Duration) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.sweep(now)
	list := l.hits[key][:0]
	for _, t := range l.hits[key] {
		if now.Sub(t) < window {
			list = append(list, t)
		}
	}
	if len(list) >= max {
		l.hits[key] = list
		return false
	}
	l.hits[key] = append(list, now)
	return true
}

// sweep drops entries nobody touched for failMemory, once every sweepEvery
// calls, so keys chosen by a client (addresses, account names) cannot make the
// maps grow without bound. Called with the lock held.
func (l *limiter) sweep(now time.Time) {
	l.calls++
	if l.calls < sweepEvery {
		return
	}
	l.calls = 0
	for k, list := range l.hits {
		if len(list) == 0 || now.Sub(list[len(list)-1]) > failMemory {
			delete(l.hits, k)
		}
	}
	for k, f := range l.fails {
		if now.Sub(f.last) > failMemory {
			delete(l.fails, k)
		}
	}
}

func (l *limiter) reset(key string) {
	l.mu.Lock()
	delete(l.hits, key)
	delete(l.fails, key)
	l.mu.Unlock()
}

// fail records a failed attempt for key.
func (l *limiter) fail(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	f := l.fails[key]
	if now.Sub(f.last) > failMemory {
		f.n = 0
	}
	f.n++
	f.last = now
	l.fails[key] = f
}

// retryAfter returns how long key still has to wait before its next attempt.
func (l *limiter) retryAfter(key string) time.Duration {
	l.mu.Lock()
	defer l.mu.Unlock()
	f, ok := l.fails[key]
	if !ok {
		return 0
	}
	now := l.now()
	if now.Sub(f.last) > failMemory {
		delete(l.fails, key)
		return 0
	}
	if f.n < freeFailures {
		return 0
	}
	delay := maxFailDelay
	if exp := f.n - freeFailures + 1; exp < 20 {
		delay = min(time.Duration(1<<exp)*time.Second, maxFailDelay)
	}
	if left := f.last.Add(delay).Sub(now); left > 0 {
		return left
	}
	return 0
}

// tooEarly answers 429 with Retry-After when key is inside its delay.
func (s *Server) tooEarly(w http.ResponseWriter, key string) bool {
	d := s.limiter.retryAfter(key)
	if d <= 0 {
		return false
	}
	secs := int(math.Ceil(d.Seconds()))
	w.Header().Set("Retry-After", strconv.Itoa(secs))
	jsonError(w, http.StatusTooManyRequests, fmt.Sprintf("muitas tentativas. Aguarde %s e tente de novo.", humanWait(secs)))
	return true
}

func humanWait(secs int) string {
	if secs < 60 {
		if secs == 1 {
			return "1 segundo"
		}
		return strconv.Itoa(secs) + " segundos"
	}
	m := (secs + 59) / 60
	if m == 1 {
		return "1 minuto"
	}
	return strconv.Itoa(m) + " minutos"
}

// deniedDelay is how long a login for an address without access is held: about
// as long as the mail server has been taking to refuse a wrong password.
func (s *Server) deniedDelay() time.Duration {
	d := time.Duration(s.authLatency.Load())
	if d == 0 {
		d = defaultDeniedDelay
	}
	return min(max(d, minDeniedDelay), maxDeniedDelay)
}

// noteAuthLatency keeps a moving average of refused mail logins.
func (s *Server) noteAuthLatency(d time.Duration) {
	old := s.authLatency.Load()
	if old == 0 {
		s.authLatency.Store(int64(d))
		return
	}
	s.authLatency.Store((old*3 + int64(d)) / 4)
}

// clientIP is the address login limits are counted against.
func (s *Server) clientIP(r *http.Request) string {
	return peerIP(r.RemoteAddr, r.Header.Get("X-Forwarded-For"), s.proxyHops)
}

// peerIP returns the client address. X-Forwarded-For is written by whoever
// sends the request, so it is only read when the connection comes from a
// reverse proxy on this machine or on a private network, and then only the
// entry that proxy itself appended: the last one, or with hops proxies in a
// row, the hops-th from the end. Anything that is not an IP address is ignored.
func peerIP(remoteAddr, forwardedFor string, hops int) string {
	host, _, err := net.SplitHostPort(remoteAddr)
	if err != nil {
		host = remoteAddr
	}
	if hops <= 0 || forwardedFor == "" {
		return host
	}
	peer := net.ParseIP(host)
	if peer == nil || !(peer.IsLoopback() || peer.IsPrivate()) {
		return host
	}
	parts := strings.Split(forwardedFor, ",")
	ip := net.ParseIP(strings.TrimSpace(parts[max(len(parts)-hops, 0)]))
	if ip == nil {
		return host
	}
	return ip.String()
}
