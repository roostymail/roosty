package mail

import (
	"bytes"
	"errors"
	"strings"
	"testing"
)

func TestValidMailbox_RefusesInjectionAndGarbage(t *testing.T) {
	bad := map[string]string{
		"empty":          "",
		"CRLF command":   "INBOX\r\nA1 DELETE INBOX",
		"bare LF":        "INBOX\nx",
		"bare CR":        "INBOX\rx",
		"NUL":            "IN\x00BOX",
		"C0 control":     "IN\x07BOX",
		"DEL":            "IN\x7fBOX",
		"C1 control":     "IN\u0085BOX",
		"invalid UTF-8":  "IN\xffBOX",
		"too long":       strings.Repeat("a", 501),
		"literal prefix": "{5}\r\nINBOX",
	}
	for name, in := range bad {
		if err := ValidMailbox(in); err == nil {
			t.Errorf("%s: %q accepted", name, in)
		}
	}
	for _, ok := range []string{"INBOX", "Enviados", "Arquivo/2026", "Projetos.Roosty", "Caixa de saída", "日本語", "[Gmail]/Sent Mail", `a"b\c`} {
		if err := ValidMailbox(ok); err != nil {
			t.Errorf("%q refused: %v", ok, err)
		}
	}
}

func TestValidNewMailbox_AlsoRefusesWildcardsAndDisguises(t *testing.T) {
	bad := map[string]string{
		"list wildcard *": "a*",
		"list wildcard %": "a%",
		"bidi override":   "fatura\u202egpj",
		"bidi isolate":    "a\u2066b",
		"zero width":      "IN\u200bBOX",
		"leading space":   " Projetos",
		"trailing space":  "Projetos ",
		"only spaces":     "   ",
		"CRLF":            "a\r\nb",
		"too long":        strings.Repeat("a", 201),
	}
	for name, in := range bad {
		if err := ValidNewMailbox(in); err == nil {
			t.Errorf("%s: %q accepted", name, in)
		}
	}
	for _, ok := range []string{"Projetos", "Arquivo/2026", "Notas fiscais", "日本語"} {
		if err := ValidNewMailbox(ok); err != nil {
			t.Errorf("%q refused: %v", ok, err)
		}
	}
}

// A session with no connection: validation must fail before the client is used.
func TestSession_RefusesBadMailboxBeforeTouchingTheServer(t *testing.T) {
	s := &Session{}
	evil := "INBOX\r\nA1 DELETE INBOX"
	calls := map[string]func() error{
		"Query":          func() error { _, _, err := s.Query(evil, Filter{}, 0, 10); return err },
		"Get":            func() error { _, err := s.Get(evil, []uint32{1}); return err },
		"Raw":            func() error { _, _, err := s.Raw(evil, 1); return err },
		"Message":        func() error { _, err := s.Message(evil, 1, false); return err },
		"SetFlag":        func() error { return s.SetFlag(evil, []uint32{1}, "\\Seen", true) },
		"Move source":    func() error { _, err := s.Move(evil, []uint32{1}, "Arquivo"); return err },
		"Move target":    func() error { _, err := s.Move("INBOX", []uint32{1}, evil); return err },
		"Destroy":        func() error { _, _, err := s.Destroy(evil, []uint32{1}); return err },
		"MarkAllSeen":    func() error { return s.MarkAllSeen(evil) },
		"Empty":          func() error { return s.Empty(evil) },
		"Append":         func() error { return s.Append(evil, []byte("x"), nil) },
		"CreateMailbox":  func() error { return s.CreateMailbox(evil) },
		"CreateChild in": func() error { _, err := s.CreateChild(evil, "Notas"); return err },
		"CreateChild":    func() error { _, err := s.CreateChild("Projetos", evil); return err },
		"Rename":         func() error { _, err := s.RenameMailbox(evil, "Notas"); return err },
		"Rename to":      func() error { _, err := s.RenameMailbox("Projetos", evil); return err },
		"DeleteMailbox":  func() error { return s.DeleteMailbox(evil) },
	}
	for name, call := range calls {
		func() {
			defer func() {
				if r := recover(); r != nil {
					t.Errorf("%s reached the IMAP client with a bad mailbox name (panic: %v)", name, r)
				}
			}()
			if err := call(); err == nil {
				t.Errorf("%s accepted a mailbox name with CRLF", name)
			}
		}()
	}
}

func draft() Draft {
	return Draft{FromName: "Marina Gonçalves", FromEmail: "marina@roosty.test", To: []string{"ana@roosty.test"}, Subject: "Olá", HTML: "<p>oi</p>"}
}

