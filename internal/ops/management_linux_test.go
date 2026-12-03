package ops

import (
	"net/netip"
	"testing"
)

func TestAdminListenerOwnershipRequiresMatchingPIDAndAddress(t *testing.T) {
	output := "LISTEN 0 4096 127.0.0.1:23000 0.0.0.0:* users:((\"overseas-admin\",pid=123,fd=3))\n" +
		"LISTEN 0 4096 192.168.12.39:23000 0.0.0.0:* users:((\"python3\",pid=1234,fd=8))\n" +
		"LISTEN 0 4096 192.168.12.40:23001 0.0.0.0:* users:((\"overseas-admin\",pid=123,fd=12))\n"
	if got := ownedManagementSockets(output, 123); !got.known || !got.loopback || got.lan.IsValid() {
		t.Fatalf("another process owns LAN, want only loopback, got %+v", got)
	}
	if got := ownedManagementSockets(output, 1234); !got.known || got.loopback || got.lan != netip.MustParseAddr("192.168.12.39") {
		t.Fatalf("want only the requested PID's LAN listener, got %+v", got)
	}
}
