package mail

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/net/idna"
)

// Warnings about a sender, as codes the interface turns into text.
const (
	// The display name is, or carries, an email address that is not the real one.
	WarnNameIsAddress = "name-is-address"
	// Invisible or text-direction characters were removed from the name or address.
	WarnHiddenChars = "hidden-chars"
	// The domain uses international characters (or is written in punycode).
	WarnIDN = "idn"
	// The domain mixes alphabets or uses letters of another alphabet that look
	// Latin, the usual way to imitate a known domain.
	WarnLookalike = "lookalike"
)

const (
	maxNameLen    = 200
	maxAddressLen = 320
)

// reAddressInText finds something shaped like an email address inside a name.
var reAddressInText = regexp.MustCompile(`[^\s<>@"',;:()\[\]]+@[^\s<>@"',;:()\[\]]+\.[^\s<>@"',;:()\[\]]+`)

// checkAddress cleans a name and address taken from a message and notes what
// looks deceptive about them. Message headers are written by the sender: the
// name can claim to be another address, hide characters that reorder the text
// on screen, or use a domain that only looks like a known one.
func checkAddress(a Address) Address {
	name, hiddenInName := cleanHeaderText(a.Name, maxNameLen, true)
	email, hiddenInEmail := cleanHeaderText(a.Email, maxAddressLen, false)
	out := Address{Name: name, Email: email}
	if hiddenInName || hiddenInEmail {
		out.Warn = append(out.Warn, WarnHiddenChars)
	}
	for _, found := range reAddressInText.FindAllString(name, 8) {
		if !strings.EqualFold(strings.TrimRight(found, "."), email) {
			out.Warn = append(out.Warn, WarnNameIsAddress)
			break
		}
	}
	at := strings.LastIndexByte(email, '@')
	if at < 0 {
		return out
	}
	if ascii, warn := checkDomain(strings.ToLower(email[at+1:])); warn != "" {
		out.ASCII = email[:at+1] + ascii
		out.Warn = append(out.Warn, warn)
	}
	return out
}

// cleanHeaderText drops control and invisible formatting characters (among
// them the ones that change text direction) and reports whether there were
// any. Spaces of every kind become one plain space, or are dropped when
// keepSpaces is false. The result has at most max bytes.
func cleanHeaderText(s string, max int, keepSpaces bool) (string, bool) {
	var b strings.Builder
	hidden, space := false, false
	for _, r := range s {
		switch {
		case unicode.IsSpace(r):
			space = true
			continue
		case r == utf8.RuneError, unicode.Is(unicode.Cc, r), unicode.Is(unicode.Cf, r), unicode.Is(unicode.Co, r):
			hidden = true
			continue
		}
		if b.Len()+utf8.RuneLen(r) > max {
			continue // keep scanning: hidden characters further on still count
		}
		if space && keepSpaces && b.Len() > 0 {
			b.WriteByte(' ')
		}
		space = false
		b.WriteRune(r)
	}
	return b.String(), hidden
}

// checkDomain returns the punycode form of an international domain and the
// warning it deserves, or two empty strings for a plain ASCII domain.
func checkDomain(domain string) (ascii, warn string) {
	international := false
	for _, label := range strings.Split(domain, ".") {
		if strings.HasPrefix(label, "xn--") || !isASCII(label) {
			international = true
			break
		}
	}
	if !international {
		return "", ""
	}
	ascii, err := idna.Lookup.ToASCII(domain)
	if err != nil {
		// Not a valid international name. Show it as it came when that is
		// already ASCII, and treat it as an imitation.
		if isASCII(domain) {
			return domain, WarnLookalike
		}
		raw, _ := idna.Punycode.ToASCII(domain)
		return raw, WarnLookalike
	}
	readable, err := idna.Lookup.ToUnicode(ascii)
	if err != nil {
		return ascii, WarnLookalike
	}
	for _, label := range strings.Split(readable, ".") {
		if imitatesLatin(label) {
			return ascii, WarnLookalike
		}
	}
	return ascii, WarnIDN
}

func isASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] >= utf8.RuneSelf {
			return false
		}
	}
	return true
}

// cyrillicLikeLatin are the Cyrillic letters that pass for Latin ones in most
// typefaces. A label written only with them reads as a Latin word.
const cyrillicLikeLatin = "асԁеһіјӏорԛѕԝхуьҽпгѵѡ"

var scripts = []struct {
	name  string
	table *unicode.RangeTable
}{
	{"Latin", unicode.Latin}, {"Cyrillic", unicode.Cyrillic}, {"Greek", unicode.Greek},
	{"Han", unicode.Han}, {"Hiragana", unicode.Hiragana}, {"Katakana", unicode.Katakana},
	{"Hangul", unicode.Hangul}, {"Bopomofo", unicode.Bopomofo},
}

// imitatesLatin reports whether one label of a domain mixes alphabets (other
// than the combinations East Asian languages use) or is made only of Cyrillic
// letters that look Latin.
func imitatesLatin(label string) bool {
	seen := map[string]bool{}
	onlyLookalikes := true
	for _, r := range label {
		if !unicode.IsLetter(r) {
			continue
		}
		script := "other"
		for _, s := range scripts {
			if unicode.Is(s.table, r) {
				script = s.name
				break
			}
		}
		seen[script] = true
		if !strings.ContainsRune(cyrillicLikeLatin, r) {
			onlyLookalikes = false
		}
	}
	if len(seen) == 1 {
		return seen["Cyrillic"] && onlyLookalikes
	}
	if len(seen) == 0 {
		return false
	}
	for _, combo := range [][]string{{"Han", "Hiragana", "Katakana"}, {"Han", "Hangul"}, {"Han", "Bopomofo"}} {
		rest := len(seen)
		for _, s := range combo {
			if seen[s] {
				rest--
			}
		}
		if rest == 0 {
			return false
		}
	}
	return true
}
