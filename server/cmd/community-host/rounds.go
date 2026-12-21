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
	turn, err := reserveRound(h.db, now)
	if err != nil || turn == nil {
		return err
	}
	// Missing a turn is preferable to retrying a public post with an unknown receipt.
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	return h.sendRound(ctx, *turn)
}

type round struct {
	role *character
	text string
	at   int64
}

// Claim once before dispatch. A restart or a late sync never replays old slots.
func reserveRound(db *sql.DB, now time.Time) (*round, error) {
	tx, err := db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	at := now.Unix()
	var due, busy, last int64
	var streak int
	var previous string
	err = tx.QueryRow("SELECT due,busy,last_post,streak,last_role FROM round_clock WHERE id=1").Scan(&due, &busy, &last, &streak, &previous)
	if err != nil || due > at {
		return nil, err
	}
	if _, err = tx.Exec("UPDATE round_clock SET due=? WHERE id=1", nextRound(now)); err != nil {
		return nil, err
	}
	local := now.In(communityZone)
	if local.Format(time.DateOnly) != time.Unix(last, 0).In(communityZone).Format(time.DateOnly) {
		streak = 0
	}
	if !quietSlot(now, busy) || at-due > 120 || streak >= 2 || at-last < 1800 {
		return nil, tx.Commit()
	}
	used := map[string]int64{}
	rows, err := tx.Query("SELECT topic,used FROM round_topics")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		var stamp int64
		if err = rows.Scan(&key, &stamp); err != nil {
			return nil, err
		}
		used[key] = stamp
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	var choices []round
	oldest := at
	for i := range cast {
		role := &cast[i]
		if role.name == previous {
			continue
		}
		for _, text := range role.topics {
			stamp := used[digest(text)]
			if stamp < oldest {
				oldest = stamp
				choices = nil
			}
			if stamp == oldest {
				choices = append(choices, round{role, text, at})
			}
		}
	}
	if len(choices) == 0 {
		return nil, tx.Commit()
	}
	chosen := choices[rand.IntN(len(choices))]
	_, err = tx.Exec("UPDATE round_clock SET last_post=?,streak=?,last_role=? WHERE id=1", at, streak+1, chosen.role.name)
	if err != nil {
		return nil, err
	}
	if _, err = tx.Exec("INSERT OR REPLACE INTO round_topics(topic,role,used) VALUES(?,?,?)", digest(chosen.text), chosen.role.name, at); err != nil {
		return nil, err
	}
	return &chosen, tx.Commit()
}

func (h *host) lastTopic(name string) string {
	var key string
	if h.db.QueryRow("SELECT topic FROM round_topics WHERE role=? AND published=1 ORDER BY used DESC LIMIT 1", name).Scan(&key) != nil {
		return ""
	}
	for _, c := range cast {
		if c.name == name {
			for _, text := range c.topics {
				if digest(text) == key {
					return text
				}
			}
		}
	}
	return ""
}

func (h *host) sendRound(ctx context.Context, turn round) error {
	joined, err := h.share(ctx, "")
	if err != nil || joined == nil || len(joined.Joined) < 2 {
		return err
	}
	body := turn.role.byline() + turn.text + "\n想聊这个话题，可以在消息开头写 @" + turn.role.name
	msg := event.MessageEventContent{MsgType: event.MsgText, Body: body, Mentions: &event.Mentions{}}
	encrypted, err := h.helper.Machine().EncryptMegolmEvent(ctx, h.Room, event.EventMessage, &event.Content{Parsed: &msg, Raw: map[string]any{"com.pilein.host": true, "com.pilein.community_agent": turn.role.name}})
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
	var busy int64
	if err = h.db.QueryRow("SELECT busy FROM round_clock WHERE id=1").Scan(&busy); err != nil {
		return err
	}
	now := time.Now()
	if !quietSlot(now, busy) || paused() || now.Unix()-h.synced.Load() > 120 {
		return nil
	}
	key := digest("community-round:" + h.Room.String() + ":" + time.Unix(turn.at, 0).UTC().Format(time.RFC3339))
	if err = h.post(ctx, key, "round", encrypted); err != nil {
		return err
	}
	_, err = h.db.Exec("UPDATE round_topics SET published=1 WHERE topic=? AND used=?", digest(turn.text), turn.at)
	return err
}
