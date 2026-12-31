package acp

import "testing"

func TestNewClientLeavesPolicyEmptyForAcpDrivenPermissions(t *testing.T) {
	c := New(Launch{}, Handlers{})
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.policy != "" {
		t.Fatalf("new client policy = %q, want empty so Agent-advertised permissions stay untouched", c.policy)
	}
}
