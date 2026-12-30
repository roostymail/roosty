package mail

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

const maxFilenameRunes = 200

// CleanFilename makes an attachment name safe to show and to save. The name
// comes from the sender (or from an upload) and is hostile by default:
//
//   - control and invisible characters are removed, including the
//     right-to-left override used to disguise "fdp.exe" as "exe.pdf";
//   - only the last path segment is kept, for both / and \;
//   - characters that file systems reserve become "_";
//   - dots and spaces at the edges are trimmed (hidden files, Windows quirks);
//   - the result is never empty and never longer than 200 characters, keeping
//     the extension when it has to be shortened.
func CleanFilename(name string) string {
	name = strings.ToValidUTF8(name, "")
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, name)
	if i := strings.LastIndexAny(name, `/\`); i >= 0 {
		name = name[i+1:]
	}
	name = strings.Map(func(r rune) rune {
		if strings.ContainsRune(`<>:|?*`, r) {
			return '_'
		}
		return r
	}, name)
	name = trimEdges(name)
	if utf8.RuneCountInString(name) > maxFilenameRunes {
		r := []rune(name)
		ext := ""
		if dot := strings.LastIndexByte(name, '.'); dot > 0 {
			if e := []rune(name[dot:]); len(e) <= 20 {
				ext = string(e)
			}
		}
		stem := r[:maxFilenameRunes-utf8.RuneCountInString(ext)]
		name = trimEdges(trimEdges(string(stem)) + ext)
	}
	if name == "" {
		return "anexo"
	}
	return name
}

func trimEdges(s string) string {
	return strings.TrimFunc(s, func(r rune) bool { return r == '.' || unicode.IsSpace(r) })
}
