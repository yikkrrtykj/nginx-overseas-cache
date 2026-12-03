package ops

import (
	"maps"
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

func TestHealthCachePressureAndFreshness(t *testing.T) {
	const mib = 1 << 20
	const total = 800 * mib
	const normal = 201 * mib
	const pressure = 200 * mib
	const critical = 80 * mib
	warnPressure := map[string]Severity{"cache.disk-pressure": Warning}
	errorTiming := map[string]Severity{"cache.sample-expired": Error}
	for _, tt := range []struct {
		name      string
		available uint64
		age       time.Duration
		failed    bool
		want      Severity
		evidence  string
		alerts    map[string]Severity
	}{
		{"normal/current", normal, 0, false, Healthy, "current", nil},
		{"normal/exactly-30s", normal, 30 * time.Second, false, Healthy, "current", nil},
		{"normal/over-30s", normal, 30*time.Second + time.Millisecond, false, Warning, "aging", map[string]Severity{"cache.sample-aging": Warning}},
		{"normal/exactly-60s", normal, 60 * time.Second, false, Warning, "aging", map[string]Severity{"cache.sample-aging": Warning}},
		{"normal/over-60s", normal, 60*time.Second + time.Millisecond, false, Error, "expired", errorTiming},
		{"75-percent/current", pressure, 30 * time.Second, false, Warning, "current", warnPressure},
		{"75-percent/exactly-60s", pressure, 60 * time.Second, false, Warning, "aging",
			map[string]Severity{"cache.disk-pressure": Warning, "cache.sample-aging": Warning}},
		{"75-percent/over-60s", pressure, 60*time.Second + time.Millisecond, false, Error, "expired",
			map[string]Severity{"cache.disk-pressure": Warning, "cache.sample-expired": Error}},
		{"90-percent/over-60s", critical, 61 * time.Second, true, Error, "expired",
			map[string]Severity{"cache.disk-critical": Error, "cache.sample-expired": Error}},
		{"retain-on-failure", pressure, 10 * time.Second, true, Warning, "retained",
			map[string]Severity{"cache.disk-pressure": Warning, "cache.sample-incomplete": Warning}},
		{"capacity-recovers-first", normal, 61 * time.Second, true, Error, "expired", errorTiming},
		{"sampling-recovers-first", critical, 0, false, Error, "current", map[string]Severity{"cache.disk-critical": Error}},
		{"both-recover", normal, 0, false, Healthy, "current", nil},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := healthFixture()
			r.Cache = &Volume{Total: total, Available: tt.available}
			observedAt := r.ServerTime.Add(-tt.age)
			r.CacheAt, r.CacheFailed = &observedAt, tt.failed
			got := AssessHealth(r, time.Time{}, nil)
			if got.Sample.State != "current" || got.Disk == nil || got.Disk.Available != tt.available ||
				got.Disk.Evidence.State != tt.evidence || got.Disk.Evidence.ObservedAt == nil ||
				!got.Disk.Evidence.ObservedAt.Equal(observedAt) || got.Disk.Evidence.SampleFailed != tt.failed {
				t.Fatalf("top-level evidence %v, disk %+v", got.Sample.State, got.Disk)
			}
			alerts := make(map[string]Severity, len(got.Alerts))
			for _, alert := range got.Alerts {
				alerts[alert.ID] = alert.Severity
				if alert.Evidence.State != tt.evidence || alert.TargetID != "diag-cache" {
					t.Errorf("alert does not point to cache evidence: %+v", alert)
				}
			}
			if got.State != tt.want || len(alerts) != len(got.Alerts) || !maps.Equal(alerts, tt.alerts) {
				t.Fatalf("got state %s alerts %v, want state %s alerts %v", got.State, alerts, tt.want, tt.alerts)
			}
		})
	}
}

func TestHealthConfirmedFailuresAndFreshness(t *testing.T) {
	r := healthFixture()
	old := r.ServerTime.Add(-61 * time.Second)
	mismatch := false
	r.Services[0].Active, r.Services[0].ObservedAt = "failed", &old
	r.Services[1].RunningMatchesDisk, r.Services[1].ObservedAt = &mismatch, &old
	r.Services[1].SampleFailed = true
	r.Services[5].Result = "exit-code" // Inactive after a failed socket-activated run.
	r.Checks[1].State, r.Checks[1].ObservedAt = Fail, &old

	got := AssessHealth(r, time.Time{}, nil)
	if got.State != Error || got.Sample.State != "current" ||
		got.Services[0].Evidence.State != "expired" || got.Services[5].Lifecycle != "failed" ||
		got.Services[1].Version != "mismatch" || !got.Services[1].VersionRetained ||
		got.Checks[1].Result != Fail || got.Checks[1].Evidence.State != "expired" {
		t.Fatalf("expected fresh envelope and retained faults, got %+v", got)
	}
	for _, id := range []string{"nginx.service-unavailable", "fanout.version-mismatch",
		"config-helper.service-unavailable", "pending-config.check-failed"} {
		requireAlert(t, got, id, Error)
	}
	for _, id := range []string{"nginx.sample-expired", "fanout.sample-expired", "pending-config.sample-expired"} {
		requireAlert(t, got, id, Error)
	}

	r.At = old
	got = AssessHealth(r, time.Time{}, nil)
	for _, id := range []string{"diagnostics.sample-expired", "nginx.service-unavailable",
		"fanout.version-mismatch", "pending-config.check-failed"} {
		requireAlert(t, got, id, Error)
	}
	if len(got.Alerts) != 5 {
		t.Fatalf("whole snapshot expiry should represent shared service/check staleness: %v", got.Alerts)
	}
}

func TestRetainedMismatchUsesImageEvidence(t *testing.T) {
	r := healthFixture()
	mismatch := false
	s := &r.Services[1]
	s.RunningMatchesDisk, s.ImageRetained = &mismatch, true
	got := AssessHealth(r, time.Time{}, nil)
	requireAlert(t, got, "fanout.version-mismatch", Error)
	if got.Services[1].Evidence.State != "current" || !got.Services[1].VersionRetained {
		t.Fatalf("expected a current lifecycle and retained image result, got %+v", got.Services[1])
	}
	for _, alert := range got.Alerts {
		if alert.ID == "fanout.version-mismatch" && (alert.Evidence.State != "unknown" ||
			alert.Evidence.ObservedAt != nil || !alert.Evidence.SampleFailed) {
			t.Fatalf("a legacy retained mismatch must not acquire a fresh timestamp: %+v", alert)
		}
	}
	for _, age := range []time.Duration{time.Second, 61 * time.Second} {
		seen := r.ServerTime.Add(-age)
		s.ImageObservedAt = &seen
		got = AssessHealth(r, time.Time{}, nil)
		requireAlert(t, got, "fanout.version-mismatch", Error)
		for _, alert := range got.Alerts {
			if alert.ID != "fanout.version-mismatch" {
				continue
			}
			want := "retained"
			if age > fastError {
				want = "expired"
			}
			if alert.Evidence.State != want || !alert.Evidence.SampleFailed ||
				alert.Evidence.ObservedAt == nil || !alert.Evidence.ObservedAt.Equal(seen) {
				t.Fatalf("expected image evidence from %s, got %+v", seen, alert)
			}
		}
	}
}
