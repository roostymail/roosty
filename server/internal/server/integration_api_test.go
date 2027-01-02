//go:build integration

// Integration tests of each API method against a real mail server: the paths
// the first file does not walk, and what each method answers when it is asked
// for something wrong. Run with `make itest`.
package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"reflect"
	"sort"
	"strings"
	"testing"
)

// apiRaw runs one method and returns its result as it came, error included.
func apiRaw(t *testing.T, cl *client, method, args string) map[string]any {
	t.Helper()
	code, body, _ := cl.do("POST", "/api", `{"calls":[["`+method+`",`+args+`,"x"]]}`, true)
	if code != http.StatusOK {
		t.Fatalf("%s: HTTP %d %v", method, code, body)
	}
	return body["results"].([]any)[0].([]any)[1].(map[string]any)
}

// apiErr runs one method that must fail and returns the message for the user.
func apiErr(t *testing.T, cl *client, method, args string) string {
	t.Helper()
	res := apiRaw(t, cl, method, args)
	msg, _ := res["error"].(string)
	if msg == "" {
		t.Fatalf("%s %s: expected an error, got %v", method, args, res)
	}
	return msg
}

func queryIDs(t *testing.T, cl *client, args string) ([]float64, float64) {
	t.Helper()
	q := apiCall(t, cl, "Email/query", args)
	ids := []float64{}
	for _, id := range q["ids"].([]any) {
		ids = append(ids, id.(float64))
	}
	return ids, q["total"].(float64)
}

func summary(t *testing.T, cl *client, mailbox string, id any) map[string]any {
	t.Helper()
	list := apiCall(t, cl, "Email/get", fmt.Sprintf(`{"mailbox":%q,"ids":[%v]}`, mailbox, id))["list"].([]any)
	if len(list) != 1 {
		t.Fatalf("Email/get %v in %s returned %d messages", id, mailbox, len(list))
	}
	return list[0].(map[string]any)
}

// A uid no mailbox in these tests ever reaches.
const noSuchID = 4000000000

func TestIT_MailboxCreate(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	name := "Projetos " + token
	cl := c.login(c.user1, c.pass1)

	apiCall(t, cl, "Mailbox/create", fmt.Sprintf(`{"name":%q}`, name))
	var box map[string]any
	for _, m := range apiCall(t, cl, "Mailbox/get", `{}`)["list"].([]any) {
		if mb := m.(map[string]any); mb["name"] == name {
			box = mb
		}
	}
	if box == nil {
		t.Fatalf("created folder %q is not listed", name)
	}
	if role, _ := box["role"].(string); role != "" {
		t.Errorf("a folder made by the user has role %q", role)
	}
	if box["total"] != float64(0) || box["unread"] != float64(0) {
		t.Errorf("new folder is not empty: %v", box)
	}

	// the new folder works as a destination
	c.deliver(c.user1, "Para a pasta "+token, "corpo")
	m := waitFor(t, cl, "INBOX", token)
	apiCall(t, cl, "Email/set", fmt.Sprintf(`{"mailbox":"INBOX","ids":[%v],"moveTo":%q}`, m["id"], box["id"]))
	if waitFor(t, cl, box["id"].(string), token) == nil || !gone(t, cl, "INBOX", token) {
		t.Error("message was not moved into the new folder")
	}

	apiErr(t, cl, "Mailbox/create", fmt.Sprintf(`{"name":%q}`, name)) // already exists
	for _, bad := range []string{`{"name":""}`, `{"name":"   "}`, `{}`, `{"name":"x","inside":"y"}`, `{"name":7}`, `{"name":"x","parent":7}`} {
		if msg := apiErr(t, cl, "Mailbox/create", bad); msg != "nome de pasta inválido" {
			t.Errorf("Mailbox/create %s: error %q", bad, msg)
		}
	}
}

func TestIT_QueryPagesAndFilters(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	cl := c.login(c.user1, c.pass1)
	// One word shared by the five and one word of its own for each. Mail
	// servers with full-text search (Dovecot) do not find phrases with
	// one-character words reliably, so the tests search for whole words.
	for i := 1; i <= 5; i++ {
		own := itToken()
		c.deliver(c.user1, "Pagina "+token+" "+own, "corpo")
		waitFor(t, cl, "INBOX", own)
	}
	text := fmt.Sprintf(`"filter":{"text":%q}`, token)

	all, total := queryIDs(t, cl, `{"mailbox":"INBOX",`+text+`}`)
	if len(all) != 5 || total != 5 {
		t.Fatalf("query = %v, total %v; want the 5 messages", all, total)
	}
	if !sort.SliceIsSorted(all, func(i, j int) bool { return all[i] > all[j] }) {
		t.Errorf("not newest first: %v", all)
	}
	var paged []float64
	for _, pos := range []int{0, 2, 4} {
		ids, total := queryIDs(t, cl, fmt.Sprintf(`{"mailbox":"INBOX",%s,"position":%d,"limit":2}`, text, pos))
		if total != 5 || len(ids) > 2 {
			t.Errorf("page at %d: %v, total %v", pos, ids, total)
		}
		paged = append(paged, ids...)
	}
	if fmt.Sprint(paged) != fmt.Sprint(all) {
		t.Errorf("pages %v do not add up to the whole list %v", paged, all)
	}
	if ids, total := queryIDs(t, cl, `{"mailbox":"INBOX",`+text+`,"position":99}`); len(ids) != 0 || total != 5 {
		t.Errorf("past the end: %v, total %v", ids, total)
	}

	// filters
	apiCall(t, cl, "Email/set", fmt.Sprintf(`{"mailbox":"INBOX","ids":[%v,%v],"seen":true}`, all[0], all[1]))
	apiCall(t, cl, "Email/set", fmt.Sprintf(`{"mailbox":"INBOX","ids":[%v],"flagged":true}`, all[4]))
	if ids, total := queryIDs(t, cl, fmt.Sprintf(`{"mailbox":"INBOX","filter":{"text":%q,"unread":true}}`, token)); len(ids) != 3 || total != 3 {
		t.Errorf("unread filter: %v, total %v; want 3", ids, total)
	}
	if ids, _ := queryIDs(t, cl, fmt.Sprintf(`{"mailbox":"INBOX","filter":{"text":%q,"flagged":true}}`, token)); len(ids) != 1 || ids[0] != all[4] {
		t.Errorf("flagged filter: %v, want [%v]", ids, all[4])
	}
	if ids, total := queryIDs(t, cl, fmt.Sprintf(`{"mailbox":"INBOX","filter":{"text":"nada%s"}}`, token)); len(ids) != 0 || total != 0 {
		t.Errorf("search with no match: %v, total %v", ids, total)
	}

	// wrong questions
	apiErr(t, cl, "Email/query", `{"mailbox":"Pasta que nao existe `+token+`"}`)
	apiErr(t, cl, "Email/query", `{"mailbox":"INBOX","filter":{"text":"x","sql":"y"}}`)
	apiErr(t, cl, "Email/query", `{"mailbox":"INBOX","limit":"muitos"}`)
	if ids, _ := queryIDs(t, cl, `{"mailbox":"INBOX",`+text+`,"limit":100000}`); len(ids) != 5 {
		t.Errorf("an absurd limit must fall back to the default, got %d messages", len(ids))
	}
}

