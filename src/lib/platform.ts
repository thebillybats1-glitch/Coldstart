export const DEFAULT_CAPACITOR_API_BASE_URL = "https://sinhaline.vercel.app";

interface CapacitorWindowLike {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
  };
  location?: {
    protocol?: string;
    origin?: string;
  };
}

function getBuildEnv(): Record<string, string | undefined> {
  try {
    return (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
  } catch {
    return {};
  }
}

/**
 * Returns true when running inside a Capacitor native WebView shell (Android/iOS),
 * or when built explicitly with `VITE_CAPACITOR=1`.
 */
export function isCapacitorNative(
  win: CapacitorWindowLike | undefined = typeof window !== "undefined"
    ? (window as unknown as CapacitorWindowLike)
    : undefined,
  env: Record<string, string | undefined> = getBuildEnv()
): boolean {
  if (env.VITE_CAPACITOR === "1" || env.VITE_CAPACITOR === "true") {
    return true;
  }
  if (!win) return false;
  if (typeof win.Capacitor?.isNativePlatform === "function") {
    try {
      if (win.Capacitor.isNativePlatform()) return true;
    } catch {
      // ignore
    }
  }
  const platform = win.Capacitor?.getPlatform?.();
  if (platform === "android" || platform === "ios") {
    return true;
  }
  if (win.location?.protocol === "capacitor:") {
    return true;
  }
  return false;
}

export function normalizeApiBaseUrl(raw?: string): string {
  if (!raw) return "";
  return raw.trim().replace(/\/+$/, "");
}

/**
 * Resolves the API base URL in priority order:
 * 1. Explicit Settings override (`override`)
 * 2. Build/runtime `.env.local` override (`VITE_API_BASE_URL`)
 * 3. `https://sinhaline.vercel.app` when running in Capacitor native shell
 * 4. `""` (relative `/api/...`) for standard web/PWA builds
 */
export function resolveApiBaseUrl(opts?: {
  override?: string;
  envBaseUrl?: string;
  isNative?: boolean;
}): string {
  const override = normalizeApiBaseUrl(opts?.override);
  if (override) return override;

  const envBase = normalizeApiBaseUrl(
    opts?.envBaseUrl !== undefined ? opts.envBaseUrl : getBuildEnv().VITE_API_BASE_URL
  );
  if (envBase) return envBase;

  const native = opts?.isNative !== undefined ? opts.isNative : isCapacitorNative();
  return native ? DEFAULT_CAPACITOR_API_BASE_URL : "";
}

export function buildApiUrl(path: string, baseUrl?: string): string {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const cleanBase = normalizeApiBaseUrl(baseUrl);
  return cleanBase ? `${cleanBase}${cleanPath}` : cleanPath;
}

/**
 * Subscribes to connectivity changes using browser `online`/`offline` events
 * plus `@capacitor/network` when running inside the Capacitor native shell.
 */
export function subscribeNetworkStatus(
  onChange: (online: boolean) => void
): () => void {
  const onOnline = () => onChange(true);
  const onOffline = () => onChange(false);

  if (typeof window !== "undefined") {
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
  }

  let disposed = false;
  let removeNativeListener: (() => Promise<void> | void) | null = null;

  if (isCapacitorNative()) {
    void import("@capacitor/network")
      .then(async ({ Network }) => {
        if (disposed) return;
        try {
          const current = await Network.getStatus();
          if (!disposed) {
            onChange(current.connected);
          }
          const handle = await Network.addListener(
            "networkStatusChange",
            (status) => {
              if (!disposed) {
                onChange(status.connected);
              }
            }
          );
          if (disposed) {
            await handle.remove();
          } else {
            removeNativeListener = () => handle.remove();
          }
        } catch {
          // Fall back silently to browser online/offline events
        }
      })
      .catch(() => {
        // Ignore if plugin is unavailable
      });
  }

  return () => {
    disposed = true;
    if (typeof window !== "undefined") {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    }
    if (removeNativeListener) {
      void Promise.resolve(removeNativeListener()).catch(() => {});
      removeNativeListener = null;
    }
  };
}
