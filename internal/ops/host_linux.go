package ops

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	installDir = "/opt/overseas-cache-v2"
	stateDir   = "/var/lib/overseas-cache-installer"
	configDir  = "/etc/nginx/overseas-cache"
	adminEnv   = configDir + "/admin-v2.env"
	cacheDir   = "/var/cache/nginx/web_cache"
	tmpLimit   = 256 << 10
)

var (
	tokenVersion  = regexp.MustCompile("^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$")
	nginxVersion  = regexp.MustCompile("nginx/([0-9]+[.][0-9]+[.][0-9]+)")
	shaPattern    = regexp.MustCompile("^[0-9a-f]{40}$")
	snapshotName  = regexp.MustCompile("^(before|pre-rollback|pre-uninstall)[.][A-Za-z0-9]{6}$")
	digestPattern = regexp.MustCompile("^[0-9a-f]{64}$")
)

// Only ordinary files are read. Nonblocking open prevents a renamed FIFO
// from hanging the inspector between path lookup and the descriptor check.
func openRegular(path string, limit int64, rootOnly bool) (*os.File, os.FileInfo, error) {
	before, err := os.Lstat(path)
	if err != nil {
		return nil, nil, err
	}
	if !before.Mode().IsRegular() {
		return nil, nil, errors.New("not a regular file")
	}
	fd, err := syscall.Open(path, syscall.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK|syscall.O_CLOEXEC, 0)
	if err != nil {
		return nil, nil, err
	}
	f := os.NewFile(uintptr(fd), filepath.Base(path))
	info, err := f.Stat()
	if err != nil || !os.SameFile(before, info) || !info.Mode().IsRegular() || (limit >= 0 && info.Size() > limit) ||
		(rootOnly && !rootOwned(info, 0022)) {
		_ = f.Close()
		return nil, nil, errors.New("untrusted or unsupported file")
	}
	return f, info, nil
}

func readRegular(path string, limit int64, rootOnly bool) ([]byte, os.FileInfo, error) {
	f, info, err := openRegular(path, limit, rootOnly)
	if err != nil {
		return nil, nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if int64(len(data)) > limit {
		return nil, nil, errors.New("file too large")
	}
	return data, info, err
}

func rootOwned(info os.FileInfo, forbidden os.FileMode) bool {
	stat, ok := info.Sys().(*syscall.Stat_t)
	return ok && stat.Uid == 0 && info.Mode().Perm()&forbidden == 0
}

func trustedDir(path string) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.IsDir() || !rootOwned(info, 0022) {
		return errors.New("untrusted directory")
	}
	return nil
}

var fixedTools = []string{"/usr/sbin", "/usr/bin", "/sbin", "/bin"}

func tool(name string) string {
	for _, dir := range fixedTools {
		p := filepath.Join(dir, name)
		if f, err := os.Stat(p); err == nil && f.Mode().IsRegular() && rootOwned(f, 0022) && f.Mode().Perm()&0111 != 0 {
			return p
		}
	}
	return ""
}

type cappedBuffer struct{ bytes.Buffer }

func (b *cappedBuffer) Write(p []byte) (int, error) {
	if b.Len()+len(p) > tmpLimit {
		return 0, errors.New("output exceeds limit")
	}
	return b.Buffer.Write(p)
}

func run(ctx context.Context, name string, args ...string) (string, error) {
	exe := tool(name)
	if exe == "" {
		return "", errors.New("tool unavailable")
	}
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, args...)
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin", "LANG=C", "LC_ALL=C"}
	cmd.WaitDelay = time.Second
	var out cappedBuffer
	cmd.Stdout, cmd.Stderr = &out, &out
	err := cmd.Run()
	return out.String(), err
}

// Return only simple assignments. Quoted strings that require systemd's
// escaping or expansion rules are deliberately classified as unsupported.
func assignments(data string, keys ...string) map[string]string {
	selectKeys := map[string]bool{}
	for _, key := range keys {
		selectKeys[key] = true
	}
	out := map[string]string{}
	for _, line := range strings.Split(data, "\n") {
		name, value, ok := strings.Cut(strings.TrimSpace(line), "=")
		if !ok || !selectKeys[name] {
			continue
		}
		out[name] = strings.TrimSpace(value)
	}
	return out
}

