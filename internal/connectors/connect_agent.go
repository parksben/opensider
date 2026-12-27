package connectors

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/paths"
)

const (
	feishuConnectStateFile = "feishu-connect.json"
	meegleConnectStateFile = "meegle-connect.json"
)

type feishuConnectState struct {
	Connector        string `json:"connector"`
	Mode             string `json:"mode"`
	Step             string `json:"step"`
	Profile          string `json:"profile"`
	AppID            string `json:"appId,omitempty"`
	CreationURL      string `json:"creationUrl,omitempty"`
	ConfigLog        string `json:"configLog,omitempty"`
	ConfigPID        int    `json:"configPid,omitempty"`
	AuthLog          string `json:"authLog,omitempty"`
	AuthPID          int    `json:"authPid,omitempty"`
	DeviceCode       string `json:"deviceCode,omitempty"`
	UserCode         string `json:"userCode,omitempty"`
	AuthURL          string `json:"authUrl,omitempty"`
	PermissionLink   string `json:"permissionLink,omitempty"`
	PermissionsError string `json:"permissionsError,omitempty"`
	Branded          bool   `json:"branded,omitempty"`
	UpdatedAt        int64  `json:"updatedAt,omitempty"`
}

type meegleConnectState struct {
	Connector  string `json:"connector"`
	Step       string `json:"step"`
	Host       string `json:"host"`
	Profile    string `json:"profile"`
	DeviceCode string `json:"deviceCode,omitempty"`
	UserCode   string `json:"userCode,omitempty"`
	AuthURL    string `json:"authUrl,omitempty"`
	ClientID   string `json:"clientId,omitempty"`
	Interval   int    `json:"interval,omitempty"`
	ExpiresIn  int    `json:"expiresIn,omitempty"`
	PollLog    string `json:"pollLog,omitempty"`
	PollPID    int    `json:"pollPid,omitempty"`
	UpdatedAt  int64  `json:"updatedAt,omitempty"`
}

func connectorStatePath(name string) string {
	return filepath.Join(paths.ConnectorStateDir(), name)
}

func writeConnectorState(name string, value any) error {
	if err := os.MkdirAll(paths.ConnectorStateDir(), 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	path := connectorStatePath(name)
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func readConnectorState(name string, target any) error {
	raw, err := os.ReadFile(connectorStatePath(name))
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, target)
}

func removeConnectorState(name string) {
	_ = os.Remove(connectorStatePath(name))
}

func startBackgroundProcess(binary string, args []string, env map[string]string, logPath string) (int, error) {
	if err := os.MkdirAll(filepath.Dir(logPath), 0o700); err != nil {
		return 0, err
	}
	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return 0, err
	}
	cmd := exec.Command(binary, args...)
	cmd.Env = mergedEnv(env)
	cmd.Stdin = nil
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	detachProcess(cmd)
	if err := cmd.Start(); err != nil {
		_ = logFile.Close()
		return 0, err
	}
	pid := cmd.Process.Pid
	_ = cmd.Process.Release()
	_ = logFile.Close()
	return pid, nil
}

func readLogText(logPath string) string {
	if strings.TrimSpace(logPath) == "" {
		return ""
	}
	raw, err := os.ReadFile(logPath)
	if err != nil {
		return ""
	}
	if len(raw) > 1<<20 {
		raw = raw[len(raw)-(1<<20):]
	}
	return ansiPattern.ReplaceAllString(string(raw), "")
}

func parseFeishuConfigLog(logPath string) (creationURL, appID string) {
	text := readLogText(logPath)
	if text == "" {
		return "", ""
	}
	for _, candidate := range urlPattern.FindAllString(text, -1) {
		candidate = strings.TrimRight(candidate, ".,);")
		if strings.Contains(candidate, "feishu.cn") || strings.Contains(candidate, "larksuite.com") {
			creationURL = candidate
			break
		}
	}
	appID = appIDPattern.FindString(text)
	return creationURL, appID
}

func saveFeishuConnectState(state *feishuConnectState) error {
	state.UpdatedAt = time.Now().UnixMilli()
	return writeConnectorState(feishuConnectStateFile, state)
}

