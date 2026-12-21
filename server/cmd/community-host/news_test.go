//go:build goolm

package main

import (
	"strings"
	"testing"
	"time"
)

func TestRSS(t *testing.T) {
	f := feeds[0]
	read := func(title, link, date string) []newsItem {
		return f.readRSS(strings.NewReader("<rss><channel><item><title><![CDATA[" + title + "]]></title><link>" + link + "</link><pubDate>" + date + "</pubDate></item></channel></rss>"))
	}
	date := "Mon, 21 Dec 2026 03:20:00 GMT"
	link := f.articlePrefix + "1/045/288.htm"
	for _, title := range []string{"Windows 11 如何将 MBR 磁盘转换为 GPT 分区", "键盘发布", "MAIL", "AI @room", "AI https://example.org", "AI <script>", "AI \u202egnp"} {
		if len(read(title, link, date)) > 0 {
			t.Fatal(title)
		}
	}
	for _, bad := range []string{"https://www.ithome.com.evil.test/link", "http://www.ithome.com/x", "https://www.ithome.com@evil.test/foo", link + "?next=evil", link + "/../redirect", link + "/.", f.articlePrefix + "./1/045/288.htm"} {
		if len(read("AI", bad, date)) > 0 {
			t.Fatal(bad)
		}
	}
	for _, bad := range []string{"", "Mon, 21 Dec 2026 03:20:00 CST", "2026-12-21"} {
		if len(read("AI", link, bad)) > 0 {
			t.Fatal(bad)
		}
	}
	for _, stamp := range []string{date, "Mon, 21 Dec 2026 11:20:00 +0800"} {
		items := read("新一代大模型发布", link, stamp)
		if len(items) != 1 || items[0].body() != "AI 新闻 · IT之家 · 11:20\n新一代大模型发布\n"+link {
			t.Fatal(items)
		}
	}
}

func TestReleases(t *testing.T) {
	f := newsFeed{"owner/project", "", "https://github.com/owner/project/releases/tag/"}
	json := `{"tag_name":"v3.4.5","html_url":"https://github.com/owner/project/releases/tag/v3.4.5","published_at":"2026-12-21T03:20:00Z","draft":false,"prerelease":false}`
	items := f.readRelease(strings.NewReader(json))
	if len(items) != 1 || items[0].title != "owner/project 发布了 v3.4.5" {
		t.Fatal(items)
	}
	for _, bad := range []string{strings.ReplaceAll(json, "false", "true"), strings.Replace(json, "owner", "evil", 1), strings.Replace(json, "published_at", "created_at", 1)} {
		if len(f.readRelease(strings.NewReader(bad))) > 0 {
			t.Fatal(bad)
		}
	}
}

func TestNewsSilenceAndReservation(t *testing.T) {
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, communityZone)
	db := testClock(t, now)
	at := dueAt(t, db)
	fresh := newsItem{"AI 新闻", "新闻", "https://example.org/story", at.Add(-30 * time.Minute)}
	old, future := fresh, fresh
	old.published = old.published.Add(-time.Nanosecond)
	future.published = at.Add(time.Second)
	if _, err := db.Exec("UPDATE round_clock SET streak=2,last_role='泡芙AI'"); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		if ok, err := claimSlot(db, at, at.Unix()); err != nil || !ok {
			t.Fatal(err)
		}
		if ok, err := claimSlot(db, at, at.Unix()); err != nil || ok {
			t.Fatal("slot replay")
		}
		if item, err := chooseNews(db, at, []newsItem{old, future}); err != nil || item != nil {
			t.Fatal("bad date")
		}
		at = dueAt(t, db)
		future.published = at.Add(time.Second)
	}
	fresh.published = at.Add(-30 * time.Minute)
	item, err := chooseNews(db, at, []newsItem{old, future, fresh})
	if err != nil || item == nil {
		t.Fatal(err)
	}
	if ok, err := reserveNews(db, at.Add(time.Second), *item); err != nil || ok {
		t.Fatal("expired during encryption")
	}
	if ok, err := reserveNews(db, at, *item); err != nil || !ok {
		t.Fatal(err)
	}
	if item, err := chooseNews(db, at, []newsItem{fresh}); err != nil || item != nil {
		t.Fatal("duplicate after lost receipt")
	}
}
