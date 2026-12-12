export const STACKED_BREAKPOINT = 700;
export const DIVIDER_WIDTH = 1;
export const MIN_LEFT = 160;
export const MAX_LEFT = 460;
export const MIN_RIGHT = 240;
export const MAX_RIGHT = 640;

export interface WorkspaceRatios {
  left: number;
  right: number;
}

export const DEFAULT_RATIOS: WorkspaceRatios = {
  left: 0.18,
  right: 0.285,
};

export interface ColumnLayout {
  stacked: boolean;
  available: number;
  leftPx: number;
  rightPx: number;
  centerPx: number;
  minLeft: number;
  maxLeft: number;
  minRight: number;
  maxRight: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function minCenterFor(available: number): number {
  return Math.min(380, Math.max(260, Math.round(available * 0.34)));
}

export function computeColumns(
  workspaceWidth: number,
  ratios: WorkspaceRatios,
  hasInspector: boolean,
): ColumnLayout {
  const width = Math.max(0, Math.round(workspaceWidth));
  if (width <= STACKED_BREAKPOINT) {
    return {
      stacked: true,
      available: width,
      leftPx: width,
      rightPx: hasInspector ? width : 0,
      centerPx: width,
      minLeft: MIN_LEFT,
      maxLeft: MAX_LEFT,
      minRight: MIN_RIGHT,
      maxRight: MAX_RIGHT,
    };
  }

  const dividers = hasInspector ? DIVIDER_WIDTH * 2 : DIVIDER_WIDTH;
  const available = Math.max(1, width - dividers);
  const minCenter = minCenterFor(available);

  if (!hasInspector) {
    const maxLeft = Math.min(MAX_LEFT, Math.max(MIN_LEFT, available - minCenter));
    const leftPx = Math.round(clamp(ratios.left * available, MIN_LEFT, maxLeft));
    return {
      stacked: false,
      available,
      leftPx,
      rightPx: 0,
      centerPx: Math.max(0, available - leftPx),
      minLeft: MIN_LEFT,
      maxLeft,
      minRight: MIN_RIGHT,
      maxRight: MIN_RIGHT,
    };
  }

  const budget = Math.max(MIN_LEFT + MIN_RIGHT, available - minCenter);
  let left = clamp(ratios.left * available, MIN_LEFT, MAX_LEFT);
  let right = clamp(ratios.right * available, MIN_RIGHT, MAX_RIGHT);

  if (left + right > budget) {
    const scale = budget / (left + right);
    left *= scale;
    right *= scale;
    if (left < MIN_LEFT) {
      left = MIN_LEFT;
      right = clamp(budget - MIN_LEFT, MIN_RIGHT, MAX_RIGHT);
    } else if (right < MIN_RIGHT) {
      right = MIN_RIGHT;
      left = clamp(budget - MIN_RIGHT, MIN_LEFT, MAX_LEFT);
    }
  }

  let leftPx = Math.round(left);
  let rightPx = Math.round(right);
  if (leftPx + rightPx > budget) {
    if (leftPx - MIN_LEFT >= rightPx - MIN_RIGHT && leftPx > MIN_LEFT) leftPx -= 1;
    else if (rightPx > MIN_RIGHT) rightPx -= 1;
  }

  const maxLeft = Math.min(MAX_LEFT, Math.max(MIN_LEFT, budget - rightPx));
  const maxRight = Math.min(MAX_RIGHT, Math.max(MIN_RIGHT, budget - leftPx));
  const centerPx = Math.max(0, available - leftPx - rightPx);

  return {
    stacked: false,
    available,
    leftPx,
    rightPx,
    centerPx,
    minLeft: MIN_LEFT,
    maxLeft,
    minRight: MIN_RIGHT,
    maxRight,
  };
}

export function resizeSideToPixels(
  workspaceWidth: number,
  ratios: WorkspaceRatios,
  hasInspector: boolean,
  side: "left" | "right",
  targetPx: number,
  lockedOtherPx?: number,
): WorkspaceRatios {
  const layout = computeColumns(workspaceWidth, ratios, hasInspector);
  if (layout.stacked) return ratios;

  const minCenter = minCenterFor(layout.available);
  const budget = Math.max(MIN_LEFT + MIN_RIGHT, layout.available - minCenter);

  if (side === "left") {
    const otherPx = hasInspector ? (lockedOtherPx ?? layout.rightPx) : 0;
    const maxAllowed = hasInspector
      ? Math.min(MAX_LEFT, Math.max(MIN_LEFT, budget - otherPx))
      : Math.min(MAX_LEFT, Math.max(MIN_LEFT, layout.available - minCenter));
    const nextLeft = Math.round(clamp(targetPx, MIN_LEFT, maxAllowed));
    const unconstrainedRight = clamp(ratios.right * layout.available, MIN_RIGHT, MAX_RIGHT);
    const rightWasCompressed = hasInspector && otherPx < unconstrainedRight - 0.5;
    return {
      left: nextLeft / layout.available,
      right: rightWasCompressed ? otherPx / layout.available : ratios.right,
    };
  }

  if (!hasInspector) return ratios;
  const otherPx = lockedOtherPx ?? layout.leftPx;
  const maxAllowed = Math.min(MAX_RIGHT, Math.max(MIN_RIGHT, budget - otherPx));
  const nextRight = Math.round(clamp(targetPx, MIN_RIGHT, maxAllowed));
  const unconstrainedLeft = clamp(ratios.left * layout.available, MIN_LEFT, MAX_LEFT);
  const leftWasCompressed = otherPx < unconstrainedLeft - 0.5;
  return {
    left: leftWasCompressed ? otherPx / layout.available : ratios.left,
    right: nextRight / layout.available,
  };
}

export function parseStoredRatios(raw: string | null): WorkspaceRatios {
  if (!raw) return DEFAULT_RATIOS;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return DEFAULT_RATIOS;
    const { left, right } = parsed as { left?: unknown; right?: unknown };
    return {
      left: typeof left === "number" && Number.isFinite(left) ? clamp(left, 0.08, 0.55) : DEFAULT_RATIOS.left,
      right: typeof right === "number" && Number.isFinite(right) ? clamp(right, 0.12, 0.65) : DEFAULT_RATIOS.right,
    };
  } catch {
    return DEFAULT_RATIOS;
  }
}