func TestIT_GetSummaries(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	cl := c.login(c.user1, c.pass1)
	c.deliver(c.user1, "Primeira "+token, "corpo da primeira")
	c.deliver(c.user1, "Segunda "+token, "corpo da segunda")
	a := waitFor(t, cl, "INBOX", "Primeira "+token)
	b := waitFor(t, cl, "INBOX", "Segunda "+token)

	list := apiCall(t, cl, "Email/get", fmt.Sprintf(`{"mailbox":"INBOX","ids":[%v,%v,%d]}`, a["id"], b["id"], noSuchID))["list"].([]any)
	if len(list) != 2 {
		t.Fatalf("got %d summaries, want the 2 that exist", len(list))
	}
	for _, item := range list {
		m := item.(map[string]any)
		from := m["from"].([]any)[0].(map[string]any)
		to := m["to"].([]any)[0].(map[string]any)
		if from["email"] != "remetente@exemplo.test" || from["name"] != "Remetente Teste" || to["email"] != c.user1 {
			t.Errorf("from/to wrong: %v / %v", from, to)
		}
		if m["mailbox"] != "INBOX" || m["unread"] != true || m["flagged"] != false || m["hasAttachment"] != false {
			t.Errorf("state wrong: %v", m)
		}
		if m["size"].(float64) <= 0 || m["date"] == "" || !strings.Contains(m["messageId"].(string), "@exemplo.test") {
			t.Errorf("size, date or message id missing: %v", m)
		}
		if !strings.Contains(m["preview"].(string), "corpo da") {
			t.Errorf("preview = %q", m["preview"])
		}
	}
	if list := apiCall(t, cl, "Email/get", `{"mailbox":"INBOX","ids":[]}`)["list"].([]any); len(list) != 0 {
		t.Errorf("no ids must give no messages, got %d", len(list))
	}
	apiErr(t, cl, "Email/get", `{"mailbox":"INBOX","ids":[-1]}`)
	apiErr(t, cl, "Email/get", `{"mailbox":"INBOX","ids":"1"}`)
	apiErr(t, cl, "Email/get", fmt.Sprintf(`{"mailbox":"Nao existe %s","ids":[1]}`, token))
}

func TestIT_BodyMarksAsReadAndRefusesWhatIsNotThere(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	cl := c.login(c.user1, c.pass1)
	c.deliver(c.user1, "Leitura "+token, "corpo")
	m := waitFor(t, cl, "INBOX", token)

	if summary(t, cl, "INBOX", m["id"])["unread"] != true {
		t.Fatal("listing a message must not mark it as read")
	}
	body := apiCall(t, cl, "Email/body", fmt.Sprintf(`{"mailbox":"INBOX","id":%v}`, m["id"]))
	if body["hasHtml"] != false || body["blocked"] != float64(0) || body["remoteAllowed"] != false {
		t.Errorf("plain text message described wrongly: %v", body)
	}
	if summary(t, cl, "INBOX", m["id"])["unread"] != false {
		t.Error("opening a message must mark it as read")
	}

	apiErr(t, cl, "Email/body", fmt.Sprintf(`{"mailbox":"INBOX","id":%d}`, noSuchID))
	apiErr(t, cl, "Email/body", `{"mailbox":"INBOX"}`)
	apiErr(t, cl, "Email/body", fmt.Sprintf(`{"mailbox":"Nao existe %s","id":%v}`, token, m["id"]))
	apiErr(t, cl, "Email/body", fmt.Sprintf(`{"mailbox":"INBOX","id":%v,"raw":true}`, m["id"]))
	// the connection is still good after the refusals
	apiCall(t, cl, "Email/body", fmt.Sprintf(`{"mailbox":"INBOX","id":%v}`, m["id"]))
}

func TestIT_SetFlagsRolesAndDestroy(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	cl := c.login(c.user1, c.pass1)
	for _, s := range []string{"Arquivar", "Lixo", "Spam", "Apagar", "Fica"} {
		c.deliver(c.user1, s+" "+token, "corpo")
	}
	id := func(subject string) any { return waitFor(t, cl, "INBOX", subject+" "+token)["id"] }
	set := func(args string) { t.Helper(); apiCall(t, cl, "Email/set", `{"mailbox":"INBOX",`+args+`}`) }

	// flags, on and off, several in one call
	a := id("Arquivar")
	set(fmt.Sprintf(`"ids":[%v],"seen":true,"flagged":true`, a))
	if m := summary(t, cl, "INBOX", a); m["unread"] != false || m["flagged"] != true {
		t.Errorf("after seen+flagged: %v", m)
	}
	set(fmt.Sprintf(`"ids":[%v],"seen":false,"flagged":false`, a))
	if m := summary(t, cl, "INBOX", a); m["unread"] != true || m["flagged"] != false {
		t.Errorf("after clearing both: %v", m)
	}

	// each role folder is found, or made when the server does not have it
	for subject, role := range map[string]string{"Arquivar": "archive", "Lixo": "trash", "Spam": "junk"} {
		set(fmt.Sprintf(`"ids":[%v],"moveToRole":%q`, id(subject), role))
		if waitFor(t, cl, boxByRole(t, cl, role), subject+" "+token) == nil || !gone(t, cl, "INBOX", subject+" "+token) {
			t.Errorf("%s: message did not go to the %s folder", subject, role)
		}
	}

	set(fmt.Sprintf(`"ids":[%v],"destroy":true`, id("Apagar")))
	if !gone(t, cl, "INBOX", "Apagar "+token) {
		t.Error("destroyed message is still in the inbox")
	}

	// wrong questions change nothing
	for _, bad := range []string{
		`{"mailbox":"INBOX","ids":[],"seen":true}`,
		`{"mailbox":"INBOX","seen":true}`,
		`{"mailbox":"INBOX","ids":[1],"seen":"sim"}`,
		`{"mailbox":"INBOX","ids":[1],"expunge":true}`,
		fmt.Sprintf(`{"mailbox":"Nao existe %s","ids":[1],"seen":true}`, token),
	} {
		apiErr(t, cl, "Email/set", bad)
	}
	stays := id("Fica")
	apiErr(t, cl, "Email/set", fmt.Sprintf(`{"mailbox":"INBOX","ids":[%v],"moveTo":"Nao existe %s"}`, stays, token))
	apiErr(t, cl, "Email/set", fmt.Sprintf(`{"mailbox":"INBOX","ids":[%v],"moveToRole":"inexistente"}`, stays))
	if summary(t, cl, "INBOX", stays)["subject"] != "Fica "+token {
		t.Error("a move that failed took the message out of the inbox")
	}
	// ids that are not there are not an error: the message may have been
	// moved from another device a moment ago
	apiCall(t, cl, "Email/set", fmt.Sprintf(`{"mailbox":"INBOX","ids":[%d],"seen":true}`, noSuchID))
}

