package sysperm

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"runtime"
	"strings"
)

type Capability string

const (
	Microphone    Capability = "microphone"
	Screen        Capability = "screen"
	Accessibility Capability = "accessibility"
	Automation    Capability = "automation"
)

var orderedCapabilities = []Capability{Microphone, Screen, Accessibility, Automation}

type Status string

const (
	StatusGranted     Status = "granted"
	StatusNeedsAction Status = "needs_action"
	StatusNotRequired Status = "not_required"
	StatusUnknown     Status = "unknown"
	StatusUnsupported Status = "unsupported"
)

type Row struct {
	Capability Capability `json:"capability"`
	Status     Status     `json:"status"`
	Detail     string     `json:"detail,omitempty"`
	Action     string     `json:"action,omitempty"`
}

type Report struct {
	Platform     string `json:"platform"`
	HelperPath   string `json:"helperPath,omitempty"`
	NativeHelper bool   `json:"nativeHelper"`
	Rows         []Row  `json:"rows"`
	Note         string `json:"note,omitempty"`
	Opened       bool   `json:"opened,omitempty"`
	Error        string `json:"error,omitempty"`
}

func AllCapabilities() []Capability {
	return append([]Capability(nil), orderedCapabilities...)
}

func ParseCapabilities(values []string) ([]Capability, error) {
	wanted := map[Capability]bool{}
	for _, raw := range values {
		for _, piece := range strings.Split(raw, ",") {
			value := strings.ToLower(strings.TrimSpace(piece))
			if value == "" {
				continue
			}
			switch value {
			case "all", "*":
				for _, capability := range orderedCapabilities {
					wanted[capability] = true
				}
			case "mic", "microphone", "audio":
				wanted[Microphone] = true
			case "screen", "screen-recording", "screencapture", "display":
				wanted[Screen] = true
			case "accessibility", "ax":
				wanted[Accessibility] = true
			case "automation", "apple-events", "appleevents":
				wanted[Automation] = true
			default:
				return nil, fmt.Errorf("unknown permission %q", piece)
			}
		}
	}
	out := make([]Capability, 0, len(wanted))
	for _, capability := range orderedCapabilities {
		if wanted[capability] {
			out = append(out, capability)
		}
	}
	return out, nil
}

func detail(zh bool, en, cn string) string {
	if zh {
		return cn
	}
	return en
}

func IsChinese(locale string) bool {
	value := strings.ToLower(strings.TrimSpace(locale))
	return strings.HasPrefix(value, "zh")
}

func StatusReport(locale string) Report {
	return platformReport(locale)
}

func Open(capabilities []Capability, locale string) (Report, error) {
	if len(capabilities) == 0 {
		capabilities = AllCapabilities()
	}
	return platformOpen(capabilities, locale)
}

// Ensure checks the requested capabilities and opens onboarding only when a
// capability is known to need user action. It returns opened=true if it tried.
func Ensure(capabilities []Capability, locale string) (Report, bool, error) {
	report := platformReport(locale)
	if !autoOnboardingSupported() || len(capabilities) == 0 {
		return report, false, nil
	}
	requested := map[Capability]bool{}
	for _, capability := range capabilities {
		requested[capability] = true
	}
	var missing []Capability
	for _, row := range report.Rows {
		if !requested[row.Capability] {
			continue
		}
		if row.Status == StatusNeedsAction || (row.Capability == Automation && row.Status == StatusUnknown) {
			missing = append(missing, row.Capability)
		}
	}
	if len(missing) == 0 {
		return report, false, nil
	}
	next, err := platformOpen(missing, locale)
	return next, true, err
}

func rowStatus(report Report, capability Capability) Status {
	for _, row := range report.Rows {
		if row.Capability == capability {
			return row.Status
		}
	}
	return StatusUnknown
}

func hasCapability(list []Capability, capability Capability) bool {
	for _, item := range list {
		if item == capability {
			return true
		}
	}
	return false
}

func appendCapability(list []Capability, capability Capability) []Capability {
	if hasCapability(list, capability) {
		return list
	}
	return append(list, capability)
}

