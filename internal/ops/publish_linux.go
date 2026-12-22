package ops

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/yikkrrtykj/nginx-overseas-cache/internal/configstore"
)

const fastInterval = 5 * time.Second
const expiry = 20 * time.Second

type consoleFileCache struct {
	mu     sync.Mutex
	valid  bool
	path   string
	info   os.FileInfo
	report ConsoleReport
}

var consoleSnapshotCache consoleFileCache

func (c *consoleFileCache) invalidate() {
	c.mu.Lock()
	c.valid = false
	c.info = nil
	c.path = ""
	c.report = ConsoleReport{}
	c.mu.Unlock()
}

func clonePtr[T any](p *T) *T {
	if p == nil {
		return nil
	}
	v := *p
	return &v
}

func cloneConsoleReport(r ConsoleReport) ConsoleReport {
	out := r
	out.AgeMS = clonePtr(r.AgeMS)
	out.CacheAt = clonePtr(r.CacheAt)
	out.UptimeSeconds = clonePtr(r.UptimeSeconds)
	out.RendererConfigured = clonePtr(r.RendererConfigured)
	out.Recovery = clonePtr(r.Recovery)
	out.Maintenance = clonePtr(r.Maintenance)
	if r.Cache != nil {
		cache := *r.Cache
		cache.Used = clonePtr(r.Cache.Used)
		cache.Free = clonePtr(r.Cache.Free)
		out.Cache = &cache
	}
	if r.Services != nil {
		out.Services = slices.Clone(r.Services)
		for i := range out.Services {
			out.Services[i].ObservedAt = clonePtr(out.Services[i].ObservedAt)
			out.Services[i].RSSKiB = clonePtr(out.Services[i].RSSKiB)
			out.Services[i].CPUTimeMS = clonePtr(out.Services[i].CPUTimeMS)
			out.Services[i].Restarts = clonePtr(out.Services[i].Restarts)
			out.Services[i].FDs = clonePtr(out.Services[i].FDs)
			out.Services[i].RunningMatchesDisk = clonePtr(out.Services[i].RunningMatchesDisk)
			out.Services[i].ImageObservedAt = clonePtr(out.Services[i].ImageObservedAt)
		}
	}
	if r.Checks != nil {
		out.Checks = slices.Clone(r.Checks)
		for i := range out.Checks {
			out.Checks[i].ObservedAt = clonePtr(out.Checks[i].ObservedAt)
		}
	}
	return out
}

func readConsoleFile(path string, rootOnly bool, cache *consoleFileCache, now time.Time) (ConsoleReport, error) {
	if rootOnly {
		if err := trustedDir(filepath.Dir(path)); err != nil {
			cache.invalidate()
			return ConsoleReport{}, err
		}
	}
	info, err := os.Lstat(path)
	if err != nil {
		cache.invalidate()
		return ConsoleReport{}, err
	}
	metaOK := info.Mode().IsRegular() && info.Size() <= 24<<10 && (!rootOnly || rootOwned(info, 0022))
	if metaOK {
		cache.mu.Lock()
		if cache.valid && cache.path == path && os.SameFile(cache.info, info) &&
			cache.info.Size() == info.Size() && cache.info.ModTime().Equal(info.ModTime()) &&
			now.Sub(info.ModTime()) > 50*time.Millisecond {
			cloned := cloneConsoleReport(cache.report)
			cache.mu.Unlock()
			return cloned, nil
		}
		cache.mu.Unlock()
	}
	f, openedInfo, err := openRegular(path, 24<<10, rootOnly)
	if err != nil {
		cache.invalidate()
		return ConsoleReport{}, err
	}
	defer f.Close()
	var report ConsoleReport
	decoder := json.NewDecoder(io.LimitReader(f, 24<<10))
	if err := decoder.Decode(&report); err != nil || decoder.Decode(new(any)) != io.EOF || report.Schema != 2 {
		cache.invalidate()
		return ConsoleReport{}, errors.New("invalid diagnostics snapshot")
	}
	cache.mu.Lock()
	cache.valid = true
	cache.path = path
	cache.info = openedInfo
	cache.report = cloneConsoleReport(report)
	cache.mu.Unlock()
	return report, nil
}

func ReadConsole() (ConsoleReport, error) {
	return readConsoleFile(consolePath, true, &consoleSnapshotCache, time.Now())
}

// ConsoleView adds a server-clock verdict and independent build information.
func ConsoleView(now, adminStarted time.Time, architecture string) ConsoleReport {
	report, err := readConsoleFile(consolePath, true, &consoleSnapshotCache, now)
	if err != nil {
		report = ConsoleReport{Schema: 2, Freshness: "UNKNOWN"}
		if errors.Is(err, os.ErrNotExist) {
			report.Freshness = "UNAVAILABLE"
			if now.Sub(adminStarted) < expiry {
				report.Freshness = "COLLECTING"
			}
		}
	} else {
		report.classify(now)
	}
	version, commit, _ := readBuildIdentityFile(installDir+"/build.json", true, &buildMetaCache, now)
	report.Architecture, report.InstalledVersion, report.InstalledCommit = architecture, version, commit
	report.ServerTime = now.UTC()
	return report
}

func (report *ConsoleReport) classify(now time.Time) {
	report.Freshness = "UNKNOWN"
	if report.At.IsZero() {
		return
	}
	age := now.Sub(report.At)
	ms := age.Milliseconds()
	report.AgeMS = &ms
	switch {
	case age < -2*time.Second:
		return
	case age > expiry:
		report.Freshness = "STALE"
		return
	}
	report.Freshness = "FRESH"
	for _, check := range report.Checks {
		if check.State == Fail && !check.SampleFailed {
			report.Freshness = "FAIL"
		}
	}
	for _, service := range report.Services {
		if service.State == Fail && !service.SampleFailed {
			report.Freshness = "FAIL"
		}
	}
}