func TestIT_TrustedSenderShowsRemoteImages(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	cl := c.login(c.user1, c.pass1)
	html := `<p>Oferta ` + token + `</p><img src="https://cdn.exemplo.test/banner.png" width="600" height="200">`
	c.deliver(c.user1, "Imagens "+token, html, "MIME-Version: 1.0", "Content-Type: text/html; charset=utf-8")
	m := waitFor(t, cl, "INBOX", token)
	open := func(extra string) map[string]any {
		t.Helper()
		return apiCall(t, cl, "Email/body", fmt.Sprintf(`{"mailbox":"INBOX","id":%v%s}`, m["id"], extra))
	}

	if b := open(""); b["blocked"] != float64(1) || b["remoteAllowed"] != false || strings.Contains(b["html"].(string), "/img/") {
		t.Fatalf("remote image must be blocked by default: %v", b)
	}
	if b := open(`,"allowRemote":true`); b["remoteAllowed"] != true || b["blocked"] != float64(0) || !strings.Contains(b["html"].(string), `src="/img/`) {
		t.Errorf("allowRemote must show the image through the proxy: %v", b)
	}
	if strings.Contains(open(`,"allowRemote":true`)["html"].(string), "cdn.exemplo.test") {
		t.Error("the address of the image leaked into the page instead of going through the proxy")
	}
	if b := open(""); b["remoteAllowed"] != false {
		t.Error("allowing once must not be remembered")
	}

	for _, bad := range []string{`{"email":"nao e um endereco"}`, `{"email":""}`, `{}`, `{"email":"a@b.test","all":true}`, `{"email":["a@b.test"]}`} {
		if msg := apiErr(t, cl, "Sender/trust", bad); msg != "endereço inválido" {
			t.Errorf("Sender/trust %s: error %q", bad, msg)
		}
	}
	apiCall(t, cl, "Sender/trust", `{"email":"  Remetente@Exemplo.Test "}`)
	apiCall(t, cl, "Sender/trust", `{"email":"remetente@exemplo.test"}`) // twice is the same as once
	if b := open(""); b["remoteAllowed"] != true || b["blocked"] != float64(0) {
		t.Errorf("a trusted sender's images must show without asking: %v", b)
	}
	_, me, _ := cl.do("GET", "/api/me", "", false)
	trusted := me["prefs"].(map[string]any)["trustedSenders"].([]any)
	n := 0
	for _, s := range trusted {
		if s == "remetente@exemplo.test" {
			n++
		}
	}
	if n != 1 {
		t.Errorf("trusted senders = %v, want the address once, in lower case", trusted)
	}

	// trust belongs to the account that gave it
	other := c.login(c.user2, c.pass2)
	c.deliver(c.user2, "Imagens "+token, html, "MIME-Version: 1.0", "Content-Type: text/html; charset=utf-8")
	m2 := waitFor(t, other, "INBOX", token)
	if b := apiCall(t, other, "Email/body", fmt.Sprintf(`{"mailbox":"INBOX","id":%v}`, m2["id"])); b["remoteAllowed"] != false {
		t.Error("one account's trusted sender was trusted for another account")
	}
}

func TestIT_BatchReferencesAndErrors(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	cl := c.login(c.user1, c.pass1)
	c.deliver(c.user1, "Lote "+token, "corpo")
	waitFor(t, cl, "INBOX", token)

	// a later call uses the answer of an earlier one; a failed call does not
	// stop the ones after it
	code, body, _ := cl.do("POST", "/api", fmt.Sprintf(`{"calls":[
		["Email/query",{"mailbox":"INBOX","filter":{"text":%q}},"q"],
		["Email/get",{"mailbox":"INBOX","#ids":{"resultOf":"q","path":"/ids"}},"g"],
		["Email/get",{"mailbox":"INBOX","#ids":{"resultOf":"nada","path":"/ids"}},"bad-ref"],
		["Email/explode",{},"unknown"],
		["Mailbox/get",{"extra":1},"ignored-args"],
		["Mailbox/get",null,"null-args"],
		["Email/query","texto","bad-args"]
	]}`, token), true)
	if code != http.StatusOK {
		t.Fatalf("batch: HTTP %d %v", code, body)
	}
	results := body["results"].([]any)
	if len(results) != 7 {
		t.Fatalf("%d results for 7 calls", len(results))
	}
	at := func(i int) (string, map[string]any, string) {
		r := results[i].([]any)
		return r[0].(string), r[1].(map[string]any), r[2].(string)
	}
	if name, res, tag := at(1); name != "Email/get" || tag != "g" || len(res["list"].([]any)) != 1 {
		t.Errorf("reference to an earlier result not resolved: %v", res)
	} else if s := res["list"].([]any)[0].(map[string]any)["subject"]; s != "Lote "+token {
		t.Errorf("wrong message through the reference: %v", s)
	}
	for i, want := range map[int]string{2: "referência", 3: "método desconhecido", 6: "argumentos inválidos"} {
		_, res, _ := at(i)
		if msg, _ := res["error"].(string); !strings.Contains(msg, want) {
			t.Errorf("call %d: error %q, want one about %q", i, msg, want)
		}
	}
	if _, res, _ := at(3); strings.Contains(res["error"].(string), "<") {
		t.Errorf("error text: %v", res)
	}
	if _, res, tag := at(5); res["list"] == nil || tag != "null-args" {
		t.Errorf("a call after failed ones must still run: %v", res)
	}

	// the envelope itself
	many := strings.Repeat(`["Mailbox/get",{},"x"],`, 17)
	for about, payload := range map[string]string{
		"no calls":       `{"calls":[]}`,
		"too many calls": `{"calls":[` + strings.TrimSuffix(many, ",") + `]}`,
		"not JSON":       `{"calls":`,
		"unknown field":  `{"calls":[["Mailbox/get",{},"x"]],"admin":true}`,
		"wrong shape":    `{"calls":{"Mailbox/get":{}}}`,
	} {
		if code, _, _ := cl.do("POST", "/api", payload, true); code != http.StatusBadRequest {
			t.Errorf("%s: HTTP %d, want 400", about, code)
		}
	}
	if code, _, _ := newClient(t, c.base).do("POST", "/api", `{"calls":[["Mailbox/get",{},"x"]]}`, true); code != http.StatusUnauthorized {
		t.Errorf("without a session: HTTP %d, want 401", code)
	}
	if code, _, _ := cl.do("POST", "/api", `{"calls":[["Mailbox/get",{},"x"]]}`, false); code != http.StatusForbidden {
		t.Errorf("without the anti-forgery header: HTTP %d, want 403", code)
	}
}

