//go:build darwin && cgo

package sysperm

import "testing"

func TestBuildUISpecMergesStatusButtonsAndRequestsAutomation(t *testing.T) {
	statuses := map[Capability]Status{
		Microphone:    StatusGranted,
		Screen:        StatusNeedsAction,
		Accessibility: StatusNotRequired,
		Automation:    StatusNeedsAction,
	}

	auto := buildUISpec(statuses, []Capability{Automation}, "en", "/tmp/helper.app", true)
	if len(auto.Rows) != 1 {
		t.Fatalf("automation rows = %d, want 1", len(auto.Rows))
	}
	row := auto.Rows[0]
	if row.Status != "Needs permission" || !row.ShowAction {
		t.Fatalf("automation row = %+v, want enabled Needs permission button", row)
	}
	if auto.OpenCap != 3 || auto.RequestMask&(1<<3) == 0 {
		t.Fatalf("automation openCap=%d requestMask=%d, want cap 3 request", auto.OpenCap, auto.RequestMask)
	}

	granted := buildUISpec(statuses, []Capability{Microphone}, "en", "/tmp/helper.app", true)
	if len(granted.Rows) != 1 {
		t.Fatalf("granted rows = %d, want 1", len(granted.Rows))
	}
	if granted.Rows[0].Status != "Granted" || granted.Rows[0].ShowAction {
		t.Fatalf("granted row = %+v, want disabled Granted button", granted.Rows[0])
	}
	if granted.OpenCap != -1 || granted.RequestMask != 0 {
		t.Fatalf("granted openCap=%d requestMask=%d, want no prompt", granted.OpenCap, granted.RequestMask)
	}
}
