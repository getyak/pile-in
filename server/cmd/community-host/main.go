//go:build goolm

// Dedicated Matrix device for the official encrypted community. No admin or AS token.
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"maps"
	"os"
	"os/exec"
	"os/signal"
	"regexp"
	"slices"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/crypto/cryptohelper"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

type config struct {
	Server                                string
	Room                                  id.RoomID
	User                                  id.UserID
	Device                                id.DeviceID
	Token, Pickle, Node, Script, ModelEnv string
}
type host struct {
	config
	client     *mautrix.Client
	db         *sql.DB
	wake       chan struct{}
	helper     *cryptohelper.CryptoHelper
	recipients []id.UserID
	rounds     bool
	synced     atomic.Int64
}

// mautrix saves the cursor before dispatch by default. Commit it after the outbox.
type cursor struct{ mautrix.SyncStore }

func (cursor) SaveNextBatch(context.Context, id.UserID, string) error { return nil }

type syncer struct {
	*mautrix.DefaultSyncer
	*host
	store mautrix.SyncStore
}

func (s *syncer) ProcessResponse(ctx context.Context, res *mautrix.RespSync, since string) error {
	room := res.Rooms.Join[s.Room]
	if room != nil && since != "" && room.Timeline.Limited {
		// Bridge a gap after downtime without going back before our last sync.
		for from := room.Timeline.PrevBatch; from != "" && from != since; {
			page, err := s.client.Messages(ctx, s.Room, from, since, mautrix.DirectionBackward, nil, 100)
			if err != nil {
				return err
			}
			slices.Reverse(page.Chunk)
			room.Timeline.Events = append(page.Chunk, room.Timeline.Events...)
			if page.End == from {
				break
			}
			from = page.End
		}
	}
	if err := s.DefaultSyncer.ProcessResponse(ctx, res, since); err != nil {
		return err
	}
	if err := s.store.SaveNextBatch(ctx, s.User, res.NextBatch); err != nil {
		return err
	}
	if since == "" {
		log.Print("community baseline saved")
	}
	s.synced.Store(time.Now().Unix())
	select {
	case s.wake <- struct{}{}:
	default:
	}
	return nil
}

var direct = regexp.MustCompile(`^@(?:Pile In 反馈小助手|反馈小助手|Pile In Feedback Fox|Pile In 回饋小幫手|Pile In フィードバックのキツネ)(?:[\s\p{Zs}，,:：！？!?。、]|$)`)

func question(e *event.Event, me id.UserID, rounds bool) string {
	if e.Type != event.EventMessage || !e.Mautrix.WasEncrypted || e.Sender == me || e.StateKey != nil {
		return ""
	}
	for _, key := range []string{"com.agentstudio.own_agent.v1", "m.new_content", "com.pilein.host"} {
		if _, ok := e.Content.Raw[key]; ok {
			return ""
		}
	}
	m := e.Content.AsMessage()
	if m.MsgType != event.MsgText || (m.RelatesTo != nil && m.RelatesTo.Type == event.RelReplace) {
		return ""
	}
	var lines []string
	for _, line := range strings.Split(m.Body, "\n") {
		if !strings.HasPrefix(strings.TrimSpace(line), ">") {
			lines = append(lines, line)
		}
	}
	body := strings.TrimSpace(strings.Join(lines, "\n"))
	// Web and older clients can send plain text without Matrix mention metadata.
	if !m.Mentions.Has(me) {
		if hasMentionTargets(m.Mentions) || (!direct.MatchString(body) && !(rounds && addressed(body) != nil)) {
			return ""
		}
		for _, key := range []string{"com.agentstudio.display_mentions.v1", "com.agentstudio.friend_agent_ask.v1", "com.agentstudio.group.turn.v1"} {
			if _, ok := e.Content.Raw[key]; ok {
				return ""
			}
		}
	}
	return strings.ReplaceAll(body, me.String(), "@反馈小助手")
}
func hasMentionTargets(m *event.Mentions) bool { return m != nil && (len(m.UserIDs) > 0 || m.Room) }

func digest(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }

