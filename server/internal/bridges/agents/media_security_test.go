package agents

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
)

func TestAgentMediaScope(t *testing.T) {
	for _, raw := range []string{"127.0.0.1", "::1", "10.0.0.2", "::ffff:192.168.0.1", "169.254.0.1", "fe80::1", "100.64.0.1", "::", "ff02::1"} {
		if publicMediaIP(netip.MustParseAddr(raw)) {
			t.Errorf("unexpected public media IP: %s", raw)
		}
	}
	for _, raw := range []string{"1.1.1.1", "2606:4700:4700::1111"} {
		if !publicMediaIP(netip.MustParseAddr(raw)) {
			t.Errorf("public address refused: %s", raw)
		}
	}
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { t.Error("unexpected cross-origin hit") }))
	defer other.Close()
	agent := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/redirect" {
			http.Redirect(w, r, other.URL, http.StatusFound)
			return
		}
		if r.URL.Path == "/relative" {
			http.Redirect(w, r, "/image", http.StatusFound)
			return
		}
		w.Write([]byte("image"))
	}))
	defer agent.Close()
	for _, raw := range []string{other.URL, agent.URL + "/redirect", "file:///image", "/image", "//example.org/image", "https://user@example.org/image", "https://bad\\host/image", "https://bad%20host/image"} {
		if resp, err := agentMedia(context.Background(), agent.URL+"/agent", raw); err == nil {
			resp.Body.Close()
			t.Error("unapproved media accepted")
		}
	}
	data, err := NewConnector().downloadAvatar(context.Background(), agent.URL+"/agent", agent.URL+"/relative")
	if err != nil || string(data) != "image" {
		t.Fatalf("agent media: %v", err)
	}
}
