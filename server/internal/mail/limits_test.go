package mail

import (
	"fmt"
	"io"
	"strings"
	"testing"
	"time"
)

// within fails the test when fn takes longer than limit. The limits are
// generous: they catch quadratic behavior, not slow machines.
func within(t *testing.T, name string, limit time.Duration, fn func()) {
	t.Helper()
	// The limits tell linear work (well under a second) from quadratic work
	// (minutes to hours for these sizes), so they can be generous. Under the
	// race detector the same linear work takes many times longer.
	limit *= raceSlowdown
	start := time.Now()
	done := make(chan struct{})
	go func() { fn(); close(done) }()
	select {
	case <-done:
		t.Logf("%s: %v", name, time.Since(start).Round(time.Millisecond))
	case <-time.After(limit):
		t.Fatalf("%s: still running after %v", name, limit)
	}
}

// Hostile text for the functions that turn HTML into plain text. Every input
// is 2 MB, the largest body the API accepts.
func TestHTMLToText_HostileInputIsLinear(t *testing.T) {
	const size = 2 << 20
	inputs := map[string]string{
		"unclosed script tags": strings.Repeat("<script>", size/8),
		"unclosed style tags":  strings.Repeat("<style>x", size/8),
		"only angle brackets":  strings.Repeat("<", size),
		"brackets and spaces":  strings.Repeat("< ", size/2),
		"line breaks":          strings.Repeat("<br>\n\n\n", size/7),
		"entities":             strings.Repeat("&amp;&#x41;&", size/13),
		"spaces":               strings.Repeat(" \t", size/2),
		"quotes":               strings.Repeat(">\n", size/2),
	}
	for name, in := range inputs {
		within(t, name, 5*time.Second, func() { _ = HTMLToText(in) })
	}
}

func TestHTMLToText(t *testing.T) {
	cases := map[string]string{
		`<p>Olá <b>mundo</b></p><p>Segunda linha</p>`:                                      "Olá mundo\nSegunda linha",
		`a<br>b<br/>c<BR />d`:                                                              "a\nb\nc\nd",
		`<style>p{color:red}</style><p>x</p>`:                                              "x",
		`<script>alert(1)</script>y`:                                                       "y",
		`<html><head><title>T</title></head><body>z</body></html>`:                         "z",
		`Caf&eacute; &amp; p&atilde;o &lt;3`:                                               "Café & pão <3",
		`<ul><li>um</li><li>dois</li></ul>`:                                                "um\ndois",
		`<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>fim`:               "a\nb\n\nc\n\nfim",
		`<h1>Título</h1><div>corpo   com    espaços</div><blockquote>citação</blockquote>`: "Título\ncorpo com espaços\ncitação",
		"<p>a</p>\n\n\n\n<p>b</p>":                                                         "a\n\nb",
		`texto sem tags`:                                                                   "texto sem tags",
		`<a href="https://x.example">link</a> e <img src="x.png" alt="foto">`:              "link e",
		`<p>não fechado`:                                                                   "não fechado",
		`<!-- comentário --><p>visível</p>`:                                                "visível",
		``:                                                                                 "",
		// Cases the old regular expressions got wrong:
		`1 < 2 e 3 > 2`: "1 < 2 e 3 > 2",
		`<SCRIPT type="text/javascript">var a = "<p>dentro</p>";</SCRIPT>fora`: "fora",
		`<STYLE>p{}</STYLE>ok`:                          "ok",
		`<head><title>T</title><body>sem fechar o head`: "sem fechar o head",
		`antes<script>nunca fecha`:                      "antes",
	}
	for in, want := range cases {
		if got := HTMLToText(in); got != want {
			t.Errorf("HTMLToText(%q)\n   got %q\n  want %q", in, got, want)
		}
	}
}

