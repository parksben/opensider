import type { Locale, MessageKey } from "./i18n";
import { t } from "./i18n";

function rawMessage(raw: unknown): string {
  if (raw instanceof Error) return raw.message.trim();
  if (typeof raw === "string") return raw.trim();
  return "";
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function knownConnectorError(locale: Locale, message: string): string | undefined {
  const lower = message.toLowerCase();
  if (!message) return undefined;

  if (lower === "connector daemon is not running; enable feishu first") {
    return t(locale, "connectorsErrDaemonNotRunning");
  }
  if (lower === "app id and app secret are required") {
    return t(locale, "connectorsAppCredentialsRequired");
  }
  if (lower === "connector id is required") return t(locale, "connectorsErrInvalidConfig");
  if (
    lower.startsWith("unknown connector command") ||
    lower.startsWith("unknown buildin connector") ||
    lower === "unsupported connector"
  ) {
    return t(locale, "connectorsErrUnsupported");
  }
  if (lower === "invalid custom connector id" || lower.startsWith("decode connectors config")) {
    return t(locale, "connectorsErrInvalidConfig");
  }
  if (lower === "connector name is required") return t(locale, "connectorsCustomNameRequired");
  if (lower === "connector name is too long") return t(locale, "connectorsErrNameTooLong");
  if (lower === "connector instructions are required") return t(locale, "connectorsInstructionsRequired");
  if (lower === "connector instructions are too long") return t(locale, "connectorsErrInstructionsTooLong");
  if (lower.startsWith("too many credential keys")) return t(locale, "connectorsErrTooManyCredentials");
  if (lower.startsWith("builtin connectors cannot be edited") || lower.startsWith("builtin connectors cannot be deleted")) {
    return t(locale, "connectorsErrBuiltinReadonly");
  }
  if (lower === "base url must be an http(s) url" || lower === "base url must not contain credentials") {
    return t(locale, "connectorsErrBaseUrlInvalid");
  }
  if (lower === "host is required" || lower === "host must be a plain hostname" || lower === "invalid host") {
    return t(locale, "connectorsErrHostInvalid");
  }
  if (lower === "binding not found") return t(locale, "connectorsErrBindingNotFound");
  if (lower === "connector daemon did not start") return t(locale, "connectorsErrDaemonStart");
  if (lower === "npm is not installed; install node.js and retry") return t(locale, "connectorsErrNodeMissing");
  if (lower.startsWith("lark-cli is not installed")) return t(locale, "connectorsErrLarkMissing");
  if (lower.startsWith("meegle cli is not installed")) return t(locale, "connectorsErrMeegleMissing");
  if (
    lower.startsWith("launchctl bootstrap failed") ||
    lower.startsWith("systemctl ") ||
    lower.startsWith("schtasks ") ||
    lower === "background service is not supported on this platform"
  ) {
    return fill(t(locale, "connectorsErrBackgroundService"), { detail: message });
  }
  if (lower === "creating feishu app timed out") return t(locale, "connectorsErrFeishuAppTimeout");
  if (lower.startsWith("creating feishu app failed:")) {
    const detail = message.slice(message.indexOf(":") + 1).trim();
    return fill(t(locale, "connectorsErrFeishuAppCreate"), { detail });
  }
  if (lower === "feishu app was created but the app id could not be read") {
    return t(locale, "connectorsErrFeishuAppIdMissing");
  }
  if (lower.startsWith("feishu auth did not return a device code")) {
    return t(locale, "connectorsErrFeishuAuthStart");
  }
  if (lower === "feishu account is not authorized yet") return t(locale, "connectorsErrFeishuNotAuthorized");
  if (lower.startsWith("feishu authorization succeeded but user open_id was missing")) {
    return t(locale, "connectorsErrFeishuUserMissing");
  }
  if (lower.startsWith("meegle auth did not return device code")) return t(locale, "connectorsErrMeegleAuthStart");
  if (lower.startsWith("meegle authorization did not complete")) return t(locale, "connectorsErrMeegleNotAuthorized");
  if (lower.startsWith("could not parse meegle auth status")) return t(locale, "connectorsErrMeegleStatus");
  if (lower.startsWith("could not read preflight result:")) {
    const detail = message.slice(message.indexOf(":") + 1).trim();
    return fill(t(locale, "connectorsErrPreflight"), { detail });
  }
  if (lower.startsWith("lark-cli ")) {
    const failed = message.indexOf(" failed:");
    if (failed >= 0) {
      return fill(t(locale, "connectorsErrLarkCli"), { detail: message.slice(failed + 8).trim() });
    }
    if (lower.includes(" timed out after")) {
      return fill(t(locale, "connectorsErrLarkCli"), { detail: message });
    }
  }
  if (lower.startsWith("meegle ")) {
    const failed = message.indexOf(" failed:");
    if (failed >= 0) {
      return fill(t(locale, "connectorsErrMeegleCli"), { detail: message.slice(failed + 8).trim() });
    }
    if (lower.includes(" timed out after")) {
      return fill(t(locale, "connectorsErrMeegleCli"), { detail: message });
    }
  }

  const notConfigured = /^connector (.+?) is not configured$/i.exec(message);
  if (notConfigured) {
    return fill(t(locale, "connectorsErrConnectorNotConfigured"), { id: stripQuotes(notConfigured[1]) });
  }
  const invalidKey = /^invalid credential key (.+)$/i.exec(message);
  if (invalidKey) {
    return fill(t(locale, "connectorsErrInvalidCredentialKey"), { key: stripQuotes(invalidKey[1]) });
  }
  const duplicateKey = /^duplicate credential key (.+)$/i.exec(message);
  if (duplicateKey) {
    return fill(t(locale, "connectorsErrDuplicateCredentialKey"), { key: stripQuotes(duplicateKey[1]) });
  }
  const credentialMissing = /^credential (.+?) is required$/i.exec(message);
  if (credentialMissing) {
    return fill(t(locale, "connectorsErrCredentialMissing"), { key: stripQuotes(credentialMissing[1]) });
  }
  const installFailed = /^installing (.+?) failed:\s*(.*)$/i.exec(message);
  if (installFailed) {
    return fill(t(locale, "connectorsErrCliInstall"), {
      cli: installFailed[1],
      detail: installFailed[2] || installFailed[1],
    });
  }
  return undefined;
}

export function connectorErrorText(
  locale: Locale,
  raw: unknown,
  fallbackKey: MessageKey = "connectorsConnectFailed",
): string {
  const message = rawMessage(raw);
  if (!message) return t(locale, fallbackKey);
  const known = knownConnectorError(locale, message);
  if (known) return known;
  if (message === t(locale, fallbackKey)) return message;
  const prefix = t(locale, fallbackKey).replace(/[.!。！]+$/, "");
  return locale === "zh" ? `${prefix}：${message}` : `${prefix}: ${message}`;
}

export function connectorErrorDetail(locale: Locale, raw: unknown): string {
  const message = rawMessage(raw);
  if (!message) return "";
  return knownConnectorError(locale, message) ?? message;
}