func (h *host) receive(ctx context.Context, e *event.Event) {
	if e.RoomID != h.Room || e.Sender == h.User || e.ID == "" || e.Sender == "" || e.Mautrix.EventSource&event.SourceJoin == 0 {
		return
	}
	since, _ := ctx.Value(mautrix.SyncTokenContextKey).(string)
	live := since != "" && e.Mautrix.EventSource&event.SourceTimeline != 0
	if live {
		h.observeChat(e, time.Now())
	}
	var kind, key string
	if e.Type == event.StateMember && !e.Mautrix.WasEncrypted && e.GetStateKey() == e.Sender.String() && e.Content.AsMember().Membership == event.MembershipJoin {
		kind, key = "welcome", digest("welcome:"+e.Sender.String())
		if since != "" && !live {
			return
		}
		if prev := e.Unsigned.PrevContent; prev != nil && prev.Raw["membership"] == "join" {
			live = false
		}
	} else if live && e.Type == event.EventEncrypted && e.Content.AsEncrypted().SessionID != "" {
		// The SDK may still be waiting asynchronously for a room key when the
		// sync cursor advances. Keep just the reference and re-check after decrypt.
		session, err := h.helper.Machine().CryptoStore.GetGroupSession(ctx, h.Room, e.Content.AsEncrypted().SessionID)
		if session != nil || err != nil {
			return
		}
		kind, key = "mention", digest("mention:"+e.ID.String())
	} else if live && question(e, h.User, h.rounds) != "" {
		kind, key = "mention", digest("mention:"+e.ID.String())
	} else {
		return
	}
	// No message, nickname or Matrix account in the outbox. Reload the event on retry.
	var ref any
	if live {
		ref = e.ID.String()
	}
	_, err := h.db.Exec("INSERT OR IGNORE INTO jobs(key,kind,ref) VALUES(?,?,?)", key, kind, ref)
	if err != nil {
		log.Fatal("community queue unavailable")
	}
}

type prompt struct {
	Agent    string   `json:"agent,omitempty"`
	Style    string   `json:"style,omitempty"`
	Topic    string   `json:"topic,omitempty"`
	Kind     string   `json:"kind"`
	Recent   []string `json:"recent,omitempty"`
	Question string   `json:"question,omitempty"`
}

var safeName = regexp.MustCompile(`^[\pL\pN\p{So} _-]{1,32}$`)

func greeting(name, body string) string {
	name = strings.TrimSpace(name)
	if !safeName.MatchString(name) || name == "Pile In 用户" || name == "Pile In 反馈小助手" {
		return body
	}
	return name + "，" + body
}

