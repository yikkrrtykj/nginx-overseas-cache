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

type managementSockets struct {
	lan      netip.Addr
	loopback bool
	ready    bool
	known    bool
}

func ownedManagementSockets(out string, pid int) managementSockets {
	result := managementSockets{known: true}
	needle := ",pid=" + strconv.Itoa(pid) + ","
	for _, line := range strings.Split(out, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 6 || !strings.Contains(line, needle) {
			continue
		}
		addr, err := netip.ParseAddrPort(fields[3])
		if fields[3] == "*:23000" {
			result.ready = true
		}
		if err != nil || addr.Port() != 23000 {
			continue
		}
		result.ready = true
		if addr.Addr() == netip.MustParseAddr("127.0.0.1") {
			result.loopback = true
		} else if addr.Addr().Is4() && addr.Addr().IsPrivate() {
			if result.lan.IsValid() && result.lan != addr.Addr() {
				return managementSockets{}
			}
			result.lan = addr.Addr()
		}
	}
	return result
}

func adminSockets(ctx context.Context) managementSockets {
	if os.Geteuid() != 0 {
		return managementSockets{}
	}
	pidText, err := run(ctx, "systemctl", "show", "--value", "-p", "MainPID", "overseas-cache-admin.service")
	if err != nil {
		return managementSockets{}
	}
	pid, err := strconv.Atoi(strings.TrimSpace(pidText))
	if err != nil {
		return managementSockets{}
	}
	if pid == 0 {
		return managementSockets{known: true}
	}
	out, err := run(ctx, "ss", "-H", "-ltnp", "sport = :23000")
	if err != nil {
		return managementSockets{}
	}
	return ownedManagementSockets(out, pid)
}

func readManagementPolicy() (management.Policy, error) {
	data, _, err := readRegular(adminEnv, 64<<10, true)
	if err != nil {
		return management.Policy{}, err
	}
	p := managementPolicy(string(data))
	return p, p.Validate()
}

func waitAdminSockets(preferLAN bool) managementSockets {
	ctx, cancel := context.WithTimeout(context.Background(), 2500*time.Millisecond)
	defer cancel()
	var last managementSockets
	for range 5 {
		if observed := adminSockets(ctx); observed.known {
			last = observed
			if observed.lan.IsValid() || (!preferLAN && observed.ready) {
				break
			}
		}
		if ctx.Err() != nil {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}
	return last
}

func ManagementHealth() error {
	if !waitAdminSockets(false).ready {
		return errors.New("Admin does not own a ready management socket on port 23000")
	}
	return nil
}

func ManagementSummary() (string, error) {
	p, err := readManagementPolicy()
	if err != nil {
		return "", err
	}
	renderer := management.Discover("auto").Address
	managementHost := p.Host
	warning := ""
	if p.ManagedLAN() {
		managementHost = "127.0.0.1"
		warning = "Management LAN: unavailable; use loopback or inspect the Admin unit and its port and interface.\n"
		sockets := waitAdminSockets(true)
		if sockets.lan.IsValid() {
			renderer, managementHost, warning = sockets.lan, sockets.lan.String(), ""
			if !sockets.loopback {
				warning = "Management loopback: unavailable; check Admin and local port ownership.\n"
			}
		} else if !sockets.loopback {
			return "", errors.New("could not confirm an Admin-owned LAN or loopback endpoint")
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
