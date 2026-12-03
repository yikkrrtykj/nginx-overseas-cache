package ops

import (
	"strconv"
	"strings"
	"time"
)

const recoveryObservationPath = "/run/overseas-cache-recovery.status"

// The installer publishes one root-owned record. An active phase is only
// usable in its boot, while the same protected pending transaction still
// exists. No record contents are executed or joined into a command.
func readRecoveryObservation(now time.Time, checks []Check) *RecoveryObservation {
	record, info, err := readRegular(recoveryObservationPath, 256, true)
	if err != nil || info.Mode().Perm() != 0600 {
		return nil
	}
	boot, _, err := readRegular("/proc/sys/kernel/random/boot_id", 64, false)
	if err != nil {
		return nil
	}
	p, _, err := readRegular(stateDir+"/pending-install", 256, true)
	if err != nil {
		p, _, err = readRegular(configDir+"/backups/pending", 256, true)
		if err != nil {
			p, _, _ = readRegular(configDir+"/backups/pending-start", 256, true)
		}
	}
	transaction, _, _ := strings.Cut(strings.TrimSpace(string(p)), " ")
	return recoveryObservation(string(record), strings.TrimSpace(string(boot)), transaction, now, checks)
}

func recoveryObservation(record, boot, transaction string, now time.Time, checks []Check) *RecoveryObservation {
	fields := strings.Fields(record)
	if len(fields) != 5 || fields[0] != "1" || boot == "" || fields[1] != boot {
		return nil
	}
	s, err := strconv.ParseInt(fields[2], 10, 64)
	if err != nil {
		return nil
	}
	when := time.Unix(s, 0).UTC()
	age := now.Sub(when)
	if age < -2*time.Second || age > 15*time.Minute {
		return nil
	}
	phase := fields[3]
	switch phase {
	case "waiting-dns", "validating", "starting", "restoring", "configuration-invalid", "snapshot-invalid", "blocked", "recovered":
	default:
		return nil
	}
	pending := false
	for _, c := range checks {
		if (c.ID == "pending-install" || c.ID == "pending-config") && c.State == Fail {
			pending = true
		}
	}
	current := phase != "recovered" && pending && transaction != "" && fields[4] == transaction && age <= 60*time.Second
	return &RecoveryObservation{Phase: phase, ObservedAt: when, Current: current}
}
