package connectors

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/paths"
)

type connectOutput struct {
	Connector        string `json:"connector"`
	Step             string `json:"step"`
	AppID            string `json:"appId,omitempty"`
	Host             string `json:"host,omitempty"`
	Profile          string `json:"profile,omitempty"`
	PermissionLink   string `json:"permissionLink,omitempty"`
	AuthURL          string `json:"authUrl,omitempty"`
	UserCode         string `json:"userCode,omitempty"`
	OwnerName        string `json:"ownerName,omitempty"`
	PermissionsError string `json:"permissionsError,omitempty"`
	DaemonWarning    string `json:"daemonWarning,omitempty"`
	Error            string `json:"error,omitempty"`
}

func emitConnect(out connectOutput, code int) int {
	writeJSON(out)
	return code
}

func cmdConnect(store *Store, args []string) int {
	if len(args) == 0 {
		return emitConnect(connectOutput{Step: "error", Error: "usage: connectors connect feishu|meegle [options]"}, 2)
	}
	switch args[0] {
	case IDFeishu:
		return cmdConnectFeishu(store, args[1:])
	case IDMeegle:
		return cmdConnectMeegle(store, args[1:])
	default:
		return emitConnect(connectOutput{Step: "error", Error: fmt.Sprintf("unknown connector %q for connect", args[0])}, 2)
	}
}

func cmdConnectFeishu(store *Store, args []string) int {
	manual := false
	recheck := false
	appID := ""
	secretFromStdin := false
	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "--manual":
			manual = true
		case "--recheck":
			recheck = true
		case "--app-secret-stdin":
			secretFromStdin = true
		case "--app-id":
			if i+1 >= len(args) {
				return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: "missing value for --app-id"}, 2)
			}
			i++
			appID = strings.TrimSpace(args[i])
		default:
			return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: fmt.Sprintf("unknown option %q", args[i])}, 2)
		}
	}
	if recheck {
		c, err := store.Get(IDFeishu)
		if err != nil {
			return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: err.Error()}, 1)
		}
		profile := strings.TrimSpace(c.Config["profile"])
		appID = strings.TrimSpace(c.Config["appId"])
		mode := strings.TrimSpace(c.Config["authMode"])
		if mode == "" {
			mode = "managed"
		}
		if profile == "" || appID == "" {
			return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: "Feishu setup has not started yet; run connect feishu first"}, 1)
		}
		link := strings.TrimSpace(c.Config["permissionLink"])
		if link == "" {
			link = FeishuLauncherURL(appID)
		}
		return finishFeishuConnect(store, mode, profile, appID, link)
	}
	if _, err := EnsureLarkCLI(true); err != nil {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: err.Error()}, 1)
	}
	mode := "managed"
	profile := NewFeishuProfileName()
	permissionLink := ""
	if manual {
		mode = "manual"
		if appID == "" {
			return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: "--app-id is required with --manual"}, 2)
		}
		if !secretFromStdin {
			return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: "--app-secret-stdin is required with --manual"}, 2)
		}
		raw, err := io.ReadAll(io.LimitReader(os.Stdin, 1<<16))
		if err != nil {
			return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: fmt.Sprintf("read app secret: %v", err)}, 1)
		}
		appSecret := strings.TrimSpace(string(raw))
		if appSecret == "" {
			return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: "app secret is empty"}, 1)
		}
		profile = FeishuProfileForAppID(appID)
		permissionLink = FeishuLauncherURL(appID)
		if err := ConfigureManual(profile, appID, appSecret); err != nil {
			return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: scrubValue(err.Error(), appSecret)}, 1)
		}
		if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
			"profile":        profile,
			"appId":          appID,
			"authMode":       "manual",
			"permissionLink": permissionLink,
		}, map[string]string{"appSecret": appSecret}, nil, nil); err != nil {
			return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: scrubValue(err.Error(), appSecret)}, 1)
		}
	} else {
		createdAppID, err := StartManagedConfigInit(profile, func(url string) {
			fmt.Fprintln(os.Stderr, "Open this Feishu page to create the app:", url)
			openExternalURL(url)
		})
		if err != nil {
			return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: err.Error()}, 1)
		}
		appID = createdAppID
		permissionLink = FeishuLauncherURL(appID)
		if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
			"profile":        profile,
			"appId":          appID,
			"authMode":       "managed",
			"permissionLink": permissionLink,
		}, nil, nil, nil); err != nil {
			return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: err.Error()}, 1)
		}
	}
	auth, err := StartAuth(profile)
	if err != nil {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", AppID: appID, Profile: profile, Error: err.Error()}, 1)
	}
	if strings.TrimSpace(auth.VerifyURL) != "" {
		fmt.Fprintln(os.Stderr, "Open this Feishu page to authorize the account:", auth.VerifyURL)
		openExternalURL(auth.VerifyURL)
	}
	if err := WaitAuth(profile, auth.DeviceCode, 10*time.Minute); err != nil {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", AppID: appID, Profile: profile, AuthURL: auth.VerifyURL, Error: err.Error()}, 1)
	}
	return finishFeishuConnect(store, mode, profile, appID, permissionLink)
}

