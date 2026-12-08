(() => {
  "use strict";

  /* -------------------- Supabase Configuration -------------------- */
  // Set your Supabase project credentials here, or configure them at runtime
  // in Settings -> Cloud Sync (stored in localStorage["coldstart_supabase_cfg"]).
  const SUPABASE_URL = "https://mtxfljrfkrvemasdxoqk.supabase.co";
  const SUPABASE_ANON_KEY = "sb_publishable_hxA-rmSXVAAjTRo0cxnT4w_Cr62pJi5";

  const CFG_STORAGE_KEY = "coldstart_supabase_cfg";
  const AUTH_STORAGE_KEY = "coldstart_auth";
  const META_STORAGE_KEY = "coldstart_sync_meta";
  const SYNC_TABLE = "coldstart_sync";
  const DEBOUNCE_MS = 2500;
  const TOKEN_EXPIRY_BUFFER_SEC = 60;

  let appHooks = {
    getState: null,
    saveState: null,
    mergeStates: null,
    onStateMerged: null
  };

  let status = typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "idle";
  let errorMessage = "";
  let lastSyncedAt = loadLastSyncedAt();
  let debounceTimer = null;
  let syncInFlight = null;
  let syncPendingAfterFlight = false;
  let refreshInFlight = null;
  const listeners = new Set();

  /* -------------------- Storage Helpers -------------------- */
  function readJsonStorage(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function writeJsonStorage(key, value) {
    try {
      if (value === null || value === undefined) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, JSON.stringify(value));
      }
    } catch (_) {}
  }

  function loadLastSyncedAt() {
    const meta = readJsonStorage(META_STORAGE_KEY);
    return typeof meta?.lastSyncedAt === "number" && Number.isFinite(meta.lastSyncedAt)
      ? meta.lastSyncedAt
      : null;
  }

  function persistLastSyncedAt(ts) {
    lastSyncedAt = ts;
    writeJsonStorage(META_STORAGE_KEY, ts ? { lastSyncedAt: ts } : null);
  }

  function normalizeUrl(url) {
    return String(url || "").trim().replace(/\/+$/, "");
  }

  function getConfig() {
    const stored = readJsonStorage(CFG_STORAGE_KEY) || {};
    const url = normalizeUrl(stored.url || SUPABASE_URL);
    const anonKey = String(stored.anonKey || SUPABASE_ANON_KEY || "").trim();
    return { url, anonKey };
  }

  function setConfig(next) {
    const url = normalizeUrl(next?.url);
    const anonKey = String(next?.anonKey || "").trim();
    if (!url && !anonKey) {
      writeJsonStorage(CFG_STORAGE_KEY, null);
    } else {
      writeJsonStorage(CFG_STORAGE_KEY, { url, anonKey });
    }
    emitStatus();
    return getConfig();
  }

  function isConfigured() {
    const cfg = getConfig();
    return Boolean(cfg.url && cfg.anonKey);
  }

  /* -------------------- Session Persistence -------------------- */
  function normalizeExpiresAtSec(raw) {
    if (typeof raw?.expires_at === "number" && Number.isFinite(raw.expires_at)) {
      return raw.expires_at > 1e12 ? Math.floor(raw.expires_at / 1000) : Math.floor(raw.expires_at);
    }
    const expiresIn = Number(raw?.expires_in);
    if (Number.isFinite(expiresIn) && expiresIn > 0) {
      return Math.floor(Date.now() / 1000) + Math.floor(expiresIn);
    }
    return Math.floor(Date.now() / 1000) + 3600;
  }

  function getSession() {
    const stored = readJsonStorage(AUTH_STORAGE_KEY);
    if (!stored || !stored.access_token || !stored.user?.id) return null;
    return stored;
  }

  function saveSession(authPayload) {
    if (!authPayload || !authPayload.access_token || !authPayload.user?.id) {
      return null;
    }
    const session = {
      access_token: String(authPayload.access_token),
      refresh_token: String(authPayload.refresh_token || ""),
      user: {
        id: String(authPayload.user.id),
        email: String(authPayload.user.email || "")
      },
      expires_at: normalizeExpiresAtSec(authPayload)
    };
    writeJsonStorage(AUTH_STORAGE_KEY, session);
    return session;
  }

  function clearSession() {
    writeJsonStorage(AUTH_STORAGE_KEY, null);
    persistLastSyncedAt(null);
  }

  function isSignedIn() {
    return Boolean(getSession());
  }

  /* -------------------- Status Notifications -------------------- */
  function getStatus() {
    return {
      status,
      errorMessage,
      lastSyncedAt,
      signedIn: isSignedIn(),
      configured: isConfigured(),
      user: getSession()?.user || null
    };
  }

  function emitStatus() {
    const snapshot = getStatus();
    listeners.forEach(fn => {
      try { fn(snapshot); } catch (_) {}
    });
  }

  function setStatus(nextStatus, nextError = "") {
    status = nextStatus;
    errorMessage = nextError || "";
    emitStatus();
  }

  function onStatusChange(fn) {
    if (typeof fn !== "function") return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function formatRelativeTime(ts) {
    if (!ts || !Number.isFinite(ts)) return "Never";
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 10) return "Just now";
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    return `${diffDay}d ago`;
  }

  /* -------------------- HTTP Helper -------------------- */
  async function parseResponseBody(res) {
    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (_) {
      return { message: text };
    }
  }

  function extractErrorMessage(body, fallback) {
    if (!body || typeof body !== "object") return fallback;
    return (
      body.error_description ||
      body.msg ||
      body.message ||
      body.hint ||
      body.error ||
      fallback
    );
  }

  function requireConfig() {
    const cfg = getConfig();
    if (!cfg.url || !cfg.anonKey) {
      throw new Error("Configure Supabase URL and Anon Key first.");
    }
    return cfg;
  }

  /* -------------------- Supabase Auth API (/auth/v1/) -------------------- */
  async function signInWithOtp(email) {
    const cfg = requireConfig();
    const cleanedEmail = String(email || "").trim();
    if (!cleanedEmail || !cleanedEmail.includes("@")) {
      throw new Error("Enter a valid email address.");
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      throw new Error("You are offline. Connect to the internet to sign in.");
    }

    const res = await fetch(`${cfg.url}/auth/v1/otp`, {
      method: "POST",
      headers: {
        "apikey": cfg.anonKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        email: cleanedEmail,
        create_user: true
      })
    });

    const body = await parseResponseBody(res);
    if (!res.ok) {
      throw new Error(extractErrorMessage(body, `Could not send login code (${res.status})`));
    }
    return { ok: true, email: cleanedEmail };
  }

  async function verifyOtp(email, token) {
    const cfg = requireConfig();
    const cleanedEmail = String(email || "").trim();
    const cleanedToken = String(token || "").trim();
    if (!cleanedEmail || !cleanedEmail.includes("@")) {
      throw new Error("Enter your email address.");
    }
    if (!cleanedToken) {
      throw new Error("Enter the 6-digit login code from your email.");
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      throw new Error("You are offline. Connect to verify your login code.");
    }

    const res = await fetch(`${cfg.url}/auth/v1/verify`, {
      method: "POST",
      headers: {
        "apikey": cfg.anonKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        email: cleanedEmail,
        token: cleanedToken,
        type: "email"
      })
    });

    const body = await parseResponseBody(res);
    if (!res.ok) {
      throw new Error(extractErrorMessage(body, `Verification failed (${res.status})`));
    }

    const session = saveSession(body);
    if (!session) {
      throw new Error("Invalid session returned by Supabase.");
    }

    setStatus("idle", "");
    // Immediately pull & merge cloud state after signing in
    syncNow().catch(() => {});
    return session;
  }

  async function refreshSession() {
    if (refreshInFlight) return refreshInFlight;

    refreshInFlight = (async () => {
      const cfg = requireConfig();
      const current = getSession();
      if (!current || !current.refresh_token) {
        throw new Error("No refresh token available. Please sign in again.");
      }

      const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: {
          "apikey": cfg.anonKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          refresh_token: current.refresh_token
        })
      });

      const body = await parseResponseBody(res);
      if (!res.ok) {
        if (res.status === 400 || res.status === 401) {
          clearSession();
          setStatus("error", "Session expired. Please sign in again.");
        }
        throw new Error(extractErrorMessage(body, `Session refresh failed (${res.status})`));
      }

      const nextSession = saveSession({
        ...body,
        user: body?.user || current.user,
        refresh_token: body?.refresh_token || current.refresh_token
      });
      if (!nextSession) {
        throw new Error("Could not save refreshed session.");
      }
      return nextSession;
    })();

    try {
      return await refreshInFlight;
    } finally {
      refreshInFlight = null;
    }
  }

  async function ensureValidSession() {
    const session = getSession();
    if (!session) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    const expiresAt = normalizeExpiresAtSec(session);
    if (nowSec >= expiresAt - TOKEN_EXPIRY_BUFFER_SEC) {
      return await refreshSession();
    }
    return session;
  }

  async function signOut() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    syncPendingAfterFlight = false;

    const cfg = getConfig();
    const session = getSession();
    clearSession();
    setStatus(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "idle", "");

    // Best-effort server revoke; local sign-out always succeeds even offline
    if (cfg.url && cfg.anonKey && session?.access_token && (typeof navigator === "undefined" || navigator.onLine)) {
      try {
        await fetch(`${cfg.url}/auth/v1/logout`, {
          method: "POST",
          headers: {
            "apikey": cfg.anonKey,
            "Authorization": `Bearer ${session.access_token}`
          }
        });
      } catch (_) {}
    }
    return { ok: true };
  }

  /* -------------------- PostgREST Sync Engine (/rest/v1/) -------------------- */
  async function pullRemoteRow(cfg, session) {
    const endpoint = `${cfg.url}/rest/v1/${SYNC_TABLE}?user_id=eq.${encodeURIComponent(session.user.id)}&select=state,updated_at`;
    const res = await fetch(endpoint, {
      method: "GET",
      headers: {
        "apikey": cfg.anonKey,
        "Authorization": `Bearer ${session.access_token}`,
        "Accept": "application/json"
      }
    });
    return { res, body: await parseResponseBody(res) };
  }

  async function upsertRemoteRow(cfg, session, mergedState) {
    const endpoint = `${cfg.url}/rest/v1/${SYNC_TABLE}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "apikey": cfg.anonKey,
        "Authorization": `Bearer ${session.access_token}`,
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates"
      },
      body: JSON.stringify({
        user_id: session.user.id,
        state: mergedState,
        updated_at: new Date().toISOString()
      })
    });
    return { res, body: await parseResponseBody(res) };
  }

  async function runSyncCycle() {
    if (!isConfigured() || !isSignedIn()) {
      setStatus(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "idle", "");
      return { ok: false, skipped: true };
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setStatus("offline", "");
      return { ok: false, offline: true };
    }
    if (typeof appHooks.getState !== "function" || typeof appHooks.saveState !== "function") {
      return { ok: false, skipped: true };
    }

    const cfg = getConfig();
    setStatus("syncing", "");

    try {
      let session = await ensureValidSession();
      if (!session) {
        setStatus("idle", "");
        return { ok: false, skipped: true };
      }

      // 1. Pull remote state (retry once on 401 after refreshing token)
      let pull = await pullRemoteRow(cfg, session);
      if (pull.res.status === 401 && session.refresh_token) {
        session = await refreshSession();
        pull = await pullRemoteRow(cfg, session);
      }
      if (!pull.res.ok) {
        throw new Error(extractErrorMessage(pull.body, `Pull failed (${pull.res.status})`));
      }

      const remoteRow = Array.isArray(pull.body) && pull.body.length > 0 ? pull.body[0] : null;
      const localState = appHooks.getState();
      const mergeFn = appHooks.mergeStates || window.mergeStates;

      // 2. Deterministically merge local + remote Schema v2 states
      let merged = localState;
      const hadRemoteState = Boolean(remoteRow && remoteRow.state && typeof remoteRow.state === "object");
      if (hadRemoteState && typeof mergeFn === "function") {
        merged = mergeFn(localState, remoteRow.state);
      }

      // 3. Persist merged state locally without re-queuing sync
      appHooks.saveState(merged, { skipSyncQueue: true });

      // 4. Upsert merged state back to Supabase
      let push = await upsertRemoteRow(cfg, session, merged);
      if (push.res.status === 401 && session.refresh_token) {
        session = await refreshSession();
        push = await upsertRemoteRow(cfg, session, merged);
      }
      if (!push.res.ok) {
        throw new Error(extractErrorMessage(push.body, `Push failed (${push.res.status})`));
      }

      persistLastSyncedAt(Date.now());
      setStatus("synced", "");

      if (typeof appHooks.onStateMerged === "function") {
        appHooks.onStateMerged(merged);
      }
      return { ok: true, merged, hadRemoteState };
    } catch (err) {
      const offline = typeof navigator !== "undefined" && !navigator.onLine;
      if (offline) {
        setStatus("offline", "");
      } else {
        setStatus("error", err?.message || "Sync failed");
      }
      return { ok: false, error: err?.message || "Sync failed" };
    }
  }

  function syncNow() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (syncInFlight) {
      syncPendingAfterFlight = true;
      return syncInFlight;
    }

    syncInFlight = runSyncCycle().finally(() => {
      syncInFlight = null;
      if (syncPendingAfterFlight) {
        syncPendingAfterFlight = false;
        queueSync(500);
      }
    });
    return syncInFlight;
  }

  function queueSync(delayMs = DEBOUNCE_MS) {
    if (!isConfigured() || !isSignedIn()) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setStatus("offline", "");
      return;
    }
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      syncNow();
    }, delayMs);
  }

  function configureApp(hooks) {
    appHooks = { ...appHooks, ...(hooks || {}) };
    if (isConfigured() && isSignedIn() && (typeof navigator === "undefined" || navigator.onLine)) {
      queueSync(300);
    } else if (typeof navigator !== "undefined" && !navigator.onLine) {
      setStatus("offline", "");
    } else {
      emitStatus();
    }
  }

  /* -------------------- Lifecycle Triggers -------------------- */
  if (typeof window !== "undefined") {
    window.addEventListener("online", () => {
      if (isConfigured() && isSignedIn()) {
        syncNow();
      } else {
        setStatus("idle", "");
      }
    });

    window.addEventListener("offline", () => {
      setStatus("offline", "");
    });
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && isConfigured() && isSignedIn() && navigator.onLine) {
        syncNow();
      }
    });
  }

  /* -------------------- Export Global API -------------------- */
  window.ColdStartCloud = {
    DEFAULT_SUPABASE_URL: SUPABASE_URL,
    DEFAULT_SUPABASE_ANON_KEY: SUPABASE_ANON_KEY,
    getConfig,
    setConfig,
    isConfigured,
    getSession,
    isSignedIn,
    signInWithOtp,
    verifyOtp,
    refreshSession,
    signOut,
    syncNow,
    queueSync,
    configureApp,
    getStatus,
    onStatusChange,
    formatRelativeTime
  };
})();
