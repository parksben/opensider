package connectors

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/paths"
)

const requestTimeout = 60 * time.Second
const maxResponseBytes = 8 << 20

// RunCLI is the entry point for `opensider connectors ...` inside the host binary.
func RunCLI(args []string) int {
	if len(args) == 0 {
		printConnectorUsage()
		return 2
	}
	store := NewStore()
	switch args[0] {
	case "run":
		return cmdRun(store, args[1:])
	case "request":
		return cmdRequest(store, args[1:])
	case "list":
		return cmdList(store, args[1:])
	case "save":
		return cmdSave(store, args[1:])
	case "enable":
		return cmdSetEnabled(store, args[1:], true)
	case "disable":
		return cmdSetEnabled(store, args[1:], false)
	case "delete":
		return cmdDelete(store, args[1:])
	case "connect":
		return cmdConnect(store, args[1:])
	case "import-auth":
		return cmdImportAuth(store, args[1:])
	case "import-clipboard":
		return cmdImportClipboard(store, args[1:])
	case "daemon":
		return RunDaemon()
	case "service":
		return cmdService(args[1:])
	case "help", "--help", "-h":
		printConnectorUsage()
		return 0
	default:
		fmt.Fprintf(os.Stderr, "connectors: unknown subcommand %q\n", args[0])
		printConnectorUsage()
		return 2
	}
}

func printConnectorUsage() {
	binary := paths.RuntimeBinaryPath()
	fmt.Fprintf(os.Stderr, `Usage:
  %s connectors list [--json]
  %s connectors save --stdin | --json <payload>
  %s connectors enable <connector-id>
  %s connectors disable <connector-id>
  %s connectors delete <custom-connector-id>
  %s connectors connect feishu [--manual --app-id <id> --app-secret-stdin | --recheck | --start | --poll | --finish]
  %s connectors connect meegle [--host <host> | --recheck | --start | --poll | --finish]
  %s connectors import-auth github|gitlab [--hostname <host>]
  %s connectors import-clipboard github|gitlab|figma --key token [--hostname <host>]
  %s connectors run <connector-id> -- <command> [args...]
  %s connectors request <connector-id> --method <METHOD> --url <URL> [--data <JSON>] [--header name=value]

Credentials are stored securely and injected only into wrapper child processes; they are never printed.
`, binary, binary, binary, binary, binary, binary, binary, binary, binary, binary, binary)
}

func cmdRun(store *Store, args []string) int {
	if len(args) < 3 || args[1] != "--" {
		fmt.Fprintln(os.Stderr, "connectors: usage: connectors run <connector-id> -- <command> [args...]")
		return 2
	}
	id := args[0]
	c, err := loadActiveConnector(store, id)
	if err != nil {
		fmt.Fprintln(os.Stderr, "connectors:", err.Error())
		return 1
	}
	env, secrets, err := connectorRunEnv(store, *c)
	if err != nil {
		fmt.Fprintln(os.Stderr, "connectors:", err.Error())
		return 1
	}
	cmdArgs, err := prepareCommand(*c, args[2:])
	if err != nil {
		fmt.Fprintln(os.Stderr, "connectors:", err.Error())
		return 1
	}
	binary, err := resolveBinary(cmdArgs[0])
	if err != nil {
		fmt.Fprintln(os.Stderr, "connectors:", err.Error())
		return 127
	}
	code, err := runChild(binary, cmdArgs[1:], env, secrets, "", true)
	if err != nil {
		fmt.Fprintln(os.Stderr, "connectors:", err.Error())
		return 1
	}
	return code
}

func loadActiveConnector(store *Store, id string) (*Connector, error) {
	if strings.TrimSpace(id) == "" {
		return nil, errors.New("connector id is required")
	}
	c, err := store.Get(id)
	if err != nil {
		return nil, fmt.Errorf("connector %q is not configured", id)
	}
	if !c.Enabled {
		return nil, fmt.Errorf("connector %q is disabled; enable it in OpenSider Connectors", id)
	}
	if !store.IsConfigured(*c) {
		return nil, fmt.Errorf("connector %q is not fully configured; finish setup in OpenSider Connectors", id)
	}
	return c, nil
}

