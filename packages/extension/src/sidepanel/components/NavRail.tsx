import type { ComponentType } from "react";
import { ArrowRightToLine, PictureInPicture2 } from "lucide-react";
import type { Locale, MessageKey } from "../i18n";
import { t } from "../i18n";
import type { MainTab } from "../persist";
import { FeishuIcon } from "./brand-icons";
import { IconButton } from "./IconButton";
import {
  AgentNavIcon,
  ConnectorsNavIcon,
  CronsNavIcon,
  QuicksNavIcon,
  SessionsNavIcon,
  SettingsNavIcon,
  type NavIconProps,
} from "./nav-icons";

const ITEMS: Array<{ id: MainTab; label: MessageKey; icon: ComponentType<NavIconProps> }> = [
  { id: "sessions", label: "drawerTabSessions", icon: SessionsNavIcon },
  { id: "crons", label: "navCrons", icon: CronsNavIcon },
  { id: "quicks", label: "navQuicks", icon: QuicksNavIcon },
  { id: "connectors", label: "navConnectors", icon: ConnectorsNavIcon },
  { id: "agent", label: "navAgent", icon: AgentNavIcon },
  { id: "settings", label: "drawerTabSettings", icon: SettingsNavIcon },
];

export function NavRail({
  locale,
  activeTab,
  updateAvailable,
  cronsUnseen,
  sessionsUnseen,
  detached,
  onSelect,
  onToggleDetached,
  showFeishuGroups,
}: {
  locale: Locale;
  activeTab: MainTab;
  updateAvailable?: boolean;
  cronsUnseen?: boolean;
  sessionsUnseen?: boolean;
  detached?: boolean;
  showFeishuGroups?: boolean;
  onSelect: (tab: MainTab) => void;
  onToggleDetached?: () => void;
}) {
  const label = (key: MessageKey) => t(locale, key);
  return (
    <nav
      aria-label="OpenSider"
      className="relative flex h-full w-11 shrink-0 flex-col items-center justify-center gap-1 bg-[var(--surface)] py-2.5"
    >
      {onToggleDetached ? (
        <div className="absolute inset-x-0 top-0 flex h-12 items-center justify-center">
          <IconButton
            label={detached ? label("dockToSidebar") : label("openInWindow")}
            side="left"
            aria-pressed={detached === true}
            onClick={() => onToggleDetached()}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text)] hover:bg-[var(--hover)]"
          >
            {detached ? <ArrowRightToLine size={14} /> : <PictureInPicture2 size={14} />}
          </IconButton>
        </div>
      ) : null}
      {ITEMS.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        const settingsUpdate = item.id === "settings" && updateAvailable;
        const showDot =
          settingsUpdate ||
          (item.id === "crons" && cronsUnseen) ||
          (item.id === "sessions" && sessionsUnseen);
        const name = label(item.label);
        return (
          <IconButton
            key={item.id}
            label={settingsUpdate ? `${name} · ${label("updateDialogTitle")}` : name}
            tooltip={settingsUpdate ? label("updateDialogTitle") : undefined}
            side="left"
            aria-current={active ? "page" : undefined}
            onClick={() => onSelect(item.id)}
            className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
              active ? "bg-[var(--hover-strong)] text-[var(--brass)]" : "text-[var(--muted)]"
            }`}
          >
            <Icon size={28} className="shrink-0" />
            {showDot ? (
              <span
                aria-hidden
                data-nav-dot={item.id}
                className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[var(--brass)] ring-2 ring-[var(--surface)]"
              />
            ) : null}
          </IconButton>
        );
      })}
      {showFeishuGroups ? (
        <>
          <div aria-hidden className="my-1 h-px w-6 shrink-0 bg-[var(--line)]" />
          <IconButton
            label={label("connectorsGroups")}
            side="left"
            aria-current={activeTab === "feishuGroups" ? "page" : undefined}
            onClick={() => onSelect("feishuGroups")}
            className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
              activeTab === "feishuGroups" ? "bg-[var(--hover-strong)]" : ""
            }`}
          >
            <FeishuIcon size={18} className="shrink-0" />
          </IconButton>
        </>
      ) : null}
    </nav>
  );
}