func osAssignment(data string) map[string]string {
	out := assignments(data, "ID", "VERSION_ID")
	for key, value := range out {
		out[key] = strings.Trim(value, "'\"")
	}
	return out
}

func (r *Report) platform(ctx context.Context) {
	data, _, err := readRegular("/usr/lib/os-release", 16<<10, true)
	if err != nil {
		r.add("os", Unknown, "Linux release metadata is unavailable", "Confirm the distribution and supported version")
	} else {
		info := osAssignment(string(data))
		if info["ID"] == "ubuntu" {
			r.OS = "ubuntu " + info["VERSION_ID"]
		}
		if r.OS == "ubuntu 22.04" || r.OS == "ubuntu 24.04" || r.OS == "ubuntu 26.04" {
			r.add("os", Pass, "Ubuntu baseline is supported", "")
		} else {
			r.add("os", Warn, "Distribution is outside the validated Ubuntu baselines", "Qualify this distribution before deployment")
		}
	}
	if r.Architecture != "amd64" && r.Architecture != "arm64" {
		r.add("architecture", Fail, "Architecture has no supported Linux release", "Use amd64 or arm64")
	} else {
		r.add("architecture", Pass, "Architecture has a Linux release", "")
	}
	for _, name := range []string{"nginx", "systemctl", "systemd-analyze", "flock", "install", "runuser", "awk", "dpkg", "tar", "sha256sum", "sync", "find", "sort", "ss"} {
		if tool(name) == "" {
			r.add("dependency."+name, Fail, "Required system command is unavailable", "Install the distribution package before deployment")
		}
	}
	version, err := run(ctx, "nginx", "-V")
	match := nginxVersion.FindStringSubmatch(version)
	if err != nil || len(match) != 2 {
		r.add("nginx-version", Fail, "Nginx build details are unavailable", "Install the supported Nginx distribution package")
	} else {
		r.NginxVersion = match[1]
		if _, err := run(ctx, "dpkg", "--compare-versions", match[1], "ge", "1.19.3"); err != nil {
			action := "Upgrade Nginx before deployment"
			if r.OS == "ubuntu 22.04" {
				action = "Inspect the signed Jammy preparation plan with bash scripts/prepare-nginx.sh --plan"
			}
			r.add("nginx-version", Fail, "Nginx 1.19.3 or newer is required", action)
		} else {
			r.add("nginx-version", Pass, "Nginx version meets the minimum", "")
		}
		if strings.Contains(version, "--without-http_proxy_module") || strings.Contains(version, "--without-http-cache") || !strings.Contains(version, "--with-http_ssl_module") || !strings.Contains(version, "--with-http_sub_module") {
			r.add("nginx-modules", Fail, "Nginx build lacks HTTP proxy, cache, TLS, or response rewriting support", "Install the supported Nginx distribution build")
		} else {
			r.add("nginx-modules", Pass, "Nginx build flags provide HTTP proxy, cache, TLS, and response rewriting", "")
		}
	}
	if _, err := run(ctx, "systemctl", "--no-pager", "show", "-p", "Version", "--value"); err != nil {
		r.add("systemd", Fail, "The systemd manager is unavailable", "Run on a host booted with systemd")
	} else {
		r.add("systemd", Pass, "The systemd manager responded", "")
	}
}

type buildIdentityCache struct {
	mu      sync.Mutex
	valid   bool
	path    string
	info    os.FileInfo
	version string
	commit  string
	tree    string
}

var buildMetaCache buildIdentityCache

func (c *buildIdentityCache) invalidate() {
	c.mu.Lock()
	c.valid = false
	c.info = nil
	c.path = ""
	c.version, c.commit, c.tree = "", "", ""
	c.mu.Unlock()
}