func TestBuild_RefusesHeaderInjection(t *testing.T) {
	cases := map[string]func(*Draft){
		"subject CRLF":          func(d *Draft) { d.Subject = "Oi\r\nBcc: evil@x.example" },
		"subject bare LF":       func(d *Draft) { d.Subject = "Oi\nBcc: evil@x.example" },
		"subject NUL":           func(d *Draft) { d.Subject = "Oi\x00" },
		"subject too long":      func(d *Draft) { d.Subject = strings.Repeat("a", 999) },
		"from name CRLF":        func(d *Draft) { d.FromName = "Marina\r\nBcc: evil@x.example" },
		"from name too long":    func(d *Draft) { d.FromName = strings.Repeat("a", 201) },
		"in-reply-to CRLF":      func(d *Draft) { d.InReplyTo = "<a@b>\r\nBcc: evil@x.example" },
		"in-reply-to not an id": func(d *Draft) { d.InReplyTo = "Bcc: evil@x.example" },
		"references CRLF":       func(d *Draft) { d.InReplyTo, d.References = "<a@b>", "<c@d>\r\nBcc: evil@x.example" },
		"references not ids":    func(d *Draft) { d.InReplyTo, d.References = "<a@b>", "<c@d> evil" },
		"references too long":   func(d *Draft) { d.InReplyTo, d.References = "<a@b>", strings.Repeat("<aaaaaaaa@b> ", 2000) },
		"recipient CRLF":        func(d *Draft) { d.To = []string{"ana@roosty.test\r\nBcc: evil@x.example"} },
		"too many recipients": func(d *Draft) {
			d.To = make([]string, 501)
			for i := range d.To {
				d.To[i] = "ana@roosty.test"
			}
		},
	}
	for name, mutate := range cases {
		d := draft()
		mutate(&d)
		msg, rcpt, err := Build(d)
		if err == nil {
			t.Errorf("%s: accepted", name)
		}
		if bytes.Contains(bytes.ToLower(msg), []byte("\nbcc:")) {
			t.Errorf("%s: a Bcc header was injected", name)
		}
		for _, r := range rcpt {
			if strings.Contains(r, "evil") {
				t.Errorf("%s: injected envelope recipient %q", name, r)
			}
		}
	}
}

func TestBuild_AcceptsNormalReply(t *testing.T) {
	d := draft()
	d.Subject = "Re: Orçamento — proposta nº 42 ✔"
	d.InReplyTo = "<CAF=abc+123@mail.example.com>"
	d.References = "<first@example.com> <CAF=abc+123@mail.example.com>"
	msg, rcpt, err := Build(d)
	if err != nil {
		t.Fatal(err)
	}
	if len(rcpt) != 1 || rcpt[0] != "ana@roosty.test" {
		t.Errorf("rcpt = %v", rcpt)
	}
	if !bytes.Contains(msg, []byte("In-Reply-To: <CAF=abc+123@mail.example.com>")) {
		t.Errorf("In-Reply-To missing:\n%s", msg[:400])
	}
}

// An attachment that cannot be read to the end must stop the message, not go
// out cut short. A folder opens without error and fails on the first read.
func TestBuild_UnreadableAttachmentIsAnError(t *testing.T) {
	d := draft()
	d.Attachments = []OutgoingAttachment{{Name: "relatorio.pdf", Type: "application/pdf", Path: t.TempDir()}}
	if msg, _, err := Build(d); err == nil {
		t.Errorf("Build sent %d bytes with an attachment it could not read", len(msg))
	} else if !strings.Contains(err.Error(), "relatorio.pdf") {
		t.Errorf("the error does not name the attachment: %v", err)
	}
}

func TestChildID(t *testing.T) {
	ok := []struct {
		parent string
		delim  rune
		name   string
		want   string
	}{
		{"Projetos", '/', "Notas", "Projetos/Notas"},
		{"Projetos", '.', "Notas 2026", "Projetos.Notas 2026"},
		{"", '/', "Notas", "Notas"}, // at the top
		{"", 0, "Notas", "Notas"},
		{"A/B", '/', "C", "A/B/C"},
		{"Projetos", '.', "a/b", "Projetos.a/b"}, // not this server's separator: an ordinary character
	}
	for _, c := range ok {
		got, err := childID(c.parent, c.delim, c.name)
		if err != nil || got != c.want {
			t.Errorf("childID(%q, %q, %q) = %q, %v; want %q", c.parent, c.delim, c.name, got, err, c.want)
		}
	}
	bad := []struct {
		why    string
		parent string
		delim  rune
		name   string
	}{
		{"the separator in the name would make two levels", "Projetos", '/', "a/b"},
		{"the separator in a name at the top too", "", '.', "a.b"},
		{"empty", "Projetos", '/', ""},
		{"spaces around", "Projetos", '/', " Notas"},
		{"wildcard", "Projetos", '/', "a*"},
		{"line break", "Projetos", '/', "a\r\nb"},
		{"invisible character", "Projetos", '/', "No\u200btas"},
		{"a server without levels has no subfolders", "Projetos", 0, "Notas"},
		{"the whole name too long", strings.Repeat("p", 400), '/', strings.Repeat("n", 150)},
	}
	for _, c := range bad {
		if got, err := childID(c.parent, c.delim, c.name); err == nil {
			t.Errorf("%s: childID(%q, %q, %q) = %q, want an error", c.why, c.parent, c.delim, c.name, got)
		}
	}
}

// The refusal says what the matter is, not that the name is bad.
func TestChildID_SaysWhenTheServerHasNoLevels(t *testing.T) {
	if _, err := childID("Projetos", 0, "Notas"); !errors.Is(err, ErrNoHierarchy) {
		t.Errorf("childID on a server without levels: %v, want ErrNoHierarchy", err)
	}
}
