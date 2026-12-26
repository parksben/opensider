import type { SystemPermission, SystemPermissionsReport } from "@shared";
import { Monitor, Moon, RefreshCw, Sun, Trash2, type LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Locale, MessageKey } from "../i18n";
import { t } from "../i18n";
import type { ThemePreference } from "../theme";
import { releaseCheckLabelKey, type ReleaseCheckState } from "../version";
import { RippleButton } from "./RippleButton";
import { OverlayScrollArea } from "./OverlayScrollbar";
import { SystemPermissionsPanel } from "./SystemPermissionsPanel";

export function SettingsPage({
  locale,
  theme,
  onTheme,
  onLocale,
  versions,
  checkState,
  onCheckUpdate,
  onShowUninstall,
  systemPermissions,
  permissionsLoading,
  permissionsConnecting,
  onRefreshPermissions,
  onOpenPermissions,
}: {
  locale: Locale;
  theme: ThemePreference;
  onTheme: (theme: ThemePreference) => void;
  onLocale: (locale: Locale) => void;
  versions: { extension: string; bridge?: string; latest?: string };
  checkState: ReleaseCheckState;
  onCheckUpdate: () => void;
  onShowUninstall: () => void;
  systemPermissions?: SystemPermissionsReport;
  permissionsLoading: boolean;
  permissionsConnecting: boolean;
  onRefreshPermissions: (options?: { silent?: boolean }) => void;
  onOpenPermissions: (capabilities?: SystemPermission[]) => void;
}) {
  const label = (key: MessageKey) => t(locale, key);
  const scrollRef = useRef<HTMLDivElement>(null);
  const refreshRef = useRef(onRefreshPermissions);
  refreshRef.current = onRefreshPermissions;
  const hasPending = !systemPermissions ||
    systemPermissions.rows.some((row) => row.status === "needs_action" || row.status === "unknown");

  useEffect(() => {
    refreshRef.current();
  }, [locale]);

  useEffect(() => {
    const refreshOnReturn = () => {
      if (document.hidden) return;
      refreshRef.current({ silent: true });
    };
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => {
      window.removeEventListener("focus", refreshOnReturn);
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
  }, []);

  useEffect(() => {
    if (!hasPending) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      refreshRef.current({ silent: true });
    }, 1200);
    return () => window.clearInterval(timer);
  }, [hasPending]);

  const unknown = label("versionUnknown");
  const feedback = checkState === "current" || checkState === "failed";
  const actionClass =
    "flex h-8 min-w-0 items-center justify-center gap-1.5 rounded-md border border-[var(--line)] bg-[color-mix(in_oklab,var(--panel-2)_45%,transparent)] px-2.5 text-[12px] text-[var(--text)] transition-colors hover:border-[color-mix(in_oklab,var(--brass)_40%,var(--line))] hover:bg-[var(--hover)]";

  return (
    <OverlayScrollArea scrollerRef={scrollRef} wrapperClassName="min-h-0 flex-1">
      <div className="mx-auto flex w-full max-w-[38rem] flex-col gap-3 px-3.5 py-4">
        <section className="flex flex-col gap-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3.5 py-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] text-[var(--muted)]">{label("settingTheme")}</span>
            <SegmentedControl
              label={label("settingTheme")}
              value={theme}
              options={[
                { id: "light", name: label("themeLight"), icon: Sun },
                { id: "dark", name: label("themeDark"), icon: Moon },
                { id: "system", name: label("themeSystem"), icon: Monitor },
              ]}
              onChange={onTheme}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] text-[var(--muted)]">{label("settingLanguage")}</span>
            <SegmentedControl
              label={label("settingLanguage")}
              value={locale}
              options={[
                { id: "zh", name: "简体中文" },
                { id: "en", name: "English" },
              ]}
              onChange={onLocale}
            />
          </div>
        </section>

        <SystemPermissionsPanel
          locale={locale}
          report={systemPermissions}
          loading={permissionsLoading}
          connecting={permissionsConnecting}
          onRefresh={() => onRefreshPermissions()}
          onOpen={onOpenPermissions}
        />

        <section className="flex flex-col gap-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3.5 py-3">
          <span className="text-[12px] text-[var(--muted)]">{label("settingVersions")}</span>
          <div className="flex flex-col gap-1.5">
            <VersionRow name={label("versionExtension")} value={versions.extension || unknown} />
            <VersionRow name={label("versionBridge")} value={versions.bridge || unknown} />
            <VersionRow name={label("versionLatest")} value={versions.latest || unknown} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <RippleButton onClick={onCheckUpdate} className={actionClass}>
              <RefreshCw size={13} className={`shrink-0 ${checkState === "checking" ? "animate-spin" : ""}`} />
              <span
                className={`min-w-0 truncate ${
                  feedback ? (checkState === "failed" ? "text-[var(--bad)]" : "text-[var(--ok)]") : ""
                }`}
              >
                {label(releaseCheckLabelKey(checkState))}
              </span>
            </RippleButton>
            <RippleButton onClick={onShowUninstall} className={`${actionClass} hover:text-[var(--bad)]`}>
              <Trash2 size={13} className="shrink-0 text-[var(--bad)]" />
              <span className="min-w-0 truncate">{label("uninstallAction")}</span>
            </RippleButton>
          </div>
        </section>
      </div>
    </OverlayScrollArea>
  );
}

function VersionRow({ name, value }: { name: string; value: string }) {
  return (
    <span className="flex items-center gap-2 text-[12px]">
      <span className="shrink-0 text-[var(--muted)]">{name}</span>
      <span className="min-w-0 flex-1 truncate text-right text-[var(--text)]">{value}</span>
    </span>
  );
}

function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ id: T; name: string; icon?: LucideIcon }>;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex w-full gap-1 rounded-lg bg-[color-mix(in_oklab,var(--panel-2)_70%,transparent)] p-1"
    >
      {options.map((option) => {
        const active = option.id === value;
        const Icon = option.icon;
        return (
          <RippleButton
            key={option.id}
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.id)}
            className={`flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-1.5 text-[12px] ${
              active
                ? "bg-[var(--panel)] text-[var(--text)] shadow-[0_1px_4px_rgb(0_0_0/0.14)]"
                : "text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            {Icon ? <Icon size={13} className="shrink-0" /> : null}
            <span className="min-w-0 truncate">{option.name}</span>
          </RippleButton>
        );
      })}
    </div>
  );
}
