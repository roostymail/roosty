package mail

import (
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestCheckAddress(t *testing.T) {
	cases := []struct {
		about       string
		name, email string
		wantName    string
		wantEmail   string
		wantASCII   string
		wantWarn    []string
	}{
		{about: "ordinary sender", name: "Ana Ribeiro", email: "ana@roosty.test",
			wantName: "Ana Ribeiro", wantEmail: "ana@roosty.test"},
		{about: "no name", email: "ana@roosty.test", wantEmail: "ana@roosty.test"},
		{about: "accents in the name are fine", name: "Marina Gonçalves", email: "marina@roosty.test",
			wantName: "Marina Gonçalves", wantEmail: "marina@roosty.test"},
		{about: "name repeats the real address", name: "ana@roosty.test", email: "ana@roosty.test",
			wantName: "ana@roosty.test", wantEmail: "ana@roosty.test"},
		{about: "name repeats the real address in other case", name: "Ana (ANA@Roosty.Test)", email: "ana@roosty.test",
			wantName: "Ana (ANA@Roosty.Test)", wantEmail: "ana@roosty.test"},

		{about: "name is a different address", name: "suporte@banco.example", email: "x@golpe.example",
			wantName: "suporte@banco.example", wantEmail: "x@golpe.example", wantWarn: []string{WarnNameIsAddress}},
		{about: "name carries a different address", name: "Banco Exemplo <suporte@banco.example>", email: "x@golpe.example",
			wantName: "Banco Exemplo <suporte@banco.example>", wantEmail: "x@golpe.example", wantWarn: []string{WarnNameIsAddress}},
		{about: "same mailbox name, other domain", name: "ana@roosty.test", email: "ana@roosty.example",
			wantName: "ana@roosty.test", wantEmail: "ana@roosty.example", wantWarn: []string{WarnNameIsAddress}},

		{about: "right-to-left override hides the real extension of the name", name: "Ana \u202Etset.ytsoor@ana", email: "x@golpe.example",
			wantName: "Ana tset.ytsoor@ana", wantEmail: "x@golpe.example", wantWarn: []string{WarnHiddenChars}},
		{about: "isolates and marks", name: "\u2066Ana\u2069\u200F Ribeiro\u061C", email: "ana@roosty.test",
			wantName: "Ana Ribeiro", wantEmail: "ana@roosty.test", wantWarn: []string{WarnHiddenChars}},
		{about: "zero-width characters split a word", name: "Pay\u200BPal\uFEFF", email: "x@golpe.example",
			wantName: "PayPal", wantEmail: "x@golpe.example", wantWarn: []string{WarnHiddenChars}},
		{about: "control characters and line breaks", name: "Ana\r\nBcc: x\x00\x07", email: "ana@roosty.test",
			wantName: "Ana Bcc: x", wantEmail: "ana@roosty.test", wantWarn: []string{WarnHiddenChars}},
		{about: "hidden characters in the address", name: "Ana", email: "ana\u202E@roosty.test",
			wantName: "Ana", wantEmail: "ana@roosty.test", wantWarn: []string{WarnHiddenChars}},
		{about: "a hidden character must not hide a different address in the name", name: "suporte@ban\u200Bco.example", email: "x@golpe.example",
			wantName: "suporte@banco.example", wantEmail: "x@golpe.example", wantWarn: []string{WarnHiddenChars, WarnNameIsAddress}},
		{about: "spaces are collapsed", name: "  Ana \t  Ribeiro\u00A0 ", email: " ana@roosty.test ",
			wantName: "Ana Ribeiro", wantEmail: "ana@roosty.test"},

		{about: "international domain, one script", name: "Loja", email: "contato@açaí.example",
			wantName: "Loja", wantEmail: "contato@açaí.example", wantASCII: "contato@xn--aa-4iaz.example", wantWarn: []string{WarnIDN}},
		{about: "punycode domain is shown as it is and explained", name: "Loja", email: "contato@xn--aa-4iaz.example",
			wantName: "Loja", wantEmail: "contato@xn--aa-4iaz.example", wantASCII: "contato@xn--aa-4iaz.example", wantWarn: []string{WarnIDN}},
		{about: "Latin with one Cyrillic letter", name: "Banco", email: "suporte@b\u0430nco.example",
			wantName: "Banco", wantEmail: "suporte@b\u0430nco.example", wantASCII: "suporte@xn--bnco-53d.example", wantWarn: []string{WarnLookalike}},
		{about: "the same, sent as punycode", name: "Banco", email: "suporte@xn--bnco-53d.example",
			wantName: "Banco", wantEmail: "suporte@xn--bnco-53d.example", wantASCII: "suporte@xn--bnco-53d.example", wantWarn: []string{WarnLookalike}},
		{about: "whole label in Cyrillic letters that look Latin", name: "", email: "x@\u0430\u0440\u0440\u04CF\u0435.example",
			wantEmail: "x@\u0430\u0440\u0440\u04CF\u0435.example", wantASCII: "x@xn--80ak6aa92e.example", wantWarn: []string{WarnLookalike}},
		{about: "Cyrillic domain that does not imitate Latin", name: "", email: "x@\u043F\u043E\u0447\u0442\u0430.example",
			wantEmail: "x@\u043F\u043E\u0447\u0442\u0430.example", wantASCII: "x@xn--80a1acny.example", wantWarn: []string{WarnIDN}},
		{about: "Japanese mixes its own scripts", name: "", email: "x@\u65E5\u672C\u3054.example",
			wantEmail: "x@\u65E5\u672C\u3054.example", wantASCII: "x@xn--38jv62nb2a.example", wantWarn: []string{WarnIDN}},
		{about: "punycode that cannot be decoded", name: "", email: "x@xn--a.example",
			wantEmail: "x@xn--a.example", wantASCII: "x@xn--a.example", wantWarn: []string{WarnLookalike}},
		{about: "uppercase punycode prefix", name: "", email: "x@XN--BNCO-53D.example",
			wantEmail: "x@XN--BNCO-53D.example", wantASCII: "x@xn--bnco-53d.example", wantWarn: []string{WarnLookalike}},

		{about: "everything at once", name: "\u202Esuporte@banco.example", email: "x@b\u0430nco.example",
			wantName: "suporte@banco.example", wantEmail: "x@b\u0430nco.example", wantASCII: "x@xn--bnco-53d.example",
			wantWarn: []string{WarnHiddenChars, WarnNameIsAddress, WarnLookalike}},
		{about: "address without a domain", name: "x", email: "undisclosed-recipients",
			wantName: "x", wantEmail: "undisclosed-recipients"},
		{about: "empty", name: "", email: ""},
	}
	for _, c := range cases {
		got := checkAddress(Address{Name: c.name, Email: c.email})
		want := Address{Name: c.wantName, Email: c.wantEmail, ASCII: c.wantASCII, Warn: c.wantWarn}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s:\n got  %+q\n want %+q", c.about, got, want)
		}
	}
}

