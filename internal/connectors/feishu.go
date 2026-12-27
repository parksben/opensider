package connectors

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const (
	feishuOpenBase = "https://open.feishu.cn"
)

var ansiPattern = regexp.MustCompile(`\x1b\[[0-9;?]*[ -/]*[@-~]`)
var urlPattern = regexp.MustCompile(`https?://[^\s"'<>]+`)
var appIDPattern = regexp.MustCompile(`cli_[A-Za-z0-9]+`)

type DeviceAuth struct {
	DeviceCode string
	UserCode   string
	VerifyURL  string
	Interval   int
	ExpiresIn  int
	ClientID   string
}

type AuthInfo struct {
	Identity      string
	Verified      bool
	UserAvailable bool
	BotAvailable  bool
	UserOpenID    string
	UserName      string
	BotOpenID     string
	BotName       string
	Raw           map[string]any
}

type BotIdentity struct {
	OpenID string
	AppID  string
	Name   string
	Raw    map[string]any
}

type ChatInfo struct {
	ID      string
	Name    string
	Mode    string
	OwnerID string
	Raw     map[string]any
}

type ChatMember struct {
	ID     string
	Name   string
	AppID  string
	IsBots bool
}

type ChatMembers struct {
	Users []ChatMember
	Bots  []ChatMember
}

func FeishuProfileForAppID(appID string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(appID)))
	return "opensider-feishu-" + hex.EncodeToString(sum[:5])
}

func NewFeishuProfileName() string {
	buf := make([]byte, 4)
	_, _ = rand.Read(buf)
	return "opensider-feishu-managed-" + hex.EncodeToString(buf)
}

func resolveLarkCLI() (string, error) {
	path, err := resolveBinary("lark-cli")
	if err != nil {
		return "", errors.New("lark-cli is not installed; install it with `npm install -g @larksuite/cli@latest`")
	}
	return path, nil
}

type larkOptions struct {
	timeout time.Duration
	stdin   string
	dir     string
	env     map[string]string
}

func larkEnv(extra map[string]string) map[string]string {
	env := map[string]string{
		"LARKSUITE_CLI_NO_UPDATE_NOTIFIER": "1",
		"LARKSUITE_CLI_NO_SKILLS_NOTIFIER": "1",
		"NO_COLOR":                         "1",
	}
	for k, v := range extra {
		env[k] = v
	}
	return env
}

func runLark(profile string, args []string, opts larkOptions) (string, string, error) {
	binary, err := resolveLarkCLI()
	if err != nil {
		return "", "", err
	}
	full := make([]string, 0, len(args)+2)
	if strings.TrimSpace(profile) != "" {
		full = append(full, "--profile", profile)
	}
	full = append(full, args...)
	timeout := opts.timeout
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, binary, full...)
	cmd.Env = mergedEnv(larkEnv(opts.env))
	if opts.dir != "" {
		cmd.Dir = opts.dir
	}
	if opts.stdin != "" {
		cmd.Stdin = strings.NewReader(opts.stdin)
	} else {
		cmd.Stdin = nil
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	runErr := cmd.Run()
	out := stdout.String()
	errOut := ansiPattern.ReplaceAllString(stderr.String(), "")
	if ctx.Err() == context.DeadlineExceeded {
		return out, errOut, fmt.Errorf("lark-cli %s timed out after %s", firstWords(args, 3), timeout)
	}
	if runErr != nil {
		message := strings.TrimSpace(errOut)
		if message == "" {
			message = strings.TrimSpace(out)
		}
		if message == "" {
			message = runErr.Error()
		}
		return out, errOut, fmt.Errorf("lark-cli %s failed: %s", firstWords(args, 3), message)
	}
	return out, errOut, nil
}

func firstWords(args []string, n int) string {
	if len(args) < n {
		n = len(args)
	}
	return strings.Join(args[:n], " ")
}

