//go:build !darwin && !linux && !windows

package connectors

import "errors"

func InstallDaemonService(binary string) error {
	return errors.New("background service is not supported on this platform")
}
func UninstallDaemonService() error        { return nil }
func DaemonServiceStatus() (string, error) { return "unsupported", nil }
