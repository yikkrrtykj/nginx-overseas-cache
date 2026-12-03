package ops

import (
	"slices"
	"testing"
	"time"
)

var healthTestTime = time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)

func healthFixture() ConsoleReport {
	now := healthTestTime
	r := ConsoleReport{At: now, ServerTime: now, CacheAt: &now, InstalledVersion: "v2.0.0-rc.4",
		Cache: &Volume{Total: 1 << 30, Available: 1 << 29}}
	for _, id := range []string{"nginx", "fanout", "admin", "diagnostics", "config-socket", "config-helper", "recovery"} {
		s := Service{ID: id, Active: "active", Load: "loaded", ObservedAt: &now}
		if id == "config-helper" || id == "recovery" {
			s.Active, s.Result = "inactive", "success"
		}
		r.Services = append(r.Services, s)
	}
	for _, id := range []string{"pending-install", "pending-config", "recovery-gate", "original-snapshot"} {
		r.Checks = append(r.Checks, Check{ID: id, State: Pass, ObservedAt: &now})
	}
	return r
}

func requireAlert(t *testing.T, result Health, id string, level Severity) {
	t.Helper()
	if !slices.ContainsFunc(result.Alerts, func(alert Alert) bool { return alert.ID == id && alert.Severity == level }) {
		t.Fatalf("want %s %s, got %+v", level, id, result.Alerts)
	}
}

func TestHealthNormalStandbyAndSampleThresholds(t *testing.T) {
	for _, tt := range []struct {
		age      time.Duration
		want     Severity
		evidence string
	}{
		{0, Healthy, "current"},
		{30 * time.Second, Healthy, "current"},
		{30*time.Second + time.Millisecond, Warning, "aging"},
		{60 * time.Second, Warning, "aging"},
		{60*time.Second + time.Millisecond, Error, "expired"},
	} {
		r := healthFixture()
		r.ServerTime = r.At.Add(tt.age)
		h := AssessHealth(r, time.Time{}, nil)
		if h.State != tt.want || h.Sample.State != tt.evidence ||
			h.Services[4].Lifecycle != "listening" || h.Services[5].Lifecycle != "standby" ||
			h.Services[6].Lifecycle != "standby" || h.Checks[2].Evidence.State != "current" {
			t.Fatalf("age %v: %+v", tt.age, h)
		}
	}
	for _, at := range []time.Time{time.Time{}, healthTestTime.Add(3 * time.Second)} {
		result := AssessHealth(ConsoleReport{At: at, ServerTime: healthTestTime}, healthTestTime, nil)
		if result.State != Indeterminate || result.Phase != "collecting" || len(result.Alerts) != 0 {
			t.Fatalf("initializing: %+v", result)
		}
	}
	r := healthFixture()
	old := healthTestTime.Add(-61 * time.Second)
	r.Services[1].ObservedAt = &old
	result := AssessHealth(r, time.Time{}, nil)
	requireAlert(t, result, "fanout.sample-expired", Error)
	if result.Sample.State != "current" {
		t.Fatal("one expired field contaminated the sample time")
	}
	r = healthFixture()
	old = healthTestTime.Add(-125 * time.Second)
	r.Checks[2].ObservedAt = &old
	if result = AssessHealth(r, time.Time{}, nil); result.State != Healthy {
		t.Fatal(result.Alerts)
	}
	old = old.Add(-time.Millisecond)
	requireAlert(t, AssessHealth(r, time.Time{}, nil), "recovery-gate.sample-aging", Warning)
}

func TestHealthServicesVersionsAndTransactions(t *testing.T) {
	for _, index := range []int{0, 1, 2, 3, 4, 5, 6} {
		r := healthFixture()
		r.Services[index].Active = "failed"
		requireAlert(t, AssessHealth(r, time.Time{}, nil), r.Services[index].ID+".service-unavailable", Error)
	}
	r := healthFixture()
	r.Services[0].Active = "inactive"
	requireAlert(t, AssessHealth(r, time.Time{}, nil), "nginx.service-unavailable", Error)
	r.Services[0].Active, r.Services[0].Sub = "activating", "auto-restart"
	result := AssessHealth(r, time.Time{}, nil)
	requireAlert(t, result, "nginx.service-unavailable", Error)
	if result.Phase != "recovering" || result.Services[0].Lifecycle != "recovering" {
		t.Fatal(result)
	}

	r = healthFixture()
	matches := false
	r.Services[1].SampleFailed, r.Services[1].RunningMatchesDisk = true, &matches
	result = AssessHealth(r, time.Time{}, nil)
	requireAlert(t, result, "fanout.version-mismatch", Error)
	if s := result.Services[1]; s.Evidence.State != "retained" || !s.VersionRetained ||
		result.Services[2].Version != "unverified" || result.Services[5].Version != "not-applicable" {
		t.Fatal(result.Services)
	}
	r.Services[1].SampleFailed, matches = false, true
	if result = AssessHealth(r, time.Time{}, nil); result.State != Healthy || result.Services[1].Version != "verified" {
		t.Fatal(result)
	}

	for index, state := range []State{Fail, Fail, Warn, NA} {
		r := healthFixture()
		r.Checks[index].State = state
		requireAlert(t, AssessHealth(r, time.Time{}, nil), r.Checks[index].ID+".check-failed", Error)
	}
	r.Checks[3].State = Fail
	r.Checks[3].SampleFailed = true
	requireAlert(t, AssessHealth(r, time.Time{}, nil), "original-snapshot.check-failed", Error)
}

func TestHealthCacheAndLiveManagement(t *testing.T) {
	const mib = 1 << 20
	for _, tt := range []struct {
		total, available uint64
		want             Severity
	}{
		{800 * mib, 201 * mib, Healthy}, {800 * mib, 200 * mib, Warning},
		{800 * mib, 81 * mib, Warning}, {800 * mib, 80 * mib, Error},
		{128 * mib, 64 * mib, Healthy}, {128 * mib, 64*mib - 1, Error},
	} {
		r := healthFixture()
		free := tt.available + 10*mib
		r.Cache = &Volume{Total: tt.total, Available: tt.available, Free: &free}
		out := AssessHealth(r, time.Time{}, nil)
		if out.State != tt.want || out.Disk == nil || *out.Disk.Reserved != 10*mib ||
			*out.Disk.ActualUsed != tt.total-free || out.Disk.Pressure != tt.total-tt.available {
			t.Fatalf("capacity %+v: %+v", tt, out)
		}
	}
	r := healthFixture()
	r.CacheFailed = true
	out := AssessHealth(r, time.Time{}, nil)
	requireAlert(t, out, "cache.sample-incomplete", Warning)
	if out.Disk.Evidence.State != "retained" {
		t.Fatal(out.Disk)
	}
	r.Cache = nil
	if AssessHealth(r, time.Time{}, nil).Disk != nil {
		t.Fatal("missing sample produced disk capacity")
	}

	r = healthFixture()
	m := &ManagementHealthState{Listeners: []ManagementListener{
		{Scope: "lan", State: "unavailable", ObservedAt: r.At, CurrentBoot: true},
		{Scope: "loopback", State: "available", ObservedAt: r.At, CurrentBoot: true},
	}}
	requireAlert(t, AssessHealth(r, time.Time{}, m), "management.management-partial", Warning)
	m.Listeners[0].State, m.Listeners[0].Reason = "available", "fixed-address-migrated"
	if result := AssessHealth(r, time.Time{}, m); len(result.Alerts) != 0 {
		t.Fatal("successful migration alarm remains active", result.Alerts)
	}
}
