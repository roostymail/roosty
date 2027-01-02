package mail

import (
	"bytes"
	"encoding/base64"
	"io"
	"mime/quotedprintable"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/emersion/go-message"
	"github.com/emersion/go-message/charset"
	gomail "github.com/emersion/go-message/mail"
	xhtml "golang.org/x/net/html"
)

const maxPartSize = 30 << 20

// Limits that keep one hostile message from exhausting memory or processor.
// A message over a limit is still shown, without what exceeds it, and marked
// as truncated.
const (
	maxMIMEDepth = 20   // multipart containers inside one another
	maxMIMEParts = 1000 // text parts and attachments in one message
	maxParseTime = 10 * time.Second
)

// MaxMessageSize is the largest message, in bytes as stored on the mail
// server, that is fetched and parsed. Bigger than what providers accept, so in
// practice only a hostile or broken message reaches it. A variable so tests
// can lower it.
var MaxMessageSize int64 = 50 << 20

type Attachment struct {
	Index     int    `json:"index"`
	Name      string `json:"name"`
	Type      string `json:"type"`
	Size      int    `json:"size"`
	ContentID string `json:"contentId,omitempty"`
	Inline    bool   `json:"inline"`
	// Dangerous marks files that can run code once downloaded (programs,
	// scripts, web pages, disk images, macros). The interface warns before
	// downloading them and the server never serves them inline.
	Dangerous bool `json:"dangerous"`
	data      []byte
}

type Parsed struct {
	Subject     string       `json:"subject"`
	From        []Address    `json:"from"`
	To          []Address    `json:"to"`
	Cc          []Address    `json:"cc"`
	Bcc         []Address    `json:"bcc"` // only a message the user has not sent yet has them
	ReplyTo     []Address    `json:"replyTo"`
	Date        time.Time    `json:"date"`
	MessageID   string       `json:"messageId"`
	References  string       `json:"references"`
	InReplyTo   string       `json:"inReplyTo"`
	Text        string       `json:"text"`
	HTML        string       `json:"-"`
	Attachments []Attachment `json:"attachments"`
	Flagged     bool         `json:"flagged"`
	// Truncated is set when part of the message was left out because it
	// exceeded a size, nesting, part count or time limit.
	Truncated bool `json:"truncated"`
}

func addrList(h gomail.Header, key string) []Address {
	list, err := h.AddressList(key)
	if err != nil {
		return []Address{}
	}
	out := make([]Address, 0, len(list))
	for _, a := range list {
		out = append(out, checkAddress(Address{Name: a.Name, Email: a.Address}))
	}
	return out
}

// stripBOM removes a leading UTF-8 byte order mark from a text part.
func stripBOM(b []byte) string {
	return string(bytes.TrimPrefix(b, []byte{0xEF, 0xBB, 0xBF}))
}

// readLimited reads at most limit bytes and reports whether there was more.
func readLimited(r io.Reader, limit int64) ([]byte, bool) {
	b, _ := io.ReadAll(io.LimitReader(r, limit+1))
	if int64(len(b)) > limit {
		return b[:limit], true
	}
	return b, false
}

// partWalker yields the non-multipart parts of a message in order, like
// go-message's mail.Reader, but refuses to go deeper than maxMIMEDepth
// containers: the part that would exceed it is skipped whole.
type partWalker struct {
	stack   []message.MultipartReader
	skipped bool
}

func newPartWalker(e *message.Entity) *partWalker {
	mr := e.MultipartReader()
	if mr == nil {
		// A message with a single body: treat it as a container with one part.
		var h message.Header
		h.Set("Content-Type", "multipart/mixed")
		me, _ := message.NewMultipart(h, []*message.Entity{e})
		mr = me.MultipartReader()
	}
	return &partWalker{stack: []message.MultipartReader{mr}}
}

