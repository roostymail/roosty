package server

import (
	"testing"

	"github.com/roostymail/roosty/server/internal/mail"
)

func TestAttachmentDelivery(t *testing.T) {
	cases := []struct {
		name               string
		a                  mail.Attachment
		view               bool
		wantType, wantDisp string
	}{
		{"pdf download", mail.Attachment{Name: "a.pdf", Type: "application/pdf"}, false, "application/pdf", "attachment"},
		{"pdf view", mail.Attachment{Name: "a.pdf", Type: "application/pdf"}, true, "application/pdf", "inline"},
		{"image view", mail.Attachment{Name: "a.png", Type: "image/png"}, true, "image/png", "inline"},
		{"text never inline", mail.Attachment{Name: "a.txt", Type: "text/plain"}, true, "text/plain", "attachment"},
		{"html neutralized", mail.Attachment{Name: "a.html", Type: "text/html", Dangerous: true}, true, "application/octet-stream", "attachment"},
		{"program posing as image", mail.Attachment{Name: "foto.exe", Type: "image/png", Dangerous: true}, true, "application/octet-stream", "attachment"},
		{"program posing as pdf", mail.Attachment{Name: "fatura.pdf.exe", Type: "application/pdf", Dangerous: true}, true, "application/octet-stream", "attachment"},
		{"dangerous download", mail.Attachment{Name: "a.iso", Type: "application/x-iso9660-image", Dangerous: true}, false, "application/octet-stream", "attachment"},
	}
	for _, c := range cases {
		ct, disp := attachmentDelivery(&c.a, c.view)
		if ct != c.wantType || disp != c.wantDisp {
			t.Errorf("%s: got (%s, %s), want (%s, %s)", c.name, ct, disp, c.wantType, c.wantDisp)
		}
	}
}

func TestInlineAllowed(t *testing.T) {
	ok := []mail.Attachment{{Name: "logo.png", Type: "image/png"}, {Name: "foto", Type: "IMAGE/JPEG"}}
	for _, a := range ok {
		if !inlineAllowed(&a) {
			t.Errorf("%s (%s) should be served inline", a.Name, a.Type)
		}
	}
	bad := []mail.Attachment{
		{Name: "logo.svg", Type: "image/svg+xml", Dangerous: true},
		{Name: "pagina.html", Type: "text/html", Dangerous: true},
		{Name: "logo.exe", Type: "image/png", Dangerous: true}, // lies about its type
		{Name: "doc.pdf", Type: "application/pdf"},
	}
	for _, a := range bad {
		if inlineAllowed(&a) {
			t.Errorf("%s (%s) must not be served inline", a.Name, a.Type)
		}
	}
	if inlineAllowed(nil) {
		t.Error("a missing part must not be served")
	}
}
