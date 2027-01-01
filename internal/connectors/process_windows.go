//go:build windows

package connectors

import (
	"os/exec"
	"strconv"
	"syscall"
)

func detachProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x00000008}
}

func prepareConsumerProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x00000200}
}

func terminateConsumerProcess(pid int) {
	if pid <= 0 {
		return
	}
	_ = exec.Command("taskkill", "/PID", strconv.Itoa(pid), "/T", "/F").Run()
}

func killConsumerProcess(pid int) {
	terminateConsumerProcess(pid)
}

func terminateDaemonProcess(pid int) {
	if pid <= 0 {
		return
	}
	_ = exec.Command("taskkill", "/PID", strconv.Itoa(pid), "/T").Run()
}

func killDaemonProcess(pid int) {
	if pid <= 0 {
		return
	}
	_ = exec.Command("taskkill", "/PID", strconv.Itoa(pid), "/T", "/F").Run()
}

func consumerProcessGroupMatches(pgid int, marker string) bool {
	return pgid > 0 && processAlive(pgid)
}
