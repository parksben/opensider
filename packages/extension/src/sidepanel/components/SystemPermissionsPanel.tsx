import type {
  SystemPermission,
  SystemPermissionsReport,
  SystemPermissionStatus,
} from "@shared";
import {
  Accessibility,
  Mic,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import type { Locale } from "../i18n";
import { t, type MessageKey } from "../i18n";
import { COMPOSER_ICON_PX } from "../layout";
import { IconButton } from "./IconButton";
import { RippleButton } from "./RippleButton";

const CAPABILITY_ICON: Record<SystemPermission, LucideIcon> = {
  microphone: Mic,
  screen: Monitor,
  accessibility: Accessibility,
  automation: Workflow,
};

const CAPABILITY_LABEL: Record<SystemPermission, MessageKey> = {
  microphone: "permissionMicrophone",
  screen: "permissionScreen",
  accessibility: "permissionAccessibility",
  automation: "permissionAutomation",
};

const STATUS_LABEL: Record<SystemPermissionStatus, MessageKey> = {
  granted: "permissionStatusGranted",
  needs_action: "permissionStatusNeedsAction",
  not_required: "permissionStatusNotRequired",
  unknown: "permissionStatusUnknown",
  unsupported: "permissionStatusUnsupported",
};

function isActionable(status: SystemPermissionStatus): boolean {
  return status === "needs_action" || status === "unknown";
}

function actionButtonClass(status: SystemPermissionStatus): string {
  const base =
    "inline-flex h-7 max-w-[55%] shrink-0 items-center justify-center rounded-md px-4 text-[11.5px] font-medium transition-colors disabled:cursor-default";
  if (isActionable(status)) {
    return `${base} bg-[var(--brass)] text-[var(--on-brass)]`;
  }
  if (status === "granted") {
    return `${base} bg-[var(--ok)] text-[var(--on-brass)]`;
  }
  if (status === "unsupported") {
    return `${base} bg-[var(--bad)] text-[var(--on-brass)]`;
  }
  return `${base} bg-[var(--panel-2)] text-[var(--muted)]`;
}

export function SystemPermissionsPanel({
  locale,
  report,
  loading,
  connecting,
  onRefresh,
  onOpen,
}: {
  locale: Locale;
  report?: SystemPermissionsReport;
  loading: boolean;
  connecting: boolean;
  onRefresh: () => void;
  onOpen: (capabilities?: SystemPermission[]) => void;
}) {
  const label = (key: MessageKey) => t(locale, key);
  const busy = loading || connecting;
  const secondaryButtonClass =
    "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[var(--line)] bg-[color-mix(in_oklab,var(--panel-2)_45%,transparent)] px-2.5 text-[12px] text-[var(--text)] transition-colors hover:border-[color-mix(in_oklab,var(--brass)_40%,var(--line))] hover:bg-[var(--hover)] disabled:cursor-default disabled:opacity-50";
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3.5 py-3">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[12px] text-[var(--muted)]">
          <ShieldCheck size={13} className="shrink-0 text-[var(--brass)]" />
          <span>{label("systemPermissions")}</span>
        </div>
        <IconButton
          side="top"
          label={label("permissionsRefresh")}
          onClick={() => onRefresh()}
          disabled={busy}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-30 disabled:hover:bg-transparent"
        >
          <RefreshCw size={COMPOSER_ICON_PX} className={busy ? "animate-spin" : undefined} />
        </IconButton>
      </div>
      {connecting ? (
        <p className="m-0 text-[11px] leading-relaxed text-[var(--muted)]">
          {label("permissionsLoading")}
        </p>
      ) : report ? (
        <div className="flex flex-col gap-3">
          {report.rows.map((row) => {
            const Icon = CAPABILITY_ICON[row.capability] ?? ShieldCheck;
            const actionable = isActionable(row.status);
            const actionLabel = label(STATUS_LABEL[row.status]);
            const capabilityLabel = label(CAPABILITY_LABEL[row.capability]);
            return (
              <div key={row.capability} className="flex items-center gap-1.5">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-center gap-1.5">
                    <Icon size={13} className="shrink-0 text-[var(--muted)]" />
                    <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--text)]">
                      {capabilityLabel}
                    </span>
                  </div>
                  {row.detail ? (
                    <p className="m-0 pl-[19px] text-[11px] leading-snug text-[var(--muted)]">
                      {row.detail}
                    </p>
                  ) : null}
                </div>
                <RippleButton
                  disabled={!actionable}
                  aria-label={`${capabilityLabel}: ${actionLabel}`}
                  title={actionLabel}
                  variant={actionable ? "primary" : "ghost"}
                  hoverBg={false}
                  onClick={() => {
                    if (actionable) onOpen([row.capability]);
                  }}
                  className={actionButtonClass(row.status)}
                >
                  <span className="min-w-0 truncate">{actionLabel}</span>
                </RippleButton>
              </div>
            );
          })}
          {report.note ? (
            <p className="m-0 mt-0.5 border-t border-[var(--line)] pt-2.5 text-[11px] leading-relaxed text-[var(--muted)]">
              {report.note}
            </p>
          ) : null}
          {report.error ? (
            <p className="m-0 text-[11px] leading-relaxed text-[var(--bad)]">{report.error}</p>
          ) : null}
          {report.platform === "darwin" ? (
            <RippleButton
              onClick={() => onOpen()}
              disabled={busy}
              className={`${secondaryButtonClass} w-full`}
            >
              <ShieldCheck size={13} />
              {label("permissionsOpenHelper")}
            </RippleButton>
          ) : null}
        </div>
      ) : (
        <p className="m-0 text-[11px] leading-relaxed text-[var(--muted)]">
          {loading ? label("permissionsLoading") : label("permissionsUnavailable")}
        </p>
      )}
    </section>
  );
}