func connectorRunEnv(store *Store, c Connector) (map[string]string, []string, error) {
	env := map[string]string{}
	var secrets []string
	addSecret := func(key string) error {
		value, err := store.GetSecret(c.ID, key)
		if err != nil {
			return fmt.Errorf("missing credential %q for connector %q", key, c.ID)
		}
		secrets = append(secrets, value)
		return nil
	}
	switch c.Kind {
	case KindCustom:
		for _, key := range c.CredentialKeys {
			value, err := store.GetSecret(c.ID, key)
			if err != nil {
				return nil, nil, fmt.Errorf("missing credential %q for connector %q", key, c.ID)
			}
			env[key] = value
			secrets = append(secrets, value)
		}
	default:
		switch c.ID {
		case IDGitHub:
			if err := addSecret("token"); err != nil {
				return nil, nil, err
			}
			configDir, err := connectorProfileDir(store, c.ID)
			if err != nil {
				return nil, nil, err
			}
			token, _ := store.GetSecret(c.ID, "token")
			// Keep gh's state and credentials entirely inside OpenSider's data directory.
			env["GH_CONFIG_DIR"] = configDir
			env["GH_HOST"] = ""
			env["GITHUB_HOST"] = ""
			env["GH_ENTERPRISE_TOKEN"] = ""
			env["GITHUB_ENTERPRISE_TOKEN"] = ""
			env["GH_TOKEN"] = token
			env["GITHUB_TOKEN"] = token
			env["GH_PROMPT_DISABLED"] = "1"
			env["NO_COLOR"] = "1"
		case IDGitLab:
			if err := addSecret("token"); err != nil {
				return nil, nil, err
			}
			configDir, err := connectorProfileDir(store, c.ID)
			if err != nil {
				return nil, nil, err
			}
			token, _ := store.GetSecret(c.ID, "token")
			// Keep glab's config and credentials isolated from the user's local glab setup.
			env["GLAB_CONFIG_DIR"] = configDir
			env["GITLAB_TOKEN"] = token
			env["GLAB_TOKEN"] = token
			env["GITLAB_ACCESS_TOKEN"] = ""
			env["OAUTH_TOKEN"] = ""
			env["CI_JOB_TOKEN"] = ""
			env["GITLAB_API_HOST"] = ""
			env["GITLAB_SSH_HOST"] = ""
			env["GITLAB_HOST"] = ""
			env["GITLAB_PROTOCOL"] = ""
			base := strings.TrimSpace(c.Config["baseUrl"])
			if base == "" {
				base = "https://gitlab.com"
			}
			if u, err := url.Parse(base); err == nil && u.Host != "" {
				env["GITLAB_HOST"] = u.Host
				if u.Scheme == "http" {
					env["GITLAB_PROTOCOL"] = "http"
				}
			}
			env["GLAB_NO_PROMPT"] = "1"
			env["NO_PROMPT"] = "true"
			env["GLAB_CHECK_UPDATE"] = "0"
			env["GLAB_SEND_TELEMETRY"] = "false"
		case IDFigma:
			if err := addSecret("token"); err != nil {
				return nil, nil, err
			}
			token, _ := store.GetSecret(c.ID, "token")
			env["FIGMA_TOKEN"] = token
		case IDFeishu:
			env["LARKSUITE_CLI_NO_UPDATE_NOTIFIER"] = "1"
			env["LARKSUITE_CLI_NO_SKILLS_NOTIFIER"] = "1"
			if value, err := store.GetSecret(c.ID, "appSecret"); err == nil && value != "" {
				secrets = append(secrets, value)
			}
		case IDMeegle:
			env["MEEGLE_NO_UPDATE_CHECK"] = "1"
			env["NO_COLOR"] = "1"
		}
	}
	return env, secrets, nil
}

func connectorProfileDir(store *Store, id string) (string, error) {
	dir := filepath.Join(store.dir, "profiles", id)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", fmt.Errorf("prepare isolated config dir for %s: %w", id, err)
	}
	if err := os.Chmod(dir, 0o700); err != nil && runtime.GOOS != "windows" {
		return "", fmt.Errorf("secure isolated config dir for %s: %w", id, err)
	}
	return dir, nil
}