func TestIT_DraftIsReplacedNotDuplicated(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	cl := c.login(c.user1, c.pass1)
	apiCall(t, cl, "Email/saveDraft", fmt.Sprintf(`{"subject":"Inicial %s","html":"<p>um</p>","to":[%q]}`, token, c.user2))
	drafts := boxByRole(t, cl, "drafts") // made by the first draft on a new account
	first := waitFor(t, cl, drafts, "Inicial "+token)
	if to := first["to"].([]any)[0].(map[string]any)["email"]; to != c.user2 {
		t.Errorf("draft lost its recipient: %v", to)
	}
	apiCall(t, cl, "Email/saveDraft", fmt.Sprintf(`{"subject":"Revisada %s","html":"<p>dois</p>","replaceDraft":%v}`, token, first["id"]))
	waitFor(t, cl, drafts, "Revisada "+token)
	if ids, _ := queryIDs(t, cl, fmt.Sprintf(`{"mailbox":%q,"filter":{"text":%q}}`, drafts, token)); len(ids) != 1 {
		t.Errorf("%d drafts after saving again, want 1", len(ids))
	}
	// nothing was sent to anyone
	other := c.login(c.user2, c.pass2)
	if !gone(t, other, "INBOX", token) {
		t.Error("saving a draft delivered a message")
	}
	apiErr(t, cl, "Email/saveDraft", `{"subject":"x","html":"<p>x</p>","send":true}`)
	apiErr(t, cl, "Email/saveDraft", `{"subject":"a\r\nBcc: x@evil.test","html":"<p>x</p>"}`)
}

func TestIT_SendCopiesReplyAndDraft(t *testing.T) {
	c := setupIT(t)
	c.needSMTP()
	token := itToken()
	marina := c.login(c.user1, c.pass1)
	ana := c.login(c.user2, c.pass2)

	// a draft that is then sent: the draft goes away, a copy lands in Sent,
	// the hidden copy is delivered and its address is in nobody's headers
	apiCall(t, marina, "Email/saveDraft", fmt.Sprintf(`{"subject":"Convite %s","html":"<p>rascunho</p>"}`, token))
	drafts := boxByRole(t, marina, "drafts")
	draft := waitFor(t, marina, drafts, token)
	apiCall(t, marina, "Email/send", fmt.Sprintf(`{"fromName":"Marina Gonçalves","to":[%q],"bcc":[%q],"subject":"Convite %s","html":"<p>Vamos?</p>","replaceDraft":%v}`,
		"Ana Ribeiro <"+c.user2+">", c.user1, token, draft["id"]))
	if !gone(t, marina, drafts, token) {
		t.Error("the draft stayed after the message was sent")
	}
	sent := waitFor(t, marina, boxByRole(t, marina, "sent"), token)
	if sent["unread"] != false {
		t.Error("the copy in Sent shows as unread")
	}
	got := waitFor(t, ana, "INBOX", token)
	if from := got["from"].([]any)[0].(map[string]any); from["email"] != c.user1 || from["name"] != "Marina Gonçalves" {
		t.Errorf("from = %v", from)
	}
	if to := got["to"].([]any)[0].(map[string]any); to["email"] != c.user2 || to["name"] != "Ana Ribeiro" {
		t.Errorf("to = %v", to)
	}
	hidden := waitFor(t, marina, "INBOX", token) // the Bcc copy
	for who, cl := range map[string]*client{"recipient": ana, "hidden copy": marina} {
		m := got
		if who == "hidden copy" {
			m = hidden
		}
		msg := apiCall(t, cl, "Email/body", fmt.Sprintf(`{"mailbox":"INBOX","id":%v}`, m["id"]))["message"].(map[string]any)
		if len(msg["to"].([]any)) != 1 || len(msg["cc"].([]any)) != 0 {
			t.Errorf("%s sees to=%v cc=%v; the hidden address must not appear", who, msg["to"], msg["cc"])
		}
	}

	// a reply keeps the thread and reaches the visible copy too
	original := apiCall(t, ana, "Email/body", fmt.Sprintf(`{"mailbox":"INBOX","id":%v}`, got["id"]))["message"].(map[string]any)
	apiCall(t, ana, "Email/send", fmt.Sprintf(`{"fromName":"Ana Ribeiro","to":[%q],"cc":[%q],"subject":"Re: Convite %s","html":"<p>Vamos!</p>","inReplyTo":%q,"references":%q}`,
		c.user1, c.user2, token, original["messageId"], original["messageId"]))
	reply := waitFor(t, marina, "INBOX", "Re: Convite "+token)
	rmsg := apiCall(t, marina, "Email/body", fmt.Sprintf(`{"mailbox":"INBOX","id":%v}`, reply["id"]))["message"].(map[string]any)
	if !strings.Contains(rmsg["references"].(string), original["messageId"].(string)) {
		t.Errorf("reply lost the thread: references %q, original %q", rmsg["references"], original["messageId"])
	}
	if cc := rmsg["cc"].([]any); len(cc) != 1 || cc[0].(map[string]any)["email"] != c.user2 {
		t.Errorf("cc = %v", cc)
	}
	waitFor(t, ana, "INBOX", "Re: Convite "+token) // the copy to herself

	// what must not be sent
	for about, args := range map[string]string{
		"no recipient":        fmt.Sprintf(`{"subject":"Recusada %s","html":"<p>x</p>"}`, token),
		"not an address":      fmt.Sprintf(`{"to":["isto nao e um endereco"],"subject":"Recusada %s","html":"<p>x</p>"}`, token),
		"header injection":    fmt.Sprintf(`{"to":[%q],"subject":"Recusada %s\r\nBcc: x@evil.test","html":"<p>x</p>"}`, c.user2, token),
		"someone else's from": fmt.Sprintf(`{"to":[%q],"from":%q,"subject":"Recusada %s","html":"<p>x</p>"}`, c.user2, c.user2, token),
		"unknown upload":      fmt.Sprintf(`{"to":[%q],"subject":"Recusada %s","html":"<p>x</p>","attachments":["AAAAAAAAAAAAAAAA"]}`, c.user2, token),
		"upload path":         fmt.Sprintf(`{"to":[%q],"subject":"Recusada %s","html":"<p>x</p>","attachments":["../../roosty.db"]}`, c.user2, token),
	} {
		apiErr(t, marina, "Email/send", args)
		if !gone(t, ana, "INBOX", "Recusada "+token) {
			t.Errorf("%s: a message was delivered anyway", about)
		}
	}
}

