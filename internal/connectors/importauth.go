package connectors

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

var (
	gitlabTokenLinePattern = regexp.MustCompile(`(?i)token(?:\s+found)?\s*:\s*([^\s]+)`)
	gitlabTokenPattern     = regexp.MustCompile(`glpat-[A-Za-z0-9._-]+`)
	gitlabHostPattern      = regexp.MustCompile(`^[A-Za-z0-9.-]+(?::\d+)?$`)
)

func cmdImportAuth(store *Store, args []string) int {
	if len(args) < 1 {
		writeJSON(map[string]any{"ok": false, "error": "usage: connectors import-auth github|gitlab [--hostname <host>]"})
		return 2
	}
	id := strings.ToLower(strings.TrimSpace(args[0]))
	hostname := ""
	for i := 1; i < len(args); i++ {
		switch args[i] {
		case "--hostname":
			if i+1 >= len(args) {
				writeJSON(map[string]any{"ok": false, "error": "missing value for --hostname"})
				return 2
			}
			i++
			hostname = strings.TrimSpace(args[i])
		default:
			writeJSON(map[string]any{"ok": false, "error": fmt.Sprintf("unknown option %q", args[i])})
			return 2
		}
	}
	var err error
	switch id {
	case IDGitHub:
		err = importGitHubAuth(store, hostname)
	case IDGitLab:
		err = importGitLabAuth(store, hostname)
	default:
		err = fmt.Errorf("connectors import-auth supports github and gitlab; use import-clipboard for figma")
	}
	if err != nil {
		writeJSON(map[string]any{"ok": false, "connector": id, "error": err.Error()})
		return 1
	}
	writeJSON(map[string]any{"ok": true, "connector": id, "credential": "token", "enabled": true})
	return 0
}

func resolveUserBinary(command string) (string, error) {
	if path, err := exec.LookPath(command); err == nil && strings.TrimSpace(path) != "" {
		return path, nil
	}
	return resolveBinary(command)
}

func importGitHubAuth(store *Store, hostname string) error {
	binary, err := resolveUserBinary("gh")
	if err != nil {
		return errors.New("GitHub CLI (gh) is not installed; install it or connect GitHub with a token in OpenSider")
	}
	args := []string{"auth", "token"}
	if hostname != "" {
		args = append(args, "--hostname", hostname)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Env = mergedEnv(map[string]string{"GH_PROMPT_DISABLED": "1", "NO_COLOR": "1"})
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if ctx.Err() == context.DeadlineExceeded {
			return errors.New("reading GitHub CLI credentials timed out")
		}
		return errors.New("GitHub CLI is not logged in; run `gh auth login` or connect GitHub with a token in OpenSider")
	}
	token, err := validateImportedToken(stdout.String())
	if err != nil {
		return fmt.Errorf("GitHub CLI did not return a usable token: %w", err)
	}
	enabled := true
	if _, err := store.SaveBuiltin(IDGitHub, nil, map[string]string{"token": token}, nil, &enabled); err != nil {
		return errors.New("could not save the GitHub token securely")
	}
	return nil
}

func importGitLabAuth(store *Store, hostname string) error {
	binary, err := resolveUserBinary("glab")
	if err != nil {
		return errors.New("GitLab CLI (glab) is not installed; install it or connect GitLab with a token in OpenSider")
	}
	args := []string{"auth", "status", "--show-token"}
	if hostname != "" {
		args = append(args, "--hostname", hostname)
	} else {
		args = append(args, "--all")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Env = mergedEnv(map[string]string{"NO_COLOR": "1", "GLAB_NO_PROMPT": "1"})
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	runErr := cmd.Run()
	if ctx.Err() == context.DeadlineExceeded {
		return errors.New("reading GitLab CLI credentials timed out")
	}
	if runErr != nil {
		return errors.New("GitLab CLI is not logged in; run `glab auth login` or connect GitLab with a token in OpenSider")
	}
	host, token := parseGitLabStatus(stdout.String()+"\n"+stderr.String(), hostname)
	if token == "" {
		return errors.New("GitLab CLI is not logged in; run `glab auth login` or connect GitLab with a token in OpenSider")
	}
	if host == "" {
		host = hostname
	}
	if host == "" {
		host = "gitlab.com"
	}
	config := map[string]string{}
	if !strings.EqualFold(host, "gitlab.com") {
		config["baseUrl"] = "https://" + host
	} else {
		config["baseUrl"] = "https://gitlab.com"
	}
	enabled := true
	if _, err := store.SaveBuiltin(IDGitLab, config, map[string]string{"token": token}, nil, &enabled); err != nil {
		return errors.New("could not save the GitLab token securely")
	}
	return nil
}

func parseGitLabStatus(raw, wantedHost string) (string, string) {
	text := ansiPattern.ReplaceAllString(raw, "")
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	currentHost := ""
	matchedHost := ""
	matchedToken := ""
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		if isGitLabHostLine(trimmed) {
			currentHost = trimmed
			continue
		}
		token := extractGitLabToken(trimmed)
		if token == "" {
			continue
		}
		host := currentHost
		if host == "" {
			host = wantedHost
		}
		if wantedHost != "" && host != "" && !strings.EqualFold(host, wantedHost) {
			continue
		}
		matchedHost = host
		matchedToken = token
		if wantedHost != "" || host == "" {
			break
		}
	}
	if matchedToken == "" && wantedHost != "" {
		if token := extractGitLabToken(text); token != "" {
			return wantedHost, token
		}
	}
	return matchedHost, matchedToken
}

