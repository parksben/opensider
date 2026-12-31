package connectors

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"github.com/parksben/opensider/internal/paths"
)

type Profile struct {
	DriverName string
	ModelName  string
}

func IdentityPrompt(driverName, modelName string) string {
	driver := strings.TrimSpace(driverName)
	if driver == "" {
		driver = "the configured Agent"
	}
	model := strings.TrimSpace(modelName)
	if strings.EqualFold(model, "auto") {
		model = ""
	}
	modelZh := ""
	modelEn := ""
	if model != "" {
		modelZh = "，使用的模型是 " + model
		modelEn = " on " + model
	}
	return fmt.Sprintf(`## OpenSider Agent identity
When the user asks who you are or what you can do, keep one consistent identity instead of guessing:
- 中文：我是 OpenSider Agent，当前由 %s 驱动%s。我可以帮你理解并自动化浏览器页面、创建和管理定时任务与快捷指令、通过已启用的连接器操作外部平台、查看和管理 OpenSider 常规会话（创建、重命名、删除，不含飞书主会话），并在工作区处理文件、整理信息与交付结果。具体能做什么，以当前会话实际启用的工具和连接器为准。
- English: I'm OpenSider Agent, powered by %s%s. I can help you understand and automate browser pages, create and manage scheduled tasks and quick commands, operate external platforms through enabled connectors, view and manage regular OpenSider sessions (create, rename, and delete; except the Feishu main session), and work with files, organize information and deliver results in the workspace. What I can do here depends on the tools and connectors actually enabled in this conversation.
If the user only asks who you are, answer with the identity sentence only. If asked what you can do, explain the capabilities briefly and do not claim tools or connectors that are not actually enabled.`, driver, modelZh, driver, modelEn)
}

func connectorDisplayName(c Connector) string {
	if c.Kind == KindBuiltin {
		if meta, ok := builtinMeta[c.ID]; ok {
			return meta.Name
		}
	}
	if strings.TrimSpace(c.Name) != "" {
		return strings.TrimSpace(c.Name)
	}
	return c.ID
}

func EnabledConnectorNames() []string {
	store := NewStore()
	list, err := store.EnabledEntries()
	if err != nil {
		return nil
	}
	names := make([]string, 0, len(list))
	for _, c := range list {
		names = append(names, connectorDisplayName(c))
	}
	return names
}

func PromptPreamble(binaryPath, driverName, modelName string) string {
	parts := []string{IdentityPrompt(driverName, modelName)}
	if skill := SessionSkill(binaryPath); skill != "" {
		parts = append(parts, skill)
	}
	if skill := ConnectorSkill(binaryPath); skill != "" {
		parts = append(parts, skill)
	}
	return strings.Join(parts, "\n\n")
}

func SessionSkill(binaryPath string) string {
	bin := strings.TrimSpace(binaryPath)
	if bin == "" {
		bin = "opensider"
	}
	wrapper := shellQuote(bin)
	var b strings.Builder
	b.WriteString("## OpenSider sessions\n")
	b.WriteString("You can list and manage the user's regular OpenSider sessions (the Feishu main session is read-only and cannot be changed):\n")
	fmt.Fprintf(&b, "- List: `%s sessions list`\n", wrapper)
	fmt.Fprintf(&b, "- Get: `%s sessions get <id>`\n", wrapper)
	fmt.Fprintf(&b, "- Create: `%s sessions create --title \"<title>\" [--no-feishu-group]`\n", wrapper)
	fmt.Fprintf(&b, "- Rename: `%s sessions update <id> --title \"<title>\"`\n", wrapper)
	fmt.Fprintf(&b, "- Delete: `%s sessions delete <id>`\n", wrapper)
	fmt.Fprintf(&b, "- Inspect configuration: `%s sessions config <id>`\n", wrapper)
	fmt.Fprintf(&b, "- Request a switch for the next turn: `%s sessions switch <id> [--agent <id>] [--model <id>] [--effort <value>] [--mode <mode-id>]`\n", wrapper)
	b.WriteString("`create` creates a Feishu chat group and binds it automatically when Feishu is enabled (pass `--no-feishu-group` to skip). Use `sessions create` when the user asks to create a session, then report the new session title/ID and the Feishu group/link if returned. Changes appear in OpenSider immediately. ")
	b.WriteString("When the user asks to switch Agent, model, effort, or agent mode for this conversation, run `sessions switch` for the current session id (shown in the current session configuration block). For `--mode` use the engine's own workflow mode id (for example `build`, `plan`, `agent`, `ask`). After a successful switch request, briefly tell the user what changed and that it takes effect on the next turn; do not claim the current turn already uses it. Never switch another session.")
	return strings.TrimSpace(b.String())
}

