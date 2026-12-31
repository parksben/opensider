package connectors

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/parksben/opensider/internal/paths"
)

func setupTestHome(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("OPENSIDER_SECRET_BACKEND", "file")
	t.Setenv("OPENSIDER_DISABLE_DAEMON_SERVICE", "1")
	t.Setenv("NVM_DIR", filepath.Join(home, ".nvm"))
	t.Setenv("FNM_DIR", filepath.Join(home, ".fnm"))
	return home
}

func TestStoreBuiltinAndCustomSecrets(t *testing.T) {
	home := setupTestHome(t)
	store := NewStore()
	list, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 5 {
		t.Fatalf("expected 5 builtins, got %d", len(list))
	}
	enabled := true
	c, err := store.SaveBuiltin(IDGitHub, nil, map[string]string{"token": "ghp_secret_value_123"}, nil, &enabled)
	if err != nil {
		t.Fatal(err)
	}
	if !c.Enabled {
		t.Fatal("expected enabled")
	}
	view := store.ViewOf(*c)
	if !view.Configured || !view.CredentialSet["token"] {
		t.Fatalf("unexpected view: %#v", view)
	}
	rawConfig, err := os.ReadFile(filepath.Join(home, ".opensider", "connectors", "connectors.json"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(rawConfig), "ghp_secret_value_123") {
		t.Fatal("secret leaked into connectors.json")
	}
	custom, err := store.SaveCustom(CustomInput{
		Name:           "My Tool",
		Description:    "desc",
		Instructions:   "Use the tool.",
		CredentialKeys: []string{"MY_TOKEN"},
		Secrets:        map[string]string{"MY_TOKEN": "custom-secret-xyz"},
		Enabled:        &enabled,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(custom.ID, "custom-") {
		t.Fatalf("unexpected custom id %q", custom.ID)
	}
	if err := store.DeleteCustom(custom.ID); err != nil {
		t.Fatal(err)
	}
	if store.HasSecret(custom.ID, "MY_TOKEN") {
		t.Fatal("custom secret was not deleted")
	}
	if err := store.DeleteCustom(IDGitHub); err == nil {
		t.Fatal("builtin connector must not be deletable")
	}
}

func TestPrepareCommandGuards(t *testing.T) {
	feishu := Connector{ID: IDFeishu, Kind: KindBuiltin, Config: map[string]string{"profile": "p1"}}
	args, err := prepareCommand(feishu, []string{"lark-cli", "im", "+chat-list", "--as", "bot"})
	if err != nil {
		t.Fatal(err)
	}
	if len(args) < 4 || args[1] != "--profile" || args[2] != "p1" {
		t.Fatalf("profile not injected: %#v", args)
	}
	if _, err := prepareCommand(feishu, []string{"lark-cli", "config", "show"}); err == nil {
		t.Fatal("expected lark-cli config to be blocked")
	}
	if _, err := prepareCommand(feishu, []string{"lark-cli", "--profile", "other", "im", "+chat-list"}); err == nil {
		t.Fatal("expected --profile override to be blocked")
	}
	meegle := Connector{ID: IDMeegle, Kind: KindBuiltin, Config: map[string]string{"profile": "m1"}}
	args, err = prepareCommand(meegle, []string{"meegle", "mywork", "todo"})
	if err != nil {
		t.Fatal(err)
	}
	if args[1] != "--profile" || args[2] != "m1" {
		t.Fatalf("meegle profile not injected: %#v", args)
	}
	if _, err := prepareCommand(meegle, []string{"meegle", "auth", "login"}); err == nil {
		t.Fatal("expected meegle auth login to be blocked")
	}
	gh := Connector{ID: IDGitHub, Kind: KindBuiltin}
	if _, err := prepareCommand(gh, []string{"gh", "auth", "token"}); err == nil {
		t.Fatal("expected gh auth token to be blocked")
	}
	if _, err := prepareCommand(gh, []string{"gh", "auth", "status", "--show-token"}); err == nil {
		t.Fatal("expected gh --show-token to be blocked")
	}
	if _, err := prepareCommand(gh, []string{"bash", "-c", "echo hi"}); err == nil {
		t.Fatal("expected shell to be blocked")
	}
	if _, err := prepareCommand(feishu, []string{"sh", "-c", "echo hi"}); err == nil {
		t.Fatal("expected sh to be blocked")
	}
}

func TestConnectorEnvIsolatesUserCLIConfig(t *testing.T) {
	setupTestHome(t)
	t.Setenv("GH_CONFIG_DIR", "/user/gh-config")
	t.Setenv("GH_HOST", "enterprise.example.com")
	t.Setenv("GH_ENTERPRISE_TOKEN", "user-enterprise-token")
	t.Setenv("GLAB_CONFIG_DIR", "/user/glab-config")
	t.Setenv("GITLAB_API_HOST", "api.user.example")
	store := NewStore()
	enabled := true
	gh, err := store.SaveBuiltin(IDGitHub, nil, map[string]string{"token": "ghp_opensider_token"}, nil, &enabled)
	if err != nil {
		t.Fatal(err)
	}
	ghEnv, _, err := connectorRunEnv(store, *gh)
	if err != nil {
		t.Fatal(err)
	}
	wantGHConfig := filepath.Join(store.dir, "profiles", "github")
	if ghEnv["GH_CONFIG_DIR"] != wantGHConfig {
		t.Fatalf("GH_CONFIG_DIR = %q, want %q", ghEnv["GH_CONFIG_DIR"], wantGHConfig)
	}
	if ghEnv["GH_TOKEN"] != "ghp_opensider_token" || ghEnv["GITHUB_TOKEN"] != "ghp_opensider_token" {
		t.Fatalf("OpenSider token was not injected: %#v", ghEnv)
	}
	if ghEnv["GH_HOST"] != "" || ghEnv["GH_ENTERPRISE_TOKEN"] != "" || ghEnv["GITHUB_ENTERPRISE_TOKEN"] != "" {
		t.Fatalf("user host/token overrides leaked into gh env: %#v", ghEnv)
	}
	merged := strings.Join(mergedEnv(ghEnv), "\n")
	if !strings.Contains(merged, "GH_CONFIG_DIR="+wantGHConfig) || strings.Contains(merged, "/user/gh-config") ||
		strings.Contains(merged, "enterprise.example.com") || strings.Contains(merged, "user-enterprise-token") {
		t.Fatalf("merged gh env still contains user config overrides:\n%s", merged)
	}
	info, err := os.Stat(wantGHConfig)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o700 {
		t.Fatalf("GH_CONFIG_DIR mode = %o, want 700", info.Mode().Perm())
	}

	gl, err := store.SaveBuiltin(IDGitLab, map[string]string{"baseUrl": "https://gitlab.example.com"}, map[string]string{"token": "glpat_opensider_token"}, nil, &enabled)
	if err != nil {
		t.Fatal(err)
	}
	glEnv, _, err := connectorRunEnv(store, *gl)
	if err != nil {
		t.Fatal(err)
	}
	wantGLConfig := filepath.Join(store.dir, "profiles", "gitlab")
	if glEnv["GLAB_CONFIG_DIR"] != wantGLConfig || glEnv["GITLAB_HOST"] != "gitlab.example.com" {
		t.Fatalf("unexpected glab isolation env: %#v", glEnv)
	}
	if glEnv["GITLAB_TOKEN"] != "glpat_opensider_token" || glEnv["GLAB_TOKEN"] != "glpat_opensider_token" {
		t.Fatalf("OpenSider glab token was not injected: %#v", glEnv)
	}
	if glEnv["GITLAB_API_HOST"] != "" || glEnv["GITLAB_ACCESS_TOKEN"] != "" || glEnv["OAUTH_TOKEN"] != "" {
		t.Fatalf("user glab overrides leaked into env: %#v", glEnv)
	}
	mergedGL := strings.Join(mergedEnv(glEnv), "\n")
	if strings.Contains(mergedGL, "/user/glab-config") || strings.Contains(mergedGL, "api.user.example") {
		t.Fatalf("merged glab env still contains user config overrides:\n%s", mergedGL)
	}
}

func TestAgentConnectorManagementAndSkill(t *testing.T) {
	setupTestHome(t)
	store := NewStore()
	disabled := false
	if _, err := store.SaveCustom(CustomInput{
		Name:           "Widget",
		Description:    "Widget API",
		Instructions:   "Use the widget CLI.",
		CredentialKeys: []string{"WIDGET_KEY"},
		Secrets:        map[string]string{"WIDGET_KEY": "widget-secret-value"},
		Enabled:        &disabled,
	}); err != nil {
		t.Fatal(err)
	}
	beforeSkill := ConnectorSkill("/tmp/opensider")
	for _, want := range []string{
		"### Connector catalog",
		"- GitHub (id: `github`, built-in): not configured; credential keys: `token`",
		"connectors connect feishu",
		"connectors connect meegle",
		"connectors save --stdin",
		"No connectors are enabled yet",
	} {
		if !strings.Contains(beforeSkill, want) {
			t.Fatalf("skill missing %q:\n%s", want, beforeSkill)
		}
	}
	if strings.Contains(beforeSkill, "widget-secret-value") || strings.Contains(beforeSkill, "### GitHub (id: `github`)") {
		t.Fatalf("skill leaked a secret or enabled-only usage:\n%s", beforeSkill)
	}

	enabled := true
	if _, err := store.SaveBuiltin(IDGitHub, nil, map[string]string{"token": "ghp_agent_test_secret"}, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	list, err := store.AgentList()
	if err != nil {
		t.Fatal(err)
	}
	rawList, _ := json.Marshal(list)
	if strings.Contains(string(rawList), "ghp_agent_test_secret") || strings.Contains(string(rawList), "widget-secret-value") {
		t.Fatalf("agent list leaked secrets: %s", rawList)
	}
	afterSkill := ConnectorSkill("/tmp/opensider")
	for _, want := range []string{
		"- GitHub (id: `github`, built-in): enabled; credential keys: `token`",
		"### Enabled connector usage",
		"connectors run github",
		"### GitHub (id: `github`)",
	} {
		if !strings.Contains(afterSkill, want) {
			t.Fatalf("skill missing %q:\n%s", want, afterSkill)
		}
	}
	if strings.Contains(afterSkill, "ghp_agent_test_secret") || strings.Contains(afterSkill, "### Feishu (id: `feishu`)") {
		t.Fatalf("skill leaked a secret or unenabled usage:\n%s", afterSkill)
	}
}

func TestFeishuConnectorSkillPrefersCLI(t *testing.T) {
	setupTestHome(t)
	store := NewStore()
	enabled := true
	if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": "opensider-test", "appId": "cli_test", "authMode": "managed", "authorized": "1",
	}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	skill := ConnectorSkill("/tmp/opensider")
	for _, want := range []string{
		"Always use `lark-cli` through the wrapper for every Feishu operation",
		"do not use `connectors request feishu` while `lark-cli` is available",
		"Discover capabilities from the CLI before answering or claiming an operation is unsupported",
		"lark-cli api DELETE /open-apis/im/v1/chats/<chat_id> --as bot",
		"lark-cli im +chat-search --as bot --query <keyword>",
		"Current group context: group messages include `[Current Feishu group chat]`",
	} {
		if !strings.Contains(skill, want) {
			t.Fatalf("Feishu skill missing %q:\n%s", want, skill)
		}
	}
	if strings.Contains(skill, "REST fallback: `/tmp/opensider connectors request feishu") {
		t.Fatalf("Feishu skill still recommends REST fallback:\n%s", skill)
	}
}

func TestAgentSavePayloadValidation(t *testing.T) {
	setupTestHome(t)
	store := NewStore()
	ghPayload, err := parseSavePayload([]string{"--json", `{"id":"github","secrets":{"token":"ghp_agent_save"},"enabled":true}`})
	if err != nil {
		t.Fatal(err)
	}
	view, id, err := saveFromPayload(store, ghPayload)
	if err != nil || id != IDGitHub || !view.Enabled || !view.Configured {
		t.Fatalf("save github failed: id=%q view=%#v err=%v", id, view, err)
	}
	if secret, err := store.GetSecret(IDGitHub, "token"); err != nil || secret != "ghp_agent_save" {
		t.Fatalf("github secret not stored: %q %v", secret, err)
	}
	if raw, _ := json.Marshal(view); strings.Contains(string(raw), "ghp_agent_save") {
		t.Fatalf("save view leaked secret: %s", raw)
	}
	glPayload, err := parseSavePayload([]string{"--json", `{"id":"gitlab","config":{"baseUrl":"https://gitlab.example.com"},"secrets":{"token":"glpat_agent_save"},"enabled":true}`})
	if err != nil {
		t.Fatal(err)
	}
	if view, _, err = saveFromPayload(store, glPayload); err != nil || !view.Configured {
		t.Fatalf("save gitlab failed: %#v %v", view, err)
	}
	customPayload, err := parseSavePayload([]string{"--json", `{"custom":{"name":"Widget","description":"desc","instructions":"Use widget CLI.","credentialKeys":["API_KEY"],"secrets":{"API_KEY":"widget_agent_secret"},"enabled":true}}`})
	if err != nil {
		t.Fatal(err)
	}
	if view, id, err = saveFromPayload(store, customPayload); err != nil || !strings.HasPrefix(id, "custom-") || !view.Enabled {
		t.Fatalf("save custom failed: id=%q view=%#v err=%v", id, view, err)
	}
	feishuPayload, err := parseSavePayload([]string{"--json", `{"id":"feishu","config":{"profile":"x","appId":"cli_x","authorized":"1"},"enabled":true}`})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := saveFromPayload(store, feishuPayload); err == nil || !strings.Contains(err.Error(), "connectors connect feishu") {
		t.Fatalf("expected direct Feishu authorization save to be rejected, got %v", err)
	}
}

func TestAgentConnectMeegleAndFeishuPermissionsState(t *testing.T) {
	setupTestHome(t)
	t.Setenv("OPENSIDER_CONNECT_NO_BROWSER", "1")
	binDir := t.TempDir()
	meegleScript := `#!/bin/sh
case "$*" in
  *"auth login"*"--phase init"*)
    printf '%s\n' '{"device_code":"dev","user_code":"CODE","verification_uri_complete":"https://meegle.example/auth","client_id":"client","interval":1,"expires_in":10}'
    ;;
  *"auth status"*)
    printf '%s\n' '{"authenticated":true,"host":"project.feishu.cn"}'
    ;;
  *)
    printf '%s\n' '{}'
    ;;
esac
`
	if err := os.WriteFile(filepath.Join(binDir, "meegle"), []byte(meegleScript), 0o755); err != nil {
		t.Fatal(err)
	}
	store := NewStore()
	t.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))
	if code := cmdConnectMeegle(store, []string{"--host", "project.feishu.cn"}); code != 0 {
		t.Fatalf("connect meegle exit code = %d", code)
	}
	c, err := store.Get(IDMeegle)
	if err != nil {
		t.Fatal(err)
	}
	if !c.Enabled || c.Config["authenticated"] != "1" || c.Config["host"] != "project.feishu.cn" || c.Config["profile"] == "" {
		t.Fatalf("unexpected meegle connector: %#v", c)
	}

	larkScript := `#!/bin/sh
case "$*" in
  *"auth status"*)
    printf '%s\n' '{"identity":"user","verified":true,"identities":{"user":{"available":true,"openId":"ou_owner","userName":"Owner"}}}'
    ;;
  *"event consume"*)
    printf '%s\n' '{"ok":true,"dry_run":true,"data":{"decision":{"status":"blocked","preconditions":[{"name":"scopes_granted","status":"blocked","detail":"missing scopes"}]}}}'
    ;;
  *)
    printf '%s\n' '{}'
    ;;
esac
`
	if err := os.WriteFile(filepath.Join(binDir, "lark-cli"), []byte(larkScript), 0o755); err != nil {
		t.Fatal(err)
	}
	// The runtime bin dir wins over PATH in the binary search order; keep a copy there so a
	// globally installed lark-cli cannot shadow the stub.
	runtimeBin := filepath.Join(paths.SidebarHome(), "runtime", "bin")
	if err := os.MkdirAll(runtimeBin, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(runtimeBin, "lark-cli"), []byte(larkScript), 0o755); err != nil {
		t.Fatal(err)
	}
	profile := NewFeishuProfileName()
	_, _ = store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": profile, "appId": "cli_test", "authMode": "managed",
	}, nil, nil, nil)
	if code := finishFeishuConnect(store, "managed", profile, "cli_test", FeishuLauncherURL("cli_test")); code != 2 {
		t.Fatalf("expected pending permissions exit code 2, got %d", code)
	}
	feishu, err := store.Get(IDFeishu)
	if err != nil {
		t.Fatal(err)
	}
	if feishu.Enabled || feishu.Config["ownerOpenId"] != "ou_owner" || feishu.Config["permissionsOk"] != "0" {
		t.Fatalf("unexpected pending feishu connector: %#v", feishu.Config)
	}
}

