package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/yikkrrtykj/nginx-overseas-cache/internal/ops"
)

var version = "dev"

func main() {
	os.Exit(run(os.Args[1:]))
}

func run(args []string) int {
	if len(args) == 1 && args[0] == "--version" {
		fmt.Println(version)
		return 0
	}
	if len(args) == 1 {
		switch args[0] {
		case "collect":
			if os.Geteuid() != 0 {
				fmt.Fprintln(os.Stderr, "collector requires the packaged systemd unit")
				return 2
			}
			ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
			defer stop()
			if err := ops.PublishConsole(ctx); err != nil {
				fmt.Fprintln(os.Stderr, err)
				return 1
			}
			return 0
		case "management-candidates":
			fmt.Print(ops.ManagementCandidates())
			return 0
		case "management-summary":
			result, err := ops.ManagementSummary()
			if err != nil {
				fmt.Fprintln(os.Stderr, err)
				return 1
			}
			fmt.Print(result)
			return 0
		case "management-health":
			if err := ops.ManagementHealth(); err != nil {
				fmt.Fprintln(os.Stderr, err)
				return 1
			}
			return 0
		}
	}
	if len(args) == 2 && args[0] == "management-env" {
		result, err := ops.ManagementEnv(args[1])
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
		fmt.Print(result)
		return 0
	}
	if len(args) == 0 || (args[0] != "preflight" && args[0] != "doctor") {
		fmt.Fprintln(os.Stderr, "usage: overseas-ops [--version|preflight|doctor] [options]")
		return 2
	}
	opt := ops.Options{Mode: args[0], Version: version}
	flags := flag.NewFlagSet(opt.Mode, flag.ContinueOnError)
	jsonOut := flags.Bool("json", false, "print versioned JSON")
	flags.BoolVar(&opt.NginxTest, "nginx-test", false, "opt in to nginx -t in an authorized isolated environment")
	flags.BoolVar(&opt.Deep, "deep", false, "compare sealed snapshots and measure cache usage within a local budget")
	flags.StringVar(&opt.Upstream, "upstream-host", "", "opt in to DNS/TLS verification for this authorized hostname")
	flags.StringVar(&opt.Archive, "archive", "", "release archive to verify")
	flags.StringVar(&opt.Checksums, "checksums", "", "trusted matching SHA256SUMS")
	if opt.Mode == "preflight" {
		flags.BoolVar(&opt.Installer, "installer-prerequisites", false, "run only the shared installer host prerequisites")
	}
	bundle := ""
	if opt.Mode == "doctor" {
		flags.StringVar(&bundle, "bundle", "", "write a new 0600 JSON report at the specified path")
	}
	if err := flags.Parse(args[1:]); err != nil {
		if err == flag.ErrHelp {
			return 0
		}
		return 2
	}
	if flags.NArg() != 0 || (opt.Installer && (opt.Upstream != "" || opt.NginxTest || opt.Deep || opt.Archive != "" || opt.Checksums != "")) {
		fmt.Fprintln(os.Stderr, "invalid check options")
		return 2
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	report := ops.Inspect(ctx, opt)
	if *jsonOut {
		if err := json.NewEncoder(os.Stdout).Encode(report); err != nil {
			return 2
		}
	} else {
		fmt.Printf("%s %s (%s)  Installation: %s\n", opt.Mode, version, report.Architecture, report.Install)
		for _, check := range report.Checks {
			fmt.Printf("%-14s %-24s %s\n", check.State, check.ID, check.Message)
			if check.Action != "" && check.State != ops.Pass {
				fmt.Printf("  %s\n", check.Action)
			}
		}
	}
	if bundle != "" && ops.WriteBundle(bundle, report) != nil {
		fmt.Fprintln(os.Stderr, "could not create diagnostic bundle exclusively")
		return 2
	}
	if report.Failed() {
		return 1
	}
	return 0
}