func readBuildIdentityFile(path string, rootOnly bool, cache *buildIdentityCache, now time.Time) (version, commit, tree string) {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 8192 || (rootOnly && !rootOwned(info, 0022)) {
		cache.invalidate()
		return "", "", ""
	}
	cache.mu.Lock()
	if cache.valid && cache.path == path && os.SameFile(cache.info, info) &&
		cache.info.Size() == info.Size() && cache.info.ModTime().Equal(info.ModTime()) &&
		now.Sub(info.ModTime()) > 50*time.Millisecond {
		v, cm, tr := cache.version, cache.commit, cache.tree
		cache.mu.Unlock()
		return v, cm, tr
	}
	cache.mu.Unlock()
	data, openedInfo, err := readRegular(path, 8192, rootOnly)
	if err != nil {
		cache.invalidate()
		return "", "", ""
	}
	var build struct{ Version, Commit, Tree string }
	if json.Unmarshal(data, &build) == nil && tokenVersion.MatchString(build.Version) && shaPattern.MatchString(build.Commit) && shaPattern.MatchString(build.Tree) {
		cache.mu.Lock()
		cache.valid = true
		cache.path = path
		cache.info = openedInfo
		cache.version, cache.commit, cache.tree = build.Version, build.Commit, build.Tree
		cache.mu.Unlock()
		return build.Version, build.Commit, build.Tree
	}
	cache.invalidate()
	return "", "", ""
}

func (r *Report) buildIdentity() {
	r.Install = "fresh"
	if info, err := os.Lstat(installDir + "/bin/overseas-admin"); err == nil && info.Mode().IsRegular() {
		r.Install = "v2"
	} else if _, err := os.Lstat(configDir + "/admin.env"); err == nil {
		r.Install = "v1"
	}
	r.InstalledVersion, r.InstalledCommit, r.InstalledTree = readBuildIdentityFile(installDir+"/build.json", true, &buildMetaCache, time.Now())
}

func (r *Report) basics(ctx context.Context) {
	r.buildIdentity()
	targetsOK := true
	for _, dir := range []string{"/opt", "/etc/nginx", "/etc/nginx/conf.d", "/etc/nginx/sites-available", "/etc/nginx/sites-enabled", "/var/lib", "/run", "/etc/systemd/system", "/usr/local/lib", configDir, stateDir, installDir, installDir + "/bin"} {
		err := trustedDir(dir)
		if errors.Is(err, os.ErrNotExist) && (dir == configDir || dir == stateDir || strings.HasPrefix(dir, installDir)) {
			continue
		}
		if err != nil {
			targetsOK = false
			r.add("target."+dir, Fail, "Install directory is missing or is not a protected root-owned directory", "Verify ownership, mode, and mount layout")
		}
	}
	if targetsOK {
		r.add("target-dirs", Pass, "Managed directory roots meet ownership and permissions checks", "")
	}
	var smallest uint64 = ^uint64(0)
	for _, dir := range []string{"/opt", "/etc/nginx", "/var/lib", "/usr/local/lib"} {
		if v, err := filesystem(dir); err == nil && v.Available < smallest {
			smallest = v.Available
		}
	}
	if smallest == ^uint64(0) {
		r.add("disk", Unknown, "Target free space is unavailable", "Check free bytes and inodes on target filesystems")
	} else {
		r.FreeBytes = &smallest
		if smallest < 64<<20 {
			r.add("disk", Fail, "A target filesystem has less than 64 MiB available", "Free space for package and recovery snapshots")
		} else {
			r.add("disk", Pass, "Target filesystems meet the minimum free-space floor", "")
		}
	}
	if data, _, err := readRegular("/proc/uptime", 1024, false); err == nil {
		first, _, _ := strings.Cut(string(data), ".")
		if up, err := strconv.ParseUint(first, 10, 64); err == nil {
			r.UptimeSeconds = &up
		}
	}
}

func filesystem(dir string) (Volume, error) {
	var stat syscall.Statfs_t
	err := syscall.Statfs(dir, &stat)
	if err != nil {
		return Volume{}, err
	}
	free := stat.Bfree * uint64(stat.Bsize)
	return Volume{Total: stat.Blocks * uint64(stat.Bsize), Available: stat.Bavail * uint64(stat.Bsize), Free: &free}, nil
}
