"""Exercise existing TLS peers across a lease change in the disposable guest."""

import http.client
from pathlib import Path
import socket
import ssl
import sys
import time


def open_peer(address, source, context):
    peer = socket.create_connection((address, 23000), timeout=4, source_address=(source, 0))
    return context.wrap_socket(peer, server_hostname="admin.qualification.invalid")


def status(peer):
    peer.sendall(
        b"GET /api/session HTTP/1.1\r\nHost: admin.qualification.invalid:23000\r\n"
        b"Connection: keep-alive\r\n\r\n"
    )
    with http.client.HTTPResponse(peer) as response:
        response.begin()
        response.read()
        return response.status


old, certificate, signals = sys.argv[1:]
signals = Path(signals)
tls = ssl.create_default_context(cafile=certificate)
with open_peer(old, "192.168.40.1", tls) as allowed, open_peer(old, "192.168.49.10", tls) as denied:
    # Exercise the same established connection twice before the lease changes.
    for _ in range(2):
        assert status(allowed) == 200
        assert status(denied) == 403
    (signals / "ready").touch()
    deadline = time.monotonic() + 42
    while not (signals / "migrated").exists():
        if time.monotonic() >= deadline:
            sys.exit("Lease migration did not complete")
        time.sleep(0.1)
    for peer, expected in ((allowed, 200), (denied, 403)):
        try:
            observed = status(peer)
        except OSError:
            print(f"old TLS peer expected={expected} disconnected after lease removal")
        else:
            assert observed == expected, (expected, observed)
            print(f"old TLS peer expected={expected} status={observed} after lease removal")