func parseJSONOutput(raw string) (map[string]any, error) {
	text := ansiPattern.ReplaceAllString(raw, "")
	start := strings.IndexByte(text, '{')
	if start < 0 {
		start = strings.IndexByte(text, '[')
	}
	if start < 0 {
		return nil, errors.New("no JSON output found")
	}
	var value any
	decoder := json.NewDecoder(strings.NewReader(text[start:]))
	if err := decoder.Decode(&value); err != nil {
		return nil, err
	}
	switch typed := value.(type) {
	case map[string]any:
		return typed, nil
	case []any:
		return map[string]any{"items": typed}, nil
	default:
		return nil, errors.New("unexpected JSON output")
	}
}

func ConfigShow(profile string) (map[string]any, error) {
	out, _, err := runLark(profile, []string{"config", "show"}, larkOptions{timeout: 20 * time.Second})
	if err != nil {
		return nil, err
	}
	return parseJSONOutput(out)
}

func (a AuthInfo) IsAuthorized() bool {
	return a.Identity != "" && a.Identity != "none" && (a.UserAvailable || a.BotAvailable)
}

func AuthStatus(profile string, verify bool) (AuthInfo, error) {
	args := []string{"auth", "status", "--json"}
	if verify {
		args = append(args, "--verify")
	}
	out, _, err := runLark(profile, args, larkOptions{timeout: 40 * time.Second})
	if err != nil {
		return AuthInfo{}, err
	}
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return AuthInfo{}, err
	}
	info := AuthInfo{Raw: parsed}
	info.Identity = strings.ToLower(str(parsed["identity"]))
	if rawVerified, ok := parsed["verified"].(bool); ok {
		info.Verified = rawVerified
	}
	identities, _ := parsed["identities"].(map[string]any)
	if user, ok := identities["user"].(map[string]any); ok {
		info.UserAvailable = boolValue(user["available"])
		info.UserOpenID = firstString(user, "openId", "open_id", "userId")
		info.UserName = firstString(user, "userName", "name", "enName")
	}
	if bot, ok := identities["bot"].(map[string]any); ok {
		info.BotAvailable = boolValue(bot["available"])
		info.BotOpenID = firstString(bot, "openId", "open_id")
		info.BotName = firstString(bot, "userName", "name", "appName")
	}
	if info.UserOpenID == "" {
		info.UserOpenID = firstString(parsed, "userOpenId", "openId")
	}
	if info.UserName == "" {
		info.UserName = firstString(parsed, "userName", "name")
	}
	return info, nil
}

func boolValue(value any) bool {
	switch typed := value.(type) {
	case bool:
		return typed
	case string:
		return typed == "true" || typed == "1" || typed == "ok" || typed == "available"
	default:
		return false
	}
}

func firstString(values map[string]any, keys ...string) string {
	for _, key := range keys {
		if value, ok := values[key]; ok && value != nil {
			if s, ok := value.(string); ok && strings.TrimSpace(s) != "" {
				return strings.TrimSpace(s)
			}
		}
	}
	return ""
}

func ConfigureManual(profile, appID, appSecret string) error {
	appID = strings.TrimSpace(appID)
	if appID == "" || strings.TrimSpace(appSecret) == "" {
		return errors.New("App ID and App Secret are required")
	}
	if strings.TrimSpace(profile) == "" {
		profile = FeishuProfileForAppID(appID)
	}
	args := []string{"config", "init", "--app-id", appID, "--app-secret-stdin", "--name", profile, "--brand", "feishu"}
	_, _, err := runLark("", args, larkOptions{timeout: 40 * time.Second, stdin: appSecret + "\n"})
	if err == nil {
		return nil
	}
	// The dedicated profile may already exist from an earlier connection; recreate it.
	_, _, _ = runLark("", []string{"profile", "remove", "--name", profile}, larkOptions{timeout: 20 * time.Second})
	if _, _, retryErr := runLark("", args, larkOptions{timeout: 40 * time.Second, stdin: appSecret + "\n"}); retryErr != nil {
		return retryErr
	}
	return nil
}

