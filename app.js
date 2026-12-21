/* Baanrak guide to Niseko.
   Places and the house location live in Supabase (see supabase/schema.sql).
   Guests read them with guide_get(). Host changes go through host_* functions,
   and each one checks the 6-digit PIN on the server. places.js is the offline copy. */
(function () {
"use strict";
const app = document.getElementById("app");
const Q = new URLSearchParams(location.search);
const API = "https://hqzetzsakmnshvlmrgzr.supabase.co/rest/v1/rpc/";
const KEY = "sb_publishable_jS0ExEUYSR2U5shg359rQg_rnbYsuAl";      // public key, safe to ship: it can only call the functions in schema.sql
const mem = {};
const store = {
  get(k, d) { if (k in mem) return mem[k]; try { const v = localStorage.getItem("bg." + k); if (v != null) return (mem[k] = JSON.parse(v)); } catch (e) {} return d; },
  set(k, v) { mem[k] = v; try { localStorage.setItem("bg." + k, JSON.stringify(v)); } catch (e) {} }
};
const CATS = {
  eat: { label: "Eat", one: "restaurant", many: "restaurants" },
  onsen: { label: "Onsen", one: "onsen", many: "onsen" },
  ski: { label: "Ski", one: "resort", many: "resorts" },
  shops: { label: "Shops", one: "shop", many: "shops" }
};
const ORDER = ["eat", "onsen", "ski", "shops"];
const SAMPLE_HOUSE = { lat: 42.844, lng: 140.64, sample: true };
const LIFT = "https://www.niseko.ne.jp/en/niseko-lift-status/";
const blank = () => ({ url: "", name: "", cat: "", type: "", desc: "", know: "", hours: "", phone: "", pick: false, isNew: true, img: "", mapUrl: "", liftUrl: "" });
const S = { unlocked: false, pin: "", pinMsg: "", q: Q.get("q") || "", type: "All", near: "house", me: null, meMsg: "",
  tab: "add", editing: null, ask: null, eq: "", ecat: "all", moreTypes: false, toast: null, wx: null, form: blank(), setMsg: {}, srv: null, hostPin: "", busy: false };

const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ic = (n, c) => `<svg class="ic${c ? " " + c : ""}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const count = (n, c) => `${n} ${n === 1 ? CATS[c].one : CATS[c].many}`;

/* ---------- data ---------- */
function places() { return S.srv ? S.srv.places : window.PLACES; }
const house = () => (S.srv && S.srv.house) || SAMPLE_HOUSE;
const origin = () => (S.near === "me" && S.me) ? S.me : house();
function rpc(fn, args) {
  return fetch(API + fn, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args || {}) })
    .then(r => { if (!r.ok) throw new Error("http " + r.status); return r.json(); });
}
function loadGuide(mode) {        // mode: "quiet" skips the redraw while someone is typing, "none" never redraws
  return rpc("guide_get").then(d => {
    if (!d || !Array.isArray(d.places)) throw new Error("bad answer");
    S.srv = d; store.set("guide", d);
    const a = document.activeElement, typing = a && /^(INPUT|TEXTAREA)$/.test(a.tagName);
    if (mode !== "none" && !(mode === "quiet" && typing)) render();
  }).catch(() => {});
}
function hostErr(r) {
  const e = r && r.error;
  if (e === "wrong_pin") return `Wrong PIN. ${r.tries_left} ${r.tries_left === 1 ? "try" : "tries"} left.`;
  if (e === "locked") return `Too many wrong tries. Try again in ${r.wait_min} min.`;
  if (e === "bad_link") return "That Google Maps link was not accepted.";
  if (e === "too_big") return "The photo is too large. Try a smaller one.";
  if (e === "not_set_up") return "Host tools are not set up yet.";
  return "That did not save. Try again.";
}
function hostCall(fn, args, done) {      // every host change: the server checks the PIN again
  if (S.busy) return; S.busy = true;
  const g = document.getElementById("go"); if (g) { g.disabled = true; g.textContent = "Saving..."; }
  rpc(fn, Object.assign({ p_pin: S.hostPin }, args)).then(r => {
    if (r && r.ok) return loadGuide("none").then(() => { S.busy = false; done(r); });
    S.busy = false;
    if (r && (r.error === "wrong_pin" || r.error === "locked")) { S.unlocked = false; S.hostPin = ""; S.pinMsg = hostErr(r); return render(); }
    say(hostErr(r)); render();
  }).catch(() => { S.busy = false; say("Could not reach the server. Nothing was saved."); render(); });
}
function km(p) {
  if (p.lat == null) return null;
  const o = origin(), r = Math.PI / 180, dy = (p.lat - o.lat) * r, dx = (p.lng - o.lng) * r;
  const a = Math.sin(dy / 2) ** 2 + Math.cos(o.lat * r) * Math.cos(p.lat * r) * Math.sin(dx / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a)) * 1.35;               // road is longer than a straight line
}
const mins = p => { const k = km(p); return k == null ? null : Math.max(2, Math.round(k / 40 * 60)); };   // snowy roads, about 40 km/h
const drive = p => { const m = mins(p); return m == null ? "" : `${m} min ${S.near === "me" && S.me ? "from you" : "drive"}${m >= 40 ? ", day trip" : ""}`; };
const walk = p => { const k = km(p); return k != null && k <= 0.75 ? `<br><span class="nw wk">${Math.max(3, Math.round(k / 4.5 * 60))} min walk</span>` : ""; };
const bits = l => l.filter(Boolean).map(x => `<span class="nw">${esc(x)}</span>`).join('<span class="sep"> · </span>');
const byNear = l => l.slice().sort((a, b) => (mins(a) == null ? 1e9 : mins(a)) - (mins(b) == null ? 1e9 : mins(b)));
const saved = () => store.get("saved", []);

/* ---------- pieces ---------- */
function finder() {
  const n = saved().length, big = !!store.get("big", false);
  return `<div class="finder"><label class="pill">${ic("find")}<input id="q" type="search" placeholder="Search places" aria-label="Search all places" value="${esc(S.q)}" autocomplete="off" enterkeyhint="search">${S.q ? `<button type="button" class="clr" data-act="clearq" aria-label="Clear search">${ic("x", "s")}</button>` : ""}</label>
  <button class="fb" data-act="big" data-v="${big ? 0 : 1}" aria-pressed="${big}"><span class="aa">Aa</span><small>${big ? "Turn off big text" : "Bigger text"}</small></button>
  <a class="fb" href="#saved">${ic(n ? "heart-on" : "heart")}<small>Saved${n ? " (" + n + ")" : ""}</small></a></div>`;
}
function sill(cur) {
  const item = (k, label) => `<a href="#${k}"${cur === k ? ' aria-current="page"' : ""}>${ic(k)}${label}</a>`;
  return `<nav class="sill" aria-label="Categories">${item("home", "Home")}${ORDER.map(k => item(k, CATS[k].label)).join("")}</nav>`;
}
function toast() {
  if (!S.toast) return "";
  return `<div class="toast" role="status">${ic("check", "s")}<span style="flex:1">${esc(S.toast.msg)}</span>${S.toast.undo ? `<button data-act="undo" style="font-weight:700;text-decoration:underline">Undo</button>` : ""}</div>`;
}
function say(msg, undo) { S.toast = { msg, undo }; clearTimeout(say.t); say.t = setTimeout(() => { S.toast = null; const t = document.querySelector(".toast"); if (t) t.remove(); }, 7000); }
function thumb(p) { return p.img ? `<img src="${esc(p.img)}" alt="" loading="lazy">` : `<div class="noimg">${ic(p.cat || "pin")}</div>`; }
function metaLine(p) { return bits([p.type, drive(p)]) + walk(p); }
function card(p, preview) {
  const on = saved().includes(p.id), big = !!store.get("big", false);
  let extras = (p.extras || []).map(x => x.map
    ? `<a class="out" href="#map-${esc(p.id)}">${ic("map", "s")}${esc(x.label)}</a>`
    : `<a class="out" href="${esc(x.url)}" target="_blank" rel="noopener">${ic(x.label === "Lift status" ? "snow" : x.label === "Trail map" ? "map" : "next", "s")}${esc(x.label)}</a>`).join("");
  if (p.phone) extras += `<a class="out" href="tel:${esc(p.phone.replace(/[^\d+]/g, ""))}">${ic("phone", "s")}Call</a>`;
  if (p.cat === "ski" && !extras && !preview) extras = `<p class="none">No trail map or lift page for this resort yet.</p>`;
  const tags = (p.pick ? `<span class="tag">Our pick</span>` : "") + (p.isNew ? `<span class="new">New</span>` : "");
  const save = preview ? "" : `<button class="out sv${on ? " on" : ""}" data-act="save" data-id="${esc(p.id)}" aria-pressed="${on}">${ic(on ? "heart-on" : "heart", "s")}${on ? "Saved" : "Save"}</button>`;
  return `<article class="place">${thumb(p)}<div class="tx">
    <h3>${esc(p.name) || "Name of the place"}</h3>
    ${tags ? `<div class="tags">${tags}</div>` : ""}
    ${metaLine(p) ? `<div class="meta">${metaLine(p)}</div>` : ""}
    ${p.desc ? `<p class="say">${esc(big && p.short && !preview ? p.short + "." : p.desc)}</p>` : ""}
    ${p.hours ? `<p class="know">Hours: ${esc(p.hours)}</p>` : ""}
    ${p.know ? `<p class="know">Good to know: ${esc(p.know)}</p>` : ""}
  </div><div class="btns">${extras && extras.indexOf("<p") !== 0 ? `<div class="xs">${extras}</div>` : extras}${p.mapnote && !preview ? `<p class="none">${esc(p.mapnote)}</p>` : ""}${save}<a class="out gm" ${p.url ? `href="${esc(p.url)}" target="_blank" rel="noopener"` : ""}>${ic("pin", "s")}Directions and hours</a></div></article>`;
}
function row(p, first, withCat) {
  const tags = (p.pick ? '<span class="tag">Our pick</span> ' : "") + (p.isNew ? '<span class="new">New</span>' : ""), meta = bits(withCat ? [CATS[p.cat].label, drive(p)] : [p.type, drive(p)]) + walk(p);
  return `<a class="rowp${first ? " first" : ""}" href="${esc(p.url)}" target="_blank" rel="noopener" aria-label="${esc(p.name)}, directions and hours in Google Maps">${thumb(p)}<span class="t"><b>${esc(p.name)}</b>${tags ? `<small class="tg">${tags}</small>` : ""}<small>${meta}</small><small class="why">${esc(p.short || "")}</small>${p.hours ? `<small class="why">Hours: ${esc(p.hours)}</small>` : ""}${p.know ? `<small class="why">Good to know: ${esc(p.know)}</small>` : ""}</span><span class="go"><span class="dot">${ic("pin")}</span><span class="gl">Directions <br>and hours</span></span></a>`;
}

/* ---------- home ---------- */
function hourNow() {
  if (Q.get("t")) return +Q.get("t");
  try { return +new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Tokyo" }).format(new Date()) % 24; } catch (e) { return new Date().getHours(); }
}
const DAY3 = "Sun|Mon|Tue|Wed|Thu|Fri|Sat", DAYS = DAY3.split("|");
function dayNow() {
  if (Q.get("d")) return DAYS.indexOf(Q.get("d"));
  try { return DAYS.indexOf(new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "Asia/Tokyo" }).format(new Date())); } catch (e) { return new Date().getDay(); }
}
// Reads the hours line. False only when it clearly says the place is shut today or outside this time window.
function fits(p, win) {
  const s = p.hours || ""; if (!s || !win) return true;
  if (/^temporarily closed/i.test(s)) return false;
  const c = s.match(new RegExp("closed ((?:" + DAY3 + ")(?:(?: to | and |, )(?:" + DAY3 + "))*)"));
  if (c) { const d = c[1].match(new RegExp(DAY3, "g")).map(x => DAYS.indexOf(x)); let off = d;
    if (c[1].includes(" to ") && d.length === 2) { off = []; for (let i = d[0]; off.length < 7; i = (i + 1) % 7) { off.push(i); if (i === d[1]) break; } }
    if (off.includes(dayNow())) return false; }
  const r = [...s.matchAll(/(\d{1,2}):(\d\d) to (\d{1,2}):(\d\d)/g)].map(m => [+m[1] + m[2] / 60, +m[3] + m[4] / 60]);
  return !r.length || r.some(x => x[0] < win[1] && x[1] > win[0]);
}
function moment(h, all) {
  const n = c => all.filter(p => p.cat === c).length;
  const lift = ["Lift status", "live, 4 resorts", LIFT, "snow"], map = ["Trail map", "United, 2015-16", "#map-annupuri", "map"];
  const eat = ["See all " + n("eat"), "restaurants", "#eat", "eat"];
  if (h >= 5 && h < 10) return { title: "Ski this morning", cat: "ski", quick: [lift, map] };
  if (h >= 10 && h < 14) return { title: "Lunch nearby", cat: "eat", skip: ["Sweets"], win: [11.5, 14], quick: [eat, map] };
  if (h >= 14 && h < 17) return { title: "Onsen this afternoon", cat: "onsen", win: [14.5, 16.5], quick: [["Dinner ideas", count(n("eat"), "eat"), "#eat", "eat"], ["Groceries", count(n("shops"), "shops"), "#shops", "shops"]] };
  if (h >= 17 && h < 22) return { title: "Dinner tonight", cat: "eat", skip: ["Sweets", "Cafe", "Bakery"], win: [18, 20.5], quick: [eat, ["Onsen after", count(n("onsen"), "onsen") + " nearby", "#onsen", "onsen"]] };
  return { title: "Plan tomorrow", cat: "ski", quick: [lift, map] };
}
function scene(h) {
  const mode = (h >= 7 && h < 16) ? "day" : (h >= 16 && h < 18) || (h >= 5 && h < 7) ? "dusk" : "night";
  const lights = [[70, 112], [88, 109], [132, 113], [286, 111], [306, 113], [150, 110], [396, 112]].map(l => `<rect x="${l[0]}" y="${l[1]}" width="5" height="5" rx="1" fill="#F4B860" style="opacity:var(--lit)"/>`).join("");
  const stars = [[84, 50], [120, 24], [150, 62], [262, 14], [344, 66], [200, 12], [60, 80]].map(s => `<circle cx="${s[0]}" cy="${s[1]}" r="1.4" fill="#F0F5FA" style="opacity:var(--lit)"/>`).join("");
  return `<div class="hero"><div class="plate"><h1>Baanrak</h1><p>Our guide to Niseko and nearby</p></div>
  <div class="scene ${mode}" role="img" aria-label="Mt. Yotei seen from the house">
  <svg viewBox="90 6 264 170" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--s1)"/><stop offset=".36" style="stop-color:var(--s2)"/><stop offset=".56" style="stop-color:var(--s3)"/></linearGradient></defs>
  <rect width="440" height="210" fill="url(#sky)"/>${stars}<circle cx="300" cy="42" r="11" style="fill:var(--orb)"/>
  <path d="M100 108 184 34q8-8 20-7l34-1q10 0 18 8l88 74z" style="fill:var(--m1)"/><path d="M238 26q10 0 18 8l88 74H262l-28-46z" style="fill:var(--m2)"/>
  <path d="M0 106q60-13 126-7t110 3 100-6 104 7v20H0z" style="fill:var(--f)"/><path d="M0 112q80-8 180-3t260-4v20H0z" style="fill:var(--h)"/>
  <path d="M0 119q110-8 220-4t220-3v98H0z" style="fill:var(--n1)"/><path d="M0 127q120-8 240-4t200-2v89H0z" style="fill:var(--n2)"/>
  <path d="M132 152v-20l22-15 22 15v20z" style="fill:var(--t)"/><path d="M125 134l29-21 29 21-4 5-25-18-25 18z" fill="#F7FAFD"/><rect x="148" y="136" width="12" height="16" rx="1.5" fill="#F4B860"/>
  <g style="fill:var(--t)"><path d="M290 142l9-30 9 30zM312 148l7-23 7 23zM274 146l6-18 6 18z"/></g></svg></div></div>`;
}
const WX = c => c === 0 ? "Clear sky" : c <= 3 ? "Cloudy" : c <= 48 ? "Fog" : c <= 67 ? "Rain" : c <= 77 ? "Snowing" : c <= 82 ? "Rain showers" : c <= 86 ? "Snow showers" : "Storm";
function wxLine() {
  const w = S.wx; if (!w) return "";
  if (w.note) return `<div class="wx row">${ic("snow")}<span><b>Niseko weather and new snow</b><br>Could not load the live numbers just now.</span></div>`;
  const cm = v => (v < 0.5 ? "0" : Math.round(v)) + " cm", deg = v => String(Math.round(v)).replace("-", "\u2212") + "°C";
  return `<div class="wx"><div class="figs"><span class="fig"><b>${cm(w.last24)}</b>new snow, last 24 h<br>village, ${Math.round(w.elev)} m</span>${w.topT != null ? `<span class="fig"><b>${deg(w.topT)}</b>now near the top<br>of Annupuri, ${Math.round(w.topElev)} m</span>` : ""}</div>
  ${w.night != null ? `<p><b>Overnight: ${cm(w.night)}</b> <span class="nw">since 5 pm yesterday</span></p>` : ""}
  <p><b><span class="nw">Village now: ${deg(w.t)},</span> ${WX(w.code).toLowerCase()}</b>, <span class="nw">wind ${Math.round(w.wind)} km/h</span></p><p>Snow forecast: <span class="nw">${cm(w.today)} today,</span> <span class="nw">${cm(w.tomorrow)} tomorrow</span></p><p class="src">Weather model numbers, not a resort snow report.</p></div>`;
}
function loadWx() {
  if (S.wx || loadWx.done) return; loadWx.done = true;
  const show = () => { const el = document.getElementById("wx"); if (el) el.innerHTML = wxLine(); };
  fetch("https://api.open-meteo.com/v1/forecast?latitude=42.86,42.875&longitude=140.69,140.659&current=temperature_2m,weather_code,wind_speed_10m&hourly=snowfall&daily=snowfall_sum&past_days=1&forecast_days=2&timezone=Asia%2FTokyo")
    .then(r => r.json()).then(a => {
      const d = a[0], top = a[1];
      let i = d.hourly.time.findIndex(t => t > d.current.time); if (i < 0) i = d.hourly.time.length;
      const sum = l => l.reduce((x, y) => x + (y || 0), 0), last24 = sum(d.hourly.snowfall.slice(Math.max(0, i - 24), i));
      const s0 = d.hourly.time.indexOf(d.daily.time[0] + "T17:00"), night = +d.current.time.slice(11, 13) < 12 && s0 >= 0 ? sum(d.hourly.snowfall.slice(s0, i)) : null;
      S.wx = { t: d.current.temperature_2m, code: d.current.weather_code, wind: d.current.wind_speed_10m, last24, night, today: d.daily.snowfall_sum[1], tomorrow: d.daily.snowfall_sum[2], elev: d.elevation,
        topT: top && top.elevation > d.elevation + 300 ? top.current.temperature_2m : null, topElev: top ? top.elevation : 0 }; show(); })
    .catch(() => { S.wx = { note: true }; show(); });
}
function home() {
  const all = places(), h = hourNow(), m = moment(h, all), mine = saved(), ski = m.cat === "ski";
  const cands = byNear(all.filter(p => p.cat === m.cat && !(m.skip || []).includes(p.type))), open = cands.filter(p => fits(p, m.win));     // no cake shops under "Dinner tonight", nothing that is shut tonight
  const list = (open.length >= 3 ? open : open.concat(cands.filter(p => !open.includes(p)))).slice(0, ski ? 6 : 3);
  const quick = `<div class="quick">${m.quick.map((q, i) => `<a class="bigb${i ? "" : " fill"}" href="${q[2]}"${q[2][0] === "#" ? "" : ' target="_blank" rel="noopener"'}>${ic(q[3])}<span>${q[0]}<small>${q[1]}</small></span></a>`).join("")}</div>`;
  const fresh = all.filter(p => p.isNew), keep = byNear(all.filter(p => mine.includes(p.id))).slice(0, 3);
  const rest = byNear(all.filter(p => p.lat != null && !list.includes(p)));
  let nn = Math.min(6, rest.length);      // up to 6 nearby; if those are all ski resorts, keep going until other kinds show too
  if (rest.slice(0, nn).every(p => p.cat === "ski")) while (nn < rest.length && rest.slice(0, nn).filter(p => p.cat !== "ski").length < 3) nn++;
  const nearby = rest.slice(0, nn);
  const fav = ski ? list.find(x => x.pick) : null, cntT = t => all.filter(x => x.type === t).length;
  const wx = `<div id="wx">${wxLine()}</div>`;
  const need = `<div class="strip"><h3>Need something?</h3><div class="chips">${["Supermarket", "Liquor", "Ski rental", "Cafe"].map(t => `<button class="chip" data-act="sugg" data-v="${t}">${t} (${cntT(t)})</button>`).join("")}</div></div>`;
  return `${scene(h)}${ski ? wx + quick : ""}
  ${keep.length ? `<div class="strip"><h3>Your saved places</h3><div class="rows">${keep.map(p => row(p, false, true)).join("")}</div>${mine.length > 3 ? `<a class="hostlink" href="#saved">See all ${mine.length} saved</a>` : ""}</div>` : ""}
  <div class="lead"><div class="lh"><h2>${m.title}</h2>${fresh.length ? `<button class="newc" data-act="sugg" data-v="New">New (${fresh.length})</button>` : ""}</div><p class="sub">Nearest first, times are estimates. Check hours before you go.</p>${fav ? `<a class="pickline" href="${esc(fav.url)}" target="_blank" rel="noopener">${ic("check", "s")}<span>Our pick: <b>${esc(fav.name)}</b>, ${drive(fav)}. ${esc(fav.short || "")}</span></a>` : ""}</div>
  <div class="rows">${list.map((p, i) => row(p, !i)).join("")}</div>
  ${ski ? "" : quick}
  ${need}
  ${nearby.length ? `<div class="strip" id="nearby"><h3>Nearby</h3><p class="sub">The closest places of every kind.</p>${nearTools()}<div class="rows">${nearby.map(p => row(p, false, true)).join("")}</div></div>` : ""}
  ${ski ? "" : wx}
  <div class="foot"><a class="hostlink" href="#host">${ic("key", "s")}Host login</a>${all.some(p => p.credit) ? `<a class="hostlink" href="#credits">Photo credits</a>` : ""}</div>`;
}

/* ---------- lists ---------- */
function nearTools() {
  const me = S.near === "me" && S.me;
  return `<div class="tools"><span>Drive time from</span><div class="seg" role="group" aria-label="Drive time from"><button data-act="near" data-v="house" class="${me ? "" : "on"}" aria-pressed="${!me}">The house</button><button data-act="near" data-v="me" class="${me ? "on" : ""}" aria-pressed="${!!me}">Where I am</button></div></div>${S.meMsg ? `<p class="note">${esc(S.meMsg)}</p>` : ""}`;
}
function category(c) {
  const all = places(), list = all.filter(p => p.cat === c), cnt = {};
  list.forEach(p => { if (p.type) cnt[p.type] = (cnt[p.type] || 0) + 1; });
  const PRI = ["Supermarket", "Liquor", "Ski rental"], pri = t => PRI.indexOf(t) < 0 ? 9 : PRI.indexOf(t);
  const types = Object.keys(cnt).sort((a, b) => pri(a) - pri(b) || cnt[b] - cnt[a] || a.localeCompare(b));
  const opts = ["All"].concat(list.some(p => p.isNew) ? ["New"] : [], types);
  if (!opts.includes(S.type)) S.type = "All";
  const shown = byNear(list.filter(p => S.type === "All" || (S.type === "New" ? p.isNew : p.type === S.type)));
  let vis = opts;
  if (!vis.includes(S.type)) vis = vis.concat(S.type);
  const chips = opts.length > 2 || opts.includes("New") ? `<div class="chips" role="group" aria-label="Filter">${vis.map(t => `<button class="chip${S.type === t ? " on" : ""}" data-act="type" data-v="${esc(t)}" aria-pressed="${S.type === t}">${esc(t)}</button>`).join("")}${vis.length < opts.length ? `<button class="chip more" data-act="more">More types (${opts.length - vis.length})</button>` : ""}</div>` : "";
  const after = c === "ski" ? `<a class="bigb" href="#onsen">${ic("onsen")}<span>After skiing<small>${count(all.filter(p => p.cat === "onsen").length, "onsen")} nearby</small></span>${ic("next", "s")}</a>` : "";
  const grouped = c === "shops" && S.type === "All";
  const cards = grouped ? types.map(t => { const g = shown.filter(p => p.type === t); return g.length ? `<h2 class="gh">${esc(t)} (${g.length})</h2>` + g.map(p => card(p)).join("") : ""; }).join("") + shown.filter(p => !p.type).map(p => card(p)).join("") : shown.map(p => card(p)).join("");
  return `<div class="head"><h1>${CATS[c].label}</h1><span>${count(list.length, c)}, ${grouped ? "grouped by type" : "nearest first"}</span></div>${after}${chips}${nearTools()}<p class="note">Times are estimates. Directions and hours open in Google Maps.</p>
  ${cards || `<div class="empty"><b>Nothing here yet</b><span>The hosts have not added any ${CATS[c].many} of this type.</span></div>`}`;
}
function savedPage() {
  const list = byNear(places().filter(p => saved().includes(p.id)));
  return `<div class="head"><h1>Saved</h1><span>${list.length} ${list.length === 1 ? "place" : "places"}</span></div>
  ${list.length ? nearTools() + list.map(p => card(p)).join("") : `<div class="empty"><b>No saved places yet</b><span>Tap the heart on any place to keep it here for your stay.</span></div>`}`;
}
function search() {
  const q = S.q.trim().toLowerCase();
  const list = byNear(places().filter(p => q === "new" ? p.isNew : [p.name, p.type, CATS[p.cat].label, CATS[p.cat].many, p.desc, p.short, p.know].join(" ").toLowerCase().includes(q)));
  const tries = `<div class="strip"><h3>Common searches</h3><div class="chips">${["Supermarket", "Liquor", "Ski rental", "Ramen", "Soba", "Cafe"].map(t => `<button class="chip" data-act="sugg" data-v="${t}">${t}</button>`).join("")}</div></div>`;
  return `<div class="head"><h1>Search</h1><span>${list.length} ${list.length === 1 ? "match" : "matches"} for "${esc(S.q.trim())}"</span></div>
  ${list.map(p => card(p)).join("") || `<div class="empty"><b>Nothing matches</b><span>Try a food, a place name or a category.</span></div>`}${list.length ? "" : tries}`;
}
function creditsPage() {
  const list = places().filter(p => p.credit && p.img).sort((a, b) => a.name.localeCompare(b.name));
  return `<a class="back" href="#home">${ic("back", "s")}Back to the guide</a><h1 class="h">Photo credits</h1>
  <p class="sub">The photos listed here come from Wikimedia Commons. They were resized and cropped to fit.</p>
  ${list.map(p => { const c = p.credit, ok = /^https:\/\//.test(c.src || ""); return `<p class="cr"><b>${esc(p.name)}</b><br>Photo: ${esc(c.by || "Unknown author")}, ${esc(c.license || "")}.${ok ? ` <a href="${esc(c.src)}" target="_blank" rel="noopener">Source</a>` : ""}</p>`; }).join("")}`;
}
function mapPage(id) {
  const p = places().find(x => x.id === id), x = p && (p.extras || []).find(e => e.map);
  if (!x) return `<a class="back" href="#ski">${ic("back", "s")}Back to Ski</a><div class="empty"><b>No trail map for this resort yet</b></div>`;
  const lift = p.extras.find(e => e.url);
  return `<a class="back" href="#ski">${ic("back", "s")}Back to Ski</a><h1 class="h">${esc(x.title)} trail map</h1>
  ${S.zoom ? "" : (x.note ? `<p class="callout">${esc(x.note)}</p>` : "") + `<div class="quick">${lift ? `<a class="bigb fill" href="${esc(lift.url)}" target="_blank" rel="noopener">${ic("snow")}<span>Lift status<small>live resort page</small></span></a>` : ""}<a class="bigb" href="${esc(x.map)}" target="_blank" rel="noopener">${ic("map")}<span>Full size<small>opens the picture</small></span></a></div>`}
  <div class="seg wide" role="group" aria-label="Map size"><button data-act="zoom" data-v="0" class="${S.zoom ? "" : "on"}" aria-pressed="${!S.zoom}">Zoom out</button><button data-act="zoom" data-v="1" class="${S.zoom ? "on" : ""}" aria-pressed="${!!S.zoom}">Zoom in</button></div>
  <div class="mapbox${S.zoom ? " zoom" : ""}"${S.zoom ? "" : ' data-act="zoom" data-v="1"'} tabindex="0" aria-label="${esc(x.title)} trail map, scrollable"><img src="${esc(x.map)}" alt="Trail map of ${esc(x.title)}"></div></div><p class="note cap">${S.zoom ? "Drag the map to move around it." : "Tap the map, or Zoom in, to read the runs."}</p>`;
}

/* ---------- host ---------- */
function lockPage() {
  const dots = [0, 1, 2, 3, 4, 5].map(i => `<i class="${i < S.pin.length ? "in" : ""}"></i>`).join("");
  const keys = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-act="key" data-v="${n}">${n}</button>`).join("") + `<span></span><button data-act="key" data-v="0">0</button><button data-act="key" data-v="del" aria-label="Delete last digit">${ic("del")}</button>`;
  return `<div class="lock"><a class="back" href="#home">${ic("back", "s")}Back to the guide</a><div class="mid">
  <h1 class="h">Hosts only</h1>
  <p>Enter the 6-digit PIN.</p><div class="dots" aria-label="${S.pin.length} of 6 digits entered">${dots}</div>
  <p class="${S.pinMsg && !S.busy ? "bad" : ""}" role="status">${S.busy ? "Checking..." : esc(S.pinMsg) || "&nbsp;"}</p><div class="pad">${keys}</div></div></div>`;
}
function pressKey(v) {
  if (S.busy) return;
  if (v === "del") { S.pin = S.pin.slice(0, -1); return render(); }
  if (S.pin.length >= 6) return;
  S.pin += v; S.pinMsg = "";
  if (S.pin.length === 6) {
    const pin = S.pin; S.busy = true; render();
    rpc("host_check", { p_pin: pin }).then(r => {
      S.busy = false; S.pin = "";
      if (r && r.ok) { S.unlocked = true; S.hostPin = pin; } else S.pinMsg = hostErr(r);
      render();
    }).catch(() => { S.busy = false; S.pin = ""; S.pinMsg = "Could not reach the server. Check the connection and try again."; render(); });
    return;
  }
  render();
}
function parseMaps(u) {
  u = (u || "").trim(); if (!u) return { state: "empty" };
  if (!/^https?:\/\/((www\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(u)) return { state: "bad" };
  const m = u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || u.match(/[?&]q=(-?\d+\.\d+),(-?\d+\.\d+)/);
  const n = u.match(/\/place\/([^/@?]+)/); let name = "";
  if (n) { try { name = decodeURIComponent(n[1].replace(/\+/g, " ")); } catch (e) {} }
  return { state: "ok", lat: m ? +m[1] : null, lng: m ? +m[2] : null, name };
}
function draft() {
  const f = S.form, g = parseMaps(f.url), extras = [];
  if (f.cat === "ski" && f.mapUrl.trim()) extras.push({ label: "Trail map", url: f.mapUrl.trim() });
  if (f.cat === "ski" && f.liftUrl.trim()) extras.push({ label: "Lift status", url: f.liftUrl.trim() });
  const o = (S.editing && places().find(x => x.id === S.editing)) || {}, desc = f.desc.trim();
  const keepPos = g.lat == null && o.url === f.url.trim();       // a short link has no position: keep the one already saved
  return Object.assign({}, o, { id: S.editing || "draft", cat: f.cat, type: f.type.trim(), name: f.name.trim(), url: f.url.trim(), desc,
    short: o.short && o.desc === desc ? o.short : desc.split(/(?<=[.!?])\s/)[0].slice(0, 48), know: f.know.trim(), hours: f.hours.trim(), phone: f.phone.trim(),
    img: f.img, lat: keepPos ? o.lat : g.lat, lng: keepPos ? o.lng : g.lng, pick: f.pick, isNew: !!f.isNew, extras: f.keepExtras || extras,
    credit: o.credit && o.img === f.img ? o.credit : undefined });        // a new photo drops the old photo's credit
}
const readyMsg = () => S.editing ? "Ready to save." : S.form.isNew ? "Ready. Guests will see it with a New tag." : "Ready to add.";
function missing() {
  const f = S.form, g = parseMaps(f.url), m = [];
  if (g.state !== "ok") m.push("a Google Maps link"); if (!f.name.trim()) m.push("a name"); if (!f.cat) m.push("a category");
  return m;
}
function linkHelp() {
  const g = parseMaps(S.form.url);
  if (g.state === "empty") return ["", "In Google Maps tap Share, then Copy link. Paste it here."];
  if (g.state === "bad") return ["bad", "That is not a Google Maps link. It should start with google.com/maps or maps.app.goo.gl."];
  return ["ok", g.lat != null ? "Link accepted. The place's position was read from it, so guests get a drive time." : "Link accepted. This short link has no position in it, so the drive time stays blank."];
}
function field(id, label, tag, extra, opt) {
  const v = esc(S.form[id]);
  const el = tag === "area" ? `<textarea class="inp" id="f-${id}" data-f="${id}" ${extra || ""}>${v}</textarea>` : `<input class="inp" id="f-${id}" data-f="${id}" value="${v}" autocomplete="off" ${extra || ""}>`;
  return `<div class="field"><label for="f-${id}">${label}<em${opt ? ' class="opt">Optional' : ">Required"}</em></label>${el}</div>`;
}
function addTab() {
  const f = S.form, help = linkHelp(), miss = missing();
  const types = [...new Set(places().filter(p => p.cat === f.cat).map(p => p.type).filter(Boolean))];
  return `<form id="pf" novalidate>
  ${S.editing ? `<div class="editing"><h2>Editing ${esc(f.name)}</h2><button type="button" class="out" data-act="cancel">${ic("back", "s")}Back to the list</button></div>` : ""}
  <div class="field"><label for="f-url">Google Maps link<em>Required</em></label>
    <div class="finder"><input class="inp ${help[0] === "ok" ? "ok" : "need"}" id="f-url" data-f="url" value="${esc(f.url)}" inputmode="url" autocomplete="off" placeholder="Paste the link here"><button type="button" class="out" data-act="paste">Paste</button></div>
    <p class="help ${help[0]}" id="linkhelp" role="status">${help[1]}</p></div>
  ${field("name", "Name", "", 'placeholder="What is the place called?"')}
  <div class="field"><b id="catl">Category<em>Required</em></b><div class="chips four" role="radiogroup" aria-labelledby="catl">${ORDER.map(c => `<label class="chip"><input type="radio" name="cat" data-f="cat" value="${c}"${f.cat === c ? " checked" : ""}>${CATS[c].label}</label>`).join("")}</div></div>
  ${field("type", "Type", "", `list="types" placeholder="${f.cat === "shops" ? "e.g. Supermarket" : "e.g. Soba"}"`, true)}<datalist id="types">${types.map(t => `<option value="${esc(t)}">`).join("")}</datalist>
  ${field("desc", "Why we like it", "area", 'placeholder="One or two lines for guests"', true)}
  ${field("hours", "Opening hours", "", 'placeholder="e.g. 17:00 to 21:00, closed Wed"', true)}
  ${field("phone", "Phone", "", 'inputmode="tel" placeholder="Guests get a Call button"', true)}
  ${field("know", "Good to know", "", 'placeholder="e.g. Cash only. Book ahead."', true)}
  ${f.cat === "ski" ? field("mapUrl", "Trail map link", "", 'inputmode="url" placeholder="Link to the trail map"', true) + field("liftUrl", "Lift status link", "", 'inputmode="url" placeholder="Link to the lift status page"', true) : ""}
  <div class="stack"><label class="out soft">${ic("cam", "s")}${f.img ? "Change photo" : "Add a photo"}<input type="file" accept="image/*" data-act="photo" hidden></label><label class="tog">Show as our pick, with a tag<input type="checkbox" data-f="pick"${f.pick ? " checked" : ""}></label><label class="tog">Show a New tag<input type="checkbox" data-f="isNew"${f.isNew ? " checked" : ""}></label></div>
  <div class="preview"><b>How guests will see it</b><div id="pv">${card(draft(), true)}</div></div>
  <div class="subbar${S.ask ? " still" : ""}"><p class="help miss" id="miss" role="status">${miss.length ? "Still needed: " + miss.join(", ") + "." : readyMsg()}</p>
  <button class="submit" id="go" ${miss.length ? "disabled" : ""}>${S.editing ? "Save changes" : "Add to the guide"}</button></div>
  ${!S.editing ? "" : S.ask ? `<div class="scrim"></div><div class="erow ask" id="askbox" role="alertdialog" aria-label="Confirm removal"><div class="t"><b>Remove ${esc(f.name)} from the guide?</b><small>Guests stop seeing it right away. You can undo straight after.</small></div><button type="button" class="out keep" data-act="keep">Keep it</button><button type="button" class="out danger" data-act="remove" data-id="${esc(S.editing)}">Remove</button></div>` : `<button type="button" class="submit warn" data-act="ask" data-id="${esc(S.editing)}">Remove this place</button>`}</form>`;
}
function refreshForm() {
  const help = linkHelp(), miss = missing(), u = document.getElementById("f-url"), lh = document.getElementById("linkhelp");
  if (!u) return;
  u.className = "inp " + (help[0] === "ok" ? "ok" : "need"); lh.className = "help " + help[0]; lh.textContent = help[1];
  document.getElementById("go").disabled = !!miss.length;
  document.getElementById("miss").textContent = miss.length ? "Still needed: " + miss.join(", ") + "." : readyMsg();
  document.getElementById("pv").innerHTML = card(draft(), true);
}
function editList() {
  const q = S.eq.trim().toLowerCase(), all = places();
  const erow = p => `<button class="erow" data-act="edit" data-id="${esc(p.id)}">${thumb(p)}<span class="t"><b>${esc(p.name)}</b><small>${esc([p.type, p.pick ? "Our pick" : "", p.isNew ? "New" : ""].filter(Boolean).join(" · "))}</small></span><span class="out">Edit</span></button>`;
  if (!q && S.ecat === "all") {
    const recent = all.filter(p => p.isNew).slice(-5).reverse();
    return `<section class="group"><h2>Pick a category</h2>${ORDER.map(c => `<button class="erow grp" data-act="ecat" data-v="${c}">${ic(c)}<span class="t"><b>${CATS[c].label}</b><small>${count(all.filter(p => p.cat === c).length, c)}</small></span>${ic("next", "s")}</button>`).join("")}</section>`
      + (recent.length ? `<section class="group"><h2>Added this season</h2>${recent.map(erow).join("")}</section>` : "");
  }
  return ORDER.filter(c => S.ecat === "all" || S.ecat === c).map(c => {
    const list = all.filter(p => p.cat === c && (!q || p.name.toLowerCase().includes(q))).sort((a, b) => a.name.localeCompare(b.name));
    if (!list.length) return "";
    return `<section class="group"><h2>${CATS[c].label} (${list.length}), A to Z</h2>${list.map(erow).join("")}</section>`;
  }).join("") || `<div class="empty"><b>No place with that name</b></div>`;
}
function startEdit(id) {
  const p = places().find(x => x.id === id); if (!p) return; const ex = p.extras || []; S.editing = id; S.tab = "edit"; S.ask = null;
  S.form = Object.assign(blank(), { url: p.url, name: p.name, cat: p.cat, type: p.type || "", desc: p.desc || "", know: p.know || "", hours: p.hours || "", phone: p.phone || "", pick: !!p.pick, img: p.img || "", isNew: !!p.isNew, keepExtras: ex.some(x => x.map) ? ex : null, mapUrl: (ex.find(x => x.label === "Trail map" && x.url) || {}).url || "", liftUrl: (ex.find(x => x.label === "Lift status") || {}).url || "" });
}
function settingsTab() {
  const h = house();
  return `<div class="card"><h2>House location</h2><p class="help">Drive times are measured from here. ${h.sample ? "Right now this is a sample spot near Annupuri." : "Set from your link."}</p>
    <div class="finder"><input class="inp" id="s-house" inputmode="url" autocomplete="off" placeholder="The house's Google Maps link" aria-label="House Google Maps link"><button type="button" class="out" data-act="paste" data-for="s-house">Paste</button></div><button class="submit" data-act="sethouse">Save house location</button>${S.setMsg.house ? `<p class="help ${S.setMsg.house[0]}" role="status">${S.setMsg.house[1]}</p>` : ""}</div>
  <div class="card"><h2>Change the PIN</h2><div class="two"><input class="inp" id="s-p1" inputmode="numeric" maxlength="6" placeholder="New 6 digits" aria-label="New PIN" autocomplete="off"><input class="inp" id="s-p2" inputmode="numeric" maxlength="6" placeholder="Repeat" aria-label="Repeat new PIN" autocomplete="off"></div>
    <button class="submit plain" data-act="setpin">Save new PIN</button>${S.setMsg.pin ? `<p class="help ${S.setMsg.pin[0]}" role="status">${S.setMsg.pin[1]}</p>` : ""}</div>
  <button class="submit plain" data-act="lock">${ic("key", "s")}Lock host tools now</button>
  <p class="note">Changes save for every guest right away.</p>`;
}
function hostPage() {
  const tabs = [["add", "Add a place"], ["edit", "Edit or remove"], ["settings", "Settings"]];
  const warn = house().sample && S.tab !== "settings" ? `<button class="banner" data-act="tab" data-v="settings">${ic("pin", "s")}<span>Drive times start from a sample spot, not your house yet. <u>Set the house location</u></span></button>` : "";
  return `<a class="back" href="#home">${ic("back", "s")}Back to the guide</a><h1 class="h">Host tools</h1>
  <div class="seg" role="tablist">${tabs.map(t => `<button role="tab" data-act="tab" data-v="${t[0]}" class="${S.tab === t[0] ? "on" : ""}" aria-selected="${S.tab === t[0]}">${t[1]}</button>`).join("")}</div>
  ${warn}${S.tab === "add" || (S.tab === "edit" && S.editing) ? addTab() : S.tab === "edit" ? `<p class="sub">Tap a place to change it or remove it.</p><label class="pill" style="flex:none">${ic("find")}<input id="eq" type="search" placeholder="Find a place by name" aria-label="Find a place by name" value="${esc(S.eq)}" autocomplete="off"></label><div class="chips" role="group" aria-label="Show category">${["all"].concat(ORDER).map(c => `<button class="chip${S.ecat === c ? " on" : ""}" data-act="ecat" data-v="${c}" aria-pressed="${S.ecat === c}">${c === "all" ? "All" : CATS[c].label}</button>`).join("")}</div><div id="elist">${editList()}</div>` : settingsTab()}`;
}
function savePlace() {
  if (missing().length) return;
  const d = draft(), editing = S.editing; if (!editing) delete d.id;
  hostCall("host_save", { p_place: d }, () => {
    say(editing ? `Saved changes to ${d.name}.` : `${d.name} is now in the guide under ${CATS[d.cat].label}.`);
    S.editing = null; if (editing) S.tab = "edit"; S.form = blank(); render(); window.scrollTo(0, 0);
  });
}

/* ---------- render and events ---------- */
function route() { const h = location.hash.replace(/^#\/?/, "") || "home"; return h.startsWith("map-") ? ["map", h.slice(4)] : [h]; }
function body(r) {
  if (S.q.trim()) return search();
  if (CATS[r[0]]) return category(r[0]);
  if (r[0] === "saved") return savedPage();
  if (r[0] === "map") return mapPage(r[1]);
  if (r[0] === "credits") return creditsPage();
  return home();
}
function render() {
  const r = route();
  document.documentElement.classList.toggle("big", !!store.get("big", false));
  if (r[0] === "host") { app.innerHTML = `<main class="host">${S.unlocked ? hostPage() : lockPage()}</main>${toast()}`; return; }
  const cur = CATS[r[0]] ? r[0] : r[0] === "map" ? "ski" : r[0] === "saved" || r[0] === "credits" ? "" : "home";
  app.innerHTML = `<main>${finder()}<div id="body">${body(r)}</div></main>${sill(S.q.trim() ? "" : cur)}${toast()}`;
  if (r[0] === "home" || !r[0]) loadWx();
}
function askWhere() {
  if (!navigator.geolocation) { S.meMsg = "This phone does not share its location. Showing drive times from the house."; return render(); }
  navigator.geolocation.getCurrentPosition(p => { S.me = { lat: p.coords.latitude, lng: p.coords.longitude }; S.near = "me"; S.meMsg = ""; render(); },
    () => { S.near = "house"; S.meMsg = "Location is turned off, so drive times are from the house."; render(); }, { timeout: 8000 });
}
function readPhoto(file) {
  if (!file) return; const fr = new FileReader();
  fr.onload = () => { const im = new Image(); im.onload = () => { const w = Math.min(480, im.width), c = document.createElement("canvas"); c.width = w; c.height = Math.round(im.height * w / im.width); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); S.form.img = c.toDataURL("image/jpeg", 0.8); render(); }; im.src = fr.result; };
  fr.readAsDataURL(file);
}
app.addEventListener("click", e => {
  const b = e.target.closest("[data-act]"); if (!b || b.tagName === "INPUT") return;
  const a = b.dataset.act, v = b.dataset.v, id = b.dataset.id;
  if (a === "save") { const s = saved(), i = s.indexOf(id); i < 0 ? s.push(id) : s.splice(i, 1); store.set("saved", s); const y = window.scrollY; render(); window.scrollTo(0, y); }
  else if (a === "big") { store.set("big", v === "1"); render(); }
  else if (a === "type") { S.type = v; const y = window.scrollY; render(); window.scrollTo(0, y); }
  else if (a === "near") { if (v === "me") askWhere(); else { S.near = "house"; S.meMsg = ""; render(); } }
  else if (a === "zoom") { S.zoom = v === "1"; render(); }
  else if (a === "key") pressKey(v);
  else if (a === "tab") { S.tab = v; S.ask = null; if (S.editing) { S.editing = null; S.form = blank(); } render(); window.scrollTo(0, 0); }
  else if (a === "paste") { const u = document.getElementById(b.dataset.for || "f-url"); (navigator.clipboard && navigator.clipboard.readText ? navigator.clipboard.readText() : Promise.reject()).then(t => { u.value = t; u.dispatchEvent(new Event("input", { bubbles: true })); }).catch(() => u.focus()); }
  else if (a === "edit") { startEdit(id); render(); window.scrollTo(0, 0); }
  else if (a === "more") { S.moreTypes = true; const y = window.scrollY; render(); window.scrollTo(0, y); }
  else if (a === "sugg") { S.q = v; render(); window.scrollTo(0, 0); }
  else if (a === "jump") { const el = document.getElementById(v); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }
  else if (a === "clearq") { S.q = ""; render(); const n = document.getElementById("q"); if (n) n.focus(); }
  else if (a === "ecat") { S.ecat = v; render(); }
  else if (a === "cancel") { S.editing = null; S.form = blank(); S.tab = "edit"; render(); }
  else if (a === "ask") { S.ask = id; const y = window.scrollY; render(); window.scrollTo(0, y); }
  else if (a === "keep") { S.ask = null; const y = window.scrollY; render(); window.scrollTo(0, y); }
  else if (a === "remove") { const p = places().find(x => x.id === id); hostCall("host_remove", { p_id: id }, () => { S.ask = null; S.editing = null; S.form = blank(); S.tab = "edit"; say(`${p ? p.name : "Place"} removed.`, id); render(); window.scrollTo(0, 0); }); }
  else if (a === "undo") { const u = S.toast && S.toast.undo; S.toast = null; if (u) hostCall("host_remove", { p_id: u, p_removed: false }, () => { say("Brought back."); render(); }); }
  else if (a === "lock") { S.unlocked = false; S.hostPin = ""; location.hash = "#home"; }
  else if (a === "sethouse") { const g = parseMaps(document.getElementById("s-house").value);
    if (g.state === "ok" && g.lat != null) hostCall("host_set_house", { p_lat: g.lat, p_lng: g.lng }, () => { S.setMsg.house = ["ok", "Saved. Drive times now start from the house."]; render(); });
    else { S.setMsg.house = ["bad", g.state === "ok" ? "That short link has no position in it. Open the place in Google Maps on a computer and copy the long link from the address bar." : "That is not a Google Maps link."]; render(); } }
  else if (a === "setpin") { const p1 = document.getElementById("s-p1").value, p2 = document.getElementById("s-p2").value;
    if (!/^\d{6}$/.test(p1)) { S.setMsg.pin = ["bad", "The PIN must be exactly 6 digits."]; render(); } else if (p1 !== p2) { S.setMsg.pin = ["bad", "The two PINs do not match."]; render(); }
    else hostCall("host_set_pin", { p_new: p1 }, () => { S.hostPin = p1; S.setMsg.pin = ["ok", "New PIN saved."]; render(); }); }
});
app.addEventListener("input", e => {
  const t = e.target;
  if (t.id === "q") { const was = !!S.q.trim(); S.q = t.value; document.getElementById("body").innerHTML = body(route()); if (was !== !!S.q.trim()) { const pos = t.selectionStart; render(); const n = document.getElementById("q"); n.focus(); try { n.setSelectionRange(pos, pos); } catch (x) {} } }
  else if (t.id === "eq") { S.eq = t.value; document.getElementById("elist").innerHTML = editList(); }
  else if (t.dataset.f && t.type !== "radio" && t.type !== "checkbox") {
    S.form[t.dataset.f] = t.value;
    if (t.dataset.f === "url") { const g = parseMaps(t.value); if (g.state === "ok" && g.name && !S.form.name.trim()) { S.form.name = g.name; document.getElementById("f-name").value = g.name; } }
    refreshForm();
  }
});
app.addEventListener("change", e => {
  const t = e.target;
  if (t.dataset.act === "photo") return readPhoto(t.files[0]);
  if (t.dataset.f === "cat") { S.form.cat = t.value; render(); const n = document.querySelector('input[name="cat"]:checked'); if (n) n.focus(); }
  else if (t.dataset.f === "pick" || t.dataset.f === "isNew") { S.form[t.dataset.f] = t.checked; refreshForm(); }
});
app.addEventListener("submit", e => { e.preventDefault(); savePlace(); });
document.addEventListener("keydown", e => { if (route()[0] === "host" && !S.unlocked && !e.ctrlKey && !e.metaKey) { if (/^\d$/.test(e.key)) pressKey(e.key); else if (e.key === "Backspace") pressKey("del"); } });
window.addEventListener("hashchange", () => { S.type = "All"; S.moreTypes = false; S.q = ""; S.ask = null; render(); window.scrollTo(0, 0); });

S.srv = store.get("guide", null);        // last copy this phone saw, shown at once; the fresh copy follows
render();
loadGuide("quiet");
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register("service-worker.js").catch(() => {});
})();
