//go:build goolm

package main

import (
	"context"
	"database/sql"
	"testing"

	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

const bot id.UserID = "@fox:example.org"

func TestMentionBoundary(t *testing.T) {
	m := &event.MessageEventContent{MsgType: event.MsgText, Body: "> <@u:example.org> private\n\nhello", Mentions: &event.Mentions{UserIDs: []id.UserID{bot}}}
	e := &event.Event{Type: event.EventMessage, Sender: "@a:example.org", Content: event.Content{Parsed: m}}
	check := func(want string) {
		t.Helper()
		if got := question(e, bot, false); got != want {
			t.Fatalf("want %q got %q", want, got)
		}
	}
	check("")
	e.Mautrix.WasEncrypted = true
	check("hello")
	m.Mentions = nil
	check("")
	m.Body = "other @反馈小助手"
	check("")
	m.Body = "@反馈小助手，怎么玩？"
	check(m.Body)
	for _, alias := range []string{"@Pile In Feedback Fox", "@Pile In 回饋小幫手", "@Pile In フィードバックのキツネ"} {
		m.Body = alias + " 怎么玩？"
		check(m.Body)
	}
	for _, body := range []string{"@Pile In フィードバックのキツネ　質問", "@Pile In フィードバックのキツネ、質問"} {
		m.Body = body
		check(m.Body)
	}
	m.Body = "@反馈小助手，怎么玩？"
	e.Content.Raw = map[string]any{"com.agentstudio.display_mentions.v1": []any{}}
	check("")
	e.Content.Raw = nil
	m.Mentions = &event.Mentions{UserIDs: []id.UserID{"@other:example.org"}}
	check("")
	m.Mentions = nil
	m.MsgType = event.MsgNotice
	check("")
	m.MsgType = event.MsgText
	m.RelatesTo = &event.RelatesTo{Type: event.RelReplace}
	check("")
	m.RelatesTo = nil
	e.Content.Raw = map[string]any{"com.agentstudio.own_agent.v1": true}
	check("")
	e.Content.Raw = nil
	e.Sender = bot
	check("")
}
func TestFirstJoinAndReplay(t *testing.T) {
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec(queueSchema); err != nil {
		t.Fatal(err)
	}
	h := host{config: config{Room: "!official:example.org", User: bot}, db: db}
	ctx := context.WithValue(context.Background(), mautrix.SyncTokenContextKey, "live")
	a := "@a:example.org"
	e := &event.Event{ID: "$join", Sender: id.UserID(a), RoomID: h.Room, Type: event.StateMember, StateKey: &a, Content: event.Content{Parsed: &event.MemberEventContent{Membership: event.MembershipJoin}}}
	e.Mautrix.EventSource = event.SourceJoin | event.SourceTimeline
	h.receive(context.Background(), e)
	h.receive(ctx, e)
	a = "@b:example.org"
	e.Sender = id.UserID(a)
	e.Unsigned.PrevContent = &event.Content{Raw: map[string]any{"membership": "join"}}
	h.receive(ctx, e)
	e.Unsigned.PrevContent = nil
	a = "@c:example.org"
	e.Sender = id.UserID(a)
	e.RoomID = "!other:example.org"
	h.receive(ctx, e)
	count := func(want int) {
		t.Helper()
		var n int
		if err := db.QueryRow("SELECT count(ref) FROM jobs").Scan(&n); err != nil || n != want {
			t.Fatal(n, err)
		}
	}
	count(0)
	e.RoomID = h.Room
	h.receive(ctx, e)
	e.ID = "$rejoin"
	h.receive(ctx, e)
	count(1)
	if greeting("@room", "hi") != "hi" || greeting("阿宁", "hi") != "阿宁，hi" {
		t.Fatal("nickname handling")
	}
}

type testDeviceStore struct{ olm, shared bool }

func (s testDeviceStore) HasSession(context.Context, id.SenderKey) bool { return s.olm }
func (s testDeviceStore) IsOutboundGroupSessionShared(context.Context, id.UserID, id.IdentityKey, id.SessionID) (bool, error) {
	return s.shared, nil
}

func TestWaitForShare(t *testing.T) {
	devices := map[id.DeviceID]*id.Device{}
	for _, state := range []testDeviceStore{{}, {true, false}, {false, true}, {true, true}} {
		if reachable(t.Context(), state, "@a:example.org", devices, "session") {
			t.Fatal("no device")
		}
		devices["a"] = &id.Device{IdentityKey: "key"}
		if reachable(t.Context(), state, "@a:example.org", devices, "session") != (state.olm && state.shared) {
			t.Fatal("incorrect recipient state", state)
		}
		delete(devices, "a")
	}
}
