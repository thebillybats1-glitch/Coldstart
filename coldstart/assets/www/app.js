(() => {
  "use strict";

  const STORAGE_KEY = "coldstart_v1";
  const SCHEMA_VERSION = 2;
  const COLORS = ["#f5b942", "#ff7043", "#4ade80", "#38bdf8", "#a78bfa", "#f472b6", "#fbbf24"];
  const EMOJIS = ["🔥", "💧", "📚", "🏃", "🧘", "💪", "🎯", "✍️", "☀️", "🌙", "🧠", "⚡"];
  const MOODS = [
    { id: "energized", emoji: "⚡", label: "Energized" },
    { id: "calm", emoji: "🌿", label: "Calm" },
    { id: "focused", emoji: "🎯", label: "Focused" },
    { id: "tired", emoji: "🌙", label: "Tired" },
    { id: "stressed", emoji: "🌊", label: "Heavy" }
  ];

  /* -------------------- Date Helpers (Local Time) -------------------- */
  function dateKey(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function parseDateKey(key) {
    const [y, m, d] = key.split("-").map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }

  function shiftDateKey(key, deltaDays) {
    const dt = parseDateKey(key);
    dt.setDate(dt.getDate() + deltaDays);
    return dateKey(dt);
  }

  function lastNDays(n, endKey = dateKey()) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      out.push(shiftDateKey(endKey, -i));
    }
    return out;
  }

  function shortDay(key) {
    return parseDateKey(key).toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2);
  }

  function formatPrettyDate(key) {
    const dt = parseDateKey(key);
    const today = dateKey();
    const yesterday = shiftDateKey(today, -1);
    const base = dt.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    if (key === today) return `Today · ${base}`;
    if (key === yesterday) return `Yesterday · ${base}`;
    return base;
  }

  function uid(prefix = "id") {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /* -------------------- Sound Chime (Offline Web Audio) -------------------- */
  function playChime(type = "step") {
    if (!state.settings.soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const notes = type === "finish" ? [523.25, 659.25, 783.99] : [587.33, 880];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        const start = ctx.currentTime + idx * 0.13;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.16, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.38);
      });
      setTimeout(() => ctx.close().catch(() => {}), 900);
    } catch (_) {}
  }

  /* -------------------- Default State, Schema v2 Migration & Merge Engine -------------------- */
  function toEpochMs(value, fallback) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
  }

  function cloneData(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function normalizeCheckins(checkins) {
    const out = {};
    if (!checkins || typeof checkins !== "object") return out;
    for (const [k, v] of Object.entries(checkins)) {
      const num = Number(v);
      if (Number.isFinite(num) && num > 0) out[k] = num;
    }
    return out;
  }

  function normalizeCompletions(completions) {
    const out = {};
    if (!completions || typeof completions !== "object") return out;
    for (const [k, v] of Object.entries(completions)) {
      if (v) out[k] = true;
    }
    return out;
  }

  function migrateState(raw, fallbackTs = Date.now()) {
    const base = raw && typeof raw === "object" ? raw : {};
    const rawSettings = base.settings && typeof base.settings === "object" ? base.settings : {};

    const settings = {
      name: typeof rawSettings.name === "string" && rawSettings.name.trim() ? rawSettings.name : "Friend",
      soundEnabled: rawSettings.soundEnabled !== undefined ? Boolean(rawSettings.soundEnabled) : true,
      updatedAt: toEpochMs(rawSettings.updatedAt, fallbackTs)
    };

    const habits = Array.isArray(base.habits)
      ? base.habits
          .filter(h => h && typeof h === "object" && h.id)
          .map(h => {
            const deletedAt = typeof h.deletedAt === "number" && Number.isFinite(h.deletedAt) ? h.deletedAt : null;
            const isMeasurable = h.type === "measurable";
            return {
              id: String(h.id),
              name: String(h.name || "Habit"),
              emoji: String(h.emoji || "🔥"),
              color: String(h.color || "#f5b942"),
              type: isMeasurable ? "measurable" : "yes_no",
              target: isMeasurable ? Math.max(1, Number(h.target) || 1) : 1,
              unit: isMeasurable ? String(h.unit || "") : "",
              checkins: normalizeCheckins(h.checkins),
              updatedAt: toEpochMs(h.updatedAt, deletedAt ?? fallbackTs),
              deletedAt
            };
          })
      : [];

    const todos = Array.isArray(base.todos)
      ? base.todos
          .filter(t => t && typeof t === "object" && t.id)
          .map(t => {
            const createdAt = toEpochMs(t.createdAt, fallbackTs);
            const completedAt = typeof t.completedAt === "number" && Number.isFinite(t.completedAt) ? t.completedAt : null;
            const deletedAt = typeof t.deletedAt === "number" && Number.isFinite(t.deletedAt) ? t.deletedAt : null;
            const derivedTs = deletedAt ?? completedAt ?? createdAt;
            return {
              id: String(t.id),
              text: String(t.text || ""),
              completed: Boolean(t.completed),
              completedAt,
              starred: Boolean(t.starred),
              due: String(t.due || ""),
              createdAt,
              updatedAt: toEpochMs(t.updatedAt, derivedTs),
              deletedAt
            };
          })
      : [];

    const routines = Array.isArray(base.routines)
      ? base.routines
          .filter(r => r && typeof r === "object" && r.id)
          .map(r => {
            const deletedAt = typeof r.deletedAt === "number" && Number.isFinite(r.deletedAt) ? r.deletedAt : null;
            const steps = Array.isArray(r.steps)
              ? r.steps.map((s, idx) => ({
                  id: String(s?.id || `st_${idx + 1}`),
                  title: String(s?.title || "Step"),
                  seconds: Math.max(0, Number(s?.seconds) || 0)
                }))
              : [];
            return {
              id: String(r.id),
              name: String(r.name || "Routine"),
              emoji: String(r.emoji || "⏱️"),
              color: String(r.color || "#f5b942"),
              steps,
              completions: normalizeCompletions(r.completions),
              updatedAt: toEpochMs(r.updatedAt, deletedAt ?? fallbackTs),
              deletedAt
            };
          })
      : [];

    const journal = {};
    if (base.journal && typeof base.journal === "object") {
      for (const [day, entry] of Object.entries(base.journal)) {
        if (!entry || typeof entry !== "object") continue;
        journal[day] = {
          mood: String(entry.mood || ""),
          win: String(entry.win || ""),
          grateful: String(entry.grateful || ""),
          focus: String(entry.focus || ""),
          note: String(entry.note || ""),
          updatedAt: toEpochMs(entry.updatedAt, fallbackTs)
        };
      }
    }

    return {
      version: SCHEMA_VERSION,
      settings,
      habits,
      todos,
      routines,
      journal
    };
  }

  function mergeCheckins(localMap, remoteMap) {
    const merged = {};
    const keys = new Set([
      ...Object.keys(localMap || {}),
      ...Object.keys(remoteMap || {})
    ]);
    for (const key of Array.from(keys).sort()) {
      const val = Math.max(Number(localMap?.[key]) || 0, Number(remoteMap?.[key]) || 0);
      if (val > 0) merged[key] = val;
    }
    return merged;
  }

  function mergeCompletions(localMap, remoteMap) {
    const merged = {};
    const keys = new Set([
      ...Object.keys(localMap || {}),
      ...Object.keys(remoteMap || {})
    ]);
    for (const key of Array.from(keys).sort()) {
      if (localMap?.[key] || remoteMap?.[key]) {
        merged[key] = true;
      }
    }
    return merged;
  }

  function pickNewer(localObj, remoteObj) {
    const lTs = toEpochMs(localObj?.updatedAt, 0);
    const rTs = toEpochMs(remoteObj?.updatedAt, 0);
    if (rTs > lTs) return remoteObj;
    if (lTs > rTs) return localObj;
    if (remoteObj?.deletedAt && !localObj?.deletedAt) return remoteObj;
    return localObj;
  }

  function mergeById(localList, remoteList, combineFn) {
    const localMap = new Map();
    const remoteMap = new Map();
    const orderedIds = [];
    const seen = new Set();

    for (const item of localList) {
      localMap.set(item.id, item);
      if (!seen.has(item.id)) {
        seen.add(item.id);
        orderedIds.push(item.id);
      }
    }
    for (const item of remoteList) {
      remoteMap.set(item.id, item);
      if (!seen.has(item.id)) {
        seen.add(item.id);
        orderedIds.push(item.id);
      }
    }

    return orderedIds.map(id => {
      const l = localMap.get(id);
      const r = remoteMap.get(id);
      if (l && r) return combineFn(l, r);
      return cloneData(l || r);
    });
  }

  function mergeStates(localRaw, remoteRaw) {
    const local = migrateState(localRaw, 0);
    const remote = migrateState(remoteRaw, 0);

    const settings = cloneData(pickNewer(local.settings, remote.settings));

    const todos = mergeById(local.todos, remote.todos, (l, r) =>
      cloneData(pickNewer(l, r))
    );

    const habits = mergeById(local.habits, remote.habits, (l, r) => {
      const winner = cloneData(pickNewer(l, r));
      winner.checkins = mergeCheckins(l.checkins, r.checkins);
      winner.updatedAt = Math.max(toEpochMs(l.updatedAt, 0), toEpochMs(r.updatedAt, 0));
      return winner;
    });

    const routines = mergeById(local.routines, remote.routines, (l, r) => {
      const winner = cloneData(pickNewer(l, r));
      winner.completions = mergeCompletions(l.completions, r.completions);
      winner.updatedAt = Math.max(toEpochMs(l.updatedAt, 0), toEpochMs(r.updatedAt, 0));
      return winner;
    });

    const journal = {};
    const journalKeys = new Set([
      ...Object.keys(local.journal),
      ...Object.keys(remote.journal)
    ]);
    for (const day of Array.from(journalKeys).sort()) {
      const l = local.journal[day];
      const r = remote.journal[day];
      journal[day] = l && r ? cloneData(pickNewer(l, r)) : cloneData(l || r);
    }

    return {
      version: SCHEMA_VERSION,
      settings,
      habits,
      todos,
      routines,
      journal
    };
  }

  function createDefaultState() {
    const today = dateKey();
    const now = Date.now();
    return {
      version: SCHEMA_VERSION,
      settings: {
        name: "Friend",
        soundEnabled: true,
        updatedAt: now
      },
      habits: [
        {
          id: "hab_1",
          name: "Deep Work",
          emoji: "🎯",
          color: "#f5b942",
          type: "measurable",
          target: 45,
          unit: "min",
          checkins: {},
          updatedAt: now,
          deletedAt: null
        },
        {
          id: "hab_2",
          name: "Hydrate",
          emoji: "💧",
          color: "#38bdf8",
          type: "measurable",
          target: 8,
          unit: "cups",
          checkins: {},
          updatedAt: now,
          deletedAt: null
        },
        {
          id: "hab_3",
          name: "Move / Stretch",
          emoji: "🏃",
          color: "#4ade80",
          type: "yes_no",
          target: 1,
          unit: "",
          checkins: {},
          updatedAt: now,
          deletedAt: null
        }
      ],
      todos: [
        {
          id: "td_1",
          text: "Review top 3 priorities for today",
          completed: false,
          completedAt: null,
          starred: true,
          due: today,
          createdAt: now,
          updatedAt: now,
          deletedAt: null
        },
        {
          id: "td_2",
          text: "Set up my personal habits & routines",
          completed: false,
          completedAt: null,
          starred: false,
          due: "",
          createdAt: now - 1000,
          updatedAt: now - 1000,
          deletedAt: null
        }
      ],
      routines: [
        {
          id: "rtn_1",
          name: "Morning ColdStart",
          emoji: "☀️",
          color: "#f5b942",
          steps: [
            { id: "st_1", title: "Drink a glass of water", seconds: 60 },
            { id: "st_2", title: "Light stretch & breathe", seconds: 180 },
            { id: "st_3", title: "Write today's top focus", seconds: 120 }
          ],
          completions: {},
          updatedAt: now,
          deletedAt: null
        }
      ],
      journal: {}
    };
  }

  let migratedOnLoad = false;

  function loadState() {
    let raw = "";
    try {
      if (window.ColdStartBridge && typeof window.ColdStartBridge.load === "function") {
        raw = window.ColdStartBridge.load() || "";
      }
    } catch (_) {}
    if (!raw) {
      try {
        raw = localStorage.getItem(STORAGE_KEY) || "";
      } catch (_) {}
    }
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && Array.isArray(parsed.habits)) {
          migratedOnLoad = parsed.version !== SCHEMA_VERSION;
          return migrateState(parsed, Date.now());
        }
      } catch (_) {}
    }
    return createDefaultState();
  }

  function isFullStateObject(obj) {
    return Boolean(
      obj &&
      typeof obj === "object" &&
      !Array.isArray(obj) &&
      Array.isArray(obj.habits) &&
      obj.settings &&
      typeof obj.settings === "object"
    );
  }

  function saveState(modifiedEntity = null, options = {}) {
    if (isFullStateObject(modifiedEntity)) {
      state = migrateState(modifiedEntity, Date.now());
    } else if (modifiedEntity) {
      const now = Date.now();
      if (Array.isArray(modifiedEntity)) {
        modifiedEntity.forEach(item => {
          if (item && typeof item === "object") item.updatedAt = now;
        });
      } else if (typeof modifiedEntity === "object") {
        modifiedEntity.updatedAt = now;
      }
    }
    state.version = SCHEMA_VERSION;
    const raw = JSON.stringify(state);
    try {
      if (window.ColdStartBridge && typeof window.ColdStartBridge.save === "function") {
        window.ColdStartBridge.save(raw);
      }
    } catch (_) {}
    try {
      localStorage.setItem(STORAGE_KEY, raw);
    } catch (_) {}
    if (!options?.skipSyncQueue && window.ColdStartCloud && typeof window.ColdStartCloud.queueSync === "function") {
      window.ColdStartCloud.queueSync();
    }
  }

  let state = loadState();
  if (migratedOnLoad) {
    saveState(null, { skipSyncQueue: true });
  }

  function activeHabits() {
    return state.habits.filter(h => !h.deletedAt);
  }

  function activeTodos() {
    return state.todos.filter(t => !t.deletedAt);
  }

  function activeRoutines() {
    return state.routines.filter(r => !r.deletedAt);
  }
  let currentTab = "today";
  let selectedJournalDate = dateKey();
  let selectedScoreDay = dateKey();
  let showCompletedTodos = false;
  let toastTimer = null;

  // Routine Player State
  let player = null;

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2000);
  }

  /* -------------------- Analytics & Momentum Calculations -------------------- */
  function habitValueOn(habit, key) {
    return Number(habit.checkins?.[key] || 0);
  }

  function isHabitDoneOn(habit, key) {
    const val = habitValueOn(habit, key);
    return habit.type === "measurable" ? val >= (Number(habit.target) || 1) : val >= 1;
  }

  function habitStreak(habit) {
    const today = dateKey();
    let streak = 0;
    let cursor = isHabitDoneOn(habit, today) ? today : shiftDateKey(today, -1);
    while (isHabitDoneOn(habit, cursor)) {
      streak++;
      cursor = shiftDateKey(cursor, -1);
      if (streak > 999) break;
    }
    return streak;
  }

  function routineStreak(routine) {
    const today = dateKey();
    let streak = 0;
    let cursor = routine.completions?.[today] ? today : shiftDateKey(today, -1);
    while (routine.completions?.[cursor]) {
      streak++;
      cursor = shiftDateKey(cursor, -1);
      if (streak > 999) break;
    }
    return streak;
  }

  function hasJournalContent(entry) {
    if (!entry) return false;
    return Boolean(
      entry.mood ||
      (entry.win && entry.win.trim()) ||
      (entry.grateful && entry.grateful.trim()) ||
      (entry.focus && entry.focus.trim()) ||
      (entry.note && entry.note.trim())
    );
  }

  function journalStreak() {
    const today = dateKey();
    let streak = 0;
    let cursor = hasJournalContent(state.journal[today]) ? today : shiftDateKey(today, -1);
    while (hasJournalContent(state.journal[cursor])) {
      streak++;
      cursor = shiftDateKey(cursor, -1);
      if (streak > 999) break;
    }
    return streak;
  }

  function dayScore(key) {
    let weightedSum = 0;
    let totalWeight = 0;
    const habits = activeHabits();
    const routines = activeRoutines();

    // Habits (55%)
    if (habits.length > 0) {
      let sum = 0;
      for (const h of habits) {
        const target = h.type === "measurable" ? Math.max(1, Number(h.target) || 1) : 1;
        sum += Math.min(1, habitValueOn(h, key) / target);
      }
      weightedSum += (sum / habits.length) * 55;
      totalWeight += 55;
    }

    // Routines (25%)
    if (routines.length > 0) {
      const done = routines.filter(r => Boolean(r.completions?.[key])).length;
      weightedSum += (done / routines.length) * 25;
      totalWeight += 25;
    }

    // Daily Journal (20%)
    weightedSum += (hasJournalContent(state.journal[key]) ? 1 : 0) * 20;
    totalWeight += 20;

    return totalWeight === 0 ? 0 : Math.round((weightedSum / totalWeight) * 100);
  }

  function momentumSummary() {
    const today = dateKey();
    const days7 = lastNDays(7, today);
    const scores7 = days7.map(k => ({ key: k, score: dayScore(k) }));
    const todayScore = scores7[scores7.length - 1].score;
    const avg7 = Math.round(scores7.reduce((a, b) => a + b.score, 0) / scores7.length);
    // Momentum blends today's action (45%) with 7-day consistency (55%)
    const momentum = Math.round(todayScore * 0.45 + avg7 * 0.55);
    const bestStreak = Math.max(0, ...activeHabits().map(habitStreak), ...activeRoutines().map(routineStreak));
    return { momentum, todayScore, avg7, scores7, bestStreak, jStreak: journalStreak() };
  }

  function greetingText() {
    const hr = new Date().getHours();
    const part = hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening";
    const name = (state.settings.name || "").trim();
    return name ? `${part}, ${name}` : part;
  }

  function ringSvg(percent, size = 90, stroke = 8) {
    const r = (size - stroke) / 2;
    const c = 2 * Math.PI * r;
    const offset = c - (Math.max(0, Math.min(100, percent)) / 100) * c;
    return `
      <svg class="ring-svg" viewBox="0 0 ${size} ${size}">
        <circle class="ring-track" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"></circle>
        <circle class="ring-fill" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"
          stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"></circle>
      </svg>`;
  }

  /* -------------------- Render Header & Navigation -------------------- */
  function updateHeader() {
    const titles = {
      today: "ColdStart",
      todos: "To-Dos",
      routines: "Timed Routines",
      journal: "Daily Journal",
      score: "Momentum"
    };
    document.getElementById("topbar-title").textContent = titles[currentTab] || "ColdStart";
    document.getElementById("topbar-date").textContent = new Date().toLocaleDateString(undefined, {
      weekday: "long",
      month: "short",
      day: "numeric"
    });
    document.querySelectorAll(".nav-item").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.tab === currentTab);
    });
  }

  function render() {
    updateHeader();
    const root = document.getElementById("main-content");
    if (currentTab === "today") root.innerHTML = renderTodayTab();
    else if (currentTab === "todos") root.innerHTML = renderTodosTab();
    else if (currentTab === "routines") root.innerHTML = renderRoutinesTab();
    else if (currentTab === "journal") root.innerHTML = renderJournalTab();
    else if (currentTab === "score") root.innerHTML = renderScoreTab();
    bindViewEvents();
  }

  /* -------------------- TAB 1: HABITS & DAILY CHECK-INS -------------------- */
  function renderTodayTab() {
    const today = dateKey();
    const summary = momentumSummary();
    const days7 = lastNDays(7, today);
    const habits = activeHabits();
    const doneHabitsToday = habits.filter(h => isHabitDoneOn(h, today)).length;
    const openTodos = activeTodos().filter(t => !t.completed).length;
    const todayJournal = state.journal[today];
    const journalWritten = hasJournalContent(todayJournal);
    const moodObj = MOODS.find(m => m.id === todayJournal?.mood);

    const barsHtml = summary.scores7.map(d => {
      const h = Math.max(12, Math.round((d.score / 100) * 100));
      return `
        <div class="mini-bar-col">
          <div class="mini-bar ${d.key === today ? "active" : ""}" style="height:${h}%"></div>
          <span class="mini-bar-lbl">${shortDay(d.key)}</span>
        </div>`;
    }).join("");

    const habitsHtml = habits.length === 0
      ? `<div class="empty-state">
           <div style="font-size:28px">✨</div>
           <p>No habits yet. Start small with 1–3 daily check-ins.</p>
           <button class="btn-gold" data-action="add-habit">+ Add Habit</button>
         </div>`
      : habits.map(h => {
          const streak = habitStreak(h);
          const doneToday = isHabitDoneOn(h, today);
          const todayVal = habitValueOn(h, today);
          const sub = h.type === "measurable"
            ? `${todayVal} / ${h.target} ${esc(h.unit || "")} today`
            : (doneToday ? "Completed today" : "Tap today to check in");

          const cells = days7.map(k => {
            const val = habitValueOn(h, k);
            const done = isHabitDoneOn(h, k);
            const partial = !done && h.type === "measurable" && val > 0;
            const inner = done
              ? "✓"
              : (partial ? (val >= 100 ? "…" : String(val)) : "");
            return `
              <div class="day-cell ${k === today ? "is-today" : ""}">
                <span class="day-lbl">${shortDay(k)}</span>
                <button type="button" class="day-box ${done ? "checked" : partial ? "partial" : ""}"
                  data-action="toggle-checkin" data-id="${esc(h.id)}" data-day="${k}"
                  aria-label="${esc(h.name)} on ${k}">
                  ${inner}
                </button>
              </div>`;
          }).join("");

          return `
            <article class="habit-card ${doneToday ? "done-today" : ""}" style="--h-accent:${esc(h.color || "#f5b942")}">
              <div class="habit-top">
                <div class="habit-info">
                  <div class="habit-emoji">${esc(h.emoji || "🔥")}</div>
                  <div class="habit-title-wrap">
                    <div class="habit-name">${esc(h.name)}</div>
                    <div class="habit-meta">${sub}</div>
                  </div>
                </div>
                <div class="habit-right">
                  <span class="streak-badge ${streak > 0 ? "hot" : ""}">🔥 ${streak}</span>
                  <button type="button" class="icon-btn" style="width:32px;height:32px;border-radius:9px"
                    data-action="edit-habit" data-id="${esc(h.id)}" aria-label="Edit habit">⋯</button>
                </div>
              </div>
              <div class="habit-days">${cells}</div>
            </article>`;
        }).join("");

    return `
      <section class="card hero-card">
        <div class="ring-wrap" data-action="go-tab" data-tab="score" style="cursor:pointer">
          ${ringSvg(summary.momentum, 90, 8)}
          <div class="ring-value">
            <span class="ring-number">${summary.momentum}</span>
            <span class="ring-label">Score</span>
          </div>
        </div>
        <div class="hero-copy">
          <h2>${esc(greetingText())}</h2>
          <p>${doneHabitsToday}/${habits.length} habits · ${openTodos} open to-dos</p>
          <div class="mini-bars">${barsHtml}</div>
        </div>
      </section>

      <button type="button" class="journal-banner" data-action="go-tab" data-tab="journal">
        <div>
          <div class="journal-banner-title">${journalWritten ? `${moodObj ? moodObj.emoji + " " : "📖 "}Today's Journal Logged` : "✍️ Daily Micro-Journal"}</div>
          <div class="journal-banner-sub">${journalWritten
            ? esc(todayJournal.win || todayJournal.note || todayJournal.grateful || "Tap to add a quick thought")
            : "Take 30 seconds to log today's mood & highlight"}</div>
        </div>
        <span style="color:var(--gold);font-weight:700;font-size:13px">${journalWritten ? "View →" : "Write →"}</span>
      </button>

      <div class="section-head">
        <div>
          <h3 class="section-title">Daily Habits</h3>
        </div>
        <button type="button" class="btn-gold btn-sm" data-action="add-habit">+ Habit</button>
      </div>
      ${habitsHtml}
    `;
  }

  /* -------------------- TAB 2: TO-DOS -------------------- */
  function renderTodosTab() {
    const today = dateKey();
    const todos = activeTodos();
    const open = todos
      .filter(t => !t.completed)
      .sort((a, b) => (b.starred ? 1 : 0) - (a.starred ? 1 : 0) || b.createdAt - a.createdAt);
    const done = todos
      .filter(t => t.completed)
      .sort((a, b) => (b.completedAt || b.createdAt) - (a.completedAt || a.createdAt));

    const renderItem = t => {
      const overdue = !t.completed && t.due && t.due < today;
      return `
        <div class="todo-item ${t.completed ? "completed" : ""}">
          <button type="button" class="todo-check" data-action="toggle-todo" data-id="${esc(t.id)}" aria-label="Toggle to-do">✓</button>
          <div class="todo-body" data-action="edit-todo" data-id="${esc(t.id)}">
            <div class="todo-text">${esc(t.text)}</div>
            ${t.due ? `<div class="todo-due ${overdue ? "overdue" : ""}">${overdue ? "Overdue · " : "Due · "}${esc(formatPrettyDate(t.due))}</div>` : ""}
          </div>
          <button type="button" class="star-btn ${t.starred ? "starred" : ""}" data-action="star-todo" data-id="${esc(t.id)}" aria-label="Star to-do">
            ${t.starred ? "★" : "☆"}
          </button>
          <button type="button" class="star-btn" data-action="delete-todo" data-id="${esc(t.id)}" aria-label="Delete to-do">✕</button>
        </div>`;
    };

    return `
      <form id="todo-add-form" class="card" style="padding:13px">
        <div class="todo-add-bar">
          <input id="todo-input" class="input" type="text" placeholder="Add a to-do..." autocomplete="off" />
          <button type="submit" class="btn-gold">Add</button>
        </div>
        <div class="todo-options-row" style="margin-bottom:0">
          <input id="todo-due-input" class="input" type="date" style="height:34px;font-size:12px;flex:1" />
          <button type="button" id="todo-star-toggle" class="btn-ghost btn-sm" data-starred="0">☆ Priority</button>
        </div>
      </form>

      <div class="section-head">
        <h3 class="section-title">Open (${open.length})</h3>
      </div>
      ${open.length === 0
        ? `<div class="empty-state"><div style="font-size:26px">✅</div><p>All clear! Enjoy your focus.</p></div>`
        : open.map(renderItem).join("")}

      ${done.length > 0 ? `
        <div class="section-head" style="margin-top:18px">
          <button type="button" class="btn-ghost btn-sm" data-action="toggle-done-todos">
            ${showCompletedTodos ? "▾" : "▸"} Completed (${done.length})
          </button>
          <button type="button" class="btn-danger btn-sm" data-action="clear-done-todos">Clear</button>
        </div>
        ${showCompletedTodos ? done.map(renderItem).join("") : ""}
      ` : ""}
    `;
  }

  /* -------------------- TAB 3: TIMED ROUTINES -------------------- */
  function formatDuration(sec) {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    if (m === 0) return `${r}s`;
    if (r === 0) return `${m}m`;
    return `${m}m ${r}s`;
  }

  function formatClock(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function renderRoutinesTab() {
    const today = dateKey();
    const routines = activeRoutines();
    const listHtml = routines.length === 0
      ? `<div class="empty-state">
           <div style="font-size:28px">⏱️</div>
           <p>Build a timed morning, focus, or wind-down routine.</p>
           <button class="btn-gold" data-action="add-routine">+ Create Routine</button>
         </div>`
      : routines.map(r => {
          const totalSec = r.steps.reduce((a, s) => a + (Number(s.seconds) || 0), 0);
          const doneToday = Boolean(r.completions?.[today]);
          const streak = routineStreak(r);
          return `
            <article class="routine-card" style="--r-accent:${esc(r.color || "#f5b942")}">
              <div class="routine-head">
                <div class="habit-info">
                  <div class="habit-emoji">${esc(r.emoji || "⏱️")}</div>
                  <div class="habit-title-wrap">
                    <div class="habit-name">${esc(r.name)}</div>
                    <div class="habit-meta">${r.steps.length} steps · ${formatDuration(totalSec)} ${doneToday ? "· Done today ✓" : ""}</div>
                  </div>
                </div>
                <span class="streak-badge ${streak > 0 ? "hot" : ""}">🔥 ${streak}</span>
              </div>
              <div class="routine-steps-preview">
                ${r.steps.map(s => `<span class="step-chip">${esc(s.title)} · ${s.seconds > 0 ? formatDuration(s.seconds) : "Check"}</span>`).join("")}
              </div>
              <div class="routine-actions">
                <button type="button" class="btn-gold btn-sm" style="flex:1" data-action="play-routine" data-id="${esc(r.id)}">
                  ▶ ${doneToday ? "Run Again" : "Start Routine"}
                </button>
                <button type="button" class="btn-ghost btn-sm" data-action="edit-routine" data-id="${esc(r.id)}">Edit</button>
              </div>
            </article>`;
        }).join("");

    return `
      <div class="section-head">
        <div>
          <h3 class="section-title">Your Routines</h3>
          <span class="section-meta">Step-by-step countdown player</span>
        </div>
        <button type="button" class="btn-gold btn-sm" data-action="add-routine">+ Routine</button>
      </div>
      ${listHtml}
    `;
  }

  /* -------------------- TAB 4: DAILY MICRO-JOURNAL -------------------- */
  function renderJournalTab() {
    const today = dateKey();
    const days14 = lastNDays(14, today);
    const entry = state.journal[selectedJournalDate] || { mood: "", win: "", grateful: "", focus: "", note: "" };

    const stripHtml = days14.map(k => {
      const dt = parseDateKey(k);
      const has = hasJournalContent(state.journal[k]);
      return `
        <button type="button" class="date-pill ${k === selectedJournalDate ? "active" : ""}"
          data-action="select-journal-date" data-day="${k}">
          <span class="date-pill-dow">${shortDay(k)}</span>
          <span class="date-pill-num">${dt.getDate()}</span>
          ${has ? `<span class="date-pill-dot"></span>` : `<span style="height:7px"></span>`}
        </button>`;
    }).join("");

    const moodsHtml = MOODS.map(m => `
      <button type="button" class="mood-btn ${entry.mood === m.id ? "active" : ""}"
        data-action="set-mood" data-mood="${m.id}">
        <span class="mood-emoji">${m.emoji}</span>
        <span>${m.label}</span>
      </button>`).join("");

    const recentKeys = Object.keys(state.journal)
      .filter(k => hasJournalContent(state.journal[k]))
      .sort((a, b) => b.localeCompare(a))
      .slice(0, 12);

    const words = [entry.win, entry.grateful, entry.focus, entry.note]
      .join(" ").trim().split(/\s+/).filter(Boolean).length;

    const timelineHtml = recentKeys.length === 0
      ? `<div class="empty-state"><p>Your saved daily notes will appear here.</p></div>`
      : recentKeys.map(k => {
          const e = state.journal[k];
          const mood = MOODS.find(m => m.id === e.mood);
          const snippet = [e.win, e.grateful, e.note, e.focus].filter(Boolean).join(" · ");
          return `
            <button type="button" class="timeline-entry" data-action="select-journal-date" data-day="${k}">
              <div class="timeline-head">
                <span class="timeline-date">${esc(formatPrettyDate(k))}</span>
                <span>${mood ? `${mood.emoji} ${mood.label}` : ""}</span>
              </div>
              <div class="timeline-snippet">${esc(snippet || "Mood check-in")}</div>
            </button>`;
        }).join("");

    return `
      <div class="date-strip" id="journal-date-strip">${stripHtml}</div>

      <section class="card">
        <div class="section-head" style="margin:0 0 8px">
          <h3 class="section-title">${esc(formatPrettyDate(selectedJournalDate))}</h3>
          <span class="streak-badge ${journalStreak() > 0 ? "hot" : ""}">📖 ${journalStreak()}d</span>
        </div>

        <label class="prompt-label">How do you feel?</label>
        <div class="mood-row">${moodsHtml}</div>

        <div class="prompt-group">
          <label class="prompt-label" for="j-win">Highlight / win of the day</label>
          <input id="j-win" class="input" type="text" data-jfield="win"
            placeholder="One small thing that went well..." value="${esc(entry.win || "")}" />
        </div>

        <div class="prompt-group">
          <label class="prompt-label" for="j-grateful">Grateful for</label>
          <input id="j-grateful" class="input" type="text" data-jfield="grateful"
            placeholder="Something you appreciate today..." value="${esc(entry.grateful || "")}" />
        </div>

        <div class="prompt-group">
          <label class="prompt-label" for="j-focus">One focus for tomorrow</label>
          <input id="j-focus" class="input" type="text" data-jfield="focus"
            placeholder="Your #1 priority next..." value="${esc(entry.focus || "")}" />
        </div>

        <div class="prompt-group" style="margin-bottom:4px">
          <label class="prompt-label" for="j-note">Quick reflection</label>
          <textarea id="j-note" class="textarea" data-jfield="note"
            placeholder="Clear your head in a few lines...">${esc(entry.note || "")}</textarea>
        </div>

        <div class="journal-status">
          <span id="journal-word-count">${words} ${words === 1 ? "word" : "words"}</span>
          <span id="journal-saved-label" style="color:var(--gold)">Saved locally ✓</span>
        </div>
      </section>

      <div class="section-head" style="margin-top:16px">
        <h3 class="section-title">Recent Entries</h3>
        <span class="section-meta">${recentKeys.length} saved</span>
      </div>
      ${timelineHtml}
    `;
  }

  /* -------------------- TAB 5: MOMENTUM SCORE -------------------- */
  function renderScoreTab() {
    const today = dateKey();
    const summary = momentumSummary();
    const days14 = lastNDays(14, today);
    const series = days14.map(k => ({ key: k, score: dayScore(k) }));

    // Build SVG area chart
    const W = 320, H = 135, padX = 12, padY = 14;
    const stepX = (W - padX * 2) / (series.length - 1);
    const pts = series.map((d, i) => {
      const x = padX + i * stepX;
      const y = H - padY - (d.score / 100) * (H - padY * 2);
      return { ...d, x, y };
    });
    const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${H - padY} L${pts[0].x.toFixed(1)},${H - padY} Z`;

    const activePt = pts.find(p => p.key === selectedScoreDay) || pts[pts.length - 1];

    const habits = activeHabits();
    const breakdownHtml = habits.length === 0
      ? `<p class="section-meta">Add habits to see 14-day consistency breakdown.</p>`
      : habits.map(h => {
          const hits = days14.filter(k => isHabitDoneOn(h, k)).length;
          const pct = Math.round((hits / days14.length) * 100);
          return `
            <div class="breakdown-row">
              <span class="breakdown-name">${esc(h.emoji || "🔥")} ${esc(h.name)}</span>
              <div class="breakdown-track">
                <div class="breakdown-fill" style="width:${pct}%;background:${esc(h.color || "#f5b942")}"></div>
              </div>
              <span class="breakdown-pct">${pct}%</span>
            </div>`;
        }).join("");

    return `
      <section class="card" style="text-align:center;background:radial-gradient(circle at 50% 20%, rgba(245,185,66,0.16), transparent 60%), var(--bg-card);border-color:rgba(245,185,66,0.24)">
        <div class="ring-wrap ring-wrap--lg">
          ${ringSvg(summary.momentum, 158, 12)}
          <div class="ring-value">
            <span class="ring-number">${summary.momentum}</span>
            <span class="ring-label">Momentum</span>
          </div>
        </div>
        <p class="section-meta" style="margin:0">Blends today (${summary.todayScore}%) + 7-day consistency (${summary.avg7}%)</p>
      </section>

      <div class="stat-grid">
        <div class="stat-card">
          <div class="stat-label">Today</div>
          <div class="stat-val">${summary.todayScore}%</div>
          <div class="stat-sub">Habits · Routines · Journal</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">7-Day Avg</div>
          <div class="stat-val">${summary.avg7}%</div>
          <div class="stat-sub">Rolling consistency</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Best Streak</div>
          <div class="stat-val">🔥 ${summary.bestStreak}</div>
          <div class="stat-sub">Active habit/routine</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Journal Streak</div>
          <div class="stat-val">📖 ${summary.jStreak}</div>
          <div class="stat-sub">Consecutive days</div>
        </div>
      </div>

      <section class="card">
        <div class="section-head" style="margin:0 0 6px">
          <h3 class="section-title">14-Day Trend</h3>
          <span class="section-meta" style="color:var(--gold-bright)">${esc(formatPrettyDate(activePt.key))}: ${activePt.score}%</span>
        </div>
        <div class="chart-box">
          <svg viewBox="0 0 ${W} ${H}" width="100%" height="100%">
            <defs>
              <linearGradient id="goldArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#f5b942" stop-opacity="0.42"></stop>
                <stop offset="100%" stop-color="#f5b942" stop-opacity="0.0"></stop>
              </linearGradient>
            </defs>
            <line x1="${padX}" y1="${H - padY}" x2="${W - padX}" y2="${H - padY}" stroke="#262118" stroke-width="1"></line>
            <line x1="${padX}" y1="${H / 2}" x2="${W - padX}" y2="${H / 2}" stroke="#1c1812" stroke-dasharray="3 3" stroke-width="1"></line>
            <path d="${areaPath}" fill="url(#goldArea)"></path>
            <path d="${linePath}" fill="none" stroke="#f5b942" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"></path>
            ${pts.map(p => `
              <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.key === activePt.key ? 5.5 : 3.2}"
                fill="${p.key === activePt.key ? "#ffd16a" : "#f5b942"}"
                stroke="#000000" stroke-width="1.5"
                style="cursor:pointer" data-action="select-score-day" data-day="${p.key}"></circle>
            `).join("")}
          </svg>
        </div>
      </section>

      <section class="card">
        <div class="section-head" style="margin:0 0 12px">
          <h3 class="section-title">Habit Consistency (14d)</h3>
        </div>
        ${breakdownHtml}
      </section>
    `;
  }

  /* -------------------- Modals -------------------- */
  function openModal(html) {
    const root = document.getElementById("modal-root");
    root.innerHTML = `<div class="modal-sheet">${html}</div>`;
    root.classList.remove("hidden");
  }

  function closeModal() {
    if (player && player.interval) {
      clearInterval(player.interval);
    }
    player = null;
    const root = document.getElementById("modal-root");
    root.classList.add("hidden");
    root.innerHTML = "";
  }

  function openHabitModal(habitId = null) {
    const existing = habitId ? state.habits.find(h => h.id === habitId && !h.deletedAt) : null;
    const h = existing || { name: "", emoji: "🔥", color: "#f5b942", type: "yes_no", target: 1, unit: "" };

    openModal(`
      <div class="modal-head">
        <h3 class="modal-title">${existing ? "Edit Habit" : "New Habit"}</h3>
        <button type="button" class="icon-btn" data-action="close-modal">✕</button>
      </div>
      <form id="habit-form">
        <div class="field">
          <label>Habit Name</label>
          <input id="hf-name" class="input" type="text" required maxlength="40" placeholder="e.g. Read 20 pages" value="${esc(h.name)}" />
        </div>
        <div class="field">
          <label>Icon</label>
          <div class="emoji-row">
            ${EMOJIS.map(em => `<button type="button" class="emoji-chip ${h.emoji === em ? "active" : ""}" data-pick-emoji="${em}">${em}</button>`).join("")}
          </div>
          <input id="hf-emoji" type="hidden" value="${esc(h.emoji)}" />
        </div>
        <div class="field">
          <label>Accent Color</label>
          <div class="swatch-row">
            ${COLORS.map(col => `<button type="button" class="swatch ${h.color === col ? "active" : ""}" style="background:${col}" data-pick-color="${col}"></button>`).join("")}
          </div>
          <input id="hf-color" type="hidden" value="${esc(h.color)}" />
        </div>
        <div class="field">
          <label>Tracking Type</label>
          <select id="hf-type" class="input">
            <option value="yes_no" ${h.type === "yes_no" ? "selected" : ""}>Yes / No Check-in</option>
            <option value="measurable" ${h.type === "measurable" ? "selected" : ""}>Measurable Target (e.g. min, pages)</option>
          </select>
        </div>
        <div id="hf-measure-fields" class="field-row ${h.type === "measurable" ? "" : "hidden"}" style="${h.type === "measurable" ? "" : "display:none"}">
          <div class="field">
            <label>Daily Target</label>
            <input id="hf-target" class="input" type="number" min="1" step="any" value="${esc(h.target || 10)}" />
          </div>
          <div class="field">
            <label>Unit</label>
            <input id="hf-unit" class="input" type="text" maxlength="16" placeholder="min, pages, L" value="${esc(h.unit || "")}" />
          </div>
        </div>
        <div class="modal-footer">
          ${existing ? `<button type="button" class="btn-danger" style="margin-right:auto" id="hf-delete">Delete</button>` : ""}
          <button type="button" class="btn-ghost" data-action="close-modal">Cancel</button>
          <button type="submit" class="btn-gold">Save</button>
        </div>
      </form>
    `);

    const sheet = document.querySelector(".modal-sheet");
    sheet.querySelectorAll("[data-pick-emoji]").forEach(btn => {
      btn.addEventListener("click", () => {
        sheet.querySelectorAll("[data-pick-emoji]").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        sheet.querySelector("#hf-emoji").value = btn.dataset.pickEmoji;
      });
    });
    sheet.querySelectorAll("[data-pick-color]").forEach(btn => {
      btn.addEventListener("click", () => {
        sheet.querySelectorAll("[data-pick-color]").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        sheet.querySelector("#hf-color").value = btn.dataset.pickColor;
      });
    });
    const typeSel = sheet.querySelector("#hf-type");
    typeSel.addEventListener("change", () => {
      sheet.querySelector("#hf-measure-fields").style.display = typeSel.value === "measurable" ? "grid" : "none";
    });
    if (existing) {
      sheet.querySelector("#hf-delete").addEventListener("click", () => {
        const now = Date.now();
        existing.deletedAt = now;
        existing.updatedAt = now;
        saveState();
        closeModal();
        render();
        showToast("Habit deleted");
      });
    }
    sheet.querySelector("#habit-form").addEventListener("submit", e => {
      e.preventDefault();
      const name = sheet.querySelector("#hf-name").value.trim();
      if (!name) return;
      const type = typeSel.value;
      const target = type === "measurable" ? Math.max(1, Number(sheet.querySelector("#hf-target").value) || 1) : 1;
      const unit = type === "measurable" ? sheet.querySelector("#hf-unit").value.trim() : "";
      const emoji = sheet.querySelector("#hf-emoji").value || "🔥";
      const color = sheet.querySelector("#hf-color").value || "#f5b942";
      const now = Date.now();
      if (existing) {
        Object.assign(existing, { name, emoji, color, type, target, unit, updatedAt: now });
      } else {
        state.habits.push({ id: uid("hab"), name, emoji, color, type, target, unit, checkins: {}, updatedAt: now, deletedAt: null });
      }
      saveState();
      closeModal();
      render();
      showToast(existing ? "Habit updated" : "Habit created");
    });
  }

  function openMeasureModal(habit, day) {
    const cur = habitValueOn(habit, day);
    openModal(`
      <div class="modal-head">
        <h3 class="modal-title">${esc(habit.emoji)} ${esc(habit.name)}</h3>
        <button type="button" class="icon-btn" data-action="close-modal">✕</button>
      </div>
      <p class="section-meta" style="margin:0 0 12px">${esc(formatPrettyDate(day))} · Goal: ${habit.target} ${esc(habit.unit)}</p>
      <form id="measure-form">
        <div class="field">
          <label>Value (${esc(habit.unit || "units")})</label>
          <input id="mf-val" class="input" type="number" min="0" step="any" value="${cur}" autofocus />
        </div>
        <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap">
          <button type="button" class="btn-ghost btn-sm" data-quick-add="1">+1</button>
          <button type="button" class="btn-ghost btn-sm" data-quick-add="5">+5</button>
          <button type="button" class="btn-ghost btn-sm" data-quick-add="${habit.target}">Hit Goal (${habit.target})</button>
          <button type="button" class="btn-danger btn-sm" data-quick-set="0">Clear</button>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn-ghost" data-action="close-modal">Cancel</button>
          <button type="submit" class="btn-gold">Save</button>
        </div>
      </form>
    `);
    const sheet = document.querySelector(".modal-sheet");
    const inp = sheet.querySelector("#mf-val");
    sheet.querySelectorAll("[data-quick-add]").forEach(btn => {
      btn.addEventListener("click", () => {
        const inc = Number(btn.dataset.quickAdd);
        if (inc === Number(habit.target)) inp.value = String(habit.target);
        else inp.value = String((Number(inp.value) || 0) + inc);
      });
    });
    sheet.querySelector("[data-quick-set='0']").addEventListener("click", () => { inp.value = "0"; });
    sheet.querySelector("#measure-form").addEventListener("submit", e => {
      e.preventDefault();
      const val = Math.max(0, Number(inp.value) || 0);
      habit.checkins = habit.checkins || {};
      if (val <= 0) delete habit.checkins[day];
      else habit.checkins[day] = val;
      saveState(habit);
      closeModal();
      render();
    });
  }

  function openRoutineModal(routineId = null) {
    const existing = routineId ? state.routines.find(r => r.id === routineId && !r.deletedAt) : null;
    const r = existing || {
      name: "",
      emoji: "⏱️",
      color: "#f5b942",
      steps: [{ id: uid("st"), title: "Step 1", seconds: 120 }]
    };
    let steps = r.steps.map(s => ({ ...s }));

    function renderStepRows() {
      const box = document.querySelector("#rf-steps");
      if (!box) return;
      box.innerHTML = steps.map((s, idx) => `
        <div class="step-editor-row">
          <input class="input" style="height:36px" type="text" placeholder="Step name" value="${esc(s.title)}" data-step-title="${idx}" />
          <input class="input" style="height:36px" type="number" min="0" placeholder="Sec" value="${s.seconds}" data-step-sec="${idx}" title="Seconds (0 = untimed)" />
          <button type="button" class="btn-danger btn-sm" style="width:34px;padding:0" data-step-del="${idx}">✕</button>
        </div>`).join("");
      box.querySelectorAll("[data-step-title]").forEach(el => {
        el.addEventListener("input", () => { steps[Number(el.dataset.stepTitle)].title = el.value; });
      });
      box.querySelectorAll("[data-step-sec]").forEach(el => {
        el.addEventListener("input", () => { steps[Number(el.dataset.stepSec)].seconds = Math.max(0, Math.round(Number(el.value) || 0)); });
      });
      box.querySelectorAll("[data-step-del]").forEach(el => {
        el.addEventListener("click", () => {
          if (steps.length <= 1) return;
          steps.splice(Number(el.dataset.stepDel), 1);
          renderStepRows();
        });
      });
    }

    openModal(`
      <div class="modal-head">
        <h3 class="modal-title">${existing ? "Edit Routine" : "New Timed Routine"}</h3>
        <button type="button" class="icon-btn" data-action="close-modal">✕</button>
      </div>
      <form id="routine-form">
        <div class="field">
          <label>Routine Name</label>
          <input id="rf-name" class="input" type="text" required maxlength="40" placeholder="e.g. Evening Reset" value="${esc(r.name)}" />
        </div>
        <div class="field">
          <label>Icon</label>
          <div class="emoji-row">
            ${EMOJIS.map(em => `<button type="button" class="emoji-chip ${r.emoji === em ? "active" : ""}" data-pick-emoji="${em}">${em}</button>`).join("")}
          </div>
          <input id="rf-emoji" type="hidden" value="${esc(r.emoji)}" />
        </div>
        <div class="field">
          <label>Accent Color</label>
          <div class="swatch-row">
            ${COLORS.map(col => `<button type="button" class="swatch ${r.color === col ? "active" : ""}" style="background:${col}" data-pick-color="${col}"></button>`).join("")}
          </div>
          <input id="rf-color" type="hidden" value="${esc(r.color)}" />
        </div>
        <div class="field">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
            <label style="margin:0">Steps (Title &amp; Seconds)</label>
            <button type="button" class="btn-ghost btn-sm" id="rf-add-step">+ Step</button>
          </div>
          <div id="rf-steps"></div>
        </div>
        <div class="modal-footer">
          ${existing ? `<button type="button" class="btn-danger" style="margin-right:auto" id="rf-delete">Delete</button>` : ""}
          <button type="button" class="btn-ghost" data-action="close-modal">Cancel</button>
          <button type="submit" class="btn-gold">Save</button>
        </div>
      </form>
    `);

    const sheet = document.querySelector(".modal-sheet");
    renderStepRows();
    sheet.querySelector("#rf-add-step").addEventListener("click", () => {
      steps.push({ id: uid("st"), title: `Step ${steps.length + 1}`, seconds: 60 });
      renderStepRows();
    });
    sheet.querySelectorAll("[data-pick-emoji]").forEach(btn => {
      btn.addEventListener("click", () => {
        sheet.querySelectorAll("[data-pick-emoji]").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        sheet.querySelector("#rf-emoji").value = btn.dataset.pickEmoji;
      });
    });
    sheet.querySelectorAll("[data-pick-color]").forEach(btn => {
      btn.addEventListener("click", () => {
        sheet.querySelectorAll("[data-pick-color]").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        sheet.querySelector("#rf-color").value = btn.dataset.pickColor;
      });
    });
    if (existing) {
      sheet.querySelector("#rf-delete").addEventListener("click", () => {
        const now = Date.now();
        existing.deletedAt = now;
        existing.updatedAt = now;
        saveState();
        closeModal();
        render();
        showToast("Routine deleted");
      });
    }
    sheet.querySelector("#routine-form").addEventListener("submit", e => {
      e.preventDefault();
      const name = sheet.querySelector("#rf-name").value.trim();
      const cleanedSteps = steps.map(s => ({ id: s.id || uid("st"), title: s.title.trim() || "Step", seconds: Math.max(0, Number(s.seconds) || 0) }));
      if (!name || cleanedSteps.length === 0) return;
      const emoji = sheet.querySelector("#rf-emoji").value || "⏱️";
      const color = sheet.querySelector("#rf-color").value || "#f5b942";
      const now = Date.now();
      if (existing) {
        Object.assign(existing, { name, emoji, color, steps: cleanedSteps, updatedAt: now });
      } else {
        state.routines.push({ id: uid("rtn"), name, emoji, color, steps: cleanedSteps, completions: {}, updatedAt: now, deletedAt: null });
      }
      saveState();
      closeModal();
      render();
      showToast(existing ? "Routine updated" : "Routine created");
    });
  }

  function openRoutinePlayer(routineId) {
    const routine = state.routines.find(r => r.id === routineId && !r.deletedAt);
    if (!routine || routine.steps.length === 0) return;

    player = {
      routine,
      idx: 0,
      remaining: Number(routine.steps[0].seconds) || 0,
      total: Number(routine.steps[0].seconds) || 0,
      running: false,
      interval: null
    };

    function finishRoutine() {
      if (player.interval) clearInterval(player.interval);
      player.running = false;
      routine.completions = routine.completions || {};
      routine.completions[dateKey()] = true;
      saveState(routine);
      playChime("finish");
      closeModal();
      render();
      showToast(`Completed "${routine.name}"! 🔥`);
    }

    function advanceStep(delta) {
      if (player.interval) clearInterval(player.interval);
      player.running = false;
      const next = player.idx + delta;
      if (next >= routine.steps.length) {
        finishRoutine();
        return;
      }
      if (next < 0) return;
      player.idx = next;
      player.total = Number(routine.steps[next].seconds) || 0;
      player.remaining = player.total;
      drawPlayer();
    }

    function toggleRun() {
      if (player.total === 0) {
        advanceStep(1);
        return;
      }
      if (player.running) {
        clearInterval(player.interval);
        player.interval = null;
        player.running = false;
      } else {
        player.running = true;
        player.interval = setInterval(() => {
          player.remaining -= 1;
          if (player.remaining <= 0) {
            player.remaining = 0;
            playChime("step");
            advanceStep(1);
          } else {
            drawPlayer();
          }
        }, 1000);
      }
      drawPlayer();
    }

    function drawPlayer() {
      const step = routine.steps[player.idx];
      const pct = player.total > 0 ? Math.round(((player.total - player.remaining) / player.total) * 100) : 100;
      openModal(`
        <div class="modal-head">
          <h3 class="modal-title">${esc(routine.emoji)} ${esc(routine.name)}</h3>
          <button type="button" class="icon-btn" data-action="close-modal">✕</button>
        </div>
        <div class="player-center">
          <div class="player-step-meta">Step ${player.idx + 1} of ${routine.steps.length}</div>
          <h2 class="player-step-title">${esc(step.title)}</h2>
          <div class="ring-wrap ring-wrap--lg">
            ${ringSvg(pct, 158, 12)}
            <div class="ring-value">
              <span class="player-time">${player.total > 0 ? formatClock(player.remaining) : "✓"}</span>
              <span class="ring-label">${player.total > 0 ? (player.running ? "Running" : "Paused") : "Untimed"}</span>
            </div>
          </div>
          <div class="player-controls">
            ${player.idx > 0 ? `<button type="button" class="btn-ghost" id="pl-prev">← Back</button>` : ""}
            <button type="button" class="btn-gold" id="pl-toggle" style="min-width:128px">
              ${player.total === 0 ? "Complete Step" : (player.running ? "⏸ Pause" : "▶ Start")}
            </button>
            ${player.total > 0 ? `<button type="button" class="btn-ghost" id="pl-plus">+30s</button>` : ""}
            <button type="button" class="btn-ghost" id="pl-next">${player.idx === routine.steps.length - 1 ? "Finish ✓" : "Next →"}</button>
          </div>
        </div>
      `);
      const sheet = document.querySelector(".modal-sheet");
      sheet.querySelector("#pl-toggle").addEventListener("click", toggleRun);
      sheet.querySelector("#pl-next").addEventListener("click", () => advanceStep(1));
      const prevBtn = sheet.querySelector("#pl-prev");
      if (prevBtn) prevBtn.addEventListener("click", () => advanceStep(-1));
      const plusBtn = sheet.querySelector("#pl-plus");
      if (plusBtn) {
        plusBtn.addEventListener("click", () => {
          player.remaining += 30;
          player.total += 30;
          drawPlayer();
        });
      }
    }

    drawPlayer();
  }

  function syncBadgeMeta(info) {
    if (!info || !info.signedIn) {
      return info?.status === "offline"
        ? { label: "Offline", cls: "sync-badge--offline" }
        : { label: "Local Only", cls: "sync-badge--idle" };
    }
    if (info.status === "syncing") return { label: "Syncing...", cls: "sync-badge--syncing" };
    if (info.status === "synced") return { label: "Synced", cls: "sync-badge--synced" };
    if (info.status === "offline") return { label: "Offline", cls: "sync-badge--offline" };
    if (info.status === "error") return { label: "Error", cls: "sync-badge--error" };
    return { label: "Connected", cls: "sync-badge--syncing" };
  }

  function updateSyncStatusUI(info) {
    const pill = document.getElementById("sync-status-pill");
    if (pill) {
      pill.classList.remove("is-synced", "is-error");
      if (!info || !info.signedIn) {
        pill.textContent = "Offline";
        pill.title = "100% local on-device storage";
      } else if (info.status === "syncing") {
        pill.textContent = "Syncing…";
        pill.title = "Syncing with Supabase";
      } else if (info.status === "synced") {
        pill.textContent = "Synced";
        pill.classList.add("is-synced");
        pill.title = `Cloud synced (${window.ColdStartCloud?.formatRelativeTime(info.lastSyncedAt) || "Just now"})`;
      } else if (info.status === "error") {
        pill.textContent = "Sync Err";
        pill.classList.add("is-error");
        pill.title = info.errorMessage || "Cloud sync error";
      } else if (info.status === "offline") {
        pill.textContent = "Offline";
        pill.title = "Offline — changes saved locally and will sync when online";
      } else {
        pill.textContent = "Cloud";
        pill.title = "Connected to Supabase Cloud Sync";
      }
    }

    const badge = document.getElementById("cs-live-badge");
    if (badge) {
      const meta = syncBadgeMeta(info);
      badge.className = `sync-badge ${meta.cls}`;
      badge.textContent = meta.label;
    }

    const lastEl = document.getElementById("cs-last-synced");
    if (lastEl && window.ColdStartCloud) {
      lastEl.textContent = `Last synced: ${window.ColdStartCloud.formatRelativeTime(info?.lastSyncedAt)}`;
    }

    const errEl = document.getElementById("cs-sync-error");
    if (errEl) {
      if (info?.status === "error" && info.errorMessage) {
        errEl.textContent = info.errorMessage;
        errEl.classList.remove("hidden");
      } else {
        errEl.textContent = "";
        errEl.classList.add("hidden");
      }
    }

    const syncBtn = document.getElementById("cs-sync-now");
    if (syncBtn) {
      syncBtn.disabled = info?.status === "syncing";
      syncBtn.textContent = info?.status === "syncing" ? "Syncing..." : "Sync Now";
    }
  }

  function renderCloudSyncSection(container) {
    const cloud = window.ColdStartCloud;
    if (!cloud || !container) return;

    const info = cloud.getStatus();
    const cfg = cloud.getConfig();
    const badge = syncBadgeMeta(info);

    if (info.signedIn && info.user) {
      container.innerHTML = `
        <section class="sync-card" aria-label="Cloud Sync">
          <div class="sync-card-head">
            <h4 class="sync-card-title">Cloud Sync (Supabase)</h4>
            <span id="cs-live-badge" class="sync-badge ${badge.cls}">${esc(badge.label)}</span>
          </div>
          <div class="sync-user-box">
            <div class="sync-user-email">${esc(info.user.email || info.user.id)}</div>
            <div id="cs-last-synced" class="sync-meta">Last synced: ${esc(cloud.formatRelativeTime(info.lastSyncedAt))}</div>
          </div>
          <div id="cs-sync-error" class="sync-msg sync-msg--error ${info.status === "error" && info.errorMessage ? "" : "hidden"}">${esc(info.errorMessage || "")}</div>
          <div class="sync-row" style="margin-top:10px">
            <button type="button" class="btn-gold btn-sm" id="cs-sync-now" style="flex:1" ${info.status === "syncing" ? "disabled" : ""}>
              ${info.status === "syncing" ? "Syncing..." : "Sync Now"}
            </button>
            <button type="button" class="btn-danger btn-sm" id="cs-sign-out">Sign Out</button>
          </div>
        </section>
      `;

      container.querySelector("#cs-sync-now").addEventListener("click", async () => {
        const res = await cloud.syncNow();
        if (res.ok) {
          render();
          showToast("Cloud sync complete ✓");
        } else if (res.offline) {
          showToast("Offline — will sync when connected");
        } else if (res.error) {
          showToast(res.error);
        }
      });

      container.querySelector("#cs-sign-out").addEventListener("click", async () => {
        await cloud.signOut();
        renderCloudSyncSection(container);
        showToast("Signed out (local data kept)");
      });
      return;
    }

    const hasCreds = Boolean(cfg.url && cfg.anonKey);
    container.innerHTML = `
      <section class="sync-card" aria-label="Cloud Sync">
        <div class="sync-card-head">
          <h4 class="sync-card-title">Cloud Sync (Supabase)</h4>
          <span id="cs-live-badge" class="sync-badge ${badge.cls}">${esc(badge.label)}</span>
        </div>

        <details class="sync-details" ${hasCreds ? "" : "open"}>
          <summary>
            <span>Supabase Project Settings</span>
            <span style="font-size:11px;color:var(--text-muted)">${hasCreds ? "Configured ▾" : "Setup ▾"}</span>
          </summary>
          <div class="sync-details-body">
            <div>
              <label for="cs-url" style="font-size:11px;color:var(--text-muted);margin-bottom:4px;display:block">Supabase Project URL</label>
              <input id="cs-url" class="input" type="url" style="height:36px;font-size:12px" placeholder="https://your-project.supabase.co" value="${esc(cfg.url)}" />
            </div>
            <div>
              <label for="cs-anon-key" style="font-size:11px;color:var(--text-muted);margin-bottom:4px;display:block">Anon Key</label>
              <input id="cs-anon-key" class="input" type="text" style="height:36px;font-size:12px;font-family:monospace" placeholder="eyJhbGciOiJIUzI1NiIs..." value="${esc(cfg.anonKey)}" />
            </div>
            <button type="button" class="btn-ghost btn-sm" id="cs-save-cfg">Save Supabase Config</button>
          </div>
        </details>

        <div class="field" style="margin-bottom:8px">
          <label for="cs-email">Email</label>
          <div class="sync-row">
            <input id="cs-email" class="input" type="email" autocomplete="email" placeholder="you@example.com" style="flex:1;height:38px" />
            <button type="button" class="btn-ghost btn-sm" id="cs-send-otp" style="height:38px;white-space:nowrap">Send Login Code</button>
          </div>
        </div>

        <div class="field" style="margin-bottom:0">
          <label for="cs-otp">6-Digit Login Code</label>
          <div class="sync-row">
            <input id="cs-otp" class="input" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="123456" style="flex:1;height:38px;letter-spacing:0.16em;font-weight:700" />
            <button type="button" class="btn-gold btn-sm" id="cs-verify-otp" style="height:38px;white-space:nowrap">Verify &amp; Connect</button>
          </div>
        </div>

        <div id="cs-auth-msg" class="sync-msg hidden"></div>
      </section>
    `;

    const urlInp = container.querySelector("#cs-url");
    const keyInp = container.querySelector("#cs-anon-key");
    const emailInp = container.querySelector("#cs-email");
    const otpInp = container.querySelector("#cs-otp");
    const msgEl = container.querySelector("#cs-auth-msg");
    const sendBtn = container.querySelector("#cs-send-otp");
    const verifyBtn = container.querySelector("#cs-verify-otp");

    function showAuthMsg(text, kind = "info") {
      msgEl.textContent = text;
      msgEl.className = `sync-msg ${kind === "error" ? "sync-msg--error" : kind === "ok" ? "sync-msg--ok" : ""}`;
    }

    function persistDraftConfig() {
      cloud.setConfig({
        url: urlInp.value.trim(),
        anonKey: keyInp.value.trim()
      });
    }

    container.querySelector("#cs-save-cfg").addEventListener("click", () => {
      persistDraftConfig();
      const updated = cloud.getConfig();
      if (updated.url && updated.anonKey) {
        showAuthMsg("Supabase credentials saved locally.", "ok");
        showToast("Supabase config saved");
      } else {
        showAuthMsg("Enter both Supabase Project URL and Anon Key.", "error");
      }
    });

    sendBtn.addEventListener("click", async () => {
      persistDraftConfig();
      const email = emailInp.value.trim();
      sendBtn.disabled = true;
      sendBtn.textContent = "Sending...";
      try {
        await cloud.signInWithOtp(email);
        showAuthMsg("Login code sent! Check your email and enter the 6-digit code below.", "ok");
        otpInp.focus();
      } catch (err) {
        showAuthMsg(err?.message || "Failed to send login code.", "error");
      } finally {
        sendBtn.disabled = false;
        sendBtn.textContent = "Send Login Code";
      }
    });

    verifyBtn.addEventListener("click", async () => {
      persistDraftConfig();
      const email = emailInp.value.trim();
      const code = otpInp.value.trim();
      verifyBtn.disabled = true;
      verifyBtn.textContent = "Verifying...";
      try {
        await cloud.verifyOtp(email, code);
        renderCloudSyncSection(container);
        showToast("Connected to Cloud Sync ✓");
      } catch (err) {
        showAuthMsg(err?.message || "Invalid or expired login code.", "error");
        verifyBtn.disabled = false;
        verifyBtn.textContent = "Verify & Connect";
      }
    });
  }

  function openSettingsModal() {
    openModal(`
      <div class="modal-head">
        <h3 class="modal-title">Settings &amp; Sync</h3>
        <button type="button" class="icon-btn" data-action="close-modal">✕</button>
      </div>
      <div class="field">
        <label>Your Name (shown in greeting)</label>
        <input id="sf-name" class="input" type="text" maxlength="24" value="${esc(state.settings.name || "")}" placeholder="Friend" />
      </div>
      <div class="field" style="display:flex;align-items:center;justify-content:space-between;padding:8px 0">
        <label style="margin:0">Routine timer chimes</label>
        <input id="sf-sound" type="checkbox" ${state.settings.soundEnabled ? "checked" : ""} style="width:20px;height:20px;accent-color:var(--gold)" />
      </div>
      <div id="sf-cloud-sync-slot"></div>
      <div class="field" style="margin-top:12px">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
          <label style="margin:0">Local Backup JSON (Schema v2)</label>
          <div style="display:flex;gap:6px">
            <button type="button" class="btn-ghost btn-sm" id="sf-load-file">Load .json</button>
            <button type="button" class="btn-ghost btn-sm" id="sf-download">Save .json</button>
          </div>
        </div>
        <input id="sf-file" type="file" accept=".json,application/json" style="display:none" />
        <textarea id="sf-backup" class="textarea" style="font-family:monospace;font-size:11px;min-height:92px" placeholder="Tap Export to generate JSON, or paste/load a backup file and choose Merge or Overwrite."></textarea>
        <div style="display:flex;gap:8px;margin-top:8px">
          <button type="button" class="btn-ghost btn-sm" id="sf-export" style="flex:1">Export JSON</button>
          <button type="button" class="btn-gold btn-sm" id="sf-import-merge" style="flex:1">Merge</button>
          <button type="button" class="btn-danger btn-sm" id="sf-import-overwrite" style="flex:1">Overwrite</button>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn-danger" style="margin-right:auto" id="sf-reset">Reset All</button>
        <button type="button" class="btn-gold" id="sf-save">Save</button>
      </div>
    `);

    const sheet = document.querySelector(".modal-sheet");
    const backupArea = sheet.querySelector("#sf-backup");
    const fileInput = sheet.querySelector("#sf-file");
    renderCloudSyncSection(sheet.querySelector("#sf-cloud-sync-slot"));

    function parseBackupInput() {
      const text = backupArea.value.trim();
      if (!text) throw new Error("Empty backup");
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.habits)) {
        throw new Error("Invalid backup");
      }
      return parsed;
    }

    sheet.querySelector("#sf-export").addEventListener("click", () => {
      const json = JSON.stringify(state, null, 2);
      backupArea.value = json;
      backupArea.select();
      try { navigator.clipboard?.writeText(json); } catch (_) {}
      showToast("Backup JSON ready");
    });

    sheet.querySelector("#sf-download").addEventListener("click", () => {
      const json = JSON.stringify(state, null, 2);
      backupArea.value = json;
      try {
        const blob = new Blob([json], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `coldstart-backup-${dateKey()}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast("Backup file saved ✓");
      } catch (_) {
        showToast("Backup JSON ready in box");
      }
    });

    sheet.querySelector("#sf-load-file").addEventListener("click", () => {
      fileInput.value = "";
      fileInput.click();
    });

    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        backupArea.value = String(reader.result || "");
        showToast("File loaded — choose Merge or Overwrite");
      };
      reader.onerror = () => showToast("Could not read file");
      reader.readAsText(file);
    });

    sheet.querySelector("#sf-import-merge").addEventListener("click", () => {
      try {
        const parsed = parseBackupInput();
        state = mergeStates(state, parsed);
        saveState();
        closeModal();
        render();
        showToast("Backup merged ✓");
      } catch (_) {
        showToast("Invalid JSON backup");
      }
    });

    sheet.querySelector("#sf-import-overwrite").addEventListener("click", () => {
      try {
        const parsed = parseBackupInput();
        state = migrateState(parsed, Date.now());
        saveState();
        closeModal();
        render();
        showToast("Backup overwritten ✓");
      } catch (_) {
        showToast("Invalid JSON backup");
      }
    });

    let resetArmed = false;
    sheet.querySelector("#sf-reset").addEventListener("click", e => {
      if (!resetArmed) {
        resetArmed = true;
        e.target.textContent = "Tap again to confirm";
        return;
      }
      state = createDefaultState();
      saveState();
      closeModal();
      render();
      showToast("Data reset");
    });

    sheet.querySelector("#sf-save").addEventListener("click", () => {
      state.settings.name = sheet.querySelector("#sf-name").value.trim() || "Friend";
      state.settings.soundEnabled = sheet.querySelector("#sf-sound").checked;
      saveState(state.settings);
      closeModal();
      render();
      showToast("Settings saved");
    });
  }

  /* -------------------- Event Binding -------------------- */
  function bindViewEvents() {
    const main = document.getElementById("main-content");

    main.querySelectorAll("[data-action='go-tab']").forEach(el => {
      el.addEventListener("click", () => {
        currentTab = el.dataset.tab;
        render();
      });
    });

    // Habits
    main.querySelectorAll("[data-action='add-habit']").forEach(el => {
      el.addEventListener("click", () => openHabitModal(null));
    });
    main.querySelectorAll("[data-action='edit-habit']").forEach(el => {
      el.addEventListener("click", () => openHabitModal(el.dataset.id));
    });
    main.querySelectorAll("[data-action='toggle-checkin']").forEach(el => {
      el.addEventListener("click", () => {
        const h = state.habits.find(x => x.id === el.dataset.id && !x.deletedAt);
        const day = el.dataset.day;
        if (!h) return;
        if (h.type === "measurable") {
          openMeasureModal(h, day);
          return;
        }
        h.checkins = h.checkins || {};
        if (h.checkins[day]) delete h.checkins[day];
        else h.checkins[day] = 1;
        saveState(h);
        render();
      });
    });

    // To-Dos
    const todoForm = main.querySelector("#todo-add-form");
    if (todoForm) {
      const starBtn = main.querySelector("#todo-star-toggle");
      starBtn.addEventListener("click", () => {
        const on = starBtn.dataset.starred === "1";
        starBtn.dataset.starred = on ? "0" : "1";
        starBtn.textContent = on ? "☆ Priority" : "★ Priority";
        starBtn.style.color = on ? "" : "var(--gold)";
      });
      todoForm.addEventListener("submit", e => {
        e.preventDefault();
        const input = main.querySelector("#todo-input");
        const text = input.value.trim();
        if (!text) return;
        const due = main.querySelector("#todo-due-input").value || "";
        const starred = starBtn.dataset.starred === "1";
        const now = Date.now();
        state.todos.unshift({
          id: uid("td"),
          text,
          completed: false,
          completedAt: null,
          starred,
          due,
          createdAt: now,
          updatedAt: now,
          deletedAt: null
        });
        saveState();
        render();
      });
    }
    main.querySelectorAll("[data-action='toggle-todo']").forEach(el => {
      el.addEventListener("click", () => {
        const t = state.todos.find(x => x.id === el.dataset.id && !x.deletedAt);
        if (!t) return;
        const now = Date.now();
        t.completed = !t.completed;
        t.completedAt = t.completed ? now : null;
        t.updatedAt = now;
        saveState();
        render();
      });
    });
    main.querySelectorAll("[data-action='star-todo']").forEach(el => {
      el.addEventListener("click", () => {
        const t = state.todos.find(x => x.id === el.dataset.id && !x.deletedAt);
        if (!t) return;
        t.starred = !t.starred;
        saveState(t);
        render();
      });
    });
    main.querySelectorAll("[data-action='delete-todo']").forEach(el => {
      el.addEventListener("click", () => {
        const t = state.todos.find(x => x.id === el.dataset.id && !x.deletedAt);
        if (!t) return;
        const now = Date.now();
        t.deletedAt = now;
        t.updatedAt = now;
        saveState();
        render();
      });
    });
    main.querySelectorAll("[data-action='toggle-done-todos']").forEach(el => {
      el.addEventListener("click", () => {
        showCompletedTodos = !showCompletedTodos;
        render();
      });
    });
    main.querySelectorAll("[data-action='clear-done-todos']").forEach(el => {
      el.addEventListener("click", () => {
        const now = Date.now();
        let changed = false;
        state.todos.forEach(t => {
          if (!t.deletedAt && t.completed) {
            t.deletedAt = now;
            t.updatedAt = now;
            changed = true;
          }
        });
        if (changed) {
          saveState();
          render();
          showToast("Completed to-dos cleared");
        }
      });
    });

    // Routines
    main.querySelectorAll("[data-action='add-routine']").forEach(el => {
      el.addEventListener("click", () => openRoutineModal(null));
    });
    main.querySelectorAll("[data-action='edit-routine']").forEach(el => {
      el.addEventListener("click", () => openRoutineModal(el.dataset.id));
    });
    main.querySelectorAll("[data-action='play-routine']").forEach(el => {
      el.addEventListener("click", () => openRoutinePlayer(el.dataset.id));
    });

    // Journal
    const strip = main.querySelector("#journal-date-strip");
    if (strip) strip.scrollLeft = strip.scrollWidth;

    main.querySelectorAll("[data-action='select-journal-date']").forEach(el => {
      el.addEventListener("click", () => {
        selectedJournalDate = el.dataset.day;
        render();
      });
    });
    main.querySelectorAll("[data-action='set-mood']").forEach(el => {
      el.addEventListener("click", () => {
        const cur = state.journal[selectedJournalDate] || { mood: "", win: "", grateful: "", focus: "", note: "" };
        cur.mood = cur.mood === el.dataset.mood ? "" : el.dataset.mood;
        state.journal[selectedJournalDate] = cur;
        saveState(cur);
        render();
      });
    });
    main.querySelectorAll("[data-jfield]").forEach(el => {
      el.addEventListener("input", () => {
        const cur = state.journal[selectedJournalDate] || { mood: "", win: "", grateful: "", focus: "", note: "" };
        cur[el.dataset.jfield] = el.value;
        state.journal[selectedJournalDate] = cur;
        saveState(cur);
        const words = [cur.win, cur.grateful, cur.focus, cur.note].join(" ").trim().split(/\s+/).filter(Boolean).length;
        const wc = document.getElementById("journal-word-count");
        if (wc) wc.textContent = `${words} ${words === 1 ? "word" : "words"}`;
      });
    });

    // Score Chart Day Selection
    main.querySelectorAll("[data-action='select-score-day']").forEach(el => {
      el.addEventListener("click", () => {
        selectedScoreDay = el.dataset.day;
        render();
      });
    });
  }

  /* -------------------- Service Worker & Sync Exports -------------------- */
  function registerServiceWorker() {
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      const register = () => {
        navigator.serviceWorker.register("./sw.js").catch(() => {});
      };
      if (document.readyState === "complete") register();
      else window.addEventListener("load", register);
    }
  }

  window.mergeStates = mergeStates;
  window.ColdStartSync = {
    SCHEMA_VERSION,
    migrateState,
    mergeStates
  };

  /* -------------------- Global Listeners & Boot -------------------- */
  document.querySelectorAll(".nav-item").forEach(btn => {
    btn.addEventListener("click", () => {
      currentTab = btn.dataset.tab;
      render();
    });
  });

  document.getElementById("btn-settings").addEventListener("click", openSettingsModal);

  document.getElementById("modal-root").addEventListener("click", e => {
    if (e.target.id === "modal-root" || e.target.closest("[data-action='close-modal']")) {
      closeModal();
    }
  });

  if (window.ColdStartCloud && typeof window.ColdStartCloud.configureApp === "function") {
    window.ColdStartCloud.onStatusChange(updateSyncStatusUI);
    window.ColdStartCloud.configureApp({
      getState: () => state,
      saveState,
      mergeStates,
      onStateMerged: () => {
        render();
      }
    });
    updateSyncStatusUI(window.ColdStartCloud.getStatus());
  }

  registerServiceWorker();
  render();
})();