func prepareCommand(c Connector, args []string) ([]string, error) {
	base := executableBase(args[0])
	if isBlockedShell(base) {
		return nil, fmt.Errorf("command %q is not allowed through connector wrappers", base)
	}
	if c.Kind == KindCustom {
		return args, nil
	}
	for _, arg := range args[1:] {
		lower := strings.ToLower(arg)
		if lower == "--verbose" || lower == "--debug" || lower == "--trace" || lower == "--show-token" {
			return nil, fmt.Errorf("flag %s is not allowed through connector wrappers", arg)
		}
	}
	rest := append([]string{args[0]}, args[1:]...)
	switch c.ID {
	case IDFeishu:
		if base != "lark-cli" && base != "lark" {
			return nil, errors.New("Feishu connector only allows the official lark-cli")
		}
		for _, arg := range rest[1:] {
			if arg == "--profile" || strings.HasPrefix(arg, "--profile=") {
				return nil, errors.New("--profile is managed by OpenSider")
			}
			if strings.Contains(strings.ToLower(arg), "app-secret") {
				return nil, errors.New("secret-related flags are not allowed")
			}
		}
		if err := checkLarkSubcommand(rest[1:]); err != nil {
			return nil, err
		}
		profile := strings.TrimSpace(c.Config["profile"])
		if profile == "" {
			return nil, errors.New("Feishu profile is missing")
		}
		return append([]string{rest[0], "--profile", profile}, rest[1:]...), nil
	case IDMeegle:
		if base != "meegle" {
			return nil, errors.New("Meegle connector only allows the official meegle CLI")
		}
		for _, arg := range rest[1:] {
			if arg == "--profile" || strings.HasPrefix(arg, "--profile=") {
				return nil, errors.New("--profile is managed by OpenSider")
			}
		}
		if err := checkMeegleSubcommand(rest[1:]); err != nil {
			return nil, err
		}
		profile := strings.TrimSpace(c.Config["profile"])
		if profile == "" {
			return nil, errors.New("Meegle profile is missing")
		}
		return append([]string{rest[0], "--profile", profile}, rest[1:]...), nil
	case IDGitHub:
		if base != "gh" {
			return nil, errors.New("GitHub connector only allows the official gh CLI")
		}
		if err := checkGHSubcommand(rest[1:]); err != nil {
			return nil, err
		}
		return rest, nil
	case IDGitLab:
		if base != "glab" {
			return nil, errors.New("GitLab connector only allows the official glab CLI")
		}
		if err := checkGlabSubcommand(rest[1:]); err != nil {
			return nil, err
		}
		return rest, nil
	case IDFigma:
		return nil, errors.New("Figma connector has no CLI; use `connectors request figma`")
	default:
		return nil, errors.New("unsupported connector")
	}
}

func executableBase(command string) string {
	base := filepath.Base(strings.TrimSpace(command))
	if runtime.GOOS == "windows" {
		base = strings.TrimSuffix(strings.ToLower(base), filepath.Ext(base))
	}
	return base
}

func isBlockedShell(base string) bool {
	switch base {
	case "sh", "bash", "zsh", "fish", "dash", "ksh", "csh", "tcsh", "cmd", "cmd.exe",
		"powershell", "powershell.exe", "pwsh", "pwsh.exe", "env", "printenv", "set",
		"python", "python3", "node", "node.exe", "deno", "bun", "ruby", "perl", "php",
		"osascript", "xargs", "make", "ps", "top", "lsof":
		return true
	}
	return false
}

func checkLarkSubcommand(args []string) error {
	// Skip global flags such as --format / --json to find the actual subcommand.
	sub := ""
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "--format" || arg == "-q" || arg == "--json" {
			if i+1 < len(args) && arg == "--format" {
				i++
			}
			continue
		}
		if strings.HasPrefix(arg, "-") {
			continue
		}
		sub = strings.ToLower(arg)
		break
	}
	switch sub {
	case "config", "profile", "install", "update":
		return fmt.Errorf("lark-cli %s is managed by OpenSider and cannot be run by the Agent", sub)
	case "auth":
		next := firstNonFlag(args, sub)
		if next != "status" && next != "scopes" && next != "list" {
			return errors.New("lark-cli auth management is not allowed; ask the user to reconnect Feishu in OpenSider")
		}
	}
	for _, arg := range args {
		lower := strings.ToLower(arg)
		if lower == "--show-token" || strings.HasPrefix(lower, "--app-secret") || strings.Contains(lower, "app_secret") {
			return errors.New("secret-printing flags are not allowed")
		}
	}
	return nil
}