// StartManagedConfigInit runs `lark-cli config init --new` and calls onURL with the verification URL.
func StartManagedConfigInit(profile string, onURL func(string)) (string, error) {
	binary, err := resolveLarkCLI()
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(profile) == "" {
		return "", errors.New("profile name is required")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, binary, "config", "init", "--new", "--name", profile, "--brand", "feishu")
	cmd.Env = mergedEnv(larkEnv(nil))
	cmd.Stdin = nil
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return "", err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return "", err
	}
	if err := cmd.Start(); err != nil {
		return "", err
	}
	urlSent := false
	seenURL := func(line string) {
		if urlSent {
			return
		}
		clean := ansiPattern.ReplaceAllString(line, "")
		for _, candidate := range urlPattern.FindAllString(clean, -1) {
			candidate = strings.TrimRight(candidate, ".,);")
			if strings.Contains(candidate, "open.feishu.cn") || strings.Contains(candidate, "accounts.feishu.cn") || strings.Contains(candidate, "feishu.cn") {
				urlSent = true
				if onURL != nil {
					onURL(candidate)
				}
				return
			}
		}
	}
	var outBuf, errBuf bytes.Buffer
	readPipe := func(reader io.Reader, sink *bytes.Buffer) {
		scanner := bufio.NewScanner(reader)
		scanner.Buffer(make([]byte, 0, 64*1024), 1<<20)
		for scanner.Scan() {
			line := scanner.Text()
			sink.WriteString(line + "\n")
			seenURL(line)
		}
	}
	done := make(chan struct{})
	go func() {
		readPipe(stdout, &outBuf)
		close(done)
	}()
	go readPipe(stderr, &errBuf)
	readErr := cmd.Wait()
	<-done
	if ctx.Err() == context.DeadlineExceeded {
		return "", errors.New("creating Feishu app timed out")
	}
	if readErr != nil {
		message := strings.TrimSpace(ansiPattern.ReplaceAllString(errBuf.String(), ""))
		if message == "" {
			message = strings.TrimSpace(outBuf.String())
		}
		if message == "" {
			message = readErr.Error()
		}
		return "", fmt.Errorf("creating Feishu app failed: %s", message)
	}
	appID := appIDPattern.FindString(outBuf.String())
	if appID == "" {
		appID = appIDPattern.FindString(errBuf.String())
	}
	if appID == "" {
		if config, err := ConfigShow(profile); err == nil {
			appID = firstString(config, "appId", "app_id")
		}
	}
	if appID == "" {
		return "", errors.New("Feishu app was created but the App ID could not be read")
	}
	return appID, nil
}

func StartAuth(profile string) (DeviceAuth, error) {
	out, _, err := runLark(profile, []string{"auth", "login", "--recommend", "--no-wait", "--json"}, larkOptions{timeout: 40 * time.Second})
	if err != nil {
		return DeviceAuth{}, err
	}
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return DeviceAuth{}, err
	}
	auth := DeviceAuth{
		DeviceCode: firstString(parsed, "device_code", "deviceCode"),
		UserCode:   firstString(parsed, "user_code", "userCode"),
		VerifyURL:  firstString(parsed, "verification_url", "verification_uri_complete", "verification_uri"),
		ClientID:   firstString(parsed, "client_id", "clientId"),
	}
	if auth.DeviceCode == "" || auth.VerifyURL == "" {
		return DeviceAuth{}, errors.New("Feishu auth did not return a device code and verification URL")
	}
	if value, ok := parsed["interval"].(float64); ok {
		auth.Interval = int(value)
	}
	if value, ok := parsed["expires_in"].(float64); ok {
		auth.ExpiresIn = int(value)
	}
	return auth, nil
}

func WaitAuth(profile, deviceCode string, timeout time.Duration) error {
	if timeout <= 0 {
		timeout = 10 * time.Minute
	}
	_, _, err := runLark(profile, []string{"auth", "login", "--device-code", deviceCode, "--json"}, larkOptions{timeout: timeout})
	return err
}