func sortCapabilities(list []Capability) []Capability {
	set := map[Capability]bool{}
	for _, capability := range list {
		set[capability] = true
	}
	out := make([]Capability, 0, len(set))
	for _, capability := range orderedCapabilities {
		if set[capability] {
			out = append(out, capability)
		}
	}
	return out
}

// CapabilitiesForUpdate inspects an ACP tool_call update for commands that need
// macOS system permissions. Only initial tool_call frames are considered and
// edit/read-style tools are ignored to avoid matching file contents.
func CapabilitiesForUpdate(update map[string]any) []Capability {
	if update == nil || strings.TrimSpace(strValue(update["sessionUpdate"])) != "tool_call" {
		return nil
	}
	kind := strings.ToLower(strings.TrimSpace(strValue(update["kind"])))
	command := extractCommand(update["rawInput"])
	if command == "" {
		command = strings.TrimSpace(strValue(update["command"]))
	}
	if command == "" {
		if !isExecuteKind(kind) {
			return nil
		}
		command = strings.TrimSpace(strValue(update["title"]))
		if raw, err := json.Marshal(update["rawInput"]); err == nil && len(raw) > 2 {
			command += " " + string(raw)
		}
	}
	if command == "" {
		return nil
	}
	return detectCapabilities(command)
}

func isExecuteKind(kind string) bool {
	if kind == "" {
		return true
	}
	for _, word := range []string{"execute", "shell", "command", "terminal", "bash", "run"} {
		if strings.Contains(kind, word) {
			return true
		}
	}
	return false
}

func extractCommand(raw any) string {
	switch value := raw.(type) {
	case string:
		return strings.TrimSpace(value)
	case []any:
		parts := make([]string, 0, len(value))
		for _, item := range value {
			if text, ok := item.(string); ok && strings.TrimSpace(text) != "" {
				parts = append(parts, text)
			}
		}
		return strings.Join(parts, " ")
	case map[string]any:
		for _, key := range []string{"command", "cmd", "shell", "script"} {
			if item, ok := value[key]; ok {
				if text := extractCommand(item); text != "" {
					return text
				}
			}
		}
		for _, key := range []string{"input", "params", "arguments", "args"} {
			if item, ok := value[key]; ok {
				if text := extractCommand(item); text != "" {
					return text
				}
			}
		}
	}
	return ""
}

func detectCapabilities(command string) []Capability {
	text := strings.ToLower(strings.ReplaceAll(command, "\\", "/"))
	var caps []Capability

	if strings.Contains(text, "screencapture") || strings.Contains(text, "screencapturekit") ||
		strings.Contains(text, "screen capture") || strings.Contains(text, "screen-record") {
		caps = appendCapability(caps, Screen)
	}
	if strings.Contains(text, "x11grab") || strings.Contains(text, "gdigrab") ||
		strings.Contains(text, "kmsgrab") || strings.Contains(text, "pipewire") {
		caps = appendCapability(caps, Screen)
	}
	if strings.Contains(text, "avfoundation") {
		video, audio := avfoundationInputs(command)
		if video || !audio {
			caps = appendCapability(caps, Screen)
		}
		if audio || !video {
			caps = appendCapability(caps, Microphone)
		}
	}
	if strings.Contains(text, "arecord") || strings.Contains(text, "parecord") ||
		strings.Contains(text, "pw-record") || strings.Contains(text, "afrecord") ||
		(strings.Contains(text, "sox") && strings.Contains(text, "coreaudio")) ||
		(strings.Contains(text, "ffmpeg") &&
			(strings.Contains(text, "-f pulse") || strings.Contains(text, "-f alsa") ||
				strings.Contains(text, "-f coreaudio") || strings.Contains(text, "-f dshow"))) {
		if !strings.Contains(text, "avfoundation") {
			caps = appendCapability(caps, Microphone)
		}
	}
	if strings.Contains(text, "osascript") {
		caps = appendCapability(caps, Automation)
	}
	if strings.Contains(text, "system events") || strings.Contains(text, "keystroke") ||
		strings.Contains(text, "key code") || strings.Contains(text, "ui element") ||
		strings.Contains(text, "cliclick") || strings.Contains(text, "xdotool") ||
		strings.Contains(text, "ydotool") || strings.Contains(text, "pyautogui") ||
		(strings.Contains(text, "osascript") && strings.Contains(text, "click at")) {
		caps = appendCapability(caps, Accessibility)
	}
	if strings.Contains(text, "tell application") && !hasCapability(caps, Automation) {
		caps = appendCapability(caps, Automation)
	}
	return sortCapabilities(caps)
}

