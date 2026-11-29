package ops

import (
 "context"
 "os"
 "path/filepath"
 "testing"
 "time"
)

func TestRC2PublisherDeadlineEvidence(t *testing.T) {
 dir := t.TempDir()
 slow := filepath.Join(dir, "slow")
 fake := "#!/bin/sh\nif test -f " + slow + "; then exec /bin/sleep 3; fi\nprintf 'LoadState=loaded\\nActiveState=active\\nResult=success\\nMainPID=0\\n'\n"
 if err := os.WriteFile(filepath.Join(dir, "systemctl"), []byte(fake), 0755); err != nil { t.Fatal(err) }
 fixedTools = append([]string{dir}, fixedTools...)
 ctx, cancel := context.WithCancel(context.Background())
 defer cancel()
 go PublishConsole(ctx, "amd64")
 var first ConsoleReport
 deadline := time.Now().Add(5*time.Second)
 for time.Now().Before(deadline) {
  if report, err := ReadConsole(); err == nil { first = report; break }
  time.Sleep(50*time.Millisecond)
 }
 if first.At.IsZero() { t.Fatal("rc.2 initial publication did not occur") }
 if err := os.WriteFile(slow, nil, 0600); err != nil { t.Fatal(err) }
 time.Sleep(23*time.Second)
 last, err := ReadConsole()
 if err != nil || !last.At.Equal(first.At) || time.Since(last.At) <= 20*time.Second {
  t.Fatalf("did not reproduce missed samples: first=%s last=%s err=%v", first.At, last.At, err)
 }
 t.Log("REPRODUCED rc.2 complete publication skipped for consecutive 2s deadlines; last valid sample older than 20s")
}