type ManifestAddons struct {
	Scopes    *AddonsScopes    `json:"scopes,omitempty"`
	Events    *AddonsEvents    `json:"events,omitempty"`
	Callbacks *AddonsCallbacks `json:"callbacks,omitempty"`
}

type AddonsScopes struct {
	Tenant []string `json:"tenant"`
	User   []string `json:"user"`
}

type AddonsEvents struct {
	Items AddonsEventItems `json:"items"`
}

type AddonsEventItems struct {
	Tenant []string `json:"tenant"`
	User   []string `json:"user"`
}

type AddonsCallbacks struct {
	Items []string `json:"items"`
}

var FeishuRequiredScopes = []string{
	"im:message.p2p_msg:readonly",
	"im:message.group_msg",
	"im:message:send_as_bot",
	"im:message:readonly",
	"im:message.reactions:write_only",
	"im:chat:read",
	"im:chat:create",
	"im:chat:update",
	"im:chat:delete",
	"im:chat.managers:write_only",
	"im:chat:operate_as_owner",
	"im:chat.members:read",
	"im:chat.members:write_only",
	"im:resource",
	"application:application:patch",
	"application:application:self_manage",
}

var FeishuRequiredUserScopes = []string{
	"docx:document:readonly",
	"docs:document.content:read",
	"drive:drive.metadata:readonly",
	"drive:file:download",
	"wiki:node:read",
	"wiki:space:read",
	"sheets:spreadsheet:read",
	"base:app:read",
	"base:record:read",
}

var FeishuRequiredEvents = []string{
	"im.message.receive_v1",
	"im.chat.member.user.added_v1",
	"im.chat.member.user.deleted_v1",
}

const FeishuCardCallback = "card.action.trigger"

func FeishuLauncherURL(appID string) string {
	addons := ManifestAddons{
		Scopes: &AddonsScopes{
			Tenant: append([]string(nil), FeishuRequiredScopes...),
			User:   append([]string(nil), FeishuRequiredUserScopes...),
		},
		Events: &AddonsEvents{
			Items: AddonsEventItems{
				Tenant: append([]string(nil), FeishuRequiredEvents...),
				User:   []string{},
			},
		},
		Callbacks: &AddonsCallbacks{Items: []string{FeishuCardCallback}},
	}
	raw, err := json.Marshal(addons)
	if err != nil {
		return fmt.Sprintf("%s/page/launcher?clientID=%s", feishuOpenBase, appID)
	}
	var buf bytes.Buffer
	gw := gzip.NewWriter(&buf)
	if _, err := gw.Write(raw); err != nil {
		return fmt.Sprintf("%s/page/launcher?clientID=%s", feishuOpenBase, appID)
	}
	_ = gw.Close()
	encoded := base64.RawURLEncoding.EncodeToString(buf.Bytes())
	return fmt.Sprintf("%s/page/launcher?clientID=%s&addons=%s", feishuOpenBase, appID, encoded)
}

func CheckEventSubscriptions(profile string) map[string]string {
	failures := map[string]string{}
	keys := append(append([]string(nil), FeishuRequiredEvents...), FeishuCardCallback)
	for _, key := range keys {
		out, errOut, err := runLark(profile, []string{"event", "consume", key, "--as", "bot", "--dry-run"}, larkOptions{timeout: 25 * time.Second})
		if err != nil {
			msg := strings.TrimSpace(errOut)
			if msg == "" {
				msg = err.Error()
			}
			failures[key] = msg
			continue
		}
		if problem := dryRunDecisionError(out); problem != "" {
			failures[key] = problem
		}
	}
	return failures
}

