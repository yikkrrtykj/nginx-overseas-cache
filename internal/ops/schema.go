package ops

import "time"

const consolePath = "/run/overseas-cache-ops/status.json"

type State string

const (
	Pass State = "PASS"
	Warn State = "WARN"
	Fail State = "FAIL"
	Unknown State = "UNKNOWN"
	NA State = "NOT_APPLICABLE"
)

type Check struct {
	ID string `json:"id"`
	State State `json:"state"`
	Message string `json:"message"`
	Action string `json:"action,omitempty"`
}

type Service struct {
	ID string `json:"id"`
	State State `json:"state"`
	Active string `json:"active"`
	Result string `json:"result,omitempty"`
	PID int `json:"pid,omitempty"`
	RSSKiB *uint64 `json:"rssKiB,omitempty"`
	CPUTimeMS *uint64 `json:"cpuTimeMs,omitempty"`
	FDs *int `json:"fds,omitempty"`
	RunningMatchesDisk *bool `json:"runningMatchesDisk,omitempty"`
}

type Fanout struct {
	At time.Time `json:"generatedAt"`
	Uptime int64 `json:"uptimeSeconds"`
	Clients int `json:"localClients"`
	Acknowledged int `json:"acknowledgedClients"`
	Groups int `json:"activeHubs"`
	Upstreams int `json:"upstreamConnections"`
	Reconnects uint64 `json:"reconnects"`
	SlowDisconnects uint64 `json:"slowDisconnects"`
	QueueOverflows uint64 `json:"queueOverflows"`
	QueuedMessages uint64 `json:"queuedMessages"`
}

type Report struct {
	Schema int `json:"schemaVersion"`
	At time.Time `json:"generatedAt"`
	Mode string `json:"mode"`
	ProbeVersion string `json:"probeVersion"`
	Architecture string `json:"architecture"`
	OS string `json:"os,omitempty"`
	Install string `json:"installation"`
	InstalledVersion string `json:"installedVersion,omitempty"`
	InstalledCommit string `json:"installedCommit,omitempty"`
	InstalledTree string `json:"installedTree,omitempty"`
	NginxVersion string `json:"nginxVersion,omitempty"`
	UptimeSeconds *uint64 `json:"uptimeSeconds,omitempty"`
	FreeBytes *uint64 `json:"freeTargetBytes,omitempty"`
	Cache *Volume `json:"cacheVolume,omitempty"`
	Checks []Check `json:"checks"`
	Services []Service `json:"services,omitempty"`
	Fanout *Fanout `json:"fanout,omitempty"`
}

type Volume struct {
	Total uint64 `json:"filesystemBytes"`
	Available uint64 `json:"filesystemAvailableBytes"`
	Used *uint64 `json:"cacheAllocatedBytes,omitempty"`
}

type ConsoleReport struct {
	Schema int `json:"schemaVersion"`
	At time.Time `json:"generatedAt"`
	Architecture string `json:"architecture"`
	InstalledVersion string `json:"installedVersion,omitempty"`
	InstalledCommit string `json:"installedCommit,omitempty"`
	UptimeSeconds *uint64 `json:"uptimeSeconds,omitempty"`
	Services []Service `json:"services"`
	Checks []Check `json:"checks"`
	Cache *Volume `json:"cacheVolume,omitempty"`
}