func isGitLabHostLine(line string) bool {
	if strings.ContainsAny(line, " \t:✓✗•") && !strings.Contains(line, ":") {
		return false
	}
	if strings.HasPrefix(line, "Token") || strings.HasPrefix(line, "-") {
		return false
	}
	if strings.ContainsAny(line, " \\") || strings.Contains(line, "/") {
		return false
	}
	if i := strings.IndexByte(line, ' '); i >= 0 {
		line = line[:i]
	}
	if !strings.Contains(line, ".") && !strings.HasPrefix(line, "localhost") && !strings.Contains(line, ":") {
		return false
	}
	if strings.Contains(strings.ToLower(line), "token") || strings.Contains(strings.ToLower(line), "logged") {
		return false
	}
	return gitlabHostPattern.MatchString(line)
}

func extractGitLabToken(line string) string {
	if match := gitlabTokenLinePattern.FindStringSubmatch(line); len(match) == 2 {
		value := strings.Trim(match[1], "\"'`,;()[]{}")
		if value != "" && strings.Trim(value, "*") != "" {
			return value
		}
	}
	if match := gitlabTokenPattern.FindString(line); match != "" {
		return match
	}
	return ""
}

func cmdImportClipboard(store *Store, args []string) int {
	if len(args) < 1 {
		writeJSON(map[string]any{"ok": false, "error": "usage: connectors import-clipboard github|gitlab|figma --key token [--hostname <host>] [--keep-clipboard]"})
		return 2
	}
	id := strings.ToLower(strings.TrimSpace(args[0]))
	key := ""
	hostname := ""
	keepClipboard := false
	for i := 1; i < len(args); i++ {
		switch args[i] {
		case "--key":
			if i+1 >= len(args) {
				writeJSON(map[string]any{"ok": false, "error": "missing value for --key"})
				return 2
			}
			i++
			key = strings.TrimSpace(args[i])
		case "--hostname":
			if i+1 >= len(args) {
				writeJSON(map[string]any{"ok": false, "error": "missing value for --hostname"})
				return 2
			}
			i++
			hostname = strings.TrimSpace(args[i])
		case "--keep-clipboard":
			keepClipboard = true
		default:
			writeJSON(map[string]any{"ok": false, "error": fmt.Sprintf("unknown option %q", args[i])})
			return 2
		}
	}
	if id != IDGitHub && id != IDGitLab && id != IDFigma {
		writeJSON(map[string]any{"ok": false, "error": "connectors import-clipboard supports github, gitlab and figma"})
		return 2
	}
	if key == "" {
		key = "token"
	}
	if key != "token" {
		writeJSON(map[string]any{"ok": false, "error": fmt.Sprintf("connector %s only accepts the token credential", id)})
		return 2
	}
	raw, err := readClipboard()
	if err != nil {
		writeJSON(map[string]any{"ok": false, "connector": id, "error": "could not read the clipboard: " + err.Error()})
		return 1
	}
	token, err := validateImportedToken(raw)
	if err != nil {
		writeJSON(map[string]any{"ok": false, "connector": id, "error": err.Error()})
		return 1
	}
	config := map[string]string{}
	if id == IDGitLab {
		host := hostname
		if host == "" {
			host = "gitlab.com"
		}
		config["baseUrl"] = "https://" + host
	}
	enabled := true
	if _, err := store.SaveBuiltin(id, config, map[string]string{key: token}, nil, &enabled); err != nil {
		writeJSON(map[string]any{"ok": false, "connector": id, "error": "could not save the token securely"})
		return 1
	}
	if !keepClipboard {
		clearClipboard()
	}
	writeJSON(map[string]any{"ok": true, "connector": id, "credential": key, "enabled": true, "clipboardCleared": !keepClipboard})
	return 0
}

func validateImportedToken(raw string) (string, error) {
	token := strings.TrimSpace(strings.ReplaceAll(raw, "\r\n", "\n"))
	if token == "" {
		return "", errors.New("clipboard does not contain a token")
	}
	if strings.ContainsAny(token, "\n\r\t") {
		return "", errors.New("copied value is not a single-line token")
	}
	if len(token) < 8 || len(token) > 4096 {
		return "", errors.New("copied value does not look like a valid token")
	}
	if strings.ContainsAny(token, " \u00a0") {
		return "", errors.New("copied value is not a single-line token")
	}
	return token, nil
}
