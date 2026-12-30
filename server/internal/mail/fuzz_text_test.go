package mail

import (
	"strings"
	"testing"
	"unicode"
	"unicode/utf8"
)

// FuzzHTMLToText checks what message previews and the plain-text part of
// outgoing mail rely on, for any input.
func FuzzHTMLToText(f *testing.F) {
	for _, s := range []string{
		"<p>Olá, <b>Marina</b></p>", "<script>alert(1)</script>depois", "<STYLE>p{}</STYLE>x", "a<br>b<br><br><br><br>c",
		"1 < 2 e 3 > 2", "&amp;&lt;&#x41;&#0;&", "<head><title>t</title></head><body>b", strings.Repeat("<", 64), "< < <", "\xff\xfe<p>",
		"<div>a</div>\n\n\n\n<div>b</div>", "<!-- c --><![CDATA[x]]>", "<a href='x'>l</a>",
	} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, in string) {
		out := HTMLToText(in)
		if utf8.ValidString(in) && !utf8.ValidString(out) {
			t.Fatalf("valid input, invalid output: %q -> %q", in, out)
		}
		// Invalid bytes may become U+FFFD (three bytes each); nothing else grows.
		if len(out) > 3*len(in)+8 {
			t.Fatalf("output much longer than input: %d -> %d bytes", len(in), len(out))
		}
		if out != strings.TrimSpace(out) {
			t.Fatalf("not trimmed: %q -> %q", in, out)
		}
		if strings.Contains(out, "\n\n\n") {
			t.Fatalf("more than one blank line in a row: %q -> %q", in, out)
		}
		for _, line := range strings.Split(out, "\n") {
			if line != strings.TrimSpace(line) || strings.Contains(line, "  ") || strings.ContainsAny(line, "\t\r") {
				t.Fatalf("untidy line %q: %q -> %q", line, in, out)
			}
		}
	})
}

// FuzzCheckAddress checks what the interface relies on when it shows a sender.
func FuzzCheckAddress(f *testing.F) {
	for _, s := range [][2]string{
		{"Ana Ribeiro", "ana@roosty.test"}, {"suporte@banco.example", "x@golpe.example"}, {"\u202Eevil", "a@b.test"},
		{"Pay\u200BPal", "x@xn--bnco-53d.example"}, {"", "x@b\u0430nco.example"}, {"a\r\nb", "x@xn--a.example"}, {"", ""},
		{"\xff", "\xff@\xff"}, {"n", "a@" + strings.Repeat("\u0430", 80) + ".example"}, {"n", "@"}, {"n", "a@."}, {"n", "a@xn--"},
	} {
		f.Add(s[0], s[1])
	}
	known := map[string]bool{WarnNameIsAddress: true, WarnHiddenChars: true, WarnIDN: true, WarnLookalike: true}
	f.Fuzz(func(t *testing.T, name, email string) {
		out := checkAddress(Address{Name: name, Email: email})
		if len(out.Name) > maxNameLen || len(out.Email) > maxAddressLen || len(out.ASCII) > 8*maxAddressLen {
			t.Fatalf("output not bounded: %d, %d, %d bytes", len(out.Name), len(out.Email), len(out.ASCII))
		}
		for _, s := range []string{out.Name, out.Email} {
			if !utf8.ValidString(s) {
				t.Fatalf("invalid UTF-8 in %q", s)
			}
			for _, r := range s {
				if unicode.Is(unicode.Cc, r) || unicode.Is(unicode.Cf, r) {
					t.Fatalf("control or invisible character %U left in %q (from %q, %q)", r, s, name, email)
				}
			}
		}
		if out.Name != strings.TrimSpace(out.Name) || strings.Contains(out.Name, "  ") {
			t.Fatalf("name not tidy: %q", out.Name)
		}
		if strings.ContainsFunc(out.Email, unicode.IsSpace) {
			t.Fatalf("space in address %q", out.Email)
		}
		seen := map[string]bool{}
		for _, w := range out.Warn {
			if !known[w] || seen[w] {
				t.Fatalf("unknown or repeated warning %q in %v", w, out.Warn)
			}
			seen[w] = true
		}
		if seen[WarnIDN] && seen[WarnLookalike] {
			t.Fatalf("both domain warnings at once: %v", out.Warn)
		}
		if (out.ASCII != "") != (seen[WarnIDN] || seen[WarnLookalike]) {
			t.Fatalf("punycode form and domain warning must come together: ascii %q, warn %v (from %q)", out.ASCII, out.Warn, email)
		}
		if out.ASCII != "" {
			at := strings.LastIndexByte(out.ASCII, '@')
			for i := at + 1; i < len(out.ASCII); i++ {
				if out.ASCII[i] >= utf8.RuneSelf {
					t.Fatalf("punycode form with a non-ASCII domain: %q (from %q)", out.ASCII, email)
				}
			}
		}
		// What was cleaned stays as it is, apart from the note that hidden
		// characters were removed.
		again := checkAddress(Address{Name: out.Name, Email: out.Email})
		if again.Name != out.Name || again.Email != out.Email || again.ASCII != out.ASCII {
			t.Fatalf("not stable: %+q -> %+q -> %+q", Address{Name: name, Email: email}, out, again)
		}
	})
}
