package mail

import (
	"strings"
	"testing"
	"unicode"
	"unicode/utf8"
)

func TestCleanFilename(t *testing.T) {
	cases := map[string]struct{ in, want string }{
		"plain":                  {"relatório 2026.pdf", "relatório 2026.pdf"},
		"right-to-left override": {"fatura\u202Efdp.exe", "faturafdp.exe"},
		"bidi isolates":          {"a\u2066b\u2069c.txt", "abc.txt"},
		"zero width":             {"no\u200Bta.pdf", "nota.pdf"},
		"unix path":              {"../../etc/passwd", "passwd"},
		"windows path":           {`C:\Users\ana\nota.pdf`, "nota.pdf"},
		"mixed separators":       {`a/b\c.txt`, "c.txt"},
		"CRLF header split":      {"a.pdf\r\nContent-Type: text/html", "html"},
		"NUL":                    {"a\x00.pdf", "a.pdf"},
		"tab and controls":       {"a\tb\x07.pdf", "ab.pdf"},
		"C1 control":             {"a\u0085b.pdf", "ab.pdf"},
		"trailing dots spaces":   {"nota.pdf. . ", "nota.pdf"},
		"leading dots":           {"..hidden", "hidden"},
		"only dots":              {"...", "anexo"},
		"empty":                  {"", "anexo"},
		"only controls":          {"\u202E\x00", "anexo"},
		"invalid UTF-8":          {"a\xffb.pdf", "ab.pdf"},
		"quotes kept":            {`meu "arquivo".txt`, `meu "arquivo".txt`},
		"windows reserved":       {`a<b>c:d|e?f*.txt`, "a_b_c_d_e_f_.txt"},
	}
	for name, c := range cases {
		if got := CleanFilename(c.in); got != c.want {
			t.Errorf("%s: CleanFilename(%q) = %q, want %q", name, c.in, got, c.want)
		}
	}
}

func TestCleanFilename_LongNameKeepsExtension(t *testing.T) {
	got := CleanFilename(strings.Repeat("ã", 400) + ".pdf")
	if utf8.RuneCountInString(got) > 200 || !strings.HasSuffix(got, ".pdf") {
		t.Errorf("got %d runes ending in %q", utf8.RuneCountInString(got), got[len(got)-8:])
	}
}

func FuzzCleanFilename(f *testing.F) {
	for _, s := range []string{"a.pdf", "fatura\u202Efdp.exe", "../../x", `C:\a\b`, "a\r\nb", "", "...", "\xff\xfe"} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, in string) {
		out := CleanFilename(in)
		if out == "" || !utf8.ValidString(out) || utf8.RuneCountInString(out) > 200 {
			t.Fatalf("CleanFilename(%q) = %q: empty, invalid or too long", in, out)
		}
		if strings.ContainsAny(out, `/\`) || strings.HasPrefix(out, ".") || strings.HasSuffix(out, ".") || strings.HasSuffix(out, " ") {
			t.Fatalf("CleanFilename(%q) = %q: path separator or dot/space at the edge", in, out)
		}
		for _, r := range out {
			if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
				t.Fatalf("CleanFilename(%q) = %q: control or invisible character %U", in, out, r)
			}
		}
		if again := CleanFilename(out); again != out {
			t.Fatalf("not idempotent: %q -> %q -> %q", in, out, again)
		}
	})
}

func TestParse_CleansAttachmentNames(t *testing.T) {
	raw := "From: a@x.example\r\nTo: b@x.example\r\nSubject: s\r\nMIME-Version: 1.0\r\n" +
		"Content-Type: multipart/mixed; boundary=B\r\n\r\n" +
		"--B\r\nContent-Type: text/plain\r\n\r\noi\r\n" +
		"--B\r\nContent-Type: application/octet-stream\r\n" +
		"Content-Disposition: attachment; filename*=UTF-8''fatura%E2%80%AEfdp.exe\r\n\r\nAAAA\r\n" +
		"--B\r\nContent-Type: application/pdf\r\n" +
		"Content-Disposition: attachment; filename=\"../../etc/passwd\"\r\n\r\nBBBB\r\n" +
		"--B\r\nContent-Type: image/png; name=\"lo\tgo.png\"\r\nContent-ID: <logo@x>\r\nContent-Disposition: inline\r\n\r\nCCCC\r\n" +
		"--B--\r\n"
	p, err := Parse(strings.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, a := range p.Attachments {
		names = append(names, a.Name)
	}
	want := []string{"faturafdp.exe", "passwd", "logo.png"}
	if strings.Join(names, "|") != strings.Join(want, "|") {
		t.Errorf("attachment names = %q, want %q", names, want)
	}
}
