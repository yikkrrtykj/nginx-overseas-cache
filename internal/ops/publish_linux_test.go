package ops

import (
	"testing"
	"time"
)

func TestDiagnosticsFreshnessUsesServerClock(t *testing.T) {
	now := time.Date(2026, 11, 29, 14, 0, 0, 0, time.UTC)
	cases := []struct {
		name   string
		report ConsoleReport
		want   string
	}{
		{"initial", ConsoleReport{}, "UNKNOWN"},
		{"current", ConsoleReport{At: now.Add(-5 * time.Second)}, "FRESH"},
		{"expired", ConsoleReport{At: now.Add(-21 * time.Second)}, "STALE"},
		{"clock moved back", ConsoleReport{At: now.Add(3 * time.Second)}, "UNKNOWN"},
		{"confirmed failure", ConsoleReport{At: now, Checks: []Check{{State: Fail}}}, "FAIL"},
		{"unconfirmed previous failure", ConsoleReport{At: now, Checks: []Check{{State: Fail, SampleFailed: true}}}, "FRESH"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tc.report.classify(now)
			if tc.report.Freshness != tc.want {
				t.Fatalf("freshness = %s; want %s", tc.report.Freshness, tc.want)
			}
		})
	}
}

func TestDiagnosticCheckRetainsLastObservationAndRecovers(t *testing.T) {
	now := time.Now().UTC()
	initial := []Check{{ID: "gate", State: Pass}, {ID: "snapshot", State: Unverified}}
	points := mergeChecks(nil, initial, now)
	for i := 1; i <= 4; i++ {
		points = mergeChecks(points, []Check{{ID: "gate", State: Unknown}}, now.Add(time.Duration(i)*fastInterval))
	}
	if !points[0].SampleFailed || points[0].State != Pass || !points[0].ObservedAt.Equal(now) {
		t.Fatalf("last confirmed gate observation changed: %+v", points[0])
	}
	if points[1].SampleFailed || points[1].State != Unverified || !points[1].ObservedAt.Equal(now) {
		t.Fatalf("unrelated snapshot changed: %+v", points[1])
	}
	next := now.Add(5 * fastInterval)
	points = mergeChecks(points, []Check{{ID: "gate", State: Fail}}, next)
	if points[0].SampleFailed || points[0].State != Fail || !points[0].ObservedAt.Equal(next) {
		t.Fatalf("new check failure was not recorded: %+v", points[0])
	}
}

func TestRunningImageObservationSurvivesSuccessfulLifecyclePolls(t *testing.T) {
	now := healthTestTime
	matches, mismatch := true, false
	previous := Service{Active: "active", State: Fail, ObservedAt: &now, RunningMatchesDisk: &mismatch}
	for i := 1; i <= 14; i++ {
		at := now.Add(time.Duration(i) * fastInterval)
		next := preserveMismatch(Service{Active: "active", State: Warn, ObservedAt: &at}, previous)
		if !next.ObservedAt.Equal(at) || next.ImageObservedAt == nil || !next.ImageObservedAt.Equal(now) ||
			!next.ImageRetained || next.State != Fail || next.RunningMatchesDisk == nil || *next.RunningMatchesDisk {
			t.Fatalf("poll %d lost or refreshed the original image observation: %+v", i, next)
		}
		report := ConsoleReport{At: at, Services: []Service{next}}
		report.classify(at)
		if report.Freshness != "FAIL" {
			t.Fatalf("poll %d legacy freshness = %s; want FAIL", i, report.Freshness)
		}
		previous = next
	}
	at := now.Add(15 * fastInterval)
	next := preserveMismatch(Service{Active: "active", ObservedAt: &at, RunningMatchesDisk: &matches}, previous)
	if next.ImageRetained || !*next.RunningMatchesDisk || !imageObservationTime(next).Equal(at) {
		t.Fatalf("new image result should use the new observation: %+v", next)
	}
}
