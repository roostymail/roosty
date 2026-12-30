package mail

import (
	"errors"
	"net"
	"strconv"
	"testing"
	"time"

	"github.com/roostymail/roosty/server/internal/settings"
)

// listener accepts connections and reports whether anyone connected.
func listener(t *testing.T) (settings.Endpoint, func() bool) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	hit := make(chan struct{}, 1)
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			select {
			case hit <- struct{}{}:
			default:
			}
			c.Close()
		}
	}()
	_, port, _ := net.SplitHostPort(ln.Addr().String())
	p, _ := strconv.Atoi(port)
	return settings.Endpoint{Host: "127.0.0.1", Port: p, Security: "none"}, func() bool {
		select {
		case <-hit:
			return true
		case <-time.After(150 * time.Millisecond):
			return false
		}
	}
}

func TestDial_RefusesPlaintextIMAPOutsideDevMode(t *testing.T) {
	t.Setenv("ROOSTY_DEV", "")
	ep, connected := listener(t)
	_, err := Dial(settings.MailServer{IMAP: ep}, nil)
	if !errors.Is(err, ErrPlaintext) {
		t.Errorf("err = %v, want ErrPlaintext", err)
	}
	if connected() {
		t.Error("a plaintext IMAP connection was opened outside dev mode")
	}
}

func TestDialSMTP_RefusesPlaintextOutsideDevMode(t *testing.T) {
	t.Setenv("ROOSTY_DEV", "")
	ep, connected := listener(t)
	_, err := dialSMTP(settings.MailServer{SMTP: ep})
	if !errors.Is(err, ErrPlaintext) {
		t.Errorf("err = %v, want ErrPlaintext", err)
	}
	if connected() {
		t.Error("a plaintext SMTP connection was opened outside dev mode")
	}
}