func checkMeegleSubcommand(args []string) error {
	sub := firstNonFlag(args, "")
	switch sub {
	case "auth":
		next := firstNonFlag(args, sub)
		if next != "status" {
			return errors.New("meegle auth management is not allowed; ask the user to reconnect Meegle in OpenSider")
		}
	case "config", "profile", "install", "upgrade":
		return fmt.Errorf("meegle %s is managed by OpenSider and cannot be run by the Agent", sub)
	}
	for _, arg := range args {
		lower := strings.ToLower(arg)
		if lower == "--show-token" || strings.Contains(lower, "token=") || strings.Contains(lower, "secret=") {
			return errors.New("secret-printing flags are not allowed")
		}
	}
	return nil
}

func checkGHSubcommand(args []string) error {
	first := firstNonFlag(args, "")
	for _, arg := range args {
		if strings.EqualFold(arg, "--show-token") {
			return errors.New("gh --show-token is not allowed")
		}
	}
	if first == "auth" {
		second := firstNonFlag(args, "auth")
		if second == "token" || second == "login" || second == "logout" || second == "refresh" || second == "setup-git" {
			return fmt.Errorf("gh auth %s is not allowed; credentials are managed by OpenSider", second)
		}
	}
	return nil
}

func checkGlabSubcommand(args []string) error {
	first := firstNonFlag(args, "")
	for _, arg := range args {
		if strings.EqualFold(arg, "--show-token") {
			return errors.New("glab --show-token is not allowed")
		}
	}
	if first == "auth" {
		second := firstNonFlag(args, "auth")
		if second == "token" || second == "login" || second == "logout" || second == "dpop" {
			return fmt.Errorf("glab auth %s is not allowed; credentials are managed by OpenSider", second)
		}
	}
	if first == "config" {
		for _, arg := range args {
			if strings.EqualFold(arg, "token") || strings.Contains(strings.ToLower(arg), "token") {
				return errors.New("glab config token access is not allowed")
			}
		}
	}
	return nil
}

func firstNonFlag(args []string, skip string) string {
	seenSkip := skip == ""
	for _, arg := range args {
		if arg == "" || strings.HasPrefix(arg, "-") {
			continue
		}
		if !seenSkip {
			if strings.EqualFold(arg, skip) {
				seenSkip = true
			}
			continue
		}
		return strings.ToLower(arg)
	}
	return ""
}

func resolveBinary(command string) (string, error) {
	command = strings.TrimSpace(command)
	if command == "" {
		return "", errors.New("empty command")
	}
	if strings.ContainsRune(command, os.PathSeparator) || strings.Contains(command, "/") {
		info, err := os.Stat(command)
		if err != nil {
			return "", fmt.Errorf("command not found: %s", command)
		}
		if info.IsDir() {
			return "", fmt.Errorf("command is a directory: %s", command)
		}
		return prepareConnectorBinary(command, command), nil
	}
	var dirs []string
	dirs = append(dirs, filepath.SplitList(paths.AgentPathEnv(""))...)
	dirs = append(dirs, filepath.SplitList(os.Getenv("PATH"))...)
	var exts []string
	if runtime.GOOS == "windows" {
		exts = paths.PathExts()
	} else {
		exts = []string{""}
	}
	for _, dir := range dirs {
		if strings.TrimSpace(dir) == "" {
			continue
		}
		for _, ext := range exts {
			candidate := filepath.Join(dir, command+ext)
			info, err := os.Stat(candidate)
			if err != nil || info.IsDir() {
				continue
			}
			if runtime.GOOS == "windows" || info.Mode().Perm()&0o111 != 0 {
				return prepareConnectorBinary(command, candidate), nil
			}
		}
	}
	return "", fmt.Errorf("command not found: %s (install the official CLI and retry)", command)
}

func mergedEnv(extra map[string]string) []string {
	base := os.Environ()
	pathKey := "PATH"
	for _, item := range base {
		if strings.HasPrefix(strings.ToUpper(item), "PATH=") {
			pathKey = item[:strings.Index(item, "=")]
			break
		}
	}
	pathValue := paths.AgentPathEnv("")
	if existing := os.Getenv("PATH"); existing != "" {
		pathValue = pathValue + string(os.PathListSeparator) + existing
	}
	envMap := map[string]string{}
	order := []string{}
	set := func(key, value string) {
		upper := strings.ToUpper(key)
		if _, exists := envMap[upper]; !exists {
			order = append(order, upper)
		}
		envMap[upper] = key + "=" + value
	}
	for _, item := range base {
		if idx := strings.Index(item, "="); idx > 0 {
			set(item[:idx], item[idx+1:])
		}
	}
	set(pathKey, pathValue)
	for key, value := range extra {
		set(key, value)
	}
	out := make([]string, 0, len(order))
	for _, key := range order {
		out = append(out, envMap[key])
	}
	return out
}