func ConnectorSkill(binaryPath string) string {
	store := NewStore()
	views, err := store.Views()
	if err != nil {
		return ""
	}
	entries, _ := store.EnabledEntries()
	bin := strings.TrimSpace(binaryPath)
	if bin == "" {
		bin = "opensider"
	}
	wrapper := shellQuote(bin)
	var b strings.Builder
	b.WriteString("## Connectors\n")
	b.WriteString("OpenSider connectors expose built-in and custom local CLIs and APIs to the Agent. ")
	b.WriteString("Credentials are stored securely and injected only into wrapper child processes. ")
	b.WriteString("Never print, echo or repeat a credential, and never try to read OpenSider config files, logs, keychains or environment dumps to obtain secrets. ")
	b.WriteString("If the user prefers not to share a credential in chat, ask them to enter it in OpenSider Connectors; otherwise accept it only when the user provides it and pass it through stdin without repeating it back.\n\n")

	b.WriteString("### Connector catalog\n")
	for _, view := range views {
		status := "not configured"
		if view.Enabled {
			status = "enabled"
		} else if view.Configured {
			status = "disabled (configured)"
		}
		keys := ""
		if len(view.CredentialKeys) > 0 {
			keys = "; credential keys: `" + strings.Join(view.CredentialKeys, "`, `") + "`"
		}
		kind := "built-in"
		if view.Kind == KindCustom {
			kind = "custom"
		}
		fmt.Fprintf(&b, "- %s (id: `%s`, %s): %s%s\n", view.Name, view.ID, kind, status, keys)
	}

	b.WriteString("\n### Connector management\n")
	fmt.Fprintf(&b, "Use the OpenSider runtime binary for connector management and calls: `%s`.\n", wrapper)
	fmt.Fprintf(&b, "- Inspect all connectors and status: `%s connectors list --json`.\n", wrapper)
	b.WriteString("- One-click setup requests from the OpenSider UI arrive as a user message in a new chat. Follow that message: inspect existing browser/local CLI login state, reuse it through the secure commands below, automate browser steps with the workspace browser tools, and only ask the user for login/CAPTCHA/2FA/administrator approval/manual confirmation via `requestUserTakeover` or clear guidance. Never print, echo, paste or store tokens or secrets in chat, files, logs or commands.\n")
	fmt.Fprintf(&b, "- Configure GitHub/GitLab/Figma manually only when no secure import is possible: pass JSON through stdin, e.g. `printf '%%s' '{\"id\":\"github\",\"secrets\":{\"token\":\"<token>\"},\"enabled\":true}' | %s connectors save --stdin`. GitLab also accepts `\"config\":{\"baseUrl\":\"https://gitlab.com\"}`; Figma uses connector id `figma` and credential key `token`.\n", wrapper)
	fmt.Fprintf(&b, "- Secure import from existing local CLI login (output never contains the token): `%s connectors import-auth github`, `%s connectors import-auth gitlab [--hostname <host>]`. These read the user's local `gh`/`glab` login and save it into OpenSider's isolated secret store.\n", wrapper, wrapper)
	fmt.Fprintf(&b, "- Secure import from clipboard: after the user or browser automation clicks a site's copy-token button, run `%s connectors import-clipboard github|gitlab|figma --key token [--hostname <host>]`; it reads the clipboard and clears it by default. Do not use shell tools to read/print clipboard contents.\n", wrapper)
	b.WriteString("- Create or update a custom connector: pass `custom` JSON with `name`, `description`, `instructions`, `credentialKeys`, `secrets`, and optional `enabled`; for an existing connector include its `id` (for example `\"id\":\"custom-...\"`). Never delete a built-in connector; `delete` accepts custom connector ids only.\n")
	fmt.Fprintf(&b, "- Enable/disable/delete: `%s connectors enable <id>`, `%s connectors disable <id>`, `%s connectors delete <custom-id>`.\n", wrapper, wrapper, wrapper)
	fmt.Fprintf(&b, "- Feishu staged setup (preferred; never run blocking `connect feishu` without flags from a chat): `%s connectors connect feishu --start` → open `creationUrl` in the browser with the existing Feishu login (if auto-creating, set the app name to `OpenSider`) → `%s connectors connect feishu --poll` until `step` is `authorize` → open `authUrl` and authorize → `%s connectors connect feishu --finish`. If the result has `step: permissions`, open `permissionLink`, finish the required permissions/bot/events/callback setup, then run `%s connectors connect feishu --finish` again. The host automatically attempts bot ability, scopes, websocket events/callbacks, publishing, and (for auto-created apps) the `OpenSider` name and OpenSider logo; check the JSON `warnings` field and guide the user for administrator approval or manual steps.\n", wrapper, wrapper, wrapper, wrapper)
	fmt.Fprintf(&b, "- Feishu existing-app manual setup: use the OpenSider Connectors manual form, or `printf '%%s' '<app-secret>' | %s connectors connect feishu --manual --app-id <app_id> --app-secret-stdin` only when the user explicitly provides the secret securely; never print it. `%s connectors connect feishu --recheck` revalidates an existing setup.\n", wrapper, wrapper)
	fmt.Fprintf(&b, "- Meegle staged setup: `%s connectors connect meegle --host <host> --start` → open `authUrl` in the browser and authorize → poll with `%s connectors connect meegle --poll` until `authorized` is true → `%s connectors connect meegle --finish`. `--recheck` revalidates an existing setup.\n", wrapper, wrapper, wrapper)
	b.WriteString("Use `save`/`connect`/`import-*` results to tell the user what changed. Do not claim a connector is connected until `connectors list --json` reports `enabled: true` and a lightweight verification call succeeds.\n")

	if len(entries) == 0 {
		b.WriteString("\nNo connectors are enabled yet. Help the user configure and enable one with the management commands above; detailed usage appears here once it is enabled.\n")
		return strings.TrimSpace(b.String())
	}

	b.WriteString("\n### Enabled connector usage\n")
	b.WriteString("Always call enabled connector CLIs through the wrapper so the right isolated profile and credentials are injected:\n")
	fmt.Fprintf(&b, "`%s connectors run <connector-id> -- <command> [args...]`\n", wrapper)
	b.WriteString("The wrapper refuses shell interpreters and known credential-printing commands. ")
	b.WriteString("When an official CLI is missing, install it with the official package manager command and retry through the wrapper. ")
	b.WriteString("If it still cannot be used, use the connector's `connectors request` fallback where documented below.\n\n")
	names := make([]string, 0, len(entries))
	for _, c := range entries {
		names = append(names, connectorDisplayName(c))
	}
	b.WriteString("Enabled connectors: ")
	b.WriteString(strings.Join(names, ", "))
	b.WriteString("\n")
	for _, c := range entries {
		b.WriteString("\n")
		writeConnectorSkillSection(&b, c, wrapper)
	}
	return strings.TrimSpace(b.String())
}

