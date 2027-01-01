//go:build !windows

package connectors

import (
	"os/exec"
	"strconv"
	"strings"
	"syscall"
)

func detachProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
}

func prepareConsumerProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
}

func terminateConsumerProcess(pid int) {
	if pid <= 0 {
		return
	}
	_ = syscall.Kill(-pid, syscall.SIGTERM)
}

func killConsumerProcess(pid int) {
	if pid <= 0 {
		return
	}
	_ = syscall.Kill(-pid, syscall.SIGKILL)
}

func terminateDaemonProcess(pid int) {
	if pid <= 0 {
		return
	}
	_ = syscall.Kill(pid, syscall.SIGTERM)
}

func killDaemonProcess(pid int) {
	if pid <= 0 {
		return
	}
	_ = syscall.Kill(pid, syscall.SIGKILL)
}

func consumerProcessGroupMatches(pgid int, marker string) bool {
	if pgid <= 0 {
		return false
	}
	out, err := exec.Command("ps", "-axo", "pgid=,command=").Output()
	if err != nil {
		return false
	}
	target := strconv.Itoa(pgid)
	for _, line := range strings.Split(string(out), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 || fields[0] != target {
			continue
		}
		command := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(line), fields[0]))
		if strings.Contains(command, "lark-cli") &&
			strings.Contains(command, "event") &&
			strings.Contains(command, "consume") &&
			(marker == "" || strings.Contains(command, marker)) {
			return true
		}
	}
	return false
}
