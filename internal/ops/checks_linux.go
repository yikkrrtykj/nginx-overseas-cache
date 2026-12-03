package ops

import (
	"bufio"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"debug/elf"
	"encoding/hex"
	"errors"
	"io"
	"net"
	"os"
	"os/user"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func (r *Report) packageCheck(archive, checksum string) {
	if archive == "" && checksum == "" {
		r.add("package", Unknown, "No release archive and checksum manifest were supplied", "Pass --archive and --checksums from the same trusted release")
		return
	}
	fail := func() {
		r.add("package", Fail, "Release checksum verification failed", "Use the matching archive and checksum manifest from a trusted source")
	}
	base := filepath.Base(archive)
	if !strings.HasSuffix(base, "-linux-"+r.Architecture+".tar.gz") || archive == "" || checksum == "" {
		fail()
		return
	}
	data, _, err := readRegular(checksum, 32<<10, false)
	if err != nil {
		fail()
		return
	}
	want := ""
	for _, line := range strings.Split(string(data), "\n") {
		hash, name, ok := strings.Cut(line, "  ")
		if !ok || name != base {
			continue
		}
		if want != "" || !digestPattern.MatchString(hash) {
			fail()
			return
		}
		want = hash
	}
	f, info, err := openRegular(archive, 512<<20, false)
	if err != nil {
		fail()
		return
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, io.LimitReader(f, (512<<20)+1))
	if err != nil || n != info.Size() || want != hex.EncodeToString(h.Sum(nil)) {
		fail()
		return
	}
	r.add("package", Pass, "Archive SHA256 and Linux architecture filename match the supplied manifest", "")
}

const concreteSettings = "/etc/nginx/overseas-cache/settings.conf"

var managedKeys = []string{"$render_channel", "$render_account", "$render_token"}

func isManagedSettings(data string) bool {
	count := map[string]int{}
	lexer := bufio.NewScanner(strings.NewReader(data))
	for lexer.Scan() {
		line := strings.Fields(lexer.Text())
		if len(line) < 3 || line[0] != "set" {
			continue
		}
		for _, name := range managedKeys {
			if line[1] == name {
				count[name]++
			}
		}
	}
	return lexer.Err() == nil && count[managedKeys[0]] == 1 && count[managedKeys[1]] == 1 && count[managedKeys[2]] == 1
}

func (r *Report) localState(ctx context.Context, o Options) {
	path := concreteSettings
	if _, err := os.Lstat(path); errors.Is(err, os.ErrNotExist) {
		path = "/etc/nginx/sites-available/overseas-cache"
	}
	switch data, _, err := readRegular(path, tmpLimit, true); {
	case errors.Is(err, os.ErrNotExist) && r.Install == "fresh":
		r.add("configuration-compatibility", NA, "No existing managed Nginx site was found", "")
	case err != nil:
		r.add("configuration-compatibility", Unknown, "Existing managed configuration could not be read safely", "Review the protected managed settings file")
	case !isManagedSettings(string(data)):
		r.add("configuration-compatibility", Warn, "Managed Renderer directives require compatibility review", "Confirm the three Renderer settings before switching")
	default:
		r.add("configuration-compatibility", Pass, "The known V1/V2 Renderer directives are present once", "")
	}
	r.management(ctx)
	r.transactions(ctx, o.Deep)
	if !o.NginxTest {
		r.add("nginx-config", Unknown, "Nginx syntax was not executed in read-only mode", "Use --nginx-test in the isolated, authorized environment")
	} else if _, err := run(ctx, "nginx", "-t", "-q"); err != nil {
		r.add("nginx-config", Fail, "Nginx syntax or dependency check failed", "Inspect nginx -t locally without attaching raw output")
	} else {
		r.add("nginx-config", Pass, "Nginx accepted the installed configuration", "")
	}
}

func (r *Report) management(ctx context.Context) {
	data, _, err := readRegular(adminEnv, 64<<10, true)
	if errors.Is(err, os.ErrNotExist) {
		r.add("management", NA, "V2 Admin settings are absent", "Confirm loopback, SSH forwarding, or the authorized site ACL before deployment")
		return
	}
	if err != nil {
		r.add("management", Unknown, "Admin settings are unreadable or untrusted", "Check root ownership and file mode")
		return
	}
	policy := managementPolicy(string(data))
	if err := policy.Validate(); err != nil {
		r.add("management", Fail, err.Error(), "Review the explicit management bind, subnet ACL and HTTP or TLS settings")
	} else if r.Mode != "doctor" && policy.ManagedLAN() && !policy.CurrentLAN().IsValid() {
		r.add("management", Warn, "The configured management address or approved subnet is unavailable", "Confirm the lease and interface; check the owned loopback listener or the Admin unit journal")
	} else {
		r.add("management", Pass, "Configured management listener and ACL policy are valid", "Verify actual reachability on the approved management network")
	}
	if r.Mode == "doctor" && policy.ManagedLAN() {
		sockets := adminSockets(ctx)
		switch {
		case !sockets.known:
			r.add("management-listener", Unknown, "Management LAN listener ownership could not be inspected", "Run Doctor as root with iproute2 installed")
			r.add("management-loopback", Unknown, "The loopback listener could not be inspected", "Run Doctor as root with iproute2 installed")
		default:
			if sockets.lan.IsValid() {
				r.add("management-listener", Pass, "Admin owns the effective LAN listener", "")
			} else {
				r.add("management-listener", Warn, "Admin does not own a LAN listener", "Check the approved subnet, port ownership and the Admin unit journal")
			}
			if sockets.loopback {
				r.add("management-loopback", Pass, "Admin owns the loopback socket", "")
			} else {
				r.add("management-loopback", Warn, "Admin does not own the loopback socket", "Inspect the Admin unit and port ownership")
			}
		}
	}
	cert, key := policy.Certificate, policy.Key
	if cert == "" && key == "" {
		r.add("admin-tls", NA, "Admin TLS is not configured", "Use the approved loopback or site TLS configuration")
		return
	}
	if !filepath.IsAbs(cert) || !filepath.IsAbs(key) {
		r.add("admin-tls", Unknown, "TLS pair paths are incomplete or require systemd parsing", "Verify absolute certificate and private-key paths")
		return
	}
	// The private key is never opened. A TLS handshake in the deployment site
	// is required to confirm the effective identity and matching key.
	c, cerr := os.Lstat(cert)
	k, kerr := os.Lstat(key)
	if cerr != nil || kerr != nil || !c.Mode().IsRegular() || !k.Mode().IsRegular() ||
		!rootOwned(c, 0022) || !rootOwned(k, 0137) {
		r.add("admin-tls", Fail, "TLS files are absent or have unsafe type, owner, or permissions", "Use protected files and allow only the Admin service to read the key")
		return
	}
	group, err := user.LookupGroup("overseas-admin")
	if err != nil {
		r.add("admin-tls", Unknown, "Admin service group is unavailable", "Confirm the effective TLS configuration on the approved site")
		return
	}
	stat := k.Sys().(*syscall.Stat_t)
	gid, err := strconv.Atoi(group.Gid)
	if err != nil || int(stat.Gid) != gid || k.Mode().Perm()&0040 == 0 {
		r.add("admin-tls", Fail, "The Admin service group cannot read the private key", "Use a root-owned key readable only by the authorized Admin service group")
		return
	}
	if os.Geteuid() != 0 {
		r.add("admin-tls", Unknown, "TLS modes are protected but service readability was not verified", "Run the check locally as root")
		return
	}
	for _, file := range []string{cert, key} {
		if _, err := run(ctx, "runuser", "-u", "overseas-admin", "--", "/usr/bin/test", "-r", file); err != nil {
			r.add("admin-tls", Fail, "Admin cannot traverse or read the configured TLS pair", "Grant the service access to the protected TLS files and parents")
			return
		}
	}
	r.add("admin-tls", Pass, "TLS file ownership, private-key mode and Admin readability passed", "Confirm certificate validity and key compatibility with a site handshake")
}

func transactionMarker(path string) (bool, error) {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !rootOwned(info, 0077) || !(info.IsDir() || info.Mode().IsRegular()) {
		return false, errors.New("untrusted pending entry")
	}
	return true, nil
}

func (r *Report) pendingTransactions() {
	for _, entry := range []struct {
		id    string
		paths []string
	}{
		{"pending-install", []string{stateDir + "/pending-install"}},
		{"pending-config", []string{configDir + "/backups/pending", configDir + "/backups/pending-start"}},
	} {
		var pending bool
		var err error
		for _, path := range entry.paths {
			var exists bool
			exists, err = transactionMarker(path)
			pending = pending || exists
			if err != nil {
				break
			}
		}
		switch {
		case err != nil:
			r.add(entry.id, Unknown, "Transaction state cannot be trusted or read", "Inspect recovery state as root")
		case pending:
			r.add(entry.id, Fail, "A pending transaction record exists", "Use the installed recovery entry point and verify services before proceeding")
		default:
			r.add(entry.id, Pass, "No pending record was observed", "")
		}
	}
}

func (r *Report) transactions(ctx context.Context, deep bool) {
	r.pendingTransactions()
	r.snapshots(ctx, deep)
	r.gate(ctx)
}

func (r *Report) snapshots(ctx context.Context, deep bool) {
	const original = stateDir + "/original"
	name, err := os.Readlink(original)
	if errors.Is(err, os.ErrNotExist) {
		r.add("original-snapshot", NA, "Original installation snapshot is absent", "Confirm a rollback snapshot after installation")
		return
	}
	bad := func() {
		r.add("original-snapshot", Fail, "Original snapshot link, ownership, or integrity is invalid", "Retain recovery evidence and verify the original installation snapshot")
	}
	if err != nil || !snapshotName.MatchString(name) {
		bad()
		return
	}
	snapshot := stateDir + "/" + name
	info, err := os.Lstat(snapshot)
	if err != nil || !info.IsDir() || !rootOwned(info, 0077) {
		bad()
		return
	}
	b, info, err := readRegular(snapshot+"/.sha256", 256, true)
	switch {
	case errors.Is(err, os.ErrNotExist):
		r.add("original-snapshot", Unknown, "Original snapshot uses the older unsealed format", "Validate its contents using the protected recovery procedure")
	case err != nil || !rootOwned(info, 0077) || !digestPattern.MatchString(strings.TrimSpace(string(b))):
		bad()
	case !deep:
		r.add("original-snapshot", Unverified, "Protected snapshot and seal are present; content digest has not been compared", "Run Doctor --deep locally as root")
	default:
		// Match the recovery component's sorted GNU tar seal without exporting
		// any pathname, sealed digest, archive content, or command stderr.
		script := `cd -- "$1" && find . -mindepth 1 -maxdepth 1 ! -name .sha256 -print0 | LC_ALL=C sort -z | LC_ALL=C tar --sort=name -cf - --null -T - | sha256sum`
		out, err := run(ctx, "bash", "-o", "pipefail", "-c", script, "snapshot", snapshot)
		fields := strings.Fields(out)
		if err != nil || len(fields) != 2 {
			r.add("original-snapshot", Unknown, "Snapshot digest could not be read within the inspection budget", "Verify snapshot integrity using the recovery runbook")
			return
		}
		if fields[0] != strings.TrimSpace(string(b)) {
			bad()
			return
		}
		r.add("original-snapshot", Pass, "Original snapshot matches its protected seal", "")
	}
}

func (r *Report) gate(ctx context.Context) {
	unit := "/etc/systemd/system/overseas-cache-recovery.service"
	if _, err := os.Lstat(unit); errors.Is(err, os.ErrNotExist) {
		state := NA
		if r.Install == "v2" {
			state = Warn
		}
		r.add("recovery-gate", state, "Persisted recovery unit is absent", "Use the supported patch package and verify gate ordering")
		return
	}
	fail := func() {
		r.add("recovery-gate", Fail, "Recovery files or dependency ordering failed inspection", "Use the recovery runbook before restarting any managed service")
	}
	const script = "/usr/local/lib/overseas-cache/install-admin.sh"
	const helper = "/usr/local/lib/overseas-cache/config-helper"
	if trustedDir("/usr/local/lib/overseas-cache") != nil {
		fail()
		return
	}
	for _, path := range []string{unit, "/usr/local/lib/overseas-cache/install-admin.sh", "/usr/local/lib/overseas-cache/config-helper",
		"/etc/systemd/system/nginx.service.d/overseas-cache-recovery.conf",
		"/etc/systemd/system/overseas-cache-admin.service.d/overseas-cache-recovery.conf",
		"/etc/systemd/system/ws-fanout.service.d/overseas-cache-recovery.conf"} {
		f, err := os.Lstat(path)
		if err != nil || !f.Mode().IsRegular() || f.Size() == 0 || !rootOwned(f, 0022) || (strings.HasPrefix(path, "/usr/local/") && f.Mode().Perm()&0100 == 0) {
			fail()
			return
		}
	}
	data, _, err := readRegular(unit, 16<<10, true)
	if err != nil || !gateDeclarations(string(data)) {
		fail()
		return
	}
	if _, err := run(ctx, "bash", "-n", script); err != nil {
		fail()
		return
	}
	fd, _, err := openRegular(helper, 32<<20, true)
	if err != nil {
		fail()
		return
	}
	binary, err := elf.NewFile(fd)
	_ = fd.Close()
	if err != nil || (r.Architecture == "amd64" && binary.Machine != elf.EM_X86_64) ||
		(r.Architecture == "arm64" && binary.Machine != elf.EM_AARCH64) {
		fail()
		return
	}
	v, err := run(ctx, "systemctl", "show", "--no-pager", "-p", "LoadState", "-p", "FragmentPath", "-p", "Type",
		"-p", "ExecStart", "-p", "NeedDaemonReload", "-p", "DropInPaths", "-p", "ExecCondition", "overseas-cache-recovery.service")
	if err != nil {
		r.add("recovery-gate", Unknown, "Systemd could not provide the loaded recovery service", "Check the loaded recovery gate locally")
		return
	}
	loaded := assignments(v, "LoadState", "FragmentPath", "Type", "ExecStart", "NeedDaemonReload", "DropInPaths", "ExecCondition")
	if loaded["DropInPaths"] != "" || loaded["ExecCondition"] != "" {
		r.add("recovery-gate", Unknown, "The recovery unit has overrides outside the package contract", "Review effective startup conditions before deployment")
		return
	}
	if loaded["LoadState"] != "loaded" || loaded["FragmentPath"] != unit || loaded["Type"] != "oneshot" ||
		loaded["NeedDaemonReload"] != "no" || strings.Count(loaded["ExecStart"], "argv[]=") != 1 || !strings.Contains(loaded["ExecStart"], "argv[]="+script+" recover-before-start ;") {
		fail()
		return
	}
	units := []string{"nginx.service"}
	if r.Install == "v2" {
		units = append(units, "overseas-cache-admin.service", "ws-fanout.service")
	}
	for _, name := range units {
		out, err := run(ctx, "systemctl", "show", "--no-pager", "-p", "Requires", "-p", "After", name)
		if err != nil {
			r.add("recovery-gate", Unknown, "Systemd dependency query is unavailable", "Verify effective Requires and After in systemd")
			return
		}
		for _, key := range []string{"Requires", "After"} {
			found := false
			for _, v := range strings.Fields(assignments(out, key)[key]) {
				if v == "overseas-cache-recovery.service" {
					found = true
				}
			}
			if !found {
				fail()
				return
			}
		}
	}
	r.add("recovery-gate", Pass, "Gate files, loaded command and Requires/After ordering passed", "")
}

func gateDeclarations(unit string) bool {
	wanted := map[string]bool{
		"ConditionPathExists=|" + stateDir + "/pending-install":  false,
		"ConditionPathExists=|" + configDir + "/backups/pending": false,
	}
	for _, line := range strings.Split(unit, "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "Condition") {
			continue
		}
		seen, ok := wanted[line]
		if !ok || seen {
			return false
		}
		wanted[line] = true
	}
	for _, seen := range wanted {
		if !seen {
			return false
		}
	}
	return true
}