func TestCheckAddress_HugeHostileInputIsCheap(t *testing.T) {
	inputs := map[string]Address{
		"long name":      {Name: strings.Repeat("a@", 1<<20), Email: "x@golpe.example"},
		"many addresses": {Name: strings.Repeat("a@b.co ", 1<<18), Email: "x@golpe.example"},
		"bidi flood":     {Name: strings.Repeat("\u202E", 1<<20), Email: "x@golpe.example"},
		"long domain":    {Email: "x@" + strings.Repeat("\u0430.", 1<<19) + "example"},
		"long label":     {Email: "x@" + strings.Repeat("\u0430", 1<<20) + ".example"},
	}
	for name, in := range inputs {
		var out Address
		within(t, name, 2*time.Second, func() { out = checkAddress(in) })
		if len(out.Name) > maxNameLen+4 || len(out.Email) > maxAddressLen+4 || len(out.ASCII) > 4*maxAddressLen {
			t.Errorf("%s: output not bounded: name %d, email %d, ascii %d bytes", name, len(out.Name), len(out.Email), len(out.ASCII))
		}
	}
}

// Parsed messages and mailbox listings both go through the check.
func TestParse_SenderIsChecked(t *testing.T) {
	raw := "From: \"suporte@banco.example\" <x@golpe.example>\r\nTo: marina@roosty.test\r\nSubject: s\r\n\r\ncorpo\r\n"
	p, err := Parse(strings.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	if len(p.From) != 1 || !reflect.DeepEqual(p.From[0].Warn, []string{WarnNameIsAddress}) {
		t.Errorf("From = %+v, want the name-is-address warning", p.From)
	}
	if len(p.To) != 1 || p.To[0].Warn != nil {
		t.Errorf("To = %+v, want no warning", p.To)
	}
}
