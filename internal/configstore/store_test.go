package configstore

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func testStore(t *testing.T) *Store {
	t.Helper()
	root := t.TempDir()
	s := &Store{UpstreamPath: filepath.Join(root, "proxy-cache.conf"), SettingsPath: filepath.Join(root, "settings.conf"), BackupRoot: root, LockPath: filepath.Join(root, "lock"),
		Validate: func(context.Context) error { return nil }, Reload: func(context.Context) error { return nil }}
	config, err := os.ReadFile("../../nginx/conf.d/proxy-cache.conf")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(s.UpstreamPath, config, 0644); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(s.SettingsPath, RenderSettings("before", "account", "fixture-token-old"), 0600); err != nil {
		t.Fatal(err)
	}
	return s
}
func draft() Changes {
	return Changes{OriginHost: "origin.example", CDNHost: "cdn.example", ChannelID: "after", AccountID: "account"}
}

func TestPrepareFailureDoesNotPublishAConfigurationTransaction(t *testing.T) {
	s := testStore(t)
	want := errors.New("committed service failed to start")
	s.Prepare = func(context.Context, func() error) error {
		if _, err := os.Stat(filepath.Join(s.BackupRoot, "pending")); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("start acquired the recovery gate after a pending marker: %v", err)
		}
		return want
	}
	if result, err := s.Apply(t.Context(), draft()); !errors.Is(err, want) || result.Backup != "" || result.Changed {
		t.Fatalf("apply = %+v, %v", result, err)
	}
	if result, err := s.Get(t.Context()); err != nil || result.Config.ChannelID != "before" {
		t.Fatalf("original configuration = %+v, %v", result, err)
	}
}
func TestApplyRetainsTokenAndExplicitRollback(t *testing.T) {
	s := testStore(t)
	before, err := s.Get(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	after, err := s.Apply(t.Context(), draft())
	if err != nil || !after.Changed || !after.Config.TokenPresent {
		t.Fatalf("apply: %+v %v", after, err)
	}
	data, _ := os.ReadFile(s.SettingsPath)
	if !strings.Contains(string(data), "fixture-token-old") {
		t.Fatal("blank token was not preserved")
	}
	actual, err := s.Get(t.Context())
	if err != nil || actual.Config != after.Config {
		t.Fatalf("config mismatch: %+v %v", actual, err)
	}
	if _, err := s.Rollback(t.Context(), "../../escape"); err == nil {
		t.Fatal("path escape accepted")
	}
	if result, err := s.Rollback(t.Context(), after.Backup); err != nil || result.Config != before.Config {
		t.Fatalf("rollback %+v %v", result, err)
	}
}
func TestReloadFailureAndCrashRecovery(t *testing.T) {
	s := testStore(t)
	before, err := s.getState()
	if err != nil {
		t.Fatal(err)
	}
	failures := 0
	s.Reload = func(context.Context) error {
		failures++
		if failures <= 2 {
			return errors.New("injected reload failure")
		}
		return nil
	}
	result, err := s.Apply(t.Context(), draft())
	if !errors.Is(err, ErrRecoveryFailed) || result.Backup == "" {
		t.Fatalf("missing recovery journal: %v", err)
	}
	configJournal := filepath.Join(s.BackupRoot, "pending")
	if _, err := os.Stat(configJournal); err != nil {
		t.Fatal(err)
	}
	s.InstallationJournalPath = filepath.Join(s.BackupRoot, "pending-install")
	if err := os.WriteFile(s.InstallationJournalPath, []byte("fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := s.Recover(t.Context()); !errors.Is(err, ErrInstallationPending) {
		t.Fatalf("configuration replay started during installation recovery: %v", err)
	}
	if _, err := s.Apply(t.Context(), draft()); !errors.Is(err, ErrInstallationPending) {
		t.Fatalf("configuration write admitted during installation recovery: %v", err)
	}
	if _, err := os.Stat(configJournal); err != nil || failures != 2 {
		t.Fatalf("installation gate touched pending configuration recovery: %v, reloads=%d", err, failures)
	}
	if err := os.Remove(s.InstallationJournalPath); err != nil {
		t.Fatal(err)
	}
	if err := s.Recover(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(s.BackupRoot, "pending")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("pending marker remains")
	}
	after, err := s.getState()
	if err != nil || string(before.upstream) != string(after.upstream) || string(before.settings) != string(after.settings) {
		t.Fatal("old files were not restored")
	}
	s.Validate = func(context.Context) error {
		failures++
		if failures == 4 {
			return errors.New("injected nginx -t failure")
		}
		return nil
	}
	if _, err := s.Apply(t.Context(), draft()); !errors.Is(err, ErrRecovered) {
		t.Fatalf("expected verified recovery, got %v", err)
	}
}

func TestFailedApplyRestoresStoppedNginx(t *testing.T) {
	for _, failure := range []string{"start", "validate", "reload"} {
		t.Run(failure, func(t *testing.T) {
			s := testStore(t)
			s.BootID = "abcd0000-0010-0020-0030-000000000040"
			running, starts, stops := false, 0, 0
			s.Prepare = func(_ context.Context, recordStart func() error) error {
				if err := recordStart(); err != nil {
					return err
				}
				path := filepath.Join(s.BackupRoot, "pending-start")
				if _, err := os.Stat(path); err != nil {
					t.Fatalf("missing durable start intent: %v", err)
				}
				running = true
				starts++
				if failure == "start" {
					return errors.New("start confirmation lost")
				}
				return nil
			}
			s.StopPrepared = func(context.Context) error {
				stops++
				running = false
				return nil
			}
			s.Validate = func(context.Context) error {
				files, err := s.getState()
				if err != nil {
					return err
				}
				if failure == "validate" && strings.Contains(string(files.settings), "after") {
					return errors.New("candidate invalid")
				}
				return nil
			}
			s.Reload = func(context.Context) error {
				if failure != "reload" || !running {
					t.Fatal("rollback must not reload a stopped unit")
				}
				return errors.New("reload failed")
			}
			if _, err := s.Apply(t.Context(), draft()); err == nil {
				t.Fatal("apply unexpectedly succeeded")
			}
			original, err := s.Get(t.Context())
			if err != nil || original.Config.ChannelID != "before" || running || starts != 1 || stops != 1 {
				t.Fatalf("configuration=%+v err=%v running=%v starts=%d stops=%d", original, err, running, starts, stops)
			}
			for _, name := range []string{"pending", "pending-start"} {
				if _, err := os.Stat(filepath.Join(s.BackupRoot, name)); !errors.Is(err, os.ErrNotExist) {
					t.Fatalf("%s remains: %v", name, err)
				}
			}
		})
	}
}

func TestRecoverRetriesOnlyUnresolvedValidation(t *testing.T) {
	s := testStore(t)
	failure := ErrUpstreamDNS
	s.Validate = func(context.Context) error { return failure }
	if _, err := s.Apply(t.Context(), draft()); !errors.Is(err, ErrRecoveryFailed) {
		t.Fatalf("transaction should be retained: %v", err)
	}
	for _, cause := range []error{ErrUpstreamDNS, ErrNginxCheckTime, errors.New("invalid configuration")} {
		failure = cause
		err := s.Recover(t.Context())
		wantRetry := cause == ErrUpstreamDNS || cause == ErrNginxCheckTime
		if !errors.Is(err, ErrRecoveryFailed) || errors.Is(err, cause) != wantRetry {
			t.Fatalf("recover using %v returned %v", cause, err)
		}
	}
	failure = nil
	if err := s.Recover(t.Context()); err != nil {
		t.Fatal(err)
	}
}

func TestRecoverInterruptedStartRetainsIntentUntilStopped(t *testing.T) {
	s := testStore(t)
	s.BootID = "abcd0000-0010-0020-0030-000000000040"
	const id = "admin-20260101T000000Z-interrupted"
	before, err := s.getState()
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(s.BackupRoot, id)
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for name, contents := range map[string][]byte{
		"proxy-cache.conf":    before.upstream,
		"settings.conf":       before.settings,
		"nginx-start-boot-id": []byte(s.BootID),
	} {
		if err := os.WriteFile(filepath.Join(dir, name), contents, 0600); err != nil {
			t.Fatal(err)
		}
	}
	marker := filepath.Join(s.BackupRoot, "pending-start")
	if err := os.WriteFile(marker, []byte(id), 0600); err != nil {
		t.Fatal(err)
	}
	stops := 0
	s.StopPrepared = func(context.Context) error {
		stops++
		got, err := os.ReadFile(marker)
		if err != nil || string(got) != id {
			t.Fatalf("intent was removed before confirming stop: %q %v", got, err)
		}
		if stops == 1 {
			return errors.New("systemd refused the stop job")
		}
		return nil
	}
	if err := s.Recover(t.Context()); !errors.Is(err, ErrRecoveryFailed) {
		t.Fatalf("refused stop reported as %v", err)
	}
	if err := s.Recover(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(marker); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("record should be removed only after a successful stop: %v", err)
	}
	if err := s.Recover(t.Context()); err != nil || stops != 2 {
		t.Fatalf("completed recovery repeated: stop attempts=%d err=%v", stops, err)
	}
	restored, err := s.getState()
	if err != nil || string(restored.upstream) != string(before.upstream) || string(restored.settings) != string(before.settings) {
		t.Fatal("start-only recovery changed the committed configuration")
	}
}
