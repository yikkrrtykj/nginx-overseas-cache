package ops

import "testing"

func TestMaintenanceUsesEffectiveAPTSettings(t *testing.T) {
	for _, tt := range []struct {
		dump, timer string
		installed   bool
		want        string
	}{
		{`APT::Periodic::Unattended-Upgrade "1";`, "active", true, "enabled"},
		{`APT::Periodic::Unattended-Upgrade "always";`, "active", true, "enabled"},
		{`APT::Periodic::Unattended-Upgrade "1";` + "\n" + `APT::Periodic::Unattended-Upgrade "0";`, "active", true, "paused"},
		{`APT::Periodic::Unattended-Upgrade "1";` + "\n" + `APT::Periodic::Enable "0";`, "active", true, "paused"},
		{`APT::Periodic::Unattended-Upgrade "1";`, "masked", true, "paused"},
		{`APT::Periodic::Unattended-Upgrade "1";`, "inactive", true, "paused"},
		{`APT::Periodic::Unattended-Upgrade "1";`, "unknown", true, "unknown"},
		{`APT::Periodic::Unattended-Upgrade "probably";`, "active", true, "unknown"},
		{`APT::Periodic::Unattended-Upgrade "1";`, "missing", false, "unavailable"},
	} {
		if got := unattendedState(periodicSetting(parseAPTConfig(tt.dump)), tt.timer, tt.installed); got != tt.want {
			t.Errorf("%+v produced %q", tt, got)
		}
	}
}

func TestNeedrestartEffectiveHookModes(t *testing.T) {
	const hook = "test -x /usr/lib/needrestart/apt-pinvoke && /usr/lib/needrestart/apt-pinvoke"
	for _, tt := range []struct {
		args, env, files, mode, want string
	}{
		{"-m u", "", "", "", "automatic"},
		{"-m u", "", "", "i", "automatic"},
		{"-m u -r l", "", "", "a", "list-only"},
		{"", "", "", "i", "interactive"},
		{"", "NEEDRESTART_MODE=a", "", "i", "automatic"},
		{"-m u", "NEEDRESTART_SUSPEND=yes", "", "a", "suspended"},
		{"-m u", "NEEDRESTART_UI=NeedRestart::UI::Debconf", "", "a", "unknown"},
		{"-m u", "", "/etc/custom.env", "a", "unknown"},
		{"-c /etc/custom.conf", "", "", "a", "unknown"},
	} {
		args := tt.args
		if args != "" {
			args = " " + args
		}
		config := parseAPTConfig(`DPkg::Post-Invoke:: "` + hook + args + ` || true";`)
		unit := map[string]string{"Environment": tt.env, "EnvironmentFiles": tt.files}
		if got := restartPolicy(config, unit, tt.mode); got != tt.want {
			t.Errorf("%+v produced %q", tt, got)
		}
	}
}
