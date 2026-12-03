// Package management coordinates listener policy and deployment diagnostics.
package management

import (
	"errors"
	"net"
	"net/netip"
	"os"
	"regexp"
	"strconv"
	"strings"
)

const DefaultNetworks = "192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,127.0.0.0/8,::1/128"

var interfaceName = regexp.MustCompile(`^[[:alnum:]][[:alnum:]_.-]{0,14}$`)
var privateV4 = []netip.Prefix{
	netip.MustParsePrefix("10.0.0.0/8"),
	netip.MustParsePrefix("172.16.0.0/12"),
	netip.MustParsePrefix("192.168.0.0/16"),
}

type Candidate struct {
	Interface string
	Address   netip.Addr
	Subnet    netip.Prefix
}

type Policy struct {
	Host, Networks, HTTP, Certificate, Key, Interface, Subnet string
}

func trustedSubnet(p netip.Prefix) bool {
	if !p.IsValid() {
		return false
	}
	for _, block := range privateV4 {
		if p.Bits() >= block.Bits() && block.Contains(p.Masked().Addr()) {
			return true
		}
	}
	return false
}

func (p Policy) Validate() error {
	ip, err := netip.ParseAddr(p.Host)
	if err != nil {
		return errors.New("invalid Admin bind address")
	}
	if (p.Certificate == "") != (p.Key == "") {
		return errors.New("configure both TLS certificate and key")
	}
	networks := strings.Split(p.Networks, ",")
	for _, value := range networks {
		prefix, err := netip.ParsePrefix(strings.TrimSpace(value))
		if err != nil || prefix.Bits() == 0 {
			return errors.New("invalid or unrestricted Admin ACL")
		}
	}
	if p.Interface != "" || p.Subnet != "" {
		subnet, err := netip.ParsePrefix(p.Subnet)
		if err != nil || subnet != subnet.Masked() || !trustedSubnet(subnet) ||
			!interfaceName.MatchString(p.Interface) || p.Host != "127.0.0.1" ||
			p.Networks != "127.0.0.1/32,"+p.Subnet {
			return errors.New("automatic LAN policy requires a pinned private IPv4 subnet, interface and matching ACL")
		}
	}
	if (!ip.IsLoopback() || p.Interface != "") && p.Certificate == "" && p.HTTP != "yes" {
		return errors.New("non-loopback Admin requires TLS or explicit trusted LAN HTTP")
	}
	return nil
}

func Candidates() []Candidate {
	return candidates(netip.Addr{})
}

func candidates(fixed netip.Addr) []Candidate {
	interfaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	var result []Candidate
	for _, intf := range interfaces {
		if intf.Flags&net.FlagUp == 0 || !interfaceName.MatchString(intf.Name) {
			continue
		}
		addresses, err := intf.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addresses {
			p, err := netip.ParsePrefix(addr.String())
			eligible := intf.Flags&(net.FlagLoopback|net.FlagPointToPoint) == 0 && trustedSubnet(p)
			if err == nil && (eligible || p.Addr() == fixed) {
				result = append(result, Candidate{intf.Name, p.Addr(), p.Masked()})
			}
		}
	}
	return result
}

func defaultInterfaces(routes string) map[string]bool {
	result := make(map[string]bool)
	for _, line := range strings.Split(routes, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 8 || fields[1] != "00000000" || fields[7] != "00000000" {
			continue
		}
		flags, err := strconv.ParseUint(fields[3], 16, 32)
		if err == nil && flags&1 != 0 {
			result[fields[0]] = true
		}
	}
	return result
}

// Select auto-configures only one unambiguous private interface with the default
// IPv4 route. An explicit interface choice still requires one eligible address.
func Select(candidates []Candidate, defaults map[string]bool, requested string) Candidate {
	if requested == "auto" {
		if len(candidates) == 1 && len(defaults) == 1 && defaults[candidates[0].Interface] {
			return candidates[0]
		}
		return Candidate{}
	}
	var selected Candidate
	for _, candidate := range candidates {
		if candidate.Interface != requested {
			continue
		}
		if selected.Address.IsValid() {
			return Candidate{}
		}
		selected = candidate
	}
	return selected
}

func Discover(requested string) Candidate {
	data, _ := os.ReadFile("/proc/net/route")
	return Select(Candidates(), defaultInterfaces(string(data)), requested)
}

func (p Policy) CurrentLAN() netip.Addr {
	c, _ := p.ObserveLAN(Candidate{})
	return c.Address
}

func (p Policy) ObserveLAN(observed Candidate) (Candidate, string) {
	fixed, _ := netip.ParseAddr(p.Host)
	if p.Interface != "" {
		fixed = netip.Addr{}
	}
	return p.ResolveLAN(candidates(fixed), observed)
}

func (p Policy) ManagedLAN() bool {
	ip, _ := netip.ParseAddr(p.Host)
	return p.Interface != "" || (ip.Is4() && ip.IsPrivate())
}

// ResolveLAN never treats a broad ACL as proof of the old subnet. A lease
// can move only inside a locally observed subnet or a precise configured ACL.
// observed is the previously assigned fixed address on this process's interface.
func (p Policy) ResolveLAN(candidates []Candidate, observed Candidate) (Candidate, string) {
	if p.Interface != "" {
		c := onlyCandidate(candidates, func(c Candidate) bool {
			return c.Interface == p.Interface && c.Subnet.String() == p.Subnet
		})
		if c.Address.IsValid() {
			return c, "pinned-lan"
		}
		return Candidate{}, "approved-subnet-unavailable"
	}
	ip, _ := netip.ParseAddr(p.Host)
	if !ip.Is4() || !ip.IsPrivate() {
		return Candidate{}, "unmanaged"
	}
	fixed := onlyCandidate(candidates, func(c Candidate) bool { return c.Address == ip })
	if fixed.Address.IsValid() {
		return fixed, "fixed-lan"
	}
	// An address assigned more than once cannot identify a management interface.
	for _, c := range candidates {
		if c.Address == ip {
			return Candidate{}, "management-interface-ambiguous"
		}
	}
	var eligible []Candidate
	for _, c := range candidates {
		if c.Subnet.Contains(ip) && p.allows(c.Address) &&
			((observed.Address == ip && c.Interface == observed.Interface && c.Subnet == observed.Subnet) ||
				(!observed.Address.IsValid() && p.hasACL(c.Subnet))) {
			eligible = append(eligible, c)
		}
	}
	switch len(eligible) {
	case 1:
		return eligible[0], "fixed-address-migrated"
	case 0:
		return Candidate{}, "fixed-address-subnet-unverified"
	default:
		return Candidate{}, "management-interface-ambiguous"
	}
}

func onlyCandidate(candidates []Candidate, match func(Candidate) bool) Candidate {
	var selected Candidate
	for _, c := range candidates {
		if !match(c) {
			continue
		}
		if selected.Address.IsValid() {
			return Candidate{}
		}
		selected = c
	}
	return selected
}

func (p Policy) hasACL(subnet netip.Prefix) bool {
	for _, value := range strings.Split(p.Networks, ",") {
		prefix, err := netip.ParsePrefix(strings.TrimSpace(value))
		if err == nil && prefix.Masked() == subnet {
			return true
		}
	}
	return false
}

func (p Policy) allows(ip netip.Addr) bool {
	for _, value := range strings.Split(p.Networks, ",") {
		prefix, err := netip.ParsePrefix(strings.TrimSpace(value))
		if err == nil && prefix.Contains(ip) {
			return true
		}
	}
	return false
}