func GetBotInfo(profile string) (BotIdentity, error) {
	out, _, err := runLark(profile, []string{"api", "GET", "/open-apis/bot/v3/info", "--as", "bot"}, larkOptions{timeout: 25 * time.Second})
	if err != nil {
		return BotIdentity{}, err
	}
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return BotIdentity{}, err
	}
	info := BotIdentity{Raw: parsed}
	bot, _ := parsed["bot"].(map[string]any)
	if bot == nil {
		if data, ok := parsed["data"].(map[string]any); ok {
			if nested, ok := data["bot"].(map[string]any); ok {
				bot = nested
			}
		}
	}
	if bot == nil {
		bot = parsed
	}
	info.OpenID = firstString(bot, "open_id", "openId")
	info.AppID = firstString(bot, "app_id", "appId")
	info.Name = firstString(bot, "app_name", "appName", "name")
	if info.OpenID == "" {
		info.OpenID = firstString(parsed, "open_id", "openId")
	}
	if info.Name == "" {
		info.Name = firstString(parsed, "app_name", "appName", "name")
	}
	return info, nil
}

func ChatList(profile string) ([]ChatInfo, error) {
	out, _, err := runLark(profile, []string{"im", "+chat-list", "--as", "bot", "--page-all", "--format", "json"}, larkOptions{timeout: 30 * time.Second})
	if err != nil {
		return nil, err
	}
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return nil, err
	}
	items := findMapArray(parsed, "chats", "items")
	chats := make([]ChatInfo, 0, len(items))
	for _, item := range items {
		id := firstString(item, "chat_id", "chatId", "id")
		if id == "" {
			continue
		}
		chats = append(chats, ChatInfo{
			ID:      id,
			Name:    firstString(item, "name", "chat_name"),
			Mode:    firstString(item, "chat_mode", "chatMode", "type"),
			OwnerID: firstString(item, "owner_id", "ownerId"),
			Raw:     item,
		})
	}
	return chats, nil
}

func ChatMembersList(profile, chatID string) (ChatMembers, error) {
	out, _, err := runLark(profile, []string{"im", "+chat-members-list", "--chat-id", chatID, "--as", "bot", "--page-all", "--page-limit", "0", "--format", "json"}, larkOptions{timeout: 30 * time.Second})
	if err != nil {
		return ChatMembers{}, err
	}
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return ChatMembers{}, err
	}
	usersRaw := findMapArray(parsed, "users")
	botsRaw := findMapArray(parsed, "bots")
	var result ChatMembers
	for _, item := range usersRaw {
		id := firstString(item, "member_id", "memberId", "open_id", "openId", "id")
		if id == "" {
			continue
		}
		result.Users = append(result.Users, ChatMember{ID: id, Name: firstString(item, "name", "user_name")})
	}
	for _, item := range botsRaw {
		id := firstString(item, "member_id", "memberId", "open_id", "openId", "id")
		if id == "" {
			continue
		}
		result.Bots = append(result.Bots, ChatMember{
			ID:     id,
			Name:   firstString(item, "name", "bot_name"),
			AppID:  firstString(item, "app_id", "appId"),
			IsBots: true,
		})
	}
	return result, nil
}

func findMapArray(root map[string]any, keys ...string) []map[string]any {
	for _, key := range keys {
		if raw, ok := root[key]; ok {
			if arr := toMapSlice(raw); arr != nil {
				return arr
			}
		}
	}
	for _, value := range root {
		if nested, ok := value.(map[string]any); ok {
			if arr := findMapArray(nested, keys...); arr != nil {
				return arr
			}
		}
	}
	return nil
}

func toMapSlice(value any) []map[string]any {
	arr, ok := value.([]any)
	if !ok {
		return nil
	}
	out := make([]map[string]any, 0, len(arr))
	for _, item := range arr {
		if m, ok := item.(map[string]any); ok {
			out = append(out, m)
		}
	}
	return out
}

func findStringDeep(root any, keys ...string) string {
	switch typed := root.(type) {
	case map[string]any:
		for _, key := range keys {
			if value, ok := typed[key]; ok {
				if s, ok := value.(string); ok && strings.TrimSpace(s) != "" {
					return strings.TrimSpace(s)
				}
			}
		}
		for _, value := range typed {
			if found := findStringDeep(value, keys...); found != "" {
				return found
			}
		}
	case []any:
		for _, item := range typed {
			if found := findStringDeep(item, keys...); found != "" {
				return found
			}
		}
	}
	return ""
}

