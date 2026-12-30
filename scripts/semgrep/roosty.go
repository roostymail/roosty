// Examples for roosty.yml in this folder, checked by `make semgrep`.
// This folder is outside the Go module, so the Go tools never build this file.
package examples

import (
	"context"
	"database/sql"
	"fmt"
	"html/template"
	"net/http"
	"os/exec"
	"strings"
)

func outbound(fromEmail string) {
	// ruleid: roosty-outbound-http
	http.Get(fromEmail)
	// ruleid: roosty-outbound-http
	http.Post(fromEmail, "text/plain", nil)
	// ruleid: roosty-outbound-http
	http.DefaultClient.Do(nil)
	// ruleid: roosty-outbound-http
	c := &http.Client{}
	// ok: roosty-outbound-http
	c.CloseIdleConnections()
}

func programs(fromRequest string) {
	// ruleid: roosty-run-program
	exec.Command("sh", "-c", fromRequest)
	// ruleid: roosty-run-program
	exec.CommandContext(context.Background(), fromRequest)
}

func queries(db *sql.DB, fromRequest string, parts []string) {
	// ruleid: roosty-sql-built-from-text
	db.Exec("DELETE FROM sessions WHERE email='" + fromRequest + "'")
	// ruleid: roosty-sql-built-from-text
	db.Query(fmt.Sprintf("SELECT id FROM sessions WHERE email='%s'", fromRequest))
	// ruleid: roosty-sql-built-from-text
	db.QueryRow(strings.Join(parts, " "), fromRequest)
	// ruleid: roosty-sql-built-from-text
	db.QueryContext(context.Background(), "SELECT "+fromRequest)
	// ok: roosty-sql-built-from-text
	db.Exec(`DELETE FROM sessions WHERE email=?`, fromRequest)
	const fixed = `SELECT id FROM sessions WHERE email=?`
	// ok: roosty-sql-built-from-text
	db.QueryRow(fixed, fromRequest)
}

func templates(fromEmail string) {
	// ruleid: roosty-unescaped-template
	_ = template.HTML(fromEmail)
	// ruleid: roosty-unescaped-template
	_ = template.JS(fromEmail)
	// ok: roosty-unescaped-template
	_ = template.HTMLEscapeString(fromEmail)
}
