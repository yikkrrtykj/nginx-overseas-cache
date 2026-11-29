package main

import (
	"context"
	"errors"
	"log"
	"net"
	"net/http"
	"net/netip"
	"strconv"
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
	defer func() {
		if listener != nil {
			_ = listener.Close()
		}
	}()
	for {
		addr := policy.CurrentLAN()
		if addr != current {
			if listener != nil {
				_ = listener.Close()
				listener = nil
			}
			current = netip.Addr{}
			if addr.IsValid() {
				socket, err := net.Listen("tcp4", net.JoinHostPort(addr.String(), strconv.Itoa(port)))
				if err == nil {
					listener, current = socket, addr
					log.Printf("trusted LAN Admin listening on %s", socket.Addr())
					go func() {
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
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
