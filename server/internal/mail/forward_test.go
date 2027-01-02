package mail

import (
	"bytes"
	"strings"
	"testing"
)

// received builds a message with the given attachments and reads it back, as
// it would be when opened from the mailbox.
func received(t *testing.T, atts ...OutgoingAttachment) *Parsed {
	t.Helper()
	d := draft()
	d.Attachments = atts
	msg, _, err := Build(d)
	if err != nil {
		t.Fatal(err)
	}
	p, err := Parse(bytes.NewReader(msg))
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestBuild_AttachmentFromMemory(t *testing.T) {
	p := received(t, OutgoingAttachment{Name: "proposta.pdf", Type: "application/pdf", Data: []byte("%PDF-1.7 conteúdo")})
	if len(p.Attachments) != 1 {
		t.Fatalf("attachments = %+v", p.Attachments)
	}
	a := p.Attachments[0]
	if a.Name != "proposta.pdf" || a.Type != "application/pdf" || string(a.Data()) != "%PDF-1.7 conteúdo" {
		t.Errorf("attachment came back as %q %q %q", a.Name, a.Type, a.Data())
	}
}

func TestForwardable_TakesTheChosenParts(t *testing.T) {
	p := received(t,
		OutgoingAttachment{Name: "um.txt", Type: "text/plain", Data: []byte("primeiro")},
		OutgoingAttachment{Name: "dois.pdf", Type: "application/pdf", Data: []byte("segundo")},
		OutgoingAttachment{Name: "três.png", Type: "image/png", Data: []byte("terceiro")},
	)
	idx := func(name string) int {
		for _, a := range p.Attachments {
			if a.Name == name {
				return a.Index
			}
		}
		t.Fatalf("no attachment %q in %+v", name, p.Attachments)
		return 0
	}
	// in the order asked for, and only those
	got, err := p.Forwardable([]int{idx("três.png"), idx("um.txt")})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("got %d attachments, want 2", len(got))
	}
	if got[0].Name != "três.png" || got[0].Type != "image/png" || string(got[0].Data) != "terceiro" || got[0].Path != "" {
		t.Errorf("first = %q %q %q", got[0].Name, got[0].Type, got[0].Data)
	}
	if got[1].Name != "um.txt" || string(got[1].Data) != "primeiro" {
		t.Errorf("second = %q %q", got[1].Name, got[1].Data)
	}
	// none asked for: none taken, and that is not an error
	if got, err := p.Forwardable(nil); err != nil || len(got) != 0 {
		t.Errorf("Forwardable(nil) = %v, %v", got, err)
	}
}

func TestForwardable_RefusesWhatIsNotThere(t *testing.T) {
	p := received(t, OutgoingAttachment{Name: "um.txt", Type: "text/plain", Data: []byte("primeiro")})
	only := p.Attachments[0].Index
	many := make([]int, MaxForwarded+1)
	for i := range many {
		many[i] = i + 1
	}
	for name, parts := range map[string][]int{
		"unknown part":      {only + 7},
		"zero":              {0},
		"negative":          {-1},
		"one good, one not": {only, only + 7},
		"the same twice":    {only, only},
		"too many":          many,
	} {
		got, err := p.Forwardable(parts)
		if err == nil || got != nil {
			t.Errorf("%s: Forwardable(%v) = %d attachments, %v; want an error and nothing", name, parts, len(got), err)
		}
	}
}

// What the original sender wrote as name and type is not trusted: it goes out
// again only as an ordinary file name and a well-formed type.
func TestForwardable_CleansNameAndType(t *testing.T) {
	cases := []struct {
		name, ct         string
		wantName, wantCT string
	}{
		{"relatório final.pdf", "application/pdf", "relatório final.pdf", "application/pdf"},
		{"a\r\nBcc: evil@x.example", "text/plain", "a  Bcc: evil@x.example", "text/plain"},
		{"nota\x00.txt", "text/plain", "nota .txt", "text/plain"},
		{"", "image/png", "anexo", "image/png"},
		{"   ", "image/png", "anexo", "image/png"},
		{"x.bin", "", "x.bin", "application/octet-stream"},
		{"x.bin", "not a type", "x.bin", "application/octet-stream"},
		{"x.bin", "text/plain\r\nX-Evil: 1", "x.bin", "application/octet-stream"},
		{"x.html", "TEXT/HTML; charset=utf-8", "x.html", "text/html"},
		{strings.Repeat("n", 400) + ".pdf", "application/pdf", strings.Repeat("n", 255), "application/pdf"},
		{strings.Repeat("ã", 255), "application/pdf", strings.Repeat("ã", 255), "application/pdf"}, // the limit counts letters, and is allowed
		{strings.Repeat("ã", 256), "application/pdf", strings.Repeat("ã", 255), "application/pdf"},
	}
	for _, c := range cases {
		p := &Parsed{Attachments: []Attachment{{Index: 2, Name: c.name, Type: c.ct, data: []byte("x")}}}
		got, err := p.Forwardable([]int{2})
		if err != nil {
			t.Errorf("%q %q: %v", c.name, c.ct, err)
			continue
		}
		if got[0].Name != c.wantName || got[0].Type != c.wantCT {
			t.Errorf("%q %q went out as %q %q, want %q %q", c.name, c.ct, got[0].Name, got[0].Type, c.wantName, c.wantCT)
		}
	}
}

// A forwarded attachment with a hostile name must still build a message whose
// headers are the ones this server wrote.
func TestForwardable_HostileNameDoesNotReachTheHeaders(t *testing.T) {
	p := &Parsed{Attachments: []Attachment{{Index: 2, Name: "a\r\nBcc: evil@x.example\r\n\r\ncorpo", Type: "text/plain", data: []byte("x")}}}
	atts, err := p.Forwardable([]int{2})
	if err != nil {
		t.Fatal(err)
	}
	d := draft()
	d.Attachments = atts
	msg, rcpt, err := Build(d)
	if err != nil {
		t.Fatal(err)
	}
	if len(rcpt) != 1 || rcpt[0] != "ana@roosty.test" {
		t.Errorf("recipients = %v", rcpt)
	}
	for _, line := range strings.Split(string(msg), "\r\n") {
		if strings.HasPrefix(strings.ToLower(line), "bcc:") {
			t.Errorf("a Bcc line reached the message: %q", line)
		}
	}
	back, err := Parse(bytes.NewReader(msg))
	if err != nil || len(back.Attachments) != 1 || string(back.Attachments[0].Data()) != "x" {
		t.Errorf("message did not come back whole: %v %+v", err, back)
	}
}

func TestForwardable_LimitsHowMany(t *testing.T) {
	p := &Parsed{}
	var all []int
	for i := 1; i <= MaxForwarded+1; i++ {
		p.Attachments = append(p.Attachments, Attachment{Index: i, Name: "a.txt", Type: "text/plain", data: []byte("x")})
		all = append(all, i)
	}
	if got, err := p.Forwardable(all[:MaxForwarded]); err != nil || len(got) != MaxForwarded {
		t.Errorf("%d attachments: got %d, %v", MaxForwarded, len(got), err)
	}
	if got, err := p.Forwardable(all); err == nil || got != nil {
		t.Errorf("%d attachments were accepted", len(all))
	}
}
