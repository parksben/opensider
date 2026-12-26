//go:build darwin && cgo

package sysperm

import (
	"context"
	"debug/macho"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	_ "embed"

	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/paths"
)

/*
#cgo CFLAGS: -x objective-c -fobjc-arc -Wno-deprecated-declarations
#cgo LDFLAGS: -framework AppKit -framework Foundation -framework AVFoundation -framework ApplicationServices -framework CoreGraphics
#include <stdlib.h>
#include <string.h>

#import <Cocoa/Cocoa.h>
#import <AVFoundation/AVFoundation.h>
#import <ApplicationServices/ApplicationServices.h>
#import <CoreGraphics/CoreGraphics.h>

static int opensider_perm_audio_status(void) {
  AVAuthorizationStatus status = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
  if (status == AVAuthorizationStatusAuthorized) return 0;
  if (status == AVAuthorizationStatusNotDetermined || status == AVAuthorizationStatusDenied || status == AVAuthorizationStatusRestricted) return 1;
  return 3;
}

static int opensider_perm_screen_status(void) {
  return CGPreflightScreenCaptureAccess() ? 0 : 1;
}

static int opensider_perm_accessibility_status(void) {
  return AXIsProcessTrusted() ? 0 : 1;
}

static int opensider_perm_automation_status(void) {
  const char *bundle = "com.apple.systemevents";
  AEAddressDesc target;
  OSStatus create = AECreateDesc(typeApplicationBundleID, bundle, (long)strlen(bundle), &target);
  if (create != noErr) return 3;
  OSStatus status = AEDeterminePermissionToAutomateTarget(&target, typeWildCard, typeWildCard, false);
  AEDisposeDesc(&target);
  if (status == noErr) return 0;
  if (status == errAEEventNotPermitted || status == errAEEventWouldRequireUserConsent) return 1;
  return 3;
}

static int opensider_perm_status(int cap) {
  switch (cap) {
    case 0: return opensider_perm_audio_status();
    case 1: return opensider_perm_screen_status();
    case 2: return opensider_perm_accessibility_status();
    case 3: return opensider_perm_automation_status();
    default: return 3;
  }
}

static NSString *opensider_perm_settings_url(int cap) {
  switch (cap) {
    case 0: return @"x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";
    case 1: return @"x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";
    case 2: return @"x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";
    case 3: return @"x-apple.systempreferences:com.apple.preference.security?Privacy_Automation";
    default: return nil;
  }
}

static void opensider_perm_open_settings(int cap) {
  NSString *url = opensider_perm_settings_url(cap);
  if (url) [[NSWorkspace sharedWorkspace] openURL:[NSURL URLWithString:url]];
}

static void opensider_perm_request(int cap) {
  switch (cap) {
    case 0: {
      [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL granted) { (void)granted; }];
      break;
    }
    case 1: {
      CGRequestScreenCaptureAccess();
      break;
    }
    case 2: {
      NSDictionary *options = @{(__bridge id)kAXTrustedCheckOptionPrompt: @YES};
      AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)options);
      break;
    }
    case 3: {
      // Ask System Events for consent so macOS registers the Helper in the Automation
      // list; that pane does not accept dragged app bundles.
      dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        const char *bundle = "com.apple.systemevents";
        AEAddressDesc target;
        if (AECreateDesc(typeApplicationBundleID, bundle, (long)strlen(bundle), &target) == noErr) {
          (void)AEDeterminePermissionToAutomateTarget(&target, typeWildCard, typeWildCard, true);
          AEDisposeDesc(&target);
        }
      });
      break;
    }
    default:
      break;
  }
}

@interface OpenSiderPermDragView : NSImageView <NSDraggingSource>
@property (nonatomic, copy) NSString *bundlePath;
@end
@implementation OpenSiderPermDragView
- (BOOL)acceptsFirstMouse:(NSEvent *)event { (void)event; return YES; }
- (void)mouseDown:(NSEvent *)event {
  if (!self.bundlePath) return;
  NSImage *image = self.image ?: [[NSWorkspace sharedWorkspace] iconForFile:self.bundlePath];
  NSPasteboardItem *item = [[NSPasteboardItem alloc] init];
  NSURL *url = [NSURL fileURLWithPath:self.bundlePath];
  [item setString:url.absoluteString forType:NSPasteboardTypeFileURL];
  NSDraggingItem *dragItem = [[NSDraggingItem alloc] initWithPasteboardWriter:item];
  [dragItem setDraggingFrame:self.bounds contents:image];
  [self beginDraggingSessionWithItems:@[dragItem] event:event source:self];
}
- (NSDragOperation)draggingSession:(NSDraggingSession *)session sourceOperationMaskForDraggingContext:(NSDraggingContext)context {
  (void)session; (void)context;
  return NSDragOperationCopy;
}
- (BOOL)ignoreModifierKeysForDraggingSession:(NSDraggingSession *)session { (void)session; return YES; }
@end

@interface OpenSiderPermActionTarget : NSObject
@property (nonatomic) int capability;
@property (nonatomic, copy) NSString *bundlePath;
- (void)openSettings:(id)sender;
- (void)reveal:(id)sender;
- (void)close:(id)sender;
@end
@implementation OpenSiderPermActionTarget
- (void)openSettings:(id)sender {
  (void)sender;
  int cap = self.capability;
  opensider_perm_request(cap);
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.6 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    opensider_perm_open_settings(cap);
  });
}
- (void)reveal:(id)sender {
  (void)sender;
  if (self.bundlePath.length > 0) {
    [[NSWorkspace sharedWorkspace] activateFileViewerSelectingURLs:@[[NSURL fileURLWithPath:self.bundlePath]]];
  }
}
- (void)close:(id)sender { (void)sender; [NSApp terminate:nil]; }
@end

@interface OpenSiderPermAppDelegate : NSObject <NSApplicationDelegate>
@end
@implementation OpenSiderPermAppDelegate
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { (void)sender; return YES; }
@end

static NSTextField *opensider_perm_text(NSString *text, CGFloat size, BOOL bold, NSColor *color, NSRect frame) {
  NSTextField *label = [[NSTextField alloc] initWithFrame:frame];
  label.editable = NO;
  label.selectable = NO;
  label.bezeled = NO;
  label.drawsBackground = NO;
  label.stringValue = text ?: @"";
  label.font = bold ? [NSFont boldSystemFontOfSize:size] : [NSFont systemFontOfSize:size];
  label.textColor = color ?: [NSColor labelColor];
  label.lineBreakMode = NSLineBreakByWordWrapping;
  label.maximumNumberOfLines = 0;
  return label;
}

static void opensider_perm_show_ui(const char *jsonC, const char *bundlePathC) {
  @autoreleasepool {
    NSString *jsonText = jsonC ? [NSString stringWithUTF8String:jsonC] : @"{}";
    NSData *jsonData = [jsonText dataUsingEncoding:NSUTF8StringEncoding];
    NSDictionary *spec = jsonData ? [NSJSONSerialization JSONObjectWithData:jsonData options:0 error:nil] : nil;
    if (![spec isKindOfClass:[NSDictionary class]]) spec = @{};
    NSString *bundlePath = bundlePathC ? [NSString stringWithUTF8String:bundlePathC] : @"";
    if (bundlePath.length == 0) bundlePath = spec[@"bundlePath"] ?: @"";
    NSArray *rows = [spec[@"rows"] isKindOfClass:[NSArray class]] ? spec[@"rows"] : @[];
    int requestMask = [spec[@"requestMask"] intValue];
    int openCap = [spec[@"openCap"] intValue];

    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    static OpenSiderPermAppDelegate *delegate = nil;
    if (!delegate) delegate = [[OpenSiderPermAppDelegate alloc] init];
    [NSApp setDelegate:delegate];

    CGFloat height = 330.0 + 80.0 * (CGFloat)rows.count;
    NSRect frame = NSMakeRect(0, 0, 620, height);
    NSWindow *window = [[NSWindow alloc] initWithContentRect:frame
        styleMask:(NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable)
        backing:NSBackingStoreBuffered defer:NO];
    window.title = spec[@"title"] ?: @"OpenSider permissions";
    window.level = NSNormalWindowLevel;
    window.releasedWhenClosed = NO;
    NSView *root = [window contentView];
    CGFloat top = height - 26;

    [root addSubview:opensider_perm_text(spec[@"title"] ?: @"", 18, YES, nil, NSMakeRect(24, top - 24, 572, 26))];
    [root addSubview:opensider_perm_text(spec[@"subtitle"] ?: @"", 12, NO, [NSColor secondaryLabelColor], NSMakeRect(24, top - 78, 572, 46))];

    OpenSiderPermDragView *iconView = [[OpenSiderPermDragView alloc] initWithFrame:NSMakeRect(24, top - 186, 96, 96)];
    iconView.bundlePath = bundlePath;
    iconView.image = [[NSWorkspace sharedWorkspace] iconForFile:bundlePath];
    iconView.imageScaling = NSImageScaleProportionallyUpOrDown;
    [root addSubview:iconView];
    [root addSubview:opensider_perm_text(spec[@"dragHint"] ?: @"", 12, NO, [NSColor secondaryLabelColor], NSMakeRect(140, top - 168, 456, 64))];

    NSMutableArray<OpenSiderPermActionTarget *> *targets = [NSMutableArray array];
    CGFloat rowsTop = top - 206;
    for (NSUInteger i = 0; i < rows.count; i += 1) {
      NSDictionary *row = rows[i];
      if (![row isKindOfClass:[NSDictionary class]]) continue;
      CGFloat y = rowsTop - 80.0 * (CGFloat)i - 72;
      int cap = [row[@"cap"] intValue];
      [root addSubview:opensider_perm_text(row[@"name"] ?: @"", 13, YES, nil, NSMakeRect(24, y + 42, 170, 20))];
      [root addSubview:opensider_perm_text(row[@"detail"] ?: @"", 11, NO, [NSColor secondaryLabelColor], NSMakeRect(24, y + 2, 360, 36))];
      OpenSiderPermActionTarget *target = [[OpenSiderPermActionTarget alloc] init];
      target.capability = cap;
      target.bundlePath = bundlePath;
      [targets addObject:target];
      NSButton *button = [NSButton buttonWithTitle:(row[@"status"] ?: @"") target:target action:@selector(openSettings:)];
      button.frame = NSMakeRect(410, y + 34, 186, 28);
      button.font = [NSFont systemFontOfSize:12];
      button.bezelStyle = NSBezelStyleRounded;
      button.enabled = [row[@"showAction"] boolValue];
      [root addSubview:button];
    }

    OpenSiderPermActionTarget *common = [[OpenSiderPermActionTarget alloc] init];
    common.bundlePath = bundlePath;
    common.capability = 1;
    [targets addObject:common];
    NSButton *reveal = [NSButton buttonWithTitle:(spec[@"revealLabel"] ?: @"Reveal in Finder") target:common action:@selector(reveal:)];
    reveal.frame = NSMakeRect(24, 20, 160, 28);
    [root addSubview:reveal];
    NSButton *done = [NSButton buttonWithTitle:(spec[@"doneLabel"] ?: @"Done") target:common action:@selector(close:)];
    done.frame = NSMakeRect(500, 20, 98, 28);
    [root addSubview:done];

    [window center];
    [window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];

    for (int cap = 0; cap < 4; cap += 1) {
      if (requestMask & (1 << cap)) opensider_perm_request(cap);
    }
    if (openCap >= 0 && openCap < 4) {
      int cap = openCap;
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.6 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        opensider_perm_open_settings(cap);
      });
    }
    [NSApp run];
  }
}
*/
import "C"