func TestConfiguredConnectorAutoEnables(t *testing.T) {
	setupTestHome(t)
	store := NewStore()
	gh, err := store.Get(IDGitHub)
	if err != nil {
		t.Fatal(err)
	}
	if gh.Enabled || store.IsConfigured(*gh) {
		t.Fatalf("new connector should start unconfigured and disabled: %#v", gh)
	}
	saved, err := store.SaveBuiltin(IDGitHub, nil, map[string]string{"token": "ghp_auto_enable"}, nil, nil)
	if err != nil || !saved.Enabled || !store.IsConfigured(*saved) {
		t.Fatalf("configured builtin should auto-enable: %#v err=%v", saved, err)
	}
	if _, err := store.SetEnabled(IDGitHub, false); err != nil {
		t.Fatal(err)
	}
	saved, err = store.SaveBuiltin(IDGitHub, nil, map[string]string{"token": "ghp_auto_enable_2"}, nil, nil)
	if err != nil || saved.Enabled {
		t.Fatalf("explicit disable should survive a config save: %#v err=%v", saved, err)
	}
	custom, err := store.SaveCustom(CustomInput{
		Name:           "Auto",
		Instructions:   "Use it.",
		CredentialKeys: []string{"KEY"},
		Secrets:        map[string]string{"KEY": "secret"},
	})
	if err != nil || !custom.Enabled || !store.IsConfigured(*custom) {
		t.Fatalf("configured custom connector should auto-enable: %#v err=%v", custom, err)
	}
	if _, err := store.SetEnabled(custom.ID, false); err != nil {
		t.Fatal(err)
	}
	edited, err := store.SaveCustom(CustomInput{
		ID:             custom.ID,
		Name:           "Auto",
		Instructions:   "Use it.",
		CredentialKeys: []string{"KEY"},
	})
	if err != nil || edited.Enabled {
		t.Fatalf("explicitly disabled custom connector should stay disabled: %#v err=%v", edited, err)
	}
	noKey, err := store.SaveCustom(CustomInput{Name: "NoKey", Instructions: "Use it."})
	if err != nil || !noKey.Enabled {
		t.Fatalf("credential-less custom connector should auto-enable once saved: %#v err=%v", noKey, err)
	}
}

