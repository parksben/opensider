//go:build !darwin && !windows && !linux

package sysperm

func autoOnboardingSupported() bool { return false }

func platformHelperMain(args []string) {}

func platformRun(args []string, timeoutMs int) (int, error) {
	return runDirect(args)
}

func platformReport(locale string) Report {
	zh := IsChinese(locale)
	rows := make([]Row, 0, len(orderedCapabilities))
	for _, capability := range orderedCapabilities {
		detail := "System permissions are not managed on this platform."
		if zh {
			detail = "当前平台没有需要单独授予的系统权限。"
		}
		rows = append(rows, Row{Capability: capability, Status: StatusUnsupported, Detail: detail})
	}
	return Report{Platform: currentPlatform(), NativeHelper: false, Rows: rows}
}

func platformOpen(capabilities []Capability, locale string) (Report, error) {
	return platformReport(locale), nil
}
