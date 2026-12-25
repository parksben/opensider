package automation

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/parksben/opensider/internal/paths"
)

// Scheduler registers OS-level schedules for jobs using the host binary.
type Scheduler struct {
	Binary string
}

func (s Scheduler) binary() string {
	if strings.TrimSpace(s.Binary) != "" {
		return s.Binary
	}
	if exe, err := os.Executable(); err == nil {
		if resolved, err := filepath.EvalSymlinks(exe); err == nil {
			return resolved
		}
		return exe
	}
	return "opensider"
}

func productName() string {
	base := filepath.Base(paths.SidebarHome())
	if strings.Contains(strings.ToLower(base), "vscode") {
		return "opensider-vscode"
	}
	return "opensider"
}

func automationLabel(id string) string {
	return "com." + productName() + ".automation." + safeID(id)
}

func automationLogPath(id string) string {
	return filepath.Join(Dir(), "logs", safeID(id)+".log")
}

// HostBinary is the stable executable path used by OS-level task registrations.
func HostBinary() string { return Scheduler{}.binary() }

func currentUsername() string {
	if user := os.Getenv("USERDOMAIN"); user != "" {
		if name := os.Getenv("USERNAME"); name != "" {
			return user + "\\" + name
		}
	}
	if out, err := exec.Command("whoami").Output(); err == nil {
		if text := strings.TrimSpace(string(out)); text != "" {
			return text
		}
	}
	if user := os.Getenv("USER"); user != "" {
		return user
	}
	return ""
}
