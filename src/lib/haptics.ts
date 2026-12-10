export type HapticKind = "start" | "stop" | "error";

export interface VibratorLike {
  vibrate?: (pattern: number | number[]) => boolean;
}

const HAPTIC_PATTERNS: Record<HapticKind, number | number[]> = {
  start: 25,
  stop: 15,
  error: [35, 35, 35]
};

/**
 * Triggers short tactile feedback on Android Chrome when Vibration API is supported.
 */
export function triggerHaptic(
  kind: HapticKind,
  nav: VibratorLike | undefined = typeof navigator !== "undefined"
    ? navigator
    : undefined
): boolean {
  if (!nav || typeof nav.vibrate !== "function") {
    return false;
  }
  try {
    return Boolean(nav.vibrate(HAPTIC_PATTERNS[kind]));
  } catch {
    return false;
  }
}
