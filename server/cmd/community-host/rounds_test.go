//go:build goolm

package main

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

func testClock(t *testing.T, now time.Time) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	if _, err = db.Exec(queueSchema); err != nil {
		t.Fatal(err)
	}
	if err = initRounds(db, now); err != nil {
		t.Fatal(err)
	}
	return db
}

func dueAt(t *testing.T, db *sql.DB) time.Time {
	t.Helper()
	var due int64
	if err := db.QueryRow("SELECT due FROM round_clock").Scan(&due); err != nil {
		t.Fatal(err)
	}
	return time.Unix(due, 0).In(communityZone)
}

func TestRoundClock(t *testing.T) {
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, communityZone)
	db := testClock(t, now)
	take := func(at time.Time, want bool) {
		t.Helper()
		due := dueAt(t, db)
		if due.After(at) {
			if want {
				t.Fatal("too early")
			}
			return
		}
		claimed, err := claimSlot(db, at, due.Unix())
		if err != nil || claimed != want {
			t.Fatalf("slot %v wanted %v, got %v %v", at, want, claimed, err)
		}
		if claimed {
			item := newsItem{"AI 新闻", "test", "https://example.org/" + at.Format(time.RFC3339), at}
			ok, err := reserveNews(db, at, item)
			if err != nil || !ok {
				t.Fatal(err)
			}
		}
	}
	due := dueAt(t, db)
	if due.Sub(now) < 30*time.Minute || due.Sub(now) > 60*time.Minute {
		t.Fatal("bad jitter")
	}
	take(due.Add(-time.Second), false)
	take(due, true)
	if err := initRounds(db, now); err != nil {
		t.Fatal(err)
	}
	take(due, false)
	take(dueAt(t, db), true)
	take(dueAt(t, db), false)
	// Neither an offline backfill nor another bot should break the quiet period.
	h := &host{db: db, rounds: true, config: config{User: bot, Room: "!room:example.org"}}
	ctx := context.WithValue(context.Background(), mautrix.SyncTokenContextKey, "live")
	m := &event.MessageEventContent{MsgType: event.MsgText, Body: "ordinary conversation"}
	e := &event.Event{Sender: "@user:example.org", RoomID: h.Room, ID: "$msg", Type: event.EventMessage, Content: event.Content{Parsed: m}}
	e.Mautrix.WasEncrypted = true
	e.Mautrix.EventSource = event.SourceJoin | event.SourceTimeline
	e.Timestamp = now.UnixMilli()
	h.receive(ctx, e)
	take(dueAt(t, db), false)
	e.Timestamp = dueAt(t, db).Add(-time.Minute).UnixMilli()
	e.Content.Raw = map[string]any{"com.pilein.host": true}
	h.observeChat(e, dueAt(t, db))
	take(dueAt(t, db), false)
	e.Content.Raw = nil
	e.Timestamp = dueAt(t, db).Add(-time.Minute).UnixMilli()
	h.observeChat(e, dueAt(t, db))
	take(dueAt(t, db), false)
	take(dueAt(t, db), true)
	take(dueAt(t, db).Add(5*time.Minute), false)
	take(dueAt(t, db), true)
	evening := time.Date(2026, 12, 21, 22, 15, 0, 0, communityZone)
	take(evening, false)
	morning := dueAt(t, db)
	if morning.Day() != 22 || morning.Hour() < 9 || morning.Hour() > 10 {
		t.Fatal(morning)
	}
	take(morning, true)
	var count int
	if err := db.QueryRow("SELECT count(*) FROM jobs").Scan(&count); err != nil || count > 0 {
		t.Fatal("ordinary chat queued")
	}
}

func TestOnlyDeliberateCharacterQuestions(t *testing.T) {
	m := &event.MessageEventContent{MsgType: event.MsgText}
	e := &event.Event{Sender: "@user:example.org", Type: event.EventMessage, Content: event.Content{Parsed: m}}
	e.Mautrix.WasEncrypted = true
	for _, role := range cast {
		m.Body = "@" + role.name + " 怎么开始？"
		if question(e, bot, true) != m.Body || question(e, bot, false) != "" {
			t.Fatal(role.name)
		}
		for _, invalid := range []string{"> " + m.Body, "你好 " + m.Body, "@" + role.name + "的朋友"} {
			m.Body = invalid
			if question(e, bot, true) != "" {
				t.Fatal("unexpected model call")
			}
		}
	}
	m.Body = "@小栈AI 怎么开始？"
	m.Mentions = &event.Mentions{UserIDs: []id.UserID{"@other:example.org"}}
	if question(e, bot, true) != "" {
		t.Fatal("another account was addressed")
	}
}

func TestDisabledOrOffline(t *testing.T) {
	now := time.Now()
	db := testClock(t, now)
	h := &host{db: db}
	due := dueAt(t, db)
	for _, enabled := range []bool{false, true} {
		h.rounds = enabled
		if err := h.roundTick(t.Context(), due); err != nil || !dueAt(t, db).Equal(due) {
			t.Fatal("claimed without live sync")
		}
	}
}

func TestChatDuringDispatch(t *testing.T) {
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, communityZone)
	db := testClock(t, now)
	h := &host{db: db, rounds: true}
	if quietSlot(now, now.Unix()-1) || quietSlot(now.Add(12*time.Hour), 0) || !quietSlot(now, now.Unix()-600) {
		t.Fatal("dispatch guard")
	}
	for _, kind := range []event.MessageType{event.MsgText, event.MsgImage, event.MsgFile, event.MsgAudio, event.MsgVideo, event.MsgLocation, event.MsgEmote} {
		if _, err := db.Exec("UPDATE round_clock SET streak=2,busy=0,last_post=?", now.Unix()); err != nil {
			t.Fatal(err)
		}
		e := &event.Event{Type: event.EventMessage, Timestamp: now.UnixMilli() + 200, Content: event.Content{Parsed: &event.MessageEventContent{MsgType: kind}}}
		e.Mautrix.WasEncrypted = true
		h.observeChat(e, now.Add(time.Second))
		var busy int64
		var streak int
		if err := db.QueryRow("SELECT busy,streak FROM round_clock").Scan(&busy, &streak); err != nil || busy != now.Unix() || streak != 0 {
			t.Fatal("missed same-second activity", kind)
		}
	}
}
