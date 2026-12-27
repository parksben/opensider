import { gitLabHostname, normalizeGitLabBaseUrl } from "./connector-site";
import type { Locale } from "./i18n";

export type ConnectorSetupOptions = {
  host?: string;
  baseUrl?: string;
};

function connectorSpecificPrompt(id: string, options: ConnectorSetupOptions): string {
  switch (id) {
    case "github":
      return `GitHub steps:
1. Check the user's existing local GitHub CLI login first: run \`gh auth status\` in your shell (not through the connector wrapper). If it is logged in, run \`<runtime> connectors import-auth github\`. This stores the existing token without printing it.
2. Otherwise use the browser tools to open GitHub token settings (https://github.com/settings/tokens) in the existing Chrome profile. If the user is already logged in, create a classic personal access token for OpenSider with \`repo\`, \`read:org\`, and \`workflow\` scopes (or an equivalent fine-grained token with repository read access), click the page's copy button for the new token, then immediately run \`<runtime> connectors import-clipboard github --key token\` (it reads and clears the clipboard without echoing the token). If a login, 2FA, CAPTCHA, or confirmation is required, use requestUserTakeover and wait for the user.
3. Verify with \`<runtime> connectors request github --method GET --url https://api.github.com/user\` and \`<runtime> connectors list --json\`.`;
    case "gitlab": {
      const baseUrl = normalizeGitLabBaseUrl(options.baseUrl ?? "") || "https://gitlab.com";
      const host = gitLabHostname(baseUrl);
      const hostFlag = host && host !== "gitlab.com" ? ` --hostname ${host}` : "";
      return `GitLab steps:
1. Check the user's existing local GitLab CLI login first: run \`glab auth status\` in your shell. If it is logged in, run \`<runtime> connectors import-auth gitlab${hostFlag}\`. This stores the existing token without printing it.
2. Otherwise open ${baseUrl} in the browser with the existing Chrome profile. If not logged in, use requestUserTakeover. Create a personal access token with \`api\`, \`read_repository\`, and \`read_user\` scopes, click its copy button, then immediately run \`<runtime> connectors import-clipboard gitlab --key token${hostFlag}\`. Never print or paste the token into chat.
3. Verify with \`<runtime> connectors request gitlab --method GET --url ${baseUrl.replace(/\/+$/, "")}/api/v4/user\` and \`<runtime> connectors list --json\`.`;
    }
    case "figma":
      return `Figma steps:
1. Use the browser tools to open https://www.figma.com/ with the existing Chrome login state. If the user is not logged in or Figma requires verification, use requestUserTakeover and wait for the user.
2. Navigate to Figma account settings → Security → Personal access tokens (or https://www.figma.com/developers/api#access-tokens), create a token with read access to files and Dev Resources, click the page's copy button, then immediately run \`<runtime> connectors import-clipboard figma --key token\` (it reads and clears the clipboard without exposing the token).
3. Verify with \`<runtime> connectors request figma --method GET --url https://api.figma.com/v1/me\` and \`<runtime> connectors list --json\`.`;
    case "feishu":
      return `Feishu steps (use the staged, non-blocking commands; never run the old blocking \`connectors connect feishu\` without flags):
1. Run \`<runtime> connectors connect feishu --start\`. Read the JSON output. If \`step\` is \`creating\` and \`creationUrl\` is present, open \`creationUrl\` in the browser using the existing Chrome Feishu login; if \`creationUrl\` is not present yet, run \`<runtime> connectors connect feishu --poll\` again until it appears. If login, CAPTCHA, or phone confirmation is needed, use requestUserTakeover.
2. On the Feishu app creation page, set the app name to exactly \`OpenSider\` and complete the creation flow (accept the displayed agreements/permissions if asked).
3. Poll \`<runtime> connectors connect feishu --poll\` until \`step\` is \`authorize\`; then open \`authUrl\` in the browser and complete Feishu account authorization (use requestUserTakeover if the user must confirm on their phone).
4. Run \`<runtime> connectors connect feishu --finish\`. If the JSON output has \`step: "permissions"\`, open \`permissionLink\` in the browser and complete the app capability/permission/event/callback setup. The host already tries to enable bot ability, required scopes, websocket events/callbacks, publish, and (for auto-created apps) set the app name \`OpenSider\` and the OpenSider logo automatically; review the JSON \`warnings\` field and guide the user for anything that requires administrator approval or manual confirmation. After completing the page, run \`<runtime> connectors connect feishu --finish\` again and repeat until \`step\` is \`done\`. If the page cannot be completed without an administrator or manual upload, stop and explain clearly what the user needs to do.
5. Confirm \`<runtime> connectors list --json\` reports Feishu enabled and verify the connection (for example \`<runtime> connectors run feishu -- lark-cli auth status --json\`). If the app name/avatar could not be updated automatically, tell the user and help update them in the Feishu developer console.`;
    case "meegle": {
      const host = options.host?.trim() || "project.feishu.cn";
      return `Meegle steps (use staged commands):
1. Run \`<runtime> connectors connect meegle --host ${host} --start\`. Read the JSON output for \`authUrl\` and \`userCode\`.
2. Open \`authUrl\` in the browser with the existing Chrome login state and complete authorization; use requestUserTakeover if login or confirmation is required.
3. Poll \`<runtime> connectors connect meegle --poll\` until \`authorized\` is true, then run \`<runtime> connectors connect meegle --finish\`. If it fails, report the error and what the user needs to do.
4. Verify with \`<runtime> connectors list --json\` and a basic Meegle command through \`<runtime> connectors run meegle -- meegle auth status --format json\`.`;
    }
    default:
      return "";
  }
}

export function connectorSetupPrompt(
  id: string,
  name: string,
  locale: Locale,
  options: ConnectorSetupOptions = {},
): string {
  const language = locale === "zh" ? "Simplified Chinese" : "English";
  const runtime = "the OpenSider runtime CLI path shown in the Connectors skill";
  const specific = connectorSpecificPrompt(id, options);
  return `The user clicked "Set up & connect" for the built-in connector ${name} (\`${id}\`) in OpenSider. Complete its setup and connection automatically, then reply to the user in ${language}.

Rules:
- Follow the workspace browser-tool instructions (see the workspace \`AGENTS.md\` and \`~/.opensider/workspace/browser/tools.json\`). Use the browser tools such as \`openTab\` with the existing Chrome profile instead of asking the user to click through forms; do not use shell commands to open browsers. If browser tools are unavailable in this environment, use the available local CLI/secure imports and ask the user only for what cannot be automated.
- Before asking for credentials, check for existing login state (Chrome session or local CLI login) and reuse it safely. Never read browser cookies/password stores or dump environment variables.
- Never print, echo, paste, or store a token/secret in chat, files, or logs. Never use \`connectors run\` to print credentials. Prefer the secure import/connect commands below, which write directly to OpenSider's secret store.
- If a login, CAPTCHA, 2FA, administrator approval, or file upload requires the user, use \`requestUserTakeover\` or clearly explain the exact step and wait for the user instead of guessing or bypassing it.
- After setup, verify the connector is configured and enabled with \`<runtime> connectors list --json\` and a lightweight authenticated check. Report clearly: what succeeded, what still needs the user, and the next step. Never claim success unless verification passes.

${specific}`.replaceAll("<runtime>", runtime);
}
