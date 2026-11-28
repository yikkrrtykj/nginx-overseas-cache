package ops

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/user"
	"path/filepath"
	"strconv"
	"time"
)

func ReadConsole() (ConsoleReport, error) {
	var report ConsoleReport
	if err := trustedDir(filepath.Dir(consolePath)); err != nil {
		return report, err
	}
	f, _, err := openRegular(consolePath, 24<<10, true)
	if err != nil {
		return report, err
	}
	defer f.Close()
	decoder := json.NewDecoder(io.LimitReader(f, 24<<10))
	if err := decoder.Decode(&report); err != nil || decoder.Decode(new(any)) != io.EOF || report.Schema != 1 {
		return ConsoleReport{}, errors.New("invalid diagnostics snapshot")
	}
	return report, nil
}

// PublishConsole runs only in an already activated configuration helper.
// The Admin route reads this snapshot directly and cannot activate the helper.
func PublishConsole(ctx context.Context, architecture string) {
	dir := filepath.Dir(consolePath)
	if trustedDir(dir) != nil {
		return
	}
	group, err := user.LookupGroup("overseas-admin")
	if err != nil {
		return
	}
	gid, err := strconv.Atoi(group.Gid)
	if err != nil {
		return
	}

	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		bounded, cancel := context.WithTimeout(ctx, 2*time.Second)
		report := Console(bounded, architecture)
		valid := bounded.Err() == nil
		cancel()
		if valid {
			_ = writeConsole(consolePath, gid, report)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func writeConsole(path string, gid int, report ConsoleReport) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".status-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	if err := json.NewEncoder(f).Encode(report); err != nil {
		return err
	}
	if err := f.Chown(0, gid); err != nil {
		return err
	}
	if err := f.Chmod(0640); err != nil {
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}
