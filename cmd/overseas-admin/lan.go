package main

import (
	"context"
	"errors"
	"log"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"syscall"
	"time"

	"github.com/yikkrrtykj/nginx-overseas-cache/internal/management"
)

// Keep the loopback listener ready while leases change. Bind only the address
// currently assigned on the operator-approved interface and pinned subnet.
func watchLAN(ctx context.Context, server *http.Server, policy management.Policy, port int) {
	var observed management.Candidate
	watchBinding(ctx, server, "lan", policy.Host, port, func() (netip.Addr, string) {
		candidate, reason := policy.ObserveLAN(observed)
		if reason == "fixed-lan" {
			observed = candidate
		}
		return candidate.Address, reason
	})
}

func watchBinding(ctx context.Context, server *http.Server, scope, configured string, port int, target func() (netip.Addr, string)) {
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
			listener, current, stopped = nil, netip.Addr{}, nil
		case <-ticker.C:
		}
	}
}
