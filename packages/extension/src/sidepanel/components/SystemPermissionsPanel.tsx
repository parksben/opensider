import type {
  SystemPermission,
  SystemPermissionsReport,
  SystemPermissionStatus,
} from "@shared";
import {
  Accessibility,
  ExternalLink,
  Mic,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import type { Locale } from "../i18n";
import { t, type MessageKey } from "../i18n";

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
    "inline-flex h-7 max-w-[55%] shrink-0 items-center justify-center gap-1 rounded-md border px-2 text-[11px] font-medium disabled:cursor-default";
  if (isActionable(status)) {
    return `${base} border-[color-mix(in_oklab,var(--brass)_38%,var(--line))] bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel))] text-[var(--brass)] hover:border-[var(--brass)] hover:bg-[color-mix(in_oklab,var(--brass)_16%,var(--panel))]`;
  }
  if (status === "granted") {
    return `${base} border-[color-mix(in_oklab,var(--ok)_35%,var(--line))] bg-[color-mix(in_oklab,var(--ok)_9%,var(--panel))] text-[var(--ok)]`;
  }
  if (status === "unsupported") {
    return `${base} border-[var(--line)] bg-[color-mix(in_oklab,var(--panel-2)_55%,transparent)] text-[var(--bad)]`;
  }
  return `${base} border-[var(--line)] bg-[color-mix(in_oklab,var(--panel-2)_55%,transparent)] text-[var(--muted)]`;
}

export function SystemPermissionsPanel({
  locale,
  report,
  loading,
  onRefresh,
  onOpen,
}: {
  locale: Locale;
  report?: SystemPermissionsReport;
  loading: boolean;
  onRefresh: () => void;
  onOpen: (capabilities?: SystemPermission[]) => void;
}) {
  const label = (key: MessageKey) => t(locale, key);
  return (
    <section className="flex flex-col gap-1.5 rounded-md border border-[var(--line)] bg-[color-mix(in_oklab,var(--panel-2)_60%,transparent)] px-2.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text)]">
          <ShieldCheck size={13} className="shrink-0 text-[var(--brass)]" />
          <span>{label("systemPermissions")}</span>
        </div>
        <button
          type="button"
          onClick={() => onRefresh()}
          disabled={loading}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[var(--line)] px-2 text-[11px] text-[var(--text)] hover:border-[var(--brass)] hover:bg-[var(--hover)] hover:text-[var(--brass)] disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? "animate-spin" : undefined} />
          <span>{label("permissionsRefresh")}</span>
        </button>
      </div>
      {report ? (
        <>
          {report.rows.map((row) => {
            const Icon = CAPABILITY_ICON[row.capability] ?? ShieldCheck;
            const actionable = isActionable(row.status);
            const actionLabel = label(STATUS_LABEL[row.status]);
            const capabilityLabel = label(CAPABILITY_LABEL[row.capability]);
            return (
              <div key={row.capability} className="flex flex-col gap-0.5">
                <div className="flex items-center gap-1.5">
                  <Icon size={12} className="shrink-0 text-[var(--muted)]" />
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text)]">
                    {capabilityLabel}
                  </span>
                  <button
                    type="button"
                    disabled={!actionable}
                    aria-label={`${capabilityLabel}: ${actionLabel}`}
                    title={actionLabel}
                    onClick={() => {
                      if (actionable) onOpen([row.capability]);
                    }}
                    className={actionButtonClass(row.status)}
                  >
                    <span className="truncate">{actionLabel}</span>
                    {actionable ? <ExternalLink size={11} className="shrink-0" /> : null}
                  </button>
                </div>
                {row.detail ? (
                  <p className="m-0 pl-[18px] text-[10.5px] leading-snug text-[var(--muted)]">
                    {row.detail}
                  </p>
                ) : null}
              </div>
            );
          })}
          {report.note ? (
            <p className="m-0 text-[10.5px] leading-snug text-[var(--muted)]">{report.note}</p>
          ) : null}
          {report.error ? (
            <p className="m-0 text-[10.5px] leading-snug text-[var(--bad)]">{report.error}</p>
          ) : null}
          {report.platform === "darwin" ? (
            <button
              type="button"
              onClick={() => onOpen()}
              disabled={loading}
              className="mt-0.5 flex h-8 items-center justify-center gap-1.5 rounded-md border border-[var(--line)] px-2 text-[11px] text-[var(--text)] hover:border-[var(--brass)] hover:bg-[var(--hover)] hover:text-[var(--brass)] disabled:opacity-50"
            >
              <ShieldCheck size={12} />
              {label("permissionsOpenHelper")}
            </button>
          ) : null}
          {loading ? (
            <p className="m-0 text-[10.5px] text-[var(--muted)]">{label("permissionsLoading")}</p>
          ) : null}
        </>
      ) : (
        <p className="m-0 text-[10.5px] leading-snug text-[var(--muted)]">
          {loading ? label("permissionsLoading") : label("permissionsUnavailable")}
        </p>
      )}
    </section>
  );
}