func TestScrubSecrets(t *testing.T) {
	out := ScrubSecrets([]byte("token=ghp_1234567890 done"), []string{"ghp_1234567890"})
	if strings.Contains(string(out), "ghp_1234567890") || !strings.Contains(string(out), "[REDACTED]") {
		t.Fatalf("unexpected scrub output: %q", out)
	}
}

func TestFeishuLauncherURLCarriesEventsAndCallbacks(t *testing.T) {
	url := FeishuLauncherURL("cli_test123")
	if !strings.Contains(url, "clientID=cli_test123") || !strings.Contains(url, "addons=") {
		t.Fatalf("unexpected launcher url: %s", url)
	}
	encoded := url[strings.Index(url, "addons=")+len("addons="):]
	raw, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		t.Fatal(err)
	}
	reader, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	data, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	var manifest ManifestAddons
	if err := json.Unmarshal(data, &manifest); err != nil {
		t.Fatal(err)
	}
	if manifest.Callbacks == nil || len(manifest.Callbacks.Items) != 1 || manifest.Callbacks.Items[0] != FeishuCardCallback {
		t.Fatalf("callbacks missing: %#v", manifest.Callbacks)
	}
	if manifest.Events == nil || len(manifest.Events.Items.Tenant) < 3 {
		t.Fatalf("events missing: %#v", manifest.Events)
	}
	if manifest.Scopes == nil || len(manifest.Scopes.Tenant) < 5 {
		t.Fatalf("scopes missing: %#v", manifest.Scopes)
	}
}

