//go:build darwin

package automation

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/parksben/opensider/internal/paths"
)

func launchAgentsDir() string {
	return filepath.Join(paths.Home(), "Library", "LaunchAgents")
}

func launchdLabelPrefix() string { return "com." + productName() + ".automation." }

func (s Scheduler) plistPath(id string) string {
	return filepath.Join(launchAgentsDir(), automationLabel(id)+".plist")
}

func launchctl(args ...string) ([]byte, error) {
	out, err := exec.Command("launchctl", args...).CombinedOutput()
	return out, err
}

func bootoutLabel(label string) {
	_, _ = launchctl("bootout", fmt.Sprintf("gui/%d/%s", os.Getuid(), label))
}

func (s Scheduler) Register(job CronJob) error {
	if err := os.MkdirAll(launchAgentsDir(), 0o755); err != nil {
		return err
	}
	logPath := automationLogPath(job.ID)
	if err := os.MkdirAll(filepath.Dir(logPath), 0o755); err != nil {
		return err
	}
	plist, err := launchdPlist(job, s.binary(), logPath)
	if err != nil {
		return err
	}
	path := s.plistPath(job.ID)
	label := automationLabel(job.ID)
	bootoutLabel(label)
	if err := os.WriteFile(path, []byte(plist), 0o644); err != nil {
		return err
	}
	if out, err := launchctl("bootstrap", fmt.Sprintf("gui/%d", os.Getuid()), path); err != nil {
		fallbackOut, fallbackErr := launchctl("load", "-w", path)
		if fallbackErr != nil {
			_ = os.Remove(path)
			return fmt.Errorf("launchctl bootstrap failed: %v (%s); fallback load failed: %v (%s)", err, strings.TrimSpace(string(out)), fallbackErr, strings.TrimSpace(string(fallbackOut)))
		}
	}
	return nil
}

func (s Scheduler) Unregister(id string) error {
	label := automationLabel(id)
	bootoutLabel(label)
	_ = os.Remove(s.plistPath(id))
	return nil
}

// Disarm removes the persistent schedule definition without booting out the
// currently running job. The scheduled runner must not call bootout on its own
// LaunchAgent: launchd would terminate the process before it can persist the
// finished run, leaving the task stuck as "running". A subsequent host Sync or
// Unregister cleans up the loaded service.
func (s Scheduler) Disarm(id string) error {
	_ = os.Remove(s.plistPath(id))
	return nil
}

func (s Scheduler) matchingPlists() []string {
	entries, err := os.ReadDir(launchAgentsDir())
	if err != nil {
		return nil
	}
	prefix := launchdLabelPrefix()
	var out []string
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if strings.HasPrefix(name, prefix) && strings.HasSuffix(name, ".plist") {
			out = append(out, filepath.Join(launchAgentsDir(), name))
		}
	}
	return out
}

func (s Scheduler) Sync(jobs []CronJob) error {
	enabled := map[string]bool{}
	for _, job := range jobs {
		if job.Enabled {
			enabled[job.ID] = true
			if err := s.Register(job); err != nil {
				return err
			}
		}
	}
	for _, path := range s.matchingPlists() {
		label := strings.TrimSuffix(filepath.Base(path), ".plist")
		keep := false
		for id := range enabled {
			if automationLabel(id) == label {
				keep = true
				break
			}
		}
		if keep {
			continue
		}
		bootoutLabel(label)
		_ = os.Remove(path)
	}
	return nil
}

func (s Scheduler) Cleanup() error {
	for _, path := range s.matchingPlists() {
		bootoutLabel(strings.TrimSuffix(filepath.Base(path), ".plist"))
		_ = os.Remove(path)
	}
	return nil
}