func (h *host) deliver(ctx context.Context, key, kind string, ref id.EventID) error {
	e, err := h.client.GetEvent(ctx, h.Room, ref)
	if errors.Is(err, mautrix.MNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if e.RoomID != h.Room || e.ID != ref || e.Unsigned.RedactedBecause != nil || e.Sender == h.User {
		return nil
	}
	job := prompt{Kind: kind}
	if kind == "mention" {
		if e.Type != event.EventEncrypted || e.Content.ParseRaw(e.Type) != nil {
			return nil
		}
		clear, err := h.client.Crypto.Decrypt(ctx, e)
		if err != nil {
			return err
		}
		h.observeChat(clear, time.Now())
		job.Question = question(clear, h.User, h.rounds)
		if job.Question == "" {
			return nil
		}
	} else {
		rows, err := h.db.Query("SELECT text FROM greetings ORDER BY rowid DESC")
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var line string
			if err := rows.Scan(&line); err != nil {
				return err
			}
			job.Recent = append(job.Recent, line)
		}
		if err := rows.Err(); err != nil {
			return err
		}
	}
	member, err := h.client.StateStore.GetMember(ctx, h.Room, e.Sender)
	if err != nil {
		return err
	}
	if member == nil || member.Membership != event.MembershipJoin {
		return nil
	}
	machine := h.helper.Machine()
	// A native join can precede the device's first key upload.
	keys, err := machine.FetchKeys(ctx, []id.UserID{e.Sender}, true)
	if err != nil {
		return err
	}
	if len(keys[e.Sender]) == 0 {
		return errors.New("waiting for device")
	}
	var role *character
	if h.rounds && kind == "mention" {
		role = addressed(job.Question)
		if role != nil {
			job.Agent = role.name
			job.Style = role.style
			job.Topic = h.lastTopic(role.name)
		}
	}
	input, _ := json.Marshal(job)
	cmd := exec.CommandContext(ctx, h.Node, "--env-file="+h.ModelEnv, h.Script)
	cmd.Stdin = bytes.NewReader(input)
	output, err := cmd.Output()
	if err != nil || len(output) == 0 {
		return errors.New("generation")
	}
	body := string(output)
	joined, err := h.share(ctx, e.Sender)
	if err != nil || joined == nil {
		return err
	}
	if role != nil {
		body = role.byline() + body
	}
	msg := event.MessageEventContent{MsgType: event.MsgText, Body: body, Mentions: &event.Mentions{}}
	if kind == "welcome" {
		msg.Body = greeting(joined.Joined[e.Sender].DisplayName, body)
		msg.Mentions.Add(e.Sender)
	} else {
		msg.SetReply(e)
	}
	encrypted, err := machine.EncryptMegolmEvent(ctx, h.Room, event.EventMessage, &event.Content{Parsed: &msg, Raw: map[string]any{"com.pilein.host": true}})
	if err != nil {
		return err
	}
	// mautrix also records devices whose keys were withheld, so require
	// both the share record and an actual Olm session.
	if !reachable(ctx, machine.CryptoStore, e.Sender, keys[e.Sender], encrypted.SessionID) {
		h.recipients = nil
		return errors.New("waiting for key sharing")
	}
	if err = h.post(ctx, key, kind, encrypted); err != nil {
		return err
	}
	if kind == "welcome" {
		if _, err = h.db.Exec("INSERT INTO greetings(text) VALUES(?)", body); err != nil {
			return err
		}
		_, err = h.db.Exec("DELETE FROM greetings WHERE rowid NOT IN (SELECT rowid FROM greetings ORDER BY rowid DESC LIMIT 6)")
	}
	return err
}

func (h *host) share(ctx context.Context, target id.UserID) (*mautrix.RespJoinedMembers, error) {
	machine := h.helper.Machine()
	// The helper's default includes invitees. Share only with current joined
	// members, rotating even after a restart with a persisted outbound session.
	joined, err := h.client.JoinedMembers(ctx, h.Room)
	if err != nil {
		return nil, err
	}
	if _, ok := joined.Joined[h.User]; !ok {
		return nil, errors.New("host missing")
	}
	_, ok := joined.Joined[target]
	if target != "" && !ok {
		return nil, nil
	}
	users := slices.Sorted(maps.Keys(joined.Joined))
	if !slices.Equal(users, h.recipients) {
		if err := machine.CryptoStore.RemoveOutboundGroupSession(ctx, h.Room); err != nil {
			return nil, err
		}
		h.recipients = users
	}
	if err := machine.ShareGroupSession(ctx, h.Room, users); err != nil {
		return nil, err
	}
	return joined, nil
}

func (h *host) post(ctx context.Context, key, kind string, encrypted *event.EncryptedEventContent) error {
	if _, err := h.client.SendMessageEvent(ctx, h.Room, event.EventEncrypted, encrypted, mautrix.ReqSendEvent{TransactionID: key}); err != nil {
		return err
	}
	if h.rounds {
		if _, err := h.db.Exec("UPDATE round_clock SET busy=max(busy,unixepoch()) WHERE id=1"); err != nil {
			logRoundError()
		}
	}
	log.Print("sent encrypted ", kind)
	return nil
}

func logRoundError() { log.Print("community round deferred") }

type deviceStore interface {
	HasSession(context.Context, id.SenderKey) bool
	IsOutboundGroupSessionShared(context.Context, id.UserID, id.IdentityKey, id.SessionID) (bool, error)
}

func reachable(ctx context.Context, store deviceStore, user id.UserID, devices map[id.DeviceID]*id.Device, session id.SessionID) bool {
	for _, device := range devices {
		if device.Deleted || device.Trust == id.TrustStateBlacklisted || !store.HasSession(ctx, device.IdentityKey) {
			continue
		}
		if shared, err := store.IsOutboundGroupSessionShared(ctx, user, device.IdentityKey, session); err == nil && shared {
			return true
		}
	}
	return false
}