// A move answers with where the messages went and the ids they have there,
// which is what "undo" needs to bring them back.
func TestIT_MoveAnswersWhereTheMessagesWent(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	cl := c.login(c.user1, c.pass1)
	for _, s := range []string{"Um", "Dois", "Fica"} {
		c.deliver(c.user1, s+" "+token, "corpo")
	}
	id := func(subject string) any { return waitFor(t, cl, "INBOX", subject+" "+token)["id"] }
	moved := func(res map[string]any) (string, []any) {
		t.Helper()
		m, ok := res["moved"].(map[string]any)
		if !ok {
			t.Fatalf("no \"moved\" in the answer: %v", res)
		}
		box, _ := m["mailbox"].(string)
		ids, _ := m["ids"].([]any)
		return box, ids
	}
	subjects := func(box string, ids []any) []string {
		t.Helper()
		out := []string{}
		for _, i := range ids {
			s, _ := summary(t, cl, box, i)["subject"].(string)
			out = append(out, strings.TrimSuffix(s, " "+token))
		}
		sort.Strings(out)
		return out
	}

	// to a role folder: the answer names the folder and the new ids
	res := apiCall(t, cl, "Email/set", fmt.Sprintf(`{"mailbox":"INBOX","ids":[%v,%v],"moveToRole":"archive"}`, id("Um"), id("Dois")))
	box, ids := moved(res)
	if box != boxByRole(t, cl, "archive") {
		t.Errorf("moved to %q, want the archive folder %q", box, boxByRole(t, cl, "archive"))
	}
	if got := subjects(box, ids); !reflect.DeepEqual(got, []string{"Dois", "Um"}) {
		t.Fatalf("the ids of the answer are %v in %s, want the two messages that were moved", got, box)
	}

	// undo: the same call the other way, with those ids
	back := apiCall(t, cl, "Email/set", fmt.Sprintf(`{"mailbox":%q,"ids":[%v,%v],"moveTo":"INBOX"}`, box, ids[0], ids[1]))
	inbox, again := moved(back)
	if inbox != "INBOX" {
		t.Errorf("moved back to %q, want INBOX", inbox)
	}
	if got := subjects("INBOX", again); !reflect.DeepEqual(got, []string{"Dois", "Um"}) {
		t.Errorf("after undo the inbox has %v under the new ids, want both messages", got)
	}
	if !gone(t, cl, box, "Um "+token) {
		t.Error("the message is still in the archive after being moved back")
	}

	// deleting from the inbox is a move to the trash, and says so
	res = apiCall(t, cl, "Email/set", fmt.Sprintf(`{"mailbox":"INBOX","ids":[%v],"destroy":true}`, id("Um")))
	trash, tids := moved(res)
	if trash != boxByRole(t, cl, "trash") || len(tids) != 1 {
		t.Fatalf("delete answered %q %v, want one id in the trash", trash, tids)
	}
	// deleting from the trash is for good: nothing to bring back
	res = apiCall(t, cl, "Email/set", fmt.Sprintf(`{"mailbox":%q,"ids":[%v],"destroy":true}`, trash, tids[0]))
	if _, has := res["moved"]; has || res["ok"] != true {
		t.Errorf("a permanent delete must not say the message was moved: %v", res)
	}
	// a change of flags moves nothing
	res = apiCall(t, cl, "Email/set", fmt.Sprintf(`{"mailbox":"INBOX","ids":[%v],"flagged":true}`, id("Fica")))
	if _, has := res["moved"]; has || res["ok"] != true {
		t.Errorf("a flag change must not say the message was moved: %v", res)
	}
}

func TestIT_MarkAllReadAndEmptyFolders(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	cl := c.login(c.user1, c.pass1)
	for _, s := range []string{"Lixo", "Restos", "Propaganda", "Fica"} {
		c.deliver(c.user1, s+" "+token, "corpo")
	}
	id := func(subject string) any { return waitFor(t, cl, "INBOX", subject+" "+token)["id"] }
	count := func(box, filter string) float64 {
		t.Helper()
		_, total := queryIDs(t, cl, fmt.Sprintf(`{"mailbox":%q,"filter":%s}`, box, filter))
		return total
	}
	for _, s := range []string{"Lixo", "Restos", "Propaganda", "Fica"} {
		id(s)
	}

	// every message of the folder becomes read, and only of that folder
	if count("INBOX", `{"unread":true}`) < 4 {
		t.Fatal("the new messages should be unread to begin with")
	}
	res := apiCall(t, cl, "Mailbox/markAllRead", `{"mailbox":"INBOX"}`)
	if res["ok"] != true {
		t.Errorf("markAllRead answered %v", res)
	}
	if n := count("INBOX", `{"unread":true}`); n != 0 {
		t.Errorf("%v messages still unread in the inbox after markAllRead", n)
	}
	if summary(t, cl, "INBOX", id("Fica"))["unread"] != false {
		t.Error("a message is still unread after markAllRead")
	}

	apiCall(t, cl, "Email/set", fmt.Sprintf(`{"mailbox":"INBOX","ids":[%v,%v],"destroy":true}`, id("Lixo"), id("Restos")))
	apiCall(t, cl, "Email/set", fmt.Sprintf(`{"mailbox":"INBOX","ids":[%v],"moveToRole":"junk"}`, id("Propaganda")))
	trash, junk := boxByRole(t, cl, "trash"), boxByRole(t, cl, "junk")
	waitFor(t, cl, trash, "Lixo "+token)
	waitFor(t, cl, junk, "Propaganda "+token)

	// only the trash and the spam folder can be emptied; the refusal changes nothing
	own := "Pasta" + token
	apiCall(t, cl, "Mailbox/create", fmt.Sprintf(`{"name":%q}`, own))
	for _, box := range []string{"INBOX", own, "Nao existe " + token, ""} {
		if msg := apiErr(t, cl, "Mailbox/empty", fmt.Sprintf(`{"mailbox":%q}`, box)); msg == "" {
			t.Errorf("emptying %q was not refused", box)
		}
	}
	apiErr(t, cl, "Mailbox/empty", `{}`)
	apiErr(t, cl, "Mailbox/empty", fmt.Sprintf(`{"mailbox":%q,"force":true}`, trash))
	apiErr(t, cl, "Mailbox/empty", `{"mailbox":["INBOX"]}`)
	if summary(t, cl, "INBOX", id("Fica"))["subject"] != "Fica "+token {
		t.Fatal("a refused empty took a message out of the inbox")
	}
	if gone(t, cl, trash, "Lixo "+token) {
		t.Fatal("a refused empty took a message out of the trash")
	}

	// the trash: everything in it is gone for good, and nothing else
	if res := apiCall(t, cl, "Mailbox/empty", fmt.Sprintf(`{"mailbox":%q}`, trash)); res["ok"] != true {
		t.Errorf("empty answered %v", res)
	}
	if n := count(trash, `{}`); n != 0 {
		t.Errorf("%v messages left in the trash after emptying it", n)
	}
	if gone(t, cl, junk, "Propaganda "+token) {
		t.Error("emptying the trash took a message out of the spam folder")
	}
	if summary(t, cl, "INBOX", id("Fica"))["subject"] != "Fica "+token {
		t.Error("emptying the trash took a message out of the inbox")
	}

	// the spam folder too
	apiCall(t, cl, "Mailbox/empty", fmt.Sprintf(`{"mailbox":%q}`, junk))
	if n := count(junk, `{}`); n != 0 {
		t.Errorf("%v messages left in the spam folder after emptying it", n)
	}

	// an empty folder is not an error, for either method
	apiCall(t, cl, "Mailbox/empty", fmt.Sprintf(`{"mailbox":%q}`, trash))
	apiCall(t, cl, "Mailbox/markAllRead", fmt.Sprintf(`{"mailbox":%q}`, trash))

	// wrong questions
	apiErr(t, cl, "Mailbox/markAllRead", `{}`)
	apiErr(t, cl, "Mailbox/markAllRead", `{"mailbox":""}`)
	apiErr(t, cl, "Mailbox/markAllRead", `{"mailbox":"INBOX","ids":[1]}`)
	apiErr(t, cl, "Mailbox/markAllRead", fmt.Sprintf(`{"mailbox":"Nao existe %s"}`, token))
}

