package mail

import (
	"bytes"
	"strings"
	"testing"
)

func parsed(t *testing.T, d Draft) (*Parsed, string, []string) {
	t.Helper()
	msg, rcpt, err := Build(d)
	if err != nil {
		t.Fatal(err)
	}
	p, err := Parse(bytes.NewReader(msg))
	if err != nil {
		t.Fatal(err)
	}
	return p, string(msg), rcpt
}

func emails(list []Address) string {
	var out []string
	for _, a := range list {
		out = append(out, a.Email)
	}
	return strings.Join(out, ",")
}

// A message kept to be finished later must come back as it was written:
// with its hidden copies, and even with nobody to send to yet.
func TestBuild_UnsentKeepsWhatSendingLeavesOut(t *testing.T) {
	d := draft()
	d.Unsent = true
	d.Cc = []string{"Lucas <lucas@roosty.test>"}
	d.Bcc = []string{"arquivo@roosty.test", "Financeiro <financeiro@roosty.test>"}
	d.InReplyTo = "<pergunta@roosty.test>"
	d.References = "<inicio@roosty.test>"
	p, _, _ := parsed(t, d)
	if emails(p.To) != "ana@roosty.test" || emails(p.Cc) != "lucas@roosty.test" {
		t.Errorf("to=%v cc=%v", p.To, p.Cc)
	}
	if emails(p.Bcc) != "arquivo@roosty.test,financeiro@roosty.test" || p.Bcc[1].Name != "Financeiro" {
		t.Errorf("bcc = %+v", p.Bcc)
	}
	if p.InReplyTo != "<pergunta@roosty.test>" || p.References != "<inicio@roosty.test> <pergunta@roosty.test>" {
		t.Errorf("thread = %q / %q", p.InReplyTo, p.References)
	}
}

func TestBuild_UnsentNeedsNobodyToSendTo(t *testing.T) {
	d := draft()
	d.Unsent = true
	d.To = nil
	p, raw, rcpt := parsed(t, d)
	if len(p.To)+len(p.Cc)+len(p.Bcc) != 0 || len(rcpt) != 0 {
		t.Errorf("recipients appeared from nowhere: %+v %+v %+v %v", p.To, p.Cc, p.Bcc, rcpt)
	}
	if strings.Contains(raw, "\r\nTo:") || strings.Contains(raw, "\r\nBcc:") {
		t.Errorf("empty recipient headers were written:\n%.400s", raw)
	}
	if p.Subject != "Olá" {
		t.Errorf("subject = %q", p.Subject)
	}
}

// Hidden copies are hidden: a message that is going out never names them,
// and one that is going out needs somebody to go to.
func TestBuild_SendingNeverWritesBcc(t *testing.T) {
	d := draft()
	d.Bcc = []string{"segredo@roosty.test"}
	p, raw, rcpt := parsed(t, d)
	if strings.Contains(strings.ToLower(raw), "segredo@roosty.test") || len(p.Bcc) != 0 {
		t.Errorf("the hidden copy is in the message:\n%.600s", raw)
	}
	if strings.Join(rcpt, ",") != "ana@roosty.test,segredo@roosty.test" {
		t.Errorf("recipients = %v", rcpt)
	}
	d.To, d.Bcc = nil, nil
	if _, _, err := Build(d); err == nil || !strings.Contains(err.Error(), "destinatário") {
		t.Errorf("a message to nobody was built for sending: %v", err)
	}
}

// The unsent form is still checked like any other message.
func TestBuild_UnsentIsStillValidated(t *testing.T) {
	for name, change := range map[string]func(*Draft){
		"bcc with CRLF":      func(d *Draft) { d.Bcc = []string{"a@roosty.test\r\nX-Evil: 1"} },
		"bcc not an address": func(d *Draft) { d.Bcc = []string{"isto não é endereço"} },
		"subject with CRLF":  func(d *Draft) { d.Subject = "Oi\r\nBcc: evil@x.example" },
	} {
		d := draft()
		d.Unsent = true
		change(&d)
		if msg, _, err := Build(d); err == nil {
			t.Errorf("%s: built %d bytes", name, len(msg))
		}
	}
}

// In-Reply-To comes from whoever wrote the message: it is passed on only
// when it is one message id, which is all the composer can use.
func TestParse_InReplyToIsOneMessageIDOrNothing(t *testing.T) {
	for in, want := range map[string]string{
		"<pergunta@roosty.test>":                "<pergunta@roosty.test>",
		"  <pergunta@roosty.test>  ":            "<pergunta@roosty.test>",
		"<a@roosty.test> <b@roosty.test>":       "",
		"texto qualquer":                        "",
		"<" + strings.Repeat("a", 2000) + "@x>": "",
		"":                                      "",
	} {
		raw := "From: ana@roosty.test\r\nTo: marina@roosty.test\r\nSubject: Oi\r\nIn-Reply-To: " + in + "\r\n\r\ncorpo\r\n"
		p, err := Parse(strings.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		if p.InReplyTo != want {
			t.Errorf("In-Reply-To %.40q came out as %.40q, want %.40q", in, p.InReplyTo, want)
		}
	}
}
