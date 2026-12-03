package ops

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

var units = []struct{ id, name, binary string }{
	{"nginx", "nginx.service", ""},
	{"fanout", "ws-fanout.service", installDir + "/bin/ws-fanout"},
	{"admin", "overseas-cache-admin.service", installDir + "/bin/overseas-admin"},
	{"config-helper", "overseas-cache-config.service", installDir + "/bin/config-helper"},
	{"config-socket", "overseas-cache-config.socket", ""},
	{"diagnostics", "overseas-cache-diagnostics.service", installDir + "/bin/overseas-ops"},
	{"recovery", "overseas-cache-recovery.service", ""},
}

func known(s string, options ...string) string {
	for _, option := range options {
		if s == option {
			return s
		}
	}
	return "unknown"
}

func (r *Report) collectServices(ctx context.Context) {
	args := []string{"--no-pager", "show", "-p", "Id", "-p", "LoadState", "-p", "ActiveState", "-p", "SubState", "-p", "Result", "-p", "MainPID", "-p", "NRestarts", "-p", "ExecMainExitTimestampMonotonic"}
	for _, u := range units {
		args = append(args, u.name)
	}
	out, _ := run(ctx, "systemctl", args...)
	records := make(map[string]map[string]string)
	if ctx.Err() == nil {
		for _, block := range strings.Split(out, "\n\n") {
			v := assignments(block, "Id", "LoadState", "ActiveState", "SubState", "Result", "MainPID", "NRestarts", "ExecMainExitTimestampMonotonic")
			if v["Id"] != "" {
				records[v["Id"]] = v
			}
		}
	}
	for _, u := range units {
		s := Service{ID: u.id, State: Unknown, Active: "unknown"}
		if v, ok := records[u.name]; ok {
			s.Load = known(v["LoadState"], "loaded", "not-found", "masked", "error")
			s.Sub = known(v["SubState"], "running", "exited", "dead", "failed", "listening", "auto-restart", "start", "start-pre")
			s.Active = known(v["ActiveState"], "active", "inactive", "failed", "activating", "deactivating", "reloading")
			s.Result = known(v["Result"], "success", "resources", "timeout", "exit-code", "signal", "core-dump", "watchdog", "start-limit-hit", "oom-kill", "dependency")
			if v["ExecMainExitTimestampMonotonic"] != "" && u.id == "recovery" && s.Result == "success" {
				exited, _ := strconv.ParseUint(v["ExecMainExitTimestampMonotonic"], 10, 64)
				s.Completed = exited > 0
			}
			switch {
			case s.Active == "failed":
				s.State = Fail
			case v["LoadState"] == "not-found":
				s.State = Warn
				if (r.Install != "v2" && u.id != "nginx") || u.id == "diagnostics" {
					s.State = NA
				}
			case s.Active == "active":
				s.State = Pass
			case s.Active == "inactive" && (u.id == "config-helper" || u.id == "recovery"):
				s.State = NA // socket-activated or transient oneshot
			case s.Active == "inactive" && r.Install != "v2" && u.id != "nginx":
				s.State = NA
			case s.Active == "inactive" || s.Active == "activating" || s.Active == "deactivating" || s.Active == "reloading":
				s.State = Warn
			}
			s.PID, _ = strconv.Atoi(v["MainPID"])
			if count, err := strconv.ParseUint(v["NRestarts"], 10, 64); err == nil {
				s.Restarts = &count
			}
			if s.PID > 0 {
				process(&s, u.binary)
			}
			if u.binary != "" {
				switch {
				case s.RunningMatchesDisk != nil && !*s.RunningMatchesDisk:
					s.ExecutableIdentity, s.State = Fail, Fail
				case s.RunningMatchesDisk != nil:
					s.ExecutableIdentity = Pass
				case s.Active == "active":
					s.ExecutableIdentity, s.State = Unknown, Warn
				}
			}
		}
		r.Services = append(r.Services, s)
		action := ""
		if s.State != Pass && s.State != NA {
			action = "Inspect this unit locally and follow the recovery runbook if a transaction is pending"
		}
		message := "Service state: " + s.Active
		if s.ExecutableIdentity == Unknown {
			message += ", executable identity could not be verified"
		}
		r.add("service."+u.id, s.State, message, action)
	}
}

func process(s *Service, binary string) {
	path := "/proc/" + strconv.Itoa(s.PID)
	// Read comm-independent PID generation fields before and after collecting.
	start, cpu := procStat(path)
	if start == "" {
		return
	}
	if raw, _, err := readRegular(path+"/status", 32<<10, false); err == nil {
		for _, line := range strings.Split(string(raw), "\n") {
			f := strings.Fields(line)
			if len(f) == 3 && f[0] == "VmRSS:" && f[2] == "kB" {
				if rss, err := strconv.ParseUint(f[1], 10, 64); err == nil {
					s.RSSKiB = &rss
				}
			}
		}
	}
	if entries, err := os.Open(path + "/fd"); err == nil {
		children, _ := entries.Readdirnames(8193)
		_ = entries.Close()
		if len(children) <= 8192 {
			size := len(children)
			s.FDs = &size
		}
	}
	if binary != "" {
		running, err := os.Stat(path + "/exe")
		installed, statErr := os.Lstat(binary)
		if err == nil && statErr == nil && installed.Mode().IsRegular() {
			match := os.SameFile(running, installed)
			s.RunningMatchesDisk = &match
		}
	}
	// Linux exposes process clock ticks using USER_HZ=100 on both supported ABIs.
	if cpu != nil {
		value := *cpu * 10
		s.CPUTimeMS = &value
	}
	if end, _ := procStat(path); start != end {
		s.RSSKiB, s.CPUTimeMS, s.FDs, s.RunningMatchesDisk = nil, nil, nil, nil
	}
}

