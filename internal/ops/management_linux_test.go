package ops

import "testing"

func TestAdminListenerOwnershipRequiresMatchingPIDAndAddress(t *testing.T) {
	const endpoint = "192.168.12.39:23000"
	output := "LISTEN 0 4096 127.0.0.1:23000 0.0.0.0:* users:((\"overseas-admin\",pid=123,fd=3))\n" +
		"LISTEN 0 4096 192.168.12.39:23000 0.0.0.0:* users:((\"python3\",pid=1234,fd=8))\n"
	if listenerOwnedBy(output, endpoint, 123) {
		t.Fatal("another process occupies the LAN listener")
	}
	if !listenerOwnedBy(output, "127.0.0.1:23000", 123) {
		t.Fatal("owned loopback listener did not match")
	}
	if !listenerOwnedBy(output, endpoint, 1234) {
		t.Fatal("owned LAN listener did not match")
	}
}
