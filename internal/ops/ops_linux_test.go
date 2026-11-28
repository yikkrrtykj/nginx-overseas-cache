package ops

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestReadRegularRejectsUntrustedTypes(t *testing.T) {
	dir := t.TempDir()
	normal := filepath.Join(dir,"normal")
	if err := os.WriteFile(normal, []byte("safe"), 0600); err != nil { t.Fatal(err) }
	link := filepath.Join(dir,"link")
	if err := os.Symlink(normal,link); err != nil { t.Fatal(err) }
	fifo := filepath.Join(dir,"fifo")
	if err := syscall.Mkfifo(fifo,0600); err != nil { t.Fatal(err) }
	for _, path := range []string{link, fifo, dir} {
		if _, _, err := readRegular(path,128,false); err == nil { t.Fatalf("accepted %q", path) }
	}
	if _, _, err := readRegular(normal,3,false); err == nil { t.Fatal("accepted oversized input") }
}

func TestChecksumAndExclusiveBundle(t *testing.T) {
	dir := t.TempDir()
	name := "nginx-overseas-cache-test-linux-amd64.tar.gz"
	archive, sums := filepath.Join(dir,name),filepath.Join(dir,"SHA256SUMS")
	raw := []byte("test archive")
	if err := os.WriteFile(archive,raw,0600); err != nil { t.Fatal(err) }
	entry := fmt.Sprintf("%x  %s\n",sha256.Sum256(raw),name)
	if err := os.WriteFile(sums,[]byte(entry),0600); err != nil { t.Fatal(err) }
	r := Report{Architecture:"amd64"}
	r.packageCheck(archive,sums)
	if r.Checks[0].State != Pass { t.Fatal(r.Checks) }
	if err := os.WriteFile(sums,[]byte(entry+entry),0600); err != nil { t.Fatal(err) }
	r.packageCheck(archive,sums)
	if r.Checks[1].State != Fail { t.Fatal(r.Checks) }

	path := filepath.Join(dir,"bundle")
	if err := WriteBundle(path,r); err != nil { t.Fatal(err) }
	fi, err := os.Stat(path)
	if err != nil || fi.Mode().Perm() != 0600 { t.Fatal("bundle permissions") }
	link := filepath.Join(dir,"link")
	if err := os.Symlink(path,link); err != nil { t.Fatal(err) }
	if WriteBundle(path,r) == nil || WriteBundle(link,r) == nil { t.Fatal("overwrote a bundle or symlink") }
}

func TestFanoutProjectionDropsSensitiveFields(t *testing.T) {
	now := time.Now().UTC()
	raw := fmt.Sprintf(`{"version":2,"generatedAt":%q,"localClients":2,"groups":[{"queuedMessages":8,"origin":"test-secret.invalid","tokenId":"test-secret","channel":"test-secret","mode":"test-secret"}],"cookie":"test-secret"}`, now.Format(time.RFC3339Nano))
	f, state := fanoutReport([]byte(raw),now,now)
	if state != Pass || f.QueuedMessages != 8 { t.Fatal(f,state) }
	data, err := json.Marshal(f)
	if err != nil || strings.Contains(string(data),"test-secret") { t.Fatal("unexpected diagnostic fields") }
	if f, state = fanoutReport([]byte(raw),now.Add(-time.Minute),now); f != nil || state != Warn { t.Fatal("accepted stale status") }
}

func TestDiagnosticsRejectsInput(t *testing.T) {
	h := DiagnosticHandler(http.NotFoundHandler(),"amd64")
	for _, request := range []*http.Request{
		httptest.NewRequest(http.MethodGet,"/diagnostics?path=/etc/shadow",nil),
		httptest.NewRequest(http.MethodPost,"/diagnostics",nil),
		httptest.NewRequest(http.MethodGet,"/diagnostics",strings.NewReader("path")),
	} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w,request)
		if w.Code != http.StatusBadRequest { t.Fatal(w.Code) }
	}
}

func TestInvalidUpstreamInputNeverDials(t *testing.T) {
	r := Report{}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	r.network(ctx,Options{Upstream:"https://user:secret@site.invalid/token"})
	last := r.Checks[len(r.Checks)-1]
	if last.State != Fail || strings.Contains(last.Message,"secret") { t.Fatal(last) }
}
