//=============================================================
// CORE.JS — shared by the live page (app.js) and the season
// archives (archive.js): seasons, the seeded RNG, the
// session/scoreboard math, titles, and the emoji effects.
//=============================================================

const PLAYERS = ["Tom", "Ryan", "Nick", "Dylan"];

// The live page only counts results from the current game's release on.
// Everything earlier lives on that game's archive page (a frozen snapshot).
const CURRENT_SEASON = { game: "NHL 27", start: "12/11/2026" };
const ARCHIVES = [
  { game: "NHL 26", href: "nhl26.html", champ: "Dylan", gcds: 8 }
];

//-------------------------------------------------------------
// SEEDED RNG (load-bearing — see generateMatchups in app.js)
//-------------------------------------------------------------
function createLCG(seed) {
  const m = 2147483647;
  const a = 16807;
  let state = seed % m;
  return () => {
    state = (state * a) % m;
    return state / m;
  };
}

function computeRatings(list) {
  return list.map(t => {
    let ppg = Number(t.ppg);
    if (!Number.isFinite(ppg) || ppg <= 0) {
      ppg = Number(t.pts || 0);
    }
    return { ...t, ppg, rating: ppg };
  });
}

// Team name -> rating, for "who had the better team" stats.
function ratingMap(teamList) {
  return Object.fromEntries(computeRatings(teamList).map(t => [t.name, t.rating]));
}

//-------------------------------------------------------------
// DAY SEED HELPERS — everything "novel" is picked from the
// Central-Time calendar date, so the whole crew sees the same
// banner / fortune / tagline all day, and a fresh one tomorrow.
//-------------------------------------------------------------
function chicagoDateString(d = new Date()) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric", month: "2-digit", day: "2-digit"
  }).format(d); // "MM/DD/YYYY"
}

