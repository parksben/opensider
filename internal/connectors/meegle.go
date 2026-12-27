package connectors

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

type MeegleDeviceAuth struct {
	DeviceCode string
	UserCode   string
	VerifyURL  string
	Interval   int
	ExpiresIn  int
	ClientID   string
	Host       string
}

type MeegleAuthState struct {
	Authenticated bool
	Host          string
	Reason        string
	Raw           map[string]any
}

func MeegleProfileForHost(host string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(host)))
	return "opensider-meegle-" + hex.EncodeToString(sum[:4])
}

func resolveMeegleCLI() (string, error) {
	path, err := resolveBinary("meegle")
	if err != nil {
		return "", errors.New("meegle CLI is not installed; install it with `npm install -g @lark-project/meegle@latest`")
	}
	return path, nil
}

func runMeegle(profile string, args []string, timeout time.Duration) (string, string, error) {
	binary, err := resolveMeegleCLI()
	if err != nil {
		return "", "", err
	}
	full := make([]string, 0, len(args)+2)
	if strings.TrimSpace(profile) != "" {
		full = append(full, "--profile", profile)
	}
	full = append(full, args...)
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, binary, full...)
	cmd.Env = mergedEnv(map[string]string{"MEEGLE_NO_UPDATE_CHECK": "1", "NO_COLOR": "1"})
	cmd.Stdin = nil
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	runErr := cmd.Run()
	out := stdout.String()
	errOut := stderr.String()
	if ctx.Err() == context.DeadlineExceeded {
		return out, errOut, fmt.Errorf("meegle %s timed out after %s", firstWords(args, 3), timeout)
	}
	if runErr != nil {
		message := strings.TrimSpace(errOut)
		if message == "" {
			message = strings.TrimSpace(out)
		}
		if message == "" {
			message = runErr.Error()
		}
		return out, errOut, fmt.Errorf("meegle %s failed: %s", firstWords(args, 3), message)
	}
	return out, errOut, nil
}

func EnsureMeegleProfile(host, profile string) error {
	host = strings.TrimSpace(host)
	if host == "" {
		host = "project.feishu.cn"
	}
	if strings.TrimSpace(profile) == "" {
		profile = MeegleProfileForHost(host)
	}
	if _, _, err := runMeegle(profile, []string{"config", "init", "--host", host}, 20*time.Second); err != nil {
		return err
	}
	return nil
}

func StartMeegleAuth(profile, host string) (MeegleDeviceAuth, error) {
	out, _, err := runMeegle(profile, []string{
		"auth", "login", "--device-code", "--phase", "init",
		"--host", host, "--format", "json",
	}, 40*time.Second)
	if err != nil {
		return MeegleDeviceAuth{}, err
	}
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return MeegleDeviceAuth{}, err
	}
	auth := MeegleDeviceAuth{
		DeviceCode: firstString(parsed, "device_code", "deviceCode"),
		UserCode:   firstString(parsed, "user_code", "userCode"),
		VerifyURL:  firstString(parsed, "verification_uri_complete", "verification_url", "verification_uri"),
		ClientID:   firstString(parsed, "client_id", "clientId"),
		Host:       host,
	}
	if auth.DeviceCode == "" || auth.ClientID == "" || auth.VerifyURL == "" {
		return MeegleDeviceAuth{}, errors.New("Meegle auth did not return device code, client ID and verification URL")
	}
	if value, ok := parsed["interval"].(float64); ok {
		auth.Interval = int(value)
	}
	if value, ok := parsed["expires_in"].(float64); ok {
		auth.ExpiresIn = int(value)
	}
	return auth, nil
}

func WaitMeegleAuth(profile string, auth MeegleDeviceAuth) error {
	interval := auth.Interval
	if interval <= 0 {
		interval = 5
	}
	expires := auth.ExpiresIn
	if expires <= 0 {
		expires = 600
	}
	timeout := time.Duration(expires+30) * time.Second
	args := []string{
		"auth", "login", "--device-code", "--phase", "poll",
		"--device-code-value", auth.DeviceCode,
		"--client-id", auth.ClientID,
		"--interval", fmt.Sprintf("%d", interval),
		"--expires-in", fmt.Sprintf("%d", expires),
		"--host", auth.Host,
		"--format", "json",
	}
	_, _, err := runMeegle(profile, args, timeout)
	return err
}

func GetMeegleAuthStatus(profile string) (MeegleAuthState, error) {
	out, errOut, err := runMeegle(profile, []string{"auth", "status", "--format", "json"}, 30*time.Second)
	status := MeegleAuthState{}
	if parsed, parseErr := parseJSONOutput(out); parseErr == nil {
		status.Raw = parsed
		status.Authenticated = boolValue(parsed["authenticated"])
		status.Host = firstString(parsed, "host")
		status.Reason = firstString(parsed, "reason")
		if status.Authenticated {
			return status, nil
		}
		return status, nil
	}
	if err != nil {
		message := strings.TrimSpace(errOut)
		if message == "" {
			message = err.Error()
		}
		return status, errors.New(message)
	}
	return status, errors.New("could not parse Meegle auth status")
}

func InstallNPMGlobal(pkg string, timeout time.Duration) error {
	npm, err := resolveBinary("npm")
	if err != nil {
		return errors.New("npm is not installed; install Node.js and retry")
	}
	if timeout <= 0 {
		timeout = 5 * time.Minute
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, npm, "install", "-g", pkg)
	cmd.Env = mergedEnv(nil)
	cmd.Stdin = nil
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	if err := cmd.Run(); err != nil {
		if ctx.Err() == context.DeadlineExceeded {
			return fmt.Errorf("installing %s timed out", pkg)
		}
		msg := strings.TrimSpace(out.String())
		if len(msg) > 600 {
			msg = msg[len(msg)-600:]
		}
		if msg == "" {
			msg = err.Error()
		}
		return fmt.Errorf("installing %s failed: %s", pkg, msg)
	}
	return nil
}

func EnsureLarkCLI(install bool) (string, error) {
	if path, err := resolveLarkCLI(); err == nil {
		return path, nil
	}
	if !install {
		return "", errors.New("lark-cli is not installed; install it with `npm install -g @larksuite/cli@latest`")
	}
	if err := InstallNPMGlobal("@larksuite/cli@latest", 5*time.Minute); err != nil {
		return "", err
	}
	return resolveLarkCLI()
}

func EnsureMeegleCLI(install bool) (string, error) {
	if path, err := resolveMeegleCLI(); err == nil {
		return path, nil
	}
	if !install {
		return "", errors.New("meegle CLI is not installed; install it with `npm install -g @lark-project/meegle@latest`")
	}
	if err := InstallNPMGlobal("@lark-project/meegle@latest", 5*time.Minute); err != nil {
		return "", err
	}
	return resolveMeegleCLI()
}

func meegleJSONMap(fields map[string]string) (string, error) {
	raw, err := json.Marshal(fields)
	return string(raw), err
}
