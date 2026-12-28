package admin

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/yikkrrtykj/nginx-overseas-cache/internal/configstore"
	"github.com/yikkrrtykj/nginx-overseas-cache/internal/discovery"
	"github.com/yikkrrtykj/nginx-overseas-cache/internal/fanout"
	"github.com/yikkrrtykj/nginx-overseas-cache/web"
)

const fixturePassword = "Local browser fixture password"

type mockTransport struct{}

func (mockTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	body := "<link href=\"https://cdn.origin.example/templates/layout.woff2\">"
	kind := "text/html"
	if r.URL.Host == "cdn.origin.example" {
		body, kind = "fixture font", "font/woff2"
	}
	return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {kind}},
		Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
}

func stubAdmin(t *testing.T) (*Server, *configstore.Store, string) {
	t.Helper()
	root := t.TempDir()
	upstream := filepath.Join(root, "proxy-cache.conf")
	renderer := filepath.Join(root, "settings.conf")
	pass := filepath.Join(root, "admin-password.json")
	data, err := os.ReadFile("../../nginx/conf.d/proxy-cache.conf")
	if err != nil {
		t.Fatal(err)
	}
	for name, contents := range map[string][]byte{upstream: data, renderer: configstore.RenderSettings("fixture", "renderer", "synthetic-token-01")} {
		if err := os.WriteFile(name, contents, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := InitPassword(pass, "admin", fixturePassword); err != nil {
		t.Fatal(err)
	}
	store := &configstore.Store{
		UpstreamPath: upstream, SettingsPath: renderer, BackupRoot: root, LockPath: filepath.Join(root, "lock"),
		Validate: func(_ context.Context) error {
			settings, err := os.ReadFile(renderer)
			if err == nil && strings.Contains(string(settings), "\"fail-config\"") {
				return fmt.Errorf("synthetic nginx check failure")
			}
			return err
		},
		Reload: func(_ context.Context) error { return nil },
	}
	opts := Options{PasswordFile: pass, StatusFile: filepath.Join(root, "status.json"), TrafficFile: filepath.Join(root, "traffic.log"),
		AllowedNetworks: DefaultNetworks, Config: store, Assets: web.Assets(), Discovery: discovery.New(mockTransport{})}
	server, err := New(opts)
	if err != nil {
		t.Fatal(err)
	}
	return server, store, root
}

func TestAuthAndStatus(t *testing.T) {
	s, _, root := stubAdmin(t)
	send := func(method, path, body, session, csrf, origin string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "http://127.0.0.1:23000"+path, strings.NewReader(body))
		r.RemoteAddr = "127.0.0.1:50000"
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", origin)
		if session != "" {
			r.AddCookie(&http.Cookie{Name: cookieName, Value: session})
		}
		if csrf != "" {
			r.Header.Set("X-CSRF-Token", csrf)
		}
		response := httptest.NewRecorder()
		s.ServeHTTP(response, r)
		return response
	}
	const same = "http://127.0.0.1:23000"
	if got := send("GET", "/api/status", "", "", "", ""); got.Code != 401 {
		t.Fatal(got.Code)
	}
	login := func() string {
		body, _ := json.Marshal(map[string]string{"username": "admin", "password": fixturePassword})
		res := send("POST", "/api/login", string(body), "", "", same)
		if res.Code != 200 {
			t.Fatalf("login: %d %s", res.Code, res.Body.String())
		}
		cookies := res.Result().Cookies()
		if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode {
			t.Fatal("session cookie flags")
		}
		return cookies[0].Value
	}
	a, b := login(), login()
	got := send("GET", "/api/config", "", a, "", "").Body.String()
	if strings.Contains(got, "synthetic-token") {
		t.Fatal("token leaked to read API")
	}
	var conf struct{ CSRFToken string }
	json.Unmarshal([]byte(got), &conf)
	const change = "{\"currentPassword\":\"Local browser fixture password\",\"newPassword\":\"Distinct fixture passphrase\"}"
	if res := send("POST", "/api/password", change, b, conf.CSRFToken, same); res.Code != 403 {
		t.Fatal("nonce worked across sessions")
	}
	if res := send("POST", "/api/password", change, a, conf.CSRFToken, "http://127.0.0.1:80"); res.Code != 403 {
		t.Fatal("cross-origin write passed")
	}
	if res := send("POST", "/api/password", change, a, conf.CSRFToken, same); res.Code != 200 {
		t.Fatal(res.Code, res.Body.String())
	}
	if res := send("GET", "/api/status", "", b, "", ""); res.Code != 401 {
		t.Fatal("session survived password change")
	}

	now := time.Now()
	path := filepath.Join(root, "status.json")
	data, _ := json.Marshal(fanout.Status{Version: 1, GeneratedAt: now.Add(-time.Minute)})
	os.WriteFile(path, data, 0600)
	if state := readStatus(path, now).State; state != "stale" {
		t.Fatalf("stale data shown as %q", state)
	}
	data, _ = json.Marshal(fanout.Status{Version: 2, GeneratedAt: now, Groups: []fanout.GroupStatus{{Origin: "origin.example", LocalClients: 1}}})
	os.WriteFile(path, data, 0600)
	if state := readStatus(path, now).State; state != "degraded" {
		t.Fatalf("unacknowledged group shown as %q", state)
	}
}

func TestTrafficOnlyUsesFixedFields(t *testing.T) {
	file := filepath.Join(t.TempDir(), "traffic.log")
	now := time.Now().UTC().Truncate(time.Second)
	for _, stamp := range []time.Time{now, now.Add(-2 * time.Minute)} {
		input := fmt.Sprintf("{\"time\":%q,\"route\":\"templates\",\"status\":200,\"bytes\":400,\"cache\":\"HIT\",\"upstream\":\"-\"}\n"+
			"{\"time\":%q,\"route\":\"render\",\"status\":502,\"bytes\":21,\"cache\":\"-\",\"upstream\":\"502, 502\"}\n",
			stamp.Format(time.RFC3339), stamp.Format(time.RFC3339))
		os.WriteFile(file, []byte(input), 0600)
		result := ReadTraffic(file, now)
		expect := "healthy"
		if !stamp.Equal(now) {
			expect = "stale"
		}
		if result.State != expect || result.Counts["HIT"] != 1 || result.Errors != 1 ||
			result.ResponseBytes != 421 || result.HitResponseBytes != 400 || result.UpstreamRequests != 2 {
			t.Fatalf("unexpected metrics: %+v", result)
		}
	}
}

func TestTrafficWindowRejectsOldAndFutureTotals(t *testing.T) {
	file := filepath.Join(t.TempDir(), "traffic.log")
	now := time.Date(2026, 11, 28, 14, 22, 0, 0, time.UTC)
	var lines string
	for _, ts := range []time.Time{now.Add(-time.Hour), now.Add(time.Minute), now.Add(-time.Second)} {
		lines += fmt.Sprintf("{\"time\":%q,\"status\":200,\"bytes\":400,\"cache\":\"HIT\"}\n", ts.Format(time.RFC3339))
	}
	if err := os.WriteFile(file, []byte(lines), 0600); err != nil {
		t.Fatal(err)
	}
	got := ReadTraffic(file, now)
	if got.State != "healthy" || got.Entries != 1 || got.ResponseBytes != 400 || got.Counts["HIT"] != 1 ||
		!got.ObservedAt.Equal(now.Add(-time.Second)) || !got.WindowFrom.Equal(now.Truncate(5*time.Minute).Add(-25*time.Minute)) ||
		!got.WindowThrough.Equal(now) || got.Points[5].Entries != 1 {
		t.Fatalf("unexpected traffic window: %+v", got)
	}
}

func TestTrafficCacheHitAndInvalidation(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "traffic.log")
	base := time.Date(2026, 12, 22, 10, 12, 0, 0, time.UTC)
	mtime := base.Add(-time.Second)
	writeLog := func(path string, lineTime time.Time, bytes int, cache string, modTime time.Time) {
		t.Helper()
		content := fmt.Sprintf("{\"time\":%q,\"route\":\"templates\",\"status\":200,\"bytes\":%d,\"cache\":%q,\"upstream\":\"-\"}\n",
			lineTime.Format(time.RFC3339), bytes, cache)
		if err := os.WriteFile(path, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, modTime, modTime); err != nil {
			t.Fatal(err)
		}
	}

	var cache trafficCache
	writeLog(file, base.Add(-10*time.Second), 400, "HIT", mtime)
	first := cache.read(file, base)
	if first.State != "healthy" || first.ResponseBytes != 400 || first.Counts["HIT"] != 1 || !first.WindowThrough.Equal(base) {
		t.Fatalf("initial read mismatch: %+v", first)
	}
	// Mutating returned slice/map must not corrupt the cached copy.
	first.Counts["HIT"] = 999
	first.Points[5].Entries = 999

	// Cache hit within the same 5-minute window updates WindowThrough and flips healthy -> stale after 1 minute.
	later := base.Add(2 * time.Minute)
	second := cache.read(file, later)
	if second.State != "stale" || second.ResponseBytes != 400 || second.Counts["HIT"] != 1 || second.Points[5].Entries != 1 || !second.WindowThrough.Equal(later) {
		t.Fatalf("expected stale cache hit with isolated copy: %+v", second)
	}

	// Modifying file contents invalidates cache immediately.
	writeLog(file, later.Add(-5*time.Second), 1234, "MISS", later.Add(-2*time.Second))
	modified := cache.read(file, later)
	if modified.State != "healthy" || modified.ResponseBytes != 1234 || modified.Counts["MISS"] != 1 {
		t.Fatalf("modification did not invalidate cache: %+v", modified)
	}

	// Rotating (new inode with identical size and mtime) invalidates cache via os.SameFile.
	modTime := later.Add(-2 * time.Second)
	rotated := filepath.Join(dir, "traffic.rotated")
	writeLog(rotated, later.Add(-5*time.Second), 5678, "MISS", modTime)
	if err := os.Rename(rotated, file); err != nil {
		t.Fatal(err)
	}
	if got := cache.read(file, later); got.ResponseBytes != 5678 {
		t.Fatalf("rotation did not invalidate cache: %+v", got)
	}

	// Crossing a 5-minute window boundary forces a fresh parse (older point shifts bucket).
	nextWindow := time.Date(2026, 12, 22, 10, 16, 0, 0, time.UTC)
	crossed := cache.read(file, nextWindow)
	if !crossed.WindowFrom.Equal(nextWindow.Truncate(5*time.Minute).Add(-25*time.Minute)) || crossed.Points[4].Entries != 1 || crossed.Points[5].Entries != 0 {
		t.Fatalf("window boundary did not recompute buckets: %+v", crossed)
	}

	// Future lines must bypass caching so they appear once now advances past them.
	futureBase := nextWindow
	futureLine := futureBase.Add(30 * time.Second)
	futureContent := fmt.Sprintf("{\"time\":%q,\"route\":\"templates\",\"status\":200,\"bytes\":100,\"cache\":\"HIT\",\"upstream\":\"-\"}\n"+
		"{\"time\":%q,\"route\":\"templates\",\"status\":200,\"bytes\":200,\"cache\":\"HIT\",\"upstream\":\"-\"}\n",
		futureBase.Add(-time.Second).Format(time.RFC3339), futureLine.Format(time.RFC3339))
	if err := os.WriteFile(file, []byte(futureContent), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(file, futureBase.Add(-time.Second), futureBase.Add(-time.Second)); err != nil {
		t.Fatal(err)
	}
	beforeFuture := cache.read(file, futureBase)
	if beforeFuture.Entries != 1 || beforeFuture.ResponseBytes != 100 {
		t.Fatalf("future entry leaked early: %+v", beforeFuture)
	}
	afterFuture := cache.read(file, futureLine.Add(time.Second))
	if afterFuture.Entries != 2 || afterFuture.ResponseBytes != 300 {
		t.Fatalf("future entry stayed suppressed by cache: %+v", afterFuture)
	}

	// A clock correction in the same bucket must hide the future request again.
	if got := cache.read(file, futureBase); got.Entries != 1 || got.ResponseBytes != 100 {
		t.Fatalf("cached future entry after clock correction: %+v", got)
	}

	// Concurrent reads must be race-free.
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 10 {
				got := cache.read(file, futureLine.Add(2*time.Second))
				if got.Entries != 2 {
					t.Errorf("unexpected concurrent entry count: %d", got.Entries)
				}
			}
		}()
	}
	wg.Wait()

	// Removing the file returns unavailable and invalidates cache.
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	if got := cache.read(file, futureLine.Add(3*time.Second)); got.State != "unavailable" {
		t.Fatalf("removed file returned %+v", got)
	}
	if !cache.Empty() {
		t.Fatal("cache stayed valid after file removal")
	}

	// Reading within 50ms of mtime must not pin a snapshot across same-size, same-mtime overwrites.
	racyTime := time.Date(2026, 12, 22, 10, 20, 0, 0, time.UTC)
	racy1 := fmt.Sprintf("{\"time\":%q,\"route\":\"templates\",\"status\":200,\"bytes\":100,\"cache\":\"HIT\",\"upstream\":\"-\"}\n", racyTime.Format(time.RFC3339))
	racy2 := fmt.Sprintf("{\"time\":%q,\"route\":\"templates\",\"status\":200,\"bytes\":200,\"cache\":\"HIT\",\"upstream\":\"-\"}\n", racyTime.Format(time.RFC3339))
	if len(racy1) != len(racy2) {
		t.Fatalf("fixture lengths differ: %d vs %d", len(racy1), len(racy2))
	}
	if err := os.WriteFile(file, []byte(racy1), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(file, racyTime, racyTime); err != nil {
		t.Fatal(err)
	}
	if got := cache.read(file, racyTime.Add(10*time.Millisecond)); got.ResponseBytes != 100 || !cache.Empty() {
		t.Fatalf("racy read pinned cache: got=%+v empty=%t", got, cache.Empty())
	}
	// Overwrite in place on the same inode with identical byte size and mtime.
	if err := os.WriteFile(file, []byte(racy2), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(file, racyTime, racyTime); err != nil {
		t.Fatal(err)
	}
	if got := cache.read(file, racyTime.Add(time.Second)); got.ResponseBytes != 200 {
		t.Fatalf("same-mtime overwrite served stale cached value: %+v", got)
	}
}

func TestBrowserFixture(t *testing.T) {
	address := os.Getenv("OVERSEAS_BROWSER_LISTEN")
	if address == "" {
		t.Skip("browser runner owns this fixture")
	}
	s, _, root := stubAdmin(t)
	statusFile := filepath.Join(root, "status.json")
	trafficFile := filepath.Join(root, "traffic.log")
	listener, err := net.Listen("tcp", address)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	state := "normal"
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/__fixture/state" && r.Method == "POST":
			next := r.URL.Query().Get("mode")
			mu.Lock()
			state = next
			mu.Unlock()
			w.WriteHeader(204)
			return
		case (r.URL.Path == "/api/status" || r.URL.Path == "/api/v2/status" || r.URL.Path == "/api/v2/traffic") && s.auth.valid(token(r)):
			mu.Lock()
			defer mu.Unlock()
			if state == "error" {
				http.Error(w, "synthetic unavailable", 503)
				return
			}
			if state == "loading" && r.URL.Path != "/api/v2/traffic" {
				time.Sleep(2 * time.Second)
			}
			data := fanout.Status{Version: 2, GeneratedAt: time.Now(), LocalClients: 29, AcknowledgedClients: 28, ActiveHubs: 3, UpstreamConnections: 3, SavedUpstreamConnections: 25,
				Reconnects: 2, Goroutines: 74, UptimeSeconds: 10905, Groups: []fanout.GroupStatus{
					{Origin: "origin.example", Channel: "arena-stage", Mode: "onair", LocalClients: 18, AcknowledgedClients: 18, UpstreamReady: true, UpstreamConnected: true, Generation: 1, ConnectedSeconds: 10905},
					{Origin: "origin.example", Channel: "observer-feed", Mode: "preview", LocalClients: 7, AcknowledgedClients: 7, UpstreamReady: true, UpstreamConnected: true, Generation: 2, ConnectedSeconds: 2750, Reconnects: 1},
					{Origin: "backup.example", Channel: "arena-stage", Mode: "onair", LocalClients: 4, AcknowledgedClients: 3, UpstreamReady: true, UpstreamConnected: true, Generation: 2, ConnectedSeconds: 1248, Reconnects: 1},
				}}
			switch state {
			case "empty":
				data = fanout.Status{Version: 2, GeneratedAt: time.Now(), Groups: []fanout.GroupStatus{}}
			case "stale":
				data.GeneratedAt = time.Now().Add(-time.Minute)
			}
			payload, _ := json.Marshal(data)
			os.WriteFile(statusFile, payload, 0600)
			stamp := time.Now().UTC().Format(time.RFC3339)
			dataLog := fmt.Sprintf("{\"time\":%q,\"route\":\"templates\",\"status\":200,\"bytes\":4856921,\"cache\":\"HIT\",\"upstream\":\"-\"}\n", stamp)
			dataLog += fmt.Sprintf("{\"time\":%q,\"route\":\"templates\",\"status\":200,\"bytes\":125601,\"cache\":\"MISS\",\"upstream\":\"200\"}\n", stamp)
			if state == "empty" {
				dataLog = ""
			}
			os.WriteFile(trafficFile, []byte(dataLog), 0600)
		}
		s.ServeHTTP(w, r)
	})
	fmt.Println("BROWSER_READY", listener.Addr())
	if err := http.Serve(listener, h); err != nil {
		t.Fatal(err)
	}
}

var mu sync.Mutex