func CreateChat(profile, name, ownerOpenID string) (ChatInfo, error) {
	args := []string{"im", "+chat-create", "--as", "bot", "--type", "private", "--set-bot-manager", "--format", "json"}
	if strings.TrimSpace(name) != "" {
		args = append(args, "--name", name)
	}
	if owner := strings.TrimSpace(ownerOpenID); owner != "" {
		args = append(args, "--users", owner)
	}
	out, _, err := runLark(profile, args, larkOptions{timeout: 30 * time.Second})
	if err != nil {
		return ChatInfo{}, err
	}
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return ChatInfo{}, err
	}
	chatID := findStringDeep(parsed, "chat_id", "chatId")
	if chatID == "" {
		return ChatInfo{}, errors.New("Feishu group created but chat_id was missing")
	}
	return ChatInfo{ID: chatID, Name: name, Raw: parsed}, nil
}

func larkResponseError(action, out string) error {
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return nil
	}
	fail := func(detail string) error {
		if detail == "" {
			detail = "request failed"
		}
		return fmt.Errorf("lark-cli %s failed: %s", action, detail)
	}
	if ok, present := parsed["ok"].(bool); present && !ok {
		return fail(findStringDeep(parsed, "msg", "message"))
	}
	switch code := parsed["code"].(type) {
	case float64:
		if code != 0 {
			detail := findStringDeep(parsed, "msg", "message")
			if detail == "" {
				detail = fmt.Sprintf("code %v", code)
			}
			return fail(detail)
		}
	case string:
		if trimmed := strings.TrimSpace(code); trimmed != "" && trimmed != "0" {
			detail := findStringDeep(parsed, "msg", "message")
			if detail == "" {
				detail = "code " + trimmed
			}
			return fail(detail)
		}
	}
	return nil
}

func DissolveChat(profile, chatID string) error {
	chatID = strings.TrimSpace(chatID)
	if chatID == "" {
		return errors.New("chat id is required")
	}
	out, _, err := runLark(profile, []string{"api", "DELETE", "/open-apis/im/v1/chats/" + chatID, "--as", "bot"}, larkOptions{timeout: 30 * time.Second})
	if err != nil {
		return err
	}
	return larkResponseError("api DELETE", out)
}

func AddChatManager(profile, chatID, userOpenID string) error {
	chatID = strings.TrimSpace(chatID)
	userOpenID = strings.TrimSpace(userOpenID)
	if chatID == "" {
		return errors.New("chat id is required")
	}
	if userOpenID == "" {
		return errors.New("user open_id is required")
	}
	data, _ := json.Marshal(map[string]any{"manager_ids": []string{userOpenID}})
	out, _, err := runLark(profile, []string{
		"im", "chat.managers", "add_managers", "--as", "bot",
		"--chat-id", chatID, "--member-id-type", "open_id",
		"--data", string(data), "--format", "json",
	}, larkOptions{timeout: 30 * time.Second})
	if err != nil {
		return err
	}
	return larkResponseError("im chat.managers add_managers", out)
}

func SendCard(profile, chatID, userID string, card map[string]any, idempotencyKey string) (string, error) {
	raw, err := json.Marshal(card)
	if err != nil {
		return "", err
	}
	args := []string{"im", "+messages-send", "--as", "bot", "--msg-type", "interactive", "--content", string(raw), "--format", "json"}
	if chatID != "" {
		args = append(args, "--chat-id", chatID)
	} else if userID != "" {
		args = append(args, "--user-id", userID)
	} else {
		return "", errors.New("chat_id or user_id is required")
	}
	if idempotencyKey != "" {
		if len(idempotencyKey) > 50 {
			idempotencyKey = idempotencyKey[:50]
		}
		args = append(args, "--idempotency-key", idempotencyKey)
	}
	out, _, err := runLark(profile, args, larkOptions{timeout: 30 * time.Second})
	if err != nil {
		return "", err
	}
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return "", err
	}
	return findStringDeep(parsed, "message_id", "messageId"), nil
}