func TestInteractionCardAndFormCallback(t *testing.T) {
	spec := InteractionCard{
		ID:    "int-1",
		Kind:  "ask_question",
		Title: "Pick",
		Questions: []CardQuestion{{
			ID:      "q.id",
			Prompt:  "Preferred?",
			Options: []CardOption{{ID: "a", Label: "A"}, {ID: "b", Label: "B"}},
		}, {
			ID:            "q2",
			Prompt:        "More?",
			Options:       []CardOption{{ID: "c", Label: "C"}, {ID: "d", Label: "D"}},
			AllowMultiple: true,
		}},
	}
	card := BuildInteractionCard(spec)
	if card["schema"] != "2.0" {
		t.Fatalf("schema = %#v", card["schema"])
	}
	event := map[string]any{
		"event_id":    "evt-1",
		"message_id":  "om_1",
		"chat_id":     "oc_1",
		"operator_id": "ou_1",
		"token":       "tok",
		"action_tag":  "button",
		"action_name": "submit",
		"form_value":  `{"q_0":"b","q_1":["c","d"]}`,
	}
	action, err := ParseCardAction(event)
	if err != nil {
		t.Fatal(err)
	}
	values := FormValues(action)
	if len(values) != 2 || values[0][0] != "b" || len(values[1]) != 2 {
		t.Fatalf("unexpected form values: %#v", values)
	}
	pending := &pendingInteraction{
		ID:        "int-1",
		Kind:      "ask_question",
		Questions: spec.Questions,
		Spec:      spec,
	}
	response, summary, ok := buildInteractionResponse(pending, action)
	if !ok || response == nil || !strings.Contains(summary, "B") {
		t.Fatalf("unexpected response ok=%v summary=%q response=%#v", ok, summary, response)
	}
}

func TestMentionRulesAndMessageParsing(t *testing.T) {
	event := map[string]any{
		"content": `{"text":"@_all @bot hello"}`,
		"mentions": []any{
			map[string]any{"id": "ou_bot", "name": "bot"},
			map[string]any{"id": "all", "name": "所有人"},
		},
	}
	bot, atAll := mentionsBotAndAll(event, "bot", "ou_bot")
	if !bot || !atAll {
		t.Fatalf("expected bot=%v atAll=%v", bot, atAll)
	}
	allOnly := map[string]any{
		"content":  `{"text":"@_all hi"}`,
		"mentions": []any{map[string]any{"id": "all", "name": "所有人"}},
	}
	bot, atAll = mentionsBotAndAll(allOnly, "bot", "ou_bot")
	if bot || !atAll {
		t.Fatalf("@all must not count as bot mention: bot=%v atAll=%v", bot, atAll)
	}
	parsed := parseMessageContent("post", "hello ![Image](img_abc) <file key=\"file_1\" name=\"a.pdf\"/>", "bot")
	if len(parsed.Media) != 2 || parsed.Media[0].Kind != "image" || parsed.Media[1].Name != "a.pdf" {
		t.Fatalf("unexpected parsed post: %#v", parsed)
	}
	if strings.Contains(parsed.Text, "img_abc") {
		t.Fatalf("media markers should be removed from text: %q", parsed.Text)
	}
	image := parseMessageContent("image", `{"image_key":"img_xyz"}`, "bot")
	if len(image.Media) != 1 || image.Media[0].Key != "img_xyz" {
		t.Fatalf("unexpected image parse: %#v", image)
	}
	file := parseMessageContent("file", `<file key="file_9" name="doc.docx"/>`, "bot")
	if len(file.Media) != 1 || file.Media[0].Key != "file_9" || file.Media[0].Name != "doc.docx" {
		t.Fatalf("unexpected file parse: %#v", file)
	}
}

func TestJournalAndProcessedState(t *testing.T) {
	setupTestHome(t)
	msg := JournalMessage{ID: "m1", Role: "user", Text: "hi", CreatedAt: time.Now().Format(time.RFC3339)}
	if err := AppendJournal(FeishuMainSessionID, JournalEvent{Type: "message", ID: msg.ID, Role: msg.Role, Text: msg.Text}); err != nil {
		t.Fatal(err)
	}
	events, err := ReadJournal(FeishuMainSessionID)
	if err != nil || len(events) != 1 || events[0].Text != "hi" {
		t.Fatalf("events=%#v err=%v", events, err)
	}
	if MarkProcessed("msg:1") {
		t.Fatal("first mark should be false")
	}
	if !MarkProcessed("msg:1") {
		t.Fatal("second mark should be true")
	}
}