func TestIT_MailboxSubfolderRenameAndDelete(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	cl := c.login(c.user1, c.pass1)
	boxes := func() map[string]map[string]any {
		t.Helper()
		out := map[string]map[string]any{}
		for _, m := range apiCall(t, cl, "Mailbox/get", `{}`)["list"].([]any) {
			mb := m.(map[string]any)
			out[mb["id"].(string)] = mb
		}
		return out
	}
	call := func(method, format string, a ...any) map[string]any {
		t.Helper()
		return apiCall(t, cl, method, fmt.Sprintf(format, a...))
	}
	refused := func(method, format string, a ...any) string {
		t.Helper()
		return apiErr(t, cl, method, fmt.Sprintf(format, a...))
	}

	top := "Clientes " + token
	call("Mailbox/create", `{"name":%q}`, top)
	c.deliver(c.user1, "Contrato "+token, "corpo")
	c.deliver(c.user1, "Fica "+token, "corpo")
	m := waitFor(t, cl, "INBOX", "Contrato "+token)
	waitFor(t, cl, "INBOX", "Fica "+token)
	call("Email/set", `{"mailbox":"INBOX","ids":[%v],"moveTo":%q}`, m["id"], top)
	waitFor(t, cl, top, "Contrato "+token)

	// a folder inside another
	call("Mailbox/create", `{"name":"Ativos","parent":%q}`, top)
	var child string
	for id, b := range boxes() {
		if b["parent"] == top && b["name"] == "Ativos" {
			child = id
		}
	}
	if child == "" {
		t.Fatalf("the folder created inside %q is not listed under it: %v", top, boxes())
	}
	sep := strings.TrimSuffix(strings.TrimPrefix(child, top), "Ativos")
	if len(sep) != 1 {
		t.Fatalf("cannot tell the separator from %q", child)
	}
	refused("Mailbox/create", `{"name":"Ativos","parent":%q}`, top) // already there
	if msg := refused("Mailbox/create", `{"name":"x","parent":"Nao existe %s"}`, token); msg != "pasta não encontrada" {
		t.Errorf("a folder inside one that does not exist: %q", msg)
	}
	for _, bad := range []string{"a" + sep + "b", "a*", " x", `a\r\nb`} {
		if msg := refused("Mailbox/create", `{"name":"%s","parent":%q}`, bad, top); msg != "nome de pasta inválido" {
			t.Errorf("subfolder named %q: %q", bad, msg)
		}
	}

	// renaming takes the messages and the folders inside along
	res := call("Mailbox/rename", `{"mailbox":%q,"name":"Contas %s"}`, top, token)
	renamed := "Contas " + token
	if res["ok"] != true || res["id"] != renamed {
		t.Errorf("rename answered %v, want the new id %q", res, renamed)
	}
	now := boxes()
	if now[top] != nil || now[renamed] == nil {
		t.Fatalf("after renaming, %q should be listed and %q not", renamed, top)
	}
	movedChild := renamed + sep + "Ativos"
	if now[movedChild] == nil || now[movedChild]["parent"] != renamed || now[child] != nil {
		t.Errorf("the folder inside did not follow the rename: %v", now)
	}
	waitFor(t, cl, renamed, "Contrato "+token)

	// a folder inside keeps its place when renamed
	res = call("Mailbox/rename", `{"mailbox":%q,"name":"Antigos"}`, movedChild)
	child = renamed + sep + "Antigos"
	if res["id"] != child || boxes()[child] == nil || boxes()[child]["parent"] != renamed {
		t.Errorf("renaming a folder inside another answered %v; listed: %v", res, boxes()[child])
	}
	// the same name is nothing to do, not an error
	if res := call("Mailbox/rename", `{"mailbox":%q,"name":"Antigos"}`, child); res["id"] != child {
		t.Errorf("renaming to the same name answered %v", res)
	}

	other := "Outra " + token
	call("Mailbox/create", `{"name":%q}`, other)
	// deleting a message makes sure there is a trash folder, on a server that starts without one
	c.deliver(c.user1, "Lixo "+token, "corpo")
	call("Email/set", `{"mailbox":"INBOX","ids":[%v],"destroy":true}`, waitFor(t, cl, "INBOX", "Lixo "+token)["id"])
	trash := boxByRole(t, cl, "trash")
	if msg := refused("Mailbox/rename", `{"mailbox":%q,"name":%q}`, other, renamed); msg != "já existe uma pasta com esse nome" {
		t.Errorf("renaming onto another folder: %q", msg)
	}
	for _, system := range []string{"INBOX", trash} {
		if msg := refused("Mailbox/rename", `{"mailbox":%q,"name":"Nova %s"}`, system, token); msg != "as pastas do sistema não podem ser renomeadas nem excluídas" {
			t.Errorf("renaming %s: %q", system, msg)
		}
		if msg := refused("Mailbox/delete", `{"mailbox":%q}`, system); msg != "as pastas do sistema não podem ser renomeadas nem excluídas" {
			t.Errorf("deleting %s: %q", system, msg)
		}
	}
	if msg := refused("Mailbox/rename", `{"mailbox":"Nao existe %s","name":"x"}`, token); msg != "pasta não encontrada" {
		t.Errorf("renaming a folder that does not exist: %q", msg)
	}
	for _, bad := range []string{"", "  ", "a" + sep + "b", "a%", "x ", `a\nb`} {
		if msg := refused("Mailbox/rename", `{"mailbox":%q,"name":"%s"}`, other, bad); msg != "nome de pasta inválido" {
			t.Errorf("renaming to %q: %q", bad, msg)
		}
	}
	refused("Mailbox/rename", `{"mailbox":%q}`, other)
	refused("Mailbox/rename", `{"name":"x"}`)
	refused("Mailbox/rename", `{"mailbox":%q,"name":"x","force":true}`, other)
	if boxes()[other] == nil || boxes()[trash] == nil || boxes()["INBOX"] == nil {
		t.Fatal("a refused rename or delete changed the folders")
	}

	// deleting: not with folders inside, not what does not exist
	if msg := refused("Mailbox/delete", `{"mailbox":%q}`, renamed); msg != "a pasta tem subpastas: exclua as subpastas antes" {
		t.Errorf("deleting a folder with folders inside: %q", msg)
	}
	if msg := refused("Mailbox/delete", `{"mailbox":"Nao existe %s"}`, token); msg != "pasta não encontrada" {
		t.Errorf("deleting a folder that does not exist: %q", msg)
	}
	refused("Mailbox/delete", `{}`)
	refused("Mailbox/delete", `{"mailbox":""}`)
	refused("Mailbox/delete", `{"mailbox":%q,"recursive":true}`, renamed)
	if boxes()[renamed] == nil || boxes()[child] == nil {
		t.Fatal("a refused delete took a folder away")
	}

	// the folder that is open on this connection can be deleted too
	call("Email/query", `{"mailbox":%q}`, child)
	if res := call("Mailbox/delete", `{"mailbox":%q}`, child); res["ok"] != true {
		t.Errorf("delete answered %v", res)
	}
	call("Email/query", `{"mailbox":%q}`, renamed)
	call("Mailbox/delete", `{"mailbox":%q}`, renamed) // with a message in it
	call("Mailbox/delete", `{"mailbox":%q}`, other)
	now = boxes()
	if now[child] != nil || now[renamed] != nil || now[other] != nil {
		t.Errorf("deleted folders are still listed: %v", now)
	}
	if gone(t, cl, "INBOX", "Fica "+token) {
		t.Error("deleting folders took a message out of the inbox")
	}
}

