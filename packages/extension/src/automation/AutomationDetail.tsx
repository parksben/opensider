import type { AutomationState, ExtToHost, HostToExt } from "@shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { automationText } from "../sidepanel/automation-copy";
import { connectSidebar } from "../sidepanel/bridge";
import { CronHistoryPage } from "../sidepanel/components/AutomationHistoryPage";
import type { AutomationRequester } from "../sidepanel/components/AutomationModal";
import { Header } from "../sidepanel/components/Header";
import { detectBrowserLocale, readCachedLocale, type Locale } from "../sidepanel/i18n";

const params = new URLSearchParams(window.location.search);
const jobId = params.get("jobId") ?? "";
const locale: Locale = readCachedLocale() ?? detectBrowserLocale();

async function closeDetailTab(): Promise<void> {
  if (window.history.length > 1) {
    window.history.back();
    return;
  }
  try {
    const tab = await chrome.tabs.getCurrent();
    if (tab?.id != null) {
      await chrome.tabs.remove(tab.id);
      return;
    }
  } catch {
    // fall through to window.close
  }
  window.close();
}

export function AutomationDetail() {
  const text = automationText(locale);
  const [automation, setAutomation] = useState<AutomationState>({ crons: [], quicks: [] });
  const [loaded, setLoaded] = useState(false);
  const sendRef = useRef<(msg: ExtToHost) => void>(() => undefined);
  const pendingRef = useRef(new Map<string, (reply: HostToExt) => void>());

  const settle = useCallback((requestId: string | undefined, reply: HostToExt) => {
    if (!requestId) return;
    const resolve = pendingRef.current.get(requestId);
    if (!resolve) return;
    pendingRef.current.delete(requestId);
    resolve(reply);
  }, []);

  useEffect(() => {
    const bridge = connectSidebar((msg: HostToExt) => {
      if (msg.type === "automation.state") {
        settle(msg.requestId, msg);
        setAutomation({ crons: msg.crons ?? [], quicks: msg.quicks ?? [] });
        setLoaded(true);
        return;
      }
      if (msg.type === "automation.run") settle(msg.requestId, msg);
    }, "automation-detail");
    sendRef.current = bridge.send;
    bridge.send({ type: "automation.list" });
    return () => {
      for (const resolve of pendingRef.current.values()) {
        resolve({ type: "host.unsupported" } as HostToExt);
      }
      pendingRef.current.clear();
      bridge.disconnect();
    };
  }, [settle]);

  const request = useCallback<AutomationRequester>((msg, timeoutMs = 15_000) => {
    return new Promise<HostToExt>((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timer = window.setTimeout(() => {
        pendingRef.current.delete(requestId);
        reject(new Error("timed out"));
      }, timeoutMs);
      pendingRef.current.set(requestId, (reply) => {
        window.clearTimeout(timer);
        resolve(reply);
      });
      sendRef.current({ ...msg, requestId } as ExtToHost);
    });
  }, []);

  useEffect(() => {
    const job = automation.crons.find((entry) => entry.id === jobId);
    document.title = job ? `${job.name} · OpenSider` : "OpenSider";
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
  }, [automation.crons]);

  const job = automation.crons.find((entry) => entry.id === jobId);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--surface)]">
      <Header
        locale={locale}
        tab="crons"
        status="ready"
        sessionTitle=""
        detailHeader={{
          title: job
            ? `${text.cronsTitle}${locale === "zh" ? "：" : ": "}${job.name}`
            : text.cronsTitle,
          backLabel: text.back,
          onBack: () => void closeDetailTab(),
        }}
      />
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div
          className="cs-main-pane flex min-h-0 min-w-0 flex-1 flex-col"
          data-fullscreen-detail="true"
        >
          {job ? (
            <CronHistoryPage key={job.id} locale={locale} job={job} request={request} />
          ) : (
            <p className="m-auto text-[11.5px] text-[var(--muted)]">
              {loaded ? text.notFound : text.loading}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