// A mail server without partial fetch hands the whole text part to the preview.
func TestPreviewText_LargeHostilePartIsCheap(t *testing.T) {
	big := strings.Repeat("<style>x", 4<<20/8) + "<p>fim</p>"
	var got string
	within(t, "4 MB html preview", 3*time.Second, func() { got = previewText([]byte(big), previewPart{html: true}) })
	if len([]rune(got)) > 180 {
		t.Errorf("preview has %d characters, want at most 180", len([]rune(got)))
	}
	if got := previewText([]byte("<p>Olá, <b>Marina</b>!</p><p>Tudo bem?</p>"), previewPart{html: true}); got != "Olá, Marina! Tudo bem?" {
		t.Errorf("normal preview = %q", got)
	}
}

const mimeHead = "From: a@x.example\r\nTo: b@x.example\r\nSubject: s\r\nMIME-Version: 1.0\r\n"

// nested builds a message with multipart containers nested depth levels deep
// and one text part at the bottom.
func nested(depth int) string {
	var b strings.Builder
	b.WriteString(mimeHead)
	for i := 0; i < depth; i++ {
		fmt.Fprintf(&b, "Content-Type: multipart/mixed; boundary=b%d\r\n\r\n--b%d\r\n", i, i)
	}
	b.WriteString("Content-Type: text/plain\r\n\r\nno fundo\r\n")
	for i := depth - 1; i >= 0; i-- {
		fmt.Fprintf(&b, "--b%d--\r\n", i)
	}
	return b.String()
}

func manyParts(n int) string {
	var b strings.Builder
	b.WriteString(mimeHead + "Content-Type: multipart/mixed; boundary=B\r\n\r\n--B\r\nContent-Type: text/plain\r\n\r\ncorpo\r\n")
	for i := 0; i < n; i++ {
		fmt.Fprintf(&b, "--B\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=\"a%d.bin\"\r\n\r\nx\r\n", i)
	}
	b.WriteString("--B--\r\n")
	return b.String()
}

func TestParse_NormalMessageIsNotTruncated(t *testing.T) {
	for name, raw := range map[string]string{"three levels": nested(3), "twenty attachments": manyParts(20)} {
		p, err := Parse(strings.NewReader(raw))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if p.Truncated {
			t.Errorf("%s: marked as truncated", name)
		}
	}
	p, _ := Parse(strings.NewReader(nested(3)))
	if p.Text != "no fundo" {
		t.Errorf("text at the bottom of 3 levels = %q", p.Text)
	}
	p, _ = Parse(strings.NewReader(manyParts(20)))
	if len(p.Attachments) != 20 || p.Text != "corpo" {
		t.Errorf("20 attachments: got %d, text %q", len(p.Attachments), p.Text)
	}
}

func TestParse_NestingBombStopsAtTheDepthLimit(t *testing.T) {
	var p *Parsed
	within(t, "5000 nested containers", 5*time.Second, func() { p, _ = Parse(strings.NewReader(nested(5000))) })
	if p == nil || !p.Truncated {
		t.Fatalf("a message nested 5000 levels deep was read to the bottom: %+v", p)
	}
	if p.Text != "" {
		t.Errorf("content below the depth limit was read: %q", p.Text)
	}
	// exactly at the limit is still fine, one more is not
	if p, _ := Parse(strings.NewReader(nested(maxMIMEDepth))); p.Truncated || p.Text != "no fundo" {
		t.Errorf("depth %d: truncated=%v text=%q", maxMIMEDepth, p.Truncated, p.Text)
	}
	if p, _ := Parse(strings.NewReader(nested(maxMIMEDepth + 1))); !p.Truncated {
		t.Errorf("depth %d was not truncated", maxMIMEDepth+1)
	}
}

