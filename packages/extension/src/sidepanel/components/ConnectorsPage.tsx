import type {
  ConnectorJournalEvent,
  ConnectorOnboarding,
  ConnectorView,
  DaemonStatus,
  FeishuBinding,
  FeishuState,
} from "@shared";
import {
  Blocks,
  Check,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Unplug,
} from "lucide-react";
import { useEffect, useState } from "react";
import { automationText } from "../automation-copy";
import { connectorErrorDetail, connectorErrorText } from "../connector-errors";
import { connectorSiteField, normalizeGitLabBaseUrl, normalizeMeegleHost } from "../connector-site";
import type { ConnectorSiteField } from "../connector-site";
import type { Locale, MessageKey } from "../i18n";
import { t } from "../i18n";
import { FeishuIcon, FigmaIcon, GitHubIcon, GitLabIcon, MeegleIcon } from "./brand-icons";
import { ConfirmDialog } from "./ConfirmDialog";
import { FullscreenTextarea } from "./FullscreenTextarea";
import { IconButton } from "./IconButton";
import { ModalShell } from "./ModalShell";
import { OverlayScrollArea } from "./OverlayScrollbar";
import { RippleButton } from "./RippleButton";

export type ConnectorsData = {
  views: ConnectorView[];
  secretBackend?: string;
  feishu: { bindings: FeishuBinding[]; state: FeishuState | null; enabled: boolean };
  journals: Record<string, ConnectorJournalEvent[]>;
  onboarding?: ConnectorOnboarding | null;
  daemon?: DaemonStatus;
};

type Command = (command: string, payload?: Record<string, unknown>) => Promise<unknown>;
type AgentSetupOptions = { host?: string; baseUrl?: string };
type AgentSetup = (view: ConnectorView, displayName: string, options?: AgentSetupOptions) => void;

type CredentialRow = { key: string; value: string; existing: boolean };

const inputClass =
  "w-full rounded-lg border border-[var(--line)] bg-[var(--panel-2)] px-2.5 py-1.5 text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--muted)] focus:border-[var(--brass)]";

function ConnectorIcon({
  id,
  icon,
  size = 18,
  className,
}: {
  id: string;
  icon?: string;
  size?: number;
  className?: string;
}) {
  const key = `${icon ?? id}`.toLowerCase();
  if (key === "feishu") return <FeishuIcon size={size} className={className} />;
  if (key === "github") return <GitHubIcon size={size} className={className} />;
  if (key === "gitlab") return <GitLabIcon size={size} className={className} />;
  if (key === "figma") return <FigmaIcon size={size} className={className} />;
  if (key === "meegle") return <MeegleIcon size={size} className={className} />;
  return <Blocks size={size} className={className} />;
}

function builtinName(locale: Locale, id: string, fallback: string): string {
  const keys: Record<string, MessageKey> = {
    feishu: "connectorNameFeishu",
    meegle: "connectorNameMeegle",
  };
  const key = keys[id];
  return key ? t(locale, key) : fallback;
}

function builtinDescription(locale: Locale, id: string, fallback: string): string {
  const keys: Record<string, MessageKey> = {
    feishu: "connectorDescFeishu",
    meegle: "connectorDescMeegle",
    github: "connectorDescGitHub",
    gitlab: "connectorDescGitLab",
    figma: "connectorDescFigma",
  };
  const key = keys[id];
  return key ? t(locale, key) : fallback;
}

function withoutTrailingPeriod(text: string): string {
  return text.replace(/[。．.]+$/u, "").trimEnd();
}

function onboardingStepText(locale: Locale, step: string): string {
  const map: Record<string, MessageKey> = {
    starting: "connectorsVerifying",
    installing: "connectorsInstalling",
    creating: "connectorsCreatingApp",
    configuring: "connectorsVerifying",
    authorize: "connectorsAuthorizing",
    permissions: "connectorsPermissionsPending",
    verifying: "connectorsVerifying",
    done: "connectorsDone",
    error: "connectorsConnectFailed",
  };
  const key = map[step];
  return key ? t(locale, key) : step;
}

