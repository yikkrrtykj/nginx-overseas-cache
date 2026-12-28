package admin

import (
	"testing"
	"time"

	"github.com/yikkrrtykj/nginx-overseas-cache/internal/fanout"
)

func TestConnectionQualityRequiresCurrentGrowth(t *testing.T) {
	var tracker qualityTracker
	now := time.Now().UTC()
	s := status{Available: true, State: "healthy", Status: fanout.Status{
		Version: 2, GeneratedAt: now, UptimeSeconds: 90, LocalClients: 1, Reconnects: 50,
	}}
	if q := tracker.observe(s, now); q.AlertCode != "" || len(q.RecentGrowth) != 0 {
		t.Fatalf("initial historic counters: %+v", q)
	}
	s.GeneratedAt, s.UptimeSeconds = now.Add(3*time.Second), 93
	s.SlowDisconnects++
	if q := tracker.observe(s, s.GeneratedAt); q.AlertCode != "connections-growing" ||
		len(q.RecentGrowth) != 1 || q.RecentGrowth[0] != "slowDisconnects" {
		t.Fatalf("recent growth: %+v", q)
	}
	if q := tracker.observe(s, s.GeneratedAt.Add(16*time.Second)); q.AlertCode != "" {
		t.Fatalf("historic growth: %+v", q)
	}
	s.GeneratedAt, s.UptimeSeconds, s.Reconnects = now.Add(6*time.Second), 1, 0
	if q := tracker.observe(s, s.GeneratedAt); q.AlertCode != "" {
		t.Fatalf("process reset: %+v", q)
	}
	s.State = "degraded"
	if q := tracker.observe(s, s.GeneratedAt); q.AlertCode != "upstream-degraded" {
		t.Fatalf("degraded active link: %+v", q)
	}
	s.LocalClients = 0
	if q := tracker.observe(s, s.GeneratedAt); q.Link != "idle" || q.AlertCode != "" {
		t.Fatalf("idle: %+v", q)
	}
	s.Available = false
	if q := tracker.observe(s, s.GeneratedAt); q.Link != "unknown" || q.AlertCode != "" {
		t.Fatalf("stale/unavailable: %+v", q)
	}
}

func TestConnectionQualityRecoversAfterBackwardClockJump(t *testing.T) {
	var tracker qualityTracker
	base := time.Date(2026, 12, 22, 12, 10, 0, 0, time.UTC)
	s := status{Available: true, State: "healthy", Status: fanout.Status{
		Version: 2, GeneratedAt: base, UptimeSeconds: 100, LocalClients: 1,
	}}
	if q := tracker.observe(s, base); q.AlertCode != "" {
		t.Fatalf("unexpected initial alert: %+v", q)
	}
	// Real counter increase raises connections-growing.
	at := base.Add(3 * time.Second)
	s.GeneratedAt, s.UptimeSeconds, s.Reconnects = at, 103, 1
	if q := tracker.observe(s, at); q.AlertCode != "connections-growing" ||
		len(q.RecentGrowth) != 1 || q.RecentGrowth[0] != "reconnects" {
		t.Fatalf("expected reconnects growth alert: %+v", q)
	}
	// Stepping wall time backward without changing GeneratedAt must not latch the alert.
	if q := tracker.observe(s, at.Add(-10*time.Second)); q.AlertCode != "" || len(q.RecentGrowth) != 0 {
		t.Fatalf("negative age latched alert: %+v", q)
	}
	// Stepping GeneratedAt backward by 10 minutes resets growth and re-baselines.
	rolled := at.Add(-10 * time.Minute)
	s.GeneratedAt, s.UptimeSeconds = rolled, 106
	if q := tracker.observe(s, rolled); q.AlertCode != "" || len(q.RecentGrowth) != 0 {
		t.Fatalf("backward clock jump latched alert: %+v", q)
	}
	// Subsequent growth after rollback must still be detected normally.
	after := rolled.Add(3 * time.Second)
	s.GeneratedAt, s.UptimeSeconds, s.Reconnects = after, 109, 2
	if q := tracker.observe(s, after); q.AlertCode != "connections-growing" ||
		len(q.RecentGrowth) != 1 || q.RecentGrowth[0] != "reconnects" {
		t.Fatalf("tracker stayed frozen after clock rollback: %+v", q)
	}
}
