package admin

import (
	"sync"
	"time"
)

type connectionQuality struct {
	Link         string   `json:"link"`
	RecentGrowth []string `json:"recentGrowth"`
	AlertCode    string   `json:"alertCode,omitempty"`
}

type qualityTracker struct {
	mu       sync.Mutex
	observed time.Time
	uptime   int64
	counts   [3]uint64
	growth   [3]time.Time
}

func (q *qualityTracker) observe(s status, now time.Time) *connectionQuality {
	if !s.Available {
		return &connectionQuality{Link: "unknown", RecentGrowth: []string{}}
	}
	out := &connectionQuality{Link: "idle", RecentGrowth: []string{}}
	if s.LocalClients > 0 {
		out.Link = "ready"
		if s.State == "degraded" {
			out.Link, out.AlertCode = "degraded", "upstream-degraded"
		}
	}
	if s.Version != 2 {
		return out
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	current := [3]uint64{s.Reconnects, s.SlowDisconnects, s.QueueOverflows}
	if s.GeneratedAt.Before(q.observed) {
		q.growth = [3]time.Time{}
		q.observed, q.uptime, q.counts = s.GeneratedAt, s.UptimeSeconds, current
	} else if s.GeneratedAt.After(q.observed) {
		gap := s.GeneratedAt.Sub(q.observed)
		uptimeDelta := time.Duration(s.UptimeSeconds-q.uptime) * time.Second
		reset := q.observed.IsZero() || gap > 10*time.Second || uptimeDelta < gap-2*time.Second
		for i, value := range current {
			if value < q.counts[i] {
				reset = true
			}
		}
		for i, value := range current {
			switch {
			case reset || s.LocalClients == 0:
				q.growth[i] = time.Time{}
			case value > q.counts[i]:
				q.growth[i] = s.GeneratedAt
			}
		}
		q.observed, q.uptime, q.counts = s.GeneratedAt, s.UptimeSeconds, current
	}
	for i, id := range []string{"reconnects", "slowDisconnects", "queueOverflows"} {
		age := now.Sub(q.growth[i])
		if s.LocalClients > 0 && !q.growth[i].IsZero() && age >= -2*time.Second && age <= 15*time.Second {
			out.RecentGrowth = append(out.RecentGrowth, id)
		}
	}
	if len(out.RecentGrowth) > 0 && out.AlertCode == "" {
		out.AlertCode = "connections-growing"
	}
	return out
}