func captureStdout(t *testing.T, fn func()) string {
	t.Helper()
	old := os.Stdout
	reader, writer, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	os.Stdout = writer
	defer func() { os.Stdout = old }()
	fn()
	_ = writer.Close()
	data, _ := io.ReadAll(reader)
	_ = reader.Close()
	return string(data)
}

func TestImportAuthGitHubAndGitLab(t *testing.T) {
	setupTestHome(t)
	binDir := t.TempDir()
	ghScript := `#!/bin/sh
if [ "$1" = "auth" ] && [ "$2" = "token" ]; then
  printf '%s\n' 'ghp_imported_secret_123456'
  exit 0
fi
exit 1
`
	glabScript := `#!/bin/sh
printf '%s\n' 'gitlab.com' '  ✓ Logged in to gitlab.com account tester (/tmp/config)' '  ✓ Token found: glpat-imported_secret_123456'
`
	if err := os.WriteFile(filepath.Join(binDir, "gh"), []byte(ghScript), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(binDir, "glab"), []byte(glabScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))
	store := NewStore()
	out := captureStdout(t, func() {
		if code := cmdImportAuth(store, []string{"github"}); code != 0 {
			t.Fatalf("import-auth github exit = %d", code)
		}
	})
	if strings.Contains(out, "ghp_imported_secret_123456") {
		t.Fatalf("github token leaked in output: %s", out)
	}
	gh, err := store.Get(IDGitHub)
	if err != nil {
		t.Fatal(err)
	}
	if !gh.Enabled || !store.HasSecret(IDGitHub, "token") {
		t.Fatalf("github not imported/enabled: %#v", gh)
	}
	token, _ := store.GetSecret(IDGitHub, "token")
	if token != "ghp_imported_secret_123456" {
		t.Fatalf("unexpected stored github token")
	}
	out = captureStdout(t, func() {
		if code := cmdImportAuth(store, []string{"gitlab"}); code != 0 {
			t.Fatalf("import-auth gitlab exit = %d", code)
		}
	})
	if strings.Contains(out, "glpat-imported_secret_123456") {
		t.Fatalf("gitlab token leaked in output: %s", out)
	}
	gl, err := store.Get(IDGitLab)
	if err != nil {
		t.Fatal(err)
	}
	if !gl.Enabled || gl.Config["baseUrl"] != "https://gitlab.com" || !store.HasSecret(IDGitLab, "token") {
		t.Fatalf("gitlab not imported/enabled: %#v", gl)
	}
	token, _ = store.GetSecret(IDGitLab, "token")
	if token != "glpat-imported_secret_123456" {
		t.Fatalf("unexpected stored gitlab token")
	}
}