func loadFeishuConnectState() (feishuConnectState, error) {
	var state feishuConnectState
	if err := readConnectorState(feishuConnectStateFile, &state); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return state, errors.New("Feishu setup has not started; run `connectors connect feishu --start` first")
		}
		return state, fmt.Errorf("read Feishu setup state: %w", err)
	}
	if strings.TrimSpace(state.Profile) == "" {
		return state, errors.New("Feishu setup state is incomplete; run `connectors connect feishu --start` again")
	}
	return state, nil
}

func feishuStateOutput(state feishuConnectState, authorized bool) connectOutput {
	return connectOutput{
		Connector:        IDFeishu,
		Step:             state.Step,
		AppID:            state.AppID,
		Profile:          state.Profile,
		CreationURL:      state.CreationURL,
		PermissionLink:   state.PermissionLink,
		AuthURL:          state.AuthURL,
		UserCode:         state.UserCode,
		Authorized:       authorized,
		PermissionsError: state.PermissionsError,
	}
}

func feishuAgentStart() int {
	if _, err := EnsureLarkCLI(true); err != nil {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: err.Error()}, 1)
	}
	binary, err := resolveLarkCLI()
	if err != nil {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: err.Error()}, 1)
	}
	profile := NewFeishuProfileName()
	logPath := filepath.Join(paths.ConnectorStateDir(), "feishu-config-init-"+profile+".log")
	pid, err := startBackgroundProcess(binary, []string{"config", "init", "--new", "--name", profile, "--brand", "feishu"}, larkEnv(nil), logPath)
	if err != nil {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: "could not start Feishu app creation: " + shortError(err)}, 1)
	}
	state := feishuConnectState{
		Connector: IDFeishu,
		Mode:      "managed",
		Step:      "creating",
		Profile:   profile,
		ConfigLog: logPath,
		ConfigPID: pid,
	}
	deadline := time.Now().Add(4 * time.Second)
	for {
		url, appID := parseFeishuConfigLog(logPath)
		if url != "" {
			state.CreationURL = url
		}
		if appID != "" {
			state.AppID = appID
			break
		}
		if url != "" || time.Now().After(deadline) {
			break
		}
		time.Sleep(150 * time.Millisecond)
	}
	if state.AppID != "" {
		transitioned, advanceErr := advanceFeishuCreation(&state)
		if advanceErr != nil {
			_ = saveFeishuConnectState(&state)
			out := feishuStateOutput(state, false)
			out.Error = shortError(advanceErr)
			return emitConnect(out, 1)
		}
		if transitioned {
			_ = saveFeishuConnectState(&state)
			return emitConnect(feishuStateOutput(state, false), 0)
		}
	}
	if err := saveFeishuConnectState(&state); err != nil {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: err.Error()}, 1)
	}
	if state.CreationURL == "" && state.ConfigPID > 0 && !processAlive(state.ConfigPID) {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Profile: state.Profile, Error: "Feishu app creation exited before returning a verification URL; run `connectors connect feishu --start` again"}, 1)
	}
	return emitConnect(feishuStateOutput(state, false), 0)
}

func advanceFeishuCreation(state *feishuConnectState) (bool, error) {
	url, appID := parseFeishuConfigLog(state.ConfigLog)
	if url != "" {
		state.CreationURL = url
	}
	if appID != "" {
		state.AppID = appID
	}
	if strings.TrimSpace(state.AppID) == "" {
		return false, nil
	}
	permissionLink := FeishuLauncherURL(state.AppID)
	if _, err := NewStore().SaveBuiltin(IDFeishu, map[string]string{
		"profile":        state.Profile,
		"appId":          state.AppID,
		"authMode":       "managed",
		"permissionLink": permissionLink,
	}, nil, nil, nil); err != nil {
		return false, err
	}
	auth, err := StartAuth(state.Profile)
	if err != nil {
		return false, err
	}
	binary, err := resolveLarkCLI()
	if err != nil {
		return false, err
	}
	authLog := filepath.Join(paths.ConnectorStateDir(), "feishu-auth-login-"+state.Profile+".log")
	args := []string{"--profile", state.Profile, "auth", "login", "--device-code", auth.DeviceCode, "--json"}
	pid, err := startBackgroundProcess(binary, args, larkEnv(nil), authLog)
	if err != nil {
		return false, fmt.Errorf("start Feishu authorization polling: %w", err)
	}
	state.Step = "authorize"
	state.DeviceCode = auth.DeviceCode
	state.UserCode = auth.UserCode
	state.AuthURL = auth.VerifyURL
	state.PermissionLink = permissionLink
	state.AuthLog = authLog
	state.AuthPID = pid
	state.ConfigPID = 0
	return true, nil
}

