package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/yikkrrtykj/nginx-overseas-cache/internal/configstore"
	"github.com/yikkrrtykj/nginx-overseas-cache/internal/netguard"
)

var version = "dev"

func command(ctx context.Context, path string, args ...string) error {
	cmd := exec.CommandContext(ctx, path, args...)
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin"}
	return cmd.Run()
}

func check(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/sbin/nginx", "-t", "-q")
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin", "LC_ALL=C"}
	if _, err := cmd.Output(); err != nil {
		cause := "invalid-configuration"
		var exit *exec.ExitError
		if ctx.Err() != nil {
			cause = "validation-timeout"
		} else if errors.As(err, &exit) && strings.Contains(string(exit.Stderr), "host not found in upstream") {
			cause = "upstream-dns-unavailable"
		}
		log.Printf("event=nginx-check result=%s", cause)
		switch cause {
		case "upstream-dns-unavailable":
			return configstore.ErrUpstreamDNS
		case "validation-timeout":
			return configstore.ErrNginxCheckTime
		}
		return errors.New("Nginx check failed: " + cause)
	}
	return nil
}

func nginxState(ctx context.Context) (string, error) {
	cmd := exec.CommandContext(ctx, "/usr/bin/systemctl", "show", "--value", "-p", "ActiveState", "nginx.service")
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin", "LC_ALL=C"}
	output, err := cmd.Output()
	return strings.TrimSpace(string(output)), err
}

func prepare(ctx context.Context, validate func(context.Context) error, recordStart func() error) error {
	ctx, cancel := context.WithTimeout(ctx, 22*time.Second)
	defer cancel()
	state, err := nginxState(ctx)
	if err != nil {
		return errors.New("Nginx service state is unavailable")
	}
	switch state {
	case "active", "reloading":
		return nil
	case "inactive", "failed":
	default:
		return errors.New("Nginx service state is changing")
	}
	if err := validate(ctx); err != nil {
		return err
	}
	if err := recordStart(); err != nil {
		return errors.New("Could not record Nginx state before starting")
	}
	// The unchanged committed configuration comes up under the ordinary
	// unit. A later reload must still observe a fresh worker to commit.
	if command(ctx, "/usr/bin/systemctl", "start", "nginx.service") != nil ||
		command(ctx, "/usr/bin/systemctl", "is-active", "--quiet", "nginx.service") != nil {
		log.Println("event=nginx-start result=failed")
		return errors.New("Nginx could not be started with the committed configuration")
	}
	log.Println("event=nginx-start result=ok")
	return nil
}

func stopPrepared(ctx context.Context) error {
	// Wait for systemd to replace the pending start or automatic restart job.
	if command(ctx, "/usr/bin/systemctl", "stop", "--job-mode=replace", "nginx.service") == nil {
		state, err := nginxState(ctx)
		if err == nil && (state == "inactive" || state == "failed") {
			log.Println("event=nginx-stop result=restored")
			return nil
		}
	}
	log.Println("event=nginx-stop result=restore-failed")
	return errors.New("Nginx service state could not be restored")
}

func checkOnDemand(ctx context.Context) error {
	// nginx -t opens the configured PID file read/write, even when Nginx is
	// stopped. A fixed on-demand unit performs just that check; the RPC helper
	// never gains write access to /run.
	ctx, cancel := context.WithTimeout(ctx, 14*time.Second)
	defer cancel()
	if err := command(ctx, "/usr/bin/systemctl", "start", "overseas-cache-nginx-check.service"); err != nil {
		log.Println("event=nginx-check result=validation-service-failed")
		return errors.New("Nginx check failed; inspect overseas-cache-nginx-check.service locally")
	}
	return nil
}

func children() (string, map[string]bool) {
	pidData, _ := os.ReadFile("/run/nginx.pid")
	pid := strings.TrimSpace(string(pidData))
	if _, err := strconv.Atoi(pid); err != nil {
		return "", nil
	}
	kids, _ := os.ReadFile("/proc/" + pid + "/task/" + pid + "/children")
	processes := map[string]bool{}
	for _, child := range strings.Fields(string(kids)) {
		processes[child] = true
	}
	return pid, processes
}

func reload(ctx context.Context) error {
	pid, before := children()
	if pid == "" || command(ctx, "/usr/bin/systemctl", "reload", "nginx.service") != nil {
		log.Println("event=nginx-reload result=failed")
		return errors.New("Nginx reload failed")
	}
	waitCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	for {
		current, after := children()
		if current != pid {
			return errors.New("Nginx master changed during reload")
		}
		for id := range after {
			if !before[id] && command(waitCtx, "/usr/bin/systemctl", "is-active", "--quiet", "nginx.service") == nil {
				return nil
			}
		}
		select {
		case <-waitCtx.Done():
			log.Println("event=nginx-reload result=worker-unconfirmed")
			return errors.New("Nginx reload could not be confirmed")
		case <-tick.C:
		}
	}
}

