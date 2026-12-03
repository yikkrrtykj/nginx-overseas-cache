package ops

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const (
	aptDaily          = "apt-daily.timer"
	aptUpgrade        = "apt-daily-upgrade.timer"
	aptUpgradeService = "apt-daily-upgrade.service"
)

var aptLine = regexp.MustCompile(`^([A-Za-z0-9:._-]+)\s+"([^"\r\n]*)";$`)
var needrestartHook = regexp.MustCompile(`^test -x /usr/lib/needrestart/apt-pinvoke && /usr/lib/needrestart/apt-pinvoke((?: -(?:m [eau]|r [ila]))*) \|\| true$`)
var restartAssignment = regexp.MustCompile(`^\$nrconf\{restart\}\s*=\s*['"]([ail])['"];?$`)

func parseAPTConfig(data string) map[string][]string {
	values := map[string][]string{}
	for _, line := range strings.Split(data, "\n") {
		if m := aptLine.FindStringSubmatch(strings.TrimSpace(line)); m != nil {
			key := strings.ToLower(m[1])
			values[key] = append(values[key], m[2])
		}
	}
	return values
}

func setting(config map[string][]string, key string) string {
	values := config[strings.ToLower(key)]
	if len(values) == 0 {
		return ""
	}
	return values[len(values)-1]
}

func toggle(value string, fallback bool) string {
	if value == "" {
		return strconv.FormatBool(fallback)
	}
	if parsed, err := strconv.ParseBool(value); err == nil {
		return strconv.FormatBool(parsed)
	}
	switch strings.ToLower(value) {
	case "no", "off", "disable":
		return "false"
	case "yes", "on", "enable":
		return "true"
	default:
		return "unknown"
	}
}

func periodicSetting(config map[string][]string) string {
	switch toggle(setting(config, "APT::Periodic::Enable"), true) {
	case "false":
		return "disabled"
	case "unknown":
		return "unknown"
	}
	value := setting(config, "APT::Periodic::Unattended-Upgrade")
	if value == "" || value == "always" {
		if value == "always" {
			return "enabled"
		}
		return "disabled"
	}
	days, err := strconv.ParseUint(value, 10, 32)
	if err != nil {
		return "unknown"
	}
	if days == 0 {
		return "disabled"
	}
	return "enabled"
}

func timerState(fields map[string]string) string {
	if fields["LoadState"] == "not-found" {
		return "missing"
	}
	if fields["LoadState"] == "masked" || fields["UnitFileState"] == "masked" || fields["UnitFileState"] == "masked-runtime" {
		return "masked"
	}
	switch fields["ActiveState"] {
	case "active":
		return "active"
	case "inactive":
		return "inactive"
	case "failed":
		return "failed"
	default:
		return "unknown"
	}
}

func unattendedState(periodic, timer string, installed bool) string {
	if !installed {
		return "unavailable"
	}
	switch {
	case periodic == "disabled":
		return "paused"
	case timer == "masked" || timer == "inactive":
		return "paused"
	case timer == "active" && periodic == "enabled":
		return "enabled"
	default:
		return "unknown"
	}
}

// Use the effective APT hook. Perl configuration is deliberately read only.
// The Ubuntu hook's -m u mode is distinct from the generic restart setting.
func restartPolicy(config map[string][]string, unit map[string]string, mode string) string {
	var hook string
	for key, values := range config {
		if !strings.HasPrefix(key, "dpkg::") {
			continue
		}
		for _, value := range values {
			if !strings.Contains(value, "needrestart") {
				continue
			}
			if hook != "" {
				return "unknown"
			}
			hook = value
		}
	}
	if hook == "" {
		return "unavailable"
	}
	fields := needrestartHook.FindStringSubmatch(hook)
	if fields == nil || unit["EnvironmentFiles"] != "" {
		return "unknown"
	}
	env := map[string]string{}
	for _, value := range strings.Fields(unit["Environment"]) {
		key, v, ok := strings.Cut(value, "=")
		if ok {
			env[key] = v
		}
	}
	if env["NEEDRESTART_SUSPEND"] != "" {
		return "suspended"
	}
	if env["NEEDRESTART_UI"] != "" {
		return "unknown"
	}
	args := strings.Fields(fields[1])
	ubuntu := false
	explicit := ""
	for i := 0; i < len(args); i += 2 {
		switch args[i] {
		case "-m":
			ubuntu = args[i+1] == "u"
		case "-r":
			explicit = args[i+1]
		}
	}
	switch {
	case explicit != "":
		mode = explicit
	case ubuntu:
		mode = "a"
	case env["NEEDRESTART_MODE"] != "":
		mode = env["NEEDRESTART_MODE"]
	}
	switch mode {
	case "a":
		return "automatic"
	case "i":
		return "interactive"
	case "l":
		return "list-only"
	default:
		return "unknown"
	}
}