func runChild(binary string, args []string, extraEnv map[string]string, secrets []string, dir string, keepStdin bool) (int, error) {
	cmd := exec.Command(binary, args...)
	cmd.Env = mergedEnv(extraEnv)
	if dir != "" {
		cmd.Dir = dir
	}
	if keepStdin {
		cmd.Stdin = os.Stdin
	} else {
		cmd.Stdin = nil
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	if stdout.Len() > 0 {
		_, _ = os.Stdout.Write(ScrubSecrets(stdout.Bytes(), secrets))
	}
	if stderr.Len() > 0 {
		_, _ = os.Stderr.Write(ScrubSecrets(stderr.Bytes(), secrets))
	}
	if err == nil {
		return 0, nil
	}
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		code := exitErr.ExitCode()
		if code < 0 {
			code = 1
		}
		return code, nil
	}
	return 1, err
}

func ScrubSecrets(data []byte, secrets []string) []byte {
	out := data
	for _, secret := range secrets {
		secret = strings.TrimSpace(secret)
		if len(secret) < 4 {
			continue
		}
		out = bytes.ReplaceAll(out, []byte(secret), []byte("[REDACTED]"))
	}
	return out
}

type requestOptions struct {
	method  string
	rawURL  string
	data    string
	headers map[string]string
}

func parseRequestArgs(args []string) (string, requestOptions, error) {
	if len(args) < 1 {
		return "", requestOptions{}, errors.New("usage: connectors request <connector-id> --method <METHOD> --url <URL>")
	}
	id := args[0]
	opts := requestOptions{method: "GET", headers: map[string]string{}}
	for i := 1; i < len(args); i++ {
		arg := args[i]
		next := func() (string, error) {
			if i+1 >= len(args) {
				return "", fmt.Errorf("missing value for %s", arg)
			}
			i++
			return args[i], nil
		}
		switch arg {
		case "--method", "-X":
			value, err := next()
			if err != nil {
				return "", requestOptions{}, err
			}
			opts.method = strings.ToUpper(strings.TrimSpace(value))
		case "--url", "-u":
			value, err := next()
			if err != nil {
				return "", requestOptions{}, err
			}
			opts.rawURL = strings.TrimSpace(value)
		case "--data", "--body", "-d":
			value, err := next()
			if err != nil {
				return "", requestOptions{}, err
			}
			if strings.HasPrefix(value, "@") {
				return "", requestOptions{}, errors.New("--data must be inline data, not a file path")
			}
			opts.data = value
		case "--header", "-H":
			value, err := next()
			if err != nil {
				return "", requestOptions{}, err
			}
			name, val, ok := strings.Cut(value, "=")
			if !ok {
				name, val, ok = strings.Cut(value, ":")
			}
			if !ok || strings.TrimSpace(name) == "" {
				return "", requestOptions{}, fmt.Errorf("invalid header %q (use name=value)", value)
			}
			name = strings.TrimSpace(name)
			lower := strings.ToLower(name)
			if lower == "authorization" || lower == "cookie" || lower == "proxy-authorization" ||
				lower == "private-token" || lower == "x-figma-token" || lower == "x-api-key" {
				return "", requestOptions{}, fmt.Errorf("header %q is managed by OpenSider and cannot be overridden", name)
			}
			opts.headers[name] = strings.TrimSpace(val)
		default:
			return "", requestOptions{}, fmt.Errorf("unknown request option %q", arg)
		}
	}
	if opts.rawURL == "" {
		return "", requestOptions{}, errors.New("--url is required")
	}
	return id, opts, nil
}

func cmdRequest(store *Store, args []string) int {
	id, opts, err := parseRequestArgs(args)
	if err != nil {
		fmt.Fprintln(os.Stderr, "connectors:", err.Error())
		return 2
	}
	c, err := loadActiveConnector(store, id)
	if err != nil {
		fmt.Fprintln(os.Stderr, "connectors:", err.Error())
		return 1
	}
	code, err := executeRequest(store, *c, opts)
	if err != nil {
		fmt.Fprintln(os.Stderr, "connectors:", err.Error())
		return 1
	}
	return code
}

