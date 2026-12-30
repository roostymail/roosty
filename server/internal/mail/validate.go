package mail

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Everything the browser sends that ends up in an IMAP command or in a message
// header is checked here first. The IMAP and message libraries quote and
// encode what they write, so these checks are a second barrier: a value that
// could only be an injection attempt (line breaks, control characters) never
// reaches them.

const (
	maxMailboxLen    = 500 // bytes; servers commonly cap names well below this
	maxNewMailboxLen = 200
	maxSubjectLen    = 998 // RFC 5322 line limit
	maxFromNameLen   = 200
	maxReferencesLen = 16000
	maxRecipients    = 500
)

var errMailbox = errors.New("nome de pasta inválido")

// ValidMailbox checks a mailbox name sent by the client to refer to an existing
// folder. Names come from the server's own list, so any printable text is
// accepted; what is refused is what no real name contains.
func ValidMailbox(name string) error {
	if name == "" || len(name) > maxMailboxLen || !utf8.ValidString(name) || strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return errMailbox
	}
	return nil
}

// invisible reports characters that change how a name is displayed without
// being visible: bidirectional controls and zero-width characters.
func invisible(r rune) bool {
	return unicode.Is(unicode.Bidi_Control, r) || unicode.Is(unicode.Cf, r)
}

// ValidNewMailbox checks the name of a folder the user is creating. On top of
// ValidMailbox it refuses IMAP list wildcards, invisible characters and
// surrounding spaces, so a new folder cannot disguise itself as another one.
func ValidNewMailbox(name string) error {
	if err := ValidMailbox(name); err != nil {
		return err
	}
	if len(name) > maxNewMailboxLen || name != strings.TrimSpace(name) || strings.ContainsAny(name, "*%") || strings.IndexFunc(name, invisible) >= 0 {
		return errMailbox
	}
	return nil
}

// headerText accepts a single line of valid UTF-8 without control characters.
func headerText(s string, max int) bool {
	return len(s) <= max && utf8.ValidString(s) && strings.IndexFunc(s, unicode.IsControl) < 0
}

var reMsgID = regexp.MustCompile(`^<[^<>\s]{1,250}>$`)

// validate refuses a draft whose header fields could not have been produced by
// the compose window.
func (d Draft) validate() error {
	if !headerText(d.Subject, maxSubjectLen) {
		return errors.New("assunto inválido")
	}
	if !headerText(d.FromName, maxFromNameLen) {
		return errors.New("nome do remetente inválido")
	}
	if d.InReplyTo != "" && !reMsgID.MatchString(d.InReplyTo) {
		return errors.New("referência de resposta inválida")
	}
	if len(d.References) > maxReferencesLen {
		return errors.New("referências da conversa longas demais")
	}
	for _, id := range strings.Fields(d.References) {
		if !reMsgID.MatchString(id) {
			return errors.New("referência de conversa inválida")
		}
	}
	if !headerText(strings.Join(strings.Fields(d.References), ""), maxReferencesLen) {
		return errors.New("referência de conversa inválida")
	}
	n := 0
	for _, list := range [][]string{d.To, d.Cc, d.Bcc} {
		n += len(list)
		for _, a := range list {
			if !headerText(a, 2000) {
				return fmt.Errorf("endereço inválido")
			}
		}
	}
	if n > maxRecipients {
		return fmt.Errorf("destinatários demais (máximo %d)", maxRecipients)
	}
	return nil
}
