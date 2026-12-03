package ops

import (
	"cmp"
	"slices"
	"time"
)

type Severity string

const (
	Healthy       Severity = "healthy"
	Warning       Severity = "warning"
	Error         Severity = "error"
	Indeterminate Severity = "unknown"
)

type Evidence struct {
	State        string     `json:"state"`
	AgeMS        *int64     `json:"ageMs,omitempty"`
	ObservedAt   *time.Time `json:"observedAt,omitempty"`
	SampleFailed bool       `json:"sampleFailed,omitempty"`
}

type Alert struct {
	ID         string   `json:"id"`
	Severity   Severity `json:"severity"`
	Component  string   `json:"component"`
	ReasonCode string   `json:"reasonCode"`
	Evidence   Evidence `json:"evidence"`
	TargetID   string   `json:"targetId"`
}

type ServiceHealth struct {
	ID              string   `json:"id"`
	Lifecycle       string   `json:"lifecycle"`
	Version         string   `json:"version"`
	VersionRetained bool     `json:"versionRetained,omitempty"`
	Evidence        Evidence `json:"evidence"`
}

type CheckHealth struct {
	ID       string   `json:"id"`
	Result   State    `json:"result"`
	Evidence Evidence `json:"evidence"`
}

type DiskHealth struct {
	Total      uint64   `json:"totalBytes"`
	Available  uint64   `json:"availableBytes"`
	Pressure   uint64   `json:"pressureBytes"`
	Percent    float64  `json:"pressurePercent"`
	ActualUsed *uint64  `json:"usedBytes,omitempty"`
	Reserved   *uint64  `json:"reservedBytes,omitempty"`
	Evidence   Evidence `json:"evidence"`
}

type RecoveryObservation struct {
	Phase      string    `json:"phase"`
	ObservedAt time.Time `json:"observedAt"`
	Current    bool      `json:"current"`
}

type ManagementListener struct {
	Scope       string    `json:"scope"`
	State       string    `json:"state"`
	Reason      string    `json:"reason"`
	ObservedAt  time.Time `json:"observedAt"`
	CurrentBoot bool      `json:"currentBoot"`
}

type ManagementHealthState struct {
	Policy                string               `json:"policy"`
	Listeners             []ManagementListener `json:"listeners"`
	RequiresAuthorization bool                 `json:"requiresAuthorization"`
	PolicyPreserved       bool                 `json:"policyPreserved"`
}

type Health struct {
	State    Severity        `json:"state"`
	Phase    string          `json:"phase"`
	Sample   Evidence        `json:"sample"`
	Services []ServiceHealth `json:"services"`
	Checks   []CheckHealth   `json:"checks"`
	Alerts   []Alert         `json:"alerts"`
	Disk     *DiskHealth     `json:"disk,omitempty"`
}

const (
	fastWarning = 30 * time.Second
	fastError   = 60 * time.Second
	slowExpiry  = 125 * time.Second
)

func healthEvidence(now time.Time, at *time.Time, failed bool, warnAfter, errorAfter time.Duration) Evidence {
	e := Evidence{State: "unknown", SampleFailed: failed}
	if at == nil || at.IsZero() || at.After(now.Add(2*time.Second)) {
		return e
	}
	age := max(0, now.Sub(*at))
	ms := age.Milliseconds()
	e.AgeMS, e.ObservedAt = &ms, at
	switch {
	case age > errorAfter:
		e.State = "expired"
	case age > warnAfter:
		e.State = "aging"
	case failed:
		e.State = "retained"
	default:
		e.State = "current"
	}
	return e
}

func lifecycle(s Service) string {
	switch {
	case s.Load == "not-found" || s.Load == "masked" || s.Load == "error":
		return "unavailable"
	case s.Active == "failed" || (s.Result != "" && s.Result != "unknown" && s.Result != "success" && s.Active == "inactive"):
		return "failed"
	case s.Active == "active":
		if s.ID == "config-socket" {
			return "listening"
		}
		if s.Sub == "exited" && s.ID == "recovery" {
			return "completed"
		}
		return "running"
	case s.Active == "activating" || s.Active == "reloading":
		return "starting"
	case s.Active == "deactivating":
		return "stopping"
	case s.Active == "inactive":
		if s.ID == "recovery" && s.Completed {
			return "completed"
		}
		if s.ID == "config-helper" || s.ID == "recovery" {
			return "standby"
		}
		return "stopped"
	default:
		return "unknown"
	}
}