var dnsName = regexp.MustCompile("^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$")

func (r *Report) network(ctx context.Context, o Options) {
	r.portOwners(ctx)
	if o.Upstream == "" {
		r.add("upstream-dns-tls", NA, "External network checks require an explicit authorized hostname", "Use --upstream-host for an approved TLS endpoint")
		return
	}
	if !dnsName.MatchString(o.Upstream) || !strings.Contains(o.Upstream, ".") {
		r.add("upstream-dns-tls", Fail, "Upstream probe accepts an authorized hostname without a URL, port, or credentials", "")
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", o.Upstream)
	if err != nil || len(ips) == 0 {
		r.add("upstream-dns-tls", Fail, "Authorized hostname did not resolve", "Verify resolver configuration")
		return
	}
	// Pin the TLS dial to the address obtained from this lookup. No HTTP
	// request, payload, credential, proxy, or redirect is involved.
	dialer := tls.Dialer{Config: &tls.Config{ServerName: o.Upstream, MinVersion: tls.VersionTLS12}}
	conn, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort(ips[0].String(), "443"))
	if err != nil {
		r.add("upstream-dns-tls", Fail, "Authorized endpoint failed a verified TLS handshake", "Check routing, endpoint TLS, and system trust")
		return
	}
	_ = conn.Close()
	r.add("upstream-dns-tls", Pass, "DNS resolution and the authorized TLS handshake succeeded", "")
}

