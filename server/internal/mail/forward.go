package mail

import (
	"errors"
	"mime"
	"strings"
	"unicode"
)

// MaxForwarded is how many attachments of a message can go along when it is forwarded.
const MaxForwarded = 100

const maxAttachmentName = 255

// ErrNoSuchAttachment is returned when a message is asked for an attachment it does not have.
var ErrNoSuchAttachment = errors.New("anexo da mensagem original não encontrado")

// Forwardable gives the attachments of the message with the given part
// numbers, ready to be sent again, in the order asked for. Every number must
// be an attachment of this message, once. Names and types were written by
// whoever sent the original, so they go out cleaned.
func (p *Parsed) Forwardable(parts []int) ([]OutgoingAttachment, error) {
	if len(parts) > MaxForwarded {
		return nil, errors.New("anexos demais para encaminhar")
	}
	var out []OutgoingAttachment
	seen := map[int]bool{}
	for _, n := range parts {
		a := p.Part(n, "") // nothing for a number that is not a part, zero and negatives included
		if a == nil || seen[n] {
			return nil, ErrNoSuchAttachment
		}
		seen[n] = true
		out = append(out, OutgoingAttachment{Name: attachmentName(a.Name), Type: attachmentType(a.Type), Data: a.data})
	}
	return out, nil
}

// attachmentName makes an ordinary file name of one that came in a message.
func attachmentName(name string) string {
	name = strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, name))
	if r := []rune(name); len(r) > maxAttachmentName {
		name = string(r[:maxAttachmentName])
	}
	if name == "" {
		return "anexo"
	}
	return name
}

// attachmentType keeps the media type of an attachment when it is well formed, without its parameters.
func attachmentType(ct string) string {
	t, _, err := mime.ParseMediaType(ct)
	if err != nil || !strings.Contains(t, "/") {
		return "application/octet-stream"
	}
	return t
}
