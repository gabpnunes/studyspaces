(() => {
  "use strict";

  const LOCAL = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const DATA_URL = "https://raw.githubusercontent.com/gabpnunes/studyspaces/data/";
  const API = LOCAL ? "/api/spaces" : "https://backend-locaties.uba.uva.nl/";
  const HISTORY_API = LOCAL ? "/api/history" : `${DATA_URL}history.json`;
  const STATS_API = LOCAL ? "/api/stats" : `${DATA_URL}stats.json`;
  const bust = (url) => `${url}${url.includes("?") ? "&" : "?"}t=${Math.floor(Date.now() / 60000)}`;
  const REFRESH_MS = 60_000;
  const TZ = "Europe/Amsterdam";

  const COORD_FIX = { "19": [52.3627, 4.9157] };

  const EXTRA_SPACES = [
    {
      id: "pple", locId: "pple",
      name: "PPLE College", wing: "Building P (REC P)",
      campus: "Roeterseiland Campus", campusId: 2,
      address: ["Plantage Muidergracht 24", "1018 TV Amsterdam"],
      lat: 52.3644, lng: 4.9141,
      img: "https://cdn.sanity.io/images/0ope76lk/production/224e7dabd5e2151d6cb50abb9b80bfcf0309741f-1920x1280.jpg",
      url: "https://www.uva.nl/en/shared-content/locaties/en/roeterseiland/rec-p--euclides.html",
      remarks: "Floors -1 and 4 are for PPLE students only. All other floors are open to everyone. No live seat count for this building.",
      weekly: { 1: ["08:00", "22:00"], 2: ["08:00", "22:00"], 3: ["08:00", "22:00"], 4: ["08:00", "22:00"], 5: ["08:00", "20:00"] },
    },
  ];

  function amsOffset(isoDate) {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset" })
      .formatToParts(new Date(isoDate + "T12:00:00Z")).find((p) => p.type === "timeZoneName").value;
    return name === "GMT" ? "+00:00" : name.replace("GMT", "");
  }

  function weeklyHours(weekly, days = 14) {
    const out = [];
    const start = new Date(amsDate(new Date()) + "T12:00:00Z");
    for (let i = 0; i < days; i++) {
      const d = new Date(start.getTime() + i * 864e5);
      const iso = d.toISOString().slice(0, 10);
      const slot = weekly[d.getUTCDay()];
      const off = amsOffset(iso);
      out.push({
        date: iso,
        opening_hours: slot ? [{ open: slot[0], close: slot[1], open_full: `${iso}T${slot[0]}:00${off}`, close_full: `${iso}T${slot[1]}:00${off}` }] : [],
      });
    }
    return out;
  }

  function extraSpace(e) {
    return {
      id: e.id, locId: e.locId, name: e.name, wing: e.wing, campus: e.campus, campusId: e.campusId,
      address: e.address, lat: e.lat, lng: e.lng,
      img: `${e.img}?w=800&h=450&fit=crop&auto=format&q=75`,
      url: e.url, linkLabel: "Building page ↗", accessUrl: "", remarks: e.remarks, restricted: false,
      nowOpen: false, busy: null, avail: null, total: null, hasData: false, pctFree: null,
      hours: weeklyHours(e.weekly),
    };
  }

  const EXAM_PERIODS = [
    ["2026-10-12", "2026-10-22"], ["2026-12-07", "2026-12-17"], ["2027-01-18", "2027-01-28"],
    ["2027-03-15", "2027-03-25"], ["2027-05-17", "2027-05-27"], ["2027-06-14", "2027-06-24"],
  ];

  const $ = (s, el = document) => el.querySelector(s);
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const state = {
    spaces: [],
    history: [],
    stats: {},
    trend: { key: "all", day: "all" },
    meta: {},
    filter: { campus: "all", q: "", sort: "free", openOnly: false, ...store.get("filters", {}) },
  };
  state.filter.q = "";

  const fmtTime = (d) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
  const amsDate = (d) => d.toLocaleDateString("en-CA", { timeZone: TZ });
  const dayLabel = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

  function hoursStatus(sp, now = new Date()) {
    const intervals = [];
    for (const day of sp.hours) for (const h of day.opening_hours || [])
      intervals.push({ open: new Date(h.open_full), close: new Date(h.close_full) });
    intervals.sort((a, b) => a.open - b.open);
    const cur = intervals.find((i) => i.open <= now && now < i.close);
    if (cur) {
      const mins = (cur.close - now) / 60000;
      return { open: true, soon: mins <= 60, text: mins <= 60 ? `Closes in ${Math.max(1, Math.round(mins))} min` : `Open until ${fmtTime(cur.close)}` };
    }
    const next = intervals.find((i) => i.open > now);
    if (!next) return { open: !!sp.nowOpen, text: sp.nowOpen ? "Open" : "Closed" };
    const sameDay = amsDate(next.open) === amsDate(now);
    const tomorrow = amsDate(next.open) === amsDate(new Date(now.getTime() + 864e5));
    const when = sameDay ? fmtTime(next.open) : tomorrow ? `tomorrow ${fmtTime(next.open)}` :
      `${next.open.toLocaleDateString("en-GB", { weekday: "short", timeZone: TZ })} ${fmtTime(next.open)}`;
    return { open: false, text: `Closed · opens ${when}` };
  }

  function normalize(data) {
    const out = [];
    for (const loc of data.location || []) {
      const [lat, lng] = COORD_FIX[loc.id] || [parseFloat(loc.latitude), parseFloat(loc.longitude)];
      const addr = (loc.address || "").split(/\r?\n/).map((s) => s.trim().replace(/\s*-\s*/g, "–")).filter(Boolean);
      for (const s of loc.service || []) {
        const total = s.total_seats ?? null;
        const avail = s.available_seats ?? null;
        const hasData = total != null && avail != null && total > 0;
        const img = (s.url_image || "").split("?")[0];
        out.push({
          id: s.id, locId: loc.id,
          name: s.name_en, wing: s.wing_en || "",
          campus: loc.campus_name_en, campusId: loc.campus_id,
          address: addr, lat, lng,
          img: img ? `${img}?w=800&h=450&fit=crop&auto=format&q=75` : "",
          url: s.url_en, accessUrl: s.url_access_policy_en,
          remarks: s.remarks_en || "",
          restricted: /\bonly\b/i.test(s.remarks_en || ""),
          nowOpen: s.now_open, busy: s.busy ?? null,
          avail, total, hasData,
          pctFree: hasData ? Math.max(0, Math.min(100, Math.round((100 * avail) / total))) : null,
          hours: s.opening_times || [],
        });
      }
    }
    for (const e of EXTRA_SPACES) out.push(extraSpace(e));
    return out;
  }

  // The library's own busy level (1-3) wins; fall back to the share of free seats.
  const level = (sp) => sp.busy ? ({ 1: "good", 2: "mid", 3: "bad" })[sp.busy] : !sp.hasData ? "none" : sp.pctFree >= 50 ? "good" : sp.pctFree >= 20 ? "mid" : "bad";
  // Same cut-offs as the free-seat fallback in level(): >80% taken = red, >50% = amber.
  const takenLvl = (pct) => pct > 80 ? "lvl-bad" : pct > 50 ? "lvl-mid" : "lvl-good";
  const BUSY_LABEL = { 1: "Quiet", 2: "Moderately busy", 3: "Busy" };
  const label = (sp) => sp.busy ? BUSY_LABEL[sp.busy] : sp.hasData ? ({ good: "Quiet", mid: "Moderately busy", bad: "Busy" })[level(sp)] : "No live data";
  const displayName = (sp) => sp.wing ? `${sp.name} · ${sp.wing}` : sp.name;

  async function load() {
    const btn = $("#refresh");
    btn.disabled = true;
    try {
      const [res, hist, stats] = await Promise.all([
        fetch(LOCAL ? `${API}?t=${Date.now()}` : `${API}?timestamp=${Date.now()}`),
        fetch(bust(HISTORY_API)).then((r) => (r.ok ? r.json() : [])).catch(() => []),
        fetch(bust(STATS_API)).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
      ]);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      state.spaces = normalize(data);
      state.history = hist;
      state.stats = stats;
      state.meta = { updated: data.updated, lastRun: data.last_successful_run, news: data.news_en, checked: new Date(), error: null };
    } catch (e) {
      state.meta = { ...state.meta, error: e.message, checked: new Date() };
    } finally {
      btn.disabled = false;
      render();
    }
  }

  function renderBanners() {
    const el = $("#banners");
    el.innerHTML = "";
    const add = (icon, title, body, cls = "") => {
      const div = document.createElement("div");
      div.className = `banner ${cls}`;
      div.innerHTML = `<span class="banner-icon">${icon}</span><div><strong>${title}</strong><p>${body}</p></div>`;
      el.append(div);
    };
    add("⚠️", "Take the free seat counts with a grain of salt",
      `In practice there are fewer free seats than the numbers show. If a space is marked <b>Busy</b> (three bars), finding a seat there will probably be hard, so try another space instead.`, "warn");
    if (state.meta.error) add("⚠️", "Couldn't reach the library feed", `${esc(state.meta.error)}. Showing the last data we had and retrying every minute.`, "error");
    if (state.meta.news) add("📣", "Library notice", esc(state.meta.news));

    const today = amsDate(new Date());
    for (const [start, end] of EXAM_PERIODS) {
      const daysUntil = (new Date(start) - new Date(today)) / 864e5;
      const fmt = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long" });
      if (today >= start && today <= end) {
        add("📝", `Exam period, until ${fmt(end)}`, "Library locations are open to UvA students and staff only. Opening hours are adjusted, and the hours below already include that.");
        break;
      }
      if (daysUntil > 0 && daysUntil <= 14) {
        const extra = start === "2026-12-07" ? " There will be 600+ extra study spaces at REC and Bushuis, and the University Library stays open until 01:00." : "";
        add("📅", `Exam period starts ${fmt(start)} (in ${daysUntil} day${daysUntil === 1 ? "" : "s"})`,
          `From then until ${fmt(end)}, only UvA pass holders can get in.${extra} <a href="https://student.uva.nl/en/articles/2026-studying-during-the-exam-period-7-17-december" target="_blank" rel="noopener">Details</a>`);
        break;
      }
    }
  }

  function renderStats() {
    const live = state.spaces.filter((s) => s.hasData);
    const statuses = state.spaces.map((s) => hoursStatus(s));
    $("#stat-open").textContent = `${statuses.filter((s) => s.open).length}/${state.spaces.length}`;

    const best = live
      .filter((s) => !s.restricted && hoursStatus(s).open && s.avail >= 20 && s.busy !== 3)
      .sort((a, b) => b.pctFree - a.pctFree || b.avail - a.avail)[0];
    const el = $("#best-bet");
    if (best) {
      el.innerHTML = `<span class="stat-label">Best bet right now</span><span class="best-name">${esc(displayName(best))}</span><span class="best-sub">${best.avail} seats free · ${best.pctFree}% empty</span>`;
      el.onclick = () => focusCard(best.id);
    } else {
      el.innerHTML = `<span class="stat-label">Best bet right now</span><span class="best-name">Nothing open with space</span>`;
      el.onclick = null;
    }

    const m = state.meta;
    const parts = [];
    if (m.updated) parts.push(`Library data from ${m.updated}`);
    if (m.checked) parts.push(`checked ${fmtTime(m.checked)}`);
    $("#updated").textContent = parts.join(" · ") || "Loading…";
  }

  function renderChips() {
    const campuses = [...new Map(state.spaces.map((s) => [s.campus, s.campusId])).entries()].sort((a, b) => a[1] - b[1]).map(([c]) => c);
    const el = $("#campus-chips");
    el.innerHTML = "";
    for (const c of ["all", ...campuses]) {
      const b = document.createElement("button");
      b.className = "chip";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(state.filter.campus === c));
      const count = c === "all" ? state.spaces.length : state.spaces.filter((s) => s.campus === c).length;
      b.innerHTML = `${esc(c === "all" ? "All campuses" : c)}<span class="count">${count}</span>`;
      b.onclick = () => { state.filter.campus = c; saveFilters(); render(); };
      el.append(b);
    }
  }

  function filtered() {
    const { campus, q, sort, openOnly } = state.filter;
    const needle = q.trim().toLowerCase();
    let list = state.spaces.filter((s) =>
      (campus === "all" || s.campus === campus) &&
      (!openOnly || hoursStatus(s).open) &&
      (!needle || [s.name, s.wing, s.campus, ...s.address].join(" ").toLowerCase().includes(needle)));
    const openRank = (s) => (hoursStatus(s).open ? 0 : 1);
    const cmp = {
      free: (a, b) => openRank(a) - openRank(b) || (b.avail ?? -1) - (a.avail ?? -1),
      pct: (a, b) => openRank(a) - openRank(b) || (b.pctFree ?? -1) - (a.pctFree ?? -1),
      name: (a, b) => displayName(a).localeCompare(displayName(b)),
      campus: (a, b) => a.campusId - b.campusId || displayName(a).localeCompare(displayName(b)),
    }[sort];
    return list.sort(cmp);
  }

  const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0];
  const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const WD = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  const pad = (h) => String(h).padStart(2, "0");

  function amsParts(d) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(d).map((x) => [x.type, x.value]));
    return { wd: WD[p.weekday], hour: parseInt(p.hour, 10) };
  }
  const sessionDate = (d) => amsDate(amsParts(d).hour < 5 ? new Date(d.getTime() - 5 * 36e5) : d);
  const sessionWd = (d) => (amsParts(d).hour < 5 ? (amsParts(d).wd + 6) % 7 : amsParts(d).wd);

  function dayMatches(filter, wd) {
    if (filter === "all") return true;
    if (filter === "wk") return wd < 5;
    if (filter === "we") return wd >= 5;
    return String(wd) === filter;
  }

  function typical(key, filter) {
    const buckets = state.stats[key] || {};
    return HOURS.map((h) => {
      let s = 0, n = 0, d = 0;
      for (let wd = 0; wd < 7; wd++) {
        if (!dayMatches(filter, wd)) continue;
        const b = buckets[`${h < 5 ? (wd + 1) % 7 : wd}-${h}`];
        if (b) { s += b.s; n += b.n; d += b.d; }
      }
      return n ? { pct: s / n, n, d } : null;
    });
  }

  function todaySeries(key) {
    const sp = state.spaces.find((x) => x.id === key);
    const session = sessionDate(new Date());
    const acc = HOURS.map(() => ({ s: 0, n: 0 }));
    for (const h of state.history) {
      const t = new Date(h.t);
      if (sessionDate(t) !== session) continue;
      let v = key === "all" ? h.a : h.o?.[key];
      if (v == null && key !== "all" && !h.o && h.s?.[key] != null && sp?.total) v = (100 * (sp.total - h.s[key])) / sp.total;
      const idx = HOURS.indexOf(amsParts(t).hour);
      if (v == null || idx < 0) continue;
      acc[idx].s += v; acc[idx].n += 1;
    }
    return acc.map((a) => (a.n ? a.s / a.n : null));
  }

  function renderMiniTrend(node, sp) {
    const series = typical(sp.id, "all");
    const btn = $(".mini-trend", node);
    if (!series.some(Boolean)) return;
    const nowIdx = HOURS.indexOf(amsParts(new Date()).hour);
    $(".mini-label", btn).textContent = "Typical busyness by hour";
    $(".mini-bars", btn).innerHTML = series.map((v, i) => v
      ? `<i class="${takenLvl(v.pct)}${i === nowIdx ? " now" : ""}" style="height:${Math.max(6, v.pct)}%" title="${pad(HOURS[i])}:00 · ${Math.round(v.pct)}% taken"></i>`
      : `<i class="nodata" title="${pad(HOURS[i])}:00 · no readings yet"></i>`).join("");
    $(".mini-axis", btn).innerHTML = HOURS.map((h, i) => `<span class="${i === nowIdx ? "now" : ""}">${i % 4 === 0 ? pad(h) : ""}</span>`).join("");
    btn.setAttribute("aria-label", `Show hourly busyness for ${displayName(sp)}`);
    btn.onclick = () => { state.trend.key = sp.id; renderTrends(); document.getElementById("trends").scrollIntoView({ behavior: "smooth" }); };
    btn.hidden = false;
  }

  function renderTrendControls() {
    const spaceSel = $("#trend-space"), daySel = $("#trend-day");
    const spaces = state.spaces.filter((s) => s.hasData).sort((a, b) => displayName(a).localeCompare(displayName(b)));
    if (!spaces.some((s) => s.id === state.trend.key)) state.trend.key = "all";
    spaceSel.innerHTML = `<option value="all">All UvA study spaces</option>` +
      spaces.map((s) => `<option value="${esc(s.id)}">${esc(displayName(s))}</option>`).join("");
    spaceSel.value = state.trend.key;
    const todayWd = sessionWd(new Date());
    daySel.innerHTML = [["all", "All days"], ["wk", "Weekdays"], ["we", "Weekends"],
      ...DAY_NAMES.map((n, i) => [String(i), i === todayWd ? `${n}s (today)` : `${n}s`])]
      .map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
    daySel.value = state.trend.day;
  }

  function renderTrends() {
    renderTrendControls();
    const wrap = $("#trend-chart");
    const { key, day } = state.trend;
    const typ = typical(key, day);
    const todayWd = sessionWd(new Date());
    const tod = dayMatches(day, todayWd) ? todaySeries(key) : HOURS.map(() => null);
    const nowIdx = HOURS.indexOf(amsParts(new Date()).hour);

    const W = 720, H = 250, m = { l: 40, r: 6, t: 12, b: 28 };
    const band = (W - m.l - m.r) / HOURS.length, ih = H - m.t - m.b;
    const x = (i) => m.l + i * band, y = (p) => m.t + ih - (Math.min(100, p) / 100) * ih;
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Average share of seats taken per hour">`;
    if (nowIdx >= 0 && dayMatches(day, todayWd)) svg += `<rect class="now-band" x="${x(nowIdx)}" y="${m.t}" width="${band}" height="${ih}" rx="6"/>`;
    for (const g of [0, 25, 50, 75, 100]) svg += `<line class="grid-line" x1="${m.l}" x2="${W - m.r}" y1="${y(g)}" y2="${y(g)}"/><text class="axis-text" x="${m.l - 8}" y="${y(g) + 4}" text-anchor="end">${g}%</text>`;
    typ.forEach((v, i) => {
      if (!v) return;
      const bw = band - 6, bx = x(i) + 3, top = y(v.pct), h = m.t + ih - top, r = Math.min(4, h, bw / 2);
      svg += `<path class="bar ${takenLvl(v.pct)}" data-i="${i}" d="M${bx},${m.t + ih}V${top + r}Q${bx},${top} ${bx + r},${top}H${bx + bw - r}Q${bx + bw},${top} ${bx + bw},${top + r}V${m.t + ih}Z"/>`;
    });
    const pts = tod.map((v, i) => (v == null ? null : [x(i) + band / 2, y(v)]));
    let d = "", pen = false;
    pts.forEach((p) => { if (!p) { pen = false; return; } d += `${pen ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`; pen = true; });
    if (d) svg += `<path class="today-line" d="${d}"/>`;
    pts.forEach((p) => { if (p) svg += `<circle class="today-dot" cx="${p[0]}" cy="${p[1]}" r="4.5"/>`; });
    HOURS.forEach((h, i) => { if (i % 2 === 0 || HOURS.length < 12) svg += `<text class="axis-text${i === nowIdx ? " now" : ""}" x="${x(i) + band / 2}" y="${H - 8}" text-anchor="middle">${pad(h)}</text>`; });
    HOURS.forEach((h, i) => { svg += `<rect class="hit" data-i="${i}" tabindex="0" x="${x(i)}" y="${m.t}" width="${band}" height="${ih}"><title>${pad(h)}:00</title></rect>`; });
    svg += `</svg>`;

    const hasAny = typ.some(Boolean) || tod.some((v) => v != null);
    wrap.innerHTML = svg + (hasAny ? "" : `<div class="chart-empty"><div><b>Still collecting data</b>A new reading is saved every few minutes. Bars appear once there are readings for this selection.</div></div>`) + `<div class="tooltip" hidden></div>`;

    const tip = $(".tooltip", wrap);
    const show = (i) => {
      const v = typ[i], t = tod[i], h = HOURS[i];
      wrap.classList.add("hovering");
      wrap.querySelectorAll(".bar").forEach((b) => b.classList.toggle("active", +b.dataset.i === i));
      tip.innerHTML = `<div><b>${pad(h)}:00 to ${pad((h + 1) % 24)}:00</b></div>` +
        (v ? `<div class="tt-row"><i class="sw sw-bar"></i>Typical: <b>${Math.round(v.pct)}%</b> taken</div><div class="tt-muted">average of ${v.n} reading${v.n === 1 ? "" : "s"} over ${v.d} day${v.d === 1 ? "" : "s"}</div>` : `<div class="tt-muted">No typical data yet</div>`) +
        (t != null ? `<div class="tt-row"><i class="sw sw-line"></i>Today: <b>${Math.round(t)}%</b> taken</div>` : "");
      const svgEl = $("svg", wrap), scale = svgEl.getBoundingClientRect().width / W;
      const top = Math.min(v ? y(v.pct) : m.t + ih, t != null ? y(t) : Infinity);
      let left = (x(i) + band / 2) * scale;
      tip.hidden = false;
      const half = tip.offsetWidth / 2, maxX = wrap.clientWidth;
      left = Math.max(half, Math.min(maxX - half, left));
      tip.style.left = `${left}px`;
      tip.style.top = `${Math.max(top * scale, tip.offsetHeight + 10)}px`;
    };
    const hide = () => { tip.hidden = true; wrap.classList.remove("hovering"); };
    wrap.querySelectorAll(".hit").forEach((r) => {
      const i = +r.dataset.i;
      r.addEventListener("mouseenter", () => show(i));
      r.addEventListener("focus", () => show(i));
      r.addEventListener("blur", hide);
    });
    wrap.onmouseleave = hide;

    const since = state.stats._since;
    const days = Math.max(0, ...typ.filter(Boolean).map((v) => v.d));
    $("#trend-foot").textContent = since
      ? `Collecting since ${new Date(since + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}. Up to ${days} day${days === 1 ? "" : "s"} of readings per hour for this selection. Hover or tap a bar for details.`
      : "No readings yet. This chart fills in over time as readings come in.";

    const last = state.history.length ? new Date(state.history[state.history.length - 1].t) : null;
    if (last) {
      const mins = Math.round((Date.now() - last) / 60000);
      const ago = mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : `${Math.floor(mins / 60)} h ${mins % 60} min ago`;
      const stale = mins > 45 && state.spaces.some((s) => hoursStatus(s).open);
      const span = document.createElement("span");
      span.className = stale ? "stale" : "fresh";
      span.textContent = ` Last reading saved ${fmtTime(last)} (${ago})${stale ? ", readings look delayed." : "."}`;
      $("#trend-foot").append(span);
    }
  }

  function renderCards() {
    const grid = $("#grid");
    const tpl = $("#card-tpl");
    const list = filtered();
    grid.innerHTML = "";
    $("#empty").hidden = list.length > 0;

    for (const sp of list) {
      const node = tpl.content.firstElementChild.cloneNode(true);
      const st = hoursStatus(sp);
      const lvl = level(sp);
      node.id = `space-${sp.id}`;
      node.classList.add(`lvl-${st.open ? lvl : "none"}`);
      if (!st.open) node.classList.add("closed");

      const img = $("img", node);
      if (sp.img) { img.src = sp.img; img.alt = sp.name; } else img.remove();
      const badge = $(".badge.status", node);
      badge.textContent = st.text;
      badge.style.setProperty("--dot", st.open ? (st.soon ? "#c27a06" : "#1f8a4c") : "#c8243a");
      $(".badge.campus", node).textContent = sp.restricted ? `${sp.campus} · Restricted` : sp.campus;

      $("h3", node).textContent = sp.name;
      $(".wing", node).textContent = sp.wing;

      if (sp.hasData) {
        $(".occ-free", node).textContent = `${sp.avail}`;
        $(".occ-total", node).textContent = `free of ${sp.total} seats`;
        requestAnimationFrame(() => { $(".bar span", node).style.width = `${sp.pctFree}%`; });
        $(".pct", node).textContent = `${100 - sp.pctFree}% taken`;
      } else {
        $(".occ-free", node).textContent = "n/a";
        $(".occ-total", node).textContent = st.open ? "no live seat count" : "closed";
        $(".pct", node).textContent = "";
      }
      const busyLvl = sp.busy || ({ good: 1, mid: 2, bad: 3 })[lvl] || 0;
      $(".busy", node).innerHTML = `${busyLvl ? `<span class="busy-icon">${[1, 2, 3].map((i) => `<i class="${i <= busyLvl ? "on" : ""}"></i>`).join("")}</span>` : ""}${esc(st.open ? label(sp) : "Closed")}`;

      renderMiniTrend(node, sp);

      if (st.open && busyLvl === 3) {
        const w = document.createElement("p");
        w.className = "busy-warn";
        w.textContent = "Probably hard to find a seat here. Another space is a safer bet.";
        $(".occupancy", node).after(w);
      }

      if (sp.remarks) { const r = $(".remark", node); r.textContent = sp.remarks; r.hidden = false; }

      const a = $(".address", node);
      a.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(sp.address.join(", "))}`;
      a.title = "Open in Google Maps";
      $("span", a).textContent = sp.address.join(", ");

      renderHours(node, sp, st);

      $(".map-link", node).onclick = (e) => { e.preventDefault(); focusMap(sp.locId); };
      const info = $(".info-link", node);
      if (sp.url) { info.href = sp.url; if (sp.linkLabel) info.textContent = sp.linkLabel; } else info.remove();

      grid.append(node);
    }
  }

  function renderHours(node, sp, st) {
    $(".hours-today", node).innerHTML = `<span class="${st.open ? "open-now" : "closed-now"}">${st.open ? "Open" : "Closed"}</span> · Opening hours`;
    const ul = $(".hours ul", node);
    const today = amsDate(new Date());
    for (const day of sp.hours.slice(0, 7)) {
      const li = document.createElement("li");
      if (day.date === today) li.className = "today";
      const times = (day.opening_hours || []).map((h) => `${h.open}–${h.close}`).join(", ") || "Closed";
      li.innerHTML = `<span>${day.date === today ? "Today" : esc(dayLabel(day.date))}</span><span>${esc(times)}</span>`;
      ul.append(li);
    }
  }

  let map, markers = {};
  const LVL_COLOR = { good: "#1f8a4c", mid: "#c27a06", bad: "#c8243a", none: "#8a847e" };

  function renderMap() {
    if (!window.L) return;
    if (!map) {
      map = L.map("map", { scrollWheelZoom: false }).setView([52.345, 4.925], 12);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);
    }
    const byLoc = new Map();
    for (const sp of state.spaces) {
      if (!byLoc.has(sp.locId)) byLoc.set(sp.locId, []);
      byLoc.get(sp.locId).push(sp);
    }
    for (const [locId, sps] of byLoc) {
      const live = sps.filter((s) => s.hasData && hoursStatus(s).open);
      const avail = live.reduce((n, s) => n + s.avail, 0), total = live.reduce((n, s) => n + s.total, 0);
      const lvl = !live.length ? "none" : level({ hasData: true, pctFree: (100 * avail) / total });
      const html = `<div class="pop"><h4>${esc(sps[0].address[0])}</h4>${sps.map((s) => {
        const st = hoursStatus(s);
        return `<div class="pop-row"><span>${esc(displayName(s))}</span><b>${!st.open ? "Closed" : s.hasData ? `${s.avail}/${s.total}` : "n/a"}</b></div>`;
      }).join("")}<a href="#space-${esc(sps[0].id)}" data-card="${esc(sps[0].id)}">View ${sps.length > 1 ? "spaces" : "space"} →</a></div>`;
      const style = { radius: 11, color: "#fff", weight: 3, fillColor: LVL_COLOR[lvl], fillOpacity: 1 };
      if (markers[locId]) markers[locId].setStyle(style).setPopupContent(html);
      else markers[locId] = L.circleMarker([sps[0].lat, sps[0].lng], style).bindPopup(html).addTo(map);
    }
    if (!renderMap.fitted && byLoc.size) {
      map.fitBounds(L.latLngBounds(Object.values(markers).map((m) => m.getLatLng())), { padding: [40, 40] });
      renderMap.fitted = true;
    }
  }

  function focusMap(locId) {
    $("#map-section").scrollIntoView({ behavior: "smooth" });
    const m = markers[locId];
    if (m) setTimeout(() => { map.setView(m.getLatLng(), 16); m.openPopup(); }, 400);
  }

  function focusCard(id) {
    let el = document.getElementById(`space-${id}`);
    if (!el) { state.filter = { ...state.filter, campus: "all", q: "", openOnly: false }; $("#search").value = ""; render(); el = document.getElementById(`space-${id}`); }
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  }

  function renderFaq() {
    $("#faq-list").innerHTML = (window.FAQ || []).map((f) => `<details><summary>${f.q}</summary><div class="answer">${f.a}</div></details>`).join("");
  }

  function saveFilters() { const { campus, sort, openOnly } = state.filter; store.set("filters", { campus, sort, openOnly }); }

  function render() {
    if (!state.spaces.length && !state.meta.error) return;
    if (state.filter.campus !== "all" && !state.spaces.some((s) => s.campus === state.filter.campus)) state.filter.campus = "all";
    renderBanners(); renderStats(); renderChips(); renderCards(); renderTrends(); renderMap();
  }

  function initTheme() {
    const saved = store.get("theme", null);
    if (saved) document.documentElement.dataset.theme = saved;
    $("#theme-toggle").onclick = () => {
      const dark = document.documentElement.dataset.theme
        ? document.documentElement.dataset.theme === "dark"
        : matchMedia("(prefers-color-scheme: dark)").matches;
      const next = dark ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      store.set("theme", next);
    };
  }

  function initInstall() {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
    const btn = $("#install-btn"), sheet = $("#ios-sheet");
    const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    if (standalone) return;
    const mobile = /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (!mobile) $("#install-hint").hidden = false;
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    let deferred = null;

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferred = e;
      btn.hidden = false;
    });
    window.addEventListener("appinstalled", () => { btn.hidden = true; deferred = null; });

    if (ios) btn.hidden = false;
    btn.onclick = async () => {
      if (deferred) {
        deferred.prompt();
        const { outcome } = await deferred.userChoice;
        if (outcome === "accepted") btn.hidden = true;
        deferred = null;
      } else if (ios) {
        sheet.hidden = false;
      }
    };
    const close = () => { sheet.hidden = true; };
    $("#ios-sheet-close").onclick = close;
    sheet.onclick = (e) => { if (e.target === sheet) close(); };
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  }

  function init() {
    initTheme();
    initInstall();
    renderFaq();
    $("#grid").innerHTML = Array.from({ length: 6 }, () => '<div class="skeleton"></div>').join("");
    $("#sort").value = state.filter.sort;
    $("#open-only").checked = state.filter.openOnly;
    $("#sort").onchange = (e) => { state.filter.sort = e.target.value; saveFilters(); renderCards(); };
    $("#open-only").onchange = (e) => { state.filter.openOnly = e.target.checked; saveFilters(); renderCards(); };
    $("#search").oninput = (e) => { state.filter.q = e.target.value; renderCards(); };
    $("#refresh").onclick = load;
    $("#trend-space").onchange = (e) => { state.trend.key = e.target.value; renderTrends(); };
    $("#trend-day").onchange = (e) => { state.trend.day = e.target.value; renderTrends(); };
    document.addEventListener("click", (e) => {
      const a = e.target.closest("[data-card]");
      if (a) { e.preventDefault(); focusCard(a.dataset.card); }
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
    load();
    setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
  }

  init();
})();