// The message exactly as the mail server has it: always a download, never a
// page, because its content is whatever the sender wanted.
func TestIT_RawMessageIsOnlyEverADownload(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	cl := c.login(c.user1, c.pass1)
	c.deliver(c.user1, "Fonte "+token, "<script>alert(1)</script> corpo "+token)
	m := waitFor(t, cl, "INBOX", "Fonte "+token)
	get := func(query string) (*http.Response, string) {
		t.Helper()
		resp, err := cl.http.Get(c.base + "/api/raw?" + query)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		return resp, string(b)
	}

	resp, body := get(fmt.Sprintf("m=INBOX&id=%v", m["id"]))
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/raw = %d %s", resp.StatusCode, body)
	}
	if !strings.Contains(body, "Subject: Fonte "+token) || !strings.Contains(body, "corpo "+token) {
		t.Errorf("the raw message is not the message: %.300q", body)
	}
	h := resp.Header
	if ct := h.Get("Content-Type"); ct != "message/rfc822" {
		t.Errorf("Content-Type = %q, want message/rfc822", ct)
	}
	if want := fmt.Sprintf(`attachment; filename=mensagem-%v.eml`, m["id"]); h.Get("Content-Disposition") != want {
		t.Errorf("Content-Disposition = %q, want %q", h.Get("Content-Disposition"), want)
	}
	if csp := h.Get("Content-Security-Policy"); !strings.Contains(csp, "default-src 'none'") || !strings.Contains(csp, "sandbox") {
		t.Errorf("Content-Security-Policy = %q, want nothing allowed and a sandbox", csp)
	}
	if h.Get("X-Content-Type-Options") != "nosniff" {
		t.Error("the raw message is served without nosniff")
	}
	if cc := h.Get("Cache-Control"); !strings.Contains(cc, "no-store") {
		t.Errorf("Cache-Control = %q, want no-store", cc)
	}
	// reading the source does not mark the message as read
	if summary(t, cl, "INBOX", m["id"])["unread"] != true {
		t.Error("downloading the raw message marked it as read")
	}

	for _, bad := range []string{
		"m=INBOX", "m=INBOX&id=abc", "m=INBOX&id=0", "m=INBOX&id=-1", "m=INBOX&id=99999999999",
		fmt.Sprintf("id=%v", m["id"]), fmt.Sprintf("m=INBOX%%0D%%0AA1+DELETE+INBOX&id=%v", m["id"]),
		fmt.Sprintf("m=Nao+existe+%s&id=%v", token, m["id"]), fmt.Sprintf("m=INBOX&id=%d", noSuchID),
	} {
		resp, body := get(bad)
		if resp.StatusCode != http.StatusNotFound {
			t.Errorf("GET /api/raw?%s = %d, want 404", bad, resp.StatusCode)
		}
		if strings.Contains(body, token) || resp.Header.Get("Content-Type") == "message/rfc822" {
			t.Errorf("GET /api/raw?%s leaked a message", bad)
		}
	}
	// another account has its own mailbox: the same id there is not this message
	other := c.login(c.user2, c.pass2)
	r2, err := other.http.Get(fmt.Sprintf("%s/api/raw?m=INBOX&id=%v", c.base, m["id"]))
	if err != nil {
		t.Fatal(err)
	}
	b2, _ := io.ReadAll(r2.Body)
	r2.Body.Close()
	if strings.Contains(string(b2), token) {
		t.Error("another account could download the message")
	}
}

// uploadFile sends a file to be attached and returns its id.
func uploadFile(t *testing.T, c *itCtx, cl *client, name, content string) string {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, _ := mw.CreateFormFile("file", name)
	_, _ = fw.Write([]byte(content))
	_ = mw.Close()
	req, _ := http.NewRequest("POST", c.base+"/api/upload", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("X-Roosty", "1")
	resp, err := cl.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	var up struct{ ID string }
	if resp.StatusCode != http.StatusOK || json.Unmarshal(b, &up) != nil || up.ID == "" {
		t.Fatalf("upload: %s %s", resp.Status, b)
	}
	return up.ID
}

// attachmentsOf lists the attachments of a message as name → part number.
func attachmentsOf(t *testing.T, cl *client, mailbox string, id any) map[string]any {
	t.Helper()
	body := apiCall(t, cl, "Email/body", fmt.Sprintf(`{"mailbox":%q,"id":%v}`, mailbox, id))
	out := map[string]any{}
	for _, a := range body["message"].(map[string]any)["attachments"].([]any) {
		out[a.(map[string]any)["name"].(string)] = a.(map[string]any)["index"]
	}
	return out
}

func download(t *testing.T, c *itCtx, cl *client, mailbox string, id, part any) string {
	t.Helper()
	resp, err := cl.http.Get(fmt.Sprintf("%s/api/attachment?m=%s&id=%v&part=%v", c.base, url.QueryEscape(mailbox), id, part))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("attachment: %s %s", resp.Status, b)
	}
	return string(b)
}

