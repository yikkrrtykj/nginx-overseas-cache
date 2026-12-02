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
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	var listener net.Listener
	var current netip.Addr
	var observed management.Candidate
	last := ""
	announce := func(reason string, effective netip.Addr) {
		message := reason + " effective=" + effective.String()
		if message != last {
			log.Printf("event=management-binding reason=%s configured=%s", message, policy.Host)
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
		candidate, reason := policy.ObserveLAN(observed)
		addr := candidate.Address
		if reason == "fixed-lan" {
			observed = candidate
		}
		if addr != current {
			if listener != nil {
				_ = listener.Close()
				listener = nil
			}
			current, stopped = netip.Addr{}, nil
			if addr.IsValid() {
				socket, err := net.Listen("tcp4", net.JoinHostPort(addr.String(), strconv.Itoa(port)))
				if err != nil {
					reason := "lan-bind-failed"
					if errors.Is(err, syscall.EADDRINUSE) {
						reason = "lan-port-in-use"
					}
					announce(reason, netip.MustParseAddr("127.0.0.1"))
				} else {
					listener, current = socket, addr
					done := make(chan struct{})
					stopped = done
					announce(reason, addr)
					go func() {
						defer close(done)
						var serveErr error
						if policy.Certificate == "" {
							serveErr = server.Serve(socket)
						} else {
							serveErr = server.ServeTLS(socket, policy.Certificate, policy.Key)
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
			announce(reason, netip.MustParseAddr("127.0.0.1"))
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