func TestParse_PartBombStopsAtThePartLimit(t *testing.T) {
	var p *Parsed
	within(t, "50000 parts", 5*time.Second, func() { p, _ = Parse(strings.NewReader(manyParts(50000))) })
	if p == nil || !p.Truncated {
		t.Fatal("a message with 50000 parts was not truncated")
	}
	if len(p.Attachments) >= maxMIMEParts {
		t.Errorf("kept %d attachments, limit is %d parts", len(p.Attachments), maxMIMEParts)
	}
	if p.Text != "corpo" {
		t.Errorf("the body before the bomb was lost: %q", p.Text)
	}
}

// zeros is an endless body, counted as it is read.
type zeros struct{ n int64 }

func (z *zeros) Read(p []byte) (int, error) {
	for i := range p {
		p[i] = 'a'
	}
	z.n += int64(len(p))
	return len(p), nil
}

func TestParse_StopsReadingAtTheMessageSizeLimit(t *testing.T) {
	body := &zeros{}
	r := io.MultiReader(strings.NewReader(mimeHead+"Content-Type: text/plain\r\n\r\n"), body)
	var p *Parsed
	within(t, "endless message", 20*time.Second, func() { p, _ = Parse(r) })
	if p == nil || !p.Truncated {
		t.Fatal("an endless message was not truncated")
	}
	if body.n > MaxMessageSize+1<<20 {
		t.Errorf("read %d MB of an endless message, limit is %d MB", body.n>>20, MaxMessageSize>>20)
	}
}

func TestParse_TotalDecodedSizeIsBounded(t *testing.T) {
	// 4 parts of 20 MB: each is under the per-part limit, together they are not
	// allowed to exceed the message limit in memory.
	part := "--B\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=\"a.bin\"\r\n\r\n" + strings.Repeat("a", 20<<20) + "\r\n"
	raw := mimeHead + "Content-Type: multipart/mixed; boundary=B\r\n\r\n" + strings.Repeat(part, 4) + "--B--\r\n"
	p, _ := Parse(strings.NewReader(raw))
	total := 0
	for _, a := range p.Attachments {
		total += len(a.Data())
	}
	if int64(total) > MaxMessageSize {
		t.Errorf("kept %d MB of attachments in memory, limit is %d MB", total>>20, MaxMessageSize>>20)
	}
	if !p.Truncated {
		t.Error("message over the size limit was not marked as truncated")
	}
}

// The sanitizer runs on every message that is opened. Hostile HTML of 2 MB
// must not take more than a moment in any of its code paths.
func TestSanitize_HostileInputIsLinear(t *testing.T) {
	const size = 2 << 20
	inputs := map[string]string{
		"deep nesting":            strings.Repeat("<div>", size/5),
		"deep inline nesting":     strings.Repeat("<b><i>", size/6),
		"deep tables":             strings.Repeat("<table><tr><td>", size/15),
		"unclosed style tags":     strings.Repeat("<style>x", size/8),
		"unclosed script tags":    strings.Repeat("<script>", size/8),
		"huge style value":        `<p style="color:` + strings.Repeat("a ", size/2) + `">x</p>`,
		"many style declarations": `<p style="` + strings.Repeat("color:red;", size/10) + `">x</p>`,
		"css functions":           `<p style="color:` + strings.Repeat("rgb(", size/4) + `">x</p>`,
		"many attributes":         "<p " + strings.Repeat("a=b ", size/4) + ">x</p>",
		"many links":              strings.Repeat(`<a href="http://x.example/">a</a>`, size/32),
		"huge url":                `<a href="http://x.example/` + strings.Repeat("a", size) + `">x</a>`,
		"many images":             strings.Repeat(`<img src="http://x.example/a.png" width=1 height=1>`, size/52),
		"data url":                `<img src="data:image/png;base64,` + strings.Repeat("A", size) + `">`,
		"entities":                strings.Repeat("&amp;&#x41;&", size/13),
		"comments":                strings.Repeat("<!--", size/4),
		"angle brackets":          strings.Repeat("<", size),
	}
	for name, in := range inputs {
		within(t, name, 10*time.Second, func() { _ = Sanitize(in, SanitizeOptions{}) })
	}
}