func finishFeishuConnect(store *Store, mode, profile, appID, permissionLink string) int {
	info, err := AuthStatus(profile, true)
	if err != nil {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "authorize", AppID: appID, Profile: profile, PermissionLink: permissionLink, Error: err.Error()}, 1)
	}
	if !info.IsAuthorized() || strings.TrimSpace(info.UserOpenID) == "" {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "authorize", AppID: appID, Profile: profile, PermissionLink: permissionLink, Error: "Feishu account is not authorized yet"}, 1)
	}
	failures := CheckEventSubscriptions(profile)
	if len(failures) > 0 {
		details := make([]string, 0, len(failures))
		for key, msg := range failures {
			details = append(details, key+": "+msg)
		}
		_, _ = store.SaveBuiltin(IDFeishu, map[string]string{
			"profile":        profile,
			"appId":          appID,
			"authMode":       mode,
			"permissionLink": permissionLink,
			"ownerOpenId":    info.UserOpenID,
			"ownerName":      info.UserName,
			"permissionsOk":  "0",
		}, nil, nil, nil)
		if permissionLink != "" && mode == "managed" {
			fmt.Fprintln(os.Stderr, "Open this Feishu page to finish app permissions and events:", permissionLink)
			openExternalURL(permissionLink)
		}
		return emitConnect(connectOutput{
			Connector:        IDFeishu,
			Step:             "permissions",
			AppID:            appID,
			Profile:          profile,
			PermissionLink:   permissionLink,
			PermissionsError: strings.Join(details, "\n"),
		}, 2)
	}
	enabledTrue := true
	if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
		"profile":        profile,
		"appId":          appID,
		"authMode":       mode,
		"permissionLink": permissionLink,
		"ownerOpenId":    info.UserOpenID,
		"ownerName":      info.UserName,
		"permissionsOk":  "1",
		"authorized":     "1",
	}, nil, nil, &enabledTrue); err != nil {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", AppID: appID, Profile: profile, Error: err.Error()}, 1)
	}
	warning := ""
	if err := EnsureServiceAndDaemon(paths.RuntimeBinaryPath()); err != nil {
		warning = err.Error()
	}
	return emitConnect(connectOutput{
		Connector:      IDFeishu,
		Step:           "done",
		AppID:          appID,
		Profile:        profile,
		PermissionLink: permissionLink,
		OwnerName:      info.UserName,
		DaemonWarning:  warning,
	}, 0)
}

func cmdConnectMeegle(store *Store, args []string) int {
	host := "project.feishu.cn"
	recheck := false
	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "--recheck":
			recheck = true
		case "--host":
			if i+1 >= len(args) {
				return emitConnect(connectOutput{Connector: IDMeegle, Step: "error", Error: "missing value for --host"}, 2)
			}
			i++
			host = strings.TrimSpace(args[i])
		default:
			return emitConnect(connectOutput{Connector: IDMeegle, Step: "error", Error: fmt.Sprintf("unknown option %q", args[i])}, 2)
		}
	}
	if recheck {
		c, err := store.Get(IDMeegle)
		if err != nil {
			return emitConnect(connectOutput{Connector: IDMeegle, Step: "error", Error: err.Error()}, 1)
		}
		host = strings.TrimSpace(c.Config["host"])
		if host == "" {
			host = "project.feishu.cn"
		}
		profile := strings.TrimSpace(c.Config["profile"])
		if profile == "" {
			profile = MeegleProfileForHost(host)
		}
		return finishMeegleConnect(store, host, profile)
	}
	if _, err := EnsureMeegleCLI(true); err != nil {
		return emitConnect(connectOutput{Connector: IDMeegle, Step: "error", Error: err.Error()}, 1)
	}
	profile := MeegleProfileForHost(host)
	if err := EnsureMeegleProfile(host, profile); err != nil {
		return emitConnect(connectOutput{Connector: IDMeegle, Step: "error", Host: host, Profile: profile, Error: err.Error()}, 1)
	}
	auth, err := StartMeegleAuth(profile, host)
	if err != nil {
		return emitConnect(connectOutput{Connector: IDMeegle, Step: "error", Host: host, Profile: profile, Error: err.Error()}, 1)
	}
	if strings.TrimSpace(auth.VerifyURL) != "" {
		fmt.Fprintln(os.Stderr, "Open this Meegle page to authorize the account:", auth.VerifyURL)
		openExternalURL(auth.VerifyURL)
	}
	if err := WaitMeegleAuth(profile, auth); err != nil {
		return emitConnect(connectOutput{Connector: IDMeegle, Step: "error", Host: host, Profile: profile, AuthURL: auth.VerifyURL, UserCode: auth.UserCode, Error: err.Error()}, 1)
	}
	return finishMeegleConnect(store, host, profile)
}

func finishMeegleConnect(store *Store, host, profile string) int {
	status, err := GetMeegleAuthStatus(profile)
	if err != nil {
		return emitConnect(connectOutput{Connector: IDMeegle, Step: "authorize", Profile: profile, Error: err.Error()}, 1)
	}
	if !status.Authenticated {
		return emitConnect(connectOutput{Connector: IDMeegle, Step: "authorize", Profile: profile, Error: "Meegle authorization did not complete"}, 1)
	}
	enabledTrue := true
	if _, err := store.SaveBuiltin(IDMeegle, map[string]string{
		"host":          host,
		"profile":       profile,
		"authenticated": "1",
	}, nil, nil, &enabledTrue); err != nil {
		return emitConnect(connectOutput{Connector: IDMeegle, Step: "error", Profile: profile, Error: err.Error()}, 1)
	}
	return emitConnect(connectOutput{
		Connector: IDMeegle,
		Step:      "done",
		Host:      host,
		Profile:   profile,
	}, 0)
}

func scrubValue(message, secret string) string {
	if strings.TrimSpace(secret) == "" || len(secret) < 4 {
		return message
	}
	return strings.ReplaceAll(message, secret, "[REDACTED]")
}

func openExternalURL(raw string) {
	raw = strings.TrimSpace(raw)
	if raw == "" || os.Getenv("OPENSIDER_CONNECT_NO_BROWSER") == "1" {
		return
	}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", raw)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", raw)
	default:
		cmd = exec.Command("xdg-open", raw)
	}
	if err := cmd.Start(); err != nil {
		fmt.Fprintln(os.Stderr, "could not open browser automatically:", err.Error())
	}
}
