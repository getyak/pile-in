//go:build goolm

package main

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

type newsItem struct {
	source, title, link string
	published           time.Time
}

func (n newsItem) fresh(now time.Time) bool {
	age := now.Sub(n.published)
	return age >= 0 && age <= 30*time.Minute
}

func (n newsItem) body() string {
	return n.source + " · " + n.published.In(communityZone).Format("15:04") + "\n" + n.title + "\n" + n.link
}

// Only fixed, public endpoints. Never follow links supplied by feeds or chat.
type newsFeed struct {
	name, endpoint, articlePrefix string
}

var feeds = []newsFeed{
	{"AI 新闻 · IT之家", "https://www.ithome.com/rss/", "https://www.ithome.com/"},
	{"AI 新闻 · TechCrunch", "https://techcrunch.com/category/artificial-intelligence/feed/", "https://techcrunch.com/"},
	{"AI 博客 · Hugging Face", "https://huggingface.co/blog/feed.xml", "https://huggingface.co/blog/"},
	{"AI 博客 · Google", "https://blog.google/innovation-and-ai/technology/ai/rss/", "https://blog.google/"},
	{"AI 动态 · OpenAI", "https://openai.com/news/rss.xml", "https://openai.com/index/"},
}

var projects = []string{"ollama/ollama", "vllm-project/vllm", "openai/codex", "huggingface/transformers"}

var aiHeadline = regexp.MustCompile(`(?i)人工智能|大模型|语言模型|智能体|生成式|深度求索|通义千问|腾讯混元|\b(AI|LLMs?|OpenAI|Codex|ChatGPT|GPT[- ]?[0-9]+[a-z]?|Gemini|Claude|Anthropic|DeepSeek|Qwen|Llama|Kimi)\b`)

// Public article and release permalinks only, with no credentials, tracking
// parameters, invisible characters or arbitrary secondary links in the title.
var safePath = regexp.MustCompile(`^/[A-Za-z0-9_./~-]+$`)
var unsafeTitle = regexp.MustCompile(`(?i)@|[<>]|://|www\.|[a-z0-9-]+\.[a-z]{2,}\b`)

func (f newsFeed) item(title, link string, published time.Time) (newsItem, bool) {
	title = strings.Join(strings.Fields(title), " ")
	link = strings.TrimSpace(link)
	u, err := url.Parse(link)
	if err != nil || !strings.HasPrefix(link, f.articlePrefix) || len(link) <= len(f.articlePrefix) || len(link) > 512 ||
		u.RawQuery != "" || u.Fragment != "" || strings.ContainsAny(link, "?#%") || !safePath.MatchString(u.Path) ||
		strings.Contains(link, "..") || strings.Contains(u.Path+"/", "/./") || strings.Contains(u.Path, "//") || published.IsZero() ||
		title == "" || utf8.RuneCountInString(title) > 180 || unsafeTitle.MatchString(title) ||
		strings.IndexFunc(title, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Cf, r) }) >= 0 {
		return newsItem{}, false
	}
	return newsItem{f.name, title, link, published}, true
}

func (f newsFeed) readRSS(r io.Reader) []newsItem {
	// The OpenAI archive is large. Read complete items at the head of the feed.
	decoder := xml.NewDecoder(r)
	var items []newsItem
	for len(items) < 20 {
		tok, err := decoder.Token()
		if err != nil {
			break
		}
		tag, ok := tok.(xml.StartElement)
		if !ok || tag.Name.Local != "item" {
			continue
		}
		var entry struct {
			Title string `xml:"title"`
			Link  string `xml:"link"`
			Date  string `xml:"pubDate"`
		}
		if decoder.DecodeElement(&entry, &tag) != nil {
			break
		}
		date, err := time.Parse(time.RFC1123Z, entry.Date)
		if err != nil {
			date, err = time.Parse(http.TimeFormat, entry.Date)
		}
		if err != nil || (f.articlePrefix == "https://www.ithome.com/" && !aiHeadline.MatchString(entry.Title)) {
			continue
		}
		if n, ok := f.item(entry.Title, entry.Link, date); ok {
			items = append(items, n)
		}
	}
	return items
}

func (f newsFeed) readRelease(r io.Reader) []newsItem {
	var release struct {
		Draft      bool
		Prerelease bool
		Tag        string    `json:"tag_name"`
		Link       string    `json:"html_url"`
		Published  time.Time `json:"published_at"`
	}
	if json.NewDecoder(r).Decode(&release) != nil || release.Draft || release.Prerelease || release.Tag == "" || release.Link != f.articlePrefix+release.Tag {
		return nil
	}
	if n, ok := f.item(f.name+" 发布了 "+release.Tag, release.Link, release.Published); ok {
		n.source = "AI 项目 · GitHub"
		return []newsItem{n}
	}
	return nil
}

var newsClient = &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func (f newsFeed) fetch(ctx context.Context) []newsItem {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, f.endpoint, nil)
	if err != nil {
		return nil
	}
	req.Header.Set("User-Agent", "Pile-In-Community/1.0 (+https://pilein.im)")
	res, err := newsClient.Do(req)
	if err != nil {
		return nil
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil
	}
	r := io.LimitReader(res.Body, 1<<20)
	if req.URL.Host == "api.github.com" {
		return f.readRelease(r)
	}
	return f.readRSS(r)
}

func news(ctx context.Context) []newsItem {
	sources := append([]newsFeed(nil), feeds...)
	for _, repo := range projects {
		sources = append(sources, newsFeed{repo, "https://api.github.com/repos/" + repo + "/releases/latest", "https://github.com/" + repo + "/releases/tag/"})
	}
	results := make(chan []newsItem, len(sources))
	for _, source := range sources {
		go func() { results <- source.fetch(ctx) }()
	}
	var items []newsItem
	for range sources {
		items = append(items, (<-results)...)
	}
	sort.Slice(items, func(i, j int) bool { return items[i].published.After(items[j].published) })
	return items
}
