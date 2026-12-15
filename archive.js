//=============================================================
// ARCHIVE.JS — a finished season, frozen in amber.
// The page sets window.ARCHIVE_CONFIG = { game, results, teams }
// pointing at a snapshot of that season's results + team ratings.
// Everything here is computed from the snapshot; nothing is
// hand-entered, so another season's archive is one config away.
//=============================================================
const CFG = window.ARCHIVE_CONFIG || { game: "NHL 26", results: "archive/nhl26-results.json", teams: "archive/nhl26-teams.json" };

// Validated categorical order for chart series (see PLAYER_FLAVOR)
const CHART_ORDER = ["Tom", "Nick", "Ryan", "Dylan"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SURFACE = "#0f141d";

const flavor = p => PLAYER_FLAVOR[p] || { emoji: "🏒", color: "#94a3b8" };
const pct = (w, l) => (w + l ? Math.round((100 * w) / (w + l)) : 0);
const rec = (w, l) => `${w}–${l}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const logoUrl = abbr => `https://assets.nhle.com/logos/nhl/svg/${abbr}_dark.svg`;

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fill(str, p, n) {
  return String(str)
    .replace(/\{P\}/g, (p || "").toUpperCase())
    .replace(/\{p\}/g, p || "")
    .replace(/\{n\}/g, n ?? "");
}

// Day-seeded pick from a generic pool plus a player's own lines at double weight
function pickWithPersona(key, generic, own) {
  return pick(dailyRng("archive|" + CFG.game + "|" + key), generic.concat(own || [], own || []));
}

function fmtDate(d) {
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
}

//=============================================================
// THE NUMBERS
//=============================================================
function computeSeason(entries, teamList) {
  const rating = ratingMap(teamList);
  const abbrOf = Object.fromEntries(teamList.map(t => [t.name, t.abbr]));
  const sessions = buildSessions(entries);
  const stats = computeScoreboard(entries);
  const ranking = rankPlayers(stats);
  const persona = computePersonaStats(entries, rating);

  // Which session of the night (1 = first, 2+ = ran it back)
  const perNight = {};
  sessions.forEach(s => { s.nightIdx = (perNight[s.date] = (perNight[s.date] || 0) + 1); });

  // Per-player detail
  const P = {};
  PLAYERS.forEach(p => {
    P[p] = { best: 0, worst: 0, slot: [[0, 0], [0, 0], [0, 0]], betterGames: 0, worseGames: 0, underdogWins: 0, lostWithBetter: 0 };
    let cw = 0, cl = 0;
    sessions.forEach(s => s.games.forEach((e, i) => {
      const won = wonGame(e, p), lost = lostGame(e, p);
      if (won) { cw++; cl = 0; } else if (lost) { cl++; cw = 0; }
      P[p].best = Math.max(P[p].best, cw);
      P[p].worst = Math.max(P[p].worst, cl);
      if (i < 3) {
        if (won) P[p].slot[i][0]++;
        else if (lost) P[p].slot[i][1]++;
      }
    }));
  });

  // Ratings-based: upsets, underdog wins, losses with the better team
  let upsets = 0, ratedGames = 0;
  entries.forEach(e => {
    const wr = rating[e["Winning Team"]], lr = rating[e["Losing Team"]];
    if (wr == null || lr == null || wr === lr) return;
    ratedGames++;
    if (wr < lr) upsets++;
    PLAYERS.forEach(p => {
      const won = wonGame(e, p), lost = lostGame(e, p);
      if (!won && !lost) return;
      const hadBetter = won ? wr > lr : lr > wr;
      if (hadBetter) P[p].betterGames++; else P[p].worseGames++;
      if (won && !hadBetter) P[p].underdogWins++;
      if (lost && hadBetter) P[p].lostWithBetter++;
    });
  });

  // Duos (as teammates) and head-to-head (as opponents)
  const pairKey = (a, b) => [a, b].sort((x, y) => PLAYERS.indexOf(x) - PLAYERS.indexOf(y)).join("+");
  const pairs = {};
  const h2h = {};
  PLAYERS.forEach(a => { h2h[a] = {}; PLAYERS.forEach(b => { h2h[a][b] = 0; }); });
  entries.forEach(e => {
    const W = [e["Winning Player 1"], e["Winning Player 2"]];
    const L = [e["Losing Player 1"], e["Losing Player 2"]];
    if (W.every(Boolean)) { const k = pairKey(...W); (pairs[k] ||= { players: k.split("+"), w: 0, l: 0 }).w++; }
    if (L.every(Boolean)) { const k = pairKey(...L); (pairs[k] ||= { players: k.split("+"), w: 0, l: 0 }).l++; }
    W.forEach(a => L.forEach(b => { if (h2h[a] && h2h[a][b] !== undefined) h2h[a][b]++; }));
  });
  const duos = Object.values(pairs).sort((a, b) => (b.w / (b.w + b.l)) - (a.w / (a.w + a.l)) || b.w - a.w);

  // Teams
  const teamRec = {};
  entries.forEach(e => {
    [["Winning Team", "w"], ["Losing Team", "l"]].forEach(([col, k]) => {
      const name = e[col];
      if (!name) return;
      (teamRec[name] ||= { name, abbr: abbrOf[name] || "", w: 0, l: 0 })[k]++;
    });
  });
  const teamList2 = Object.values(teamRec).sort((a, b) => (b.w + b.l) - (a.w + a.l) || pct(b.w, b.l) - pct(a.w, a.l));

  // Calendar: nights per month, nights per weekday, droughts
  const nightDates = [...new Set(sessions.map(s => s.date).filter(Boolean))]
    .map(parseEntryDate).sort((a, b) => a - b);
  const first = nightDates[0], last = nightDates[nightDates.length - 1];
  const months = [];
  for (let y = first.getFullYear(), m = first.getMonth(); y < last.getFullYear() || (y === last.getFullYear() && m <= last.getMonth()); m === 11 ? (y++, m = 0) : m++) {
    months.push({ y, m, nights: 0, sessions: 0 });
  }
  const monthOf = d => months.find(x => x.y === d.getFullYear() && x.m === d.getMonth());
  nightDates.forEach(d => monthOf(d).nights++);
  sessions.forEach(s => { const d = parseEntryDate(s.date); if (d) monthOf(d).sessions++; });
  const weekdays = WEEKDAYS.map(() => 0);
  nightDates.forEach(d => weekdays[d.getDay()]++);
  let drought = { days: 0, from: null, to: null };
  for (let i = 1; i < nightDates.length; i++) {
    const days = Math.round((nightDates[i] - nightDates[i - 1]) / 86400000);
    if (days > drought.days) drought = { days, from: nightDates[i - 1], to: nightDates[i] };
  }

  // The GCD race (cumulative after each session) + the season strip (wins per session)
  const race = {}, strip = {}, lcdRun = {};
  PLAYERS.forEach(p => { race[p] = [0]; strip[p] = []; lcdRun[p] = 0; });
  const sweeps = [];
  sessions.forEach(s => {
    PLAYERS.forEach(p => {
      const gcd = sweptAll(s, p), lcd = sweptBy(s, p);
      race[p].push(race[p][race[p].length - 1] + (gcd ? 1 : 0));
      strip[p].push(s.games.filter(e => wonGame(e, p)).length);
      if (gcd) sweeps.push({ date: s.date, type: "gcd", player: p, n: race[p][race[p].length - 1] });
      if (lcd) sweeps.push({ date: s.date, type: "lcd", player: p, n: ++lcdRun[p] });
    });
  });

  return {
    entries, sessions, stats, ranking, persona, P, rating, abbrOf,
    upsets, ratedGames, duos, h2h, teams: teamList2,
    months, weekdays, drought, nightDates, first, last,
    race, strip, sweeps,
    runBackNights: persona.runBackNights,
    totalGcds: PLAYERS.reduce((t, p) => t + stats[p].gcds, 0),
    totalLcds: PLAYERS.reduce((t, p) => t + stats[p].lcds, 0)
  };
}

//=============================================================
// SHARED TOOLTIP (one floating element; built with textContent)
//=============================================================
const tip = {
  el: null,
  ensure() {
    if (this.el) return this.el;
    this.el = document.createElement("div");
    this.el.className = "viz-tip";
    this.el.setAttribute("role", "tooltip");
    document.body.appendChild(this.el);
    return this.el;
  },
  // rows: [{ color?, value, label }]
  show(clientX, clientY, title, rows) {
    const el = this.ensure();
    el.replaceChildren();
    if (title) {
      const t = document.createElement("div");
      t.className = "viz-tip-title";
      t.textContent = title;
      el.appendChild(t);
    }
    rows.forEach(r => {
      const row = document.createElement("div");
      row.className = "viz-tip-row";
      if (r.color) {
        const k = document.createElement("span");
        k.className = "viz-tip-key";
        k.style.background = r.color;
        row.appendChild(k);
      }
      const v = document.createElement("b");
      v.textContent = r.value;
      row.appendChild(v);
      if (r.label) {
        const l = document.createElement("span");
        l.textContent = r.label;
        row.appendChild(l);
      }
      el.appendChild(row);
    });
    el.classList.add("show");
    const pad = 12;
    const w = el.offsetWidth, h = el.offsetHeight;
    let x = clientX + 14, y = clientY - h - 12;
    if (x + w > window.innerWidth - pad) x = clientX - w - 14;
    if (x < pad) x = pad;
    if (y < pad) y = clientY + 18;
    el.style.left = x + "px";
    el.style.top = y + "px";
  },
  // Position against an element (for keyboard focus)
  showAt(target, title, rows) {
    const r = target.getBoundingClientRect();
    this.show(r.left + r.width / 2, r.top, title, rows);
  },
  hide() { if (this.el) this.el.classList.remove("show"); }
};
window.addEventListener("scroll", () => tip.hide(), { passive: true });

//=============================================================
// HEADER
//=============================================================
function renderHeader(S) {
  document.getElementById("arcDates").textContent =
    `${fmtDate(S.first)} → ${fmtDate(S.last)} · ${plural(S.nightDates.length, "night")} · ${S.entries.length} games`;
}

//=============================================================
// THE PODIUM — curtains, spotlights, rising blocks, a crown
// drop, a confetti cannon, and a penalty box for 4th place.
//=============================================================
function renderPodium(S) {
  const stage = document.getElementById("podium");
  const [first, second, third, fourth] = S.ranking;
  const champ = first;
  const ribbon = fill(pick(dailyRng("ribbon|" + CFG.game), PODIUM_RIBBONS), champ);

  const person = (p, place) => {
    const s = S.stats[p];
    const bits = personaBits(p, place - 1, S.persona);
    const caption = pickWithPersona("podium|" + p, PODIUM_CAPTIONS[place - 1], PODIUM_PERSONA[p]);
    return `
      <div class="pod p${place}" style="--pc:${flavor(p).color}" data-player="${p}">
        <div class="pod-person">
          ${place === 1 ? '<div class="pod-crown" aria-hidden="true">👑</div>' : ""}
          <div class="pod-avatar"><span>${flavor(p).emoji}</span></div>
          <div class="pod-name">${p}</div>
          <div class="pod-line"><b>${s.gcds}${bits.gcdSuffix}</b> GCD · ${rec(s.wins, s.losses)}</div>
          ${bits.badge ? `<div class="pod-badge">${bits.badge}</div>` : ""}
          <div class="pod-caption">${esc(caption)}</div>
        </div>
        <div class="pod-block">
          <span class="pod-medal" aria-hidden="true">${["🥇", "🥈", "🥉"][place - 1]}</span>
          <span class="pod-num">${place}</span>
          ${place === 1 ? `<span class="pod-plate">${esc(CFG.game)} CHAMPION</span>` : ""}
        </div>
      </div>`;
  };

  const sparkles = Array.from({ length: 10 }, (_, i) =>
    `<i style="--x:${(8 + (i * 37) % 84)}%;--y:${(6 + (i * 53) % 58)}%;--d:${(i * 0.37).toFixed(2)}s">✦</i>`).join("");

  stage.innerHTML = `
    <div class="stage-beams" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="stage-fireworks" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="stage-sparkles" aria-hidden="true">${sparkles}</div>
    <div class="stage-ribbon"><span>${esc(ribbon)}</span></div>
    <div class="podium">
      ${person(second, 2)}
      ${person(first, 1)}
      ${person(third, 3)}
    </div>
    <div class="stage-smoke" aria-hidden="true"></div>
    <div class="curtain left" aria-hidden="true"></div>
    <div class="curtain right" aria-hidden="true"></div>
    <div class="valance" aria-hidden="true"></div>
  `;

  // Cup engraving
  const cs = S.stats[champ];
  document.getElementById("cupPlate").innerHTML = `
    <div class="plate">
      <div class="plate-top">ENGRAVED ON THE CUP · FOREVER</div>
      <div class="plate-name">${esc(champ.toUpperCase())}</div>
      <div class="plate-line">${esc(CFG.game)} · ${cs.gcds} GCD · ${rec(cs.wins, cs.losses)} · “${esc(getGcdTitle(cs.gcds))}”</div>
    </div>`;

  // 4th place: the penalty box
  renderPenaltyBox(S, fourth);

  // Confetti cannon when the crown lands (and again on demand)
  const fire = () => confettiCannon(stage, 90);
  setTimeout(fire, prefersReducedMotion() ? 0 : 2600);

  const champEl = stage.querySelector(".pod.p1");
  onDoubleTap(champEl, () => {
    fire();
    rainEmoji(stage, ["👑", "🏆", "✨", flavor(champ).emoji], 26);
    showToast(fill(pickWithPersona("speech|" + champ + "|" + Date.now(), CHAMP_SPEECHES, CHAMP_SPEECH_PERSONA[champ]), champ));
  });
  stage.querySelectorAll(".pod.p2, .pod.p3").forEach(el => onDoubleTap(el, () => burstEmoji(el, flavor(el.dataset.player).emoji)));
}

function renderPenaltyBox(S, p) {
  const el = document.getElementById("penaltyBox");
  if (!p) { el.innerHTML = ""; return; }
  const s = S.stats[p];
  const bits = personaBits(p, 3, S.persona);
  const call = pickWithPersona("penalty|" + p, PENALTY_CALLS, PENALTY_PERSONA[p]);
  el.innerHTML = `
    <div class="pbox" style="--pc:${flavor(p).color}" title="Double-tap to appeal">
      <div class="pbox-sign"><span class="pbox-light"></span>PENALTY<span class="pbox-light"></span></div>
      <div class="pbox-body">
        <div class="pbox-glass">
          <div class="pbox-avatar">${flavor(p).emoji}</div>
          <div class="pbox-who">
            <div class="pbox-place">4TH PLACE</div>
            <div class="pbox-name">${p}</div>
            <div class="pbox-line">${s.gcds} GCD · ${rec(s.wins, s.losses)} ${bits.badge}</div>
          </div>
        </div>
        <div class="pbox-clock" aria-label="Penalty clock"><span id="pboxClock">2:00</span></div>
      </div>
      <div class="pbox-call">${esc(call)}</div>
    </div>`;

  // The clock runs down forever. 4th place is a season-long minor.
  let t = 120;
  const clock = document.getElementById("pboxClock");
  setInterval(() => {
    t = t <= 0 ? 120 : t - 1;
    clock.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
    if (t === 0) { clock.parentElement.classList.add("expired"); setTimeout(() => clock.parentElement.classList.remove("expired"), 1500); }
  }, 1000);

  const box = el.querySelector(".pbox");
  onDoubleTap(box, () => {
    box.classList.remove("shake"); void box.offsetWidth; box.classList.add("shake");
    showToast(`🚨 Appeal by ${p} reviewed. Ruling: the Sheet stands. Sit down.`);
  });
}

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Paper confetti — rectangles and ribbons, not emoji (that's the banner's gimmick)
function confettiCannon(el, count = 80) {
  if (!el || prefersReducedMotion()) return;
  const colors = ["#f6e7b8", "#d4af37", "#ffffff", "#fbbf24", "#e24d8b", "#2a8ff0", "#10b981", "#9887ef"];
  for (let i = 0; i < count; i++) {
    const c = document.createElement("i");
    c.className = "confetti";
    const fromLeft = i % 2 === 0;
    c.style.left = fromLeft ? "4%" : "96%";
    c.style.background = colors[i % colors.length];
    c.style.setProperty("--dx", `${(fromLeft ? 1 : -1) * (60 + Math.random() * 260)}px`);
    c.style.setProperty("--dy", `${-(160 + Math.random() * 220)}px`);
    c.style.setProperty("--fall", `${220 + Math.random() * 200}px`);
    c.style.setProperty("--rot", `${Math.random() * 1080 - 540}deg`);
    c.style.width = (5 + Math.random() * 6) + "px";
    c.style.height = (8 + Math.random() * 10) + "px";
    c.style.animationDelay = (Math.random() * 0.25) + "s";
    c.style.animationDuration = (2.2 + Math.random() * 1.6) + "s";
    el.appendChild(c);
    setTimeout(() => c.remove(), 4500);
  }
}

//=============================================================
// TALE OF THE TAPE — stat tiles
//=============================================================
function renderTape(S) {
  const upsetPct = pct(S.upsets, S.ratedGames - S.upsets);
  const days = Math.round((S.last - S.first) / 86400000);
  const busiest = S.months.slice().sort((a, b) => b.nights - a.nights)[0];
  const tiles = [
    { label: "Games played", value: S.entries.length, note: `${S.sessions.length} three-game sessions` },
    { label: "Nights on the ice", value: S.nightDates.length, note: `ran it back on ${S.runBackNights}` },
    { label: "GCDs awarded", value: S.totalGcds, note: "👑".repeat(Math.min(S.totalGcds, 12)) + (S.totalGcds > 12 ? "…" : ""), cls: "gold" },
    { label: "LCDs inflicted", value: S.totalLcds, note: "💀".repeat(Math.min(S.totalLcds, 12)) + (S.totalLcds > 12 ? "…" : ""), cls: "red" },
    { label: "Won by the worse team", value: upsetPct + "%", note: pick(dailyRng("upsetline"), ARCHIVE_UPSET_LINES) },
    { label: "Longest drought", value: S.drought.days + " days", note: S.drought.from ? `${fmtDate(S.drought.from)} → ${fmtDate(S.drought.to)}` : "" },
    { label: "Teams used", value: S.teams.length, note: `${S.teams[0].abbr} the most (${S.teams[0].w + S.teams[0].l} games)` },
    nickTile(S) || { label: "Busiest month", value: `${MONTH_NAMES[busiest.m].slice(0, 3)} ’${String(busiest.y).slice(2)}`, note: `${plural(busiest.nights, "night")} · ${days} days in the season` }
  ];
  document.getElementById("tape").innerHTML = tiles.map(t => `
    <div class="tile ${t.cls || ""}">
      <div class="tile-label">${t.label}</div>
      <div class="tile-value">${t.value}</div>
      <div class="tile-note">${esc(t.note)}</div>
    </div>`).join("");
}

// Nick's duo gets the higher-rated team by rule. How often did he actually have it?
function nickTile(S) {
  const share = p => {
    const x = S.P[p];
    return x.betterGames + x.worseGames ? Math.round((100 * x.betterGames) / (x.betterGames + x.worseGames)) : 0;
  };
  if (!S.P.Nick || !(S.P.Nick.betterGames + S.P.Nick.worseGames)) return null;
  const others = PLAYERS.filter(p => p !== "Nick");
  const avg = Math.round(others.reduce((t, p) => t + share(p), 0) / others.length);
  return { label: "Nick's asterisk index", value: share("Nick") + "%", note: `of his games came with the better team (everyone else: ${avg}%)` };
}

//=============================================================
// FINAL STANDINGS TABLE
//=============================================================
function renderFinalTable(S) {
  const rows = S.ranking.map((p, i) => {
    const s = S.stats[p];
    const bits = personaBits(p, i, S.persona);
    const titles = [getGcdTitle(s.gcds), getLcdTitle(s.lcds)].filter(Boolean);
    return `
      <tr class="rank-${i + 1}" style="--pc:${flavor(p).color}">
        <td class="ft-rank">${i + 1}</td>
        <td class="ft-player">
          <span class="ft-name">${flavor(p).emoji} ${p}</span>
          <span class="ft-titles">${titles.map((t, k) => `<span class="${k === 0 && s.gcds ? "g" : "l"}">“${esc(t)}”</span>`).join(" · ")}</span>
        </td>
        <td class="num gold">${s.gcds}${bits.gcdSuffix}</td>
        <td class="num red">${s.lcds}</td>
        <td class="num">${rec(s.wins, s.losses)}</td>
        <td class="num">${pct(s.wins, s.losses)}%</td>
        <td class="num ft-streak">${S.P[p].best}W · ${S.P[p].worst}L</td>
      </tr>`;
  }).join("");
  document.getElementById("finalTable").innerHTML = `
    <table class="ft">
      <thead><tr><th>#</th><th>Player</th><th>GCD</th><th>LCD</th><th>W–L</th><th>Win</th><th class="ft-streak">Best/worst run</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

//=============================================================
// CHART: THE GCD RACE — cumulative GCDs by session (step lines)
//=============================================================
function renderRace(S) {
  const box = document.getElementById("raceChart");
  const legend = document.getElementById("raceLegend");
  const N = S.sessions.length;
  const leader = S.ranking[0];

  legend.innerHTML = CHART_ORDER.map(p => `
    <span class="lg-item"><span class="lg-line" style="background:${flavor(p).color}"></span>${flavor(p).emoji} ${p} <b>${S.stats[p].gcds}</b></span>`).join("");

  function draw() {
    const W = Math.max(280, box.clientWidth);
    const H = W < 500 ? 210 : 250;
    const m = { l: 26, r: 64, t: 14, b: 26 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const maxV = Math.max(2, ...PLAYERS.map(p => S.stats[p].gcds));
    const step = maxV > 10 ? 5 : 2;
    const top = Math.ceil(maxV / step) * step;
    const x = i => m.l + (i / N) * pw;
    const y = v => m.t + ph - (v / top) * ph;

    let svg = `<svg class="viz" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Cumulative GCDs over the season for each player" tabindex="0">`;
    // gridlines + y ticks
    for (let v = 0; v <= top; v += step) {
      svg += `<line class="grid" x1="${m.l}" x2="${m.l + pw}" y1="${y(v)}" y2="${y(v)}"/>`;
      svg += `<text class="tick" x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
    }
    // month ticks along x (skip labels that would collide)
    let lastLabelX = -Infinity, prevMonth = null;
    S.sessions.forEach((s, i) => {
      const d = parseEntryDate(s.date);
      const key = d.getFullYear() * 12 + d.getMonth();
      if (key === prevMonth) return;
      prevMonth = key;
      const xi = x(i + 1);
      if (xi - lastLabelX < 34) return;
      lastLabelX = xi;
      svg += `<text class="tick" x="${xi}" y="${H - 6}" text-anchor="middle">${MONTH_NAMES[d.getMonth()].slice(0, 3)}</text>`;
    });
    // series (tiny vertical offsets so tied lines stay visible)
    CHART_ORDER.forEach((p, k) => {
      const off = (k - 1.5) * 1.6;
      const vals = S.race[p];
      let d = `M${x(0)},${y(vals[0]) + off}`;
      for (let i = 1; i <= N; i++) d += `H${x(i)}V${y(vals[i]) + off}`;
      svg += `<path class="series" d="${d}" stroke="${flavor(p).color}"/>`;
    });
    // end dots (with surface ring) + a direct label for the leader only
    CHART_ORDER.forEach((p, k) => {
      const off = (k - 1.5) * 1.6;
      svg += `<circle class="dot" cx="${x(N)}" cy="${y(S.race[p][N]) + off}" r="4.5" fill="${flavor(p).color}" stroke="${SURFACE}" stroke-width="2"/>`;
    });
    svg += `<text class="end-label" x="${x(N) + 9}" y="${y(S.race[leader][N]) + 4}">${esc(leader)} ${S.race[leader][N]}</text>`;
    // crosshair + hover dots + hit area
    svg += `<line class="crosshair" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" visibility="hidden"/>`;
    svg += `<g class="hover-dots" visibility="hidden">${CHART_ORDER.map(p => `<circle r="4.5" fill="${flavor(p).color}" stroke="${SURFACE}" stroke-width="2"/>`).join("")}</g>`;
    svg += `<rect class="hit" x="${m.l}" y="${m.t}" width="${pw}" height="${ph + m.b}" fill="transparent"/>`;
    svg += `</svg>`;
    box.innerHTML = svg;

    const el = box.querySelector("svg");
    const cross = el.querySelector(".crosshair");
    const dots = [...el.querySelectorAll(".hover-dots circle")];
    const dotGroup = el.querySelector(".hover-dots");
    let cur = N;

    const showAt = (i, clientX, clientY) => {
      cur = i;
      const xi = x(i);
      cross.setAttribute("x1", xi); cross.setAttribute("x2", xi);
      cross.setAttribute("visibility", "visible");
      dotGroup.setAttribute("visibility", "visible");
      CHART_ORDER.forEach((p, k) => {
        dots[k].setAttribute("cx", xi);
        dots[k].setAttribute("cy", y(S.race[p][i]) + (k - 1.5) * 1.6);
      });
      const title = i === 0 ? "Opening night eve" : `Session ${i} · ${S.sessions[i - 1].date}`;
      const rows = CHART_ORDER.slice()
        .sort((a, b) => S.race[b][i] - S.race[a][i])
        .map(p => ({ color: flavor(p).color, value: String(S.race[p][i]), label: `${p} GCDs` }));
      if (clientX == null) {
        const r = el.getBoundingClientRect();
        tip.show(r.left + xi, r.top + m.t + 10, title, rows);
      } else {
        tip.show(clientX, clientY, title, rows);
      }
    };
    const hideAll = () => {
      cross.setAttribute("visibility", "hidden");
      dotGroup.setAttribute("visibility", "hidden");
      tip.hide();
    };
    el.addEventListener("pointermove", ev => {
      const r = el.getBoundingClientRect();
      const i = Math.max(0, Math.min(N, Math.round(((ev.clientX - r.left - m.l) / pw) * N)));
      showAt(i, ev.clientX, ev.clientY);
    });
    el.addEventListener("pointerleave", hideAll);
    el.addEventListener("focus", () => showAt(cur));
    el.addEventListener("blur", hideAll);
    el.addEventListener("keydown", ev => {
      if (ev.key === "ArrowLeft") { showAt(Math.max(0, cur - 1)); ev.preventDefault(); }
      if (ev.key === "ArrowRight") { showAt(Math.min(N, cur + 1)); ev.preventDefault(); }
    });
  }

  draw();
  let rt = null;
  let lastW = box.clientWidth;
  window.addEventListener("resize", () => {
    clearTimeout(rt);
    rt = setTimeout(() => { if (box.clientWidth !== lastW) { lastW = box.clientWidth; draw(); } }, 150);
  });

  // Table view: every sweep in order (the race, written out)
  document.getElementById("raceTable").innerHTML = `
    <table class="mini-table">
      <thead><tr><th>Date</th><th>Sweep</th><th>Player</th><th>Their #</th></tr></thead>
      <tbody>${S.sweeps.map(w => `
        <tr><td>${w.date}</td><td>${w.type === "gcd" ? "👑 GCD" : "💀 LCD"}</td><td>${flavor(w.player).emoji} ${w.player}</td><td class="num">${w.n}</td></tr>`).join("")}
      </tbody>
    </table>`;
}

//=============================================================
// CHART: THE SEASON STRIP — every session, every player, one cell
//=============================================================
function renderStrip(S) {
  const box = document.getElementById("strip");
  const N = S.sessions.length;
  const label = w => w === 3 ? "3–0 👑" : w === 0 ? "0–3 💀" : `${w}–${3 - w}`;
  const rows = S.ranking.map(p => `
    <div class="strip-row" data-player="${p}">
      <div class="strip-name"><span class="strip-key" style="background:${flavor(p).color}"></span>${flavor(p).emoji} ${p}</div>
      <div class="strip-cells">${S.strip[p].map((w, i) => `<i class="w${w}" data-i="${i}"></i>`).join("")}</div>
    </div>`).join("");

  // month markers under the cells (skipped when they'd crowd the previous one)
  let marks = "", prev = null, lastPos = -100;
  S.sessions.forEach((s, i) => {
    const d = parseEntryDate(s.date);
    const key = d.getFullYear() * 12 + d.getMonth();
    if (key === prev) return;
    prev = key;
    const pos = (i / N) * 100;
    if (pos - lastPos < 9) return;
    lastPos = pos;
    marks += `<span style="left:${pos}%">${MONTH_NAMES[d.getMonth()].slice(0, 3)}</span>`;
  });

  box.innerHTML = `
    <div class="strip-grid" tabindex="0" role="img" aria-label="Wins per session for each player across the season">${rows}
      <div class="strip-row strip-axis"><div class="strip-name"></div><div class="strip-months">${marks}</div></div>
    </div>
    <div class="strip-legend">
      <span><i class="w0"></i>0–3 (LCD)</span><span><i class="w1"></i>1–2</span><span><i class="w2"></i>2–1</span><span><i class="w3"></i>3–0 (GCD)</span>
    </div>`;

  const grid = box.querySelector(".strip-grid");
  const firstCells = grid.querySelector(".strip-cells");
  let cur = N - 1;
  const highlight = i => {
    grid.querySelectorAll("i.on").forEach(c => c.classList.remove("on"));
    grid.querySelectorAll(`i[data-i="${i}"]`).forEach(c => c.classList.add("on"));
  };
  const rowsFor = i => S.ranking.map(p => {
    const w = S.strip[p][i];
    return { color: flavor(p).color, value: label(w), label: p };
  });
  const titleFor = i => {
    const s = S.sessions[i];
    return `${s.date}${s.nightIdx > 1 ? " · ran it back" : ""}`;
  };
  const showAt = (i, cx, cy) => {
    cur = i;
    highlight(i);
    if (cx == null) {
      const r = firstCells.children[i].getBoundingClientRect();
      tip.show(r.left, r.top, titleFor(i), rowsFor(i));
    } else tip.show(cx, cy, titleFor(i), rowsFor(i));
  };
  grid.addEventListener("pointermove", ev => {
    const r = firstCells.getBoundingClientRect();
    if (ev.clientX < r.left - 6) { tip.hide(); highlight(-1); return; }
    const i = Math.max(0, Math.min(N - 1, Math.floor(((ev.clientX - r.left) / r.width) * N)));
    showAt(i, ev.clientX, ev.clientY);
  });
  grid.addEventListener("pointerleave", () => { tip.hide(); highlight(-1); });
  grid.addEventListener("focus", () => showAt(cur));
  grid.addEventListener("blur", () => { tip.hide(); highlight(-1); });
  grid.addEventListener("keydown", ev => {
    if (ev.key === "ArrowLeft") { showAt(Math.max(0, cur - 1)); ev.preventDefault(); }
    if (ev.key === "ArrowRight") { showAt(Math.min(N - 1, cur + 1)); ev.preventDefault(); }
  });
}

//=============================================================
// SEASON AWARDS — computed winners, persona-flavored quips
//=============================================================
function leadersBy(valueFn) {
  const vals = PLAYERS.map(p => ({ p, v: valueFn(p) }));
  const best = Math.max(...vals.map(x => x.v));
  return { players: vals.filter(x => x.v === best).map(x => x.p), value: best };
}

function renderAwards(S) {
  const slotPct = (p, i) => pct(S.P[p].slot[i][0], S.P[p].slot[i][1]);
  const slotRec = (p, i) => rec(S.P[p].slot[i][0], S.P[p].slot[i][1]);
  const awards = [];
  const add = (key, emoji, name, winners, stat, n) => awards.push({ key, emoji, name, winners, stat, n });

  let L = leadersBy(p => S.stats[p].gcds);
  add("mostGcd", "👑", "Sweep Lord", L.players, plural(L.value, "GCD"), L.value);
  L = leadersBy(p => S.stats[p].lcds);
  add("mostLcd", "💀", "Punching Bag", L.players, plural(L.value, "LCD"), L.value);
  const heat = leadersBy(p => S.P[p].best);
  add("heater", "🔥", "Longest Heater", heat.players, `${heat.value} straight wins`, heat.value);
  const skid = leadersBy(p => S.P[p].worst);
  add("skid", "🧊", "Longest Skid", skid.players, `${skid.value} straight losses`, skid.value);
  L = leadersBy(p => slotPct(p, 0));
  add("fastStart", "⚡", "Fastest Out of the Gate", L.players, `${slotRec(L.players[0], 0)} in game 1s`, L.value);
  L = leadersBy(p => -slotPct(p, 0));
  add("slowStart", "🐌", "Still Lacing Up", L.players, `${slotRec(L.players[0], 0)} in game 1s`, -L.value);
  L = leadersBy(p => slotPct(p, 2));
  add("closer", "🔒", "The Closer", L.players, `${slotRec(L.players[0], 2)} in game 3s`, L.value);
  // Rates, not raw counts: Nick gets the better team by rule, which would skew counts
  L = leadersBy(p => pct(S.P[p].underdogWins, S.P[p].worseGames - S.P[p].underdogWins));
  const ud = S.P[L.players[0]];
  add("underdog", "🐶", "Underdog Bandit", L.players, `won ${ud.underdogWins} of ${ud.worseGames} with the worse team (${L.value}%)`, ud.underdogWins);
  L = leadersBy(p => pct(S.P[p].lostWithBetter, S.P[p].betterGames - S.P[p].lostWithBetter));
  const ul = S.P[L.players[0]];
  add("unlucky", "🌧️", "Robbed (Allegedly)", L.players, `lost ${ul.lostWithBetter} of ${ul.betterGames} with the better team (${L.value}%)`, ul.lostWithBetter);

  const bestDuo = S.duos[0], worstDuo = S.duos[S.duos.length - 1];
  add("duoBest", "🤝", "Dream Team", bestDuo.players, `${rec(bestDuo.w, bestDuo.l)} together`, null);
  add("duoWorst", "💔", "Couples Therapy", worstDuo.players, `${rec(worstDuo.w, worstDuo.l)} together`, null);

  let riv = { a: null, b: null, n: -1 };
  PLAYERS.forEach(a => PLAYERS.forEach(b => { if (a !== b && S.h2h[a][b] > riv.n) riv = { a, b, n: S.h2h[a][b] }; }));
  add("rivalry", "🎯", "Favorite Victim", [riv.a], `beat ${riv.b} ${riv.n} times`, riv.n);

  const eligible = S.teams.filter(t => t.w + t.l >= 8);
  const mvpTeam = S.teams.slice().sort((a, b) => b.w - a.w || pct(b.w, b.l) - pct(a.w, a.l))[0];
  const cursed = eligible.slice().sort((a, b) => pct(a.w, a.l) - pct(b.w, b.l) || b.l - a.l)[0];

  const cards = awards.map(a => {
    const solo = a.winners.length === 1 && !["duoBest", "duoWorst"].includes(a.key) ? a.winners[0] : null;
    const generic = AWARD_QUIPS[a.key] || [""];
    const quip = fill(pickWithPersona("award|" + a.key, generic, solo ? AWARD_QUIPS[a.key + "|" + solo] : null), solo || a.winners.join(" & "), a.n);
    const who = a.key.startsWith("duo")
      ? a.winners.map(p => flavor(p).emoji).join("") + " " + a.winners.join(" + ")
      : a.winners.map(p => `${flavor(p).emoji} ${p}`).join(" & ");
    const sameGuy = a.key === "skid" && heat.players.length === 1 && skid.players.length === 1 && heat.players[0] === skid.players[0]
      ? `<span class="aw-tag" title="Also won Longest Heater">🎢 same guy</span>` : "";
    return `
      <div class="award" style="--pc:${a.winners.length === 1 ? flavor(a.winners[0]).color : "#d4af37"}">
        <div class="aw-emoji" aria-hidden="true">${a.emoji}</div>
        <div class="aw-body">
          <div class="aw-name">${a.name}</div>
          <div class="aw-who">${who} ${sameGuy}</div>
          <div class="aw-stat">${a.stat}</div>
          <div class="aw-quip">${esc(quip)}</div>
        </div>
      </div>`;
  });

  const teamCard = (key, emoji, name, t, stat) => {
    const quip = pick(dailyRng("archive|" + CFG.game + "|award|" + key), AWARD_QUIPS[key]);
    return `
      <div class="award team">
        <div class="aw-emoji aw-logo"><img src="${logoUrl(t.abbr)}" alt="" onerror="this.replaceWith('${emoji}')"></div>
        <div class="aw-body">
          <div class="aw-name">${emoji} ${name}</div>
          <div class="aw-who">${esc(t.name)}</div>
          <div class="aw-stat">${stat}</div>
          <div class="aw-quip">${esc(quip)}</div>
        </div>
      </div>`;
  };
  cards.push(teamCard("teamMvp", "🏒", "Jersey of the Year", mvpTeam, `${rec(mvpTeam.w, mvpTeam.l)} · most wins`));
  if (cursed) cards.push(teamCard("cursed", "🪦", "Cursed Jersey", cursed, `${rec(cursed.w, cursed.l)} · worst record (8+ games)`));

  document.getElementById("awards").innerHTML = cards.join("");
}

//=============================================================
// CHART: DUO CHEMISTRY — diverging bars around .500
//=============================================================
function renderDuos(S) {
  const maxDev = Math.max(10, ...S.duos.map(d => Math.abs(pct(d.w, d.l) - 50)));
  const domain = Math.ceil(maxDev / 5) * 5; // ±domain percentage points
  const rows = S.duos.map(d => {
    const p = pct(d.w, d.l);
    const dev = p - 50;
    const width = (Math.abs(dev) / domain) * 50;
    const pos = dev >= 0;
    const names = d.players.map(x => `${flavor(x).emoji} ${x}`).join(" + ");
    return `
      <div class="duo-row" tabindex="0" data-tip="${esc(d.players.join(" + "))}|${d.w}|${d.l}|${p}">
        <div class="duo-name">${names}<span class="duo-rec">${rec(d.w, d.l)}</span></div>
        <div class="duo-track">
          <span class="duo-mid"></span>
          <span class="duo-bar ${pos ? "pos" : "neg"}" style="${pos ? "left:50%" : `right:50%`};width:${width}%"></span>
          <span class="duo-val ${pos ? "pos" : "neg"}" style="${pos ? `left:calc(50% + ${width}% + 6px)` : `right:calc(50% + ${width}% + 6px)`}">${p}%</span>
        </div>
      </div>`;
  }).join("");
  const box = document.getElementById("duos");
  box.innerHTML = `
    ${rows}
    <div class="duo-axis"><span>${50 - domain}%</span><span>.500</span><span>${50 + domain}%</span></div>`;
  box.querySelectorAll(".duo-row").forEach(row => {
    const [names, w, l, p] = row.dataset.tip.split("|");
    const rowsFor = () => [{ value: `${p}%`, label: `win rate as teammates` }, { value: `${w}–${l}`, label: "record" }];
    row.addEventListener("pointermove", ev => tip.show(ev.clientX, ev.clientY, names, rowsFor()));
    row.addEventListener("pointerleave", () => tip.hide());
    row.addEventListener("focus", () => tip.showAt(row.querySelector(".duo-track"), names, rowsFor()));
    row.addEventListener("blur", () => tip.hide());
  });
}

//=============================================================
// CHART: HEAD-TO-HEAD MATRIX
//=============================================================
function renderH2H(S) {
  const order = S.ranking;
  let html = `<div class="h2h" style="--n:${order.length}">`;
  html += `<div class="h2h-corner">row vs col</div>`;
  order.forEach(p => { html += `<div class="h2h-head">${flavor(p).emoji}<span>${p}</span></div>`; });
  order.forEach(a => {
    html += `<div class="h2h-head row">${flavor(a).emoji}<span>${a}</span></div>`;
    order.forEach(b => {
      if (a === b) { html += `<div class="h2h-cell self">—</div>`; return; }
      const w = S.h2h[a][b], l = S.h2h[b][a];
      const share = w + l ? w / (w + l) : 0.5;
      const dev = share - 0.5; // −0.5…0.5
      const alpha = Math.min(0.55, Math.abs(dev) * 2.6).toFixed(2);
      const tint = dev >= 0 ? `rgba(201, 147, 10, ${alpha})` : `rgba(216, 58, 74, ${alpha})`;
      html += `<div class="h2h-cell" tabindex="0" style="background:${tint}" data-a="${a}" data-b="${b}" data-w="${w}" data-l="${l}">
        <b>${w}–${l}</b><span>${pct(w, l)}%</span></div>`;
    });
  });
  html += `</div>`;
  const box = document.getElementById("h2h");
  box.innerHTML = html;
  box.querySelectorAll(".h2h-cell[data-a]").forEach(cell => {
    const { a, b, w, l } = cell.dataset;
    const title = `${a} vs ${b}`;
    const rows = () => [
      { value: w, label: `times ${a} beat ${b}` },
      { value: l, label: `times ${b} beat ${a}` }
    ];
    cell.addEventListener("pointermove", ev => tip.show(ev.clientX, ev.clientY, title, rows()));
    cell.addEventListener("pointerleave", () => tip.hide());
    cell.addEventListener("focus", () => tip.showAt(cell, title, rows()));
    cell.addEventListener("blur", () => tip.hide());
  });
}

//=============================================================
// TEAMS — the jerseys of the season
//=============================================================
function renderTeams(S) {
  const box = document.getElementById("teams");
  const rowsHTML = list => list.map(t => `
    <tr>
      <td class="tm-team"><img src="${logoUrl(t.abbr)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><b>${t.abbr}</b><span>${esc(t.name)}</span></td>
      <td class="num">${t.w + t.l}</td>
      <td class="num">${rec(t.w, t.l)}</td>
      <td class="num">${pct(t.w, t.l)}%</td>
    </tr>`).join("");
  const SHOW = 8;
  box.innerHTML = `
    <table class="mini-table teams-table">
      <thead><tr><th>Team</th><th class="num">GP</th><th class="num">W–L</th><th class="num">Win</th></tr></thead>
      <tbody>${rowsHTML(S.teams.slice(0, SHOW))}</tbody>
    </table>
    ${S.teams.length > SHOW ? `<button type="button" class="more-btn" id="teamsMore">Show all ${S.teams.length} teams</button>` : ""}`;
  const more = document.getElementById("teamsMore");
  if (more) more.addEventListener("click", () => {
    const body = box.querySelector("tbody");
    const all = body.children.length > SHOW;
    body.innerHTML = rowsHTML(all ? S.teams.slice(0, SHOW) : S.teams);
    more.textContent = all ? `Show all ${S.teams.length} teams` : "Show fewer";
  });
}

//=============================================================
// CHART: WHEN WE PLAYED — nights per month (columns) + weekdays
//=============================================================
function renderCalendar(S) {
  const box = document.getElementById("calendar");
  const COLOR = "#c9930a";

  function draw() {
    const W = Math.max(280, box.clientWidth);
    const H = 190;
    const m = { l: 8, r: 8, t: 20, b: 24 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const n = S.months.length;
    const slot = pw / n;
    const bw = Math.min(24, slot - 6);
    const maxV = Math.max(...S.months.map(x => x.nights), 1);
    const y = v => m.t + ph - (v / maxV) * ph;
    let svg = `<svg class="viz" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Nights played per month">`;
    svg += `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${m.t + ph}" y2="${m.t + ph}"/>`;
    S.months.forEach((mo, i) => {
      const cx = m.l + slot * i + slot / 2;
      const h = (mo.nights / maxV) * ph;
      const x0 = cx - bw / 2, y0 = m.t + ph - h;
      if (mo.nights > 0) {
        const r = Math.min(4, h);
        svg += `<path class="col" fill="${COLOR}" d="M${x0},${m.t + ph}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}H${x0 + bw - r}Q${x0 + bw},${y0} ${x0 + bw},${y0 + r}V${m.t + ph}Z"/>`;
        svg += `<text class="cap" x="${cx}" y="${y0 - 5}" text-anchor="middle">${mo.nights}</text>`;
      } else {
        svg += `<text class="cap zero" x="${cx}" y="${m.t + ph - 5}" text-anchor="middle">0</text>`;
      }
      const lbl = slot < 26 ? MONTH_NAMES[mo.m].slice(0, 1) : MONTH_NAMES[mo.m].slice(0, 3);
      svg += `<text class="tick" x="${cx}" y="${H - 7}" text-anchor="middle">${lbl}</text>`;
      svg += `<rect class="hit" data-i="${i}" x="${m.l + slot * i}" y="${m.t}" width="${slot}" height="${ph + m.b}" fill="transparent" tabindex="0"/>`;
    });
    svg += `</svg>`;
    box.innerHTML = svg;
    box.querySelectorAll("rect.hit").forEach(r => {
      const mo = S.months[+r.dataset.i];
      const title = `${MONTH_NAMES[mo.m]} ${mo.y}`;
      const rows = () => [{ color: COLOR, value: String(mo.nights), label: `night${mo.nights === 1 ? "" : "s"}` }, { value: String(mo.sessions), label: "sessions" }];
      r.addEventListener("pointermove", ev => tip.show(ev.clientX, ev.clientY, title, rows()));
      r.addEventListener("pointerleave", () => tip.hide());
      r.addEventListener("focus", () => tip.showAt(r, title, rows()));
      r.addEventListener("blur", () => tip.hide());
    });
  }
  draw();
  let rt = null, lastW = box.clientWidth;
  window.addEventListener("resize", () => {
    clearTimeout(rt);
    rt = setTimeout(() => { if (box.clientWidth !== lastW) { lastW = box.clientWidth; draw(); } }, 150);
  });

  // Weekdays: a small ranked row, the top day called out
  const maxW = Math.max(...S.weekdays);
  const topDay = S.weekdays.indexOf(maxW);
  document.getElementById("weekdays").innerHTML = `
    <div class="wk-callout"><b>${WEEKDAY_NAMES[topDay]}</b> is chel night · ${maxW} of ${S.nightDates.length} nights</div>
    <div class="wk-row">${S.weekdays.map((v, i) => `
      <div class="wk ${i === topDay ? "top" : ""}" title="${WEEKDAY_NAMES[i]}: ${plural(v, "night")}">
        <div class="wk-bar"><span style="height:${maxW ? (v / maxW) * 100 : 0}%"></span></div>
        <div class="wk-val">${v}</div>
        <div class="wk-day">${WEEKDAYS[i]}</div>
      </div>`).join("")}
    </div>`;
}

//=============================================================
// THE FULL GAME LOG — every night, every game, filterable
//=============================================================
function renderLog(S) {
  const state = { kind: "all", player: null, open: false };
  const kinds = [
    { k: "all", label: `All nights` },
    { k: "gcd", label: "👑 GCD nights" },
    { k: "lcd", label: "💀 LCD nights" },
    { k: "runback", label: "🔁 Ran it back" }
  ];
  const filters = document.getElementById("logFilters");
  filters.innerHTML = `
    <div class="chip-row" role="group" aria-label="Filter nights">
      ${kinds.map(x => `<button type="button" class="chip" data-kind="${x.k}">${x.label}</button>`).join("")}
    </div>
    <div class="chip-row" role="group" aria-label="Focus a player">
      <button type="button" class="chip" data-player="">Everyone</button>
      ${PLAYERS.map(p => `<button type="button" class="chip" data-player="${p}" style="--pc:${flavor(p).color}">${flavor(p).emoji} ${p}</button>`).join("")}
      <button type="button" class="chip ghost" id="logExpand">Expand all</button>
    </div>
    <div class="log-count" id="logCount"></div>`;

  const sessionHTML = s => {
    const d = parseEntryDate(s.date);
    const tags = [];
    PLAYERS.forEach(p => {
      if (sweptAll(s, p)) tags.push(`<span class="lg-tag gcd">👑 ${p}</span>`);
      if (sweptBy(s, p)) tags.push(`<span class="lg-tag lcd">💀 ${p}</span>`);
    });
    if (s.nightIdx > 1) tags.push(`<span class="lg-tag rb">🔁 ran it back</span>`);
    const chips = PLAYERS.map(p => {
      const w = s.games.filter(e => wonGame(e, p)).length, l = s.games.filter(e => lostGame(e, p)).length;
      const cls = sweptAll(s, p) ? "swept" : sweptBy(s, p) ? "sweptby" : "";
      const focus = state.player === p ? "focus" : state.player ? "dim" : "";
      return `<span class="sess-chip ${cls} ${focus}" style="--player-color:${flavor(p).color}">${p.charAt(0)} <b>${w}-${l}</b></span>`;
    }).join("");
    const games = s.games.map((e, i) => {
      const wt = e["Winning Team"], lt = e["Losing Team"];
      const wa = S.abbrOf[wt] || "", la = S.abbrOf[lt] || "";
      const winners = [e["Winning Player 1"], e["Winning Player 2"]].filter(Boolean);
      const losers = [e["Losing Player 1"], e["Losing Player 2"]].filter(Boolean);
      const mark = list => list.map(p => state.player === p ? `<b class="me">${p}</b>` : p).join(" + ");
      const upset = (S.rating[wt] ?? 0) < (S.rating[lt] ?? 0);
      return `
        <div class="lg-game">
          <span class="lg-g">G${i + 1}</span>
          <span class="lg-teams">
            <img src="${logoUrl(wa)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><b>${wa || esc(wt)}</b>
            <span class="lg-def">def.</span>
            <img src="${logoUrl(la)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><span class="lg-loser">${la || esc(lt)}</span>
            ${upset ? '<span class="lg-upset" title="Won with the lower-rated team">upset</span>' : ""}
          </span>
          <span class="lg-players">${mark(winners)} <i>over</i> ${mark(losers)}</span>
        </div>`;
    }).join("");
    return `
      <details class="session log-session" ${state.open ? "open" : ""}>
        <summary>
          <span class="sess-date">${s.date}</span>
          <span class="lg-dow">${WEEKDAYS[d.getDay()]}</span>
          <span class="sess-chips">${chips}</span>
          ${tags.join("")}
        </summary>
        <div class="sess-detail">${games}</div>
      </details>`;
  };

  const matches = s => {
    const who = state.player ? [state.player] : PLAYERS;
    if (state.kind === "gcd") return who.some(p => sweptAll(s, p));
    if (state.kind === "lcd") return who.some(p => sweptBy(s, p));
    if (state.kind === "runback") return s.nightIdx > 1;
    return true;
  };

  function draw() {
    filters.querySelectorAll("[data-kind]").forEach(b => b.classList.toggle("on", b.dataset.kind === state.kind));
    filters.querySelectorAll("[data-player]").forEach(b => b.classList.toggle("on", (b.dataset.player || null) === state.player));
    document.getElementById("logExpand").textContent = state.open ? "Collapse all" : "Expand all";

    const list = S.sessions.filter(matches).slice().reverse(); // newest first
    let html = "", curMonth = null;
    list.forEach(s => {
      const d = parseEntryDate(s.date);
      const key = `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
      if (key !== curMonth) {
        if (curMonth) html += `</div>`;
        curMonth = key;
        const n = list.filter(x => { const dd = parseEntryDate(x.date); return dd.getMonth() === d.getMonth() && dd.getFullYear() === d.getFullYear(); }).length;
        html += `<div class="log-month"><div class="log-month-head">${key.toUpperCase()} <span>${plural(n, "session")}</span></div>`;
      }
      html += sessionHTML(s);
    });
    if (curMonth) html += `</div>`;
    document.getElementById("log").innerHTML = html || `<p class="empty-note">Nothing matches. Somehow.</p>`;
    const games = list.reduce((t, s) => t + s.games.length, 0);
    document.getElementById("logCount").textContent = `Showing ${plural(list.length, "session")} · ${games} games`;
  }

  filters.addEventListener("click", ev => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.id === "logExpand") state.open = !state.open;
    else if (b.dataset.kind) state.kind = b.dataset.kind;
    else if ("player" in b.dataset) state.player = b.dataset.player || null;
    draw();
  });
  draw();
}

//=============================================================
// INIT
//=============================================================
async function initArchive() {
  document.title = `${CFG.game} Hall of Fame · Chel Matchups`;
  onDoubleTap(document.getElementById("arcTitle"), () => {
    rainEmoji(document.body, ["🏆", "🏒", "🥇", "✨"], 40);
    showToast(`🏛️ The ${CFG.game} archives thank you for your visit.`);
  });
  try {
    const [entries, teamList] = await Promise.all([loadJSON(CFG.results), loadJSON(CFG.teams)]);
    const S = computeSeason(entries, teamList);
    renderHeader(S);
    renderPodium(S);
    renderTape(S);
    renderFinalTable(S);
    renderRace(S);
    renderStrip(S);
    renderAwards(S);
    renderDuos(S);
    renderH2H(S);
    renderTeams(S);
    renderCalendar(S);
    renderLog(S);
  } catch (err) {
    console.error(err);
    document.getElementById("podium").innerHTML = `<p class="empty-note">The archives are locked (couldn't load the ${esc(CFG.game)} data). Try a refresh.</p>`;
  }
}

window.addEventListener("DOMContentLoaded", initArchive);
