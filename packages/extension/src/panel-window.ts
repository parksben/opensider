export type PanelWindowWorkArea = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type DetachedPanelWindowBounds = {
  width: number;
  height: number;
  left?: number;
  top?: number;
};

const DEFAULT_HEIGHT = 820;
const ASPECT_RATIO = 3 / 2;
const SCREEN_MARGIN = 24;

export function fitDetachedPanelWindow(
  workArea?: PanelWindowWorkArea | null,
): DetachedPanelWindowBounds {
  if (!workArea || workArea.width <= 0 || workArea.height <= 0) {
    const units = Math.floor(DEFAULT_HEIGHT / 2);
    return { width: units * 3, height: units * 2 };
  }
  const maxWidth = Math.max(3, Math.floor(workArea.width - SCREEN_MARGIN * 2));
  const maxHeight = Math.max(2, Math.floor(workArea.height - SCREEN_MARGIN * 2));
  const units = Math.max(
    1,
    Math.min(
      Math.floor(DEFAULT_HEIGHT / 2),
      Math.floor(maxHeight / 2),
      Math.floor(maxWidth / 3),
    ),
  );
  const width = units * 3;
  const height = units * 2;
  return {
    width,
    height,
    left: Math.round(workArea.left + (workArea.width - width) / 2),
    top: Math.round(workArea.top + (workArea.height - height) / 2),
  };
}