//go:embed app_icon.icns
var appIcon []byte

const (
	helperBundleID        = "com.opensider.permission-helper"
	helperProtocolVersion = "2"
	helperExecutableName  = "opensider-permission-helper"
	helperAppName         = "OpenSider Permission Helper.app"
	helperUILockName      = "permission-helper-ui.lock"
)

type helperStatusRow struct {
	Capability Capability `json:"capability"`
	Status     Status     `json:"status"`
}

type helperExecRequest struct {
	Command    string   `json:"command"`
	Args       []string `json:"args"`
	Dir        string   `json:"dir"`
	Env        []string `json:"env"`
	TimeoutMs  int      `json:"timeoutMs"`
	ResultPath string   `json:"resultPath"`
}

type helperExecResult struct {
	Stdout   string `json:"stdout"`
	Stderr   string `json:"stderr"`
	ExitCode int    `json:"exitCode"`
	Error    string `json:"error,omitempty"`
}

type helperUIRow struct {
	Cap        int    `json:"cap"`
	Name       string `json:"name"`
	Status     string `json:"status"`
	Detail     string `json:"detail"`
	ShowAction bool   `json:"showAction"`
}

type helperUISpec struct {
	Title       string        `json:"title"`
	Subtitle    string        `json:"subtitle"`
	DragHint    string        `json:"dragHint"`
	OpenLabel   string        `json:"openLabel"`
	RevealLabel string        `json:"revealLabel"`
	DoneLabel   string        `json:"doneLabel"`
	BundlePath  string        `json:"bundlePath"`
	Rows        []helperUIRow `json:"rows"`
	RequestMask int           `json:"requestMask"`
	OpenCap     int           `json:"openCap"`
}

