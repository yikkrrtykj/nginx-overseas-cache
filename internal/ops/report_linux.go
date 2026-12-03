package ops

import (
	"context"
	"encoding/json"
	"os"
	"runtime"
	"time"
)

type Options struct {
	Mode string
	Version string
	Archive string
	Checksums string
	Upstream string
	NginxTest bool
	Deep bool
	Installer bool
}

func (r *Report) add(id string, state State, msg, action string) {
	r.Checks = append(r.Checks, Check{ID: id, State: state, Message: msg, Action: action})
}

func (r Report) Failed() bool {
	for _, check := range r.Checks {
		if check.State == Fail { return true }
	}
	return false
}

func Inspect(ctx context.Context, o Options) Report {
	r := Report{Schema: 1, At: time.Now().UTC(), Mode: o.Mode, ProbeVersion: o.Version,
		Architecture: runtime.GOARCH, Install: "unknown"}
	r.platform(ctx)
	r.basics(ctx)
	r.maintenance(ctx)
	if o.Installer { return r }
	r.packageCheck(o.Archive, o.Checksums)
	r.localState(ctx, o)
	r.network(ctx, o)
	if o.Mode == "doctor" {
		r.collectServices(ctx)
		r.collectFanout()
		r.collectCache(ctx)
		if o.Deep && r.Cache != nil {
			if used, err := cacheUsage(ctx); err == nil { r.Cache.Used = used } else { r.add("cache-usage", Unknown, "Allocated cache bytes exceeded the inspection budget", "Inspect the cache locally during a maintenance window") }
		}
	}
	return r
}

// WriteBundle stores only the typed report. The caller selects the directory.
// The file is created exclusively, with no overwrite or symlink traversal at the leaf.
func WriteBundle(path string, r Report) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil { return err }
	if err = json.NewEncoder(f).Encode(r); err != nil {
		_ = f.Close()
		return err
	}
	return f.Close()
}