func procStat(path string) (string, *uint64) {
	data, _, err := readRegular(path+"/stat", 4096, false)
	if err != nil {
		return "", nil
	}
	last := strings.LastIndex(string(data), ") ")
	if last == -1 {
		return "", nil
	}
	f := strings.Fields(string(data[last+2:]))
	if len(f) <= 19 || f[0] == "Z" || f[0] == "X" {
		return "", nil
	}
	u, ue := strconv.ParseUint(f[11], 10, 64)
	s, se := strconv.ParseUint(f[12], 10, 64)
	if ue != nil || se != nil {
		return f[19], nil
	}
	total := u + s
	return f[19], &total
}

func fanoutReport(raw []byte, mtime, now time.Time) (*Fanout, State) {
	var data struct {
		Version                                                            int
		GeneratedAt                                                        time.Time
		UptimeSeconds                                                      int64
		LocalClients, AcknowledgedClients, ActiveHubs, UpstreamConnections int
		Reconnects, SlowDisconnects, QueueOverflows                        uint64
		Groups                                                             []struct{ QueuedMessages uint64 }
	}
	if json.Unmarshal(raw, &data) != nil || (data.Version != 1 && data.Version != 2) || data.GeneratedAt.IsZero() ||
		data.UptimeSeconds < 0 || data.LocalClients < 0 || data.AcknowledgedClients < 0 || data.ActiveHubs < 0 || data.UpstreamConnections < 0 || len(data.Groups) > 128 {
		return nil, Unknown
	}
	if now.Sub(mtime) > 10*time.Second || now.Sub(data.GeneratedAt) > 10*time.Second || data.GeneratedAt.After(now.Add(2*time.Second)) {
		return nil, Warn
	}
	var queue uint64
	for _, g := range data.Groups {
		if g.QueuedMessages > 1<<32 {
			return nil, Unknown
		}
		queue += g.QueuedMessages
	}
	return &Fanout{data.GeneratedAt, data.UptimeSeconds, data.LocalClients, data.AcknowledgedClients,
		data.ActiveHubs, data.UpstreamConnections, data.Reconnects, data.SlowDisconnects, data.QueueOverflows, queue}, Pass
}

func (r *Report) collectFanout() {
	raw, mtime, err := readRegular("/run/ws-fanout/status.json", tmpLimit, false)
	if err != nil {
		r.add("fanout-status", Unknown, "Fanout status is unavailable", "Verify the service and status file permissions")
		return
	}
	data, state := fanoutReport(raw, mtime.ModTime(), r.At)
	r.Fanout = data
	switch state {
	case Warn:
		r.add("fanout-status", Warn, "Fanout status is stale", "Check the service before treating counters as current")
	case Pass:
		r.add("fanout-status", Pass, "Fanout counters are current", "")
	default:
		r.add("fanout-status", Unknown, "Fanout status has an unknown or invalid format", "Compare the running binary and release versions")
	}
}

func (r *Report) collectCache(ctx context.Context) {
	info, err := os.Lstat(cacheDir)
	if err != nil || !info.IsDir() {
		r.add("cache-volume", Unknown, "Managed cache directory is unavailable", "Verify the deployed cache path and permissions")
		return
	}
	vol, err := filesystem(cacheDir)
	if err != nil {
		r.add("cache-volume", Unknown, "Cache filesystem capacity is unavailable", "Verify the cache filesystem")
		return
	}
	r.Cache = &vol
	capacity := Pass
	if vol.Available < 64<<20 {
		capacity = Warn
	}
	r.add("cache-volume", capacity, "Capacity is measured on the filesystem containing the managed cache", "")
}

// cacheUsage is opt-in because a large directory tree may be expensive.
// Do not follow symlinks or cross to a different filesystem.
func cacheUsage(ctx context.Context) (*uint64, error) {
	var total uint64
	var count int
	info, err := os.Lstat(cacheDir)
	if err != nil || !info.IsDir() {
		return nil, errors.New("cache directory unavailable")
	}
	dev := info.Sys().(*syscall.Stat_t).Dev
	err = filepath.WalkDir(cacheDir, func(_ string, d os.DirEntry, err error) error {
		count++
		if err != nil {
			return err
		}
		if ctx.Err() != nil || count > 10000 {
			return errors.New("cache inspection exceeded budget")
		}
		f, err := d.Info()
		if err != nil {
			return err
		}
		s, ok := f.Sys().(*syscall.Stat_t)
		if !ok || s.Dev != dev {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if f.Mode().IsRegular() {
			total += uint64(s.Blocks) * 512
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &total, nil
}