// A forwarded message takes along the attachments of the original that the
// user kept, read again from the mailbox: the browser never sends them back.
func TestIT_ForwardTakesTheOriginalAttachments(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	cl := c.login(c.user1, c.pass1)

	// the original: a message with two attachments
	one := uploadFile(t, c, cl, "contrato.txt", "contrato "+token)
	two := uploadFile(t, c, cl, "planilha.csv", "a;b;"+token)
	apiCall(t, cl, "Email/saveDraft", fmt.Sprintf(`{"subject":"Original %s","html":"<p>segue</p>","attachments":[%q,%q]}`, token, one, two))
	drafts := boxByRole(t, cl, "drafts") // some servers only have the folder after the first draft
	orig := waitFor(t, cl, drafts, "Original "+token)
	parts := attachmentsOf(t, cl, drafts, orig["id"])
	if len(parts) != 2 {
		t.Fatalf("the original has attachments %v", parts)
	}

	// forwarded with one of them, plus a new file
	extra := uploadFile(t, c, cl, "nota.txt", "nota "+token)
	apiCall(t, cl, "Email/saveDraft", fmt.Sprintf(`{"subject":"Fwd %s","html":"<p>veja</p>","attachments":[%q],"forward":{"mailbox":%q,"id":%v,"parts":[%v]}}`,
		token, extra, drafts, orig["id"], parts["planilha.csv"]))
	fwd := waitFor(t, cl, drafts, "Fwd "+token)
	got := attachmentsOf(t, cl, drafts, fwd["id"])
	if len(got) != 2 || got["planilha.csv"] == nil || got["nota.txt"] == nil {
		t.Fatalf("the forwarded message has attachments %v, want planilha.csv and nota.txt", got)
	}
	if s := download(t, c, cl, drafts, fwd["id"], got["planilha.csv"]); s != "a;b;"+token {
		t.Errorf("forwarded attachment = %q", s)
	}
	if s := download(t, c, cl, drafts, fwd["id"], got["nota.txt"]); s != "nota "+token {
		t.Errorf("new attachment = %q", s)
	}

	// what is not an attachment of that message stops the whole thing
	for name, fw := range map[string]string{
		"unknown part":    fmt.Sprintf(`{"mailbox":%q,"id":%v,"parts":[99]}`, drafts, orig["id"]),
		"unknown message": fmt.Sprintf(`{"mailbox":%q,"id":4000000,"parts":[%v]}`, drafts, parts["planilha.csv"]),
		"unknown mailbox": fmt.Sprintf(`{"mailbox":"Nenhuma %s","id":%v,"parts":[%v]}`, token, orig["id"], parts["planilha.csv"]),
		"unknown field":   fmt.Sprintf(`{"mailbox":%q,"id":%v,"parts":[%v],"path":"/etc/passwd"}`, drafts, orig["id"], parts["planilha.csv"]),
	} {
		if msg := apiErr(t, cl, "Email/saveDraft", fmt.Sprintf(`{"subject":"Recusada %s","html":"<p>x</p>","forward":%s}`, token, fw)); msg == "" {
			t.Errorf("%s: accepted", name)
		}
	}
	if ids, _ := queryIDs(t, cl, fmt.Sprintf(`{"mailbox":%q,"filter":{"text":"Recusada %s"}}`, drafts, token)); len(ids) != 0 {
		t.Errorf("a refused forward was saved anyway: %v", ids)
	}
	// a forward that names a message but no parts takes none
	apiCall(t, cl, "Email/saveDraft", fmt.Sprintf(`{"subject":"Sem anexos %s","html":"<p>x</p>","forward":{"mailbox":%q,"id":%v,"parts":[]}}`, token, drafts, orig["id"]))
	none := waitFor(t, cl, drafts, "Sem anexos "+token)
	if got := attachmentsOf(t, cl, drafts, none["id"]); len(got) != 0 {
		t.Errorf("attachments nobody asked for: %v", got)
	}
}

func TestIT_ForwardSendsTheOriginalAttachmentsToAnotherAccount(t *testing.T) {
	c := setupIT(t)
	c.needSMTP()
	token := itToken()
	marina := c.login(c.user1, c.pass1)
	up := uploadFile(t, c, marina, "proposta.txt", "proposta "+token)
	apiCall(t, marina, "Email/send", fmt.Sprintf(`{"fromName":"Marina Gonçalves","to":[%q],"subject":"Proposta %s","html":"<p>segue</p>","attachments":[%q]}`, c.user1, token, up))
	orig := waitFor(t, marina, "INBOX", "Proposta "+token)
	parts := attachmentsOf(t, marina, "INBOX", orig["id"])

	apiCall(t, marina, "Email/send", fmt.Sprintf(`{"fromName":"Marina Gonçalves","to":[%q],"subject":"Fwd: Proposta %s","html":"<p>veja</p>","forward":{"mailbox":"INBOX","id":%v,"parts":[%v]}}`,
		c.user2, token, orig["id"], parts["proposta.txt"]))
	ana := c.login(c.user2, c.pass2)
	m := waitFor(t, ana, "INBOX", "Fwd: Proposta "+token)
	got := attachmentsOf(t, ana, "INBOX", m["id"])
	if len(got) != 1 || got["proposta.txt"] == nil {
		t.Fatalf("Ana got attachments %v", got)
	}
	if s := download(t, c, ana, "INBOX", m["id"], got["proposta.txt"]); s != "proposta "+token {
		t.Errorf("Ana got %q", s)
	}
}

// A draft is opened again to be finished, so it must come back as written:
// nobody added to it, and the hidden copies still there.
func TestIT_DraftComesBackAsItWasWritten(t *testing.T) {
	c := setupIT(t)
	token := itToken()
	cl := c.login(c.user1, c.pass1)
	addrs := func(m map[string]any, field string) string {
		var out []string
		list, _ := m[field].([]any)
		for _, a := range list {
			out = append(out, a.(map[string]any)["email"].(string))
		}
		return strings.Join(out, ",")
	}
	message := func(subject string) map[string]any {
		drafts := boxByRole(t, cl, "drafts")
		m := waitFor(t, cl, drafts, subject)
		return apiCall(t, cl, "Email/body", fmt.Sprintf(`{"mailbox":%q,"id":%v}`, drafts, m["id"]))["message"].(map[string]any)
	}

	apiCall(t, cl, "Email/saveDraft", fmt.Sprintf(`{"subject":"Vazio %s","html":"<p>ainda sem destinatário</p>"}`, token))
	empty := message("Vazio " + token)
	if got := addrs(empty, "to") + addrs(empty, "cc") + addrs(empty, "bcc"); got != "" {
		t.Errorf("a draft to nobody came back addressed to %q", got)
	}

	apiCall(t, cl, "Email/saveDraft", fmt.Sprintf(
		`{"subject":"Completo %s","html":"<p>quase pronto</p>","to":[%q],"cc":["lucas@roosty.test"],"bcc":["Arquivo <arquivo@roosty.test>","fin@roosty.test"],"inReplyTo":"<pergunta-%s@roosty.test>","references":"<inicio-%s@roosty.test>"}`,
		token, c.user2, token, token))
	full := message("Completo " + token)
	if addrs(full, "to") != c.user2 || addrs(full, "cc") != "lucas@roosty.test" || addrs(full, "bcc") != "arquivo@roosty.test,fin@roosty.test" {
		t.Errorf("to=%q cc=%q bcc=%q", addrs(full, "to"), addrs(full, "cc"), addrs(full, "bcc"))
	}
	if full["inReplyTo"] != "<pergunta-"+token+"@roosty.test>" {
		t.Errorf("inReplyTo = %v", full["inReplyTo"])
	}
	if want := "<inicio-" + token + "@roosty.test> <pergunta-" + token + "@roosty.test>"; full["references"] != want {
		t.Errorf("references = %v, want %s", full["references"], want)
	}
}