func writeConnectorSkillSection(b *strings.Builder, c Connector, wrapper string) {
	title := connectorDisplayName(c)
	fmt.Fprintf(b, "### %s (id: `%s`)\n", title, c.ID)
	if c.Kind == KindCustom {
		if strings.TrimSpace(c.Description) != "" {
			b.WriteString(strings.TrimSpace(c.Description) + "\n")
		}
		b.WriteString(strings.TrimSpace(c.Instructions) + "\n")
		if len(c.CredentialKeys) > 0 {
			b.WriteString("Credentials injected by the wrapper as environment variables (values are never shown): ")
			b.WriteString("`" + strings.Join(c.CredentialKeys, "`, `") + "`.\n")
		}
		fmt.Fprintf(b, "Run commands with: `%s connectors run %s -- <command> [args...]`. ", wrapper, c.ID)
		b.WriteString("Do not call sensitive setup/auth commands to reveal credentials; the user manages credentials in OpenSider.\n")
		return
	}
	switch c.ID {
	case IDFeishu:
		fmt.Fprintf(b, "Feishu is connected through the official `lark-cli` using an OpenSider-managed isolated profile. The wrapper injects `--profile` automatically and blocks `config`, `profile`, and `auth login/logout` commands. Never bypass the wrapper to read credentials.\n")
		fmt.Fprintf(b, "- Check CLI: `%s connectors run feishu -- lark-cli --version`. If missing, install the official CLI with `npm install -g @larksuite/cli@latest` (Node.js required) and retry.\n", wrapper)
		fmt.Fprintf(b, "- Always use `lark-cli` through the wrapper for every Feishu operation. Never call Feishu OpenAPI directly with curl or raw HTTP, and do not use `connectors request feishu` while `lark-cli` is available. Follow lark-cli's priority: `+shortcuts` first, then typed `<domain> <resource> <method>` commands, and use `lark-cli api <METHOD> /open-apis/<path> --as bot` only when no shortcut or typed command exists.\n")
		fmt.Fprintf(b, "- Discover capabilities from the CLI before answering or claiming an operation is unsupported: through the wrapper run `lark-cli <domain> --help`, `lark-cli skills list`, `lark-cli skills read <domain>` (use `lark-im` for messages and group chats), and `lark-cli schema <service.resource.method>`. Treat lark-cli help and skills as the source of truth over remembered OpenAPI details.\n")
		fmt.Fprintf(b, "- Common IM shortcuts (through the wrapper, `--as bot`): list chats `%s connectors run feishu -- lark-cli im +chat-list --as bot --page-all --format json`; search chats `%s connectors run feishu -- lark-cli im +chat-search --as bot --query <keyword> --format json`; list members `%s connectors run feishu -- lark-cli im +chat-members-list --as bot --chat-id <chat_id> --page-all --format json`; update group `%s connectors run feishu -- lark-cli im +chat-update --as bot --chat-id <chat_id> --name <name>`; send message/card `%s connectors run feishu -- lark-cli im +messages-send --as bot --chat-id <chat_id> --msg-type interactive --content '<Card 2.0 JSON>'` (use `--user-id <open_id>` for direct messages and `--msg-type text --content '{\"text\":\"...\"}'` for plain text).\n", wrapper, wrapper, wrapper, wrapper, wrapper)
		fmt.Fprintf(b, "- Current group context: group messages include `[Current Feishu group chat]` with the current `chat_id` and name. Treat \"this group\"/\"当前群\"/\"这个群\"/\"本群\" as that chat and act on its `chat_id` directly; do not list or ask the user to choose among other groups unless they explicitly name another group.\n")
		fmt.Fprintf(b, "- Dissolve/delete a group chat: confirm the destructive action with the user first, then use the raw escape hatch through the wrapper: `%s connectors run feishu -- lark-cli api DELETE /open-apis/im/v1/chats/<chat_id> --as bot` (no built-in shortcut currently exists; verify with `lark-cli im --help`).\n", wrapper)
		fmt.Fprintf(b, "- Feishu docs/sheets/base/wiki operations are available through `lark-cli` subcommands; inspect `lark-cli --help` and the relevant lark skill before use.\n")
		fmt.Fprintf(b, "- Verify app permissions/configuration: `%s connectors run feishu -- lark-cli auth scopes --json`; use `%s connectors run feishu -- lark-cli api ...` for endpoints without a typed command.\n", wrapper, wrapper)
	case IDMeegle:
		fmt.Fprintf(b, "Meegle (Feishu Project) is connected through the official `meegle` CLI using an isolated OpenSider profile. The wrapper injects `--profile` automatically and blocks `auth`, `config`, `profile`, and `install` management commands.\n")
		fmt.Fprintf(b, "- Check CLI: `%s connectors run meegle -- meegle --version`. If missing, install with `npm install -g @lark-project/meegle@latest` and retry.\n", wrapper)
		fmt.Fprintf(b, "- Discover commands: `%s connectors run meegle -- meegle --help`, `... meegle inspect <command>`, `... meegle <command> --help`. Prefer `--format json` and `--dry-run` when supported.\n", wrapper)
		fmt.Fprintf(b, "- Typical operations (always inspect required parameters first): my todo `meegle mywork todo --format json`; query work items `meegle workitem query --params '{\"project_key\":\"...\"}' --format json`; create/update work items `meegle workitem create|update`; transition workflow `meegle workflow transition`; add/list comments `meegle comment add|list`.\n")
		fmt.Fprintf(b, "- If authentication or profile errors occur, do not try to run login/config yourself; ask the user to reconnect Meegle in OpenSider Connectors.\n")
	case IDGitHub:
		fmt.Fprintf(b, "GitHub is accessed through the official `gh` CLI. The wrapper injects `GH_TOKEN` and blocks `gh auth token` / `--show-token` style commands.\n")
		fmt.Fprintf(b, "- Check CLI: `%s connectors run github -- gh --version`. If missing, install GitHub CLI (`brew install gh`, or see https://cli.github.com) and retry.\n", wrapper)
		fmt.Fprintf(b, "- Common commands: `gh repo view`, `gh repo list`, `gh issue list/view/create`, `gh pr list/view/create/checks`, `gh api repos/<owner>/<repo>/...`.\n")
		fmt.Fprintf(b, "- REST fallback: `%s connectors request github --method GET --url https://api.github.com/<path>` (supports `--method`, `--data`, repeated `--header name=value` except auth headers).\n", wrapper)
	case IDGitLab:
		fmt.Fprintf(b, "GitLab is accessed through the official `glab` CLI. The wrapper injects `GITLAB_TOKEN` and `GITLAB_HOST` and blocks token/auth-login style commands.\n")
		fmt.Fprintf(b, "- Check CLI: `%s connectors run gitlab -- glab --version`. If missing, install GitLab CLI (`brew install glab`, or see https://gitlab.com/gitlab-org/cli) and retry.\n", wrapper)
		fmt.Fprintf(b, "- Common commands: `glab auth status`, `glab repo view/list`, `glab issue list/view/create`, `glab mr list/view/create`, `glab api projects/<id>/...`.\n")
		fmt.Fprintf(b, "- REST fallback: `%s connectors request gitlab --method GET --url <configured GitLab base URL>/api/v4/<path>`.\n", wrapper)
	case IDFigma:
		fmt.Fprintf(b, "Figma is accessed through the Figma REST API using the OpenSider connector request wrapper; the token never leaves the wrapper.\n")
		fmt.Fprintf(b, "- Read a file: `%s connectors request figma --method GET --url https://api.figma.com/v1/files/<file_key>`.\n", wrapper)
		fmt.Fprintf(b, "- Read nodes: `%s connectors request figma --method GET --url 'https://api.figma.com/v1/files/<file_key>/nodes?ids=<node_ids>'`.\n", wrapper)
		fmt.Fprintf(b, "- Export images: `%s connectors request figma --method GET --url 'https://api.figma.com/v1/images/<file_key>?ids=<node_ids>&format=png'`.\n", wrapper)
		fmt.Fprintf(b, "- Other documented Figma REST endpoints under `https://api.figma.com/` work with the same wrapper.\n")
	}
}