func SendReplyCard(profile, messageID string, card map[string]any, idempotencyKey string) (string, error) {
	raw, err := json.Marshal(card)
	if err != nil {
		return "", err
	}
	messageID = strings.TrimSpace(messageID)
	if messageID == "" {
		return "", errors.New("message_id is required")
	}
	args := []string{"im", "+messages-reply", "--as", "bot", "--msg-type", "interactive", "--content", string(raw), "--format", "json", "--message-id", messageID}
	if idempotencyKey != "" {
		if len(idempotencyKey) > 50 {
			idempotencyKey = idempotencyKey[:50]
		}
		args = append(args, "--idempotency-key", idempotencyKey)
	}
	out, _, err := runLark(profile, args, larkOptions{timeout: 30 * time.Second})
	if err != nil {
		return "", err
	}
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return "", err
	}
	return findStringDeep(parsed, "message_id", "messageId"), nil
}

func SendText(profile, chatID, userID, text string) (string, error) {
	content, _ := json.Marshal(map[string]string{"text": text})
	args := []string{"im", "+messages-send", "--as", "bot", "--msg-type", "text", "--content", string(content), "--format", "json"}
	if chatID != "" {
		args = append(args, "--chat-id", chatID)
	} else if userID != "" {
		args = append(args, "--user-id", userID)
	} else {
		return "", errors.New("chat_id or user_id is required")
	}
	out, _, err := runLark(profile, args, larkOptions{timeout: 30 * time.Second})
	if err != nil {
		return "", err
	}
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return "", err
	}
	return findStringDeep(parsed, "message_id", "messageId"), nil
}

func PatchCard(profile, messageID string, card map[string]any) error {
	content, err := json.Marshal(card)
	if err != nil {
		return err
	}
	data, _ := json.Marshal(map[string]string{"content": string(content)})
	_, _, err = runLark(profile, []string{"api", "PATCH", "/open-apis/im/v1/messages/" + messageID, "--data", string(data), "--as", "bot"}, larkOptions{timeout: 30 * time.Second})
	return err
}

func UpdateCardByToken(profile, token string, card map[string]any) error {
	if strings.TrimSpace(token) == "" {
		return errors.New("card update token is empty")
	}
	data, err := json.Marshal(map[string]any{"token": token, "card": card})
	if err != nil {
		return err
	}
	_, _, err = runLark(profile, []string{"api", "POST", "/open-apis/interactive/v1/card/update", "--data", string(data), "--as", "bot"}, larkOptions{timeout: 30 * time.Second})
	return err
}

func AddReaction(profile, messageID, emoji string) (string, error) {
	if strings.TrimSpace(emoji) == "" {
		emoji = "OnIt"
	}
	params, _ := json.Marshal(map[string]string{"message_id": messageID})
	data, _ := json.Marshal(map[string]any{"reaction_type": map[string]string{"emoji_type": emoji}})
	out, _, err := runLark(profile, []string{"im", "reactions", "create", "--params", string(params), "--data", string(data), "--as", "bot", "--format", "json"}, larkOptions{timeout: 15 * time.Second})
	if err != nil {
		return "", err
	}
	parsed, err := parseJSONOutput(out)
	if err == nil {
		return findStringDeep(parsed, "reaction_id", "reactionId"), nil
	}
	return "", nil
}

func RemoveReaction(profile, messageID, reactionID string) error {
	if strings.TrimSpace(messageID) == "" || strings.TrimSpace(reactionID) == "" {
		return nil
	}
	params, _ := json.Marshal(map[string]string{"message_id": messageID, "reaction_id": reactionID})
	_, _, err := runLark(profile, []string{"im", "reactions", "delete", "--params", string(params), "--as", "bot"}, larkOptions{timeout: 15 * time.Second})
	return err
}

