//go:build !linux

package ops

import "time"

func ConsoleView(now, _ time.Time, architecture string) ConsoleReport {
	return ConsoleReport{Schema: 2, ServerTime: now, Architecture: architecture, Freshness: "UNAVAILABLE"}
}
