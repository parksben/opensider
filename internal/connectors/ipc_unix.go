//go:build !windows

package connectors

import (
	"net"
	"os"

	"github.com/parksben/opensider/internal/paths"
)

func listenIPC() (net.Listener, func(), error) {
	if err := os.MkdirAll(paths.ConnectorsDir(), 0o700); err != nil {
		return nil, nil, err
	}
	socket := paths.ConnectorDaemonSocketPath()
	_ = os.Remove(socket)
	listener, err := net.Listen("unix", socket)
	if err != nil {
		return nil, nil, err
	}
	_ = os.Chmod(socket, 0o600)
	cleanup := func() {
		_ = listener.Close()
		_ = os.Remove(socket)
	}
	return listener, cleanup, nil
}

func dialIPC() (net.Conn, error) {
	return net.Dial("unix", paths.ConnectorDaemonSocketPath())
}
