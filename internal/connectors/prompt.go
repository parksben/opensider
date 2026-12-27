package connectors

import (
	"encoding/json"
	"fmt"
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
- 中文：我是 OpenSider Agent，当前由 %s 驱动%s。我可以帮你理解并自动化浏览器页面、创建和管理定时任务与快捷指令、通过已启用的连接器操作外部平台，并在工作区处理文件、整理信息与交付结果。具体能做什么，以当前会话实际启用的工具和连接器为准。
- English: I'm OpenSider Agent, powered by %s%s. I can help you understand and automate browser pages, create and manage scheduled tasks and quick commands, operate external platforms through enabled connectors, and work with files, organize information and deliver results in the workspace. What I can do here depends on the tools and connectors actually enabled in this conversation.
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
	if skill := ConnectorSkill(binaryPath); skill != "" {
		parts = append(parts, skill)
	}
	return strings.Join(parts, "\n\n")
}

func ConnectorSkill(binaryPath string) string {
	store := NewStore()
	entries, err := store.EnabledEntries()
	if err != nil || len(entries) == 0 {
		return ""
	}
	bin := strings.TrimSpace(binaryPath)
	if bin == "" {
		bin = "opensider"
	}
	wrapper := shellQuote(bin)
	var b strings.Builder
	b.WriteString("## Connectors\n")
	b.WriteString("OpenSider connectors expose configured local CLIs and APIs to the Agent. ")
	b.WriteString("Credentials are stored in the OS secret store and injected only into wrapper child processes; ")
	b.WriteString("never ask the user to paste credentials into chat, and never try to read OpenSider config files, logs, keychains, or environment dumps to obtain them.\n\n")
	b.WriteString("Always call connector CLIs through the wrapper so the right isolated profile and credentials are injected:\n")
	fmt.Fprintf(&b, "`%s connectors run <connector-id> -- <command> [args...]`\n", wrapper)
	b.WriteString("The wrapper refuses shell interpreters and known credential-printing commands. ")
	b.WriteString("When an official CLI is missing, install it with the official package manager command and retry through the wrapper. ")
	b.WriteString("If it still cannot be used, use the connector's `connectors request` fallback where documented below. ")
	b.WriteString("Only use connectors listed in this section; if a capability needs a connector that is not listed, tell the user to enable it in OpenSider Connectors.\n\n")
	b.WriteString("Enabled connectors: ")
	names := make([]string, 0, len(entries))
	for _, c := range entries {
		names = append(names, connectorDisplayName(c))
	}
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
		fmt.Fprintf(b, "- Discover official capabilities and skills: `%s connectors run feishu -- lark-cli --help`, `... lark-cli skills list`, `... lark-cli skills read lark-im`.\n", wrapper)
		fmt.Fprintf(b, "- List bot chats: `%s connectors run feishu -- lark-cli im +chat-list --as bot --page-all --format json`.\n", wrapper)
		fmt.Fprintf(b, "- Send a message/card: `%s connectors run feishu -- lark-cli im +messages-send --as bot --chat-id <chat_id> --msg-type interactive --content '<Card 2.0 JSON>'`; use `--user-id <open_id>` for direct messages and `--msg-type text --content '{\"text\":\"...\"}'` for plain text.\n", wrapper)
		fmt.Fprintf(b, "- Feishu docs/sheets/base/wiki operations are available through `lark-cli` subcommands; inspect `lark-cli --help` and the official lark skills before use.\n")
		fmt.Fprintf(b, "- REST fallback: `%s connectors request feishu --method GET --url https://open.feishu.cn/open-apis/<path>`.\n", wrapper)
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