func executeRequest(store *Store, c Connector, opts requestOptions) (int, error) {
	switch c.Kind {
	case KindCustom:
		return 1, errors.New("custom connectors do not support request; use `connectors run` with their CLI")
	}
	switch c.ID {
	case IDFeishu:
		return feishuAPIRequest(store, c, opts)
	case IDGitHub:
		token, err := store.GetSecret(c.ID, "token")
		if err != nil {
			return 1, err
		}
		endpoint, err := absoluteAllowedURL(opts.rawURL, "https://api.github.com", "api.github.com", "/")
		if err != nil {
			return 1, err
		}
		opts.headers["Accept"] = "application/vnd.github+json"
		opts.headers["X-GitHub-Api-Version"] = "2022-11-28"
		opts.headers["Authorization"] = "Bearer " + token
		opts.headers["User-Agent"] = "OpenSider-Connector"
		return doHTTPRequest(endpoint, opts, []string{token})
	case IDGitLab:
		token, err := store.GetSecret(c.ID, "token")
		if err != nil {
			return 1, err
		}
		base := strings.TrimRight(strings.TrimSpace(c.Config["baseUrl"]), "/")
		if base == "" {
			base = "https://gitlab.com"
		}
		u, err := url.Parse(base)
		if err != nil || u.Host == "" {
			return 1, errors.New("invalid GitLab base URL")
		}
		endpoint, err := absoluteAllowedURL(opts.rawURL, base, u.Host, "/api/")
		if err != nil {
			return 1, err
		}
		opts.headers["PRIVATE-TOKEN"] = token
		opts.headers["User-Agent"] = "OpenSider-Connector"
		return doHTTPRequest(endpoint, opts, []string{token})
	case IDFigma:
		token, err := store.GetSecret(c.ID, "token")
		if err != nil {
			return 1, err
		}
		endpoint, err := absoluteAllowedURL(opts.rawURL, "https://api.figma.com", "api.figma.com", "/v1/")
		if err != nil {
			return 1, err
		}
		opts.headers["X-Figma-Token"] = token
		opts.headers["User-Agent"] = "OpenSider-Connector"
		return doHTTPRequest(endpoint, opts, []string{token})
	case IDMeegle:
		return 1, errors.New("Meegle connector uses the official meegle CLI; run it with `connectors run meegle -- meegle ...`")
	default:
		return 1, errors.New("request fallback is not available for this connector")
	}
}

func absoluteAllowedURL(raw, base, allowedHost, requiredPrefix string) (string, error) {
	raw = strings.TrimSpace(raw)
	if strings.HasPrefix(raw, "/") {
		raw = strings.TrimRight(base, "/") + raw
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", fmt.Errorf("invalid URL: %w", err)
	}
	if u.Scheme != "https" {
		return "", errors.New("only https URLs are allowed")
	}
	if !strings.EqualFold(u.Hostname(), allowedHost) {
		return "", fmt.Errorf("host %q is not allowed for this connector", u.Hostname())
	}
	if u.User != nil {
		return "", errors.New("URL must not contain credentials")
	}
	if requiredPrefix != "/" && !strings.HasPrefix(u.Path, requiredPrefix) {
		return "", fmt.Errorf("path must start with %s", requiredPrefix)
	}
	return u.String(), nil
}