// avfoundationInputs looks at ffmpeg `-i` arguments: "0" (video),
// ":0" (audio), "0:0" (both), with `none` as the empty side.
func avfoundationInputs(command string) (video bool, audio bool) {
	fields := strings.Fields(command)
	foundInput := false
	for index := 0; index < len(fields); index += 1 {
		if fields[index] != "-i" || index+1 >= len(fields) {
			continue
		}
		spec := strings.Trim(fields[index+1], `"'`)
		if spec == "" {
			continue
		}
		foundInput = true
		if !strings.Contains(spec, ":") {
			if spec != "none" {
				video = true
			}
			continue
		}
		parts := strings.SplitN(spec, ":", 2)
		if parts[0] != "" && parts[0] != "none" {
			video = true
		}
		if parts[1] != "" && parts[1] != "none" {
			audio = true
		}
	}
	if !foundInput {
		return true, true
	}
	return video, audio
}

func strValue(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

// RunCLI implements `opensider permissions ...` (also exposed by the VS Code host).
func RunCLI(args []string) int {
	if len(args) == 0 || args[0] == "-h" || args[0] == "--help" || args[0] == "help" {
		printUsage(os.Stdout)
		return 0
	}
	subcommand := args[0]
	rest := args[1:]
	locale := ""
	jsonOut := false
	timeoutMs := 0
	var capabilityArgs []string
	var commandArgs []string
	collectCommand := false

	for index := 0; index < len(rest); index += 1 {
		arg := rest[index]
		if collectCommand {
			commandArgs = append(commandArgs, arg)
			continue
		}
		switch {
		case arg == "--":
			collectCommand = true
		case arg == "--json":
			jsonOut = true
		case arg == "--lang" && index+1 < len(rest):
			index += 1
			locale = rest[index]
		case strings.HasPrefix(arg, "--lang="):
			locale = strings.TrimPrefix(arg, "--lang=")
		case arg == "--timeout" && index+1 < len(rest):
			index += 1
			fmt.Sscanf(rest[index], "%d", &timeoutMs)
		case strings.HasPrefix(arg, "--timeout="):
			fmt.Sscanf(strings.TrimPrefix(arg, "--timeout="), "%d", &timeoutMs)
		case strings.HasPrefix(arg, "-"):
			fmt.Fprintf(os.Stderr, "unknown flag: %s\n", arg)
			return 2
		default:
			capabilityArgs = append(capabilityArgs, arg)
		}
	}

	switch subcommand {
	case "status", "report":
		report := StatusReport(locale)
		return writeReport(report, jsonOut, locale)
	case "open", "request", "ensure":
		capabilities, err := ParseCapabilities(capabilityArgs)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 2
		}
		var report Report
		if subcommand == "ensure" && len(capabilities) > 0 {
			report, _, err = Ensure(capabilities, locale)
		} else {
			report, err = Open(capabilities, locale)
		}
		if err != nil {
			report.Error = err.Error()
			writeReport(report, true, locale)
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
		return writeReport(report, jsonOut, locale)
	case "run":
		if len(commandArgs) == 0 {
			fmt.Fprintln(os.Stderr, "usage: opensider permissions run -- <command> [args...]")
			return 2
		}
		code, err := runCommand(commandArgs, timeoutMs)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			if code == 0 {
				code = 1
			}
		}
		return code
	default:
		fmt.Fprintf(os.Stderr, "unknown permissions command: %s\n", subcommand)
		printUsage(os.Stderr)
		return 2
	}
}

func writeReport(report Report, jsonOut bool, locale string) int {
	if jsonOut {
		raw, err := json.MarshalIndent(report, "", "  ")
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
		fmt.Println(string(raw))
	} else {
		printReport(os.Stdout, report, IsChinese(locale))
	}
	if report.Error != "" {
		return 1
	}
	return 0
}

