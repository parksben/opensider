//go:build linux

package sysperm

import (
	"os"
	"os/exec"
	"strings"
)

func autoOnboardingSupported() bool { return false }

func platformHelperMain(args []string) {}

func platformRun(args []string, timeoutMs int) (int, error) {
	return runDirect(args)
}

func hasCommand(name string) bool {
	_, err := exec.LookPath(name)
	return err == nil
}

func waylandSession() bool {
	if strings.TrimSpace(os.Getenv("WAYLAND_DISPLAY")) != "" {
		return true
	}
	return strings.EqualFold(strings.TrimSpace(os.Getenv("XDG_SESSION_TYPE")), "wayland")
}

func platformReport(locale string) Report {
	zh := IsChinese(locale)
	report := Report{Platform: currentPlatform(), NativeHelper: false}

	audioServer := hasCommand("pactl") || hasCommand("wpctl") || hasCommand("pipewire")
	micStatus := StatusNotRequired
	micDetail := "Linux has no per-app microphone grant; check PipeWire/PulseAudio input settings."
	if zh {
		micDetail = "Linux 没有按应用的麦克风授权；请在 PipeWire/PulseAudio 输入设置里确认。"
	}
	if !audioServer {
		micStatus = StatusNeedsAction
		micDetail = detail(zh,
			"No PipeWire/PulseAudio tools detected; install a sound server to record audio.",
			"未检测到 PipeWire/PulseAudio 工具；录音前需要安装声音服务。")
	}

	wayland := waylandSession()
	portal := hasCommand("xdg-desktop-portal") || hasCommand("xdg-desktop-portal-gnome") ||
		hasCommand("xdg-desktop-portal-kde")
	screenStatus := StatusNotRequired
	screenDetail := "X11 screen capture works without a system permission."
	if zh {
		screenDetail = "X11 下屏幕采集无需系统授权。"
	}
	if wayland {
		if portal {
			screenStatus = StatusNotRequired
			screenDetail = detail(zh,
				"Wayland uses xdg-desktop-portal ScreenCast and shows a system picker when recording starts.",
				"Wayland 通过 xdg-desktop-portal ScreenCast 录屏，开始时会弹出系统选择器。")
		} else {
			screenStatus = StatusNeedsAction
			screenDetail = detail(zh,
				"Wayland needs xdg-desktop-portal for screen capture; install/enable the portal.",
				"Wayland 录屏需要 xdg-desktop-portal；请安装并启用 portal。")
		}
	}

	ydotool := hasCommand("ydotool")
	accessibilityStatus := StatusNotRequired
	accessibilityDetail := "X11 UI automation works without a system permission."
	if zh {
		accessibilityDetail = "X11 下 UI 自动化无需系统授权。"
	}
	if wayland {
		if ydotool {
			accessibilityStatus = StatusNotRequired
			accessibilityDetail = detail(zh,
				"Wayland automation uses ydotool/uinput; keep the input permissions configured.",
				"Wayland 自动化使用 ydotool/uinput；请保持 input 设备权限配置。")
		} else {
			accessibilityStatus = StatusNeedsAction
			accessibilityDetail = detail(zh,
				"Wayland automation needs ydotool/uinput (input group) or desktop AT-SPI access.",
				"Wayland 自动化需要 ydotool/uinput（input 用户组）或桌面 AT-SPI 接入。")
		}
	}

	report.Rows = []Row{
		{Capability: Microphone, Status: micStatus, Detail: micDetail, Action: "guide"},
		{Capability: Screen, Status: screenStatus, Detail: screenDetail, Action: "guide"},
		{Capability: Accessibility, Status: accessibilityStatus, Detail: accessibilityDetail, Action: "guide"},
		{Capability: Automation, Status: StatusNotRequired, Detail: detail(zh,
			"Linux automation is handled by X11/Wayland tools; no macOS-style per-app grant exists.",
			"Linux 自动化由 X11/Wayland 工具处理；没有 macOS 式按应用授权。"), Action: "guide"},
	}
	report.Note = detail(zh,
		"Linux has no unified permission dialog; follow the diagnostics above for your session type.",
		"Linux 没有统一权限弹窗；请按上面针对当前会话类型的说明处理。")
	return report
}

func platformOpen(capabilities []Capability, locale string) (Report, error) {
	report := platformReport(locale)
	report.Note = detail(IsChinese(locale),
		report.Note+" Use the diagnostics above or your desktop's settings/package manager.",
		report.Note+" 请按上面的诊断信息或桌面环境设置/包管理器处理。")
	return report, nil
}
