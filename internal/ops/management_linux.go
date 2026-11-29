package ops

import (
	"errors"
	"fmt"
	"net"
	"net/netip"
	"strings"

	"github.com/yikkrrtykj/nginx-overseas-cache/internal/management"
)

const adminHost = "OVERSEAS_ADMIN_HOST"
const adminNetworks = "OVERSEAS_ADMIN_ALLOWED_NETWORKS"
const adminHTTP = "OVERSEAS_ADMIN_ALLOW_HTTP"
const adminTLSCert = "OVERSEAS_ADMIN_TLS_CERT"
const adminTLSKey = "OVERSEAS_ADMIN_TLS_KEY"
const adminInterface = "OVERSEAS_ADMIN_LAN_INTERFACE"
const adminSubnet = "OVERSEAS_ADMIN_LAN_SUBNET"

func managementPolicy(data string) management.Policy {
	values := assignments(data, adminHost, adminNetworks, adminHTTP, adminTLSCert, adminTLSKey, adminInterface, adminSubnet)
	p := management.Policy{Host: values[adminHost], Networks: values[adminNetworks], HTTP: values[adminHTTP],
		Certificate: values[adminTLSCert], Key: values[adminTLSKey], Interface: values[adminInterface], Subnet: values[adminSubnet]}
	if p.Host == "" {
		p.Host = "127.0.0.1"
	}
	if _, present := values[adminNetworks]; !present {
		p.Networks = management.DefaultNetworks
	}
	return p
}

func ManagementCandidates() string {
	var b strings.Builder
	for _, c := range management.Candidates() {
		fmt.Fprintf(&b, "%s %s (%s)\n", c.Interface, c.Address, c.Subnet)
	}
	return b.String()
}

func ManagementEnv(choice string) (string, error) {
	if choice == "loopback" {
		return adminHost + "=127.0.0.1\n", nil
	}
	c := management.Discover(choice)
	if !c.Address.IsValid() {
		return "", errors.New("no unambiguous private management interface")
	}
	return fmt.Sprintf("%s=127.0.0.1\n%s=127.0.0.1/32,%s\n%s=yes\n%s=%s\n%s=%s\n",
		adminHost, adminNetworks, c.Subnet, adminHTTP, adminInterface, c.Interface, adminSubnet, c.Subnet), nil
}

func ManagementSummary() (string, error) {
	data, _, err := readRegular(adminEnv, 64<<10, true)
	if err != nil {
		return "", err
	}
	p := managementPolicy(string(data))
	if err := p.Validate(); err != nil {
		return "", err
	}
	renderer := management.Discover("auto").Address
	if active := p.CurrentLAN(); active.IsValid() {
		renderer = active
	}
	if !renderer.IsValid() {
		if address, _ := netip.ParseAddr(p.Host); address.IsValid() && !address.IsUnspecified() {
			renderer = address
		} else {
			renderer = netip.MustParseAddr("127.0.0.1")
		}
	}
	return fmt.Sprintf("Management URL: %s\nRenderer URL: http://%s/\n", p.URL(23000), net.JoinHostPort(renderer.String(), "23333")), nil
}
