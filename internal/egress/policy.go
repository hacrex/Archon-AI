// Package egress provides explicit outbound network policy primitives.
package egress

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
)

var ErrDenied = errors.New("egress denied by policy")

type Policy struct {
	AllowedHosts map[string]struct{}
	AllowHTTP    bool
}

func New(allowedHosts ...string) Policy {
	allowed := make(map[string]struct{}, len(allowedHosts))
	for _, host := range allowedHosts {
		host = strings.ToLower(strings.TrimSpace(host))
		if host != "" {
			allowed[host] = struct{}{}
		}
	}
	return Policy{AllowedHosts: allowed}
}

func (p Policy) Check(rawURL string) error {
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Scheme == "" || parsed.Hostname() == "" || parsed.User != nil {
		return fmt.Errorf("%w: invalid URL", ErrDenied)
	}
	if parsed.Scheme != "https" && !(p.AllowHTTP && parsed.Scheme == "http") {
		return fmt.Errorf("%w: HTTPS is required", ErrDenied)
	}
	host := strings.ToLower(parsed.Hostname())
	if !hostAllowed(p.AllowedHosts, host) {
		return fmt.Errorf("%w: host %q is not allowlisted", ErrDenied, host)
	}
	if ip := net.ParseIP(host); ip != nil && isPrivateOrLocal(ip) {
		return fmt.Errorf("%w: private or local address", ErrDenied)
	}
	return nil
}

func hostAllowed(allowed map[string]struct{}, host string) bool {
	if _, ok := allowed[host]; ok {
		return true
	}
	for candidate := range allowed {
		if strings.HasPrefix(host, ".") && strings.HasSuffix(host, candidate) {
			return true
		}
		if strings.HasSuffix(host, "."+candidate) {
			return true
		}
	}
	return false
}

func isPrivateOrLocal(ip net.IP) bool {
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified()
}

type RoundTripper struct {
	Base   http.RoundTripper
	Policy Policy
}

func (t RoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	if err := t.Policy.Check(req.URL.String()); err != nil {
		return nil, err
	}
	base := t.Base
	if base == nil {
		base = http.DefaultTransport
	}
	return base.RoundTrip(req)
}

func (p Policy) Client() *http.Client { return &http.Client{Transport: RoundTripper{Policy: p}} }

func (p Policy) CheckContext(ctx context.Context, rawURL string) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	default:
		return p.Check(rawURL)
	}
}
