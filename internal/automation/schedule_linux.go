//go:build linux

package automation

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/paths"
)

func systemdUserDir() string {
	return filepath.Join(paths.Home(), ".config", "systemd", "user")
}

func systemdBase(id string) string {
	return fmt.Sprintf("opensider-automation-%s-%s", productName(), safeID(id))
}

func hasSystemctl() bool {
	_, err := exec.LookPath("systemctl")
	return err == nil
}

func runSystemctl(args ...string) ([]byte, error) {
	out, err := exec.Command("systemctl", args...).CombinedOutput()
	return out, err
}

func shellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", `'\''`) + "'"
}

func (s Scheduler) registerCrontab(job CronJob) error {
	if job.ScheduleKind != ScheduleKindCron {
		return fmt.Errorf("one-time tasks need systemd user timers (systemctl not found)")
	}
	if _, err := ParseCron(job.Cron); err != nil {
		return err
	}
	logPath := automationLogPath(job.ID)
	_ = os.MkdirAll(filepath.Dir(logPath), 0o755)
	line := fmt.Sprintf("%s cd %s && %s automation run %s >> %s 2>&1 # opensider-automation:%s:%s",
		job.Cron, shellQuote(job.Workspace), shellQuote(s.binary()), safeID(job.ID), shellQuote(logPath), productName(), safeID(job.ID))
	current := ""
	if out, err := exec.Command("crontab", "-l").Output(); err == nil {
		current = string(out)
	}
	marker := fmt.Sprintf("# opensider-automation:%s:%s", productName(), safeID(job.ID))
	lines := []string{}
	for _, old := range strings.Split(strings.TrimRight(current, "\n"), "\n") {
		if strings.Contains(old, marker) {
			continue
		}
		if old != "" {
			lines = append(lines, old)
		}
	}
	lines = append(lines, line)
	cmd := exec.Command("crontab", "-")
	cmd.Stdin = strings.NewReader(strings.Join(lines, "\n") + "\n")
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("crontab install failed: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (s Scheduler) unregisterCrontab(id string) {
	marker := fmt.Sprintf("# opensider-automation:%s:%s", productName(), safeID(id))
	out, err := exec.Command("crontab", "-l").Output()
	if err != nil {
		return
	}
	lines := []string{}
	removed := false
	for _, old := range strings.Split(strings.TrimRight(string(out), "\n"), "\n") {
		if strings.Contains(old, marker) {
			removed = true
			continue
		}
		if old != "" {
			lines = append(lines, old)
		}
	}
	if !removed {
		return
	}
	cmd := exec.Command("crontab", "-")
	cmd.Stdin = strings.NewReader(strings.Join(lines, "\n") + "\n")
	_ = cmd.Run()
}

func (s Scheduler) Register(job CronJob) error {
	if !hasSystemctl() {
		return s.registerCrontab(job)
	}
	service, timer, err := systemdUnits(job, s.binary(), time.Now())
	if err != nil {
		return err
	}
	dir := systemdUserDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	base := systemdBase(job.ID)
	if err := os.WriteFile(filepath.Join(dir, base+".service"), []byte(service), 0o644); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(dir, base+".timer"), []byte(timer), 0o644); err != nil {
		return err
	}
	if out, err := runSystemctl("--user", "daemon-reload"); err != nil {
		return fmt.Errorf("systemctl daemon-reload failed: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	if out, err := runSystemctl("--user", "enable", "--now", base+".timer"); err != nil {
		return fmt.Errorf("systemctl enable timer failed: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (s Scheduler) Disarm(id string) error {
	s.unregisterCrontab(id)
	base := systemdBase(id)
	dir := systemdUserDir()
	// Do not pass --now: the scheduled run calls this while it is the unit's own
	// process, and stopping it here would kill the runner before it finishes.
	_, _ = runSystemctl("--user", "disable", base+".timer")
	_ = os.Remove(filepath.Join(dir, base+".timer"))
	_ = os.Remove(filepath.Join(dir, base+".service"))
	_, _ = runSystemctl("--user", "daemon-reload")
	return nil
}

func (s Scheduler) Unregister(id string) error {
	s.unregisterCrontab(id)
	base := systemdBase(id)
	dir := systemdUserDir()
	_, _ = runSystemctl("--user", "disable", "--now", base+".timer")
	_ = os.Remove(filepath.Join(dir, base+".timer"))
	_ = os.Remove(filepath.Join(dir, base+".service"))
	_, _ = runSystemctl("--user", "daemon-reload")
	return nil
}

func (s Scheduler) matchingUnits() []string {
	entries, err := os.ReadDir(systemdUserDir())
	if err != nil {
		return nil
	}
	prefix := fmt.Sprintf("opensider-automation-%s-", productName())
	var out []string
	for _, entry := range entries {
		name := entry.Name()
		if strings.HasPrefix(name, prefix) && (strings.HasSuffix(name, ".service") || strings.HasSuffix(name, ".timer")) {
			out = append(out, name)
		}
	}
	return out
}

func (s Scheduler) Sync(jobs []CronJob) error {
	for _, job := range jobs {
		if job.Enabled {
			if err := s.Register(job); err != nil {
				return err
			}
		}
	}
	enabled := map[string]bool{}
	for _, job := range jobs {
		if job.Enabled {
			enabled[systemdBase(job.ID)+".service"] = true
			enabled[systemdBase(job.ID)+".timer"] = true
		}
	}
	if hasSystemctl() {
		for _, name := range s.matchingUnits() {
			if enabled[name] {
				continue
			}
			base := strings.TrimSuffix(strings.TrimSuffix(name, ".timer"), ".service")
			_, _ = runSystemctl("--user", "disable", "--now", base+".timer")
			_ = os.Remove(filepath.Join(systemdUserDir(), base+".timer"))
			_ = os.Remove(filepath.Join(systemdUserDir(), base+".service"))
		}
		_, _ = runSystemctl("--user", "daemon-reload")
	}
	return nil
}

func (s Scheduler) Cleanup() error {
	for _, name := range s.matchingUnits() {
		base := strings.TrimSuffix(strings.TrimSuffix(name, ".timer"), ".service")
		_, _ = runSystemctl("--user", "disable", "--now", base+".timer")
		_ = os.Remove(filepath.Join(systemdUserDir(), base+".timer"))
		_ = os.Remove(filepath.Join(systemdUserDir(), base+".service"))
	}
	if out, err := exec.Command("crontab", "-l").Output(); err == nil {
		marker := fmt.Sprintf("# opensider-automation:%s:", productName())
		lines := []string{}
		for _, old := range strings.Split(strings.TrimRight(string(out), "\n"), "\n") {
			if strings.Contains(old, marker) {
				continue
			}
			if old != "" {
				lines = append(lines, old)
			}
		}
		cmd := exec.Command("crontab", "-")
		cmd.Stdin = strings.NewReader(strings.Join(lines, "\n") + "\n")
		_ = cmd.Run()
	}
	_, _ = runSystemctl("--user", "daemon-reload")
	return nil
}
