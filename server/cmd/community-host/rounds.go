//go:build goolm

package main

import (
	"context"
	"database/sql"
	"errors"
	"math/rand/v2"
	"os"
	"time"

	"maunium.net/go/mautrix/event"
)

var communityZone = time.FixedZone("UTC+8", 8*3600)

func nextRound(now time.Time) int64 {
	local := now.In(communityZone)
	delta := time.Duration(1800+rand.IntN(1801)) * time.Second
	if local.Hour() >= 9 && local.Hour() < 22 && local.Add(delta).Hour() < 22 {
		return local.Add(delta).Unix()
	}
	day := local.Day()
	if local.Hour() >= 9 {
		day++
	}
	return time.Date(local.Year(), local.Month(), day, 9, 0, 0, 0, communityZone).Add(delta).Unix()
}

func initRounds(db *sql.DB, now time.Time) error {
	_, err := db.Exec(`CREATE TABLE IF NOT EXISTS round_clock (
      id INTEGER PRIMARY KEY CHECK(id=1), due INTEGER NOT NULL, busy INTEGER DEFAULT 0,
      last_post INTEGER DEFAULT 0, streak INTEGER DEFAULT 0, last_role TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS round_topics (topic TEXT PRIMARY KEY, role TEXT NOT NULL, used INTEGER NOT NULL, published INTEGER DEFAULT 0);
    INSERT OR IGNORE INTO round_clock(id,due) VALUES(1,?)`, nextRound(now))
	return err
}

// Only the time of a live participant message is needed to avoid talking
// over the group. Never forward the message to a model or store its sender.
func (h *host) observeChat(e *event.Event, now time.Time) {
	if !h.rounds || e.Type != event.EventMessage || !e.Mautrix.WasEncrypted || e.Timestamp <= 0 {
		return
	}
	switch e.Content.AsMessage().MsgType {
	case event.MsgText, event.MsgEmote, event.MsgImage, event.MsgAudio, event.MsgVideo, event.MsgFile, event.MsgLocation:
	default:
		return
	}
	for _, key := range []string{"com.pilein.host", "com.agentstudio.own_agent.v1", "m.new_content", "com.agentstudio.group.turn.v1"} {
		if _, found := e.Content.Raw[key]; found {
			return
		}
	}
	stamp := min(now.Unix(), e.Timestamp/1000)
	if _, err := h.db.Exec("UPDATE round_clock SET busy=max(busy,?), streak=CASE WHEN ?>=last_post THEN 0 ELSE streak END WHERE id=1", stamp, stamp); err != nil {
		logRoundError()
	}
}

func paused() bool {
	_, err := os.Stat("rounds.pause")
	return !errors.Is(err, os.ErrNotExist)
}

func quietSlot(now time.Time, busy int64) bool {
	hour := now.In(communityZone).Hour()
	return hour >= 9 && hour < 22 && now.Unix()-busy >= 600
}

