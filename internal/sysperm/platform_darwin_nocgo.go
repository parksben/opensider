//go:build darwin && !cgo

package sysperm

import "errors"

func autoOnboardingSupported() bool { return false }

func platformHelperMain(args []string) {}

func platformRun(args []string, timeoutMs int) (int, error) {
	return runDirect(args)
}

func platformReport(locale string) Report {
	zh := IsChinese(locale)
	rows := make([]Row, 0, len(orderedCapabilities))
	for _, capability := range orderedCapabilities {
		detail := "This build was compiled without macOS permission helper support (requires CGO)."
		if zh {
			detail = "当前构建未包含 macOS 权限 Helper 支持（需要 CGO）。"
		}
		rows = append(rows, Row{Capability: capability, Status: StatusUnsupported, Detail: detail})
	}
	return Report{Platform: currentPlatform(), NativeHelper: false, Rows: rows}
}

func platformOpen(capabilities []Capability, locale string) (Report, error) {
	return platformReport(locale), errors.New("macOS permission helper requires CGO")
}