func doHTTPRequest(endpoint string, opts requestOptions, secrets []string) (int, error) {
	method := opts.method
	if method == "" {
		method = "GET"
	}
	var body io.Reader
	if opts.data != "" {
		body = strings.NewReader(opts.data)
	}
	ctx, cancel := context.WithTimeout(context.Background(), requestTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, endpoint, body)
	if err != nil {
		return 1, err
	}
	if opts.data != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for name, value := range opts.headers {
		req.Header.Set(name, value)
	}
	client := &http.Client{
		Timeout: requestTimeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	resp, err := client.Do(req)
	if err != nil {
		return 1, fmt.Errorf("request failed: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes+1))
	if err != nil {
		return 1, err
	}
	if len(raw) > maxResponseBytes {
		return 1, errors.New("response body exceeds 8 MiB limit")
	}
	scrubbed := ScrubSecrets(raw, secrets)
	if len(scrubbed) > 0 {
		_, _ = os.Stdout.Write(scrubbed)
		if scrubbed[len(scrubbed)-1] != '\n' {
			fmt.Fprintln(os.Stdout)
		}
	}
	if resp.StatusCode >= 400 {
		fmt.Fprintf(os.Stderr, "connectors: upstream returned HTTP %d\n", resp.StatusCode)
		return 1, nil
	}
	return 0, nil
}

func feishuAPIRequest(store *Store, c Connector, opts requestOptions) (int, error) {
	endpoint := strings.TrimSpace(opts.rawURL)
	path := endpoint
	if strings.HasPrefix(endpoint, "http://") || strings.HasPrefix(endpoint, "https://") {
		u, err := url.Parse(endpoint)
		if err != nil {
			return 1, fmt.Errorf("invalid Feishu URL: %w", err)
		}
		if u.Scheme != "https" || (!strings.EqualFold(u.Hostname(), "open.feishu.cn") && !strings.EqualFold(u.Hostname(), "open.larksuite.com")) {
			return 1, errors.New("Feishu requests must target open.feishu.cn or open.larksuite.com")
		}
		if u.RawQuery != "" {
			path = u.Path + "?" + u.RawQuery
		} else {
			path = u.Path
		}
	}
	if !strings.HasPrefix(path, "/open-apis/") {
		return 1, errors.New("Feishu API path must start with /open-apis/")
	}
	profile := strings.TrimSpace(c.Config["profile"])
	var secrets []string
	if value, err := store.GetSecret(c.ID, "appSecret"); err == nil && value != "" {
		secrets = append(secrets, value)
	}
	// Prefer the managed lark-cli profile when available.
	if binary, err := resolveBinary("lark-cli"); err == nil && profile != "" {
		args := []string{"--profile", profile, "api", opts.method, path, "--as", "bot"}
		if opts.data != "" {
			args = append(args, "--data", opts.data)
		}
		env := map[string]string{
			"LARKSUITE_CLI_NO_UPDATE_NOTIFIER": "1",
			"LARKSUITE_CLI_NO_SKILLS_NOTIFIER": "1",
		}
		code, err := runChild(binary, args, env, secrets, "", false)
		if err == nil && code == 0 {
			return 0, nil
		}
		if c.Config["authMode"] != "manual" {
			return code, err
		}
	}
	// Manual app credentials fallback: obtain a tenant access token locally and call REST.
	appID := strings.TrimSpace(c.Config["appId"])
	appSecret, err := store.GetSecret(c.ID, "appSecret")
	if appID == "" || err != nil || appSecret == "" {
		return 1, errors.New("lark-cli is unavailable and no manual Feishu app credentials are stored")
	}
	secrets = append(secrets, appID, appSecret)
	token, err := feishuTenantToken(appID, appSecret)
	if err != nil {
		return 1, err
	}
	secrets = append(secrets, token)
	opts.headers["Authorization"] = "Bearer " + token
	return doHTTPRequest("https://open.feishu.cn"+path, opts, secrets)
}

func feishuTenantToken(appID, appSecret string) (string, error) {
	payload, _ := json.Marshal(map[string]string{"app_id": appID, "app_secret": appSecret})
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json; charset=utf-8")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("Feishu token request failed: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", err
	}
	var parsed struct {
		Code              int    `json:"code"`
		Msg               string `json:"msg"`
		TenantAccessToken string `json:"tenant_access_token"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return "", fmt.Errorf("decode Feishu token response: %w", err)
	}
	if parsed.Code != 0 || parsed.TenantAccessToken == "" {
		return "", fmt.Errorf("Feishu token error: code=%d msg=%s", parsed.Code, parsed.Msg)
	}
	return parsed.TenantAccessToken, nil
}

func cmdService(args []string) int {
	if len(args) == 0 {
		fmt.Fprintln(os.Stderr, "connectors: usage: connectors service <install|uninstall|status>")
		return 2
	}
	switch args[0] {
	case "install":
		binary := paths.RuntimeBinaryPath()
		if len(args) > 1 {
			binary = args[1]
		}
		if err := InstallDaemonService(binary); err != nil {
			fmt.Fprintln(os.Stderr, "connectors:", err.Error())
			return 1
		}
		return 0
	case "uninstall":
		if err := UninstallDaemonService(); err != nil {
			fmt.Fprintln(os.Stderr, "connectors:", err.Error())
			return 1
		}
		return 0
	case "status":
		status, err := DaemonServiceStatus()
		fmt.Println(status)
		if err != nil {
			fmt.Fprintln(os.Stderr, "connectors:", err.Error())
			return 1
		}
		return 0
	default:
		fmt.Fprintf(os.Stderr, "connectors: unknown service command %q\n", args[0])
		return 2
	}
}
