package ops

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestConsoleFileCacheHitAndInvalidation(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "status.json")
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	mtime := now.Add(-time.Second)

	writeConsoleJSON := func(target string, uptime uint64, rss uint64, configured bool, modTime time.Time) {
		t.Helper()
		used := uint64(4096)
		free := uint64(8192)
		obs := mtime
		report := ConsoleReport{
			Schema:             2,
			At:                 mtime,
			UptimeSeconds:      &uptime,
			RendererConfigured: &configured,
			Cache:              &Volume{Total: 16384, Available: 8192, Used: &used, Free: &free},
			Services:           []Service{{ID: "nginx", State: Pass, Active: "active", ObservedAt: &obs, RSSKiB: &rss}},
			Checks:             []Check{{ID: "recovery-gate", State: Pass, Message: "ok", ObservedAt: &obs}},
		}
		data, err := json.Marshal(report)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(target, data, 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(target, modTime, modTime); err != nil {
			t.Fatal(err)
		}
	}

	var cache consoleFileCache
	writeConsoleJSON(path, 100, 2048, true, mtime)
	first, err := readConsoleFile(path, false, &cache, now)
	if err != nil || first.UptimeSeconds == nil || *first.UptimeSeconds != 100 {
		t.Fatalf("initial readConsoleFile failed: %+v, %v", first, err)
	}
	// Mutating returned pointers and slices must not affect cached state.
	*first.UptimeSeconds = 9999
	*first.RendererConfigured = false
	*first.Cache.Used = 1
	*first.Services[0].RSSKiB = 1
	first.Services[0].ID = "corrupted"
	first.Checks[0].ID = "corrupted"

	second, err := readConsoleFile(path, false, &cache, now)
	if err != nil || *second.UptimeSeconds != 100 || !*second.RendererConfigured ||
		*second.Cache.Used != 4096 || *second.Services[0].RSSKiB != 2048 ||
		second.Services[0].ID != "nginx" || second.Checks[0].ID != "recovery-gate" {
		t.Fatalf("cache hit leaked caller mutation: %+v, %v", second, err)
	}

	// Modify file content with new mtime -> cache invalidation.
	writeConsoleJSON(path, 250, 3072, false, now.Add(-2*time.Second))
	third, err := readConsoleFile(path, false, &cache, now)
	if err != nil || *third.UptimeSeconds != 250 || *third.RendererConfigured {
		t.Fatalf("modification did not invalidate console cache: %+v, %v", third, err)
	}

	// Rename/replace with identical size and mtime -> inode check invalidates cache.
	sameTime := now.Add(-2 * time.Second)
	rotated := filepath.Join(dir, "status.rotated")
	writeConsoleJSON(rotated, 350, 3072, false, sameTime)
	if err := os.Rename(rotated, path); err != nil {
		t.Fatal(err)
	}
	fourth, err := readConsoleFile(path, false, &cache, now)
	if err != nil || *fourth.UptimeSeconds != 350 {
		t.Fatalf("inode rotation did not invalidate console cache: %+v, %v", fourth, err)
	}

	// Concurrent reads must be race-free.
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 10 {
				got, err := readConsoleFile(path, false, &cache, now)
				if err != nil || got.UptimeSeconds == nil || *got.UptimeSeconds != 350 {
					t.Errorf("concurrent read failed: %+v, %v", got, err)
				}
			}
		}()
	}
	wg.Wait()

	// Invalid JSON invalidates cache.
	if err := os.WriteFile(path, []byte("{not-json"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := readConsoleFile(path, false, &cache, now); err == nil || !cache.Empty() {
		t.Fatalf("invalid JSON should fail and invalidate cache, err=%v valid=%t", err, !cache.Empty())
	}

	// Missing file invalidates cache.
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if _, err := readConsoleFile(path, false, &cache, now); err == nil || !cache.Empty() {
		t.Fatalf("missing file should fail and invalidate cache, err=%v valid=%t", err, !cache.Empty())
	}

	// Disk-sourced Health and Management fields must be stripped before caching.
	payload := `{"schemaVersion":2,"health":{"state":"healthy"},"management":{"policy":"loopback"}}`
	if err := os.WriteFile(path, []byte(payload), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(path, mtime, mtime); err != nil {
		t.Fatal(err)
	}
	for i := range 2 {
		got, err := readConsoleFile(path, false, &cache, now)
		if err != nil || got.Health != nil || got.Management != nil {
			t.Fatalf("read %d leaked disk Health/Management: health=%+v management=%+v err=%v", i, got.Health, got.Management, err)
		}
	}

	// rootOnly=true rejects non-root-owned directory/file when running unprivileged.
	if os.Geteuid() != 0 {
		writeConsoleJSON(path, 500, 1024, true, mtime)
		if _, err := readConsoleFile(path, true, &cache, now); err == nil {
			t.Fatal("rootOnly=true accepted non-root temp directory/file")
		}
	}
}

func TestBuildIdentityCacheHitAndInvalidation(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "build.json")
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	mtime := now.Add(-time.Second)

	writeBuild := func(target, version, commitChar string, modTime time.Time) {
		t.Helper()
		payload := map[string]string{
			"version": version,
			"commit":  strings.Repeat(commitChar, 40),
			"tree":    strings.Repeat("b", 40),
		}
		data, err := json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(target, data, 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(target, modTime, modTime); err != nil {
			t.Fatal(err)
		}
	}

	var cache buildIdentityCache
	writeBuild(path, "v2.0.0-rc.5", "1", mtime)
	v, cm, tr := readBuildIdentityFile(path, false, &cache, now)
	if v != "v2.0.0-rc.5" || cm != strings.Repeat("1", 40) || tr != strings.Repeat("b", 40) {
		t.Fatalf("unexpected initial build identity: %q %q %q", v, cm, tr)
	}

	// Cache hit with unchanged file.
	v, cm, _ = readBuildIdentityFile(path, false, &cache, now)
	if v != "v2.0.0-rc.5" || cm != strings.Repeat("1", 40) {
		t.Fatalf("unexpected cached build identity: %q %q", v, cm)
	}

	// Modification invalidates cache.
	writeBuild(path, "v2.0.0-rc.6", "2", now.Add(-2*time.Second))
	v, cm, _ = readBuildIdentityFile(path, false, &cache, now)
	if v != "v2.0.0-rc.6" || cm != strings.Repeat("2", 40) {
		t.Fatalf("modification did not invalidate build cache: %q %q", v, cm)
	}

	// Rename/replace with identical size and mtime invalidates cache via os.SameFile.
	sameTime := now.Add(-2 * time.Second)
	rotated := filepath.Join(dir, "build.rotated")
	writeBuild(rotated, "v2.0.0-rc.7", "3", sameTime)
	if err := os.Rename(rotated, path); err != nil {
		t.Fatal(err)
	}
	v, cm, _ = readBuildIdentityFile(path, false, &cache, now)
	if v != "v2.0.0-rc.7" || cm != strings.Repeat("3", 40) {
		t.Fatalf("rotation did not invalidate build cache: %q %q", v, cm)
	}

	// Concurrent reads must be race-free.
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 10 {
				gotV, gotC, _ := readBuildIdentityFile(path, false, &cache, now)
				if gotV != "v2.0.0-rc.7" || gotC != strings.Repeat("3", 40) {
					t.Errorf("concurrent build read failed: %q %q", gotV, gotC)
				}
			}
		}()
	}
	wg.Wait()

	// Missing file invalidates cache.
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if gotV, _, _ := readBuildIdentityFile(path, false, &cache, now); gotV != "" || !cache.Empty() {
		t.Fatalf("missing build.json should return empty and invalidate cache: %q valid=%t", gotV, !cache.Empty())
	}

	// rootOnly=true rejects non-root-owned temp file when running unprivileged.
	if os.Geteuid() != 0 {
		writeBuild(path, "v2.0.0-rc.8", "4", mtime)
		if gotV, _, _ := readBuildIdentityFile(path, true, &cache, now); gotV != "" {
			t.Fatalf("rootOnly=true accepted non-root temp file: %q", gotV)
		}
	}
}
