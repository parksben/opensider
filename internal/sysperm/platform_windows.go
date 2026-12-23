//go:build windows

package sysperm

import (
	"fmt"
	"os/exec"
	"strings"
)

func autoOnboardingSupported() bool { return false }

func platformHelperMain(args []string) {}

func platformRun(args []string, timeoutMs int) (int, error) {
	return runDirect(args)
}

func microphoneDenied() bool {
	for _, key := range []string{
		`HKCU\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone`,
		`HKCU\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged`,
	} {
		out, err := exec.Command("reg", "query", key, "/v", "Value").Output()
		if err != nil {
			continue
		}
		text := strings.ToLower(string(out))
		if strings.Contains(text, "deny") {
			return true
		}
	}
	return false
}

func platformReport(locale string) Report {
	zh := IsChinese(locale)
	report := Report{Platform: currentPlatform(), NativeHelper: false}
	micStatus := StatusNotRequired
	micDetail := "Windows controls desktop microphone access globally in Settings."
	if zh {
		micDetail = "Windows 在系统设置里统一控制桌面应用的麦克风访问。"
	}
	if microphoneDenied() {
		micStatus = StatusNeedsAction
		if zh {
			micDetail = "桌面应用的麦克风访问已在 Windows 设置中被关闭。"
		} else {
			micDetail = "Desktop microphone access is turned off in Windows Settings."
		}
	}
	report.Rows = []Row{
		{Capability: Microphone, Status: micStatus, Detail: micDetail, Action: "open_settings"},
		{Capability: Screen, Status: StatusNotRequired, Detail: detail(zh,
			"Windows does not require a per-app screen recording permission.",
			"Windows 没有按应用的录屏授权，屏幕采集可直接使用。")},
		{Capability: Accessibility, Status: StatusNotRequired, Detail: detail(zh,
			"Windows UI automation needs no Accessibility permission; elevated commands use UAC.",
			"Windows UI 自动化不需要辅助功能授权；需要管理员权限时走标准 UAC。")},
		{Capability: Automation, Status: StatusNotRequired, Detail: detail(zh,
			"Windows automation needs no persistent permission; UAC may prompt for elevation.",
			"Windows 自动化无需持久授权；提权时会出现标准 UAC 提示。")},
	}
	report.Note = detail(zh,
		"Windows has no macOS-style draggable permission onboarding; microphone privacy can be opened from Settings.",
		"Windows 没有 macOS 式拖拽授权窗口；可在系统设置里检查麦克风隐私开关。")
	return report
}

func platformOpen(capabilities []Capability, locale string) (Report, error) {
	report := platformReport(locale)
	// Opening the microphone privacy pane is the useful settings deep link on Windows.
	if containsCapability(capabilities, Microphone) {
		if err := exec.Command("rundll32", "url.dll,FileProtocolHandler", "ms-settings:privacy-microphone").Start(); err != nil {
			return report, fmt.Errorf("open microphone settings: %w", err)
		}
		report.Opened = true
	}
	return report, nil
}

func containsCapability(list []Capability, target Capability) bool {
	for _, capability := range list {
		if capability == target {
			return true
		}
	}
	return false
}