func (w *partWalker) next() (*gomail.Part, error) {
	for len(w.stack) > 0 {
		part, err := w.stack[len(w.stack)-1].NextPart()
		if err == io.EOF {
			w.stack = w.stack[:len(w.stack)-1]
			continue
		} else if err != nil && !message.IsUnknownCharset(err) {
			return nil, err
		}
		if mr := part.MultipartReader(); mr != nil {
			if len(w.stack) >= maxMIMEDepth {
				w.skipped = true // the container above discards it on its next read
				continue
			}
			w.stack = append(w.stack, mr)
			continue
		}
		mp := &gomail.Part{Body: part.Body}
		t, _, _ := part.Header.ContentType()
		disp, _, _ := part.Header.ContentDisposition()
		if disp == "inline" || (disp != "attachment" && strings.HasPrefix(t, "text/")) {
			mp.Header = &gomail.InlineHeader{Header: part.Header}
		} else {
			mp.Header = &gomail.AttachmentHeader{Header: part.Header}
		}
		return mp, err
	}
	return nil, io.EOF
}

// Parse reads a full message. Unknown charsets are tolerated. Whatever exceeds
// the limits at the top of this file is left out and Truncated is set.
func Parse(r io.Reader) (*Parsed, error) {
	src := &io.LimitedReader{R: r, N: MaxMessageSize + 1}
	e, err := message.Read(src)
	if err != nil && !message.IsUnknownCharset(err) {
		return nil, err
	}
	h := gomail.Header{Header: e.Header}
	p := &Parsed{From: addrList(h, "From"), To: addrList(h, "To"), Cc: addrList(h, "Cc"), Bcc: addrList(h, "Bcc"), ReplyTo: addrList(h, "Reply-To"), Attachments: []Attachment{}}
	p.Subject, _ = h.Subject()
	p.Date, _ = h.Date()
	p.MessageID = h.Get("Message-Id")
	p.References = strings.TrimSpace(h.Get("References"))
	if v := strings.TrimSpace(h.Get("In-Reply-To")); reMsgID.MatchString(v) {
		p.InReplyTo = v // one message id, or nothing: it is written by whoever sent the message
	}

	deadline := time.Now().Add(maxParseTime)
	budget := MaxMessageSize // decoded bytes this message may keep in memory
	read := func(body io.Reader) []byte {
		data, cut := readLimited(body, min(maxPartSize, budget))
		budget -= int64(len(data))
		if cut {
			p.Truncated = true
		}
		return data
	}
	w := newPartWalker(e)
	idx := 0
	for {
		if idx >= maxMIMEParts || budget <= 0 || time.Now().After(deadline) {
			p.Truncated = true
			break
		}
		part, err := w.next()
		if err == io.EOF {
			break
		}
		if err != nil {
			if message.IsUnknownCharset(err) && part != nil {
				// keep going with raw bytes
			} else {
				break
			}
		}
		idx++
		switch ph := part.Header.(type) {
		case *gomail.InlineHeader:
			ct, params, _ := ph.ContentType()
			cid := strings.Trim(ph.Get("Content-Id"), "<> ")
			switch {
			case ct == "text/plain" && p.Text == "":
				p.Text = stripBOM(read(part.Body))
			case ct == "text/html" && p.HTML == "":
				p.HTML = stripBOM(read(part.Body))
			case strings.HasPrefix(ct, "text/"):
				// an extra text part: skipped, the walker discards its body
			default:
				data := read(part.Body)
				name := params["name"]
				if name == "" && cid != "" {
					name = cid
				}
				if name == "" {
					name = "anexo-" + strconv.Itoa(idx)
				}
				name = CleanFilename(name)
				p.Attachments = append(p.Attachments, Attachment{Index: idx, Name: name, Type: ct, Size: len(data), ContentID: cid, Inline: cid != "", Dangerous: DangerousAttachment(name, ct), data: data})
			}
		case *gomail.AttachmentHeader:
			ct, _, _ := ph.ContentType()
			name, _ := ph.Filename()
			if name == "" {
				name = "anexo-" + strconv.Itoa(idx)
			}
			data := read(part.Body)
			cid := strings.Trim(ph.Get("Content-Id"), "<> ")
			name = CleanFilename(name)
			p.Attachments = append(p.Attachments, Attachment{Index: idx, Name: name, Type: ct, Size: len(data), ContentID: cid, Dangerous: DangerousAttachment(name, ct), data: data})
		}
	}
	if w.skipped || src.N <= 0 {
		p.Truncated = true
	}
	return p, nil
}