function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function dailyRng(extra = "") {
  const key = chicagoDateString() + "|" + extra;
  return createLCG((hashString(key) % 2147483646) + 1);
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

//-------------------------------------------------------------
// DATA LOADING
//-------------------------------------------------------------
async function loadJSON(url, fallback) {
  try {
    const resp = await fetch(url, { cache: "no-cache" });
    if (!resp.ok) throw new Error(url + " fetch failed: " + resp.status);
    return await resp.json();
  } catch (err) {
    if (fallback === undefined) throw err;
    console.warn("Could not load " + url, err.message);
    return fallback;
  }
}

//-------------------------------------------------------------
// DATES
//-------------------------------------------------------------
function parseEntryDate(str) {
  // "MM/DD/YYYY"
  if (!str) return null;
  const m = String(str).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  return new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
}

function daysAgo(dateStr) {
  const d = parseEntryDate(dateStr);
  if (!d) return null;
  const today = parseEntryDate(chicagoDateString());
  return Math.max(0, Math.round((today - d) / 86400000));
}

function inCurrentSeason(entry) {
  const d = parseEntryDate(entry.date);
  return !!d && d >= parseEntryDate(CURRENT_SEASON.start);
}

//-------------------------------------------------------------
// SESSIONS + SCOREBOARD
//-------------------------------------------------------------
const GAMES_PER_SESSION = 3;

// Split sheet entries into sessions of (at most) three games.
// Usually one seed = one session, but two sessions can land on the same seed
// (e.g. a slate copied after the hour rolled over), so a seed's games are
// chunked in sheet order rather than lumped together.
// Returns sessions oldest → newest: { key, seed, games, date }.
function buildSessions(entries) {
  const open = {};      // seed -> session still collecting games
  const sessions = [];
  entries.forEach(entry => {
    const seed = String(entry.matchup);
    let s = open[seed];
    if (!s || s.games.length >= GAMES_PER_SESSION) {
      const n = sessions.filter(x => x.seed === seed).length;
      s = { key: n ? `${seed}#${n + 1}` : seed, seed, idx: n, games: [], date: entry.date || null };
      open[seed] = s;
      sessions.push(s);
    }
    s.games.push(entry);
  });
  return sessions.sort((a, b) => (parseInt(a.seed) - parseInt(b.seed)) || (a.idx - b.idx));
}

const wonGame = (e, p) => [e["Winning Player 1"], e["Winning Player 2"]].includes(p);
const lostGame = (e, p) => [e["Losing Player 1"], e["Losing Player 2"]].includes(p);

function sweptAll(session, p) {
  return session.games.length >= GAMES_PER_SESSION && session.games.every(e => wonGame(e, p));
}

function sweptBy(session, p) {
  return session.games.length >= GAMES_PER_SESSION && session.games.every(e => lostGame(e, p));
}

function computeScoreboard(entries) {
  const stats = {};
  PLAYERS.forEach(p => {
    stats[p] = { wins: 0, losses: 0, gcds: 0, lcds: 0 };
  });
  entries.forEach(entry => {
    PLAYERS.forEach(p => {
      if (wonGame(entry, p)) stats[p].wins += 1;
      if (lostGame(entry, p)) stats[p].losses += 1;
    });
  });
  buildSessions(entries).forEach(session => {
    PLAYERS.forEach(p => {
      if (sweptAll(session, p)) stats[p].gcds += 1;
      if (sweptBy(session, p)) stats[p].lcds += 1;
    });
  });
  return stats;
}

// The one true ranking: GCDs, then wins, then fewer LCDs.
function rankPlayers(stats) {
  return [...PLAYERS].sort((a, b) => {
    if (stats[b].gcds !== stats[a].gcds) return stats[b].gcds - stats[a].gcds;
    if (stats[b].wins !== stats[a].wins) return stats[b].wins - stats[a].wins;
    return stats[a].lcds - stats[b].lcds;
  });
}

// Personality stats pulled from the Sheet. "Better team" uses the team
// ratings of the era (end-of-season points pace).
function computePersonaStats(entries, rating) {
  const sessions = buildSessions(entries);
  const per = {};
  PLAYERS.forEach(p => per[p] = { betterTeam: 0, lostWithBetter: 0 });

  entries.forEach(e => {
    const wr = rating[e["Winning Team"]], lr = rating[e["Losing Team"]];
    if (wr == null || lr == null || wr === lr) return;
    PLAYERS.forEach(p => {
      const won = wonGame(e, p), lost = lostGame(e, p);
      if (!won && !lost) return;
      const mine = won ? wr : lr, theirs = won ? lr : wr;
      if (mine > theirs) per[p].betterTeam++;
      if (lost && mine > theirs) per[p].lostWithBetter++;
    });
  });

  // Nick's asterisk: GCDs where his side had the better team in every game
  const nickGcds = sessions.filter(s => sweptAll(s, "Nick"));
  const nickAllBetter = nickGcds.filter(s =>
    s.games.every(e => (rating[e["Winning Team"]] ?? 0) > (rating[e["Losing Team"]] ?? 0))
  ).length;

  // Nights, run-it-backs, and how long since anyone last played
  const byDate = {};
  sessions.forEach(s => { if (s.date) (byDate[s.date] ||= []).push(s); });
  const dates = Object.keys(byDate);
  const runBackNights = dates.filter(d => byDate[d].length > 1).length;
  const lastDate = dates.slice().sort((a, b) => parseEntryDate(b) - parseEntryDate(a))[0] || null;

  return {
    per,
    nickGcdCount: nickGcds.length,
    nickAllBetter,
    nights: dates.length,
    runBackNights,
    daysSinceLastSession: lastDate ? daysAgo(lastDate) : null
  };
}

// One small personality touch per player: a badge, or for Nick, an asterisk.
// Hover titles carry the receipts for anyone who wants them.
function personaBits(p, index, persona) {
  const out = { badge: "", gcdSuffix: "" };
  if (!persona) return out;
  const me = persona.per[p];

  if (p === "Tom") {
    out.badge = '<span class="pc-badge premium" title="Allegedly pay-to-win (source: Dylan)">💳 PREMIUM EDITION</span>';
  }
  if (p === "Ryan") {
    const luck = `Lost ${me.lostWithBetter} of ${me.betterTeam} games with the better team. Unlucky, apparently.`;
    out.badge = index === 0
      ? `<span class="pc-badge mirror" title="${luck}">🪞 "as I predicted"</span>`
      : `<span class="pc-badge mirror" title="${luck}">🪞 self-ranked #1</span>`;
  }
  if (p === "Nick" && persona.nickGcdCount > 0) {
    out.gcdSuffix = `<sup class="asterisk" title="${persona.nickAllBetter} of ${persona.nickGcdCount} came with the better team in all three games">*</sup>`;
  }
  if (p === "Dylan") {
    out.badge = `<span class="pc-badge homebody" title="Runs it back on ${persona.runBackNights} of ${persona.nights} nights">🛋️ one and done</span>`;
  }
  return out;
}

//-------------------------------------------------------------
// TITLES
//-------------------------------------------------------------
function getGcdTitle(count) {
  if (count === 0) return "";
  return GCD_TITLES[Math.min(count, GCD_TITLES.length - 1)];
}

function getLcdTitle(count) {
  if (count === 0) return "";
  return LCD_TITLES[Math.min(count, LCD_TITLES.length - 1)];
}

function titleTier(count) {
  if (count >= 20) return "mythic";
  if (count >= 15) return "diamond";
  if (count >= 10) return "gold";
  if (count >= 5) return "silver";
  return "bronze";
}

//-------------------------------------------------------------
// EMOJI EFFECTS + TOAST
//-------------------------------------------------------------
function rainEmoji(el, emojis, count = 18) {
  if (!el) return;
  for (let i = 0; i < count; i++) {
    const s = document.createElement("span");
    s.className = "rain-emoji";
    s.textContent = emojis[Math.floor(Math.random() * emojis.length)];
    s.style.left = Math.random() * 100 + "%";
    s.style.animationDuration = (2.5 + Math.random() * 3) + "s";
    s.style.animationDelay = (Math.random() * 2) + "s";
    s.style.fontSize = (0.8 + Math.random() * 1.2) + "rem";
    el.appendChild(s);
    setTimeout(() => s.remove(), 7000);
  }
}

function burstEmoji(el, emoji, count = 16) {
  const rect = el.getBoundingClientRect();
  for (let i = 0; i < count; i++) {
    const s = document.createElement("span");
    s.className = "burst-emoji";
    s.textContent = emoji;
    s.style.left = rect.left + rect.width / 2 + "px";
    s.style.top = rect.top + rect.height / 2 + "px";
    s.style.setProperty("--dx", (Math.random() * 300 - 150) + "px");
    s.style.setProperty("--dy", (Math.random() * -250 - 50) + "px");
    document.body.appendChild(s);
    setTimeout(() => s.remove(), 1600);
  }
}

// Call fn on a double tap / double click (two taps inside `windowMs`).
function onDoubleTap(el, fn, windowMs = 1500) {
  if (!el) return;
  let taps = 0, timer = null;
  el.addEventListener("click", ev => {
    taps++;
    clearTimeout(timer);
    timer = setTimeout(() => { taps = 0; }, windowMs);
    if (taps >= 2) {
      taps = 0;
      fn(ev);
    }
  });
}

let toastTimer = null;
function showToast(msg) {
  let t = document.getElementById("toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "toast";
    t.setAttribute("role", "status");
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 3500);
}
