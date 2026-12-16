package agents

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
	"syscall"
	"time"
)

var errMediaOrigin = errors.New("unavailable agent media origin")

// Check the numeric destination chosen by the dialer, including each DNS
// result, just before connecting. A callback cannot opt into the login's
// private network simply by supplying a different port or a redirect.
func publicMediaIP(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() || ip.Zone() != "" {
		return false
	}
	for _, reserved := range []string{"0.0.0.0/8", "100.64.0.0/10", "192.0.0.0/24", "192.0.2.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4", "2001::/23", "2001:db8::/32", "2002::/16"} {
		if netip.MustParsePrefix(reserved).Contains(ip) {
			return false
		}
	}
	return ip.Is4() || netip.MustParsePrefix("2000::/3").Contains(ip)
}

// Require an absolute HTTP URL with an unambiguous authority. In particular,
// reject userinfo, escaped hosts, backslashes and scheme-relative URLs before
// parsing. The separate per-address policy below also applies after DNS.
var mediaURL = regexp.MustCompile(`(?i)^https?://[^/@%?#\\[:space:]]+([/?#][^\\[:cntrl:]]*)?$`)

func agentMedia(ctx context.Context, baseURL, raw string) (*http.Response, error) {
	base, err := url.Parse(baseURL)
	if err != nil || base.Hostname() == "" || base.User != nil {
		return nil, errMediaOrigin
	}
	if !mediaURL.MatchString(raw) {
		return nil, errMediaOrigin
	}
	target, err := url.Parse(raw)
	if err != nil || target.Hostname() == "" || target.User != nil || (target.Scheme != "https" && target.Scheme != "http") {
		return nil, errMediaOrigin
	}
	trusted := target.Scheme == base.Scheme && strings.EqualFold(target.Host, base.Host)
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	if trusted {
		target.Host = base.Host
	} else {
		dialer.ControlContext = func(_ context.Context, _, addr string, _ syscall.RawConn) error {
			endpoint, err := netip.ParseAddrPort(addr)
			if err != nil || !publicMediaIP(endpoint.Addr()) {
				return errMediaOrigin
			}
			return nil
		}
	}
	// Use a dedicated direct transport, without account cookies, ambient
	// proxies or a shared connection pool. Keep download limits on the body.
	client := http.Client{Timeout: 15 * time.Second, Transport: &http.Transport{
		DialContext: dialer.DialContext, DisableKeepAlives: true,
	}, CheckRedirect: func(next *http.Request, via []*http.Request) error {
		if len(via) >= 10 || next.URL.User != nil || next.URL.Hostname() == "" || (next.URL.Scheme != "https" && next.URL.Scheme != "http") || (next.URL.Scheme == "http" && via[len(via)-1].URL.Scheme == "https") {
			return errMediaOrigin
		}
		if trusted && (next.URL.Scheme != base.Scheme || !strings.EqualFold(next.URL.Host, base.Host)) {
			return errMediaOrigin
		}
		next.Header.Del("Referer")
		return nil
	}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
	if err != nil {
		return nil, errMediaOrigin
	}
	return client.Do(req)
}
