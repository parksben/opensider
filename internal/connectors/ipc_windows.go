//go:build windows

package connectors

import (
	"net"
	"net/url"
	"os"
	"strings"

	"github.com/parksben/opensider/internal/paths"
)

func listenIPC() (net.Listener, func(), error) {
	if err := os.MkdirAll(paths.ConnectorsDir(), 0o700); err != nil {
		return nil, nil, err
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, nil, err
	}
	addr := listener.Addr().String()
	raw, _ := url.Parse("http://" + addr)
	_ = raw
	if err := os.WriteFile(paths.ConnectorDaemonAddrPath(), []byte(addr), 0o600); err != nil {
		_ = listener.Close()
		return nil, nil, err
	}
	cleanup := func() {
		_ = listener.Close()
		_ = os.Remove(paths.ConnectorDaemonAddrPath())
	}
	return listener, cleanup, nil
}

func dialIPC() (net.Conn, error) {
	raw, err := os.ReadFile(paths.ConnectorDaemonAddrPath())
	if err != nil {
		return nil, err
	}
	addr := strings.TrimSpace(string(raw))
	return net.Dial("tcp", addr)
}