func hostname(ctx context.Context, host string) error {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	addresses, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil || len(addresses) == 0 || len(addresses) > 32 {
		return errors.New("unable to resolve upstream")
	}
	for _, addr := range addresses {
		if !netguard.Public(addr) {
			return errors.New("non-public address")
		}
	}
	return nil
}

func main() {
	printVersion := flag.Bool("version", false, "print build version")
	recoverOnly := flag.Bool("recover", false, "recover any pending transaction and exit")
	beforeStart := flag.Bool("recover-before-nginx", false, "recover as the ordered systemd startup gate")
	withoutReload := flag.Bool("recover-without-reload", false, "recover online without reloading a stopped Nginx")
	origin := flag.String("set-origin", "", "update only the upstream hostnames")
	cdn := flag.String("set-cdn", "", "CDN hostname for --set-origin")
	flag.Parse()
	if *printVersion {
		println(version)
		return
	}
	if os.Geteuid() != 0 {
		log.Fatal("configuration helper requires root")
	}
	recovery := *recoverOnly || *beforeStart || *withoutReload
	socketMode := !recovery && *origin == ""
	validate := check
	if socketMode {
		validate = checkOnDemand
	}

	bootID, err := os.ReadFile("/proc/sys/kernel/random/boot_id")
	if err != nil {
		log.Fatal("cannot identify current boot")
	}
	s := &configstore.Store{
		UpstreamPath:            "/etc/nginx/conf.d/proxy-cache.conf",
		SettingsPath:            "/etc/nginx/overseas-cache/settings.conf",
		BackupRoot:              "/etc/nginx/overseas-cache/backups",
		LockPath:                "/etc/nginx/overseas-cache/.config.lock",
		InstallationJournalPath: "/var/lib/overseas-cache-installer/pending-install",
		Prepare: func(ctx context.Context, recordStart func() error) error {
			return prepare(ctx, validate, recordStart)
		},
		StopPrepared: stopPrepared,
		BootID:       strings.TrimSpace(string(bootID)),
		Validate:     validate, Reload: reload, ValidateHost: hostname,
	}
	if *beforeStart || *withoutReload {
		s.Reload = func(context.Context) error { return nil }
	}
	if *beforeStart {
		// Only the ordered gate must leave the Nginx start job in place.
		s.StopPrepared = func(context.Context) error { return nil }
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	recoverCtx, cancel := context.WithTimeout(ctx, 40*time.Second)
	err = s.Recover(recoverCtx)
	cancel()
	// During an installation trial the socket may activate the helper. Keep
	// it available to reject requests until the installer commits or recovers.
	if err != nil && !(socketMode && errors.Is(err, configstore.ErrInstallationPending)) {
		if *beforeStart {
			switch {
			case errors.Is(err, configstore.ErrUpstreamDNS):
				os.Exit(75)
			case errors.Is(err, configstore.ErrNginxCheckTime):
				os.Exit(76)
			}
		}
		log.Fatal(err)
	}
	if recovery {
		return
	}
	if *origin != "" {
		result, err := s.ChangeHosts(ctx, *origin, *cdn)
		if err != nil {
			log.Fatal(err)
		}
		log.Printf("upstream host update completed changed=%t backup=%s", result.Changed, result.Backup)
		return
	}
	if os.Getenv("LISTEN_PID") != strconv.Itoa(os.Getpid()) || os.Getenv("LISTEN_FDS") != "1" {
		log.Fatal("configuration helper requires one systemd-activated socket")
	}
	file := os.NewFile(3, "systemd configuration socket")
	listener, err := net.FileListener(file)
	file.Close()
	if err != nil || listener.Addr().Network() != "unix" {
		log.Fatal("invalid configuration socket")
	}

	server := &http.Server{Handler: configstore.RPC(s), MaxHeaderBytes: 8 << 10, ReadHeaderTimeout: 2 * time.Second,
		ReadTimeout: 5 * time.Second, WriteTimeout: 78 * time.Second, IdleTimeout: 5 * time.Second}
	shutdown := make(chan error, 1)
	go func() {
		<-ctx.Done()
		closeCtx, cancel := context.WithTimeout(context.Background(), 76*time.Second)
		defer cancel()
		shutdown <- server.Shutdown(closeCtx)
	}()
	if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	// Shutdown waits for active handlers. Startup recovers any transaction
	// left on disk. Taking the file lock here would deadlock an installer
	// that already holds the lock and is stopping the helper.
	if ctx.Err() != nil {
		if err := <-shutdown; err != nil {
			log.Printf("configuration helper shutdown: %v", err)
		}
	}
}
