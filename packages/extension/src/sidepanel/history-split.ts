export const HISTORY_SPLIT_LEFT_DEFAULT = 160;
export const HISTORY_SPLIT_LEFT_MIN = 160;
export const HISTORY_SPLIT_RIGHT_MIN = 200;
export const HISTORY_SPLIT_HANDLE = 8;
const STORAGE_KEY = "opensider/automation-history-split-width";

function bounds(containerWidth: number): { minLeft: number; maxLeft: number } {
  const width = Math.max(0, containerWidth);
  const available = Math.max(0, width - HISTORY_SPLIT_HANDLE);
  const half = Math.floor(width * 0.5);
  const minLeft = Math.min(HISTORY_SPLIT_LEFT_MIN, half);
  const maxLeft = Math.max(minLeft, Math.min(half, Math.max(0, available - HISTORY_SPLIT_RIGHT_MIN)));
  return { minLeft, maxLeft };
}

export function clampHistorySplitWidth(width: number, containerWidth: number): number {
  const { minLeft, maxLeft } = bounds(containerWidth);
  if (!Number.isFinite(width)) {
    return clampHistorySplitWidth(HISTORY_SPLIT_LEFT_DEFAULT, containerWidth);
  }
  return Math.min(maxLeft, Math.max(minLeft, Math.round(width)));
}

export function historySplitMinLeft(containerWidth: number): number {
  return bounds(containerWidth).minLeft;
}

export function historySplitMaxLeft(containerWidth: number): number {
  return bounds(containerWidth).maxLeft;
}

export function readHistorySplitWidth(): number | undefined {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function writeHistorySplitWidth(width: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(Math.round(width)));
  } catch {
    // storage unavailable: keep the in-memory width
  }
}