// Part returns an attachment by index or Content-ID.
func (p *Parsed) Part(index int, cid string) *Attachment {
	for i := range p.Attachments {
		a := &p.Attachments[i]
		if (index > 0 && a.Index == index) || (cid != "" && strings.EqualFold(a.ContentID, cid)) {
			return a
		}
	}
	return nil
}

func (a *Attachment) Data() []byte { return a.data }

var (
	reSpaces   = regexp.MustCompile(`\s+`)
	reQuote    = regexp.MustCompile(`(?m)^>.*$`)
	reNewlines = regexp.MustCompile(`\n{3,}`)
)

// Tags whose end starts a new line in the plain-text version.
var lineEnd = map[string]bool{"p": true, "div": true, "li": true, "tr": true, "td": true, "table": true, "blockquote": true,
	"h1": true, "h2": true, "h3": true, "h4": true, "h5": true, "h6": true}

// HTMLToText makes a rough plain-text version of HTML.
//
// It reads the HTML once with a tokenizer, so the time grows in line with the
// size of the input. The regular expressions it replaced took quadratic time on
// input such as thousands of unclosed <style> tags: one hostile message could
// keep a processor busy for minutes.
func HTMLToText(s string) string {
	z := xhtml.NewTokenizer(strings.NewReader(s))
	var b strings.Builder
	b.Grow(len(s))
	inHead, raw := false, false // inside <head>; right after <script> or <style>
loop:
	for {
		switch z.Next() {
		case xhtml.ErrorToken:
			break loop
		case xhtml.TextToken:
			if !inHead && !raw {
				b.Write(z.Text())
			}
		case xhtml.StartTagToken, xhtml.SelfClosingTagToken:
			name, _ := z.TagName()
			raw = false
			switch string(name) {
			case "head":
				inHead = true
			case "body":
				inHead = false
			case "script", "style":
				raw = true // the tokenizer hands their content over as one text token
			case "br":
				b.WriteByte('\n')
			}
		case xhtml.EndTagToken:
			name, _ := z.TagName()
			raw = false
			if string(name) == "head" {
				inHead = false
			} else if lineEnd[string(name)] && !inHead {
				b.WriteByte('\n')
			}
		}
	}
	lines := strings.Split(b.String(), "\n")
	for i, l := range lines {
		lines[i] = strings.TrimSpace(reSpaces.ReplaceAllString(l, " "))
	}
	return strings.TrimSpace(reNewlines.ReplaceAllString(strings.Join(lines, "\n"), "\n\n"))
}

// maxPreviewInput bounds what a preview is computed from. Servers that support
// partial fetch send about 3 KB; the others send the whole text part.
const maxPreviewInput = 64 << 10

// previewText decodes a possibly truncated text part into a short preview.
func previewText(raw []byte, p previewPart) string {
	if len(raw) > maxPreviewInput {
		raw = raw[:maxPreviewInput]
	}
	var r io.Reader = bytes.NewReader(raw)
	switch p.encoding {
	case "base64":
		clean := bytes.Map(func(r rune) rune {
			if r == '\r' || r == '\n' || r == ' ' {
				return -1
			}
			return r
		}, raw)
		clean = clean[:len(clean)/4*4]
		dec, _ := base64.StdEncoding.DecodeString(string(clean))
		r = bytes.NewReader(dec)
	case "quoted-printable":
		r = quotedprintable.NewReader(bytes.NewReader(raw))
	}
	if p.charset != "" && !strings.EqualFold(p.charset, "utf-8") && !strings.EqualFold(p.charset, "us-ascii") {
		if cr, err := charset.Reader(p.charset, r); err == nil {
			r = cr
		}
	}
	b, _ := io.ReadAll(r)
	s := string(b)
	if p.html {
		s = HTMLToText(s)
	}
	s = reQuote.ReplaceAllString(s, "")
	s = strings.TrimSpace(reSpaces.ReplaceAllString(s, " "))
	if !utf8.ValidString(s) {
		s = strings.ToValidUTF8(s, "")
	}
	if len([]rune(s)) > 180 {
		s = string([]rune(s)[:180])
	}
	return s
}
