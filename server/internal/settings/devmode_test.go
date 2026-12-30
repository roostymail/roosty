package settings

import (
	"strings"
	"testing"

	"github.com/roostymail/roosty/server/internal/store"
)

// A deployment that asks for an unencrypted mail server must not start outside
// development mode: failing at boot is safer than sending passwords in clear.
func TestNewManager_PlaintextFromEnvironmentStopsStartup(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	t.Setenv("ROOSTY_IMAP_HOST", "mail.example.com")
	t.Setenv("ROOSTY_IMAP_SECURITY", "none")

	t.Setenv("ROOSTY_DEV", "")
	if _, err := NewManager(st); err == nil || !strings.Contains(err.Error(), "ROOSTY_DEV") {
		t.Errorf("started with security none outside dev mode (err=%v)", err)
	}
	t.Setenv("ROOSTY_DEV", "true")
	if _, err := NewManager(st); err != nil {
		t.Errorf("dev mode must accept security none: %v", err)
	}
}
