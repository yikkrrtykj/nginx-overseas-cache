package ops

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"os"
	"strconv"
	"strings"
	"time"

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

func listenerOwnedBy(out, endpoint string, pid int) bool {
	needle := ",pid=" + strconv.Itoa(pid) + ","
	for _, line := range strings.Split(out, "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 6 && fields[3] == endpoint && strings.Contains(line, needle) {
			return true
		}
	}
	return false
}

func adminLANListener(ctx context.Context, addr netip.Addr) (active, known bool) {
	if os.Geteuid() != 0 {
		return false, false
	}
	pidText, err := run(ctx, "systemctl", "show", "--value", "-p", "MainPID", "overseas-cache-admin.service")
	if err != nil {
		return false, false
	}
	pid, err := strconv.Atoi(strings.TrimSpace(pidText))
	if err != nil {
		return false, false
	}
	if pid == 0 {
		return false, true
	}
	out, err := run(ctx, "ss", "-H", "-4", "-ltnp", "sport = :23000")
	if err != nil {
		return false, false
	}
	return listenerOwnedBy(out, net.JoinHostPort(addr.String(), "23000"), pid), true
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
	managementHost := p.Host
	warning := ""
	if p.ManagedLAN() {
		managementHost = "127.0.0.1"
		warning = "Management LAN: unavailable; use loopback or inspect the Admin unit and its port and interface.\n"
		if addr := p.CurrentLAN(); addr.IsValid() {
			renderer = addr
			ctx, cancel := context.WithTimeout(context.Background(), 2500*time.Millisecond)
			defer cancel()
			for range 4 {
				if active, _ := adminLANListener(ctx, addr); active {
					managementHost, warning = addr.String(), ""
					break
				}
				if ctx.Err() != nil {
					break
				}
				time.Sleep(250 * time.Millisecond)
			}
		}
	}
	if !renderer.IsValid() {
		if address, _ := netip.ParseAddr(p.Host); address.IsValid() && !address.IsUnspecified() {
			renderer = address
		} else {
			renderer = netip.MustParseAddr("127.0.0.1")
		}
	}
	scheme := "http"
	if p.Certificate != "" {
		scheme = "https"
	}
	return fmt.Sprintf("Management URL: %s://%s/\n%sRenderer URL: http://%s/\n", scheme,
		net.JoinHostPort(managementHost, "23000"), warning, net.JoinHostPort(renderer.String(), "23333")), nil
}
