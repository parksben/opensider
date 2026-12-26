//go:build darwin && cgo

package sysperm

import (
	"os"
	"testing"
)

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

func TestStaleTCCServices(t *testing.T) {
	statuses := map[Capability]Status{
		Microphone:    StatusGranted,
		Screen:        StatusNeedsAction,
		Accessibility: StatusNeedsAction,
		Automation:    StatusUnknown,
	}
	got := staleTCCServices(statuses)
	want := []string{"ScreenCapture", "Accessibility"}
	if len(got) != len(want) {
		t.Fatalf("staleTCCServices = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("staleTCCServices = %v, want %v", got, want)
		}
	}
	all := allPermissionServices()
	if len(all) != 4 {
		t.Fatalf("allPermissionServices = %v, want 4 services", all)
	}
}

func TestStaleTCCServicesForOnlyRequestedNeedsAction(t *testing.T) {
	statuses := map[Capability]Status{
		Microphone:    StatusNeedsAction,
		Screen:        StatusNeedsAction,
		Accessibility: StatusNeedsAction,
		Automation:    StatusUnknown,
	}
	got := staleTCCServicesFor([]Capability{Accessibility}, statuses)
	if len(got) != 1 || got[0] != "Accessibility" {
		t.Fatalf("accessibility-only reset = %v, want [Accessibility]", got)
	}
	got = staleTCCServicesFor([]Capability{Accessibility, Microphone, Automation}, statuses)
	want := []string{"Accessibility", "Microphone"}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("requested stale reset = %v, want %v", got, want)
	}
	if got := staleTCCServicesFor([]Capability{Automation}, statuses); len(got) != 0 {
		t.Fatalf("unknown capability must not be reset: %v", got)
	}
	if got := staleTCCServicesFor([]Capability{Screen}, map[Capability]Status{Screen: StatusGranted}); len(got) != 0 {
		t.Fatalf("granted capability must not be reset: %v", got)
	}
}

func TestParseSystemVersion(t *testing.T) {
	cases := []struct {
		raw  string
		want uint32
		ok   bool
	}{
		{"15.6.1", 15<<16 | 6<<8 | 1, true},
		{"26.0", 26 << 16, true},
		{"", 0, false},
		{"15.x", 0, false},
	}
	for _, item := range cases {
		got, ok := parseSystemVersion(item.raw)
		if ok != item.ok || got != item.want {
			t.Fatalf("parseSystemVersion(%q) = %#x, %v; want %#x, %v", item.raw, got, ok, item.want, item.ok)
		}
	}
}

func TestVersionCompatible(t *testing.T) {
	sys15 := uint32(15<<16 | 6<<8 | 1)
	min26 := uint32(26 << 16)
	min13 := uint32(13 << 16)
	if versionCompatible(min26, sys15) {
		t.Fatalf("macOS 26 helper must not be compatible with 15.6.1")
	}
	if !versionCompatible(min26, min26) {
		t.Fatalf("same min OS must be compatible")
	}
	if !versionCompatible(min13, sys15) {
		t.Fatalf("macOS 13 helper must be compatible with 15.6.1")
	}
	if !versionCompatible(0, sys15) || !versionCompatible(min26, 0) {
		t.Fatalf("unknown versions must default to compatible")
	}
}

func TestHelperMinOSReadsCurrentExecutable(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	minOS, ok := helperMinOS(exe)
	if !ok || minOS == 0 {
		t.Fatalf("helperMinOS(%s) = %#x, %v; want a Mach-O minimum OS", exe, minOS, ok)
	}
}

func TestHelperUILockIsExclusive(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	release, ok := tryLockHelperUI()
	if !ok {
		t.Fatal("first helper UI lock failed")
	}
	if release2, ok2 := tryLockHelperUI(); ok2 {
		release2()
		t.Fatal("second helper UI lock should be blocked while held")
	}
	if !helperUIActive() {
		t.Fatal("helperUIActive should report true while lock is held")
	}
	release()
	if helperUIActive() {
		t.Fatal("helperUIActive should report false after lock release")
	}
	release2, ok := tryLockHelperUI()
	if !ok {
		t.Fatal("helper UI lock failed after release")
	}
	release2()
}
