export const HISTORY_SPLIT_LEFT_MIN = 140;
export const HISTORY_SPLIT_RIGHT_MIN = 200;
export const HISTORY_SPLIT_HANDLE = 8;
export const HISTORY_SPLIT_DEFAULT_RATIO = 0.42;
const STORAGE_KEY = "opensider/automation-history-split-width";

export function clampHistorySplitWidth(width: number, containerWidth: number): number {
  const available = Math.max(0, containerWidth - HISTORY_SPLIT_HANDLE);
  const minLeft = Math.min(HISTORY_SPLIT_LEFT_MIN, Math.max(0, available - HISTORY_SPLIT_RIGHT_MIN));
  const maxLeft = Math.max(minLeft, available - HISTORY_SPLIT_RIGHT_MIN);
  if (!Number.isFinite(width)) {
    return Math.round(available * HISTORY_SPLIT_DEFAULT_RATIO);
  }
  return Math.min(maxLeft, Math.max(minLeft, Math.round(width)));
}

export function historySplitMinLeft(containerWidth: number): number {
  const available = Math.max(0, containerWidth - HISTORY_SPLIT_HANDLE);
  return Math.min(HISTORY_SPLIT_LEFT_MIN, Math.max(0, available - HISTORY_SPLIT_RIGHT_MIN));
}

export function historySplitMaxLeft(containerWidth: number): number {
  const available = Math.max(0, containerWidth - HISTORY_SPLIT_HANDLE);
  return Math.max(historySplitMinLeft(containerWidth), available - HISTORY_SPLIT_RIGHT_MIN);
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