func (h *host) work(ctx context.Context) {
	select {
	case <-ctx.Done():
		return
	case <-h.wake:
	}

	for {
		for ctx.Err() == nil {
			var key, kind, ref string
			var attempts int
			err := h.db.QueryRow("SELECT key,kind,ref,attempts FROM jobs WHERE ref IS NOT NULL AND due<=unixepoch() ORDER BY rowid LIMIT 1").Scan(&key, &kind, &ref, &attempts)
			if errors.Is(err, sql.ErrNoRows) {
				break
			}
			if err != nil {
				log.Fatal("queue read failed")
			}
			if err = h.deliver(ctx, key, kind, id.EventID(ref)); err != nil {
				log.Printf("retry %s (%T)", kind, err)
				_, err = h.db.Exec("UPDATE jobs SET attempts=attempts+1,due=unixepoch()+? WHERE key=?", 15<<min(attempts, 6), key)
			} else {
				_, err = h.db.Exec("UPDATE jobs SET ref=NULL WHERE key=?", key)
			}
			if err != nil {
				log.Fatal("queue update failed")
			}
		}
		if ctx.Err() == nil {
			if err := h.roundTick(ctx, time.Now()); err != nil {
				logRoundError()
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-h.wake:
		case <-time.After(15 * time.Second):
		}
	}
}

func main() {
	syscall.Umask(0077)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	h := &host{wake: make(chan struct{}, 1)}
	raw, err := os.ReadFile("device.json")
	if err != nil || json.Unmarshal(raw, &h.config) != nil || h.Room == "" || h.Device == "" || h.Token == "" || len(h.Pickle) < 32 {
		log.Fatal("invalid device")
	}
	h.client, err = mautrix.NewClient(h.Server, h.User, h.Token)
	if err != nil {
		log.Fatal("invalid homeserver")
	}
	h.client.DeviceID = h.Device
	who, err := h.client.Whoami(ctx)
	if err != nil || who.UserID != h.User || who.DeviceID != h.Device {
		log.Fatal("device mismatch")
	}
	var room event.EncryptionEventContent
	if h.client.StateEvent(ctx, h.Room, event.StateEncryption, "", &room) != nil || room.Algorithm != id.AlgorithmMegolmV1 {
		log.Fatal("expected encrypted room")
	}
	h.db, err = sql.Open("sqlite3", "file:host.db?_busy_timeout=10000&_journal_mode=WAL")
	if err != nil {
		log.Fatal("queue unavailable")
	}
	_, err = h.db.Exec(queueSchema)
	if err != nil {
		log.Fatal("queue schema failed")
	}
	h.rounds = os.Getenv("PILE_IN_COMMUNITY_ROUNDS") == "1"
	if h.rounds {
		if err = initRounds(h.db, time.Now()); err != nil {
			log.Fatal("community clock unavailable")
		}
		if script := os.Getenv("PILE_IN_COMMUNITY_SCRIPT"); script != "" {
			h.Script = script
		}
	}
	helper, err := cryptohelper.NewCryptoHelper(h.client, []byte(h.Pickle), "keys.db")
	if err != nil || helper.Init(ctx) != nil {
		log.Fatal("crypto unavailable")
	}
	h.helper = helper
	h.client.Crypto = helper
	s := &syncer{h.client.Syncer.(*mautrix.DefaultSyncer), h, h.client.Store}
	s.FilterJSON = &mautrix.Filter{Room: &mautrix.RoomFilter{Rooms: []id.RoomID{h.Room}}}
	s.OnEventType(event.StateMember, h.receive)
	s.OnEventType(event.EventMessage, h.receive)
	s.OnEventType(event.EventEncrypted, h.receive)
	h.client.Syncer = s
	h.client.Store = cursor{s.store}
	log.Print("encrypted community device ready")
	go h.work(ctx)
	if err = h.client.SyncWithContext(ctx); err != nil && ctx.Err() == nil {
		log.Fatalf("sync failed (%T)", err)
	}
}

const queueSchema = `CREATE TABLE IF NOT EXISTS jobs (key TEXT PRIMARY KEY,kind TEXT,ref TEXT,due INTEGER DEFAULT 0,attempts INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS greetings(text TEXT);`