func autoOnboardingSupported() bool { return true }

func helperAppPath() string {
	return filepath.Join(paths.Home(), ".opensider", "runtime", helperAppName)
}

func helperBinaryPath(app string) string {
	return filepath.Join(app, "Contents", "MacOS", helperExecutableName)
}

func helperVersionPath(app string) string {
	return filepath.Join(app, "Contents", "Resources", "helper-version")
}

func helperUILockPath() string {
	return filepath.Join(filepath.Dir(helperAppPath()), helperUILockName)
}

// tryLockHelperUI takes a non-blocking exclusive flock that keeps a single
// permission guide window alive across helper instances and host processes.
func tryLockHelperUI() (func(), bool) {
	path := helperUILockPath()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return func() {}, true
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return func() {}, true
	}
	if err := syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		_ = file.Close()
		return nil, false
	}
	return func() {
		_ = syscall.Flock(int(file.Fd()), syscall.LOCK_UN)
		_ = file.Close()
	}, true
}

func helperUIActive() bool {
	release, ok := tryLockHelperUI()
	if !ok {
		return true
	}
	release()
	return false
}

// helperMinOS returns the minimum macOS version encoded in a thin Mach-O binary.
func helperMinOS(path string) (uint32, bool) {
	file, err := macho.Open(path)
	if err != nil {
		return 0, false
	}
	defer file.Close()
	for _, load := range file.Loads {
		raw := load.Raw()
		if len(raw) < 16 {
			continue
		}
		switch file.ByteOrder.Uint32(raw[0:4]) {
		case 0x32: // LC_BUILD_VERSION
			if file.ByteOrder.Uint32(raw[8:12]) != 1 { // PLATFORM_MACOS
				continue
			}
			return file.ByteOrder.Uint32(raw[12:16]), true
		case 0x24: // LC_VERSION_MIN_MACOSX
			return file.ByteOrder.Uint32(raw[8:12]), true
		}
	}
	return 0, false
}

func parseSystemVersion(raw string) (uint32, bool) {
	parts := strings.Split(strings.TrimSpace(raw), ".")
	if len(parts) == 0 || parts[0] == "" {
		return 0, false
	}
	var nums [3]uint64
	for index := 0; index < len(parts) && index < len(nums); index++ {
		value, err := strconv.ParseUint(parts[index], 10, 16)
		if err != nil {
			return 0, false
		}
		nums[index] = value
	}
	return uint32(nums[0]<<16 | nums[1]<<8 | nums[2]), true
}

func currentSystemVersion() (uint32, bool) {
	raw, err := syscall.Sysctl("kern.osproductversion")
	if err != nil {
		return 0, false
	}
	return parseSystemVersion(raw)
}

func versionCompatible(minOS, system uint32) bool {
	if minOS == 0 || system == 0 {
		return true
	}
	return minOS <= system
}

// helperCompatibleWithSystem reports whether an existing Helper bundle can be
// launched by LaunchServices on this macOS version. Helpers linked for a newer
// minimum OS fail `open -n` with kLSIncompatibleSystemVersionErr (-10825).
func helperCompatibleWithSystem(path string) bool {
	minOS, ok := helperMinOS(path)
	if !ok {
		return true
	}
	system, ok := currentSystemVersion()
	if !ok {
		return true
	}
	return versionCompatible(minOS, system)
}