func (r *Report) portOwners(ctx context.Context) {
	out, err := run(ctx, "ss", "-H", "-ltnp")
	if err != nil {
		r.add("ports", Unknown, "Socket ownership cannot be inspected", "Run as root with iproute2 installed")
		return
	}
	allowed := map[string]string{"23333": "nginx", "23334": "nginx", "23000": "overseas-admin", "3001": "ws-fanout"}
	conflict, hidden := false, false
	for _, line := range strings.Split(out, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 5 {
			continue
		}
		_, port, _ := net.SplitHostPort(fields[3])
		if port == "" {
			p := strings.LastIndex(fields[3], ":")
			if p >= 0 {
				port = fields[3][p+1:]
			}
		}
		owner, monitored := allowed[port]
		if !monitored {
			continue
		}
		if len(fields) < 6 {
			hidden = true
			continue
		}
		if !strings.Contains(fields[5], "(\""+owner+"\",pid=") {
			conflict = true
		}
	}
	switch {
	case conflict:
		r.add("ports", Warn, "A managed port has a listener outside the expected process set", "Review ownership with ss before installing; V1 may own an expected migration port")
	case hidden:
		r.add("ports", Unknown, "One or more managed listeners have hidden process ownership", "Run the inspection as root")
	default:
		r.add("ports", Pass, "Observed managed ports are free or have expected process names", "")
	}
}
