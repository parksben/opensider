import type { FeishuBinding } from "@shared";
import { ExternalLink, LoaderCircle, RefreshCw, Search, Trash2, Users } from "lucide-react";
import { useRef, useState } from "react";
import { automationText } from "../automation-copy";
import { nextFrozenBindingOrder, orderBindingsByChatIds } from "../feishu-groups-order";
import type { Locale } from "../i18n";
import { t } from "../i18n";
import type { ConnectorsData } from "./ConnectorsPage";
import { ConfirmPopover } from "./ConfirmPopover";
import { IconButton } from "./IconButton";
import { OverlayScrollArea } from "./OverlayScrollbar";
import { RippleButton } from "./RippleButton";

type Command = (command: string, payload?: Record<string, unknown>) => Promise<unknown>;

export function FeishuGroupsPage({
  locale,
  data,
  hostReady,
  onCommand,
  onOpenUrl,
}: {
  locale: Locale;
  data: ConnectorsData | null;
  hostReady: boolean;
  onCommand: Command;
  onOpenUrl: (url: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDissolve, setConfirmDissolve] = useState<FeishuBinding>();
  const [dissolving, setDissolving] = useState("");
  const dissolveAnchorRef = useRef<HTMLElement | null>(null);
  const bindings = data?.feishu.bindings ?? [];
  const frozenOrderRef = useRef<string[] | null>(null);
  if (frozenOrderRef.current === null && data) {
    frozenOrderRef.current = nextFrozenBindingOrder(null, bindings, data.journals);
  } else if (frozenOrderRef.current) {
    const next = nextFrozenBindingOrder(frozenOrderRef.current, bindings, data?.journals);
    if (next !== frozenOrderRef.current) frozenOrderRef.current = next;
  }
  const orderedBindings = orderBindingsByChatIds(bindings, frozenOrderRef.current ?? []);
  const automationCopy = automationText(locale);
  const needle = filter.trim().toLowerCase();
  const visibleBindings = orderedBindings.filter((binding) => {
    if (!needle) return true;
    return `${binding.name || ""}\n${binding.chatId}`.toLowerCase().includes(needle);
  });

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

  const dissolve = async (binding: FeishuBinding) => {
    setError("");
    setDissolving(binding.chatId);
    try {
      await onCommand("feishu.dissolve", { chatId: binding.chatId, sessionId: binding.sessionId });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDissolving("");
    }
  };

  return (
    <>
      <div className="shrink-0 px-3.5 pb-2.5 pt-4" data-feishu-groups-toolbar>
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
                className="h-9 w-full rounded-lg cs-edge  bg-[var(--panel-2)] pl-8 pr-2.5 text-[12px] text-[var(--text)] outline-none transition-colors placeholder:text-[var(--muted)] focus:[--cs-edge-color:var(--brass)]"
              />
            </div>
            <IconButton
              label={t(locale, "connectorsReconnect")}
              disabled={busy}
              onClick={() => void refreshGroups()}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg cs-edge  bg-[var(--panel)] text-[var(--muted)] transition-colors hover:bg-[var(--hover)] active:bg-[var(--hover-strong)] hover:text-[var(--text)] disabled:opacity-50"
            >
              {busy ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            </IconButton>
          </div>
        </div>
      </div>
      <OverlayScrollArea wrapperClassName="min-h-0 min-w-0 flex-1">
        <div className="mx-auto flex w-full max-w-[38rem] flex-col gap-2.5 px-3.5 pb-4">
          {error ? (
            <p className="m-0 rounded-lg cs-edge [--cs-edge-color:color-mix(in_oklab,var(--bad)_40%,transparent)] bg-[var(--bad)]/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--bad)]">
              {error}
            </p>
          ) : null}
          {!data ? (
            <div className="flex items-center gap-2 rounded-xl cs-edge  bg-[var(--panel)] px-3 py-4 text-[12px] text-[var(--muted)]">
              <LoaderCircle size={14} className="animate-spin" />
              {hostReady ? t(locale, "connectorsVerifying") : t(locale, "connectorsDaemonNotRunning")}
            </div>
          ) : visibleBindings.length === 0 ? (
            <p className="m-0 px-4 py-8 text-center text-[11.5px] text-[var(--muted)]">
              {needle ? automationCopy.notFound : t(locale, "connectorsNoGroups")}
            </p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {visibleBindings.map((binding) => (
                <div
                  key={binding.chatId}
                  data-feishu-group-card={binding.chatId}
                  className="flex flex-col gap-2.5 rounded-xl cs-edge  bg-[var(--panel)] px-3.5 py-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-[13px] font-medium text-[var(--text)]">
                      {binding.name || binding.chatId}
                    </span>
                    <span className="flex shrink-0 items-center gap-1 text-[10.5px] text-[var(--muted)]">
                      <Users size={11} aria-hidden className="shrink-0" />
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
                      className="inline-flex items-center gap-1 rounded-lg cs-edge  px-2 py-1 text-[11px] text-[var(--text)]"
                    >
                      <ExternalLink size={11} />
                      {t(locale, "connectorsOpenGroup")}
                    </RippleButton>
                    {binding.canDissolve ? (
                      <RippleButton
                        disabled={Boolean(dissolving)}
                        aria-haspopup="dialog"
                        aria-expanded={confirmDissolve?.chatId === binding.chatId}
                        onClick={(event) => {
                          dissolveAnchorRef.current = event.currentTarget;
                          setConfirmDissolve(binding);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg cs-edge  px-2 py-1 text-[11px] text-[var(--muted)] hover:text-[var(--bad)] disabled:cursor-default disabled:opacity-50"
                      >
                        {dissolving === binding.chatId ? (
                          <LoaderCircle size={11} className="animate-spin" />
                        ) : (
                          <Trash2 size={11} />
                        )}
                        {t(locale, "connectorsDissolveGroup")}
                      </RippleButton>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </OverlayScrollArea>
      <ConfirmPopover
        open={Boolean(confirmDissolve)}
        title={t(locale, "connectorsDissolveConfirmTitle")}
        description={
          confirmDissolve ? (
            <>
              <p className="truncate" title={confirmDissolve.name || confirmDissolve.chatId}>
                {confirmDissolve.name || confirmDissolve.chatId}
              </p>
              <p className="mt-0.5">{t(locale, "connectorsDissolveConfirmDetail")}</p>
            </>
          ) : null
        }
        confirmLabel={t(locale, "connectorsDissolveGroup")}
        cancelLabel={t(locale, "connectorsCancel")}
        ignoreRef={dissolveAnchorRef}
        getAnchorRect={() => dissolveAnchorRef.current?.getBoundingClientRect()}
        onCancel={() => setConfirmDissolve(undefined)}
        onConfirm={() => {
          const target = confirmDissolve;
          setConfirmDissolve(undefined);
          if (target) void dissolve(target);
        }}
      />
    </>
  );
}
