//go:build windows

package automation

import (
	"encoding/binary"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf16"
)

func taskName(id string) string {
	return `\OpenSider\` + productName() + `\Automation\` + safeID(id)
}

func taskPrefix() string {
	return `\OpenSider\` + productName() + `\Automation\`
}

func runSchtasks(args ...string) ([]byte, error) {
	out, err := exec.Command("schtasks", args...).CombinedOutput()
	return out, err
}

func writeUTF16File(path string, text string) error {
	units := utf16.Encode([]rune("\ufeff" + text))
	data := make([]byte, 2+len(units)*2)
	binary.LittleEndian.PutUint16(data[:2], 0xFEFF)
	for i, u := range units {
		binary.LittleEndian.PutUint16(data[2+i*2:], u)
	}
	return os.WriteFile(path, data, 0o600)
}

func (s Scheduler) Register(job CronJob) error {
	xmlText, err := windowsTaskXML(job, s.binary(), currentUsername(), time.Now())
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp("", "opensider-task-*.xml")
	if err != nil {
		return err
	}
	path := tmp.Name()
	_ = tmp.Close()
	defer os.Remove(path)
	if err := writeUTF16File(path, xmlText); err != nil {
		return err
	}
	if out, err := runSchtasks("/Create", "/TN", taskName(job.ID), "/XML", path, "/F"); err != nil {
		return fmt.Errorf("schtasks create failed: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (s Scheduler) Unregister(id string) error {
	_, _ = runSchtasks("/Delete", "/TN", taskName(id), "/F")
	return nil
}

func (s Scheduler) Disarm(id string) error {
	// Deleting the current Task Scheduler task does not terminate the running
	// instance, so Unregister is safe here.
	return s.Unregister(id)
}

func (s Scheduler) registeredTaskNames() []string {
	out, err := runSchtasks("/Query", "/FO", "CSV", "/NH")
	if err != nil {
		return nil
	}
	prefix := taskPrefix()
	seen := map[string]bool{}
	var names []string
	for _, line := range strings.Split(string(out), "\n") {
		fields := strings.Split(line, "\",\"")
		if len(fields) == 0 {
			continue
		}
		name := strings.Trim(fields[0], "\"\r ")
		if strings.HasPrefix(strings.ToLower(name), strings.ToLower(prefix)) && !seen[name] {
			seen[name] = true
			names = append(names, name)
		}
	}
	return names
}

func (s Scheduler) Sync(jobs []CronJob) error {
	enabled := map[string]bool{}
	for _, job := range jobs {
		if job.Enabled {
			enabled[strings.ToLower(taskName(job.ID))] = true
			if err := s.Register(job); err != nil {
				return err
			}
		}
	}
	for _, name := range s.registeredTaskNames() {
		if enabled[strings.ToLower(name)] {
			continue
		}
		_, _ = runSchtasks("/Delete", "/TN", name, "/F")
	}
	return nil
}

func (s Scheduler) Cleanup() error {
	for _, name := range s.registeredTaskNames() {
		_, _ = runSchtasks("/Delete", "/TN", name, "/F")
	}
	return nil
}

var _ = filepath.Join