var helperEnsureMu sync.Mutex

func ensureHelperApp() (string, error) {
	helperEnsureMu.Lock()
	defer helperEnsureMu.Unlock()

	app := helperAppPath()
	if marker, err := os.ReadFile(helperVersionPath(app)); err == nil &&
		strings.TrimSpace(string(marker)) == helperProtocolVersion {
		if st, err := os.Stat(helperBinaryPath(app)); err == nil && !st.IsDir() {
			if helperCompatibleWithSystem(helperBinaryPath(app)) {
				clearQuarantine(app)
				return app, nil
			}
			log.Log("permission helper minimum macOS version is newer than current system; rebuilding")
		}
	}

	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	if strings.Contains(exe, helperAppName) {
		return app, nil
	}

	parent := filepath.Dir(app)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return "", err
	}
	tmp := filepath.Join(parent, fmt.Sprintf(".OpenSider-Helper-build-%d", os.Getpid()))
	_ = os.RemoveAll(tmp)
	contents := filepath.Join(tmp, "Contents")
	macOSDir := filepath.Join(contents, "MacOS")
	resources := filepath.Join(contents, "Resources")
	if err := os.MkdirAll(macOSDir, 0o755); err != nil {
		return "", err
	}
	if err := os.MkdirAll(resources, 0o755); err != nil {
		return "", err
	}
	if err := copyFile(exe, filepath.Join(macOSDir, helperExecutableName), 0o755); err != nil {
		_ = os.RemoveAll(tmp)
		return "", err
	}
	if err := os.WriteFile(filepath.Join(resources, "AppIcon.icns"), appIcon, 0o644); err != nil {
		_ = os.RemoveAll(tmp)
		return "", err
	}
	if err := os.WriteFile(filepath.Join(resources, "helper-version"), []byte(helperProtocolVersion+"\n"), 0o644); err != nil {
		_ = os.RemoveAll(tmp)
		return "", err
	}
	if err := os.WriteFile(filepath.Join(contents, "Info.plist"), []byte(helperInfoPlist()), 0o644); err != nil {
		_ = os.RemoveAll(tmp)
		return "", err
	}

	output, err := exec.Command(
		"codesign", "--force", "--sign", "-", "--identifier", helperBundleID,
		"--timestamp=none", tmp,
	).CombinedOutput()
	if err != nil {
		_ = os.RemoveAll(tmp)
		return "", fmt.Errorf("sign helper: %w: %s", err, strings.TrimSpace(string(output)))
	}
	if err := os.RemoveAll(app); err != nil {
		_ = os.RemoveAll(tmp)
		return "", err
	}
	if err := os.Rename(tmp, app); err != nil {
		_ = os.RemoveAll(tmp)
		return "", err
	}
	// A host launched from a browser/VS Code can inherit a quarantine flag from the
	// responsible app; without clearing it LaunchServices translocates the bundle into
	// AppTranslocation and Gatekeeper stalls the helper before dyld reaches Go main.
	clearQuarantine(app)
	// LaunchServices cannot resolve a freshly replaced bundle for tccutil until it has
	// been launched once. Warm it with a status query so the reset below actually clears
	// stale old-cdhash records instead of silently hitting "No such bundle identifier".
	warmHelperRegistration(app)
	// Replacing the ad-hoc signed helper changes its cdhash-based TCC identity. Clear
	// any old records for this bundle so System Settings cannot keep showing a stale
	// enabled row that no longer matches the current helper.
	if err := resetHelperTCC(allPermissionServices()); err != nil {
		log.Log("permission helper tcc reset after rebuild failed: " + err.Error())
	} else {
		writeHelperTCCResetMarker()
	}
	log.Log("permission helper prepared: " + app)
	return app, nil
}

