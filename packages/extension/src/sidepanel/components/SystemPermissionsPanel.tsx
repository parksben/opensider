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

function statusClass(status: SystemPermissionStatus): string {
  if (status === "granted") return "text-[var(--ok)]";
  if (status === "needs_action") return "text-[var(--warn)]";
  if (status === "unsupported") return "text-[var(--bad)]";
  return "text-[var(--muted)]";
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
          onClick={onRefresh}
          disabled={loading}
          aria-label={label("permissionsRefresh")}
          title={label("permissionsRefresh")}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--muted)] hover:text-[var(--text)] disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? "animate-spin" : undefined} />
        </button>
      </div>
      {report ? (
        <>
          {report.rows.map((row) => {
            const Icon = CAPABILITY_ICON[row.capability] ?? ShieldCheck;
            return (
              <div key={row.capability} className="flex flex-col gap-0.5">
                <div className="flex items-center gap-1.5">
                  <Icon size={12} className="shrink-0 text-[var(--muted)]" />
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text)]">
                    {label(CAPABILITY_LABEL[row.capability])}
                  </span>
                  <span className={`shrink-0 text-[10.5px] ${statusClass(row.status)}`}>
                    {label(STATUS_LABEL[row.status])}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpen([row.capability])}
                    aria-label={label("permissionsOpenSettings")}
                    title={label("permissionsOpenSettings")}
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--muted)] hover:text-[var(--text)]"
                  >
                    <ExternalLink size={11} />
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
              className="mt-0.5 flex items-center justify-center gap-1 rounded border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--text)] hover:border-[var(--brass)] hover:text-[var(--brass)] disabled:opacity-50"
            >
              <ShieldCheck size={11} />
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
