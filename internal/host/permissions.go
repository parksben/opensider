package host

import (
	"fmt"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/sysperm"
)

const permissionAutoOpenWindow = 45 * time.Second

func (h *Host) handlePermissionsStatus(msg map[string]any) {
	requestID := str(msg["requestId"])
	locale := str(msg["locale"])
	report := sysperm.StatusReport(locale)
	h.sendPermissionsReport(requestID, report)
}

func (h *Host) handlePermissionsOpen(msg map[string]any) {
	requestID := str(msg["requestId"])
	locale := str(msg["locale"])
	capabilities, err := capabilitiesFromMessage(msg["capabilities"])
	report := sysperm.StatusReport(locale)
	if err != nil {
		report.Error = err.Error()
		h.sendPermissionsReport(requestID, report)
		return
	}
	report, err = sysperm.Open(capabilities, locale)
	if err != nil {
		report.Error = err.Error()
	}
	h.sendPermissionsReport(requestID, report)
}

func (h *Host) sendPermissionsReport(requestID string, report sysperm.Report) {
	payload := map[string]any{"type": "permissions.report", "report": report}
	if requestID != "" {
		payload["requestId"] = requestID
	}
	h.send(payload)
}

func capabilitiesFromMessage(raw any) ([]sysperm.Capability, error) {
	switch value := raw.(type) {
	case nil:
		return nil, nil
	case string:
		return sysperm.ParseCapabilities([]string{value})
	case []any:
		parts := make([]string, 0, len(value))
		for _, item := range value {
			if text, ok := item.(string); ok {
				parts = append(parts, text)
			}
		}
		return sysperm.ParseCapabilities(parts)
	case []string:
		return sysperm.ParseCapabilities(value)
	default:
		return nil, fmt.Errorf("invalid permission list")
	}
}

func autoEnsureAllowed(runtime *acpRuntime) bool {
	return runtime != nil && !runtime.utility && runtime.prompting && !runtime.binding
}

func (h *Host) maybeEnsurePermissions(update map[string]any, runtime *acpRuntime) {
	if !autoEnsureAllowed(runtime) {
		return
	}
	capabilities := sysperm.CapabilitiesForUpdate(update)
	if len(capabilities) == 0 {
		return
	}
	now := time.Now()
	var fresh []sysperm.Capability
	h.mu.Lock()
	if h.permTried == nil {
		h.permTried = map[sysperm.Capability]time.Time{}
	}
	for _, capability := range capabilities {
		if last, ok := h.permTried[capability]; ok && now.Sub(last) < permissionAutoOpenWindow {
			continue
		}
		h.permTried[capability] = now
		fresh = append(fresh, capability)
	}
	h.mu.Unlock()
	if len(fresh) == 0 {
		return
	}
	go func() {
		report, opened, err := sysperm.Ensure(fresh, "")
		if err != nil {
			log.Log("permission ensure failed: " + err.Error())
			return
		}
		if opened {
			log.Log("permission onboarding opened for " + permissionNames(fresh) + " (" + report.Platform + ")")
		}
	}()
}

func permissionNames(capabilities []sysperm.Capability) string {
	names := make([]string, 0, len(capabilities))
	for _, capability := range capabilities {
		names = append(names, string(capability))
	}
	return strings.Join(names, ",")
}