func needrestartConfig() (mode string, custom bool) {
	const dir = "/etc/needrestart"
	if trustedDir(dir) != nil {
		return "", false
	}
	files := []string{dir + "/needrestart.conf"}
	dropins := dir + "/conf.d"
	if err := trustedDir(dropins); err == nil {
		folder, err := os.Open(dropins)
		if err != nil {
			return "", true
		}
		entries, _ := folder.Readdirnames(129)
		_ = folder.Close()
		if len(entries) > 128 {
			return "", true
		}
		for _, name := range entries {
			if strings.HasSuffix(name, ".conf") {
				files = append(files, filepath.Join(dropins, name))
			}
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", true
	}
	// Configuration fragments run in lexical order. Only literal restart
	// assignments and no-op fragments are classified outside Ubuntu mode.
	slices.Sort(files[1:])
	for i, path := range files {
		data, _, err := readRegular(path, 32<<10, true)
		if err != nil {
			return "", true
		}
		for _, line := range strings.Split(string(data), "\n") {
			line = strings.TrimSpace(strings.SplitN(line, "#", 2)[0])
			if line == "" || line == "1;" {
				continue
			}
			if m := restartAssignment.FindStringSubmatch(line); m != nil {
				mode = m[1]
			} else if i > 0 {
				custom = true
			}
		}
	}
	if custom {
		mode = ""
	}
	return mode, custom
}

func aptActivity(upgradeActive bool) string {
	if upgradeActive {
		return "active"
	}
	known := true
	for _, path := range []string{"/var/lib/dpkg/lock-frontend", "/var/lib/dpkg/lock", "/var/lib/apt/lists/lock", "/var/cache/apt/archives/lock"} {
		f, _, err := openRegular(path, 4096, true)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			known = false
			continue
		}
		lock := syscall.Flock_t{Type: syscall.F_WRLCK, Whence: 0}
		err = syscall.FcntlFlock(f.Fd(), syscall.F_GETLK, &lock)
		_ = f.Close()
		if err != nil {
			known = false
		} else if lock.Type != syscall.F_UNLCK {
			return "active"
		}
	}
	if known {
		return "idle"
	}
	return "unknown"
}

func observeMaintenance(parent context.Context) *Maintenance {
	ctx, cancel := context.WithTimeout(parent, 2*time.Second)
	defer cancel()
	m := &Maintenance{ObservedAt: time.Now().UTC(), AptDailyTimer: "unknown", AptUpgradeTimer: "unknown",
		PeriodicUnattendedUpgrade: "unknown", SecurityUpdates: "unknown", ServiceRestarts: "unknown",
		AutomaticReboot: "unknown", Activity: "unknown", RebootRequired: "unknown"}
	output, _ := run(ctx, "systemctl", "show", "--no-pager", "-p", "Id", "-p", "LoadState", "-p", "ActiveState",
		"-p", "UnitFileState", "-p", "Environment", "-p", "EnvironmentFiles", aptDaily, aptUpgrade, aptUpgradeService)
	units := map[string]map[string]string{}
	if ctx.Err() == nil {
		for _, block := range strings.Split(output, "\n\n") {
			fields := assignments(block, "Id", "LoadState", "ActiveState", "UnitFileState", "Environment", "EnvironmentFiles")
			units[fields["Id"]] = fields
		}
	}
	m.AptDailyTimer, m.AptUpgradeTimer = timerState(units[aptDaily]), timerState(units[aptUpgrade])
	upgrade := units[aptUpgradeService]
	m.Activity = aptActivity(upgrade["ActiveState"] == "activating" || upgrade["ActiveState"] == "active")
	if info, err := os.Lstat("/run/reboot-required"); errors.Is(err, os.ErrNotExist) {
		m.RebootRequired = "false"
	} else if err == nil && info.Mode().IsRegular() && rootOwned(info, 0022) {
		m.RebootRequired = "true"
	}
	if output, err := run(ctx, "apt-config", "dump"); err == nil && !strings.Contains(upgrade["Environment"], "APT_CONFIG=") && upgrade["EnvironmentFiles"] == "" {
		config := parseAPTConfig(output)
		m.PeriodicUnattendedUpgrade = periodicSetting(config)
		m.SecurityUpdates = unattendedState(m.PeriodicUnattendedUpgrade, m.AptUpgradeTimer, tool("unattended-upgrade") != "")
		m.AutomaticReboot = toggle(setting(config, "Unattended-Upgrade::Automatic-Reboot"), false)
		mode, custom := needrestartConfig()
		m.CustomRestartPolicy = custom
		m.ServiceRestarts = restartPolicy(config, upgrade, mode)
		if m.ServiceRestarts != "unknown" && tool("needrestart") == "" {
			m.ServiceRestarts = "unavailable"
		}
	}
	return m
}

func (r *Report) maintenance(ctx context.Context) {
	m := observeMaintenance(ctx)
	r.Maintenance = m
	action := "Review the Event Maintenance section in the deployment runbook"
	switch m.SecurityUpdates {
	case "enabled":
		r.add("maintenance.unattended-upgrade", Warn, "Scheduled unattended updates can restart active services", action)
	case "paused":
		r.add("maintenance.unattended-upgrade", Pass, "The observed automatic upgrade schedule is paused", "")
	case "unavailable":
		r.add("maintenance.unattended-upgrade", NA, "Unattended upgrades are not installed", "")
	default:
		r.add("maintenance.unattended-upgrade", Unknown, "Effective automatic update scheduling could not be determined", action)
	}
	if m.Activity == "active" {
		r.add("maintenance.apt-active", Warn, "APT or dpkg is currently active", "Wait for the active transaction to finish")
	}
	if m.RebootRequired == "true" || m.AutomaticReboot == "true" && m.SecurityUpdates == "enabled" {
		r.add("maintenance.reboot", Warn, "System reboot is required or configured for unattended upgrades", action)
	}
}