// warmHelperRegistration launches a freshly built Helper once so LaunchServices
// registers its bundle ID before tccutil reset resolves it.
func warmHelperRegistration(app string) {
	tmp, err := os.CreateTemp("", "opensider-perm-register-*.json")
	if err != nil {
		return
	}
	statusPath := tmp.Name()
	_ = tmp.Close()
	_ = os.Remove(statusPath)
	defer os.Remove(statusPath)
	if out, err := exec.Command("open", "-n", app, "--args", "--permission-helper", "--status-file", statusPath).CombinedOutput(); err != nil {
		log.Log("permission helper registration launch failed: " + err.Error() + " " + strings.TrimSpace(string(out)))
		return
	}
	for attempt := 0; attempt < 60; attempt += 1 {
		if info, err := os.Stat(statusPath); err == nil && info.Size() > 0 {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func clearQuarantine(app string) {
	_ = exec.Command("/usr/bin/xattr", "-dr", "com.apple.quarantine", app).Run()
}

func copyFile(src, dest string, mode os.FileMode) error {
	raw, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	if err := os.WriteFile(dest, raw, mode); err != nil {
		return err
	}
	return os.Chmod(dest, mode)
}

func helperInfoPlist() string {
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>OpenSider Permission Helper</string>
  <key>CFBundleExecutable</key>
  <string>` + helperExecutableName + `</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>` + helperBundleID + `</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>OpenSider Permission Helper</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>OpenSider uses the microphone to record audio for your requested task.</string>
  <key>NSCameraUsageDescription</key>
  <string>OpenSider uses the camera for your requested task.</string>
  <key>NSAppleEventsUsageDescription</key>
  <string>OpenSider controls other apps to run your requested automation.</string>
  <key>NSScreenCaptureUsageDescription</key>
  <string>OpenSider records the screen for your requested task.</string>
</dict>
</plist>
`
}

func appBundleFromExecutable() string {
	exe, err := os.Executable()
	if err != nil {
		return helperAppPath()
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	// .../App.app/Contents/MacOS/exe -> .../App.app
	contents := filepath.Dir(filepath.Dir(exe))
	if filepath.Base(contents) == "Contents" {
		return filepath.Dir(contents)
	}
	return helperAppPath()
}

func capabilityIndex(capability Capability) int {
	for index, item := range orderedCapabilities {
		if item == capability {
			return index
		}
	}
	return -1
}

func statusCodeToStatus(code int) Status {
	switch code {
	case 0:
		return StatusGranted
	case 1:
		return StatusNeedsAction
	case 2:
		return StatusNotRequired
	default:
		return StatusUnknown
	}
}

const (
	helperTCCResetVersion = "2"
	helperTCCResetFile    = "helper-tcc-reset"
)

func helperTCCResetMarkerPath() string {
	return filepath.Join(filepath.Dir(helperAppPath()), helperTCCResetFile)
}

func permissionServiceName(capability Capability) string {
	switch capability {
	case Microphone:
		return "Microphone"
	case Screen:
		return "ScreenCapture"
	case Accessibility:
		return "Accessibility"
	case Automation:
		return "AppleEvents"
	default:
		return ""
	}
}

func allPermissionServices() []string {
	services := make([]string, 0, len(orderedCapabilities))
	for _, capability := range orderedCapabilities {
		if name := permissionServiceName(capability); name != "" {
			services = append(services, name)
		}
	}
	return services
}

func staleTCCServices(statuses map[Capability]Status) []string {
	return staleTCCServicesFor(orderedCapabilities, statuses)
}

// staleTCCServicesFor returns the TCC services to clear for the requested
// capabilities whose live helper status is still needs_action. macOS can keep
// showing an old ad-hoc-signed Helper record's switch as enabled even though
// the current cdhash is no longer trusted; clearing that bundle's record
// before opening System Settings lets the user grant against the current
// Helper instead of facing an already-on switch that cannot be toggled on.
func staleTCCServicesFor(capabilities []Capability, statuses map[Capability]Status) []string {
	seen := map[string]bool{}
	var services []string
	for _, capability := range capabilities {
		if statuses[capability] != StatusNeedsAction {
			continue
		}
		name := permissionServiceName(capability)
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		services = append(services, name)
	}
	return services
}

// resetStaleTCCBeforeAuthorize clears stale needs_action records for the
// capabilities the user just asked to authorize. It never touches granted or
// unknown capabilities, so valid grants stay intact.
func resetStaleTCCBeforeAuthorize(capabilities []Capability, statuses map[Capability]Status) {
	services := staleTCCServicesFor(capabilities, statuses)
	if len(services) == 0 {
		return
	}
	if err := resetHelperTCC(services); err != nil {
		log.Log("permission helper stale tcc reset before authorize failed: " + err.Error())
		return
	}
	log.Log("permission helper stale tcc reset before authorize: " + strings.Join(services, ","))
}

func resetHelperTCC(services []string) error {
	var firstErr error
	for _, service := range services {
		if service == "" {
			continue
		}
		out, err := exec.Command("/usr/bin/tccutil", "reset", service, helperBundleID).CombinedOutput()
		if err != nil {
			text := strings.TrimSpace(string(out))
			// A missing LaunchServices registration does not mean there is no stale
			// record: tccutil cannot resolve the bundle ID until it has been launched
			// once. Report it so the caller retries instead of silently keeping an
			// old-cdhash TCC entry (Accessibility especially) forever.
			log.Log("permission helper tcc reset " + service + " failed: " + err.Error() + " " + text)
			if firstErr == nil {
				firstErr = fmt.Errorf("reset %s: %w: %s", service, err, text)
			}
		}
	}
	return firstErr
}

func helperTCCResetDone() bool {
	raw, err := os.ReadFile(helperTCCResetMarkerPath())
	return err == nil && strings.TrimSpace(string(raw)) == helperTCCResetVersion
}

func writeHelperTCCResetMarker() {
	if err := os.WriteFile(helperTCCResetMarkerPath(), []byte(helperTCCResetVersion+"\n"), 0o644); err != nil {
		log.Log("permission helper tcc reset marker failed: " + err.Error())
	}
}

func maybeResetStaleHelperTCC(statuses map[Capability]Status) {
	if helperTCCResetDone() {
		return
	}
	services := staleTCCServices(statuses)
	if len(services) > 0 {
		if err := resetHelperTCC(services); err != nil {
			return
		}
	}
	writeHelperTCCResetMarker()
}

func automationTargetRunning() bool {
	return exec.Command("/usr/bin/pgrep", "-x", "System Events").Run() == nil
}

func ensureAutomationTargetRunning() {
	if automationTargetRunning() {
		return
	}
	if out, err := exec.Command("/usr/bin/open", "-g", "-a", "System Events").CombinedOutput(); err != nil {
		log.Log("launch System Events for automation permission failed: " + err.Error() + " " + strings.TrimSpace(string(out)))
		return
	}
	for attempt := 0; attempt < 30; attempt += 1 {
		if automationTargetRunning() {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func helperStatusMap() (map[Capability]Status, error) {
	app, err := ensureHelperApp()
	if err != nil {
		return nil, err
	}
	// AEDeterminePermissionToAutomateTarget only works against a running target;
	// without System Events the helper reports unknown and askUserIfNeeded cannot prompt.
	ensureAutomationTargetRunning()
	tmp, err := os.CreateTemp("", "opensider-perm-status-*.json")
	if err != nil {
		return nil, err
	}
	statusPath := tmp.Name()
	_ = tmp.Close()
	defer os.Remove(statusPath)

	// Launch through LaunchServices so TCC attributes the query to the Helper bundle.
	// Do not use `open -W`: a status helper exits immediately and newer macOS versions
	// intermittently fail to wait on it (kevent / Unable to block on applications).
	var launchErr error
	var launchOutput string
	if out, err := exec.Command("open", "-n", app, "--args", "--permission-helper", "--status-file", statusPath).CombinedOutput(); err != nil {
		launchErr = err
		launchOutput = strings.TrimSpace(string(out))
		log.Log("permission helper status launch failed: " + err.Error() + " " + launchOutput)
	}
	var rows []helperStatusRow
	for attempts := 0; attempts < 60; attempts += 1 {
		raw, readErr := os.ReadFile(statusPath)
		if readErr == nil && len(raw) > 0 {
			if err := json.Unmarshal(raw, &rows); err == nil && len(rows) > 0 {
				result := map[Capability]Status{}
				for _, row := range rows {
					result[row.Capability] = row.Status
				}
				maybeResetStaleHelperTCC(result)
				return result, nil
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	if launchErr != nil {
		return nil, fmt.Errorf("query helper status: %w: %s", launchErr, launchOutput)
	}
	return nil, errors.New("query helper status: permission helper did not return statuses")
}

func platformReport(locale string) Report {
	zh := IsChinese(locale)
	report := Report{Platform: currentPlatform(), HelperPath: helperAppPath(), NativeHelper: true}
	statuses, err := helperStatusMap()
	if err != nil {
		report.Error = err.Error()
		for _, capability := range orderedCapabilities {
			detail := detailText(zh, capability, StatusUnsupported)
			report.Rows = append(report.Rows, Row{Capability: capability, Status: StatusUnsupported, Detail: detail})
		}
		return report
	}
	for _, capability := range orderedCapabilities {
		status := statuses[capability]
		if status == "" {
			status = StatusUnknown
		}
		report.Rows = append(report.Rows, Row{
			Capability: capability,
			Status:     status,
			Detail:     detailText(zh, capability, status),
			Action:     "open_settings",
		})
	}
	report.Note = detailText(zh, "", StatusUnknown)
	return report
}

func detailText(zh bool, capability Capability, status Status) string {
	if capability == "" {
		if zh {
			return "系统权限授予 OpenSider Permission Helper.app；授权后重新打开此窗口刷新状态。若刚替换过 Helper 或版本更新，macOS 可能要求重新授权。"
		}
		return "Permissions are granted to OpenSider Permission Helper.app; reopen this window to refresh. Replacing the Helper or updating may require macOS permission again."
	}
	if zh {
		switch capability {
		case Microphone:
			if status == StatusGranted {
				return "OpenSider Permission Helper 已获麦克风权限。"
			}
			return "请允许 OpenSider Permission Helper 使用麦克风。"
		case Screen:
			if status == StatusGranted {
				return "OpenSider Permission Helper 已获屏幕录制权限。"
			}
			return "请把图标拖进或允许屏幕录制；授权后可能需要重新打开 Helper。"
		case Accessibility:
			if status == StatusGranted {
				return "OpenSider Permission Helper 已获辅助功能权限。"
			}
			return "请把图标拖进或勾选辅助功能，以便控制 System Events / 键盘鼠标。"
		case Automation:
			if status == StatusGranted {
				return "OpenSider Permission Helper 已获 System Events 自动化权限。"
			}
			return "首次控制其它 App 时系统会单独询问；也可在自动化设置里允许。"
		}
	}
	switch capability {
	case Microphone:
		if status == StatusGranted {
			return "OpenSider Permission Helper is allowed to use the microphone."
		}
		return "Allow OpenSider Permission Helper to use the microphone."
	case Screen:
		if status == StatusGranted {
			return "OpenSider Permission Helper is allowed to record the screen."
		}
		return "Drag the icon into or enable Screen Recording; reopening the Helper may be required."
	case Accessibility:
		if status == StatusGranted {
			return "OpenSider Permission Helper is allowed to use Accessibility."
		}
		return "Drag the icon into or enable Accessibility for System Events / keyboard and mouse control."
	case Automation:
		if status == StatusGranted {
			return "OpenSider Permission Helper can automate System Events."
		}
		return "macOS asks per target App on first control; allow it in Automation settings if needed."
	}
	return ""
}

func localStatusMap() map[Capability]Status {
	out := map[Capability]Status{}
	for index, capability := range orderedCapabilities {
		out[capability] = statusCodeToStatus(int(C.opensider_perm_status(C.int(index))))
	}
	return out
}

func buildUISpec(statuses map[Capability]Status, capabilities []Capability, locale, app string, autoOpen bool) helperUISpec {
	zh := IsChinese(locale)
	spec := helperUISpec{
		Title:       "OpenSider permissions",
		Subtitle:    "Allow OpenSider Permission Helper to use the system permissions below. Click a row's button to grant access or open the matching Settings pane.",
		DragHint:    "Drag the icon into Settings panes that accept drops; you can also Reveal in Finder and drag it from there.",
		OpenLabel:   "Open Settings",
		RevealLabel: "Reveal in Finder",
		DoneLabel:   "Done",
		BundlePath:  app,
		OpenCap:     -1,
	}
	if zh {
		spec.Title = "OpenSider 系统权限"
		spec.Subtitle = "允许 OpenSider Permission Helper 访问下面列出的系统权限。点击每行按钮授权或打开对应系统设置。"
		spec.DragHint = "支持拖入的系统设置面板可直接拖拽图标；也可点「在访达中显示」后从访达拖入。"
		spec.OpenLabel = "打开设置"
		spec.RevealLabel = "在访达中显示"
		spec.DoneLabel = "完成"
	}
	requested := map[Capability]bool{}
	if len(capabilities) == 0 {
		capabilities = AllCapabilities()
	}
	for _, capability := range capabilities {
		requested[capability] = true
	}
	for _, capability := range orderedCapabilities {
		if !requested[capability] {
			continue
		}
		status := statuses[capability]
		if status == "" {
			status = StatusUnknown
		}
		index := capabilityIndex(capability)
		spec.Rows = append(spec.Rows, helperUIRow{
			Cap:        index,
			Name:       capabilityLabel(capability, zh),
			Status:     statusLabel(status, zh),
			Detail:     detailText(zh, capability, status),
			ShowAction: status == StatusNeedsAction || status == StatusUnknown,
		})
		if autoOpen && status == StatusNeedsAction && spec.OpenCap < 0 {
			spec.OpenCap = index
			spec.RequestMask |= 1 << uint(index)
		}
	}
	if autoOpen && spec.OpenCap < 0 && len(spec.Rows) == 1 {
		first := spec.Rows[0]
		if first.Status != statusLabel(StatusGranted, zh) &&
			first.Status != statusLabel(StatusNotRequired, zh) &&
			first.Status != statusLabel(StatusUnsupported, zh) {
			spec.OpenCap = first.Cap
			spec.RequestMask |= 1 << uint(first.Cap)
		}
	}
	if len(spec.Rows) == 0 {
		spec.Rows = append(spec.Rows, helperUIRow{
			Cap:        capabilityIndex(Microphone),
			Name:       capabilityLabel(Microphone, zh),
			Status:     statusLabel(StatusUnknown, zh),
			Detail:     detailText(zh, Microphone, StatusUnknown),
			ShowAction: true,
		})
	}
	return spec
}

func platformOpen(capabilities []Capability, locale string) (Report, error) {
	report := platformReport(locale)
	if report.Error != "" {
		return report, errors.New(report.Error)
	}
	app, err := ensureHelperApp()
	if err != nil {
		report.Error = err.Error()
		return report, err
	}
	statuses := map[Capability]Status{}
	for _, row := range report.Rows {
		statuses[row.Capability] = row.Status
	}
	if helperUIActive() {
		log.Log("permission helper UI already open; skipping duplicate window")
		report.Opened = true
		return report, nil
	}
	requested := capabilities
	if len(requested) == 0 {
		requested = AllCapabilities()
	}
	resetStaleTCCBeforeAuthorize(requested, statuses)
	spec := buildUISpec(statuses, capabilities, locale, app, true)
	raw, err := json.Marshal(spec)
	if err != nil {
		report.Error = err.Error()
		return report, err
	}
	specFile, err := os.CreateTemp("", "opensider-perm-ui-*.json")
	if err != nil {
		report.Error = err.Error()
		return report, err
	}
	specPath := specFile.Name()
	if _, err := specFile.Write(raw); err != nil {
		_ = specFile.Close()
		_ = os.Remove(specPath)
		report.Error = err.Error()
		return report, err
	}
	_ = specFile.Close()
	ensureAutomationTargetRunning()
	if err := exec.Command("open", "-n", app, "--args", "--permission-helper", "--ui-spec-file", specPath).Run(); err != nil {
		_ = os.Remove(specPath)
		report.Error = err.Error()
		return report, err
	}
	report.Opened = true
	return report, nil
}

func helperUIFromArgs(args []string) error {
	specPath := ""
	specJSON := ""
	for index := 0; index < len(args); index += 1 {
		switch args[index] {
		case "--ui-spec-file":
			if index+1 < len(args) {
				specPath = args[index+1]
				index += 1
			}
		case "--ui-spec":
			if index+1 < len(args) {
				specJSON = args[index+1]
				index += 1
			}
		}
	}
	release, ok := tryLockHelperUI()
	if !ok {
		if specPath != "" {
			_ = os.Remove(specPath)
		}
		log.Log("permission helper UI already open; ignoring duplicate launch")
		return nil
	}
	defer release()
	var spec helperUISpec
	if specPath != "" {
		raw, err := os.ReadFile(specPath)
		_ = os.Remove(specPath)
		if err != nil {
			return err
		}
		if err := json.Unmarshal(raw, &spec); err != nil {
			return err
		}
	} else if specJSON != "" {
		if err := json.Unmarshal([]byte(specJSON), &spec); err != nil {
			return err
		}
	} else {
		spec = buildUISpec(localStatusMap(), AllCapabilities(), "", appBundleFromExecutable(), false)
	}
	if spec.BundlePath == "" {
		spec.BundlePath = appBundleFromExecutable()
	}
	raw, err := json.Marshal(spec)
	if err != nil {
		return err
	}
	jsonC := C.CString(string(raw))
	bundleC := C.CString(spec.BundlePath)
	defer C.free(unsafe.Pointer(jsonC))
	defer C.free(unsafe.Pointer(bundleC))
	C.opensider_perm_show_ui(jsonC, bundleC)
	return nil
}

func helperStatusFromArgs(args []string) error {
	statusPath := ""
	for index := 0; index < len(args); index += 1 {
		if args[index] == "--status-file" && index+1 < len(args) {
			statusPath = args[index+1]
			index += 1
		}
	}
	if statusPath == "" {
		return errors.New("missing --status-file")
	}
	rows := make([]helperStatusRow, 0, len(orderedCapabilities))
	for index, capability := range orderedCapabilities {
		rows = append(rows, helperStatusRow{
			Capability: capability,
			Status:     statusCodeToStatus(int(C.opensider_perm_status(C.int(index)))),
		})
	}
	raw, err := json.Marshal(rows)
	if err != nil {
		return err
	}
	return os.WriteFile(statusPath, raw, 0o600)
}

func helperExecFromArgs(args []string) error {
	requestPath := ""
	for index := 0; index < len(args); index += 1 {
		if args[index] == "--exec-request" && index+1 < len(args) {
			requestPath = args[index+1]
			index += 1
		}
	}
	if requestPath == "" {
		return errors.New("missing --exec-request")
	}
	raw, err := os.ReadFile(requestPath)
	if err != nil {
		return err
	}
	var request helperExecRequest
	if err := json.Unmarshal(raw, &request); err != nil {
		return err
	}
	result := helperExecResult{}
	if strings.TrimSpace(request.Command) == "" {
		result.Error = "empty command"
		result.ExitCode = 2
	} else {
		var ctx context.Context
		var cancel context.CancelFunc
		if request.TimeoutMs > 0 {
			ctx, cancel = context.WithTimeout(context.Background(), time.Duration(request.TimeoutMs)*time.Millisecond)
		} else {
			ctx, cancel = context.WithCancel(context.Background())
		}
		defer cancel()
		cmd := exec.CommandContext(ctx, request.Command, request.Args...)
		if request.Dir != "" {
			cmd.Dir = request.Dir
		}
		if len(request.Env) > 0 {
			cmd.Env = request.Env
		}
		var stdout, stderr strings.Builder
		cmd.Stdout = &stdout
		cmd.Stderr = &stderr
		if runErr := cmd.Run(); runErr != nil {
			result.Error = runErr.Error()
			var exitErr *exec.ExitError
			if errors.As(runErr, &exitErr) {
				result.ExitCode = exitErr.ExitCode()
				result.Error = ""
			} else {
				result.ExitCode = 1
			}
		}
		result.Stdout = stdout.String()
		result.Stderr = stderr.String()
	}
	out, err := json.Marshal(result)
	if err != nil {
		return err
	}
	if request.ResultPath == "" {
		return errors.New("missing resultPath")
	}
	return os.WriteFile(request.ResultPath, out, 0o600)
}

func helperUIRequestFromArgs(args []string) error {
	return helperUIFromArgs(args)
}

func platformHelperMain(args []string) {
	mode := ""
	for _, arg := range args {
		switch arg {
		case "--status-file":
			mode = "status"
		case "--exec-request":
			mode = "exec"
		case "--ui-spec", "--ui":
			mode = "ui"
		}
	}
	var err error
	switch mode {
	case "status":
		err = helperStatusFromArgs(args)
	case "exec":
		err = helperExecFromArgs(args)
	default:
		err = helperUIFromArgs(args)
	}
	if err != nil {
		log.Log("permission helper error: " + err.Error())
		os.Exit(1)
	}
}

func platformRun(args []string, timeoutMs int) (int, error) {
	if len(args) == 0 {
		return 2, errNoCommand
	}
	app, err := ensureHelperApp()
	if err != nil {
		return 1, err
	}
	dir, err := os.Getwd()
	if err != nil {
		dir = ""
	}
	work, err := os.MkdirTemp("", "opensider-perm-exec-*")
	if err != nil {
		return 1, err
	}
	defer os.RemoveAll(work)
	requestPath := filepath.Join(work, "request.json")
	resultPath := filepath.Join(work, "result.json")
	request := helperExecRequest{
		Command:    args[0],
		Args:       args[1:],
		Dir:        dir,
		Env:        os.Environ(),
		TimeoutMs:  timeoutMs,
		ResultPath: resultPath,
	}
	raw, err := json.Marshal(request)
	if err != nil {
		return 1, err
	}
	if err := os.WriteFile(requestPath, raw, 0o600); err != nil {
		return 1, err
	}
	ctx := context.Background()
	var cancel context.CancelFunc
	if timeoutMs > 0 {
		ctx, cancel = context.WithTimeout(ctx, time.Duration(timeoutMs+10_000)*time.Millisecond)
		defer cancel()
	}
	out, err := exec.CommandContext(ctx, "open", "-W", "-n", app, "--args", "--permission-helper", "--exec-request", requestPath).CombinedOutput()
	if err != nil {
		return 1, fmt.Errorf("helper run failed: %w: %s", err, strings.TrimSpace(string(out)))
	}
	resultRaw, err := os.ReadFile(resultPath)
	if err != nil {
		return 1, fmt.Errorf("helper returned no result: %w", err)
	}
	var result helperExecResult
	if err := json.Unmarshal(resultRaw, &result); err != nil {
		return 1, err
	}
	if result.Stdout != "" {
		fmt.Fprint(os.Stdout, result.Stdout)
	}
	if result.Stderr != "" {
		fmt.Fprint(os.Stderr, result.Stderr)
	}
	if result.Error != "" {
		return result.ExitCode, errors.New(result.Error)
	}
	return result.ExitCode, nil
}