func mergeChecks(old []Check, next []Check, now time.Time) []Check {
	for _, current := range next {
		index := len(old)
		for i, previous := range old {
			if current.ID == previous.ID {
				index = i
				break
			}
		}
		if current.State != Unknown {
			current.ObservedAt = &now
		}
		if index == len(old) {
			old = append(old, current)
			continue
		}
		if current.State == Unknown && old[index].ObservedAt != nil {
			old[index].SampleFailed = true
		} else {
			old[index] = current
		}
	}
	return old
}

func (report *ConsoleReport) fast(ctx context.Context) {
	sample := Report{Install: "v2"}
	now := time.Now().UTC()
	sample.pendingTransactions()
	report.RendererConfigured = nil
	if data, _, err := readRegular(concreteSettings, 16<<10, true); err == nil {
		if configured, err := configstore.RendererConfigured(data); err == nil {
			report.RendererConfigured = &configured
		}
	}
	report.Recovery = readRecoveryObservation(now, sample.Checks)
	sample.collectCache(ctx)
	if sample.Cache != nil {
		report.Cache, report.CacheAt, report.CacheFailed = sample.Cache, &now, false
	} else {
		report.CacheFailed = true
	}
	if data, _, err := readRegular("/proc/uptime", 1024, false); err == nil {
		for i, b := range data {
			if b != '.' {
				continue
			}
			if seconds, err := strconv.ParseUint(string(data[:i]), 10, 64); err == nil {
				report.UptimeSeconds = &seconds
			}
			break
		}
	}
	report.Checks = mergeChecks(report.Checks, sample.Checks, now)

	bounded, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	sample.Checks = nil
	sample.collectServices(bounded)
	valid := sample.Cache != nil
	for _, current := range sample.Services {
		index := len(report.Services)
		for i, prev := range report.Services {
			if prev.ID == current.ID {
				index = i
				break
			}
		}
		if current.State != Unknown {
			current.ObservedAt = &now
			valid = true
		}
		switch {
		case index == len(report.Services):
			report.Services = append(report.Services, current)
		case current.State == Unknown && report.Services[index].ObservedAt != nil:
			report.Services[index].SampleFailed = true
		default:
			current = preserveMismatch(current, report.Services[index])
			report.Services[index] = current
		}
	}
	if valid {
		report.At = now
	}
}

func preserveMismatch(next, previous Service) Service {
	if next.Active == "active" && next.RunningMatchesDisk == nil &&
		previous.RunningMatchesDisk != nil && !*previous.RunningMatchesDisk {
		next.RunningMatchesDisk, next.ExecutableIdentity, next.ImageRetained = previous.RunningMatchesDisk, Fail, true
		next.ImageObservedAt = imageObservationTime(previous)
	}
	return next
}

func smallSnapshot(ctx context.Context) bool {
	name, err := os.Readlink(stateDir + "/original")
	if err != nil || !snapshotName.MatchString(name) {
		return false
	}
	dir := filepath.Join(stateDir, name)
	if trustedDir(dir) != nil {
		return false
	}
	var total int64
	count := 0
	err = filepath.WalkDir(dir, func(_ string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		count++
		if ctx.Err() != nil || count > 4096 {
			return errors.New("snapshot walk exceeded inspection budget")
		}
		if entry.Type().IsRegular() {
			info, err := entry.Info()
			if err != nil {
				return err
			}
			total += info.Size()
			if total > 32<<20 {
				return errors.New("snapshot exceeds automatic verification size")
			}
		}
		return nil
	})
	return err == nil
}

type slowSample struct {
	checks      []Check
	maintenance *Maintenance
}

func slowChecks(ctx context.Context, output chan<- slowSample) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		report := Report{Install: "v2"}
		bounded, cancel := context.WithTimeout(ctx, 4*time.Second)
		report.gate(bounded)
		cancel()
		bounded, cancel = context.WithTimeout(ctx, 4*time.Second)
		report.snapshots(bounded, smallSnapshot(bounded))
		cancel()
		maintenance := observeMaintenance(ctx)
		select {
		case output <- slowSample{checks: report.Checks, maintenance: maintenance}:
		case <-ctx.Done():
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// PublishConsole is a service entry point with fixed local, read-only inputs.
func PublishConsole(ctx context.Context) error {
	if err := trustedDir(filepath.Dir(consolePath)); err != nil {
		return err
	}
	report, err := ReadConsole()
	if err != nil {
		report = ConsoleReport{Schema: 2}
	}
	ticker := time.NewTicker(fastInterval)
	defer ticker.Stop()
	slow := make(chan slowSample, 1)
	go slowChecks(ctx, slow)
	report.fast(ctx)
	for {
		if err := writeConsole(consolePath, report); err != nil {
			log.Printf("publish diagnostic sample: %v", err)
		}
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
			report.fast(ctx)
		case sample := <-slow:
			report.Checks = mergeChecks(report.Checks, sample.checks, time.Now().UTC())
			report.Maintenance = sample.maintenance
		}
	}
}

func writeConsole(path string, report ConsoleReport) error {
	dir := filepath.Dir(path)
	f, err := os.CreateTemp(dir, ".status-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	data, err := json.Marshal(report)
	if err != nil {
		return err
	}
	if len(data) > 24<<10 {
		return errors.New("diagnostics snapshot exceeds size limit")
	}
	if _, err := f.Write(data); err != nil {
		return err
	}
	// The service's primary group is overseas-admin, and the file is root-owned.
	if err := f.Chmod(0640); err != nil {
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}
