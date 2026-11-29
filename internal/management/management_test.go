package management

import (
	"net/netip"
	"testing"
)

func TestTrustedSelection(t *testing.T) {
	network := netip.MustParsePrefix("192.168.12.0/26")
	lan := Candidate{"ens3", netip.MustParseAddr("192.168.12.43"), network}
	other := Candidate{"ens4", netip.MustParseAddr("10.1.2.3"), netip.MustParsePrefix("10.1.2.0/24")}
	routes := defaultInterfaces("ens3 00000000 0100A8C0 0003 0 0 0010 00000000")
	if Select([]Candidate{lan}, routes, "auto") != lan {
		t.Fatal("unambiguous default failed")
	}
	if Select([]Candidate{lan, other}, routes, "auto").Address.IsValid() {
		t.Fatal("ambiguous network opened")
	}
	if Select([]Candidate{lan, other}, routes, "ens3") != lan {
		t.Fatal("explicit selection failed")
	}
	if Select([]Candidate{lan}, nil, "auto").Address.IsValid() {
		t.Fatal("absent IPv4 default route opened LAN")
	}
	if trustedSubnet(netip.MustParsePrefix("192.168.0.0/15")) || trustedSubnet(netip.MustParsePrefix("100.64.0.0/10")) {
		t.Fatal("untrusted CIDR was accepted")
	}
}

func TestPolicy(t *testing.T) {
	p := Policy{Host: "127.0.0.1", Networks: "127.0.0.1/32,192.168.12.0/26", Interface: "ens3", Subnet: "192.168.12.0/26", HTTP: "yes"}
	if err := p.Validate(); err != nil {
		t.Fatal(err)
	}
	broad := p
	broad.Networks = "0.0.0.0/0"
	if broad.Validate() == nil {
		t.Fatal("unrestricted policy accepted")
	}
	wider := p
	wider.Networks = "127.0.0.1/32,192.168.0.0/16"
	if wider.Validate() == nil {
		t.Fatal("ACL and pinned subnet differ")
	}
	secure := p
	secure.HTTP = ""
	secure.Certificate = "/tls/cert"
	if secure.Validate() == nil {
		t.Fatal("partial TLS pair accepted")
	}
	secure.Key = "/tls/key"
	if err := secure.Validate(); err != nil {
		t.Fatal(err)
	}
	p.HTTP = ""
	if p.Validate() == nil {
		t.Fatal("implicit LAN plaintext accepted")
	}
}
