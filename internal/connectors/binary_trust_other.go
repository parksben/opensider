//go:build !darwin

package connectors

func prepareConnectorBinary(command, binary string) string {
	return binary
}