func imageVersion(s Service) string {
	if s.ID != "fanout" && s.ID != "admin" && s.ID != "diagnostics" && s.ID != "config-helper" {
		return "not-applicable"
	}
	if s.RunningMatchesDisk != nil && !*s.RunningMatchesDisk {
		return "mismatch"
	}
	if s.Active != "active" {
		return "not-applicable"
	}
	if s.RunningMatchesDisk != nil && !s.SampleFailed {
		return "verified"
	}
	return "unverified"
}

func imageObservationTime(s Service) *time.Time {
	if s.ImageRetained {
		return s.ImageObservedAt
	}
	return s.ObservedAt
}

func (h *Health) add(code, component, target string, level Severity, evidence Evidence) {
	h.Alerts = append(h.Alerts, Alert{ID: component + "." + code, Severity: level, Component: component,
		ReasonCode: code, Evidence: evidence, TargetID: target})
}

func (h *Health) timing(component, target string, e Evidence, initializing bool) {
	switch e.State {
	case "expired":
		h.add("sample-expired", component, target, Error, e)
	case "aging":
		h.add("sample-aging", component, target, Warning, e)
	case "retained", "unknown":
		if !initializing {
			h.add("sample-incomplete", component, target, Warning, e)
		}
	}
}

// AssessHealth evaluates evidence on the server clock. The legacy snapshot
// verdict remains available independently for existing diagnostics consumers.
func AssessHealth(r ConsoleReport, started time.Time, management *ManagementHealthState) Health {
	now := r.ServerTime
	h := Health{State: Healthy, Phase: "steady", Sample: healthEvidence(now, &r.At, false, fastWarning, fastError),
		Alerts: []Alert{}, Services: []ServiceHealth{}, Checks: []CheckHealth{}}
	initializing := !started.IsZero() && now.Sub(started) >= 0 && now.Sub(started) <= fastWarning
	if initializing && h.Sample.State == "unknown" {
		h.Phase = "collecting"
	}
	incomplete := h.Sample.State == "unknown"
	h.timing("diagnostics", "diag-freshness", h.Sample, initializing)
	services := map[string]bool{}
	for _, s := range r.Services {
		if services[s.ID] {
			continue
		}
		services[s.ID] = true
		e := healthEvidence(now, s.ObservedAt, s.SampleFailed, fastWarning, fastError)
		life, version := lifecycle(s), imageVersion(s)
		core := s.ID == "nginx" || s.ID == "fanout" || s.ID == "admin" || s.ID == "diagnostics" || s.ID == "config-socket"
		known := e.ObservedAt != nil
		unavailable := life == "failed" || life == "unavailable" || core && life == "stopped" || s.ID == "nginx" && s.Sub == "auto-restart"
		if s.ID == "nginx" && s.Sub == "auto-restart" {
			life, h.Phase = "recovering", "recovering"
		}
		if s.ID == "nginx" && r.Recovery != nil && r.Recovery.Current && life != "running" {
			switch r.Recovery.Phase {
			case "waiting-dns", "validating", "starting", "restoring":
				life, h.Phase = "recovering", "recovering"
			}
		}
		h.Services = append(h.Services, ServiceHealth{s.ID, life, version, s.ImageRetained || s.SampleFailed, e})
		if core && h.Sample.State != "expired" && (s.ID != "diagnostics" || h.Sample.State == "current") {
			h.timing(s.ID, "service-"+s.ID, e, initializing)
		}
		switch {
		case known && version == "mismatch":
			imageEvidence := healthEvidence(now, imageObservationTime(s), s.ImageRetained || s.SampleFailed, fastWarning, fastError)
			h.add("version-mismatch", s.ID, "service-"+s.ID, Error, imageEvidence)
		case known && unavailable:
			h.add("service-unavailable", s.ID, "service-"+s.ID, Error, e)
		case core:
			if life == "starting" || life == "stopping" || life == "recovering" {
				h.add("service-transition", s.ID, "service-"+s.ID, Warning, e)
			}
		}
		if core && !known {
			incomplete = true
		}
	}
	for _, id := range []string{"nginx", "fanout", "admin", "diagnostics", "config-socket"} {
		if !services[id] {
			incomplete = true
			// With no snapshot the single diagnostics alert represents this cause.
			if h.Sample.ObservedAt != nil {
				h.timing(id, "diag-services", Evidence{State: "unknown"}, initializing)
			}
		}
	}
	pending := false
	for _, target := range []string{"pending-install", "pending-config", "recovery-gate", "original-snapshot"} {
		e := Evidence{State: "unknown"}
		result := Unknown
		for _, c := range r.Checks {
			if c.ID != target {
				continue
			}
			result = c.State
			warnAfter, errorAfter := fastWarning, fastError
			if target == "recovery-gate" || target == "original-snapshot" {
				warnAfter, errorAfter = slowExpiry, slowExpiry
			}
			e = healthEvidence(now, c.ObservedAt, c.SampleFailed, warnAfter, errorAfter)
			break
		}
		h.Checks = append(h.Checks, CheckHealth{target, result, e})
		bad := e.ObservedAt != nil && (result == Fail ||
			target == "recovery-gate" && result == Warn ||
			target == "original-snapshot" && result == NA && r.InstalledVersion != "")
		if bad && (target == "pending-install" || target == "pending-config") {
			pending = true
		}
		if bad {
			h.add("check-failed", target, "diag-"+target, Error, e)
		}
		if h.Sample.ObservedAt != nil && h.Sample.State != "expired" {
			if (target == "recovery-gate" || target == "original-snapshot") && !e.SampleFailed && e.State == "expired" {
				h.add("sample-aging", target, "diag-"+target, Warning, e)
			} else {
				h.timing(target, "diag-"+target, e, initializing)
			}
		}
	}
	if pending {
		h.Phase = "recovering"
	}
	if r.Recovery != nil && r.Recovery.Current {
		switch r.Recovery.Phase {
		case "configuration-invalid", "snapshot-invalid", "blocked":
			h.add("recovery-blocked", "recovery", "diag-recovery", Error, healthEvidence(now, &r.Recovery.ObservedAt, false, fastWarning, fastError))
		}
	}
	cacheEvidence := healthEvidence(now, r.CacheAt, r.CacheFailed, fastWarning, fastError)
	if v := r.Cache; v != nil && v.Total > 0 && v.Available <= v.Total && cacheEvidence.ObservedAt != nil {
		pressure := v.Total - v.Available
		h.Disk = &DiskHealth{Total: v.Total, Available: v.Available, Pressure: pressure, Percent: float64(pressure) / float64(v.Total) * 100, Evidence: cacheEvidence}
		if v.Free != nil && *v.Free >= v.Available && *v.Free <= v.Total {
			used, reserved := v.Total-*v.Free, *v.Free-v.Available
			h.Disk.ActualUsed, h.Disk.Reserved = &used, &reserved
		}
		switch {
		case v.Available < 64<<20 || h.Disk.Percent >= 90:
			h.add("disk-critical", "cache", "diag-cache", Error, cacheEvidence)
		case h.Disk.Percent >= 75:
			h.add("disk-pressure", "cache", "diag-cache", Warning, cacheEvidence)
		}
		h.timing("cache", "diag-cache", cacheEvidence, initializing)
	} else if h.Sample.ObservedAt != nil {
		h.timing("cache", "diag-cache", Evidence{State: "unknown"}, initializing)
	}
	if management != nil {
		available, failed := 0, 0
		var when time.Time
		for _, listener := range management.Listeners {
			if listener.State == "available" {
				available++
			}
			if listener.State == "unavailable" {
				failed++
			}
			if listener.ObservedAt.After(when) {
				when = listener.ObservedAt
			}
		}
		if failed > 0 {
			// Listener reports are live process state; the instant is a transition time.
			e := Evidence{State: "current", ObservedAt: &when}
			if available > 0 {
				h.add("management-partial", "management", "diag-management", Warning, e)
			} else {
				h.add("management-unavailable", "management", "diag-management", Error, e)
			}
		}
	}
	for _, a := range h.Alerts {
		if a.Severity == Error {
			h.State = Error
			break
		}
		h.State = Warning
	}
	if incomplete && h.State != Error && (initializing || h.Sample.ObservedAt == nil) {
		h.State = Indeterminate
	}
	slices.SortFunc(h.Alerts, func(a, b Alert) int {
		if a.Severity != b.Severity {
			return cmp.Compare(a.Severity, b.Severity)
		}
		return cmp.Compare(a.ID, b.ID)
	})
	return h
}