func TestImportClipboardTokenAndClear(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("clipboard stub test is not supported on Windows")
	}
	home := setupTestHome(t)
	binDir := t.TempDir()
	readCmd, clearCmd := "pbpaste", "pbcopy"
	if runtime.GOOS != "darwin" {
		readCmd, clearCmd = "wl-paste", "wl-copy"
	}
	if err := os.WriteFile(filepath.Join(binDir, readCmd), []byte("#!/bin/sh\nprintf '%s' 'figd_clipboard_secret_123456'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	clearScript := "#!/bin/sh\ncat >/dev/null\ntouch \"$HOME/clipboard-cleared\"\n"
	if err := os.WriteFile(filepath.Join(binDir, clearCmd), []byte(clearScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))
	store := NewStore()
	out := captureStdout(t, func() {
		if code := cmdImportClipboard(store, []string{"figma", "--key", "token"}); code != 0 {
			t.Fatalf("import-clipboard exit = %d", code)
		}
	})
	if strings.Contains(out, "figd_clipboard_secret_123456") {
		t.Fatalf("clipboard token leaked in output: %s", out)
	}
	figma, err := store.Get(IDFigma)
	if err != nil {
		t.Fatal(err)
	}
	if !figma.Enabled || !store.HasSecret(IDFigma, "token") {
		t.Fatalf("figma not imported/enabled: %#v", figma)
	}
	if _, err := os.Stat(filepath.Join(home, "clipboard-cleared")); err != nil {
		t.Fatalf("clipboard was not cleared: %v", err)
	}
	if _, err := validateImportedToken("first line\nsecond line"); err == nil {
		t.Fatal("multi-line clipboard content should be rejected")
	}
}

func TestParseGitLabStatus(t *testing.T) {
	raw := "gitlab.com\n  ✓ Logged in to gitlab.com account alice\n  ✓ Token found: glpat-abc123456789\n"
	host, token := parseGitLabStatus(raw, "")
	if host != "gitlab.com" || token != "glpat-abc123456789" {
		t.Fatalf("unexpected parsed status: host=%q token=%q", host, token)
	}
	host, token = parseGitLabStatus("gitlab.example.com\n  Token: glpat-other123456789\n", "gitlab.example.com")
	if host != "gitlab.example.com" || token != "glpat-other123456789" {
		t.Fatalf("unexpected host-specific status: host=%q token=%q", host, token)
	}
}

func TestFeishuStagedConnectAndAutoConfig(t *testing.T) {
	setupTestHome(t)
	t.Cleanup(func() { time.Sleep(300 * time.Millisecond) })
	binDir := t.TempDir()
	apiLog := filepath.Join(t.TempDir(), "lark-api.log")
	larkScript := `#!/bin/sh
case "$*" in
  *"config init --new"*)
    printf '%s\n' 'https://open.feishu.cn/page/cli?user_code=TEST-CODE'
    printf '%s\n' 'created app cli_staged123'
    ;;
  *"auth login --recommend"*)
    printf '%s\n' '{"device_code":"dev-1","user_code":"USER-1","verification_url":"https://open.feishu.cn/auth/device"}'
    ;;
  *"auth login --device-code"*)
    printf '%s\n' '{}'
    ;;
  *"auth status"*)
    printf '%s\n' '{"identity":"user","verified":true,"identities":{"user":{"available":true,"openId":"ou_owner","userName":"Owner"}}}'
    ;;
  *"auth scopes"*)
    printf '%s\n' '{}'
    ;;
  *"event consume"*)
    printf '%s\n' '{"ok":true,"dry_run":true,"data":{"decision":{"status":"ready"}}}'
    ;;
  *"api "*)
    printf '%s\n' "$*" >> "$API_LOG"
    printf '%s\n' '{"ok":true,"data":{"url":"https://example.com/opensider-avatar.png"}}'
    ;;
  *)
    printf '%s\n' '{}'
    ;;
esac
`
	if err := os.WriteFile(filepath.Join(binDir, "lark-cli"), []byte(larkScript), 0o755); err != nil {
		t.Fatal(err)
	}
	// The runtime bin dir wins over PATH in the binary search order; keep a copy there so a
	// globally installed lark-cli cannot shadow the stub.
	runtimeBin := filepath.Join(paths.SidebarHome(), "runtime", "bin")
	if err := os.MkdirAll(runtimeBin, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(runtimeBin, "lark-cli"), []byte(larkScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("API_LOG", apiLog)
	store := NewStore()
	if code := cmdConnectFeishu(store, []string{"--start"}); code != 0 {
		t.Fatalf("connect feishu --start exit = %d", code)
	}
	if _, err := store.Get(IDFeishu); err != nil {
		t.Fatal("expected partial feishu config after start")
	}
	if code := cmdConnectFeishu(store, []string{"--poll"}); code != 0 {
		t.Fatalf("connect feishu --poll exit = %d", code)
	}
	if code := cmdConnectFeishu(store, []string{"--finish"}); code != 0 {
		t.Fatalf("connect feishu --finish exit = %d", code)
	}
	c, err := store.Get(IDFeishu)
	if err != nil {
		t.Fatal(err)
	}
	if !c.Enabled || c.Config["permissionsOk"] != "1" || c.Config["ownerOpenId"] != "ou_owner" || c.Config["branded"] != "1" {
		t.Fatalf("unexpected connected feishu config: %#v", c.Config)
	}
	if _, err := os.Stat(connectorStatePath(feishuConnectStateFile)); !os.IsNotExist(err) {
		t.Fatalf("feishu connect state should be removed after completion, err=%v", err)
	}
	raw, err := os.ReadFile(apiLog)
	if err != nil {
		t.Fatal(err)
	}
	log := string(raw)
	for _, expected := range []string{
		"/open-apis/application/v7/app_avatar/upload",
		"/open-apis/application/v7/applications/cli_staged123/base",
		"/open-apis/application/v7/applications/cli_staged123/ability",
		"/open-apis/application/v7/applications/cli_staged123/config",
		"/open-apis/application/v7/applications/cli_staged123/publish",
		"--file avatar=",
		`"name":"OpenSider"`,
	} {
		if !strings.Contains(log, expected) {
			t.Fatalf("expected auto-config API call %q, got:\n%s", expected, log)
		}
	}
}

func TestMeegleStagedConnect(t *testing.T) {
	setupTestHome(t)
	t.Cleanup(func() { time.Sleep(300 * time.Millisecond) })
	binDir := t.TempDir()
	meegleScript := `#!/bin/sh
case "$*" in
  *"config init"*)
    printf '%s\n' '{}'
    ;;
  *"auth login"*"phase init"*)
    printf '%s\n' '{"device_code":"dev-1","user_code":"USER-1","verification_uri_complete":"https://project.feishu.cn/auth","client_id":"client-1","interval":1,"expires_in":60}'
    ;;
  *"auth login"*"phase poll"*)
    printf '%s\n' '{}'
    ;;
  *"auth status"*)
    printf '%s\n' '{"authenticated":true,"host":"project.feishu.cn"}'
    ;;
  *)
    printf '%s\n' '{}'
    ;;
esac
`
	if err := os.WriteFile(filepath.Join(binDir, "meegle"), []byte(meegleScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))
	store := NewStore()
	if code := cmdConnectMeegle(store, []string{"--host", "project.feishu.cn", "--start"}); code != 0 {
		t.Fatalf("connect meegle --start exit = %d", code)
	}
	if code := cmdConnectMeegle(store, []string{"--poll"}); code != 0 {
		t.Fatalf("connect meegle --poll exit = %d", code)
	}
	if code := cmdConnectMeegle(store, []string{"--finish"}); code != 0 {
		t.Fatalf("connect meegle --finish exit = %d", code)
	}
	c, err := store.Get(IDMeegle)
	if err != nil {
		t.Fatal(err)
	}
	if !c.Enabled || c.Config["authenticated"] != "1" || c.Config["host"] != "project.feishu.cn" {
		t.Fatalf("unexpected meegle config: %#v", c.Config)
	}
	if _, err := os.Stat(connectorStatePath(meegleConnectStateFile)); !os.IsNotExist(err) {
		t.Fatalf("meegle connect state should be removed after completion, err=%v", err)
	}
}

func TestFeishuLauncherURLIncludesAutoConfigScopes(t *testing.T) {
	url := FeishuLauncherURL("cli_test123")
	encoded := url[strings.Index(url, "addons=")+len("addons="):]
	raw, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		t.Fatal(err)
	}
	reader, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	data, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	var manifest ManifestAddons
	if err := json.Unmarshal(data, &manifest); err != nil {
		t.Fatal(err)
	}
	if manifest.Scopes == nil {
		t.Fatal("missing scopes")
	}
	joinedTenant := strings.Join(manifest.Scopes.Tenant, ",")
	for _, scope := range []string{"im:resource", "im:chat.members:write_only", "application:application:patch"} {
		if !strings.Contains(joinedTenant, scope) {
			t.Fatalf("missing tenant scope %s in %v", scope, manifest.Scopes.Tenant)
		}
	}
	if len(manifest.Scopes.User) == 0 || !strings.Contains(strings.Join(manifest.Scopes.User, ","), "docx:document:readonly") {
		t.Fatalf("missing user document scopes in %v", manifest.Scopes.User)
	}
}

func TestBuildReplyCardHasNoHeader(t *testing.T) {
	card := BuildReplyCard("hello **world**")
	if card["schema"] != "2.0" {
		t.Fatalf("schema = %#v", card["schema"])
	}
	if _, hasHeader := card["header"]; hasHeader {
		t.Fatalf("reply card must not include header: %#v", card)
	}
	body, _ := card["body"].(map[string]any)
	elements, _ := body["elements"].([]any)
	if len(elements) != 1 {
		t.Fatalf("unexpected body elements: %#v", body)
	}
	block, _ := elements[0].(map[string]any)
	if block["tag"] != "markdown" || block["content"] != "hello **world**" {
		t.Fatalf("unexpected markdown block: %#v", block)
	}
}

func TestBuildPanelReplyCardUsesLightweightUserQuote(t *testing.T) {
	card := BuildPanelReplyCard("hello *team*\nsecond line", "final **answer**")
	if card["schema"] != "2.0" {
		t.Fatalf("schema = %#v", card["schema"])
	}
	if _, hasHeader := card["header"]; hasHeader {
		t.Fatalf("panel reply card must not include header: %#v", card)
	}
	body, _ := card["body"].(map[string]any)
	elements, _ := body["elements"].([]any)
	if len(elements) != 2 {
		t.Fatalf("expected user block + reply, got %#v", elements)
	}
	block, _ := elements[0].(map[string]any)
	content := str(block["content"])
	if block["tag"] != "markdown" || !strings.HasPrefix(content, "> <font color='blue'>**用户消息：**</font> ") || !strings.Contains(content, "\n> second line") {
		t.Fatalf("expected native multiline quote without column padding: %#v", block)
	}
	if !strings.Contains(content, "\\*team\\*") {
		t.Fatalf("expected markdown special characters escaped: %q", content)
	}
	reply, _ := elements[1].(map[string]any)
	if reply["tag"] != "markdown" || reply["content"] != "final **answer**" {
		t.Fatalf("unexpected reply block: %#v", reply)
	}
}

func TestPushPanelReplySkipsExternalGroupAndMain(t *testing.T) {
	setupTestHome(t)
	store := NewStore()
	enabled := true
	if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": "opensider-test", "appId": "cli_test", "authMode": "managed",
		"ownerOpenId": "ou_owner", "ownerName": "Owner", "authorized": "1", "permissionsOk": "1",
	}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	if err := SaveFeishuState(&FeishuState{
		OwnerOpenID: "ou_owner",
		MainChatID:  "oc_main",
		Bindings: map[string]*FeishuBinding{
			"oc_external": {ChatID: "oc_external", SessionID: "external-session", Origin: "external"},
		},
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	res, err := d.pushPanelReply("external-session", "hi", "answer")
	if err != nil || res["skipped"] != true {
		t.Fatalf("external group must be skipped: res=%#v err=%v", res, err)
	}
	res, err = d.pushPanelReply(FeishuMainSessionID, "hi", "answer")
	if err != nil || res["skipped"] != true {
		t.Fatalf("main session must be skipped here: res=%#v err=%v", res, err)
	}
}

func TestCollectMainNoticeContextTracksDeliveredNotices(t *testing.T) {
	events := []JournalEvent{
		{Type: "message", ID: "cron-msg-1", Role: "assistant", Text: "定时任务「日报」执行成功：ok", Source: "notification"},
		{Type: "message", ID: "u1", Role: "user", Text: "hello"},
		{Type: "message", ID: "a1", Role: "assistant", Text: "hi"},
		{Type: "message", ID: "cron-msg-2", Role: "assistant", Text: "定时任务「周报」执行失败：boom", Source: "notification"},
		{Type: "message", ID: "cron-msg-3", Role: "assistant", Text: "legacy notice"},
		{Type: "message", ID: "u2", Role: "user", Text: "current question"},
	}
	text, lastID := collectMainNoticeContext(events, "cron-msg-1", "u2")
	if !strings.Contains(text, "周报") || !strings.Contains(text, "legacy notice") {
		t.Fatalf("expected undelivered notices, got %q", text)
	}
	if strings.Contains(text, "日报") || strings.Contains(text, "current question") {
		t.Fatalf("delivered notice or current message leaked: %q", text)
	}
	if lastID != "cron-msg-3" {
		t.Fatalf("lastID = %q, want cron-msg-3", lastID)
	}
	text, lastID = collectMainNoticeContext(events, "cron-msg-3", "u2")
	if text != "" || lastID != "" {
		t.Fatalf("all notices delivered, got text=%q lastID=%q", text, lastID)
	}
}

func TestBuildCronResultCardUsesEmojiAndStructuredHeader(t *testing.T) {
	started := time.Date(2026, 12, 29, 15, 2, 30, 0, time.Local).UnixMilli()
	card := BuildCronResultCard(CronNotification{
		TaskName: "每日巡检", OK: true, Summary: "全部正常",
		Schedule: "每天 09:00", StartedAt: started, Duration: 12_300,
	})
	header, _ := card["header"].(map[string]any)
	title, _ := header["title"].(map[string]any)
	if title["content"] != "⏰ 每日巡检" {
		t.Fatalf("title = %#v", title["content"])
	}
	body, _ := card["body"].(map[string]any)
	elements, _ := body["elements"].([]any)
	markdown, _ := elements[0].(map[string]any)
	content, _ := markdown["content"].(string)
	for _, want := range []string{
		"**执行周期：** 每天 09:00",
		"**开始时间：** 2026-12-29 15:02:30",
		"**本次耗时：** 12.3 秒",
		"**状态：** 成功",
		"全部正常",
	} {
		if !strings.Contains(content, want) {
			t.Fatalf("card content missing %q:\n%s", want, content)
		}
	}
	if strings.Contains(content, "定时任务：") {
		t.Fatalf("old title prefix must be gone: %s", content)
	}
	failed := BuildCronResultCard(CronNotification{
		TaskName: "巡检", OK: false, ErrorText: "boom",
		Schedule: "仅一次 · 2026-12-30 09:00", StartedAt: started, Duration: 65_000,
	})
	failedBody, _ := failed["body"].(map[string]any)
	failedElements, _ := failedBody["elements"].([]any)
	failedMarkdown, _ := failedElements[0].(map[string]any)
	failedContent, _ := failedMarkdown["content"].(string)
	if !strings.Contains(failedContent, "**状态：** 失败") || !strings.Contains(failedContent, "**本次耗时：** 1 分 5 秒") || !strings.Contains(failedContent, "boom") {
		t.Fatalf("failed card content unexpected:\n%s", failedContent)
	}
}

func TestNotifyCronResultMarksJournalNotification(t *testing.T) {
	setupTestHome(t)
	logPath, _ := installStubLarkCLI(t)
	store := NewStore()
	enabled := true
	if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": "opensider-test", "appId": "cli_test", "authMode": "managed",
		"ownerOpenId": "ou_owner", "ownerName": "Owner", "authorized": "1", "permissionsOk": "1",
	}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	if err := SaveFeishuState(&FeishuState{
		OwnerOpenID: "ou_owner",
		MainChatID:  "oc_main",
		Bindings:    map[string]*FeishuBinding{},
	}); err != nil {
		t.Fatal(err)
	}
	started := time.Date(2026, 12, 29, 15, 2, 30, 0, time.Local).UnixMilli()
	if err := NotifyCronResult(CronNotification{
		TaskName: "每日巡检", OK: true, Summary: "全部正常",
		Schedule: "每天 09:00", StartedAt: started, Duration: 12_300,
	}); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	sent := string(raw)
	for _, want := range []string{
		"⏰ 每日巡检",
		"**执行周期：** 每天 09:00",
		"**开始时间：** 2026-12-29 15:02:30",
		"**本次耗时：** 12.3 秒",
		"**状态：** 成功",
		"全部正常",
	} {
		if !strings.Contains(sent, want) {
			t.Fatalf("cron card missing %q:\n%s", want, sent)
		}
	}
	if strings.Contains(sent, "定时任务：") {
		t.Fatalf("old title prefix must be gone:\n%s", sent)
	}
	events, err := ReadJournal(FeishuMainSessionID)
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 1 || events[0].Source != "notification" || !strings.Contains(events[0].Text, "每日巡检") {
		t.Fatalf("unexpected notification journal: %#v", events)
	}
}

func TestCustomConnectorEmojiPersistsAcrossEdits(t *testing.T) {
	setupTestHome(t)
	store := NewStore()
	created, err := store.SaveCustom(CustomInput{Name: "Tool", Instructions: "Use it."})
	if err != nil {
		t.Fatal(err)
	}
	if created.Icon != "🌿" {
		t.Fatalf("default icon = %q", created.Icon)
	}
	edited, err := store.SaveCustom(CustomInput{ID: created.ID, Name: "Tool", Instructions: "Use it.", Icon: "🤖"})
	if err != nil {
		t.Fatal(err)
	}
	saved, err := NewStore().Get(edited.ID)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Icon != "🤖" {
		t.Fatalf("persisted icon = %q", saved.Icon)
	}
	preserved, err := store.SaveCustom(CustomInput{ID: created.ID, Name: "Renamed", Instructions: "Use it."})
	if err != nil {
		t.Fatal(err)
	}
	if preserved.Icon != "🤖" {
		t.Fatalf("omitted icon lost selection: %q", preserved.Icon)
	}
}

func TestCustomConnectorExpandedIconsAndLegacySelection(t *testing.T) {
	setupTestHome(t)
	store := NewStore()
	for _, icon := range []string{"🌿", "🔌", "🛰️", "🪷", "🎭", "💠"} {
		saved, err := store.SaveCustom(CustomInput{Name: "Tool", Instructions: "Use it.", Icon: icon})
		if err != nil {
			t.Fatal(err)
		}
		loaded, err := NewStore().Get(saved.ID)
		if err != nil {
			t.Fatal(err)
		}
		if loaded.Icon != icon {
			t.Fatalf("icon %q became %q", icon, loaded.Icon)
		}
	}
	invalid, err := store.SaveCustom(CustomInput{Name: "Invalid", Instructions: "Use it.", Icon: "not an emoji"})
	if err != nil {
		t.Fatal(err)
	}
	if invalid.Icon != "🌿" {
		t.Fatalf("invalid icon fallback=%q", invalid.Icon)
	}
}

func TestNotifyCronResultGroupFanoutWithoutBotOrJournal(t *testing.T) {
	setupTestHome(t)
	logPath, _ := installStubLarkCLI(t)
	store := NewStore()
	enabled := true
	if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": "opensider-test", "appId": "cli_test", "authMode": "managed",
		"ownerOpenId": "ou_owner", "ownerName": "Owner", "authorized": "1", "permissionsOk": "1",
	}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	if err := SaveFeishuState(&FeishuState{OwnerOpenID: "ou_owner", MainChatID: "oc_main", Bindings: map[string]*FeishuBinding{}}); err != nil {
		t.Fatal(err)
	}
	if err := NotifyCronResult(CronNotification{
		TaskName: "群推送", OK: true, Summary: "done", Schedule: "每天 09:00",
		DisableBot: true, GroupChatIDs: []string{"oc_g1", "oc_g2", "oc_g1", " "},
	}); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(logPath)
	sent := string(raw)
	if strings.Contains(sent, "oc_main") || strings.Contains(sent, "--user-id") {
		t.Fatalf("bot-disabled run must not send to the main chat/owner:\n%s", sent)
	}
	if strings.Count(sent, "+messages-send") != 2 || !strings.Contains(sent, "--chat-id oc_g1") || !strings.Contains(sent, "--chat-id oc_g2") {
		t.Fatalf("expected one card per unique selected group:\n%s", sent)
	}
	events, err := ReadJournal(FeishuMainSessionID)
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 0 {
		t.Fatalf("group-only delivery must not write the main journal: %#v", events)
	}
}

func TestNotifyCronResultRespectsDisabledDelivery(t *testing.T) {
	setupTestHome(t)
	logPath, _ := installStubLarkCLI(t)
	store := NewStore()
	enabled := true
	if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": "opensider-test", "appId": "cli_test", "authMode": "managed",
		"ownerOpenId": "ou_owner", "ownerName": "Owner", "authorized": "1", "permissionsOk": "1",
	}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	if err := SaveFeishuState(&FeishuState{OwnerOpenID: "ou_owner", MainChatID: "oc_main", Bindings: map[string]*FeishuBinding{}}); err != nil {
		t.Fatal(err)
	}
	if err := NotifyCronResult(CronNotification{
		TaskName: "静默", OK: true, Summary: "done", DisableBot: true,
	}); err != nil {
		t.Fatal(err)
	}
	if raw, err := os.ReadFile(logPath); err == nil && strings.TrimSpace(string(raw)) != "" {
		t.Fatalf("disabled delivery must not send anything:\n%s", string(raw))
	}
	events, err := ReadJournal(FeishuMainSessionID)
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 0 {
		t.Fatalf("disabled delivery must not write journal: %#v", events)
	}
}
