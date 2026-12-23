package sysperm

import (
	"fmt"
	"strings"
)

// DefaultCLI returns the browser bridge's permissions-command prefix for the
// platform-specific Agent guidance.
func DefaultCLI(goos string) string {
	if goos == "windows" {
		return `%USERPROFILE%\.opensider\runtime\opensider.exe permissions`
	}
	return `~/.opensider/runtime/opensider permissions`
}

// PromptGuidance returns the single-line [System permissions] block prepended
// to Agent prompts. Keeping it to one line lets the sidebar strip it from
// recovered history like the other ambient context lines.
func PromptGuidance(goos, cli string) string {
	cli = strings.TrimSpace(cli)
	if cli == "" {
		cli = DefaultCLI(goos)
	}
	switch goos {
	case "darwin":
		return fmt.Sprintf(
			"[System permissions] On macOS, microphone, screen recording, accessibility, and Apple Events permissions belong to OpenSider Permission Helper.app, not Chrome, VS Code, or a bare host binary. Before such operations run `%s ensure <capabilities>` with only the needed names (`microphone`, `screen`, `accessibility`, `automation`), or `%s status` to inspect. If the Helper window opens, ask the user to click the status button on its row or drag its icon into the matching System Settings pane when it accepts drops (Automation uses the system prompt), wait for the grant, then retry. Run sensitive commands through `%s run -- <command> [args...]` so macOS TCC attributes them to the Helper. Updates may require granting again.\n\n",
			cli, cli, cli,
		)
	case "windows":
		return fmt.Sprintf(
			"[System permissions] On Windows there is no per-app screen-recording or UI-automation grant, and microphone access is a global privacy setting. Use `%s status` to diagnose; if microphone is denied, run `%s open microphone` to open Windows microphone privacy settings, ask the user to enable microphone access for desktop apps, then retry. Screen capture works directly and elevated actions may show standard UAC. `%s run -- <command> [args...]` executes normally.\n\n",
			cli, cli, cli,
		)
	case "linux":
		return fmt.Sprintf(
			"[System permissions] On Linux there is no unified permission dialog or app-drag authorization. Run `%s status` to diagnose the current session: X11 screen capture and UI automation need no system grant; Wayland screen capture uses the xdg-desktop-portal ScreenCast picker when recording starts and needs the portal installed; Wayland automation needs ydotool/uinput or AT-SPI; audio needs PipeWire/PulseAudio tools. Guide the user from that report and retry after fixing `needs_action` rows; `%s run -- <command> [args...]` executes normally.\n\n",
			cli, cli,
		)
	default:
		return "[System permissions] System permission management is not available on this platform; run commands directly and guide the user if the OS refuses an operation.\n\n"
	}
}

// WorkspaceGuidance returns the platform-specific Markdown section written
// into the browser workspace AGENTS.md / CLAUDE.md.
func WorkspaceGuidance(goos, cli string) string {
	cli = strings.TrimSpace(cli)
	if cli == "" {
		cli = DefaultCLI(goos)
	}
	switch goos {
	case "darwin":
		return fmt.Sprintf(strings.Join([]string{
			"## System permissions",
			"",
			"On macOS, microphone, screen recording, accessibility, and Apple Events automation belong to **OpenSider Permission Helper.app**, not Chrome, VS Code, or the bare opensider binary. Never ask the user to drag the host binary or browser into a permission list.",
			"",
			"1. Before running a task that needs these capabilities, check and request only what is needed with `%s ensure <capabilities>` (`microphone` for audio recording, `screen` for screen capture/recording, `accessibility` for GUI control / System Events / keyboard and mouse, `automation` for Apple Events and `osascript` controlling other apps). Use `%s status` to inspect, and `%s open [capabilities]` only when the user explicitly wants the permission window open.",
			"2. If a capability is missing, OpenSider opens a native Helper window with a draggable icon and the matching System Settings pane. Tell the user to click the row button (or drag the Helper icon when the pane accepts it; Automation uses the system prompt), wait for them to grant it, then retry. Do not keep retrying while the permission is missing.",
			"3. Run permission-sensitive commands through the Helper so macOS TCC attributes them to the Helper's stable identity:",
			"   `%s run -- <command> [args...]`",
			"   Use this for commands such as `ffmpeg`, `screencapture`, `osascript`, and GUI automation tools. Direct child processes inherit Chrome / VS Code's identity and may fail even after the Helper is authorized.",
			"4. Updating or replacing OpenSider can change the helper signature and require granting again. If a retried command is refused, run `%s status`, refresh the Helper window, and guide the user through granting the missing permission again.",
		}, "\n"), cli, cli, cli, cli, cli)
	case "windows":
		return fmt.Sprintf(strings.Join([]string{
			"## System permissions",
			"",
			"This machine runs Windows. Windows has no per-app permission list for screen capture or UI automation and no draggable app authorization; microphone access is a global privacy setting for desktop apps.",
			"",
			"1. Run `%s status` to inspect the current state. `screen`, `accessibility`, and `automation` are normally `not_required`: screen capture works directly, UI automation needs no Accessibility grant, and elevated actions use standard UAC prompts.",
			"2. If `microphone` reports `needs_action`, run `%s open microphone` to open Windows microphone privacy settings. Ask the user to enable microphone access and \"Let desktop apps access your microphone\", then retry the recording task.",
			"3. `%s run -- <command> [args...]` executes normally on Windows; there is no Helper App to authorize. Do not ask the user to drag an OpenSider binary into a permission list.",
		}, "\n"), cli, cli, cli)
	case "linux":
		return fmt.Sprintf(strings.Join([]string{
			"## System permissions",
			"",
			"This machine runs Linux. Linux has no unified permission dialog or app-drag authorization; what is needed depends on X11 vs Wayland and the desktop tools installed.",
			"",
			"1. Run `%s status` to diagnose the current session and read each row's detail.",
			"2. On X11, screen capture and UI automation normally need no system grant. On Wayland, screen capture uses `xdg-desktop-portal` ScreenCast and shows the desktop's screen/window picker when recording starts; if the portal is missing, guide the user to install or enable it. Wayland UI automation needs `ydotool`/uinput (usually the `input` group) or AT-SPI access.",
			"3. Audio recording needs a working PipeWire/PulseAudio server and capture tools; guide the user to install or enable them if the `microphone` row reports `needs_action`.",
			"4. `%s run -- <command> [args...]` executes normally on Linux. Do not ask the user to drag an OpenSider binary into a permission list; guide them from the `status` report and retry after fixing the reported tools or permissions.",
		}, "\n"), cli, cli)
	default:
		return strings.Join([]string{
			"## System permissions",
			"",
			"System permission management is not available on this platform. Run commands directly and guide the user if the operating system refuses an operation.",
		}, "\n")
	}
}
