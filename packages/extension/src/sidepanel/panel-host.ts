const PANEL_QUERY = "panel";
const ORIGIN_WINDOW_QUERY = "originWindowId";

export function isPanelWindow(): boolean {
  return new URLSearchParams(window.location.search).get(PANEL_QUERY) === "window";
}

async function currentWindowId(): Promise<number | undefined> {
  try {
    return (await chrome.windows.getCurrent()).id;
  } catch {
    return undefined;
  }
}

async function closeCurrentWindow(): Promise<void> {
  const current = await chrome.windows.getCurrent().catch(() => undefined);
  if (current?.id !== undefined) {
    const removed = await chrome.windows.remove(current.id).then(
      () => true,
      () => false,
    );
    if (removed) return;
  }
  window.close();
}

export async function openPanelWindow(): Promise<void> {
  const originWindowId = await currentWindowId();
  const params = new URLSearchParams({ [PANEL_QUERY]: "window" });
  if (originWindowId !== undefined) {
    params.set(ORIGIN_WINDOW_QUERY, String(originWindowId));
  }
  await chrome.windows.create({
    url: chrome.runtime.getURL(`src/sidepanel/index.html?${params.toString()}`),
    type: "popup",
    width: 460,
    height: 820,
    focused: true,
  });
  if (originWindowId === undefined) return;
  const sidePanel = chrome.sidePanel as typeof chrome.sidePanel | undefined;
  if (sidePanel && typeof sidePanel.close === "function") {
    await sidePanel.close({ windowId: originWindowId }).catch(() => undefined);
  }
}

export async function dockPanelToSidebar(): Promise<void> {
  const rawOrigin = new URLSearchParams(window.location.search).get(ORIGIN_WINDOW_QUERY);
  const originWindowId = rawOrigin ? Number(rawOrigin) : NaN;
  if (Number.isFinite(originWindowId) && originWindowId > 0) {
    try {
      await chrome.sidePanel.open({ windowId: originWindowId });
      await chrome.windows.update(originWindowId, { focused: true }).catch(() => undefined);
      await closeCurrentWindow();
      return;
    } catch {
      // The originating browser window may be gone; fall through to the focused normal window.
    }
  }
  const normal = await chrome.windows.getAll({ windowTypes: ["normal"] });
  const target = normal.find((entry) => entry.focused) ?? normal[0];
  if (target?.id === undefined) throw new Error("No browser window available for the side panel");
  await chrome.sidePanel.open({ windowId: target.id });
  await chrome.windows.update(target.id, { focused: true }).catch(() => undefined);
  await closeCurrentWindow();
}