func (h *host) roundTick(ctx context.Context, now time.Time) error {
	if !h.rounds || now.Unix()-h.synced.Load() > 120 {
		return nil
	}
	var due int64
	if err := h.db.QueryRow("SELECT due FROM round_clock WHERE id=1").Scan(&due); err != nil {
		return err
	}
	if due > now.Unix() {
		return nil
	}
	if paused() {
		return nil
	}
	claimed, err := claimSlot(h.db, now, due)
	if err != nil || !claimed {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	items := news(ctx)
	item, err := chooseNews(h.db, time.Now(), items)
	if err != nil || item == nil {
		return err
	}
	return h.sendRound(ctx, *item)
}

// Claim each opportunity before making public requests. Nothing about the
// room is sent to the feeds, and an empty result never counts as a post.
func claimSlot(db *sql.DB, now time.Time, due int64) (bool, error) {
	result, err := db.Exec("UPDATE round_clock SET due=? WHERE id=1 AND due=?", nextRound(now), due)
	if err != nil {
		return false, err
	}
	rows, err := result.RowsAffected()
	if err != nil || rows == 0 || now.Unix()-due > 120 {
		return false, err
	}
	_, eligible, err := shareState(db, now)
	return eligible, err
}

type clockReader interface {
	QueryRow(string, ...any) *sql.Row
}

func shareState(db clockReader, now time.Time) (int, bool, error) {
	var busy, last int64
	var streak int
	var previous string
	err := db.QueryRow("SELECT busy,last_post,streak,last_role FROM round_clock WHERE id=1").Scan(&busy, &last, &streak, &previous)
	if err != nil {
		return 0, false, err
	}
	// Don't carry a streak of legacy role prompts into the news service.
	if previous != "AI 动态" || now.In(communityZone).Format(time.DateOnly) != time.Unix(last, 0).In(communityZone).Format(time.DateOnly) {
		streak = 0
	}
	return streak, quietSlot(now, busy) && now.Unix()-last >= 1800 && streak < 2, nil
}

func chooseNews(db *sql.DB, now time.Time, items []newsItem) (*newsItem, error) {
	for _, item := range items {
		if !item.fresh(now) {
			continue
		}
		var seen bool
		if err := db.QueryRow("SELECT EXISTS(SELECT 1 FROM round_topics WHERE topic=?)", digest(item.link)).Scan(&seen); err != nil {
			return nil, err
		}
		if !seen {
			return &item, nil
		}
	}
	return nil, nil
}

// Reserve only after encryption and recipient checks, immediately before
// dispatch. Keep the URL digest even if a receipt is lost.
func reserveNews(db *sql.DB, now time.Time, item newsItem) (bool, error) {
	if !item.fresh(now) {
		return false, nil
	}
	tx, err := db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	streak, eligible, err := shareState(tx, now)
	if err != nil || !eligible {
		return false, err
	}
	result, err := tx.Exec("INSERT OR IGNORE INTO round_topics(topic,role,used) VALUES(?,?,?)", digest(item.link), item.source, now.Unix())
	if err != nil {
		return false, err
	}
	count, err := result.RowsAffected()
	if err != nil || count == 0 {
		return false, err
	}
	_, err = tx.Exec("UPDATE round_clock SET last_post=?,streak=?,last_role='AI 动态' WHERE id=1", now.Unix(), streak+1)
	if err != nil {
		return false, err
	}
	return true, tx.Commit()
}

func (h *host) sendRound(ctx context.Context, item newsItem) error {
	joined, err := h.share(ctx, "")
	if err != nil || joined == nil || len(joined.Joined) < 2 {
		return err
	}
	msg := event.MessageEventContent{MsgType: event.MsgText, Body: item.body(), Mentions: &event.Mentions{}}
	encrypted, err := h.helper.Machine().EncryptMegolmEvent(ctx, h.Room, event.EventMessage, &event.Content{Parsed: &msg, Raw: map[string]any{"com.pilein.host": true, "com.pilein.community_news": true}})
	if err != nil {
		return err
	}
	// A joined member can be between registration and their first device upload.
	store := h.helper.Machine().CryptoStore
	readable := false
	for user := range joined.Joined {
		if user == h.User {
			continue
		}
		devices, err := store.GetDevices(ctx, user)
		if err == nil && reachable(ctx, store, user, devices, encrypted.SessionID) {
			readable = true
			break
		}
	}
	if !readable {
		h.recipients = nil
		return errors.New("no reachable participant")
	}
	now := time.Now()
	if paused() || now.Unix()-h.synced.Load() > 120 {
		return nil
	}
	ok, err := reserveNews(h.db, now, item)
	if err != nil || !ok {
		return err
	}
	key := digest("community-news:" + h.Room.String() + ":" + item.link)
	if paused() || !item.fresh(time.Now()) {
		return nil
	}
	if err = h.post(ctx, key, "round", encrypted); err != nil {
		return err
	}
	_, err = h.db.Exec("UPDATE round_topics SET published=1 WHERE topic=?", digest(item.link))
	return err
}
