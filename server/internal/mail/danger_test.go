package mail

import (
	"strings"
	"testing"
)

func TestDangerousAttachment(t *testing.T) {
	dangerous := map[string]string{
		"fatura.exe":     "application/octet-stream",
		"FATURA.EXE":     "application/pdf",
		"fatura.pdf.exe": "application/pdf",
		"boleto.scr":     "",
		"instalar.msi":   "",
		"script.js":      "text/plain",
		"script.vbs":     "",
		"run.bat":        "",
		"run.cmd":        "",
		"run.ps1":        "",
		"pagina.html":    "text/html",
		"pagina.htm":     "",
		"imagem.svg":     "image/svg+xml",
		"disco.iso":      "",
		"disco.img":      "",
		"atalho.lnk":     "",
		"atalho.url":     "",
		"app.jar":        "",
		"app.apk":        "",
		"app.dmg":        "",
		"app.pkg":        "",
		"planilha.xlsm":  "",
		"documento.docm": "",
		"ajuda.chm":      "",
		"registro.reg":   "",
		"app.hta":        "",
		"script.sh":      "",
		"pacote.deb":     "",
		"suplemento.xll": "",
		"nota.one":       "",
		"foto.jpg":       "text/html",                // type says web page
		"foto.png":       "image/svg+xml",            // type says SVG
		"relatorio.pdf":  "application/x-msdownload", // type says program
		"dados.txt":      "application/javascript",
		"semextensao":    "application/x-sh",
		"arquivo.pdf ":   "TEXT/HTML; charset=utf-8",
	}
	for name, ct := range dangerous {
		if !DangerousAttachment(name, ct) {
			t.Errorf("%q (%s) should be dangerous", name, ct)
		}
	}
	safe := map[string]string{
		"relatorio.pdf":  "application/pdf",
		"foto.jpg":       "image/jpeg",
		"planilha.xlsx":  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		"documento.docx": "",
		"notas.txt":      "text/plain",
		"arquivo.zip":    "application/zip",
		"dados.csv":      "text/csv",
		"exe":            "application/octet-stream", // a name, not an extension
		"meu.exe.pdf":    "application/pdf",
		"anexo-1":        "application/octet-stream",
		"convite.ics":    "text/calendar",
		"nfe-3524.xml":   "text/xml", // electronic invoices travel as XML every day
		"nfe.xml":        "application/xml",
		"script.py":      "text/x-python",
		"firmware.bin":   "application/octet-stream",
		"musica.mp3":     "audio/mpeg",
	}
	for name, ct := range safe {
		if DangerousAttachment(name, ct) {
			t.Errorf("%q (%s) should not be dangerous", name, ct)
		}
	}
}

func TestParse_FlagsDangerousAttachments(t *testing.T) {
	raw := "From: a@x.example\r\nTo: b@x.example\r\nSubject: s\r\nMIME-Version: 1.0\r\n" +
		"Content-Type: multipart/mixed; boundary=B\r\n\r\n" +
		"--B\r\nContent-Type: text/plain\r\n\r\noi\r\n" +
		"--B\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=\"fatura.pdf\"\r\n\r\nAAAA\r\n" +
		"--B\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename*=UTF-8''fatura%E2%80%AEfdp.exe\r\n\r\nBBBB\r\n" +
		"--B\r\nContent-Type: text/html\r\nContent-Disposition: attachment; filename=\"pagina.html\"\r\n\r\n<script>1</script>\r\n" +
		"--B--\r\n"
	p, err := Parse(strings.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, a := range p.Attachments {
		got[a.Name] = a.Dangerous
	}
	want := map[string]bool{"fatura.pdf": false, "faturafdp.exe": true, "pagina.html": true}
	for name, d := range want {
		if v, ok := got[name]; !ok || v != d {
			t.Errorf("%s: dangerous=%v (present=%v), want %v; all: %v", name, v, ok, d, got)
		}
	}
}
