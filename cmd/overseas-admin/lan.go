package main

import (
	"context"
	"errors"
	"log"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"sync"
	"syscall"
	"time"

	"github.com/yikkrrtykj/nginx-overseas-cache/internal/management"
	"github.com/yikkrrtykj/nginx-overseas-cache/internal/ops"
)

// A fixed, bounded view of the current Admin process. Previous processes and
// boots cannot supply listener observations to this API.
type bindingView struct {
	mu         sync.Mutex
	policy     string
	lan, local ops.ManagementListener
}

func (v *bindingView) observe(scope, reason string, available bool) {
	v.mu.Lock()
	defer v.mu.Unlock()
	state := "unavailable"
	if available {
		state = "available"
	}
	slot := &v.local
	if scope == "lan" {
		slot = &v.lan
	}
	*slot = ops.ManagementListener{Scope: scope, State: state, Reason: reason, ObservedAt: time.Now().UTC(), CurrentBoot: true}
}

func (v *bindingView) report() ops.ManagementHealthState {
	v.mu.Lock()
	defer v.mu.Unlock()
	report := ops.ManagementHealthState{Policy: v.policy, PolicyPreserved: true, Listeners: []ops.ManagementListener{}}
	for _, item := range []ops.ManagementListener{v.lan, v.local} {
		if item.Scope == "" {
			continue
		}
		report.Listeners = append(report.Listeners, item)
		switch item.Reason {
		case "approved-subnet-unavailable", "management-interface-ambiguous", "fixed-address-subnet-unverified":
			report.RequiresAuthorization = true
		}
	}
	return report
}

// Keep the loopback listener ready while leases change. Bind only the address
// currently assigned on the operator-approved interface and pinned subnet.
func watchLAN(ctx context.Context, server *http.Server, policy management.Policy, port int, view *bindingView) {
	var observed management.Candidate
	watchBinding(ctx, server, "lan", policy.Host, port, view, func() (netip.Addr, string) {
		candidate, reason := policy.ObserveLAN(observed)
		if reason == "fixed-lan" {
			observed = candidate
		}
		return candidate.Address, reason
	})
}

func watchBinding(ctx context.Context, server *http.Server, scope, configured string, port int, view *bindingView, target func() (netip.Addr, string)) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	var listener net.Listener
	var current netip.Addr
	last := ""
	announce := func(reason string, effective netip.Addr) {
		address := "unavailable"
		if effective.IsValid() {
			address = effective.String()
		}
		message := reason + " effective=" + address
		if message != last {
			view.observe(scope, reason, effective.IsValid())
			log.Printf("event=management-binding scope=%s reason=%s configured=%s", scope, message, configured)
			last = message
		}
	}
	var stopped <-chan struct{}
	defer func() {
		if listener != nil {
			_ = listener.Close()
		}
	}()
	for {
		addr, reason := target()
		if addr != current {
			if listener != nil {
				_ = listener.Close()
				listener = nil
			}
			current, stopped = netip.Addr{}, nil
			if addr.IsValid() {
				socket, err := net.Listen("tcp4", net.JoinHostPort(addr.String(), strconv.Itoa(port)))
				if err != nil {
					reason := "bind-failed"
					if errors.Is(err, syscall.EADDRINUSE) {
						reason = "port-in-use"
					}
					announce(reason, netip.Addr{})
				} else {
					listener, current = socket, addr
					done := make(chan struct{})
					stopped = done
					announce(reason, addr)
					go func() {
						defer close(done)
						var serveErr error
						if len(server.TLSConfig.Certificates) == 0 {
							serveErr = server.Serve(socket)
						} else {
							serveErr = server.ServeTLS(socket, "", "")
						}
						if serveErr != nil && !errors.Is(serveErr, net.ErrClosed) && !errors.Is(serveErr, http.ErrServerClosed) {
							log.Printf("trusted LAN Admin listener stopped: %v", serveErr)
							_ = socket.Close()
						}
					}()
				}
			}
		}
		if !addr.IsValid() {
			announce(reason, netip.Addr{})
		}
		select {
		case <-ctx.Done():
			return
		case <-stopped:
			announce("listener-stopped", netip.Addr{})
			listener, current, stopped = nil, netip.Addr{}, nil
		case <-ticker.C:
		}
	}
}
