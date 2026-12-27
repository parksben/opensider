const PANEL_QUERY = "panel";
const ORIGIN_WINDOW_QUERY = "originWindowId";
const DOCK_UNPINNED_KEY = "opensider/panel-dock-unpinned";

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

function currentScreenWorkArea(): { left: number; top: number; width: number; height: number } | undefined {
  const screen = window.screen as Screen & { availLeft?: number; availTop?: number };
  if (!(screen.availWidth > 0) || !(screen.availHeight > 0)) return undefined;
  return {
    left: typeof screen.availLeft === "number" && Number.isFinite(screen.availLeft) ? screen.availLeft : 0,
    top: typeof screen.availTop === "number" && Number.isFinite(screen.availTop) ? screen.availTop : 0,
    width: screen.availWidth,
    height: screen.availHeight,
  };
}

export async function openPanelWindow(): Promise<void> {
  const originWindowId = await currentWindowId();
  await chrome.runtime.sendMessage({
    type: "panel.detach",
    originWindowId,
    workArea: currentScreenWorkArea(),
  });
}

async function markDockUnpinned(): Promise<void> {
  try {
    await chrome.storage.session.set({ [DOCK_UNPINNED_KEY]: true });
  } catch {
    // storage.session unavailable; state persistence still covers the normal case.
  }
}

async function clearDockUnpinned(): Promise<void> {
  try {
    await chrome.storage.session.remove(DOCK_UNPINNED_KEY);
  } catch {
    // ignore cleanup failure
  }
}

export async function consumeDockUnpinned(): Promise<boolean> {
  try {
    const stored = await chrome.storage.session.get(DOCK_UNPINNED_KEY);
    const flagged = stored?.[DOCK_UNPINNED_KEY] === true;
    if (flagged) await clearDockUnpinned();
    return flagged;
  } catch {
    return false;
  }
}

async function openSidePanelAndClose(windowId: number): Promise<void> {
  await markDockUnpinned();
  try {
    await chrome.sidePanel.open({ windowId });
  } catch (error) {
    await clearDockUnpinned();
    throw error;
  }
  await chrome.windows.update(windowId, { focused: true }).catch(() => undefined);
  await closeCurrentWindow();
}

export async function dockPanelToSidebar(): Promise<void> {
  const rawOrigin = new URLSearchParams(window.location.search).get(ORIGIN_WINDOW_QUERY);
  const originWindowId = rawOrigin ? Number(rawOrigin) : NaN;
  if (Number.isFinite(originWindowId) && originWindowId > 0) {
    try {
      await openSidePanelAndClose(originWindowId);
      return;
    } catch {
      // The originating browser window may be gone; fall through to the focused normal window.
    }
  }
  const normal = await chrome.windows.getAll({ windowTypes: ["normal"] });
  const target = normal.find((entry) => entry.focused) ?? normal[0];
  if (target?.id === undefined) throw new Error("No browser window available for the side panel");
  await openSidePanelAndClose(target.id);
}