export function ConnectorsPage({
  locale,
  data,
  hostReady,
  onCommand,
  onOpenUrl,
  onAgentSetup,
}: {
  locale: Locale;
  data: ConnectorsData | null;
  hostReady: boolean;
  onCommand: Command;
  onOpenUrl: (url: string) => void;
  onAgentSetup?: AgentSetup;
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const [creatingCustom, setCreatingCustom] = useState(false);
  const [editingCustom, setEditingCustom] = useState<ConnectorView>();
  const [deleting, setDeleting] = useState<ConnectorView>();
  const [busyId, setBusyId] = useState<string>();
  const [error, setError] = useState<string>();
  const [sitePrompt, setSitePrompt] = useState<{ view: ConnectorView; name: string }>();
  const [filter, setFilter] = useState("");

  const views = data?.views ?? [];
  const selected = selectedId ? views.find((item) => item.id === selectedId) : undefined;
  const automationCopy = automationText(locale);
  const needle = filter.trim().toLowerCase();
  const visibleViews = views.filter((view) => {
    if (!needle) return true;
    const name = view.kind === "builtin" ? builtinName(locale, view.id, view.name) : view.name;
    const description =
      view.kind === "builtin"
        ? builtinDescription(locale, view.id, view.description)
        : view.description || t(locale, "connectorsCustom");
    return `${name}\n${view.id}\n${description}`.toLowerCase().includes(needle);
  });

  useEffect(() => {
    if (selectedId && !views.some((item) => item.id === selectedId)) setSelectedId(undefined);
  }, [selectedId, views]);

  const toggleEnabled = async (view: ConnectorView) => {
    if (!view.configured && !view.enabled) {
      setSelectedId(view.id);
      return;
    }
    setBusyId(view.id);
    setError(undefined);
    try {
      await onCommand("save", { id: view.id, enabled: !view.enabled });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(undefined);
    }
  };

  const removeCustom = async () => {
    if (!deleting) return;
    const target = deleting;
    setDeleting(undefined);
    setBusyId(target.id);
    setError(undefined);
    try {
      await onCommand("delete", { id: target.id });
      if (selectedId === target.id) setSelectedId(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(undefined);
    }
  };

  return (
    <>
      <div className="shrink-0 px-3.5 pb-2.5 pt-4">
        <div className="mx-auto w-full max-w-[38rem]">
          <div className="flex items-center gap-2 px-0.5">
            <div className="relative min-w-0 flex-1">
              <Search
                size={13}
                aria-hidden
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
              />
              <input
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder={automationCopy.filterByName}
                aria-label={automationCopy.filterByName}
                className="h-9 w-full rounded-lg border border-[var(--line)] bg-[var(--panel-2)] pl-8 pr-2.5 text-[12px] text-[var(--text)] outline-none transition-colors placeholder:text-[var(--muted)] focus:border-[var(--brass)]"
              />
            </div>
            <RippleButton
              hoverBg={false}
              onClick={() => {
                setCreatingCustom(true);
                setEditingCustom(undefined);
              }}
              className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 text-[12px] text-[var(--text)] transition-colors hover:border-[color-mix(in_oklab,var(--brass)_45%,var(--line))] hover:bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel))]"
            >
              <Plus size={13} />
              {t(locale, "connectorsAddCustom")}
            </RippleButton>
          </div>
        </div>
      </div>
      <OverlayScrollArea wrapperClassName="min-h-0 min-w-0 flex-1">
        <div className="mx-auto flex w-full max-w-[38rem] flex-col gap-2.5 px-3.5 pb-4">
          {error ? (
            <p className="rounded-lg border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--bad)]">
              {error}
            </p>
          ) : null}
          {!data ? (
            <div className="flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3 py-4 text-[12px] text-[var(--muted)]">
              <LoaderCircle size={14} className="animate-spin" />
              {hostReady ? t(locale, "connectorsVerifying") : t(locale, "connectorsDaemonNotRunning")}
            </div>
          ) : visibleViews.length === 0 ? (
            <p className="m-0 px-4 py-8 text-center text-[11.5px] text-[var(--muted)]">
              {automationCopy.notFound}
            </p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {visibleViews.map((view) => {
                const name = view.kind === "builtin" ? builtinName(locale, view.id, view.name) : view.name;
                const description = withoutTrailingPeriod(
                  view.kind === "builtin"
                    ? builtinDescription(locale, view.id, view.description)
                    : view.description || t(locale, "connectorsCustom"),
                );
                const busy = busyId === view.id;
                const openView = () => {
                  if (view.kind === "custom") {
                    setEditingCustom(view);
                    setCreatingCustom(false);
                  } else {
                    setSelectedId(view.id);
                  }
                };
                return (
                  <div
                    key={view.id}
                    data-connector-card={view.id}
                    className="flex items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3 py-2.5"
                  >
                    <button
                      type="button"
                      onClick={openView}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <ConnectorIcon
                        id={view.id}
                        icon={view.icon}
                        size={29}
                        className="shrink-0 text-[var(--text)]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="min-w-0 truncate text-[13px] font-medium text-[var(--text)]">
                            {name}
                          </span>
                          {view.enabled ? (
                            <span className="shrink-0 rounded-md bg-[color-mix(in_oklab,var(--brass)_14%,var(--panel))] px-1.5 py-px text-[10px] font-medium leading-4 text-[var(--brass)]">
                              {t(locale, "connectorsEnabledLabel")}
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-md bg-[var(--hover)] px-1.5 py-px text-[10px] leading-4 text-[var(--muted)]">
                              {view.configured ? t(locale, "connectorsDisabledLabel") : t(locale, "connectorsNotConfigured")}
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block text-[11.5px] leading-relaxed text-[var(--muted)]">
                          {description}
                        </span>
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      {view.kind === "custom" ? (
                        <>
                          <IconButton
                            label={t(locale, "connectorsEdit")}
                            onClick={() => {
                              setEditingCustom(view);
                              setCreatingCustom(false);
                            }}
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]"
                          >
                            <Pencil size={13} />
                          </IconButton>
                          <IconButton
                            label={t(locale, "connectorsDelete")}
                            onClick={() => setDeleting(view)}
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--bad)]"
                          >
                            <Trash2 size={13} />
                          </IconButton>
                        </>
                      ) : null}
                      {view.configured ? (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={view.enabled}
                          aria-label={name}
                          disabled={busy}
                          onClick={(event) => {
                            event.stopPropagation();
                            void toggleEnabled(view);
                          }}
                          className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${
                            view.enabled
                              ? "border-[var(--brass)] bg-[var(--brass)]"
                              : "border-[var(--line)] bg-[var(--panel-2)]"
                          } disabled:opacity-45`}
                        >
                          <span
                            className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white shadow transition-all ${
                              view.enabled ? "left-[1.15rem]" : "left-0.5"
                            }`}
                          />
                        </button>
                      ) : view.kind === "builtin" && onAgentSetup ? (
                        <RippleButton
                          variant="primary"
                          hoverBg={false}
                          disabled={busy}
                          onClick={() => {
                            if (connectorSiteField(view.id)) {
                              setSitePrompt({ view, name });
                            } else {
                              onAgentSetup(view, name);
                            }
                          }}
                          className="inline-flex h-7 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md bg-[var(--brass)] px-3 text-[11.5px] font-medium text-[var(--on-brass)] transition-colors disabled:cursor-default disabled:opacity-50"
                        >
                          <Sparkles size={12} />
                          {t(locale, "connectorsAgentSetup")}
                        </RippleButton>
                      ) : (
                        <RippleButton
                          variant="primary"
                          hoverBg={false}
                          disabled={busy}
                          onClick={openView}
                          className="inline-flex h-7 shrink-0 items-center justify-center rounded-md bg-[var(--brass)] px-4 text-[11.5px] font-medium text-[var(--on-brass)] transition-colors disabled:cursor-default disabled:opacity-50"
                        >
                          {t(locale, "connectorsConfigure")}
                        </RippleButton>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </OverlayScrollArea>

      {selected ? (
        <ConnectorDetailModal
          locale={locale}
          view={selected}
          data={data}
          onClose={() => setSelectedId(undefined)}
          onCommand={onCommand}
          onOpenUrl={onOpenUrl}
          onAgentSetup={onAgentSetup}
        />
      ) : null}
      {creatingCustom || editingCustom ? (
        <CustomConnectorModal
          locale={locale}
          view={editingCustom}
          onClose={() => {
            setCreatingCustom(false);
            setEditingCustom(undefined);
          }}
          onCommand={onCommand}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          locale={locale}
          title={t(locale, "connectorsDelete")}
          message={deleting.name}
          cancelLabel={t(locale, "connectorsCancel")}
          confirmLabel={t(locale, "connectorsDelete")}
          onCancel={() => setDeleting(undefined)}
          onConfirm={() => void removeCustom()}
        />
      ) : null}
      {sitePrompt ? (
        <ConnectorSiteDialog
          locale={locale}
          view={sitePrompt.view}
          name={sitePrompt.name}
          onCommand={onCommand}
          onClose={() => setSitePrompt(undefined)}
          onConfirm={(field, value) => {
            const target = sitePrompt;
            setSitePrompt(undefined);
            onAgentSetup?.(
              { ...target.view, config: { ...target.view.config, [field]: value } },
              target.name,
              field === "baseUrl" ? { baseUrl: value } : { host: value },
            );
          }}
        />
      ) : null}
    </>
  );
}

function ConnectorSiteDialog({
  locale,
  view,
  name,
  onCommand,
  onClose,
  onConfirm,
}: {
  locale: Locale;
  view: ConnectorView;
  name: string;
  onCommand: Command;
  onClose: () => void;
  onConfirm: (field: ConnectorSiteField, value: string) => void;
}) {
  const field = connectorSiteField(view.id);
  const [value, setValue] = useState(() => {
    if (!field) return "";
    if (view.configured) return view.config[field] ?? "";
    return field === "host" ? "project.feishu.cn" : "";
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!field) return null;
  const submit = async () => {
    const normalized = field === "baseUrl" ? normalizeGitLabBaseUrl(value) : normalizeMeegleHost(value);
    if (!normalized) {
      setError(t(locale, field === "baseUrl" ? "connectorsErrBaseUrlInvalid" : "connectorsErrHostInvalid"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onCommand("save", { id: view.id, config: { [field]: normalized } });
      onConfirm(field, normalized);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ModalShell locale={locale} title={name} onClose={onClose}>
      <form
        className="flex flex-col gap-3 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="flex flex-col gap-1 text-[11px] text-[var(--muted)]">
          {t(locale, field === "baseUrl" ? "connectorsBaseUrlLabel" : "connectorsMeegleHostLabel")}
          <input
            autoFocus
            className={inputClass}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={field === "baseUrl" ? "https://gitlab.com" : "project.feishu.cn"}
            autoComplete="off"
          />
        </label>
        {error ? <p className="m-0 text-[11.5px] leading-relaxed text-[var(--bad)]">{error}</p> : null}
        <div className="flex justify-end gap-1.5">
          <RippleButton
            onClick={onClose}
            className="rounded-md border border-[var(--line)] px-2.5 py-1.5 text-[12px] text-[var(--text)]"
          >
            {t(locale, "connectorsCancel")}
          </RippleButton>
          <RippleButton
            type="submit"
            variant="primary"
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--brass)] px-2.5 py-1.5 text-[12px] text-[var(--on-brass)] disabled:opacity-50"
          >
            {busy ? <LoaderCircle size={13} className="animate-spin" /> : null}
            {t(locale, "connectorsAgentSetup")}
          </RippleButton>
        </div>
      </form>
    </ModalShell>
  );
}

function ConnectorDetailModal({
  locale,
  view,
  data,
  onClose,
  onCommand,
  onOpenUrl,
  onAgentSetup,
}: {
  locale: Locale;
  view: ConnectorView;
  data: ConnectorsData | null;
  onClose: () => void;
  onCommand: Command;
  onOpenUrl: (url: string) => void;
  onAgentSetup?: AgentSetup;
}) {
  const title = view.kind === "builtin" ? builtinName(locale, view.id, view.name) : view.name;
  return (
    <ModalShell locale={locale} title={title} onClose={onClose}>
      <div className="min-h-0 overflow-y-auto p-3">
        {view.id === "feishu" ? (
          <FeishuDetail
            locale={locale}
            view={view}
            data={data}
            onCommand={onCommand}
            onOpenUrl={onOpenUrl}
            onAgentSetup={onAgentSetup}
          />
        ) : view.id === "meegle" ? (
          <MeegleDetail
            locale={locale}
            view={view}
            data={data}
            onCommand={onCommand}
            onOpenUrl={onOpenUrl}
            onAgentSetup={onAgentSetup}
          />
        ) : (
          <TokenDetail locale={locale} view={view} onCommand={onCommand} onAgentSetup={onAgentSetup} />
        )}
      </div>
    </ModalShell>
  );
}

function OnboardingBox({
  locale,
  status,
  onOpenUrl,
  onRecheck,
  onOpenPermission,
}: {
  locale: Locale;
  status?: ConnectorOnboarding;
  onOpenUrl: (url: string) => void;
  onRecheck?: () => void;
  onOpenPermission?: () => void;
}) {
  if (!status) return null;
  const busy = ["starting", "installing", "creating", "configuring", "authorize", "verifying"].includes(status.step);
  const permissionLink = status.permissionLink ?? "";
  const authUrl = status.authUrl ?? "";
  const creationUrl = status.creationUrl ?? "";
  const openPermission = onOpenPermission ?? (() => permissionLink && onOpenUrl(permissionLink));
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[var(--line)] bg-[var(--panel-2)] p-2.5">
      <div className="flex items-center gap-1.5 text-[12px] text-[var(--text)]">
        {busy && status.step !== "authorize" ? (
          <LoaderCircle size={13} className="animate-spin text-[var(--brass)]" />
        ) : status.step === "done" ? (
          <Check size={13} className="text-[var(--brass)]" />
        ) : null}
        <span>{onboardingStepText(locale, status.step)}</span>
      </div>
      {status.error ? (
        <p className="text-[11.5px] leading-relaxed text-[var(--bad)]">
          {connectorErrorText(locale, status.error)}
        </p>
      ) : null}
      {status.step === "permissions" ? (
        <p className="whitespace-pre-line text-[11px] leading-relaxed text-[var(--muted)]">
          {t(locale, "connectorsPermissionsPending")}
          {status.permissionsError ? `\n${connectorErrorDetail(locale, status.permissionsError)}` : ""}
        </p>
      ) : null}
      {status.warnings && status.warnings.length > 0 ? (
        <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4 text-[11px] leading-relaxed text-[var(--muted)]">
          {status.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        {creationUrl ? (
          <RippleButton
            variant="primary"
            onClick={() => onOpenUrl(creationUrl)}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--brass)] px-2.5 py-1.5 text-[11.5px] text-[var(--on-brass)]"
          >
            <ExternalLink size={12} />
            {t(locale, "connectorsOpenCreationPage")}
          </RippleButton>
        ) : null}
        {permissionLink && (status.step === "authorize" || status.step === "permissions") ? (
          <RippleButton
            variant={status.step === "permissions" ? "primary" : "ghost"}
            onClick={openPermission}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11.5px] ${
              status.step === "permissions"
                ? "bg-[var(--brass)] text-[var(--on-brass)]"
                : "border border-[var(--line)] text-[var(--text)]"
            }`}
          >
            <ExternalLink size={12} />
            {t(locale, "connectorsOpenPermissionPage")}
          </RippleButton>
        ) : null}
        {authUrl && status.step === "authorize" ? (
          <RippleButton
            variant="primary"
            onClick={() => onOpenUrl(authUrl)}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--brass)] px-2.5 py-1.5 text-[11.5px] text-[var(--on-brass)]"
          >
            <ExternalLink size={12} />
            {t(locale, "connectorsOpenAuthPage")}
          </RippleButton>
        ) : null}
        {status.step === "permissions" && onRecheck ? (
          <RippleButton
            onClick={onRecheck}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-2.5 py-1.5 text-[11.5px] text-[var(--text)]"
          >
            <RefreshCw size={12} />
            {t(locale, "connectorsCheckAgain")}
          </RippleButton>
        ) : null}
        {status.userCode ? (
          <span className="self-center text-[11px] text-[var(--muted)]">{status.userCode}</span>
        ) : null}
      </div>
    </div>
  );
}

function FeishuDetail({
  locale,
  view,
  data,
  onCommand,
  onOpenUrl,
  onAgentSetup,
}: {
  locale: Locale;
  view: ConnectorView;
  data: ConnectorsData | null;
  onCommand: Command;
  onOpenUrl: (url: string) => void;
  onAgentSetup?: AgentSetup;
}) {
  const [showManual, setShowManual] = useState(false);
  const [appId, setAppId] = useState(view.config.appId ?? "");
  const [appSecret, setAppSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const onboarding =
    data?.onboarding && data.onboarding.connector === "feishu" ? data.onboarding : undefined;
  const bindings = data?.feishu.bindings ?? [];

  const start = async (mode: "managed" | "manual") => {
    if (mode === "manual" && (!appId.trim() || !appSecret.trim())) {
      setError(t(locale, "connectorsAppCredentialsRequired"));
      return;
    }
    setError("");
    setBusy(true);
    try {
      await onCommand("feishu.start", mode === "manual" ? { mode, appId, appSecret } : { mode });
      setAppSecret("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const recheck = async () => {
    setError("");
    setBusy(true);
    try {
      await onCommand("feishu.recheck");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const refreshGroups = async () => {
    setError("");
    setBusy(true);
    try {
      await onCommand("feishu.refreshGroups");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const setRespondToAll = async (binding: FeishuBinding, value: boolean) => {
    setError("");
    try {
      await onCommand("feishu.respondToAll", { chatId: binding.chatId, value });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const setRespondToOthers = async (binding: FeishuBinding, value: boolean) => {
    setError("");
    try {
      await onCommand("feishu.respondToOthers", { chatId: binding.chatId, value });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const unbind = async (binding: FeishuBinding) => {
    setError("");
    try {
      await onCommand("feishu.unbind", { chatId: binding.chatId, sessionId: binding.sessionId });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const showOnboarding = Boolean(onboarding && onboarding.step !== "done" && onboarding.step !== "cancelled");
  return (
    <div className="flex flex-col gap-2.5">
      {data?.feishu.enabled || view.configured ? (
        <div className="flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--panel-2)] px-2.5 py-2 text-[12px] text-[var(--text)]">
          <Check size={13} className="text-[var(--brass)]" />
          {t(locale, "connectorsFeishuConnected")}
          {data?.feishu.state?.ownerName ? (
            <span className="truncate text-[var(--muted)]">· {data.feishu.state.ownerName}</span>
          ) : null}
        </div>
      ) : null}
      {showOnboarding ? (
        <OnboardingBox
          locale={locale}
          status={onboarding}
          onOpenUrl={onOpenUrl}
          onRecheck={() => void recheck()}
        />
      ) : null}
      {onboarding?.step === "done" ? (
        <OnboardingBox locale={locale} status={onboarding} onOpenUrl={onOpenUrl} />
      ) : null}
      <p className="text-[11.5px] leading-relaxed text-[var(--muted)]">
        {t(locale, "connectorDescFeishu")}
      </p>
      {!showManual ? (
        <div className="flex flex-col gap-1.5">
          <RippleButton
            variant="primary"
            disabled={busy}
            onClick={() =>
              onAgentSetup
                ? onAgentSetup(view, builtinName(locale, view.id, view.name))
                : void start("managed")
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--brass)] px-2.5 py-2 text-[12px] text-[var(--on-brass)] disabled:opacity-50"
          >
            {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Sparkles size={14} />}
            {t(locale, "connectorsAgentSetup")}
          </RippleButton>
          <button
            type="button"
            onClick={() => setShowManual(true)}
            className="self-center px-1 py-1 text-[11px] text-[var(--muted)] underline-offset-2 hover:text-[var(--text)] hover:underline"
          >
            {t(locale, "connectorsFeishuManual")}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2 rounded-xl border border-[var(--line)] bg-[var(--panel-2)] p-2.5">
          <p className="text-[11.5px] leading-relaxed text-[var(--muted)]">
            {t(locale, "connectorsFeishuManualHint")}
          </p>
          <p className="text-[11px] leading-relaxed text-[var(--muted)]">
            {t(locale, "connectorsManualChecklist")}
          </p>
          <input
            className={inputClass}
            value={appId}
            onChange={(event) => setAppId(event.target.value)}
            placeholder={t(locale, "connectorsAppId")}
            autoComplete="off"
          />
          <input
            className={inputClass}
            type="password"
            value={appSecret}
            onChange={(event) => setAppSecret(event.target.value)}
            placeholder={t(locale, "connectorsAppSecret")}
            autoComplete="off"
          />
          <div className="flex gap-1.5">
            <RippleButton
              variant="primary"
              disabled={busy}
              onClick={() => void start("manual")}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--brass)] px-2.5 py-1.5 text-[12px] text-[var(--on-brass)] disabled:opacity-50"
            >
              {t(locale, "connectorsConnect")}
            </RippleButton>
            <RippleButton
              onClick={() => setShowManual(false)}
              className="rounded-lg border border-[var(--line)] px-2.5 py-1.5 text-[12px] text-[var(--text)]"
            >
              {t(locale, "connectorsCancel")}
            </RippleButton>
          </div>
        </div>
      )}
      {error ? <p className="text-[11.5px] leading-relaxed text-[var(--bad)]">{error}</p> : null}
      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="text-[12px] font-medium text-[var(--text)]">{t(locale, "connectorsGroups")}</span>
        <IconButton
          label={t(locale, "connectorsReconnect")}
          onClick={() => void refreshGroups()}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]"
        >
          <RefreshCw size={13} />
        </IconButton>
      </div>
      {bindings.length === 0 ? (
        <p className="text-[11.5px] leading-relaxed text-[var(--muted)]">{t(locale, "connectorsNoGroups")}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {bindings.map((binding) => (
            <div key={binding.chatId} className="flex flex-col gap-2 rounded-xl border border-[var(--line)] bg-[var(--panel-2)] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-[12.5px] font-medium text-[var(--text)]">
                  {binding.name || binding.chatId}
                </span>
                <span className="shrink-0 text-[10.5px] text-[var(--muted)]">
                  {binding.memberCount > 1 ? `${binding.memberCount}` : "1"}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="flex items-center gap-2 text-[11.5px] text-[var(--muted)]">
                  <input
                    type="checkbox"
                    checked={binding.respondToAll}
                    onChange={(event) => void setRespondToAll(binding, event.target.checked)}
                    className="h-3.5 w-3.5 shrink-0 accent-[var(--brass)]"
                  />
                  <span>{t(locale, "connectorsRespondToAll")}</span>
                </label>
                <label className="flex items-center gap-2 text-[11.5px] text-[var(--muted)]">
                  <input
                    type="checkbox"
                    checked={binding.respondToOthers ?? false}
                    onChange={(event) => void setRespondToOthers(binding, event.target.checked)}
                    className="h-3.5 w-3.5 shrink-0 accent-[var(--brass)]"
                  />
                  <span>{t(locale, "connectorsRespondToOthers")}</span>
                </label>
              </div>
              <div className="flex flex-wrap justify-end gap-1.5">
                <RippleButton
                  onClick={() =>
                    onOpenUrl(`https://applink.feishu.cn/client/chat/open?openChatId=${encodeURIComponent(binding.chatId)}`)
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--text)]"
                >
                  <ExternalLink size={11} />
                  {t(locale, "connectorsOpenGroup")}
                </RippleButton>
                <RippleButton
                  onClick={() => void unbind(binding)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--muted)] hover:text-[var(--bad)]"
                >
                  <Unplug size={11} />
                  {t(locale, "connectorsUnbind")}
                </RippleButton>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function MeegleDetail({
  locale,
  view,
  data,
  onCommand,
  onOpenUrl,
  onAgentSetup,
}: {
  locale: Locale;
  view: ConnectorView;
  data: ConnectorsData | null;
  onCommand: Command;
  onOpenUrl: (url: string) => void;
  onAgentSetup?: AgentSetup;
}) {
  const [host, setHost] = useState(view.config.host || "project.feishu.cn");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const onboarding = data?.onboarding?.connector === "meegle" ? data.onboarding : undefined;
  const resolveHost = () => {
    const normalized = normalizeMeegleHost(host);
    if (!normalized) {
      setError(t(locale, "connectorsErrHostInvalid"));
      return undefined;
    }
    return normalized;
  };
  const start = async () => {
    const targetHost = resolveHost();
    if (!targetHost) return;
    setError("");
    setBusy(true);
    try {
      setHost(targetHost);
      await onCommand("meegle.start", { host: targetHost });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const startAgentSetup = async () => {
    if (!onAgentSetup) return;
    const targetHost = resolveHost();
    if (!targetHost) return;
    setError("");
    setBusy(true);
    try {
      await onCommand("save", { id: view.id, config: { host: targetHost } });
      setHost(targetHost);
      onAgentSetup(view, builtinName(locale, view.id, view.name), { host: targetHost });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2.5">
      {view.configured ? (
        <div className="flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--panel-2)] px-2.5 py-2 text-[12px] text-[var(--text)]">
          <Check size={13} className="text-[var(--brass)]" />
          {t(locale, "connectorsDone")}
          <span className="truncate text-[var(--muted)]">· {view.config.host}</span>
        </div>
      ) : null}
      {onboarding && onboarding.step !== "done" && onboarding.step !== "cancelled" ? (
        <OnboardingBox locale={locale} status={onboarding} onOpenUrl={onOpenUrl} />
      ) : null}
      {onboarding?.step === "done" ? (
        <OnboardingBox locale={locale} status={onboarding} onOpenUrl={onOpenUrl} />
      ) : null}
      <p className="text-[11.5px] leading-relaxed text-[var(--muted)]">
        {t(locale, "connectorsMeegleHint")}
      </p>
      <label className="flex flex-col gap-1 text-[11px] text-[var(--muted)]">
        {t(locale, "connectorsMeegleHostLabel")}
        <input
          className={inputClass}
          value={host}
          onChange={(event) => setHost(event.target.value)}
          placeholder="project.feishu.cn"
          autoComplete="off"
        />
      </label>
      <div className="flex flex-col gap-1.5">
        <RippleButton
          variant="primary"
          disabled={busy}
          onClick={() => {
            if (onAgentSetup) {
              void startAgentSetup();
            } else {
              void start();
            }
          }}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--brass)] px-2.5 py-2 text-[12px] text-[var(--on-brass)] disabled:opacity-50"
        >
          {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Sparkles size={14} />}
          {t(locale, "connectorsAgentSetup")}
        </RippleButton>
        {onAgentSetup ? (
          <RippleButton
            disabled={busy}
            onClick={() => void start()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--line)] px-2.5 py-1.5 text-[11.5px] text-[var(--muted)] hover:text-[var(--text)] disabled:opacity-50"
          >
            {busy ? <LoaderCircle size={13} className="animate-spin" /> : <MeegleIcon size={13} />}
            {t(locale, "connectorsManualConnect")}
          </RippleButton>
        ) : null}
      </div>
      {error ? <p className="text-[11.5px] leading-relaxed text-[var(--bad)]">{error}</p> : null}
    </div>
  );
}

function TokenDetail({
  locale,
  view,
  onCommand,
  onAgentSetup,
}: {
  locale: Locale;
  view: ConnectorView;
  onCommand: Command;
  onAgentSetup?: AgentSetup;
}) {
  const [token, setToken] = useState("");
  const [baseUrl, setBaseUrl] = useState(
    view.id === "gitlab" && view.configured ? (view.config.baseUrl ?? "") : "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const tokenSaved = Boolean(view.credentialSet?.token);
  const save = async (enabled?: boolean) => {
    let normalizedBaseUrl: string | undefined;
    if (view.id === "gitlab") {
      normalizedBaseUrl = normalizeGitLabBaseUrl(baseUrl);
      if (!normalizedBaseUrl) {
        setError(t(locale, "connectorsErrBaseUrlInvalid"));
        return;
      }
    }
    if (!token.trim() && !tokenSaved) {
      setError(t(locale, "connectorsCredentialRequired"));
      return;
    }
    setError("");
    setSaved(false);
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        id: view.id,
        config: view.id === "gitlab" ? { baseUrl: normalizedBaseUrl } : {},
        secrets: token.trim() ? { token: token.trim() } : {},
      };
      if (enabled !== undefined) payload.enabled = enabled;
      await onCommand("save", payload);
      if (normalizedBaseUrl) setBaseUrl(normalizedBaseUrl);
      setToken("");
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const startAgentSetup = async () => {
    if (!onAgentSetup) return;
    if (view.id !== "gitlab") {
      onAgentSetup(view, builtinName(locale, view.id, view.name));
      return;
    }
    const normalized = normalizeGitLabBaseUrl(baseUrl);
    if (!normalized) {
      setError(t(locale, "connectorsErrBaseUrlInvalid"));
      return;
    }
    setError("");
    setSaved(false);
    setBusy(true);
    try {
      await onCommand("save", { id: view.id, config: { baseUrl: normalized } });
      setBaseUrl(normalized);
      onAgentSetup(view, builtinName(locale, view.id, view.name), { baseUrl: normalized });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2.5">
      {onAgentSetup ? (
        <RippleButton
          variant="primary"
          disabled={busy}
          onClick={() => void startAgentSetup()}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--brass)] px-2.5 py-2 text-[12px] text-[var(--on-brass)] disabled:opacity-50"
        >
          <Sparkles size={14} />
          {t(locale, "connectorsAgentSetup")}
        </RippleButton>
      ) : null}
      <p className="text-[11.5px] leading-relaxed text-[var(--muted)]">
        {builtinDescription(locale, view.id, view.description)}
      </p>
      {view.id === "gitlab" ? (
        <label className="flex flex-col gap-1 text-[11px] text-[var(--muted)]">
          {t(locale, "connectorsBaseUrlLabel")}
          <input
            className={inputClass}
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder="https://gitlab.com"
            autoComplete="off"
          />
        </label>
      ) : null}
      <label className="flex flex-col gap-1 text-[11px] text-[var(--muted)]">
        {t(locale, "connectorsTokenLabel")}
        <input
          className={inputClass}
          type="password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder={tokenSaved ? t(locale, "connectorsSecretPlaceholder") : t(locale, "connectorsTokenLabel")}
          autoComplete="off"
        />
      </label>
      {tokenSaved ? (
        <p className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
          <KeyRound size={12} />
          {t(locale, "connectorsSecretSaved")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        <RippleButton
          variant="primary"
          disabled={busy}
          onClick={() => void save(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--brass)] px-2.5 py-2 text-[12px] text-[var(--on-brass)] disabled:opacity-50"
        >
          {busy ? <LoaderCircle size={13} className="animate-spin" /> : null}
          {view.enabled ? t(locale, "connectorsSave") : t(locale, "connectorsConnect")}
        </RippleButton>
        {view.enabled ? (
          <RippleButton
            disabled={busy}
            onClick={() => void save(false)}
            className="rounded-lg border border-[var(--line)] px-2.5 py-2 text-[12px] text-[var(--text)]"
          >
            {t(locale, "connectorsDisabledLabel")}
          </RippleButton>
        ) : null}
      </div>
      {saved ? (
        <p className="flex items-center gap-1.5 text-[11.5px] text-[var(--brass)]">
          <Check size={12} />
          {t(locale, "connectorsDone")}
        </p>
      ) : null}
      {error ? <p className="text-[11.5px] leading-relaxed text-[var(--bad)]">{error}</p> : null}
    </div>
  );
}

function CustomConnectorModal({
  locale,
  view,
  onClose,
  onCommand,
}: {
  locale: Locale;
  view?: ConnectorView;
  onClose: () => void;
  onCommand: Command;
}) {
  const [name, setName] = useState(view?.name ?? "");
  const [description, setDescription] = useState(view?.description ?? "");
  const [instructions, setInstructions] = useState(view?.instructions ?? "");
  const [rows, setRows] = useState<CredentialRow[]>(() =>
    (view?.credentialKeys ?? []).map((key) => ({
      key,
      value: "",
      existing: Boolean(view?.credentialSet?.[key]),
    })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = view ? t(locale, "connectorsEdit") : t(locale, "connectorsAddCustom");

  const save = async () => {
    if (!name.trim()) {
      setError(t(locale, "connectorsCustomNameRequired"));
      return;
    }
    if (!instructions.trim()) {
      setError(t(locale, "connectorsInstructionsRequired"));
      return;
    }
    const credentialKeys = rows.map((row) => row.key.trim()).filter(Boolean);
    const secrets: Record<string, string> = {};
    const removedKeys = (view?.credentialKeys ?? []).filter((key) => !credentialKeys.includes(key));
    const clearSecrets: string[] = [...removedKeys];
    for (const row of rows) {
      const key = row.key.trim();
      if (!key) continue;
      if (row.value.trim()) secrets[key] = row.value.trim();
    }
    if (view?.enabled) {
      for (const key of credentialKeys) {
        const row = rows.find((item) => item.key.trim() === key);
        if (!row?.value.trim() && !row?.existing) {
          setError(t(locale, "connectorsCredentialRequired"));
          return;
        }
      }
    }
    setError("");
    setBusy(true);
    try {
      await onCommand("save", {
        id: view?.id,
        custom: {
          name: name.trim(),
          description: description.trim(),
          instructions: instructions.trim(),
          credentialKeys,
          secrets,
          clearSecrets,
        },
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell locale={locale} title={title} onClose={onClose}>
      <div className="flex min-h-0 flex-col gap-2.5 overflow-y-auto p-3">
        <label className="flex flex-col gap-1 text-[11px] text-[var(--muted)]">
          {t(locale, "connectorsCustomName")}
          <input
            className={inputClass}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t(locale, "connectorsCustomName")}
            autoComplete="off"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[var(--muted)]">
          {t(locale, "connectorsCustomDescription")}
          <input
            className={inputClass}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t(locale, "connectorsCustomDescription")}
            autoComplete="off"
          />
        </label>
        <div className="flex flex-col gap-1 text-[11px] text-[var(--muted)]">
          <span>{t(locale, "connectorsCustomInstructions")}</span>
          <FullscreenTextarea
            locale={locale}
            title={name.trim() || t(locale, "connectorsCustomInstructions")}
            value={instructions}
            onChange={setInstructions}
            placeholder={t(locale, "connectorsCustomInstructionsHint")}
            minHeightClass="min-h-[132px]"
            fullscreenHint="page"
          />
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-[var(--muted)]">{t(locale, "connectorsCredentialKeys")}</span>
          <RippleButton
            onClick={() => setRows((current) => [...current, { key: "", value: "", existing: false }])}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-[var(--brass)]"
          >
            <Plus size={11} />
            {t(locale, "connectorsAddCredential")}
          </RippleButton>
        </div>
        {rows.map((row, index) => (
          <div key={index} className="flex items-start gap-1.5">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <input
                className={inputClass}
                value={row.key}
                onChange={(event) =>
                  setRows((current) =>
                    current.map((item, idx) => (idx === index ? { ...item, key: event.target.value } : item)),
                  )
                }
                placeholder={t(locale, "connectorsCredentialKey")}
                autoComplete="off"
              />
              <input
                className={inputClass}
                type="password"
                value={row.value}
                onChange={(event) =>
                  setRows((current) =>
                    current.map((item, idx) => (idx === index ? { ...item, value: event.target.value } : item)),
                  )
                }
                placeholder={
                  row.existing ? t(locale, "connectorsSecretPlaceholder") : t(locale, "connectorsCredentialValue")
                }
                autoComplete="off"
              />
            </div>
            <IconButton
              label={t(locale, "connectorsRemove")}
              onClick={() => setRows((current) => current.filter((_, idx) => idx !== index))}
              className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--bad)]"
            >
              <Trash2 size={13} />
            </IconButton>
          </div>
        ))}
        {error ? <p className="text-[11.5px] leading-relaxed text-[var(--bad)]">{error}</p> : null}
        <div className="flex justify-end gap-1.5 pt-1">
          <RippleButton
            onClick={onClose}
            className="rounded-lg border border-[var(--line)] px-2.5 py-1.5 text-[12px] text-[var(--text)]"
          >
            {t(locale, "connectorsCancel")}
          </RippleButton>
          <RippleButton
            variant="primary"
            disabled={busy}
            onClick={() => void save()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--brass)] px-2.5 py-1.5 text-[12px] text-[var(--on-brass)] disabled:opacity-50"
          >
            {busy ? <LoaderCircle size={13} className="animate-spin" /> : null}
            {busy ? t(locale, "connectorsSaving") : t(locale, "connectorsSave")}
          </RippleButton>
        </div>
      </div>
    </ModalShell>
  );
}
