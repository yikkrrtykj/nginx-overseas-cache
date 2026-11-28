package ops

import (
	"context"
	"encoding/json"
	"net/http"
	"sync/atomic"
	"time"
)

// DiagnosticHandler publishes a fixed, sanitized inspection. Reads neither
// acquire the configuration lock nor accept a caller-selected resource.
func DiagnosticHandler(next http.Handler, architecture string) http.Handler {
	var cached atomic.Pointer[ConsoleReport]
	permit := make(chan struct{}, 1)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/diagnostics" {
			next.ServeHTTP(w,r)
			return
		}
		if r.Method != http.MethodGet || r.URL.RawQuery != "" || r.ContentLength != 0 || len(r.TransferEncoding) != 0 {
			http.Error(w, "invalid diagnostics request", http.StatusBadRequest)
			return
		}
		out := cached.Load()
		if out == nil || time.Since(out.At) > 12*time.Second {
			select {
			case permit <- struct{}{}:
				defer func() { <-permit }()
			default:
				http.Error(w,"diagnostics busy",http.StatusServiceUnavailable)
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
			defer cancel()
			report := Console(ctx,architecture)
			out = &report
			if ctx.Err() == nil { cached.Store(out) }
		}
		w.Header().Set("Content-Type","application/json")
		w.Header().Set("Cache-Control","no-store")
		_ = json.NewEncoder(w).Encode(out)
	})
}