func feishuAgentPoll() int {
	state, err := loadFeishuConnectState()
	if err != nil {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: err.Error()}, 1)
	}
	switch state.Step {
	case "creating":
		transitioned, advanceErr := advanceFeishuCreation(&state)
		if advanceErr != nil {
			_ = saveFeishuConnectState(&state)
			out := feishuStateOutput(state, false)
			out.Error = shortError(advanceErr)
			return emitConnect(out, 1)
		}
		if transitioned {
			_ = saveFeishuConnectState(&state)
			return emitConnect(feishuStateOutput(state, false), 0)
		}
		_ = saveFeishuConnectState(&state)
		if state.ConfigPID > 0 && !processAlive(state.ConfigPID) {
			out := feishuStateOutput(state, false)
			out.Step = "error"
			out.Error = "Feishu app creation exited before returning an App ID; run `connectors connect feishu --start` again"
			return emitConnect(out, 1)
		}
		return emitConnect(feishuStateOutput(state, false), 0)
	case "authorize":
		authorized := false
		if info, err := AuthStatus(state.Profile, true); err == nil && info.IsAuthorized() && strings.TrimSpace(info.UserOpenID) != "" {
			authorized = true
		}
		return emitConnect(feishuStateOutput(state, authorized), 0)
	case "permissions":
		return emitConnect(feishuStateOutput(state, true), 0)
	default:
		return emitConnect(feishuStateOutput(state, false), 0)
	}
}

func feishuAgentFinish(store *Store) int {
	state, err := loadFeishuConnectState()
	if err != nil {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: err.Error()}, 1)
	}
	if state.Step == "creating" {
		transitioned, advanceErr := advanceFeishuCreation(&state)
		if advanceErr != nil {
			_ = saveFeishuConnectState(&state)
			out := feishuStateOutput(state, false)
			out.Error = shortError(advanceErr)
			return emitConnect(out, 1)
		}
		if !transitioned {
			_ = saveFeishuConnectState(&state)
			out := feishuStateOutput(state, false)
			out.Error = "Feishu app is not created yet; finish the creation page and poll again"
			return emitConnect(out, 0)
		}
	}
	if strings.TrimSpace(state.AppID) == "" || strings.TrimSpace(state.Profile) == "" {
		return emitConnect(connectOutput{Connector: IDFeishu, Step: "error", Error: "Feishu setup state is incomplete; run `connectors connect feishu --start` again"}, 1)
	}
	if state.Step == "authorize" {
		info, err := AuthStatus(state.Profile, true)
		if err != nil || !info.IsAuthorized() || strings.TrimSpace(info.UserOpenID) == "" {
			_ = saveFeishuConnectState(&state)
			return emitConnect(connectOutput{
				Connector:      IDFeishu,
				Step:           "authorize",
				AppID:          state.AppID,
				Profile:        state.Profile,
				PermissionLink: state.PermissionLink,
				AuthURL:        state.AuthURL,
				UserCode:       state.UserCode,
				Authorized:     false,
				Error:          "Feishu account is not authorized yet",
			}, 1)
		}
	}
	if strings.TrimSpace(state.PermissionLink) == "" {
		state.PermissionLink = FeishuLauncherURL(state.AppID)
	}
	brand := !state.Branded
	out, code := finishFeishuConnectCore(store, "managed", state.Profile, state.AppID, state.PermissionLink, brand, true)
	if out.Branded {
		state.Branded = true
	}
	switch out.Step {
	case "done":
		removeConnectorState(feishuConnectStateFile)
		return emitConnect(out, code)
	case "permissions":
		state.Step = "permissions"
		state.PermissionLink = out.PermissionLink
		state.PermissionsError = out.PermissionsError
		_ = saveFeishuConnectState(&state)
		return emitConnect(out, code)
	case "authorize":
		state.Step = "authorize"
		_ = saveFeishuConnectState(&state)
		return emitConnect(out, code)
	default:
		_ = saveFeishuConnectState(&state)
		return emitConnect(out, code)
	}
}

func meegleStateOutput(state meegleConnectState, authorized bool) connectOutput {
	return connectOutput{
		Connector:  IDMeegle,
		Step:       state.Step,
		Host:       state.Host,
		Profile:    state.Profile,
		AuthURL:    state.AuthURL,
		UserCode:   state.UserCode,
		Authorized: authorized,
	}
}