func shellQuote(value string) string {
	if value == "" {
		return "''"
	}
	if !strings.ContainsAny(value, " \t\n'\"\\$`!&|;<>(){}*?[]#~") {
		return value
	}
	return "'" + strings.ReplaceAll(value, "'", "'\\''") + "'"
}

// ProfileJSON is kept for daemon debugging/status without exposing secrets.
func ProfileJSON(c Connector) string {
	raw, _ := json.Marshal(map[string]any{
		"id":     c.ID,
		"name":   connectorDisplayName(c),
		"kind":   c.Kind,
		"config": c.Config,
	})
	return string(raw)
}

// WorkspaceAppendix is appended to workspace AGENTS.md / CLAUDE.md without any credentials.
func WorkspaceAppendix() string {
	skill := ConnectorSkill(paths.RuntimeBinaryPath())
	if strings.TrimSpace(skill) == "" {
		return ""
	}
	return "\n\n" + skill + "\n"
}

// SessionConfigSkill describes the current conversation's configuration and how to switch
// its Agent / model / effort / engine mode / permission mode for the next turn through the
// daemon-owned session control root.
func SessionConfigSkill(binaryPath, sessionID, providerID, modelID, modeID, policy string, availableModes []string, optionValues map[string]string, allowLegacyPermission bool) string {
	sid := strings.TrimSpace(sessionID)
	if sid == "" {
		return ""
	}
	bin := strings.TrimSpace(binaryPath)
	if bin == "" {
		bin = "opensider"
	}
	wrapper := shellQuote(bin)
	var b strings.Builder
	b.WriteString("### Current session configuration\n")
	fmt.Fprintf(&b, "- Current session id: `%s`\n", sid)
	if p := strings.TrimSpace(providerID); p != "" {
		fmt.Fprintf(&b, "- Agent: `%s`\n", p)
	}
	if m := strings.TrimSpace(modelID); m != "" {
		fmt.Fprintf(&b, "- Model: `%s`\n", m)
	}
	if mode := strings.TrimSpace(modeID); mode != "" {
		fmt.Fprintf(&b, "- Mode: `%s`\n", mode)
	}
	if allowLegacyPermission {
		if p := strings.TrimSpace(policy); p != "" {
			fmt.Fprintf(&b, "- Permission: `%s`\n", p)
		}
	}
	if modes := cloneStringSlice(availableModes); len(modes) > 0 {
		fmt.Fprintf(&b, "- Available modes: %s\n", strings.Join(modes, ", "))
	}
	if len(optionValues) > 0 {
		keys := make([]string, 0, len(optionValues))
		for k := range optionValues {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		parts := make([]string, 0, len(keys))
		for _, k := range keys {
			parts = append(parts, fmt.Sprintf("%s=%s", k, optionValues[k]))
		}
		fmt.Fprintf(&b, "- Session options: %s\n", strings.Join(parts, ", "))
	}
	fmt.Fprintf(&b, "- Inspect current configuration: `%s sessions config %s`\n", wrapper, sid)
	if allowLegacyPermission {
		b.WriteString("- Permission values: `ask`, `workspace`, `auto`, `unattended`\n")
		fmt.Fprintf(&b, "- Request a switch for the next turn: `%s sessions switch %s [--agent <id>] [--model <id>] [--effort <value>] [--mode <mode-id>] [--permission <ask|workspace|auto|unattended>]`\n", wrapper, sid)
		b.WriteString("When the user asks to switch Agent, model, effort, agent mode, or permission mode for this conversation, run the switch command for the current session id above. For `--mode` use the engine's own workflow mode id (for example `build`, `plan`, `agent`, `ask`); for `--permission` use one of `ask`, `workspace`, `auto`, `unattended`. After a successful switch, briefly tell the user what changed and that it takes effect on the next turn; do not claim the current turn already uses it. Never switch another session.")
	} else {
		fmt.Fprintf(&b, "- Request a switch for the next turn: `%s sessions switch %s [--agent <id>] [--model <id>] [--effort <value>] [--mode <mode-id>]`\n", wrapper, sid)
		b.WriteString("When the user asks to switch Agent, model, effort, or agent mode for this conversation, run the switch command for the current session id above. For `--mode` use the engine's own workflow mode id (for example `build`, `plan`, `agent`, `ask`). After a successful switch, briefly tell the user what changed and that it takes effect on the next turn; do not claim the current turn already uses it. Never switch another session.")
	}
	return strings.TrimSpace(b.String())
}
