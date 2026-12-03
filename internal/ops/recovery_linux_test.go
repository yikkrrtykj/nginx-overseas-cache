package ops

import (
	"fmt"
	"testing"
	"time"
)

func TestRecoveryRecordScope(t *testing.T) {
	now := healthTestTime
	checks := []Check{{ID: "pending-install", State: Fail}}
	for _, tt := range []struct {
		boot, phase, transaction string
		age                      time.Duration
		reject, current          bool
	}{
		{"boot", "waiting-dns", "before.a", 0, false, true},
		{"boot", "snapshot-invalid", "before.a", time.Second, false, true},
		{"boot", "waiting-dns", "before.b", time.Second, false, false},
		{"boot", "recovered", "before.a", time.Second, false, false},
		{"boot", "starting", "before.a", 61 * time.Second, false, false},
		{"boot", "starting", "before.a", 16 * time.Minute, true, false},
		{"boot", "starting", "before.a", -3 * time.Second, true, false},
		{"old", "starting", "before.a", time.Second, true, false},
		{"boot", "untrusted", "before.a", time.Second, true, false},
	} {
		record := fmt.Sprintf("1 %s %d %s %s\n", tt.boot, now.Add(-tt.age).Unix(), tt.phase, tt.transaction)
		got := recoveryObservation(record, "boot", "before.a", now, checks)
		if (got == nil) != tt.reject || got != nil && got.Current != tt.current {
			t.Fatalf("%+v: %+v", tt, got)
		}
	}
	match := false
	previous := Service{RunningMatchesDisk: &match}
	next := preserveMismatch(Service{Active: "active"}, previous)
	if next.RunningMatchesDisk == nil || *next.RunningMatchesDisk || !next.ImageRetained {
		t.Fatalf("mismatch lost: %+v", next)
	}
	matchNow := true
	next = preserveMismatch(Service{Active: "active", RunningMatchesDisk: &matchNow}, previous)
	if !*next.RunningMatchesDisk || next.ImageRetained {
		t.Fatalf("verified new evidence suppressed: %+v", next)
	}
}