func meegleAgentStart(host string) int {
	host = strings.TrimSpace(host)
	if host == "" {
		host = "project.feishu.cn"
	}
	if _, err := EnsureMeegleCLI(true); err != nil {
		return emitConnect(connectOutput{Connector: IDMeegle, Step: "error", Error: err.Error()}, 1)
	}
	binary, err := resolveMeegleCLI()
	if err != nil {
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
	interval := auth.Interval
	if interval <= 0 {
		interval = 5
	}
	expires := auth.ExpiresIn
	if expires <= 0 {
		expires = 600
	}
	pollLog := filepath.Join(paths.ConnectorStateDir(), "meegle-auth-login-"+profile+".log")
	args := []string{
		"--profile", profile,
		"auth", "login", "--device-code", "--phase", "poll",
		"--device-code-value", auth.DeviceCode,
		"--client-id", auth.ClientID,
		"--interval", fmt.Sprintf("%d", interval),
		"--expires-in", fmt.Sprintf("%d", expires),
		"--host", host,
		"--format", "json",
	}
	pid, err := startBackgroundProcess(binary, args, map[string]string{"MEEGLE_NO_UPDATE_CHECK": "1", "NO_COLOR": "1"}, pollLog)
	if err != nil {
		return emitConnect(connectOutput{Connector: IDMeegle, Step: "error", Host: host, Profile: profile, AuthURL: auth.VerifyURL, UserCode: auth.UserCode, Error: "could not start Meegle authorization polling: " + shortError(err)}, 1)
	}
	state := meegleConnectState{
		Connector:  IDMeegle,
		Step:       "authorize",
		Host:       host,
		Profile:    profile,
		DeviceCode: auth.DeviceCode,
		UserCode:   auth.UserCode,
		AuthURL:    auth.VerifyURL,
		ClientID:   auth.ClientID,
		Interval:   interval,
		ExpiresIn:  expires,
		PollLog:    pollLog,
		PollPID:    pid,
		UpdatedAt:  time.Now().UnixMilli(),
	}
	if err := writeConnectorState(meegleConnectStateFile, state); err != nil {
		return emitConnect(connectOutput{Connector: IDMeegle, Step: "error", Host: host, Profile: profile, Error: err.Error()}, 1)
	}
	return emitConnect(meegleStateOutput(state, false), 0)
}

func loadMeegleConnectState() (meegleConnectState, error) {
	var state meegleConnectState
	if err := readConnectorState(meegleConnectStateFile, &state); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return state, errors.New("Meegle setup has not started; run `connectors connect meegle --start` first")
		}
		return state, fmt.Errorf("read Meegle setup state: %w", err)
	}
	if strings.TrimSpace(state.Profile) == "" {
		return state, errors.New("Meegle setup state is incomplete; run `connectors connect meegle --start` again")
	}
	return state, nil
}

func meegleAgentPoll() int {
	state, err := loadMeegleConnectState()
	if err != nil {
		return emitConnect(connectOutput{Connector: IDMeegle, Step: "error", Error: err.Error()}, 1)
	}
	status, statusErr := GetMeegleAuthStatus(state.Profile)
	authorized := statusErr == nil && status.Authenticated
	out := meegleStateOutput(state, authorized)
	if !authorized && state.PollPID > 0 && !processAlive(state.PollPID) {
		out.Error = "Meegle authorization process exited before completion; run `connectors connect meegle --start` again"
		return emitConnect(out, 1)
	}
	return emitConnect(out, 0)
}

func meegleAgentFinish(store *Store) int {
	state, err := loadMeegleConnectState()
	if err != nil {
		return emitConnect(connectOutput{Connector: IDMeegle, Step: "error", Error: err.Error()}, 1)
	}
	status, statusErr := GetMeegleAuthStatus(state.Profile)
	if statusErr != nil || !status.Authenticated {
		return emitConnect(connectOutput{
			Connector: IDMeegle,
			Step:      "authorize",
			Host:      state.Host,
			Profile:   state.Profile,
			AuthURL:   state.AuthURL,
			UserCode:  state.UserCode,
			Error:     "Meegle authorization did not complete",
		}, 1)
	}
	out, code := finishMeegleConnectCore(store, state.Host, state.Profile)
	if out.Step == "done" {
		removeConnectorState(meegleConnectStateFile)
	}
	return emitConnect(out, code)
}