func printUsage(w io.Writer) {
	fmt.Fprintln(w, "usage:")
	fmt.Fprintln(w, "  opensider permissions status [--json] [--lang zh|en]")
	fmt.Fprintln(w, "  opensider permissions open [--lang zh|en] [microphone screen accessibility automation]")
	fmt.Fprintln(w, "  opensider permissions ensure [--lang zh|en] <capabilities...>")
	fmt.Fprintln(w, "  opensider permissions run [--timeout ms] -- <command> [args...]")
}

func printReport(w io.Writer, report Report, zh bool) {
	if zh {
		fmt.Fprintf(w, "平台: %s\n", report.Platform)
		if report.HelperPath != "" {
			fmt.Fprintf(w, "权限辅助: %s\n", report.HelperPath)
		}
		for _, row := range report.Rows {
			fmt.Fprintf(w, "  %-14s %s", capabilityLabel(row.Capability, true), statusLabel(row.Status, true))
			if row.Detail != "" {
				fmt.Fprintf(w, " — %s", row.Detail)
			}
			fmt.Fprintln(w)
		}
		if report.Opened {
			fmt.Fprintln(w, "已打开权限引导。")
		}
		if report.Note != "" {
			fmt.Fprintln(w, report.Note)
		}
		if report.Error != "" {
			fmt.Fprintf(w, "错误: %s\n", report.Error)
		}
		return
	}
	fmt.Fprintf(w, "Platform: %s\n", report.Platform)
	if report.HelperPath != "" {
		fmt.Fprintf(w, "Helper: %s\n", report.HelperPath)
	}
	for _, row := range report.Rows {
		fmt.Fprintf(w, "  %-14s %s", capabilityLabel(row.Capability, false), statusLabel(row.Status, false))
		if row.Detail != "" {
			fmt.Fprintf(w, " — %s", row.Detail)
		}
		fmt.Fprintln(w)
	}
	if report.Opened {
		fmt.Fprintln(w, "Permission helper opened.")
	}
	if report.Note != "" {
		fmt.Fprintln(w, report.Note)
	}
	if report.Error != "" {
		fmt.Fprintf(w, "Error: %s\n", report.Error)
	}
}

func capabilityLabel(capability Capability, zh bool) string {
	if zh {
		switch capability {
		case Microphone:
			return "麦克风"
		case Screen:
			return "屏幕录制"
		case Accessibility:
			return "辅助功能"
		case Automation:
			return "自动化"
		}
	}
	switch capability {
	case Microphone:
		return "Microphone"
	case Screen:
		return "Screen Recording"
	case Accessibility:
		return "Accessibility"
	case Automation:
		return "Automation"
	}
	return string(capability)
}

func statusLabel(status Status, zh bool) string {
	if zh {
		switch status {
		case StatusGranted:
			return "已授权"
		case StatusNeedsAction:
			return "需要授权"
		case StatusNotRequired:
			return "无需额外权限"
		case StatusUnknown:
			return "请在设置中确认"
		case StatusUnsupported:
			return "不可用"
		}
	}
	switch status {
	case StatusGranted:
		return "Granted"
	case StatusNeedsAction:
		return "Needs permission"
	case StatusNotRequired:
		return "No extra permission needed"
	case StatusUnknown:
		return "Check in Settings"
	case StatusUnsupported:
		return "Unavailable"
	}
	return string(status)
}

var errNoCommand = errors.New("no command")

func runCommand(args []string, timeoutMs int) (int, error) {
	if len(args) == 0 {
		return 2, errNoCommand
	}
	return platformRun(args, timeoutMs)
}

func runDirect(args []string) (int, error) {
	cmd := exec.Command(args[0], args[1:]...)
	cmd.Stdin = os.Stdin
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	if err := cmd.Run(); err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			return exitErr.ExitCode(), nil
		}
		return 1, err
	}
	return 0, nil
}

func HelperMain(args []string) {
	runtime.LockOSThread()
	platformHelperMain(args)
}

func currentPlatform() string {
	return runtime.GOOS
}
