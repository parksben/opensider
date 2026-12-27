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
)

func setupTestHome(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("OPENSIDER_SECRET_BACKEND", "file")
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
