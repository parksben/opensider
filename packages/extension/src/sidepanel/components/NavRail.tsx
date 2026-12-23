import { Bot, MessageSquare, Settings, type LucideIcon } from "lucide-react";
import type { Locale, MessageKey } from "../i18n";
import { t } from "../i18n";
import type { MainTab } from "../persist";
import { IconButton } from "./IconButton";

const ITEMS: Array<{ id: MainTab; label: MessageKey; icon: LucideIcon }> = [
  { id: "sessions", label: "drawerTabSessions", icon: MessageSquare },
  { id: "agent", label: "navAgent", icon: Bot },
  { id: "settings", label: "drawerTabSettings", icon: Settings },
];

export function NavRail({
  locale,
  activeTab,
  updateAvailable,
  onSelect,
}: {
  locale: Locale;
  activeTab: MainTab;
  updateAvailable?: boolean;
  onSelect: (tab: MainTab) => void;
}) {
  const label = (key: MessageKey) => t(locale, key);
  return (
    <nav
      aria-label="OpenSider"
      className="flex h-full w-11 shrink-0 flex-col items-center gap-1 border-r border-[var(--line)] bg-[color-mix(in_oklab,var(--panel)_72%,var(--ink))] py-2.5"
    >
      {ITEMS.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        const settingsUpdate = item.id === "settings" && updateAvailable;
        const name = label(item.label);
        return (
          <IconButton
            key={item.id}
            label={settingsUpdate ? `${name} · ${label("updateDialogTitle")}` : name}
            tooltip={settingsUpdate ? label("updateDialogTitle") : undefined}
            aria-current={active ? "page" : undefined}
            onClick={() => onSelect(item.id)}
            className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
              active ? "bg-[var(--hover-strong)] text-[var(--text)]" : "text-[var(--muted)]"
            }`}
          >
            <Icon size={18} className="shrink-0" />
            {active ? (
              <span
                aria-hidden
                className="absolute left-0 top-1/2 h-5 w-[2px] -translate-y-1/2 rounded-r-full bg-[var(--brass)]"
              />
            ) : null}
            {settingsUpdate ? (
              <span
                aria-hidden
                className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[var(--brass)] ring-2 ring-[var(--panel)]"
              />
            ) : null}
          </IconButton>
        );
      })}
    </nav>
  );
}