func DownloadResource(profile, messageID, fileKey, kind, destDir, filename string) (string, error) {
	if err := os.MkdirAll(destDir, 0o700); err != nil {
		return "", err
	}
	if strings.TrimSpace(filename) == "" {
		filename = fileKey
	}
	filename = filepath.Base(filename)
	if filename == "" || filename == "." || filename == string(os.PathSeparator) {
		filename = "resource"
	}
	_, _, err := runLark(profile, []string{
		"im", "+messages-resources-download",
		"--message-id", messageID,
		"--file-key", fileKey,
		"--type", kind,
		"--output", filename,
		"--as", "bot",
	}, larkOptions{timeout: 2 * time.Minute, dir: destDir})
	if err != nil {
		return "", err
	}
	full := filepath.Join(destDir, filename)
	if info, statErr := os.Stat(full); statErr == nil && !info.IsDir() {
		return detectAndRenameMedia(full), nil
	}
	// The CLI may pick an extension; return the newest file in the directory.
	entries, _ := os.ReadDir(destDir)
	var newest string
	var newestTime time.Time
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if info.ModTime().After(newestTime) {
			newestTime = info.ModTime()
			newest = filepath.Join(destDir, entry.Name())
		}
	}
	if newest == "" {
		return "", fmt.Errorf("download completed but no file found for %s", fileKey)
	}
	return newest, nil
}

func detectAndRenameMedia(path string) string {
	raw, err := os.ReadFile(path)
	if err != nil || len(raw) < 12 {
		return path
	}
	ext := ""
	switch {
	case len(raw) >= 8 && bytes.Equal(raw[:8], []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}):
		ext = ".png"
	case len(raw) >= 3 && raw[0] == 0xff && raw[1] == 0xd8 && raw[2] == 0xff:
		ext = ".jpg"
	case len(raw) >= 6 && (string(raw[:6]) == "GIF87a" || string(raw[:6]) == "GIF89a"):
		ext = ".gif"
	case len(raw) >= 12 && string(raw[:4]) == "RIFF" && string(raw[8:12]) == "WEBP":
		ext = ".webp"
	default:
		return path
	}
	current := strings.ToLower(filepath.Ext(path))
	if current == ext || (ext == ".jpg" && current == ".jpeg") {
		return path
	}
	target := strings.TrimSuffix(path, filepath.Ext(path)) + ext
	if current == "" {
		target = path + ext
	}
	if err := os.Rename(path, target); err != nil {
		return path
	}
	return target
}

func GetChatInfo(profile, chatID string) (ChatInfo, error) {
	out, _, err := runLark(profile, []string{"api", "GET", "/open-apis/im/v1/chats/" + chatID, "--as", "bot"}, larkOptions{timeout: 20 * time.Second})
	if err != nil {
		return ChatInfo{}, err
	}
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return ChatInfo{}, err
	}
	data, _ := parsed["data"].(map[string]any)
	if data == nil {
		data = parsed
	}
	return ChatInfo{
		ID:      chatID,
		Name:    firstString(data, "name"),
		Mode:    firstString(data, "chat_mode", "chatMode"),
		OwnerID: firstString(data, "owner_id", "ownerId"),
		Raw:     parsed,
	}, nil
}

func FeishuAppLink(chatID string) string {
	return "https://applink.feishu.cn/client/chat/open?openChatId=" + chatID
}

func dryRunDecisionError(out string) string {
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return "could not read preflight result: " + err.Error()
	}
	data, _ := parsed["data"].(map[string]any)
	decision, _ := data["decision"].(map[string]any)
	status := firstString(decision, "status")
	if status == "ready" {
		return ""
	}
	var details []string
	for _, item := range mapSlice(decision["preconditions"]) {
		if itemStatus := firstString(item, "status"); itemStatus != "" && itemStatus != "ok" {
			detail := firstString(item, "detail")
			name := firstString(item, "name")
			if detail != "" {
				details = append(details, name+": "+detail)
			} else {
				details = append(details, name+" ("+itemStatus+")")
			}
		}
	}
	if len(details) == 0 {
		details = append(details, "status="+status)
	}
	return strings.Join(details, "; ")
}
