// Nasz dom: apka Julki (PWA) zsynchronizowana z Androidem Janka przez Firebase.
// Wspólne: posiłki na dziś, lista zakupów, pakt, postępy Janka. Prywatne: waga Julki (users/{uid}), chyba że sama ją pokaże.
import { firebaseConfig } from "./config.js";

const V = "10.12.2";
const app$ = document.getElementById("app");
const nav$ = document.getElementById("nav");

if (!firebaseConfig || !firebaseConfig.apiKey) {
  app$.innerHTML = `<h1>Nasz dom</h1><div class="card"><p>Apka jeszcze nie jest podłączona do Firebase. Janek musi wkleić konfigurację.</p></div>`;
  throw new Error("no config");
}

const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
const A = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
const F = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);

const fb = initializeApp(firebaseConfig);
const auth = A.getAuth(fb);
let db;
try { db = F.initializeFirestore(fb, { localCache: F.persistentLocalCache() }); } catch { db = F.getFirestore(fb); }

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

// ---------- pomocnicze ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const monday = (d) => addDays(d, -((d.getDay() + 6) % 7));
const DAYS = ["nd", "pn", "wt", "śr", "cz", "pt", "sb"];
const GEN = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
const dayLabel = (d, i) => (i === 0 ? "Dziś" : i === 1 ? "Jutro" : `${DAYS[d.getDay()]} ${d.getDate()}.${String(d.getMonth() + 1).padStart(2, "0")}`);
const fmt1 = (v) => (Math.round(v * 10) / 10).toFixed(1).replace(".", ",");
const sign = (v) => { const r = Math.round(v * 10) / 10; return (r > 0 ? "+" : r < 0 ? "−" : "") + fmt1(Math.abs(r)); };

let user = null, home = null, tab = localStorage.getItem("tab") || "dzis", dayIdx = 0;
let unsubs = [];
const clearSubs = () => { unsubs.forEach((u) => u()); unsubs = []; };
const H = (...p) => F.doc(db, "households", home, ...p);
const HC = (...p) => F.collection(db, "households", home, ...p);

// ---------- logowanie: tylko hasło od Janka ----------
// Janek ustawia hasło w swojej apce (Ustawienia → Wspólny dom → Hasło dla Julki). Z hasła liczymy ukryty e-mail
// konta (SHA-256), więc Julka nie wpisuje e-maila ani kodu. Firebase pamięta logowanie na stałe.
async function julkaEmail(pw) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("silownia-julka:" + pw));
  return "julka-" + [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 24) + "@dom.silownia.app";
}
function loginView(msg = "") {
  nav$.classList.add("hidden");
  app$.innerHTML = `
    <h1>Nasz dom</h1><p class="sub">Posiłki, zakupy i postępy, wspólne z Jankiem.</p>
    <form class="card" id="f" novalidate>
      <input id="pw" type="password" placeholder="Hasło od Janka" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false">
      <div class="err" id="err">${esc(msg)}</div>
      <button class="btn" id="go" type="submit">Wejdź</button>
      <p class="small" style="margin:12px 0 0">Hasło ustawia Janek w swojej apce: Ustawienia → Wspólny dom → Hasło dla Julki. Wpisujesz je tylko raz.</p>
    </form>`;
  document.getElementById("f").onsubmit = async (ev) => {
    ev.preventDefault();
    const pw = document.getElementById("pw").value.trim(), go = document.getElementById("go"), err = document.getElementById("err");
    if (!pw) return (err.textContent = "Wpisz hasło.");
    go.disabled = true; go.textContent = "Sprawdzam…"; err.textContent = "";
    try { await A.signInWithEmailAndPassword(auth, await julkaEmail(pw), pw); }
    catch (e) { go.disabled = false; go.textContent = "Wejdź"; err.textContent = authErr(e); }
  };
}
function authErr(e) {
  const c = e?.code || "";
  if (c.includes("invalid-email") || c.includes("missing-email")) return "Zły adres e-mail.";
  if (c.includes("weak-password")) return "Hasło musi mieć co najmniej 6 znaków.";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found") || c.includes("invalid-email")) return "Złe hasło. Sprawdź u Janka (Ustawienia → Wspólny dom → Hasło dla Julki).";
  if (c.includes("too-many-requests")) return "Za dużo prób. Odczekaj chwilę albo zmień hasło linkiem.";
  if (c.includes("network")) return "Brak internetu.";
  return "Nie wyszło: " + (e?.message || c);
}

// ---------- dołączenie do domu ----------
async function loadHome() {
  const s = await F.getDoc(F.doc(db, "users", user.uid, "settings", "main")).catch(() => null);
  if (s?.exists() && s.data().home) return s.data().home;
  // Konto, które już jest w domu (np. Janek z tym samym e-mailem co w Androidzie): dom włącza się sam.
  const q = await F.getDocs(F.query(F.collection(db, "households"), F.where("members", "array-contains", user.uid), F.limit(1))).catch(() => null);
  const h = q?.docs?.[0]?.id || null;
  if (h) await F.setDoc(F.doc(db, "users", user.uid, "settings", "main"), { home: h }, { merge: true }).catch(() => {});
  return h;
}
function joinView(msg = "") {
  nav$.classList.add("hidden");
  app$.innerHTML = `<h1>Nasz dom</h1><div class="card"><p>To hasło już nie działa. Janek mógł je zmienić: poproś go o nowe.</p>
    <button class="btn" id="out">Wpisz inne hasło</button></div>`;
  document.getElementById("out").onclick = () => A.signOut(auth);
}

// ---------- siła Julki (R29): 4 ćwiczenia, 20 min, tylko w dni wolne i nigdy po nocce ----------
const SILA = [
  { k: "goblet", n: "Przysiad goblet", kg: 8 },
  { k: "thrust", n: "Hip thrust z hantlem", kg: 10 },
  { k: "row", n: "Wiosłowanie hantlem", kg: 6 },
  { k: "pushup", n: "Pompki od blatu", kg: 0 },
];
const SILA_MIN = 8, SILA_MAX = 15, SILA_WEEK = 3;
// Progresja: +1 powtórzenie, po 15 cięższy hantel (+2 kg) i z powrotem 8. Pompki: po 15 niższy blat (opis), bez kg.
const silaNext = (st) => (st.reps >= SILA_MAX ? { reps: SILA_MIN, kg: st.kg > 0 ? st.kg + 2 : 0, lower: st.kg > 0 ? st.lower || 0 : (st.lower || 0) + 1 } : { ...st, reps: st.reps + 1 });
const silaState = (raw) => Object.fromEntries(SILA.map((e) => [e.k, raw?.[e.k] || { reps: SILA_MIN, kg: e.kg, lower: 0 }]));
const silaStreak = (dates) => {
  // Seria tygodni z co najmniej jednym treningiem, licząc od bieżącego albo poprzedniego tygodnia.
  const weeks = new Set(dates.map((d) => iso(monday(new Date(d + "T12:00:00")))));
  let w = monday(new Date()); if (!weeks.has(iso(w))) w = addDays(w, -7);
  let n = 0; while (weeks.has(iso(w))) { n++; w = addDays(w, -7); }
  return n;
};
const silaOkDay = (shift, prevShift) => !(prevShift && /noc/i.test(prevShift)) && !(shift && /(dzien|dzień|noc)/i.test(shift));
async function silaPublish(dates, share, ex) {
  const ref = H("progress", "julka");
  // lastWeek: poniedziałek ostatniego treningu, żeby u Janka seria gasła sama, gdy Julka przestanie (QA AAU5).
  const last = [...dates].sort().pop();
  // Wspólny progres: przy udostępnieniu Janek widzi też jej ćwiczenia (powtórzenia, ciężar).
  const plan = ex ? SILA.map((e) => ({ k: e.k, n: e.n, reps: ex[e.k].reps, kg: ex[e.k].kg, lower: ex[e.k].lower || 0 })) : null;
  if (share) await F.setDoc(ref, { strengthWeeks: silaStreak(dates), lastWeek: last ? iso(monday(new Date(last + "T12:00:00"))) : F.deleteField(), ...(plan ? { plan } : {}), updated: Date.now() }, { merge: true }).catch(() => {});
  else await F.setDoc(ref, { strengthWeeks: F.deleteField(), lastWeek: F.deleteField(), plan: F.deleteField() }, { merge: true }).catch(() => {});
}
// Zmiany od Janka w jej sile: tylko gdy Julka pozwoli („Janek może zmieniać mój trening”), inaczej odrzucone.
async function applyJanekEdits() {
  const cfg = (await F.getDoc(F.doc(db, "users", user.uid, "settings", "main")).catch(() => null))?.data() || {};
  const q = await F.getDocs(F.query(HC("edits"), F.where("status", "==", "new"))).catch(() => null);
  if (!q) return [];
  const stRef = F.doc(db, "users", user.uid, "strength", "state");
  const done = [];
  for (const d of q.docs) {
    const e = d.data();
    if (e.by !== "Janek" || e.kind !== "strength") continue;
    if (!cfg.allowEdit || !SILA.some((x) => x.k === e.k)) { await F.updateDoc(d.ref, { status: "rejected", doneAt: Date.now() }).catch(() => {}); continue; }
    const st = (await F.getDoc(stRef)).data() || {};
    const ex = silaState(st.ex);
    ex[e.k] = { ...ex[e.k], reps: Math.max(5, Math.min(20, +e.reps || ex[e.k].reps)), kg: Math.max(0, Math.min(40, +e.kg || 0)) };
    await F.setDoc(stRef, { ex }, { merge: true });
    await F.updateDoc(d.ref, { status: "applied", doneAt: Date.now() }).catch(() => {});
    if (cfg.shareStrength) await silaPublish(st.dates || [], true, ex);
    done.push(e.text || "Janek zmienił ćwiczenie");
  }
  return done;
}
// ---------- schematy ruchu (jak w apce Janka): ludzik kreską w 2–3 klatkach, offline, szkic, nie instrukcja ----------
const MV = { SHIN: 0.22, THIGH: 0.22, TORSO: 0.28, UP: 0.15, FORE: 0.14, NECK: 0.085, FLOOR: 0.92 };
const mvIk = (r, t, l1, l2, pref) => {
  const vx = t[0] - r[0], vy = t[1] - r[1], len = Math.hypot(vx, vy) || 1e-9;
  const d = Math.min(Math.max(len, Math.abs(l1 - l2) + 1e-6), l1 + l2 - 1e-6), ux = vx / len, uy = vy / len;
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const m = [r[0] + ux * a, r[1] + uy * a], c1 = [m[0] - uy * h, m[1] + ux * h], c2 = [m[0] + uy * h, m[1] - ux * h];
  const sc = (c) => (c[0] - m[0]) * pref[0] + (c[1] - m[1]) * pref[1];
  return sc(c1) >= sc(c2) ? c1 : c2;
};
const mvDir = (deg) => [Math.sin((deg * Math.PI) / 180), -Math.cos((deg * Math.PI) / 180)];
function mvBody([ax, ay, hx, hy, t, wx, wy, kp, ep]) {
  const A = [ax, ay], K = mvIk(A, [hx, hy], MV.SHIN, MV.THIGH, kp);
  const hl = Math.hypot(hx - K[0], hy - K[1]) || 1, Hp = [K[0] + ((hx - K[0]) / hl) * MV.THIGH, K[1] + ((hy - K[1]) / hl) * MV.THIGH];
  const d = mvDir(t), S = [Hp[0] + d[0] * MV.TORSO, Hp[1] + d[1] * MV.TORSO], Hd = [S[0] + d[0] * MV.NECK, S[1] + d[1] * MV.NECK];
  const E = mvIk(S, [wx, wy], MV.UP, MV.FORE, ep), el = Math.hypot(wx - E[0], wy - E[1]) || 1, W = [E[0] + ((wx - E[0]) / el) * MV.FORE, E[1] + ((wy - E[1]) / el) * MV.FORE];
  return { A, K, Hp, S, Hd, E, W, T: [ax + 0.075, ay] };
}
const F_ = [1, 0], U_ = [0, -1], D_ = [0, 1];
const MOVES = {
  goblet: { props: ["floor"], frames: [["start", [0.5, 0.92, 0.5, 0.48, 3, 0.56, 0.3, F_, D_]], ["dół", [0.5, 0.92, 0.42, 0.7, 25, 0.6, 0.52, F_, D_]]],
    checks: ["Hantel przy mostku, łokcie w dół", "Kolana w stronę palców, pięty na ziemi"] },
  thrust: { props: ["floor", "sofa"], frames: [["dół", [0.72, 0.92, 0.5, 0.78, -50.7, 0.5, 0.72, U_, U_]], ["góra", [0.72, 0.92, 0.563, 0.603, -90, 0.56, 0.55, [0.3, -1], U_]]],
    checks: ["Łopatki na kanapie, hantel na biodrach", "Na górze barki, biodra i kolana w linii, pośladki spięte"] },
  row: { props: ["floor"], frames: [["start", [0.5, 0.92, 0.4, 0.52, 65, 0.63, 0.69, F_, F_]], ["góra", [0.5, 0.92, 0.4, 0.52, 65, 0.53, 0.52, F_, [-0.6, -1]]]],
    checks: ["Druga ręka oparta o krzesło, plecy proste", "Hantel do biodra, łokieć w tył"] },
  pushup: { props: ["floor", "blat"], frames: [["start", [0.08, 0.92, 0.44, 0.668, 55, 0.88, 0.58, U_, F_]], ["dół", [0.08, 0.92, 0.4755, 0.727, 64, 0.88, 0.58, U_, D_]]],
    checks: ["Ciało jak deska od pięt do głowy", "Klatka do krawędzi blatu, łokcie lekko przy ciele"] },
};
function moveSvg(k, f) {
  const m = MOVES[k]; if (!m) return "";
  const L = (a, b, c, w) => `<line x1="${a[0].toFixed(3)}" y1="${a[1].toFixed(3)}" x2="${b[0].toFixed(3)}" y2="${b[1].toFixed(3)}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`;
  const fig = (b, c, w) => L(b.T, [b.A[0] - 0.015, b.A[1]], c, w) + L(b.A, b.K, c, w) + L(b.K, b.Hp, c, w) + L(b.Hp, b.S, c, w) + L(b.S, b.E, c, w) + L(b.E, b.W, c, w) +
    `<circle cx="${b.Hd[0].toFixed(3)}" cy="${b.Hd[1].toFixed(3)}" r="0.048" fill="none" stroke="${c}" stroke-width="${w}"/>`;
  let out = "";
  if (m.props.includes("floor")) out += L([0.03, 0.926], [0.97, 0.926], "var(--muted)", 0.008);
  if (m.props.includes("sofa")) out += `<rect x="0.02" y="0.64" width="0.27" height="0.28" rx="0.03" fill="var(--s3)"/>`;
  if (m.props.includes("blat")) out += `<rect x="0.86" y="0.58" width="0.14" height="0.34" fill="var(--s3)"/>`;
  m.frames.forEach((fr, i) => { if (i !== f) out += fig(mvBody(fr[1]), "var(--muted)", 0.016).replaceAll("<line", '<line opacity="0.3"').replace("<circle", '<circle opacity="0.3"'); });
  const b = mvBody(m.frames[f][1]);
  if (k !== "pushup") out += `<circle cx="${b.W[0].toFixed(3)}" cy="${b.W[1].toFixed(3)}" r="0.035" fill="var(--train)"/>`;
  out = out + fig(b, "var(--fg)", 0.022);
  return `<svg viewBox="0 -0.05 1 1.0" style="width:70%;max-width:260px;display:block;margin:4px auto" role="img" aria-label="Schemat: ${esc(m.frames[f][0])}">${out}</svg>`;
}
let moveOpen = null, moveFrame = 0;
function moveBox(k) {
  const m = MOVES[k]; if (!m || moveOpen !== k) return "";
  return `<div class="movebox" data-mv="${k}" style="padding:6px 0 10px">${moveSvg(k, moveFrame)}
    <div class="chips" style="justify-content:center">${m.frames.map((fr, i) => `<button class="chip ${i === moveFrame ? "on" : ""}" data-mvf="${i}">${i + 1}. ${fr[0]}</button>`).join("")}</div>
    ${m.checks.map((c, i) => `<div class="small">${i + 1}. ${esc(c)}</div>`).join("")}<div class="small" style="opacity:.7;margin-top:4px">Szkic, nie instrukcja.</div></div>`;
}
function moveWire(el, redraw) {
  el.querySelectorAll("[data-mvk]").forEach((b) => (b.onclick = () => { moveOpen = moveOpen === b.dataset.mvk ? null : b.dataset.mvk; moveFrame = 0; redraw(); }));
  el.querySelectorAll("[data-mvf]").forEach((b) => (b.onclick = () => { moveFrame = +b.dataset.mvf; redraw(); }));
  el.querySelectorAll(".movebox svg").forEach((s) => (s.onclick = () => { moveFrame = (moveFrame + 1) % MOVES[moveOpen].frames.length; redraw(); }));
}
const SILA_SETS = 3, REST = 75;
const MINI_EX = ["goblet", "thrust"];
const SKIP_REASONS = { zmeczona: "Zmęczona", boli: "Coś boli", czas: "Brak czasu", ochota: "Nie chce mi się" };
const SKIP_TXT = { zmeczona: "Zmęczenie po zmianach to sygnał, nie wymówka. Odpoczynek też buduje.", boli: "Jeśli ból trzyma dłużej niż 24 h albo rośnie przy ruchu, odpuść też następny trening.", czas: "Następnym razem zrób chociaż minimum, 8 minut.", ochota: "Jutro nowy dzień. Bez liczenia winy." };
let ndOpen = null;
let restEnd = 0, restTimer = null;
// Odprawa (jak w apce Janka): koniec, jeśli zaczniesz teraz, i rozgrzewka jednym wierszem.
function silaBrief(total, mini) {
  const sec = total * 40 + (total - 1) * REST + (mini ? 60 : 120);
  const end = new Date(Date.now() + sec * 1000);
  const hm = `${end.getHours()}:${String(end.getMinutes()).padStart(2, "0")}`;
  return `<p class="small" style="margin:6px 0 8px"><b>Koniec ok. ${hm}</b> (±5 min), jeśli zaczniesz teraz. Rozgrzewka: ${mini ? "1 min marszu w miejscu" : "2 min marszu w miejscu, krążenia ramion i bioder, 5 przysiadów bez ciężaru"}.</p>`;
}
function silaCard(el, today) {
  const set = F.doc(db, "users", user.uid, "settings", "main");
  const stRef = F.doc(db, "users", user.uid, "strength", "state");
  const id = iso(today);
  Promise.all([F.getDoc(set), F.getDoc(stRef), F.getDoc(H("days", id)), F.getDoc(H("days", iso(addDays(today, -1))))]).then(([s, st, d0, d1]) => {
    const cfg = s.data() || {};
    const ok = silaOkDay(d0.data()?.julkaShift, d1.data()?.julkaShift);
    if (!cfg.strength) {
      // Siła wyłączona: zaproszenie zamiast pustki, tylko w dzień, w który i tak można ćwiczyć.
      el.innerHTML = !ok ? "" : `<div class="card"><h2>Siła · 20 min</h2><p style="margin:0 0 10px">4 ćwiczenia z hantlem w domu, 3 razy w tygodniu w dni wolne. Apka sama dokłada powtórzenia i ciężar.</p><button class="btn" id="silaOn1">Włącz trening</button></div>`;
      const b = document.getElementById("silaOn1"); if (b) b.onclick = async () => { await F.setDoc(set, { strength: true }, { merge: true }); silaCard(el, today); };
      return;
    }
    const data = st.data() || {};
    const state = silaState(data.ex), dates = data.dates || [];
    const thisWeek = dates.filter((x) => x >= iso(monday(today))).length;
    const doneToday = dates.includes(id);
    const streak = silaStreak(dates);
    const prog = data.today?.date === id ? data.today.sets || {} : {};
    // Tryb minimum (jak w apce Janka): 2 ćwiczenia × 2 serie, ok. 8 min. Seria tygodni trwa, progresji nie ma.
    const mini = data.mini === id, skip = data.skips?.[id];
    const LIST = mini ? SILA.filter((e) => MINI_EX.includes(e.k)) : SILA, NSETS = mini ? 2 : SILA_SETS;
    const setsOf = (k) => (prog[k] || Array(NSETS).fill(false)).slice(0, NSETS);
    const total = LIST.length * NSETS, doneN = LIST.reduce((a, e) => a + setsOf(e.k).filter(Boolean).length, 0);
    const finish = async () => {
      const next = mini ? state : Object.fromEntries(SILA.map((e) => [e.k, silaNext(state[e.k])]));
      const nd = [...new Set([...dates, id])].sort().slice(-120);
      await F.setDoc(stRef, { ex: next, dates: nd, prevEx: state, prevDay: id, today: F.deleteField() }, { merge: true });
      await silaPublish(nd, !!cfg.shareStrength, next);
      restEnd = 0; silaCard(el, today);
    };
    if (doneToday) {
      // Koniec treningu (jak w apce Janka): który to trening, tydzień, co poszło w górę.
      const nr = dates.filter((x) => x <= id).length;
      const ups = data.prevDay === id && data.prevEx ? SILA.map((e) => { const a = silaState(data.prevEx)[e.k], b = state[e.k];
        if (b.kg > a.kg) return `${e.n}: ${a.kg || 0} → <b>${b.kg} kg</b>`;
        if (b.reps > a.reps) return `${e.n}: ${a.reps} → <b>${b.reps} powt.</b>`;
        if ((b.lower || 0) > (a.lower || 0)) return `${e.n}: blat niżej`;
        return null; }).filter(Boolean) : [];
      el.innerHTML = `<div class="card done"><h2>Siła · zrobione ✓</h2>
        <div style="font-size:22px;font-weight:700;margin:2px 0 6px">${nr}. trening siły</div>
        <p style="margin:0 0 6px">W tym tygodniu ${thisWeek} z ${SILA_WEEK}.${streak >= 2 ? ` Seria: <b>${streak} tyg.</b> z rzędu.` : ""}</p>
        ${ups.length ? `<p class="small" style="margin:0 0 4px">Następnym razem więcej:</p>${ups.map((u) => `<div class="row"><div class="grow">↑ ${u}</div></div>`).join("")}` : ""}
        <p class="small" style="margin:6px 0 0">Następnym razem: ${SILA.map((e) => `${esc(e.n.split(" ")[0].toLowerCase())} ${state[e.k].reps}${state[e.k].kg ? `×${state[e.k].kg} kg` : ""}`).join(", ")}.</p>
        ${data.prevDay === id && data.prevEx ? `<button class="btn ghost" id="silaUndo" style="margin-top:10px">Cofnij</button>` : ""}</div>`;
    } else if (skip && ok && thisWeek < SILA_WEEK) {
      el.innerHTML = `<div class="card"><h2>Siła · dziś odpuszczone</h2><p class="small" style="margin:0">${esc(SKIP_TXT[skip] || "")}</p><button class="link" id="skUndo">Jednak ćwiczę</button></div>`;
      document.getElementById("skUndo").onclick = async () => { await F.setDoc(stRef, { skips: { [id]: F.deleteField() } }, { merge: true }); silaCard(el, today); };
    } else if (!ok) {
      el.innerHTML = `<div class="card"><h2>Siła</h2><p class="small" style="margin:0">Dziś odpoczynek: trening tylko w dni wolne i nigdy po nocce.${thisWeek ? ` W tym tygodniu: ${thisWeek} z ${SILA_WEEK}.` : ""}</p></div>`;
    } else if (thisWeek >= SILA_WEEK) {
      el.innerHTML = `<div class="card"><h2>Siła</h2><p class="small" style="margin:0">W tym tygodniu już ${thisWeek} razy. Wystarczy, odpoczynek też buduje.</p></div>`;
    } else {
      const rows = LIST.map((e) => { const x = state[e.k], sets = setsOf(e.k);
        return `<div class="row"><div class="grow">${esc(e.n)} <button class="link" data-mvk="${e.k}" style="padding:0 4px;font-size:13px">${moveOpen === e.k ? "ukryj" : "jak?"}</button><div class="small">${x.reps} powt.${x.kg ? ` · ${x.kg} kg` : x.lower ? ` · blat niżej ×${x.lower}` : ""}</div></div>
          <div class="sets">${sets.map((on, i) => `<button class="check ${on ? "on" : ""}" data-k="${e.k}" data-i="${i}" aria-label="Seria ${i + 1}">${on ? "✓" : i + 1}</button>`).join("")}</div></div>${moveBox(e.k)}`; }).join("");
      const weekSkips = Object.keys(data.skips || {}).filter((d) => d >= iso(monday(today)) && d < id).length;
      const notToday = doneN || mini ? "" : `<div id="nd" style="margin-top:8px">${ndOpen == null ? `<button class="link" id="ndOpen">Nie dziś?</button>` : ndOpen === "" ? `<p class="small" style="margin:0 0 6px">Co jest?</p><div class="chips">${Object.entries(SKIP_REASONS).map(([k, t]) => `<button class="chip" data-nd="${k}">${t}</button>`).join("")}</div>` :
        `<p class="small" style="margin:0 0 8px">${ndOpen === "czas" ? "Wersja minimum zajmie 8 minut i seria tygodni nie pęknie." : "Najtrudniej zacząć. Zrób wersję minimum, a jak się rozkręcisz, dokończ resztę."}${weekSkips ? ` To ${weekSkips + 1}. odpuszczenie w tym tygodniu.` : ""}</p>
        <div class="two"><button class="btn" id="ndMini">Minimum: 8 min</button><button class="btn ghost" id="ndSkip">Odpuszczam</button></div>`}</div>`;
      el.innerHTML = `<div class="card train"><h2>${mini ? "Siła · minimum · 8 min" : `Siła · 20 min · ${thisWeek + 1}. w tym tyg.`}</h2>
        <div class="bar"><i style="width:${Math.round((doneN / total) * 100)}%"></i></div>
        ${doneN ? "" : silaBrief(total, mini)}
        ${rows}<div id="rest" class="small" style="margin:8px 0">Przerwa 60–90 s. Ostatnie 2 powtórzenia mają być ciężkie, ale czyste.</div>
        <button class="btn" id="silaDone">${doneN === total ? "Zakończ trening" : doneN ? `Zakończ (${doneN} z ${total} serii)` : "Zrobione wszystko"}</button>
        ${mini && !doneN ? `<button class="link" id="miniOff">Jednak pełny trening</button>` : ""}${notToday}</div>`;
      const putSkip = async (r) => { ndOpen = null; await F.setDoc(stRef, { skips: { [id]: r } }, { merge: true }); silaCard(el, today); };
      const on = (x, f) => { const b = document.getElementById(x); if (b) b.onclick = f; };
      on("ndOpen", () => { ndOpen = ""; silaCard(el, today); });
      el.querySelectorAll("[data-nd]").forEach((b) => (b.onclick = () => { const r = b.dataset.nd; if (r === "czas" || r === "ochota") { ndOpen = r; silaCard(el, today); } else putSkip(r); }));
      on("ndMini", async () => { ndOpen = null; await F.setDoc(stRef, { mini: id }, { merge: true }); silaCard(el, today); });
      on("ndSkip", () => putSkip(ndOpen));
      on("miniOff", async () => { await F.setDoc(stRef, { mini: F.deleteField() }, { merge: true }); silaCard(el, today); });
      el.querySelectorAll(".sets .check").forEach((b) => (b.onclick = async () => {
        const k = b.dataset.k, i = +b.dataset.i, arr = [...setsOf(k)]; arr[i] = !arr[i];
        const np = { ...prog, [k]: arr };
        await F.setDoc(stRef, { today: { date: id, sets: np } }, { merge: true });
        if (arr[i]) restEnd = Date.now() + REST * 1000;
        const all = LIST.every((e) => (np[e.k] || []).slice(0, NSETS).filter(Boolean).length === NSETS);
        if (all) return finish();
        silaCard(el, today);
      }));
      document.getElementById("silaDone").onclick = finish;
      moveWire(el, () => silaCard(el, today));
      // Odliczanie przerwy po odhaczeniu serii.
      clearInterval(restTimer);
      const tick = () => { const r = document.getElementById("rest"); if (!r) return clearInterval(restTimer); const left = Math.ceil((restEnd - Date.now()) / 1000);
        if (left > 0) r.innerHTML = `<span class="timer">Przerwa ${left} s</span>`; else if (restEnd) { r.innerHTML = `<b>Następna seria</b>`; restEnd = 0; navigator.vibrate?.(200); clearInterval(restTimer); } };
      if (restEnd > Date.now()) { tick(); restTimer = setInterval(tick, 1000); }
    }
    // Cofnięcie „Zrobione” z dziś: wraca poprzednia progresja (QA AAU5).
    const u = document.getElementById("silaUndo");
    if (u) u.onclick = async () => {
      if (data.prevDay !== id) return;
      const nd = dates.filter((x) => x !== id);
      await F.setDoc(stRef, { ex: data.prevEx, dates: nd, prevEx: F.deleteField(), prevDay: F.deleteField() }, { merge: true });
      await silaPublish(nd, !!cfg.shareStrength, silaState(data.prevEx));
      silaCard(el, today);
    };
  }).catch(onErr);
}

// ---------- radar słodyczy: wieczorem (albo na nocce) jedna karta, prywatnie u Julki ----------
const SWAPS = [["Jogurt naturalny z owocami", 150], ["2 kostki gorzkiej czekolady", 60], ["Banan albo jabłko", 90], ["Herbata owocowa i 10 min przerwy", 0]];
const shiftKind = (sh) => (!sh ? "wolne" : /noc/i.test(sh) ? "noc" : /(dzien|dzień)/i.test(sh) ? "dzien" : "wolne");
const SHIFT_TXT = { dzien: "Zmiana 6–18", noc: "Nocka 18–6", wolne: "Wolne" };
// Gdy w apce Janka nie ma jej planów zmian: trzy zwykłe (te same klucze przyjmuje Android).
const DEFAULT_SHIFTS = [{ key: "dzien", name: "Dzień 6–18" }, { key: "noc", name: "Nocka 18–6" }, { key: "wolne", name: "Wolne" }];
function radarCard(el, today, shift) {
  const h = new Date().getHours(), kind = shiftKind(shift);
  const show = kind === "noc" ? h >= 20 || h < 5 : h >= 16;
  if (!show) return (el.innerHTML = "");
  const id = iso(today), ref = F.doc(db, "users", user.uid, "sweets", id);
  unsubs.push(F.onSnapshot(F.query(F.collection(db, "users", user.uid, "sweets"), F.where(F.documentId(), ">=", iso(addDays(today, -14)))), (q) => {
    const all = Object.fromEntries(q.docs.map((d) => [d.id, d.data()]));
    const me = all[id];
    const wk = Object.entries(all).filter(([k]) => k >= iso(monday(today)));
    const held = wk.filter(([, v]) => v.held).length;
    el.innerHTML = `<div class="card"><h2>Ochota na słodkie?</h2>${me ? `<p style="margin:0">${me.held ? "Wytrzymałaś dziś ✓" : "Zapisane. Jutro nowy dzień, bez liczenia winy."} ${wk.length ? `<span class="small">W tym tygodniu ${held} z ${wk.length} wieczorów bez słodyczy.</span>` : ""}</p><button class="link" id="swUndo">Zmień</button>` : `
      <p class="small" style="margin:0 0 8px">${kind === "noc" ? "Na nocce automat kusi najbardziej. Zamiast batonika:" : "Wieczorem ochota rośnie. Zamiast batonika:"}</p>
      ${SWAPS.map(([n, k]) => `<div class="row"><div class="grow">${esc(n)}</div><div class="kcal">${k ? `≈ ${k} kcal` : "0 kcal"}</div></div>`).join("")}
      <div class="two"><button class="btn" id="swHeld">Wytrzymałam</button><button class="btn ghost" id="swAte">Zjadłam słodkie</button></div>`}</div>`;
    const put = (held) => F.setDoc(ref, { held, at: Date.now() });
    const a = document.getElementById("swHeld"); if (a) a.onclick = () => put(true);
    const b = document.getElementById("swAte"); if (b) b.onclick = () => put(false);
    const c = document.getElementById("swUndo"); if (c) c.onclick = () => F.deleteDoc(ref);
  }, (e) => { console.warn("radar", e?.message); el.innerHTML = ""; }));
}

// ---------- waga rano: szybki wpis na Dziś ----------
function weighCard(el, today) {
  if (new Date().getHours() >= 13) return (el.innerHTML = "");
  const ref = F.doc(db, "users", user.uid, "weights", iso(today));
  unsubs.push(F.onSnapshot(ref, (s) => {
    if (s.exists()) return (el.innerHTML = `<div class="card"><div class="toggle"><div><h2 style="margin:0">Waga rano</h2></div><div class="kcal">${fmt1(s.data().kg)} kg ✓</div></div></div>`);
    el.innerHTML = `<div class="card"><h2>Waga rano · tylko dla mnie</h2><div class="addrow"><input id="kg0" type="text" inputmode="decimal" step="0.1" placeholder="kg, na czczo"><button class="btn" id="kg0b">Zapisz</button></div></div>`;
    document.getElementById("kg0b").onclick = () => {
      const v = parseFloat(String(document.getElementById("kg0").value).replace(",", "."));
      if (v >= 30 && v <= 250) F.setDoc(ref, { kg: v, at: Date.now() });
    };
  }, () => (el.innerHTML = "")));
}

// ---------- dziennik prywatny dnia: sen i kroki (users/{uid}/log/{data}) ----------
const LOG = (id) => F.doc(db, "users", user.uid, "log", id);
const STEPS_GOAL = 7000, WATER_GOAL = 8;
const CAF = { dzien: "Kawa do 13:00, potem herbata owocowa. Po 18:00 drzemka najwyżej 20 min.", noc: "Na nocce kawa tylko do 1:00. Rano okulary przeciwsłoneczne w drodze do domu i od razu spać, w ciemności.", wolne: "Kawa do 14:00. Rano 10 min światła dziennego, wieczorem ekran ciemniej." };
function bodyCard(el, today, shift) {
  const id = iso(today), kind = shiftKind(shift);
  unsubs.push(F.onSnapshot(LOG(id), (snap) => {
    const x = snap.data() || {};
    const sleepChips = [5, 6, 7, 8, 9].map((h) => `<button class="chip ${x.sleep === h ? "on" : ""}" data-sleep="${h}">${h === 9 ? "9+" : h} h</button>`).join("");
    const water = x.water || 0, wGoal = WATER_GOAL;
    el.innerHTML = `<div class="card"><h2>Sen, woda i kroki</h2>
      <p class="small" style="margin:0 0 6px">Ile spałaś${kind === "noc" ? " przed nocką" : ""}?</p><div class="chips" style="margin-bottom:8px">${sleepChips}</div>
      <p class="small" style="margin:0 0 10px">${CAF[kind]}</p>
      <div class="toggle" style="margin-bottom:10px"><div><div>Woda · ${water} z ${wGoal} szklanek${water >= wGoal ? " ✓" : ""}</div><div class="small">${kind === "noc" ? "Na nockę butelka 1,5 l, do 4:00 wypita." : kind === "dzien" ? "Butelka 1,5 l do pracy, druga połowa po powrocie." : "Szklanka do każdego posiłku i jedna rano."}</div></div>
        <div class="sets"><button class="check" id="wMinus" aria-label="Mniej wody">−</button><button class="check on" id="wPlus" aria-label="Szklanka wody">+</button></div></div>
      <div class="addrow"><input id="stp" type="number" inputmode="numeric" placeholder="Kroki dziś (Zdrowie)" value="${x.steps ?? ""}"><button class="btn" id="stpb">OK</button></div>
      ${x.steps != null ? `<div class="bar" style="margin-top:8px"><i style="width:${Math.min(100, Math.round((x.steps / STEPS_GOAL) * 100))}%;background:var(--diet)"></i></div><p class="small" style="margin:4px 0 0">${x.steps.toLocaleString("pl-PL")} z ${STEPS_GOAL.toLocaleString("pl-PL")}${x.steps >= STEPS_GOAL ? " ✓" : ""}</p>` : ""}</div>`;
    el.querySelectorAll("[data-sleep]").forEach((b) => (b.onclick = () => F.setDoc(LOG(id), { sleep: +b.dataset.sleep, at: Date.now() }, { merge: true })));
    document.getElementById("wPlus").onclick = () => F.setDoc(LOG(id), { water: Math.min(20, water + 1), at: Date.now() }, { merge: true });
    document.getElementById("wMinus").onclick = () => F.setDoc(LOG(id), { water: Math.max(0, water - 1), at: Date.now() }, { merge: true });
    document.getElementById("stpb").onclick = () => { const v = parseInt(document.getElementById("stp").value, 10); if (v >= 0 && v < 100000) F.setDoc(LOG(id), { steps: v, at: Date.now() }, { merge: true }); };
  }, () => (el.innerHTML = "")));
}

// Dzień na plus (jak w apce Janka, w wersji Julki): posiłki z planu, wieczór bez słodyczy, sen ≥ 6 h, kroki.
const PLUS = [["meals", "3 posiłki z planu"], ["sweet", "Wieczór bez słodyczy"], ["sleep", "Sen 6 h+"], ["steps", `${STEPS_GOAL / 1000} tys. kroków`]];
function plusOf(day, sweets, log) {
  const ju = day?.julka?.meals || [], eaten = day?.julkaEaten || {};
  return { meals: ju.length > 0 && ju.filter((m) => eaten[m.slot]).length >= Math.min(3, ju.length), sweet: sweets?.held === true, sleep: (log?.sleep || 0) >= 6, steps: (log?.steps || 0) >= STEPS_GOAL };
}
const plusCount = (p) => Object.values(p).filter(Boolean).length;

// ---------- Tydzień: plan i podsumowanie od poniedziałku ----------
let wkOff = 0;
function viewTydzien() {
  const m = addDays(monday(new Date()), 7 * wkOff);
  shell("Tydzień", `od ${m.getDate()} ${GEN[m.getMonth()]}`, `<div class="chips"><button class="chip ${wkOff ? "" : "on"}" data-wo="0">Ten tydzień</button><button class="chip ${wkOff ? "on" : ""}" data-wo="1">Następny</button></div><div id="wk"><div class="card small">Ładowanie…</div></div>`);
  app$.querySelectorAll("[data-wo]").forEach((b) => (b.onclick = () => { wkOff = +b.dataset.wo; render(); }));
  const ids = [...Array(7)].map((_, i) => iso(addDays(m, i)));
  Promise.all([
    Promise.all(ids.map((id) => F.getDoc(H("days", id)).then((x) => x.data() || null).catch(() => null))),
    F.getDocs(F.query(F.collection(db, "users", user.uid, "sweets"), F.where(F.documentId(), ">=", ids[0]))).catch(() => null),
    F.getDocs(F.query(F.collection(db, "users", user.uid, "log"), F.where(F.documentId(), ">=", ids[0]))).catch(() => null),
    F.getDoc(F.doc(db, "users", user.uid, "strength", "state")).catch(() => null),
    F.getDocs(F.query(F.collection(db, "users", user.uid, "weights"), F.where(F.documentId(), ">=", ids[0]))).catch(() => null),
    F.getDoc(H("plans", "julka")).catch(() => null),
  ]).then(([days, sw, lg, st, ws, pj]) => {
    const jp = pj?.data() || {};
    const shifts = jp.shifts?.length ? jp.shifts : DEFAULT_SHIFTS;
    let open = null, pend = {}, cyc = null, cycPend = null;
    const swm = Object.fromEntries((sw?.docs || []).map((x) => [x.id, x.data()]));
    const lgm = Object.fromEntries((lg?.docs || []).map((x) => [x.id, x.data()]));
    const wsm = Object.fromEntries((ws?.docs || []).map((x) => [x.id, x.data().kg]));
    const tr = new Set(st?.data()?.dates || []);
    const today = iso(new Date());
    const shName = (key) => shifts.find((x) => x.key === key)?.name || SHIFT_TXT[shiftKind(key)];
    // QA AADG1: krótka nazwa z rodzaju zmiany, nie z pierwszego słowa („Zmiana dzienna” i „Zmiana nocna” byłyby tym samym).
    const shShort = (key) => ({ dzien: "Dzień", noc: "Noc", wolne: "Wolne" }[shiftKind(key)]);
    // Zmiany czekające na apkę Janka (wchodzą przy jego synchronizacji, zwykle w kilka minut).
    unsubs.push(F.onSnapshot(F.query(HC("edits"), F.where("status", "==", "new"), F.where("by", "==", myName)), (q) => {
      pend = {}; cycPend = null;
      q.docs.map((x) => x.data()).sort((a, b) => (a.at || 0) - (b.at || 0)).forEach((e) => { if (e.kind === "shift") pend[e.date] = e.key || ""; if (e.kind === "cycle") cycPend = e; });
      draw();
    }, () => {}));
    const draw = () => {
    let plusDays = 0;
    const rows = ids.map((id, i) => {
      const d = days[i], cur = id in pend ? pend[id] || null : d ? d.julkaShift : jp.days?.[id] ?? null, k = shiftKind(cur), p = plusOf(d, swm[id], lgm[id]), n = plusCount(p);
      const kcal = (d?.julka?.meals || []).reduce((a, x) => a + (x.kcal || 0), 0);
      if (id <= today && n >= 3) plusDays++;
      const dd = new Date(id + "T12:00:00");
      return `<div class="row ${id === today ? "today" : ""}"><div style="width:44px"><b>${DAYS[dd.getDay()]}</b><div class="small">${dd.getDate()}.${String(dd.getMonth() + 1).padStart(2, "0")}</div></div>
        <div class="grow"><button class="tag shbtn" data-open="${id}" style="margin:0">${esc(cur ? shName(cur) : SHIFT_TXT[k])}${id in pend ? " ⏳" : " ▾"}</button>${tr.has(id) ? ` <span class="tag">siła ✓</span>` : ""}${wsm[id] ? ` <span class="tag">${fmt1(wsm[id])} kg</span>` : ""}
          <div class="small" style="margin-top:4px">${kcal ? `plan ≈ ${Math.round(kcal)} kcal` : id > today ? "plan pojawi się bliżej dnia" : "brak planu"}</div></div>
        ${id <= today ? `<div class="pdots">${PLUS.map(([key]) => `<i class="${p[key] ? "ok" : ""}"></i>`).join("")}</div>` : ""}</div>
        ${open === id && id >= iso(addDays(new Date(), -1)) ? `<div class="alts">${shifts.map((x) => `<button class="chip ${cur === x.key ? "on" : ""}" data-sh="${esc(x.key)}" data-d="${id}">${esc(x.name)}</button>`).join("")}<button class="chip" data-sh="" data-d="${id}">Wg grafiku</button></div>` : ""}`;
    }).join("");
    const past = ids.filter((x) => x <= today).length;
    const cycle = cycPend ? cycPend.keys || [] : jp.cycle || [];
    const cycTxt = cycle.length ? cycle.map((key) => esc(shShort(key))).join(" · ") : "";
    const builder = cyc ? `<div style="margin-top:12px;border-top:1px solid var(--line);padding-top:12px"><p class="small" style="margin:0 0 6px">Ułóż kolejne dni od wybranego dnia. Apka powtarza je w kółko i sama ustawia pory posiłków.</p>
        <div class="small" style="margin-bottom:6px"><b>${cyc.keys.length ? cyc.keys.map((key, i) => `${i + 1}. ${esc(shShort(key))}`).join("  ") : "(pusto)"}</b></div>
        <div class="chips">${shifts.map((x) => `<button class="chip" data-cadd="${esc(x.key)}">+ ${esc(shShort(x.key))}</button>`).join("")}</div>
        <div style="display:flex;flex-wrap:wrap;gap:4px 16px">${typical() ? `<button class="link" id="cTyp">Typowy: 2 dni, 2 noce, 4 wolne</button>` : ""}${cyc.keys.length ? `<button class="link" id="cBack">Cofnij ostatni</button>` : ""}</div>
        <p class="small" style="margin:8px 0 4px">Pierwszy dzień grafiku:</p><div class="chips">${ids.map((id) => { const dd = new Date(id + "T12:00:00"); return `<button class="chip ${cyc.start === id ? "on" : ""}" data-cst="${id}">${DAYS[dd.getDay()]} ${dd.getDate()}</button>`; }).join("")}</div>
        <div class="two"><button class="btn" id="cSave" ${cyc.keys.length ? "" : "disabled"}>Zapisz grafik</button><button class="btn ghost" id="cCancel">Anuluj</button></div></div>` : "";
    document.getElementById("wk").innerHTML = `${past ? `<div class="card"><h2>Dni na plus · ${plusDays} z ${past}</h2><p class="small" style="margin:0">Dzień na plus = co najmniej 3 z 4: ${PLUS.map(([, t]) => t.toLowerCase()).join(", ")}.</p></div>` : ""}
      <div class="card">${rows}<p class="small" style="margin:10px 0 0">Stuknij zmianę, żeby ją przestawić na ten dzień. ⏳ = czeka na apkę Janka.</p></div>
      <div class="card"><h2>Mój grafik</h2>${cycTxt ? `<p style="margin:0">${cycTxt}</p><p class="small" style="margin:4px 0 0">W kółko${jp.cycleStart && !cycPend ? ` od ${new Date(jp.cycleStart + "T12:00:00").getDate()} ${GEN[new Date(jp.cycleStart + "T12:00:00").getMonth()]}` : ""}.${cycPend ? " ⏳ czeka na apkę Janka." : ""}</p>` : `<p class="small" style="margin:0">Bez stałego grafiku: zmianę ustawiasz na każdy dzień osobno.</p>`}
        ${cyc ? builder : `<div class="two"><button class="btn ghost" id="cEdit">${cycle.length ? "Zmień grafik" : "Ułóż grafik"}</button>${cycle.length ? `<button class="btn ghost" id="cDel">Bez grafiku</button>` : ""}</div>`}</div>`;
    const ask = (o) => F.addDoc(HC("edits"), { ...o, by: myName, at: Date.now(), status: "new" });
    document.querySelectorAll("[data-open]").forEach((b) => (b.onclick = () => { open = open === b.dataset.open ? null : b.dataset.open; draw(); }));
    document.querySelectorAll("[data-sh]").forEach((b) => (b.onclick = async () => {
      const date = b.dataset.d, key = b.dataset.sh;
      pend[date] = key; open = null; draw();
      await ask({ kind: "shift", date, key });
    }));
    const on = (id, f) => { const e = document.getElementById(id); if (e) e.onclick = f; };
    on("cEdit", () => { cyc = { keys: [...cycle], start: today }; draw(); });
    on("cDel", async () => { await ask({ kind: "cycle", keys: [], start: today }); });
    on("cCancel", () => { cyc = null; draw(); });
    on("cBack", () => { cyc.keys.pop(); draw(); });
    on("cTyp", () => { const t = typical(); cyc.keys = [t.d, t.d, t.n, t.n, t.w, t.w, t.w, t.w]; draw(); });
    on("cSave", async () => { const c = cyc; cyc = null; await ask({ kind: "cycle", keys: c.keys, start: c.start }); });
    document.querySelectorAll("[data-cadd]").forEach((b) => (b.onclick = () => { if (cyc.keys.length < 14) cyc.keys.push(b.dataset.cadd); draw(); }));
    document.querySelectorAll("[data-cst]").forEach((b) => (b.onclick = () => { cyc.start = b.dataset.cst; draw(); }));
    };
    const typical = () => { const f = (re) => shifts.find((x) => re.test(x.key))?.key; const t = { d: f(/dzien|dzień/i), n: f(/noc/i), w: f(/woln/i) }; return t.d && t.n && t.w ? t : null; };
    draw();
  }).catch(onErr);
}

// ---------- Co nowego (jak w apce Janka): raz po każdej większej zmianie strony ----------
const NEWS_V = 31;
const NEWS = [
  "Przepisy: „Gotuj krok po kroku”. Duże kroki, ekran nie gaśnie, a przy kroku z czasem (np. 25 min) jednym stuknięciem włączasz minutnik.",
  "W niedzielnym podsumowaniu „Tydzień w 10 sekund”: 5 plansz, które same lecą (stuknij, żeby zatrzymać), a na końcu zapis obrazka.",
  "Przy każdym ćwiczeniu siły „jak?”: ludzik kreską pokazuje ruch w 2 klatkach i 2 rzeczy, na które uważać. Stuknij rysunek, żeby zmienić klatkę.",
  "Przed treningiem siły widać, o której skończysz, i krótką rozgrzewkę.",
  "Po treningu siły podsumowanie: który to trening, ile w tym tygodniu i co następnym razem idzie w górę.",
  "W Progresie „Twój rok”: kalendarz z treningami siły i wieczorami bez słodyczy. Stuknij dzień, żeby zobaczyć szczegóły.",
  "W Zakupach zakładka Przepisy: wszystkie posiłki z planu na tydzień ze składem i przepisem.",
  "Wyzwanie miesiąca: jedno, z tego, co ostatnio szło najsłabiej. Za zrobione odznaka w Progresie.",
  "Przed zmianą karta „Do torby” z posiłkami na pracę, a przy każdym posiłku jego godzina.",
  "Tydzień: sama ustawiasz swoje zmiany (stuknij zmianę przy dniu) albo cały grafik w kółko. Plan posiłków i pory przestawiają się same.",
  "Posiłek po stuknięciu pokazuje skład w gramach, przepis i jak go zabrać do pracy.",
  "Przy sile „Nie dziś?”: wersja minimum na 8 minut albo spokojne odpuszczenie.",
  "W Progresie: kamienie milowe, miesiąc w liczbach, Twoje „po co” i cel wagi.",
  "W niedzielę po południu podsumowanie tygodnia i jedna rzecz na następny.",
];
function newsCard(el) {
  let seen = 0; try { seen = +localStorage.getItem("newsSeen") || 0; } catch {}
  if (seen >= NEWS_V) return (el.innerHTML = "");
  el.innerHTML = `<div class="card"><h2>Nowe w apce</h2>${NEWS.map((n) => `<p class="small" style="margin:0 0 6px">• ${esc(n)}</p>`).join("")}<button class="btn ghost" id="newsOk">Super</button></div>`;
  document.getElementById("newsOk").onclick = () => { try { localStorage.setItem("newsSeen", String(NEWS_V)); } catch {} el.innerHTML = ""; };
}

// ---------- cel wagi (prywatnie): pasek od pierwszego ważenia do celu ----------
function goalLine(ws, goal) {
  if (!goal || ws.length < 2) return "";
  const a = avg7(ws), start = ws[0].v;
  if (a == null || start <= goal) return "";
  const f = Math.max(0, Math.min(1, (start - a) / (start - goal)));
  return `<div class="bar" style="margin-top:10px"><i style="width:${Math.round(f * 100)}%;background:var(--diet)"></i></div>
    <p class="small" style="margin:4px 0 0">Do celu ${fmt1(goal)} kg: ${a <= goal ? "jest! ✓" : `zostało ${fmt1(a - goal)} kg (${Math.round(f * 100)}% drogi)`}. Zdrowe tempo to 0,3–0,7 kg na tydzień.</p>`;
}

// ---------- „po co”: jej własne zdanie, widać je co dzień nad posiłkami (tylko u niej) ----------
function whyLine(el) {
  F.getDoc(F.doc(db, "users", user.uid, "settings", "main")).then((s) => {
    const w = s.data()?.why;
    el.innerHTML = w ? `<p class="why">„${esc(w)}”</p>` : "";
  }).catch(() => {});
}
function whyCard() {
  const el = document.getElementById("whySet"); if (!el) return;
  const ref = F.doc(db, "users", user.uid, "settings", "main");
  F.getDoc(ref).then((s) => {
    const w = s.data()?.why || "";
    el.innerHTML = `<div class="card"><h2>Moje „po co”</h2><p class="small" style="margin:0 0 8px">Jedno zdanie, dla kogo albo po co to robisz. Pokaże się co dzień na górze Dziś. Widzisz je tylko Ty.</p>
      <input id="whyIn" type="text" maxlength="100" placeholder="np. żeby latem wejść w tę sukienkę" value="${esc(w)}"><button class="btn ghost" id="whyB">Zapisz</button></div>`;
    document.getElementById("whyB").onclick = async () => { await F.setDoc(ref, { why: document.getElementById("whyIn").value.trim().slice(0, 100) }, { merge: true }); whyCard(); };
  }).catch(() => {});
}

// ---------- kamienie milowe i miesiąc (jak w apce Janka): liczone z jej danych, data pierwszego razu zostaje ----------
const MILES = [
  ["sila1", "Pierwszy trening siły", (x) => x.tr >= 1],
  ["sila10", "10 treningów siły", (x) => x.tr >= 10],
  ["sila25", "25 treningów siły", (x) => x.tr >= 25],
  ["seria4", "4 tygodnie treningów z rzędu", (x) => x.streak >= 4],
  ["sweet7", "7 wieczorów z rzędu bez słodyczy", (x) => x.sweetRun >= 7],
  ["sweet20", "20 wieczorów bez słodyczy", (x) => x.sweetHeld >= 20],
  ["kg1", "−1 kg (średnia 7 dni)", (x) => x.kgDown >= 1],
  ["kg3", "−3 kg (średnia 7 dni)", (x) => x.kgDown >= 3],
  ["kg5", "−5 kg (średnia 7 dni)", (x) => x.kgDown >= 5],
  ["cm2", "−2 cm w pasie", (x) => x.cmDown >= 2],
  ["cm5", "−5 cm w pasie", (x) => x.cmDown >= 5],
];
async function stats() {
  const U = (c) => F.collection(db, "users", user.uid, c);
  const since = iso(addDays(new Date(), -400));
  const [st, sw, ws, wa, lg] = await Promise.all([
    F.getDoc(F.doc(db, "users", user.uid, "strength", "state")).catch(() => null),
    F.getDocs(F.query(U("sweets"), F.where(F.documentId(), ">=", since))).catch(() => null),
    F.getDocs(F.query(U("weights"), F.where(F.documentId(), ">=", since))).catch(() => null),
    F.getDocs(F.query(U("waist"), F.where(F.documentId(), ">=", since))).catch(() => null),
    F.getDocs(F.query(U("log"), F.where(F.documentId(), ">=", iso(addDays(new Date(), -62))))).catch(() => null),
  ]);
  const dates = st?.data()?.dates || [], skips = st?.data()?.skips || {};
  const swm = Object.fromEntries((sw?.docs || []).map((d) => [d.id, d.data().held]));
  const sweetDays = Object.keys(swm).sort();
  let run = 0, best = 0, prev = null;
  for (const d of sweetDays) { if (swm[d] && prev && iso(addDays(new Date(prev + "T12:00:00"), 1)) === d && swm[prev]) run++; else run = swm[d] ? 1 : 0; best = Math.max(best, run); prev = d; }
  const wpts = (ws?.docs || []).map((d) => ({ t: new Date(d.id + "T12:00:00").getTime(), v: d.data().kg, id: d.id })).filter((x) => x.v);
  // Spadek: pierwsza waga vs najniższa średnia 7 dni (pojedyncze ważenie nie liczy się do kamienia).
  let minAvg = null;
  wpts.forEach((p, i) => { const w = wpts.slice(0, i + 1).filter((x) => x.t > p.t - 7 * 864e5); if (w.length >= 3) { const a = w.reduce((s2, x) => s2 + x.v, 0) / w.length; minAvg = minAvg == null ? a : Math.min(minAvg, a); } });
  const cpts = (wa?.docs || []).map((d) => ({ id: d.id, v: d.data().cm })).filter((x) => x.v);
  const lgm = Object.fromEntries((lg?.docs || []).map((d) => [d.id, d.data()]));
  return {
    dates, skips, swm, wpts, cpts, lgm,
    tr: dates.length, streak: silaStreak(dates), sweetRun: best, sweetHeld: Object.values(swm).filter(Boolean).length,
    kgDown: wpts.length && minAvg != null ? wpts[0].v - minAvg : 0,
    cmDown: cpts.length > 1 ? cpts[0].v - Math.min(...cpts.map((x) => x.v)) : 0,
  };
}
// Zapisuje datę pierwszego osiągnięcia; zwraca wszystkie zdobyte {key: data}.
async function milesUpdate(x) {
  const ref = F.doc(db, "users", user.uid, "settings", "main");
  const got = (await F.getDoc(ref).catch(() => null))?.data()?.miles || {};
  const today = iso(new Date()), add = {};
  MILES.forEach(([k, , ok]) => { if (!got[k] && ok(x)) add[k] = today; });
  if (Object.keys(add).length) await F.setDoc(ref, { miles: add }, { merge: true }).catch(() => {});
  return { ...got, ...add };
}
function milesCard(el, x, got) {
  const done = MILES.filter(([k]) => got[k]), next = MILES.filter(([k]) => !got[k]).slice(0, 3);
  el.innerHTML = `<div class="card"><h2>Kamienie milowe · ${done.length} z ${MILES.length}</h2>
    ${done.length ? done.sort((a, b) => (got[b[0]] > got[a[0]] ? 1 : -1)).map(([k, t]) => { const d = new Date(got[k] + "T12:00:00"); return `<div class="row"><div class="grow">★ ${esc(t)}</div><div class="kcal">${d.getDate()}.${String(d.getMonth() + 1).padStart(2, "0")}</div></div>`; }).join("") : `<p class="small" style="margin:0">Pierwszy kamień przyjdzie szybko: jeden trening siły albo tydzień wieczorów bez słodyczy.</p>`}
    ${next.length ? `<p class="small" style="margin:10px 0 0">Następne: ${next.map(([, t]) => esc(t)).join(" · ")}</p>` : ""}</div>`;
}
const MON = ["styczeń", "luty", "marzec", "kwiecień", "maj", "czerwiec", "lipiec", "sierpień", "wrzesień", "październik", "listopad", "grudzień"];
function monthCard(el, x) {
  const t = new Date(), m0 = iso(new Date(t.getFullYear(), t.getMonth(), 1));
  const inM = (id) => id >= m0 && id <= iso(t);
  const tr = x.dates.filter(inM).length;
  const sw = Object.entries(x.swm).filter(([d]) => inM(d)), held = sw.filter(([, v]) => v).length;
  const logs = Object.entries(x.lgm).filter(([d]) => inM(d)).map(([, v]) => v);
  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  const sleep = avg(logs.map((l) => l.sleep).filter((v) => v != null)), steps = avg(logs.map((l) => l.steps).filter((v) => v != null));
  const water = logs.filter((l) => (l.water || 0) >= WATER_GOAL).length;
  const wm = x.wpts.filter((p) => inM(p.id)), cm = x.cpts.filter((p) => inM(p.id));
  const lines = [
    tr ? `Siła: <b>${tr}</b> ${tr === 1 ? "trening" : tr < 5 ? "treningi" : "treningów"}` : null,
    sw.length ? `Wieczory bez słodyczy: <b>${held} z ${sw.length}</b>` : null,
    sleep != null ? `Sen średnio: <b>${fmt1(sleep)} h</b>` : null,
    steps != null ? `Kroki średnio: <b>${Math.round(steps).toLocaleString("pl-PL")}</b>` : null,
    water ? `Dni z pełną wodą: <b>${water}</b>` : null,
    wm.length > 1 ? `Waga w tym miesiącu: <b>${sign(wm[wm.length - 1].v - wm[0].v)} kg</b>` : null,
    cm.length > 1 ? `Pas: <b>${sign(cm[cm.length - 1].v - cm[0].v)} cm</b>` : null,
  ].filter(Boolean);
  el.innerHTML = lines.length ? `<div class="card"><h2>${MON[t.getMonth()][0].toUpperCase() + MON[t.getMonth()].slice(1)} w liczbach</h2>${lines.map((l) => `<div class="row"><div class="grow">${l}</div></div>`).join("")}</div>` : "";
}
// ---------- kalendarz roku (jak w Historii u Janka): siła, „Nie dziś”, kropka = wieczór bez słodyczy ----------
function yearCal(el, x) {
  const t = new Date(), mon = addDays(t, -((t.getDay() + 6) % 7)), start = addDays(mon, -52 * 7);
  const tr = new Set(x.dates), sk = x.skips || {};
  if (!x.dates.length && !Object.keys(x.swm).length) return (el.innerHTML = "");
  const W = 53, C = 6, G = 1.2, cells = [];
  let n = 0, held = 0, d = new Date(start);
  for (let i = 0; i < W * 7; i++, d = addDays(d, 1)) {
    if (d > t) break;
    const id = iso(d), col = Math.floor(i / 7), row = i % 7;
    const k = tr.has(id) ? "s" : sk[id] ? "k" : "";
    if (k === "s") n++; if (x.swm[id]) held++;
    cells.push(`<rect data-d="${id}" x="${col * (C + G)}" y="${row * (C + G)}" width="${C}" height="${C}" rx="1.3" class="yc ${k}"/>` +
      (x.swm[id] ? `<circle cx="${col * (C + G) + C / 2}" cy="${row * (C + G) + C / 2}" r="1.1" class="ycd"/>` : ""));
  }
  el.innerHTML = `<div class="card"><h2>Twój rok</h2>
    <svg viewBox="0 0 ${W * (C + G)} ${7 * (C + G)}" style="width:100%;display:block" role="img" aria-label="Kalendarz roku: ${n} treningów siły">${cells.join("")}</svg>
    <p class="small" id="ycTxt" style="margin:8px 0 0">${n} ${plf(n, "trening", "treningi", "treningów")} siły i ${held} ${plf(held, "wieczór", "wieczory", "wieczorów")} bez słodyczy w ostatnim roku. Stuknij dzień.</p>
    <p class="small" style="margin:4px 0 0"><span class="ycl s"></span> siła <span class="ycl k"></span> „Nie dziś” <span class="ycl"></span> wolne · kropka: bez słodyczy</p></div>`;
  el.querySelectorAll("[data-d]").forEach((r) => (r.onclick = () => {
    const id = r.dataset.d, dd = new Date(id + "T12:00:00");
    document.getElementById("ycTxt").textContent = `${dd.getDate()}.${String(dd.getMonth() + 1).padStart(2, "0")}: ` +
      [tr.has(id) ? "siła" : sk[id] ? "„Nie dziś”" : "bez treningu", x.swm[id] ? "wieczór bez słodyczy" : x.swm[id] === false ? "słodycze" : null].filter(Boolean).join(", ");
  }));
}

// ---------- list na koniec tygodnia (jak niedzielny raport Janka, w jej wersji, bez AI) ----------
// W niedzielę od 12:00 i w poniedziałek do 12:00: podsumowanie tygodnia i jedna rzecz na następny.
async function weekLetter(el) {
  const now = new Date(), dow = now.getDay(), h = now.getHours();
  if (!((dow === 0 && h >= 12) || (dow === 1 && h < 12))) return (el.innerHTML = "");
  const m = monday(dow === 1 ? addDays(now, -7) : now), m1 = iso(m), m7 = iso(addDays(m, 7));
  const inW = (id) => id >= m1 && id < m7;
  const x = await stats();
  const days = await Promise.all([...Array(7)].map((_, i) => F.getDoc(H("days", iso(addDays(m, i)))).then((d) => d.data() || null).catch(() => null)));
  const tr = x.dates.filter(inW).length;
  const sw = Object.entries(x.swm).filter(([d]) => inW(d)), held = sw.filter(([, v]) => v).length;
  const logs = Object.entries(x.lgm).filter(([d]) => inW(d)).map(([, v]) => v);
  const sleeps = logs.map((l) => l.sleep).filter((v) => v != null), avgSleep = sleeps.length ? sleeps.reduce((a, b) => a + b, 0) / sleeps.length : null;
  const meals = days.map((d) => { const ju = d?.julka?.meals || [], e = d?.julkaEaten || {}; return ju.length ? ju.filter((q) => e[q.slot]).length / ju.length : null; }).filter((v) => v != null);
  const mealPct = meals.length ? Math.round((meals.reduce((a, b) => a + b, 0) / meals.length) * 100) : null;
  const wk = x.wpts.filter((p) => inW(p.id)), prev = x.wpts.filter((p) => p.id >= iso(addDays(m, -7)) && p.id < m1);
  const av = (a) => a.reduce((s2, p) => s2 + p.v, 0) / a.length;
  const dW = wk.length >= 2 && prev.length >= 2 ? av(wk) - av(prev) : null;
  const good = [], next = [];
  if (tr >= SILA_WEEK) good.push(`Siła ${tr} razy, cały plan`); else if (tr) good.push(`Siła ${tr} z ${SILA_WEEK}`); else next.push("Jedna siła w pierwszy wolny dzień, choćby minimum 8 min.");
  if (sw.length && held / sw.length >= 0.7) good.push(`${held} z ${sw.length} wieczorów bez słodyczy`); else if (sw.length) next.push("Na wieczór miej pod ręką jogurt albo owoc, zanim przyjdzie ochota.");
  if (avgSleep != null && avgSleep >= 7) good.push(`Sen średnio ${fmt1(avgSleep)} h`); else if (avgSleep != null) next.push("Po nocce od razu spać w ciemności, kawa najpóźniej o 1:00.");
  if (mealPct != null && mealPct >= 75) good.push(`Posiłki z planu w ${mealPct}%`); else if (mealPct != null) next.push("Drugie śniadanie zabieraj ze sobą na zmianę, to ono najczęściej wypada.");
  const head = good.length >= 3 ? "Bardzo dobry tydzień." : good.length ? "Dobry tydzień, jest na czym budować." : "Trudniejszy tydzień. Zaczynamy od nowa, bez liczenia winy.";
  // Tydzień w 10 sekund (jak w apce Janka): 5 plansz z tych samych liczb, bez wagi.
  const range = `${m.getDate()}–${addDays(m, 6).getDate()} ${GEN[addDays(m, 6).getMonth()]}`;
  RECAP = { title: range, slides: [
    { l: "SIŁA", b: `${tr} z ${SILA_WEEK}`, s: tr >= SILA_WEEK ? "Cały plan zrobiony." : tr ? "Każdy trening się liczy." : "Tydzień bez siły. Następny od nowa." },
    { l: "WIECZORY BEZ SŁODYCZY", b: sw.length ? `${held} z ${sw.length}` : "–", s: sw.length ? (held / sw.length >= 0.7 ? "Ochota pod kontrolą." : "Radar pomoże wieczorem.") : "Brak wpisów w tym tygodniu." },
    { l: "SEN", b: avgSleep != null ? `${fmt1(avgSleep)} h` : "–", s: avgSleep != null ? "średnio na dobę" : "Brak wpisów snu." },
    { l: "POSIŁKI Z PLANU", b: mealPct != null ? `${mealPct}%` : "–", s: mealPct != null ? "zjedzonych z planu" : "Brak planu posiłków." },
    { l: "NASTĘPNY TYDZIEŃ", b: "Jedna rzecz", s: next[0] || "Trzymaj to, co działało. Bez nowych postanowień." },
  ] };
  el.innerHTML = `<div class="card"><h2>Twój tydzień · ${m.getDate()}–${addDays(m, 6).getDate()} ${GEN[addDays(m, 6).getMonth()]}</h2>
    <p style="margin:0 0 8px"><b>${head}</b></p>
    ${good.map((g) => `<div class="row"><div class="grow">✓ ${esc(g)}</div></div>`).join("")}
    ${dW != null ? `<p class="small" style="margin:8px 0 0">Waga (średnia) ${sign(dW)} kg do poprzedniego tygodnia. Widzisz ją tylko Ty.</p>` : ""}
    ${next.length ? `<p class="small" style="margin:10px 0 4px">Na następny tydzień jedna rzecz:</p><p style="margin:0">${esc(next[0])}</p>` : ""}
    <button class="link" id="recapGo">Tydzień w 10 sekund</button></div>`;
  document.getElementById("recapGo").onclick = () => recapOpen();
}

// ---------- Tydzień w 10 sekund: plansze same lecą co 2 s, stuknięcie pauzuje, przesunięcie przewija ----------
let RECAP = null;
function recapOpen(start = 0, autoplay = !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  if (!RECAP) return;
  const sl = RECAP.slides;
  let i = start, paused = !autoplay, timer = null, x0 = null;
  const ov = document.createElement("div");
  ov.className = "recap";
  document.body.appendChild(ov);
  const close = () => { clearTimeout(timer); ov.remove(); };
  const tick = () => { clearTimeout(timer); if (!paused && i < sl.length - 1) timer = setTimeout(() => { i++; draw(); }, 2000); };
  function draw() {
    const c = sl[i];
    ov.innerHTML = `<div class="rbars">${sl.map((_, k) => `<i class="${k <= i ? "on" : ""}"></i>`).join("")}</div>
      <div class="rtop"><span class="small">TYDZIEŃ · ${esc(RECAP.title)}</span><button class="link" id="rcX">Zamknij</button></div>
      <div class="rslide" id="rcS"><div class="rl">${esc(c.l)}</div><div class="rb">${esc(c.b)}</div><div class="rs">${esc(c.s)}</div></div>
      <div class="rbot"><span class="small">${paused ? "Pauza. Stuknij, żeby puścić dalej." : "Stuknij, żeby zatrzymać."}</span>
      ${i === sl.length - 1 ? `<button class="chip on" id="rcSave">Zapisz obrazek</button>` : `<button class="link" id="rcEnd">Na koniec</button>`}</div>`;
    ov.querySelector("#rcX").onclick = close;
    const s2 = ov.querySelector("#rcS");
    s2.onclick = () => { paused = !paused; draw(); };
    s2.ontouchstart = (e) => { x0 = e.touches[0].clientX; };
    s2.ontouchend = (e) => {
      if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 50) { e.preventDefault(); i = Math.max(0, Math.min(sl.length - 1, i + (dx < 0 ? 1 : -1))); draw(); }
    };
    const end = ov.querySelector("#rcEnd"); if (end) end.onclick = () => { i = sl.length - 1; draw(); };
    const sv = ov.querySelector("#rcSave"); if (sv) sv.onclick = () => recapSave().catch((e) => console.warn("recap", e?.message));
    tick();
  }
  draw();
}
async function recapSave() {
  const cv = document.createElement("canvas"); cv.width = 1080; cv.height = 1350;
  const g = cv.getContext("2d");
  g.fillStyle = "#0F1216"; g.fillRect(0, 0, 1080, 1350);
  g.fillStyle = "#2CC4A6"; g.font = "600 40px system-ui, sans-serif"; g.fillText("TYDZIEŃ W 10 SEKUND", 90, 160);
  g.fillStyle = "#EEF1F5"; g.font = "700 72px system-ui, sans-serif"; g.fillText(RECAP.title, 90, 260);
  RECAP.slides.slice(0, 4).forEach((c, k) => {
    const y = 420 + k * 190;
    g.fillStyle = "#808A99"; g.font = "600 34px system-ui, sans-serif"; g.fillText(c.l, 90, y);
    g.fillStyle = "#EEF1F5"; g.font = "700 80px system-ui, sans-serif"; g.fillText(c.b, 90, y + 90);
  });
  const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
  const file = new File([blob], "tydzien.png", { type: "image/png" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) return navigator.share({ files: [file], title: "Mój tydzień" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "tydzien.png"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- wyzwanie miesiąca (jak w apce Janka): jedno, z tego, co szło najsłabiej w 30 dniach ----------
const plf = (n, one, few, many) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
const CH = {
  sila: { badge: "Silny miesiąc", title: (n) => `${n} ${plf(n, "trening", "treningi", "treningów")} siły`, count: (x, inR) => x.dates.filter(inR).length },
  sweet: { badge: "Słodki spokój", title: (n) => `${n} ${plf(n, "wieczór", "wieczory", "wieczorów")} bez słodyczy`, count: (x, inR) => Object.entries(x.swm).filter(([d, v]) => v && inR(d)).length },
  sleep: { badge: "Wyspany miesiąc", title: (n) => `${n} ${plf(n, "noc", "noce", "nocy")} po 7 h snu`, count: (x, inR) => Object.entries(x.lgm).filter(([d, v]) => inR(d) && (v.sleep || 0) >= 7).length },
  water: { badge: "Nawodniona", title: (n) => `${n} ${plf(n, "dzień", "dni", "dni")} z pełną wodą`, count: (x, inR) => Object.entries(x.lgm).filter(([d, v]) => inR(d) && (v.water || 0) >= WATER_GOAL).length },
};
const ym = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const monthDays = (y, m) => new Date(y, m + 1, 0).getDate();
function chChoose(x, strengthOn, now) {
  const t30 = iso(addDays(now, -30)), inR = (d) => d >= t30 && d < iso(now);
  // Wybór w środku miesiąca: cel na dni, które zostały (z dzisiejszym).
  const days = monthDays(now.getFullYear(), now.getMonth()) - now.getDate() + 1;
  const opts = [];
  if (strengthOn) opts.push(["sila", Math.max(1, Math.round(SILA_WEEK * days / 7 * 0.8)), CH.sila.count(x, inR) / (SILA_WEEK * 30 / 7 * 0.8)]);
  if (Object.keys(x.swm).length) opts.push(["sweet", Math.max(1, Math.round(days * 0.6)), CH.sweet.count(x, inR) / (30 * 0.6)]);
  opts.push(["sleep", Math.max(1, Math.round(days * 0.6)), CH.sleep.count(x, inR) / (30 * 0.6)]);
  opts.push(["water", Math.max(1, Math.round(days * 0.6)), CH.water.count(x, inR) / (30 * 0.6)]);
  const [type, target] = opts.sort((a, b) => a[2] - b[2])[0];
  return { type, target };
}
// Zwraca {month, type, target, done} na ten miesiąc; ocenia poprzedni (odznaka) przy pierwszym wejściu w nowym miesiącu.
async function chState(x) {
  const ref = F.doc(db, "users", user.uid, "settings", "main");
  const cfg = (await F.getDoc(ref).catch(() => null))?.data() || {};
  if (cfg.challengeOff) return null;
  const now = new Date(), m = ym(now);
  let ch = cfg.challenge;
  const upd = {};
  if (ch && ch.month !== m && !(cfg.badges || {})[ch.month]) {
    const [y, mo] = ch.month.split("-").map(Number), from = `${ch.month}-01`, to = `${ch.month}-${String(monthDays(y, mo - 1)).padStart(2, "0")}`;
    const done = CH[ch.type]?.count(x, (d) => d >= from && d <= to) || 0;
    upd.badges = { [ch.month]: done >= ch.target ? CH[ch.type].badge : "" };
  }
  if (!ch || ch.month !== m) { ch = { month: m, ...chChoose(x, !!cfg.strength, now) }; upd.challenge = ch; }
  if (Object.keys(upd).length) await F.setDoc(ref, upd, { merge: true }).catch(() => {});
  const from = `${m}-01`;
  return { ...ch, done: CH[ch.type].count(x, (d) => d >= from && d <= iso(now)), badges: { ...(cfg.badges || {}), ...(upd.badges || {}) } };
}
function chCard(el, c) {
  if (!c) return (el.innerHTML = "");
  const f = Math.min(1, c.done / c.target), now = new Date(), left = monthDays(now.getFullYear(), now.getMonth()) - now.getDate();
  el.innerHTML = `<div class="card"><h2>Wyzwanie miesiąca</h2><div style="font-size:18px;margin-bottom:6px">${esc(CH[c.type].title(c.target))}</div>
    <div class="bar"><i style="width:${Math.round(f * 100)}%;background:var(--diet)"></i></div>
    <p class="small" style="margin:4px 0 0">${c.done >= c.target ? `Zrobione ✓ Odznaka „${esc(CH[c.type].badge)}” jest Twoja.` : `${c.done} z ${c.target}, zostało ${left} ${left === 1 ? "dzień" : "dni"}. Wybrane z tego, co ostatnio szło najsłabiej.`}</p></div>`;
}
function badgesLine(c) {
  const b = Object.entries(c?.badges || {}).filter(([, v]) => v).sort();
  return b.length ? `<div class="card"><h2>Odznaki · ${b.length}</h2>${b.map(([m, v]) => `<div class="row"><div class="grow">🏅 ${esc(v)}</div><div class="kcal">${MON[+m.slice(5) - 1]} ${m.slice(0, 4)}</div></div>`).join("")}</div>` : "";
}

// Na Dziś: świeży kamień (do 3 dni) jako gratulacje.
function freshMile(el) {
  F.getDoc(F.doc(db, "users", user.uid, "settings", "main")).then((s) => {
    const got = s.data()?.miles || {}, lim = iso(addDays(new Date(), -2));
    const f = MILES.filter(([k]) => got[k] && got[k] >= lim).pop();
    el.innerHTML = f ? `<div class="card hero"><div style="font-size:34px">★</div><div class="grow"><h2>Nowy kamień milowy</h2><div>${esc(f[1])}</div></div></div>` : "";
  }).catch(() => {});
}

// ---------- pas (prywatnie): raz w tygodniu, rano ----------
function waistCard() {
  const el = document.getElementById("waist"); if (!el) return;
  unsubs.push(F.onSnapshot(F.query(F.collection(db, "users", user.uid, "waist"), F.where(F.documentId(), ">=", iso(addDays(new Date(), -365)))), (q) => {
    const pts = q.docs.map((d) => ({ t: new Date(d.id + "T12:00:00").getTime(), v: d.data().cm })).filter((x) => x.v).sort((a, b) => a.t - b.t);
    const last = pts[pts.length - 1], first = pts[0];
    el.innerHTML = `<div class="card"><h2>Pas · tylko dla mnie</h2>
      ${last ? `<div class="big">${fmt1(last.v)} cm</div><p class="small">${pts.length > 1 ? `${sign(last.v - first.v)} cm od pierwszego pomiaru` : "pierwszy pomiar"}. Mierz raz w tygodniu, rano, na wysokości pępka.</p>${chart(pts)}` : `<p class="small">Centymetr mówi więcej niż waga, gdy ćwiczysz. Mierz raz w tygodniu rano, na wysokości pępka.</p>`}
      <div class="addrow" style="margin-top:10px"><input id="cm" type="text" inputmode="decimal" step="0.5" placeholder="Pas dziś (cm)"><button class="btn" id="cmb">Zapisz</button></div></div>`;
    document.getElementById("cmb").onclick = () => { const v = parseFloat(String(document.getElementById("cm").value).replace(",", ".")); if (v >= 40 && v <= 200) F.setDoc(F.doc(db, "users", user.uid, "waist", iso(new Date())), { cm: v, at: Date.now() }); };
  }, () => (el.innerHTML = "")));
}

// Pierścień kcal: zjedzone z planu (orientacyjnie, Julka nie liczy kalorii).
function ring(part, total) {
  const r = 34, c = 2 * Math.PI * r, f = total ? Math.min(1, part / total) : 0;
  return `<svg class="ring" viewBox="0 0 80 80"><circle cx="40" cy="40" r="${r}" fill="none" stroke="var(--s3)" stroke-width="8"/><circle cx="40" cy="40" r="${r}" fill="none" stroke="var(--diet)" stroke-width="8" stroke-linecap="round" stroke-dasharray="${(c * f).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 40 40)"/></svg>`;
}
const macro = (m) => (m.p != null ? `B ${Math.round(m.p)} · T ${Math.round(m.f)} · W ${Math.round(m.c)} g` : "");

// ---------- próbny start: Julka sędziuje (R50) ----------
function meetCard(el) {
  unsubs.push(F.onSnapshot(H("meet", "current"), (snap) => {
    const m = snap.exists() ? snap.data() : null;
    // Tylko świeże podejście (do 30 min), które czeka na sędzię.
    if (!m || m.status !== "ready" || !m.at || Date.now() - m.at > 30 * 60 * 1000) return (el.innerHTML = "");
    const judged = !!m.verdict;
    const hist = (m.history || []).map((h) => `<p class="small" style="margin:4px 0">${esc(h)}</p>`).join("");
    el.innerHTML = `<div class="card"><h2>Sędziujesz Janka</h2>
      <p style="font-size:22px;margin:6px 0"><b>${esc(m.lift)} ${String(m.kg).replace(".", ",")} kg</b> · podejście ${m.attempt} z ${m.of}</p>
      ${hist}
      ${judged ? `<p>${m.verdict === "white" ? "Białe ✓" : "Czerwone: " + esc(m.reason || "")}</p>` : `
      <div class="chips"><button class="chip ${m.cmd === "start" ? "on" : ""}" id="mStart">Start</button><button class="chip ${m.cmd === "rack" ? "on" : ""}" id="mRack">Rack</button></div>
      <div class="chips"><button class="chip" id="mWhite">Białe</button></div>
      <p class="small">Czerwone, bo:</p>
      <div class="chips">${(m.reasons || []).map((r, i) => `<button class="chip" data-r="${i}">${esc(r)}</button>`).join("")}</div>`}
      <p class="small">Zawsze z asekuracją przy ławce.</p></div>`;
    if (judged) return;
    const put = (o) => F.setDoc(H("meet", "current"), o, { merge: true });
    document.getElementById("mStart").onclick = () => put({ cmd: "start", cmdAt: Date.now() });
    document.getElementById("mRack").onclick = () => put({ cmd: "rack", cmdAt: Date.now() });
    document.getElementById("mWhite").onclick = () => put({ verdict: "white", reason: "", verdictAt: Date.now() });
    el.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => put({ verdict: "red", reason: m.reasons[+b.dataset.r], verdictAt: Date.now() })));
  }, () => (el.innerHTML = "")));
}

// ---------- widoki ----------
function shell(title, sub, body) {
  app$.innerHTML = `<h1>${esc(title)}</h1>${sub ? `<p class="sub">${sub}</p>` : ""}${body}`;
}

function viewDzis() {
  const today = new Date();
  const d = addDays(today, dayIdx), id = iso(d);
  const chips = [...Array(7)].map((_, i) => `<button class="chip ${i === dayIdx ? "on" : ""}" data-i="${i}">${dayLabel(addDays(today, i), i)}</button>`).join("");
  shell(dayIdx === 0 ? "Dziś" : dayLabel(d, dayIdx), `${d.getDate()} ${GEN[d.getMonth()]}`, `<div class="chips">${chips}</div><div id="meet"></div><div id="news"></div><div id="why"></div><div id="mile"></div><div id="letter"></div><div id="chal"></div><div id="sum"></div><div id="bag"></div><div id="weigh"></div><div id="days"><div class="card small">Ładowanie…</div></div><div id="radar"></div><div id="sila"></div><div id="body"></div><div id="jdays"></div>`);
  if (dayIdx === 0) silaCard(document.getElementById("sila"), today);
  if (dayIdx === 0) meetCard(document.getElementById("meet"));
  if (dayIdx === 0) weighCard(document.getElementById("weigh"), today);
  if (dayIdx === 0) whyLine(document.getElementById("why"));
  if (dayIdx === 0) newsCard(document.getElementById("news"));
  if (dayIdx === 0) stats().then(chState).then((c) => { const e = document.getElementById("chal"); if (e) chCard(e, c); }).catch((e) => console.warn("chal", e?.message));
  if (dayIdx === 0) weekLetter(document.getElementById("letter")).catch((e) => console.warn("letter", e?.message));
  if (dayIdx === 0) { freshMile(document.getElementById("mile")); if (!sessionStorage.getItem("milesChk")) { try { sessionStorage.setItem("milesChk", "1"); } catch {} stats().then(milesUpdate).then(() => freshMile(document.getElementById("mile") || document.createElement("i"))).catch(() => {}); } }
  let radarOn = false;
  app$.querySelectorAll(".chip").forEach((b) => (b.onclick = () => { dayIdx = +b.dataset.i; render(); }));
  // Wspólny progres: zamiana posiłku (swojego albo Janka, gdy pozwoli) idzie prośbą do apki Janka, która ją wprowadza.
  let x = {}, allowJ = false, pend = [], open = null, info = null;
  // Co jest w posiłku: produkty w gramach (już po jej porcji), przepis i jak zabrać do pracy.
  const infoBox = (who, m) => info !== who + m.slot || !(m.items?.length || m.recipe) ? "" : `<div class="info">
    ${(m.items || []).map((i) => `<div class="irow"><span>${esc(i.n)}</span><span>${i.m ? esc(i.m) + " · " : ""}${i.g} g</span></div>`).join("")}
    ${m.carry ? `<p class="small" style="margin:8px 0 0">Do pracy: ${esc(m.carry)}</p>` : ""}
    ${m.recipe ? `<p class="small" style="margin:8px 0 0;white-space:pre-line">${esc(m.recipe)}</p>` : ""}</div>`;
  unsubs.push(F.onSnapshot(H("plans", "janek"), (s) => { allowJ = !!s.data()?.allowEdit; drawDay(); }, () => {}));
  unsubs.push(F.onSnapshot(F.query(HC("edits"), F.where("kind", "==", "meal"), F.where("date", "==", id)), (s) => {
    pend = s.docs.map((d) => d.data()).filter((e) => e.status === "new" || (e.status === "rejected" && Date.now() - (e.doneAt || 0) < 864e5));
    drawDay();
  }, () => {}));
  const altsBox = (who, m) => open !== who + m.slot ? "" : `<div class="alts">${(m.alts || []).length ? m.alts.map((a) => `<button class="chip" data-alt="${a.id}" data-who="${who}" data-slot="${esc(m.slot)}">${esc(a.name)} · ≈ ${Math.round(a.kcal)} kcal</button>`).join("") : `<p class="small">Brak zamienników o podobnych kcal.</p>`}</div>`;
  const pendTxt = (who, slot) => { const e = pend.find((p) => p.person === who && p.slot === slot); return !e ? "" : e.status === "new" ? `<div class="small">Zamiana czeka na apkę Janka: ${esc(e.name || "")}</div>` : `<div class="small err">Janek nie pozwala zmieniać jego posiłków.</div>`; };
  unsubs.push(F.onSnapshot(H("days", id), (s) => { x = s.exists() ? s.data() : {}; drawDay(); }, onErr));
  let tmr = {};
  if (dayIdx === 0) unsubs.push(F.onSnapshot(H("days", iso(addDays(today, 1))), (s) => { tmr = s.exists() ? s.data() : {}; drawDay(); }, () => {}));
  function drawDay() {
    const ju = x.julka?.meals || [], ja = x.janek?.meals || [], eaten = x.julkaEaten || {};
    const sum = ju.reduce((a, m) => a + (m.kcal || 0), 0), ate = ju.filter((m) => eaten[m.slot]).reduce((a, m) => a + (m.kcal || 0), 0);
    const kind = shiftKind(x.julkaShift);
    if (dayIdx === 0 && !radarOn) { radarOn = true; radarCard(document.getElementById("radar"), today, x.julkaShift); bodyCard(document.getElementById("body"), today, x.julkaShift); }
    const mac = ju.reduce((a, m) => ({ p: a.p + (m.p || 0), f: a.f + (m.f || 0), c: a.c + (m.c || 0) }), { p: 0, f: 0, c: 0 });
    const hasMac = ju.some((m) => m.p != null);
    const tip = kind === "noc" ? "Nocka: główny posiłek przed wyjściem, przekąska ok. 1:00, szejk rano przed snem." : kind === "dzien" ? "Zmiana od 6: drugie śniadanie zabierz ze sobą, obiad po powrocie." : "Dzień wolny: jedz o swoich porach, bez pośpiechu.";
    const bag = ju.filter((m) => /w pracy/i.test(m.where || ""));
    const hNow = new Date().getHours();
    // QA AADH1: na dniówkę torbę pakuje się wieczorem dzień wcześniej (od 18:00, z planu na jutro) albo rano do 6:00.
    const tju = (tmr.julka?.meals || []).filter((m) => /w pracy/i.test(m.where || ""));
    const tomorrowBag = dayIdx === 0 && hNow >= 18 && shiftKind(tmr.julkaShift) === "dzien" && tju.length;
    const bagTime = dayIdx === 0 && bag.length && ((kind === "dzien" && hNow < 6) || (kind === "noc" && hNow >= 10 && hNow < 21));
    const bagList = tomorrowBag ? tju : bag, bagKind = tomorrowBag ? "dzien" : kind;
    document.getElementById("bag").innerHTML = !(bagTime || tomorrowBag) ? "" : `<div class="card"><h2>Do torby · ${tomorrowBag ? "jutro dniówka" : bagKind === "noc" ? "nocka" : "zmiana"}</h2>
      ${bagList.map((m) => `<div class="row"><div class="grow">${m.time ? `<span class="small">${esc(m.time)}</span> ` : ""}${esc(m.name)}${m.carry ? `<div class="small">${esc(m.carry)}</div>` : ""}</div></div>`).join("")}
      <p class="small" style="margin:8px 0 0">Jedz o stałych porach, wtedy słodycze z automatu mniej kuszą.</p></div>`;
    document.getElementById("sum").innerHTML = ju.length ? `<div class="card hero"><div class="ringbox">${ring(ate, sum)}<div class="ringtxt"><b>${Math.round(ate)}</b><span>z ≈ ${Math.round(sum)}</span></div></div>
      <div class="grow"><h2>${SHIFT_TXT[kind]}</h2><div class="small">${tip}</div>${hasMac ? `<div class="macros"><span>B ${Math.round(mac.p)} g</span><span>T ${Math.round(mac.f)} g</span><span>W ${Math.round(mac.c)} g</span></div>` : ""}</div></div>` : "";
    const swapBtn = (who, m) => m.mealId ? `<button class="del" data-swap="${who + esc(m.slot)}" aria-label="Zamień">⇄</button>` : "";
    const mine = ju.length ? ju.map((m) => `
      <div class="row ${eaten[m.slot] ? "done" : ""}">
        <button class="check ${eaten[m.slot] ? "on" : ""}" data-slot="${esc(m.slot)}" aria-label="Zjedzone">${eaten[m.slot] ? "✓" : ""}</button>
        <div class="grow" ${m.items?.length || m.recipe ? `data-info="julka${esc(m.slot)}" style="cursor:pointer"` : ""}><div class="small">${m.time ? `${esc(m.time)} · ` : ""}${esc(m.label)}${m.where ? ` · ${esc(m.where)}` : ""}${m.items?.length ? " · skład ▾" : ""}</div>${esc(m.name)}${macro(m) ? `<div class="small">${macro(m)}</div>` : ""}${pendTxt("julka", m.slot)}</div><div class="kcal">≈ ${Math.round(m.kcal || 0)} kcal</div>${swapBtn("julka", m)}
      </div>${infoBox("julka", m)}${altsBox("julka", m)}`).join("") : `<p class="small">Brak planu na ten dzień. Janek ustawia go w swojej apce.</p>`;
    const his = ja.length ? ja.map((m) => `
      <div class="row ${m.eaten ? "done" : ""}"><div class="grow" ${m.items?.length || m.recipe ? `data-info="janek${esc(m.slot)}" style="cursor:pointer"` : ""}><div class="small">${esc(m.label)}${m.items?.length ? " · skład ▾" : ""}</div>${esc(m.name)}${pendTxt("janek", m.slot)}</div><div class="kcal">${m.eaten ? "✓ " : ""}${Math.round(m.kcal || 0)} kcal</div>${allowJ && !m.eaten ? swapBtn("janek", m) : ""}</div>${infoBox("janek", m)}${altsBox("janek", m)}`).join("") : `<p class="small">Brak planu.</p>`;
    document.getElementById("days").innerHTML = `
      <div class="card"><h2>Moje posiłki</h2>${mine}${ju.length ? `<p class="small" style="margin:10px 0 0">Zjedzone ≈ ${Math.round(ate)} z ≈ ${Math.round(sum)} kcal (orientacyjnie). ⇄ zamienia na podobne kcal.</p>` : ""}</div>`;
    document.getElementById("jdays").innerHTML = `<div class="card"><h2>Janek je dziś</h2>${his}</div>`;
    document.querySelectorAll("#days .check").forEach((b) => (b.onclick = () => {
      const on = !eaten[b.dataset.slot];
      F.setDoc(H("days", id), { julkaEaten: { [b.dataset.slot]: on }, julkaEatenAt: Date.now() }, { merge: true });
    }));
    document.querySelectorAll("#days [data-info], #jdays [data-info]").forEach((b) => (b.onclick = () => { info = info === b.dataset.info ? null : b.dataset.info; drawDay(); }));
    document.querySelectorAll("#days [data-swap], #jdays [data-swap]").forEach((b) => (b.onclick = () => { open = open === b.dataset.swap ? null : b.dataset.swap; drawDay(); }));
    document.querySelectorAll("#days [data-alt], #jdays [data-alt]").forEach((b) => (b.onclick = async () => {
      const name = b.textContent.split(" · ")[0];
      await F.addDoc(HC("edits"), { kind: "meal", person: b.dataset.who, date: id, slot: b.dataset.slot, mealId: +b.dataset.alt, name, by: myName, at: Date.now(), status: "new" });
      open = null; drawDay();
    }));
  }
}

// ---------- Kuchnia: przepisy z planu na najbliższy tydzień (jak Kuchnia w apce Janka) ----------
let zSeg = "lista", kOpen = null;
function viewKuchnia() {
  shell("Kuchnia", "Przepisy z planu na najbliższe dni.", `${zSegs()}<div id="kitchen"><div class="card small">Ładowanie…</div></div>`);
  bindSegs();
  const t = new Date(), ids = [...Array(7)].map((_, i) => iso(addDays(t, i)));
  Promise.all(ids.map((id) => F.getDoc(H("days", id)).then((d) => [id, d.data() || {}]).catch(() => [id, {}]))).then((docs) => {
    const map = new Map();
    for (const [id, d] of docs) for (const [who, list] of [["Ty", d.julka?.meals || []], ["Janek", d.janek?.meals || []]]) for (const m of list) {
      if (!m.mealId) continue;
      const k = String(m.mealId), e = map.get(k) || { m, when: [], who: new Set() };
      const dd = new Date(id + "T12:00:00"); const lab = id === ids[0] ? "dziś" : id === ids[1] ? "jutro" : `${DAYS[dd.getDay()]} ${dd.getDate()}.${String(dd.getMonth() + 1).padStart(2, "0")}`;
      if (!e.when.includes(lab)) e.when.push(lab); e.who.add(who);
      if (who === "Ty" || !e.m.items) e.m = m.items ? m : e.m;
      map.set(k, e);
    }
    const all = [...map.entries()].sort((a, b) => (a[1].when[0] === "dziś" ? -1 : 0) - (b[1].when[0] === "dziś" ? -1 : 0));
    const el = document.getElementById("kitchen"); if (!el) return;
    const draw = () => {
      el.innerHTML = all.length ? `<div class="card">${all.map(([k, e]) => `<div class="row" data-k="${k}" style="cursor:pointer"><div class="grow">${esc(e.m.name)}<div class="small">${[...e.who].join(" i ")} · ${e.when.join(", ")}${e.m.items?.length || e.m.recipe ? " · przepis ▾" : ""}</div></div><div class="kcal">≈ ${Math.round(e.m.kcal || 0)} kcal</div></div>
        ${kOpen === k ? `<div class="info">${(e.m.items || []).map((i) => `<div class="irow"><span>${esc(i.n)}</span><span>${i.m ? esc(i.m) + " · " : ""}${i.g} g</span></div>`).join("")}
          ${e.m.carry ? `<p class="small" style="margin:8px 0 0">Do pracy: ${esc(e.m.carry)}</p>` : ""}${e.m.recipe ? `<p class="small" style="margin:8px 0 0;white-space:pre-line">${esc(e.m.recipe)}</p><button class="chip on" style="margin-top:8px" data-cook="${k}">Gotuj krok po kroku</button>` : ""}
          ${!(e.m.items?.length || e.m.recipe) ? `<p class="small" style="margin:0">Skład pojawi się po aktualizacji apki Janka.</p>` : ""}</div>` : ""}`).join("")}</div>
        <p class="small">Gramy są w Twojej porcji, gdy posiłek jest w Twoim planie.</p>` : `<div class="card small">Brak planu na najbliższe dni. Janek ustawia go w swojej apce.</div>`;
      el.querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => { kOpen = kOpen === b.dataset.k ? null : b.dataset.k; draw(); }));
      el.querySelectorAll("[data-cook]").forEach((b) => (b.onclick = () => { const e = map.get(b.dataset.cook); if (e) cookOpen(e.m); }));
    };
    draw();
  }).catch(onErr);
}
// ---------- Gotowanie krok po kroku (jak w apce Janka): duże kroki, ekran nie gaśnie, minutnik z „25 min” ----------
// Podział lokalny, bez sieci: linie, a jedna długa linia na zdania; numer „1.” / „Krok 1:” znika.
function cookSplit(t) {
  const strip = (x) => x.replace(/^\s*(krok\s*\d+\s*[:.)-]?|\d+\s*[.)]|[-•*])\s*/i, "").trim();
  let l = String(t || "").split(/\n+/).map(strip).filter(Boolean);
  // QA AADW1: bez lookbehind (iOS < 16.4 nie wczyta całego pliku).
  if (l.length === 1) l = l[0].replace(/([.!?])\s+(?=\p{Lu})/gu, "$1\n").split("\n").map(strip).filter(Boolean);
  // Bardzo krótkie (np. „Gotowe.”) dokleja do poprzedniego.
  return l.reduce((a, x) => (a.length && x.length < 14 ? (a[a.length - 1] += " " + x, a) : (a.push(x), a)), []);
}
// Minuty w kroku: „25 min”, „10–12 minut” (większa), „1 godz. 15 min”, „pół godziny”, „kwadrans”; z kilku czasów ostatni (jak Android, QA AADW3).
function cookMinutes(s) {
  const rx = /(\d+(?:[.,]\d+)?)\s*(?:godz\p{L}*|h)\.?\s*(?:i\s+)?(\d+)\s*min\p{L}*|(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*(\d+(?:[.,]\d+)?))?\s*(min\p{L}*|godz\p{L}*|h)(?!\p{L})|(półtorej\s+godz\p{L}*|pół\s+godz\p{L}*|kwadrans\p{L}*)/giu;
  const all = [...String(s).matchAll(rx)]; if (!all.length) return null;
  const g = all[all.length - 1], d = (x) => parseFloat(String(x).replace(",", "."));
  let n;
  if (g[1]) n = d(g[1]) * 60 + d(g[2]);
  else if (g[6]) { const w = g[6].toLowerCase(); n = w.startsWith("półtorej") ? 90 : w.startsWith("pół") ? 30 : 15; }
  else { const v = d(g[4] || g[3]); n = /^(godz|h)/i.test(g[5]) ? v * 60 : v; }
  return n > 0 && n <= 600 ? Math.round(n) : null;
}
const COOK_KEY = "cook_timer";
let cookOv = null;
// QA AADW2: minutnik żyje poza nakładką (pigułka na dole), a gotowanie wraca do zapisanego kroku.
const cookTimer = () => { try { return JSON.parse(localStorage.getItem(COOK_KEY) || "null"); } catch (e) { return null; } };
const cookLeft = (t) => Math.max(0, Math.round((t.end - Date.now()) / 1000));
const cookMmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
function cookPill() {
  let p = document.getElementById("cookPill");
  const t = cookTimer();
  if (!t || cookOv) { p?.remove(); return; }
  if (!p) { p = document.createElement("button"); p.id = "cookPill"; p.className = "chip on";
    p.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);bottom:calc(84px + env(safe-area-inset-bottom));z-index:40;font-size:16px;padding:10px 16px;max-width:calc(100vw - 32px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
    p.onclick = () => { const x = cookTimer(); if (x?.meal) cookOpen(x.meal, x.step || 0); else { localStorage.removeItem(COOK_KEY); cookPill(); } };
    document.body.appendChild(p); }
  p.textContent = cookLeft(t) ? `⏱ ${cookMmss(cookLeft(t))} · ${t.label}` : `⏱ Gotowe! ${t.label}`;
}
setInterval(() => {
  const t = cookTimer(); if (!t) { cookPill(); return; }
  if (!cookLeft(t) && !t.rang) { localStorage.setItem(COOK_KEY, JSON.stringify({ ...t, rang: true })); try { navigator.vibrate?.([400, 200, 400]); } catch (e) {} cookOv?.redraw?.(); }
  const el = cookOv?.querySelector?.("#ckT"); if (el) el.textContent = cookLeft(t) ? cookMmss(cookLeft(t)) : "Gotowe!";
  cookPill();
}, 1000);
async function cookOpen(m, start = 0) {
  const steps = [...((m.items || []).length ? ["Składniki: " + m.items.map((i) => `${i.n} ${i.g} g`).join(", ") + "."] : []), ...cookSplit(m.recipe)];
  if (!steps.length || cookOv) return; // QA AADX1: drugie stuknięcie nie otwiera drugiej nakładki
  cookOv = true;
  let i = Math.min(start, steps.length - 1), x0 = null, lock = null;
  try { lock = await navigator.wakeLock?.request("screen"); } catch (e) { lock = null; }
  const ov = document.createElement("div");
  ov.className = "recap"; document.body.appendChild(ov); cookOv = ov; ov.redraw = () => draw(); cookPill();
  const relock = async () => { if (document.visibilityState === "visible" && ov.isConnected) try { lock = await navigator.wakeLock?.request("screen"); } catch (e) {} };
  document.addEventListener("visibilitychange", relock);
  const close = () => { cookOv = null; const t0 = cookTimer(); if (t0) localStorage.setItem(COOK_KEY, JSON.stringify({ ...t0, step: i })); cookPill(); document.removeEventListener("visibilitychange", relock); try { lock?.release(); } catch (e) {} ov.remove(); };
  const timer = cookTimer, left = cookLeft, mmss = cookMmss;
  function draw() {
    const st = steps[i], min = cookMinutes(st), t = timer();
    ov.innerHTML = `<div class="rbars">${steps.map((_, k) => `<i class="${k <= i ? "on" : ""}"></i>`).join("")}</div>
      <div class="rtop"><span class="small">${esc(m.name)} · krok ${i + 1} z ${steps.length}</span><button class="link" id="ckX">Zamknij</button></div>
      <div class="rslide" id="ckS"><div class="ctext">${esc(st)}</div>
        ${t ? `<div class="ctime" id="ckT">${left(t) ? mmss(left(t)) : "Gotowe!"}</div><div class="small">${esc(t.label)}</div><button class="link" id="ckStop">${left(t) ? "Wyłącz minutnik" : "OK"}</button>`
          : min ? `<button class="chip on ctimer" id="ckGo">Minutnik ${min} min</button>` : ""}</div>
      <div class="cnav"><button class="btn ghost" id="ckP" ${i ? "" : "disabled"}>Wstecz</button><button class="btn" id="ckN">${i === steps.length - 1 ? "Koniec" : "Dalej"}</button></div>
      <p class="small" style="text-align:center">${lock ? "Ekran nie zgaśnie, dopóki gotujesz." : "Przesuń palcem albo stuknij Dalej."}${t ? " Minutnik działa też po zamknięciu, gdy strona jest otwarta." : ""}</p>`;
    ov.querySelector("#ckX").onclick = close;
    ov.querySelector("#ckP").onclick = () => { if (i) { i--; draw(); } };
    ov.querySelector("#ckN").onclick = () => { if (i < steps.length - 1) { i++; draw(); } else close(); };
    const go = ov.querySelector("#ckGo");
    if (go) go.onclick = () => { localStorage.setItem(COOK_KEY, JSON.stringify({ end: Date.now() + min * 60000, label: `${m.name}: ${min} min`, rang: false, meal: { name: m.name, items: m.items || [], recipe: m.recipe }, step: i })); draw(); };
    const stop = ov.querySelector("#ckStop"); if (stop) stop.onclick = () => { localStorage.removeItem(COOK_KEY); draw(); };
    const s2 = ov.querySelector("#ckS");
    s2.ontouchstart = (e) => { x0 = e.touches[0].clientX; };
    s2.ontouchend = (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 50) { i = Math.max(0, Math.min(steps.length - 1, i + (dx < 0 ? 1 : -1))); draw(); } };
  }
  draw();
}
const zSegs = () => `<div class="chips"><button class="chip ${zSeg === "lista" ? "on" : ""}" data-zs="lista">Lista zakupów</button><button class="chip ${zSeg === "kuchnia" ? "on" : ""}" data-zs="kuchnia">Przepisy</button></div>`;
const bindSegs = () => app$.querySelectorAll("[data-zs]").forEach((b) => (b.onclick = () => { zSeg = b.dataset.zs; render(); }));

function viewZakupy() {
  if (zSeg === "kuchnia") return viewKuchnia();
  shell("Zakupy", "Wspólna lista: odhaczenie widzi też Janek.", `${zSegs()}
    <div class="card"><div class="addrow"><input id="add" type="text" placeholder="Dopisz (np. papier, mleko)"><button class="btn" id="addb">+</button></div></div>
    <div id="list"><div class="card small">Ładowanie…</div></div>`);
  bindSegs();
  let auto = [], checks = {}, extra = [], meta = {};
  const draw = () => {
    const items = [
      ...extra.map((e) => ({ key: "x_" + e.id, name: e.name, amount: e.by ? `dopisane przez: ${e.by}` : "", done: !!e.done, extra: e.id })),
      ...auto.map((a) => ({ key: a.key, name: a.name, amount: a.amount || "", done: !!checks[a.key] })),
    ];
    const left = items.filter((i) => !i.done), done = items.filter((i) => i.done);
    const row = (i) => `<div class="row ${i.done ? "done" : ""}"><button class="check ${i.done ? "on" : ""}" data-k="${esc(i.key)}" data-x="${esc(i.extra || "")}">${i.done ? "✓" : ""}</button>
      <div class="grow">${esc(i.name)}${i.amount ? `<div class="small">${esc(i.amount)}</div>` : ""}</div>${i.extra ? `<button class="del" data-del="${esc(i.extra)}" aria-label="Usuń">×</button>` : ""}</div>`;
    document.getElementById("list").innerHTML = `
      <div class="card"><h2>Do kupienia · ${left.length}</h2>${left.map(row).join("") || `<p class="small">Wszystko kupione.</p>`}
      ${meta.days ? `<p class="small" style="margin:10px 0 0">Z planu na ${meta.days} dni od ${esc(meta.from || "")}.</p>` : ""}</div>
      ${done.length ? `<div class="card"><h2>Kupione · ${done.length}</h2>${done.map(row).join("")}</div>` : ""}`;
    document.querySelectorAll("#list .check").forEach((b) => (b.onclick = () => {
      if (b.dataset.x) { const e = extra.find((x) => x.id === b.dataset.x); F.updateDoc(H("shopItems", b.dataset.x), { done: !e.done }); }
      else F.setDoc(H("shopping", "checks2"), { checks: { [b.dataset.k]: checks[b.dataset.k] ? 0 : Date.now() } }, { merge: true });
    }));
    document.querySelectorAll("#list .del").forEach((b) => (b.onclick = () => F.deleteDoc(H("shopItems", b.dataset.del))));
  };
  // Odhaczenie ważne 7 dni od kliknięcia (wartość = czas kliknięcia, 0 = nie).
  const TTL = 7 * 864e5;
  unsubs.push(F.onSnapshot(H("shopping", "list"), (s) => { const x = s.data() || {}; auto = x.auto || []; meta = x; draw(); }, onErr));
  unsubs.push(F.onSnapshot(H("shopping", "checks2"), (s) => {
    const raw = s.data()?.checks || {}; const now = Date.now();
    checks = Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "number" && v > 0 && now - v < TTL).map(([k]) => [k, true]));
    draw();
  }, onErr));
  unsubs.push(F.onSnapshot(HC("shopItems"), (s) => { extra = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.at || 0) - (b.at || 0)); draw(); }, onErr));
  const add = () => {
    const v = document.getElementById("add").value.trim();
    if (!v) return;
    F.addDoc(HC("shopItems"), { name: v.slice(0, 80), done: false, by: myName, at: Date.now() });
    document.getElementById("add").value = "";
  };
  document.getElementById("addb").onclick = add;
  document.getElementById("add").onkeydown = (e) => { if (e.key === "Enter") add(); };
}

function viewPakt() {
  const m = iso(monday(new Date()));
  shell("Pakt na tydzień", "Każde ma jeden cel na ten tydzień. Kibicujecie sobie nawzajem.", `<div id="pact"><div class="card small">Ładowanie…</div></div>`);
  unsubs.push(F.onSnapshot(H("pact", m), (s) => {
    const p = s.data() || {};
    document.getElementById("pact").innerHTML = `
      <div class="card"><h2>Janek</h2>${p.janekText ? `<div class="row"><div class="grow">${esc(p.janekText)}</div><div class="kcal">${esc(p.janekProgress || "")}${p.janekDone ? " ✓" : ""}</div></div>` : `<p class="small">Janek jeszcze nie wybrał celu.</p>`}</div>
      <div class="card"><h2>Mój cel</h2>
        <input id="goal" type="text" placeholder="np. bez słodyczy z automatu w pracy" value="${esc(p.julkaGoal || "")}">
        <button class="btn ghost" id="save">Zapisz cel</button>
        ${p.julkaGoal ? `<div class="row" style="margin-top:8px"><button class="check ${p.julkaDone ? "on" : ""}" id="done">${p.julkaDone ? "✓" : ""}</button><div class="grow">Dowiozłam w tym tygodniu</div></div>` : ""}
      </div>`;
    document.getElementById("save").onclick = () => F.setDoc(H("pact", m), { julkaGoal: document.getElementById("goal").value.trim().slice(0, 120), julkaAt: Date.now() }, { merge: true });
    const d = document.getElementById("done"); if (d) d.onclick = () => F.setDoc(H("pact", m), { julkaDone: !p.julkaDone, julkaAt: Date.now() }, { merge: true });
  }, onErr));
}

function chart(points) {
  if (points.length < 2) return "";
  const xs = points.map((p) => p.t), ys = points.map((p) => p.v);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys) - 0.5, y1 = Math.max(...ys) + 0.5;
  const X = (t) => ((t - x0) / Math.max(1, x1 - x0)) * 300, Y = (v) => 110 - ((v - y0) / (y1 - y0)) * 100;
  const d = points.map((p, i) => `${i ? "L" : "M"}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(" ");
  const lo = Math.min(...ys), hi = Math.max(...ys);
  return `<div class="chartbox"><svg class="chart" viewBox="0 0 300 120" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="var(--diet)" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>
    <span class="ylab top">${fmt1(hi)}</span><span class="ylab bot">${fmt1(lo)}</span></div>
    <div class="xlab"><span>${new Date(x0).getDate()}.${String(new Date(x0).getMonth() + 1).padStart(2, "0")}</span><span>${new Date(x1).getDate()}.${String(new Date(x1).getMonth() + 1).padStart(2, "0")}</span></div>`;
}
const avg7 = (ws) => { if (!ws.length) return null; const last = ws[ws.length - 1].t; const w = ws.filter((x) => x.t > last - 7 * 864e5); return w.reduce((a, x) => a + x.v, 0) / w.length; };

// ---------- wspólny progres: „Progres Jasia” i „Mój progres” ----------
let seg = localStorage.getItem("seg") || "jas";
const kgTxt = (v) => (v == null ? "" : ` · ${String(Math.round(v * 10) / 10).replace(".", ",")} kg`);
const range = (a, b) => (a === b ? `${a}` : `${a}–${b}`);
function viewPostepy() {
  const segs = `<div class="chips"><button class="chip ${seg === "jas" ? "on" : ""}" data-seg="jas">Progres Jasia</button><button class="chip ${seg === "ja" ? "on" : ""}" data-seg="ja">Mój progres</button></div>`;
  if (seg === "jas") {
    shell("Progres", "", `${segs}<div id="janek"><div class="card small">Ładowanie…</div></div><div id="plan"></div><div id="edits"></div>`);
  } else {
    shell("Progres", "", `${segs}<div id="fromJ"></div><div id="mine"></div><div id="waist"></div><div id="silaHist"></div><div id="sweetHist"></div><div id="yearCal"></div><div id="miles"></div><div id="badges"></div><div id="month"></div><div id="whySet"></div><div id="silaSet"></div><div id="shareSet"></div>`);
  }
  app$.querySelectorAll("[data-seg]").forEach((b) => (b.onclick = () => { seg = b.dataset.seg; localStorage.setItem("seg", seg); render(); }));
  if (seg === "jas") return viewJas();
  viewJa();
}

// QA AADG3: opis odrzuconej prośby, gdy apka Janka nie dopisała tekstu.
const EDIT_TXT = { walk: "Spacer we dwoje", shift: "Zmiana w grafiku", cycle: "Mój grafik", meal: "Zamiana posiłku", plan: "Zmiana w planie Janka" };
// Spacery we dwoje (R24 w apce Janka): Julka też może odhaczyć, seria jest wspólna.
let walkAsked = null;
function walkCard(p) {
  const asked = walkAsked === iso(new Date());
  return `<div class="card"><h2>Spacery we dwoje</h2>
    <p style="margin:0 0 8px">${p.walkStreak ? `Seria: <b>${p.walkStreak} ${p.walkStreak === 1 ? "dzień" : "dni"}</b> z rzędu.` : "Spacer po obiedzie, 15–20 min razem. Najlepsze, co można zrobić po jedzeniu."}</p>
    ${p.walkToday ? `<p class="small" style="margin:0">Dziś zaliczony ✓</p>` : `<button class="btn ghost" id="walkB" ${asked ? "disabled" : ""}>${asked ? "Zapisane ⏳" : "Byliśmy dziś na spacerze"}</button>`}</div>`;
}

function viewJas() {
  let plan = null, pend = [];
  const drawPlan = () => {
    const el = document.getElementById("plan"); if (!el) return;
    if (!plan) return (el.innerHTML = `<div class="card small">Plan Janka pojawi się po synchronizacji jego apki.</div>`);
    const mine = Object.fromEntries(pend.map((e) => [e.peId, e]));
    const can = !!plan.allowEdit;
    el.innerHTML = `<div class="card"><h2>Plan Janka · ${esc(plan.name || "")}</h2>
      ${plan.next ? `<p class="small">Następny trening: <b>${esc(plan.next)}</b></p>` : ""}
      ${(plan.days || []).map((d) => `<h3 style="margin:12px 0 4px;font-size:15px">${esc(d.name)}${d.weekday ? ` <span class="tag">${DAYS[d.weekday % 7]}</span>` : ""}</h3>
        ${(d.ex || []).map((x) => { const p = mine[x.id] || {}; const st = p.sets ?? x.sets, mn = p.min ?? x.min, mx = p.max ?? x.max;
          return `<div class="row"><div class="grow">${esc(x.name)}<div class="small">${st} × ${range(mn, mx)}${x.sec ? " s" : ""}${kgTxt(x.kg)}${mine[x.id] ? " · zmiana czeka na apkę Janka" : ""}</div></div>
          ${can ? `<button class="del" data-pe="${x.id}" data-f="sets" data-d="-1" aria-label="Mniej serii">−</button><button class="del" data-pe="${x.id}" data-f="sets" data-d="1" aria-label="Więcej serii">+</button>
          <button class="del" data-pe="${x.id}" data-f="reps" data-d="-1" aria-label="Mniej powtórzeń">↓</button><button class="del" data-pe="${x.id}" data-f="reps" data-d="1" aria-label="Więcej powtórzeń">↑</button>` : ""}</div>`; }).join("")}`).join("")}
      <p class="small" style="margin-top:10px">${can ? "± zmienia serie, ↑↓ zakres powtórzeń. Ciężar liczy apka Janka. Janek dostaje powiadomienie i może cofnąć." : "Janek nie włączył zmian w swoim planie (Ustawienia → Wspólny dom)."}</p></div>`;
    el.querySelectorAll("[data-pe]").forEach((b) => (b.onclick = async () => {
      const id = +b.dataset.pe, dd = +b.dataset.d;
      const x = plan.days.flatMap((d) => d.ex || []).find((e) => e.id === id); if (!x) return;
      const p = mine[id] || {}; let st = p.sets ?? x.sets, mn = p.min ?? x.min, mx = p.max ?? x.max;
      if (b.dataset.f === "sets") st = Math.max(1, Math.min(10, st + dd)); else { mn = Math.max(1, mn + dd); mx = Math.max(mn, mx + dd); }
      const prev = pend.find((e) => e.peId === id);
      const data = { kind: "plan", peId: id, sets: st, min: mn, max: mx, by: myName, at: Date.now(), status: "new" };
      if (prev?._id) await F.setDoc(H("edits", prev._id), data); else await F.addDoc(HC("edits"), data);
    }));
  };
  unsubs.push(F.onSnapshot(H("plans", "janek"), (s) => { plan = s.data() || null; drawPlan(); }, onErr));
  unsubs.push(F.onSnapshot(F.query(HC("edits"), F.where("kind", "==", "plan"), F.where("status", "==", "new")), (s) => { pend = s.docs.map((d) => ({ _id: d.id, ...d.data() })); drawPlan(); }, () => {}));
  unsubs.push(F.onSnapshot(F.query(HC("edits"), F.where("by", "==", myName)), (s) => {
    const el = document.getElementById("edits"); if (!el) return;
    const l = s.docs.map((d) => d.data()).filter((e) => e.status !== "new").sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)).slice(0, 5);
    el.innerHTML = l.length ? `<div class="card"><h2>Moje zmiany u Janka</h2>${l.map((e) => `<div class="row"><div class="grow small">${esc(e.text || e.name || EDIT_TXT[e.kind] || "Zmiana")}</div><div class="kcal">${e.status === "applied" ? "✓" : e.status === "undone" ? "↩ Janek cofnął" : "✕"}</div></div>`).join("")}</div>` : "";
  }, () => {}));
  unsubs.push(F.onSnapshot(H("progress", "janek"), (s) => {
    const p = s.data();
    document.getElementById("janek").innerHTML = `<div class="card"><h2>Janek</h2>${p ? `
      ${p.change != null ? `<div class="big ${p.change < 0 ? "good" : ""}">${sign(p.change)} kg</div><p class="small">od startu, średnia 7 dni ${p.avg7 != null ? fmt1(p.avg7) + " kg" : ""}</p>` : ""}
      ${(p.series || []).length > 1 ? `${chart(p.series.map((x) => ({ t: new Date(x.w + "T12:00:00").getTime(), v: x.kg })))}<p class="small" style="margin:4px 0 8px">Średnie tygodniowe.</p>` : ""}
      ${(p.lines || []).map((l) => `<div class="row"><div class="grow">${esc(l)}</div></div>`).join("")}` : `<p class="small">Janek jeszcze nie zsynchronizował apki.</p>`}</div>
      ${p ? walkCard(p) : ""}`;
    const wb = document.getElementById("walkB");
    if (wb) wb.onclick = async () => { walkAsked = iso(new Date()); wb.disabled = true; wb.textContent = "Zapisane ⏳"; await F.addDoc(HC("edits"), { kind: "walk", date: iso(new Date()), by: myName, at: Date.now(), status: "new" }); };
  }, onErr));
}

// Mój progres: treningi z ostatnich 8 tygodni (słupki) i obecny poziom ćwiczeń, wieczory bez słodyczy.
function histCards() {
  F.getDoc(F.doc(db, "users", user.uid, "strength", "state")).then((st) => {
    const el = document.getElementById("silaHist"); if (!el) return;
    const d = st.data(); if (!d?.dates?.length) return (el.innerHTML = "");
    const ex = silaState(d.ex), m0 = monday(new Date());
    const weeks = [...Array(8)].map((_, i) => { const w = addDays(m0, -7 * (7 - i)); const n = d.dates.filter((x) => x >= iso(w) && x < iso(addDays(w, 7))).length; return { w, n }; });
    el.innerHTML = `<div class="card"><h2>Mój trening</h2><div class="bars">${weeks.map((x) => `<div class="b"><i style="height:${(Math.min(x.n, SILA_WEEK) / SILA_WEEK) * 78}%" class="${x.n ? "" : "z"}"></i><span>${x.w.getDate()}.${x.w.getMonth() + 1}</span></div>`).join("")}</div>
      <p class="small" style="margin:6px 0 10px">Treningi w tygodniu (cel ${SILA_WEEK}). Seria: ${silaStreak(d.dates)} tyg. Razem: ${d.dates.length}.</p>
      ${SILA.map((e) => `<div class="row"><div class="grow">${esc(e.n)}</div><div class="kcal">${ex[e.k].reps} powt.${ex[e.k].kg ? ` · ${ex[e.k].kg} kg` : ex[e.k].lower ? ` · blat niżej ×${ex[e.k].lower}` : ""}</div></div>`).join("")}</div>`;
  }).catch(() => {});
  const t = new Date();
  F.getDocs(F.query(F.collection(db, "users", user.uid, "sweets"), F.where(F.documentId(), ">=", iso(addDays(t, -27))))).then((q) => {
    const el = document.getElementById("sweetHist"); if (!el || q.empty) return;
    const m = Object.fromEntries(q.docs.map((x) => [x.id, x.data().held]));
    const days = [...Array(28)].map((_, i) => iso(addDays(t, i - 27)));
    const held = Object.values(m).filter(Boolean).length;
    el.innerHTML = `<div class="card"><h2>Wieczory bez słodyczy</h2><div class="dots">${days.map((d) => `<i class="${m[d] === true ? "ok" : m[d] === false ? "no" : ""}" title="${d}"></i>`).join("")}</div>
      <p class="small" style="margin:8px 0 0">${held} z ${Object.keys(m).length} zapisanych wieczorów w 4 tygodniach. Kropka zielona = wytrzymane.</p></div>`;
  }).catch(() => {});
}

function viewJa() {
  histCards(); waistCard(); whyCard();
  stats().then(async (x) => { const got = await milesUpdate(x); const a = document.getElementById("miles"), b = document.getElementById("month"); if (a) milesCard(a, x, got); if (b) monthCard(b, x); const yc = document.getElementById("yearCal"); if (yc) yearCal(yc, x); const c = await chState(x).catch(() => null); const e = document.getElementById("badges"); if (e) e.innerHTML = badgesLine(c); }).catch((e) => console.warn("stats", e?.message));
  applyJanekEdits().then((l) => { const el = document.getElementById("fromJ"); if (el && l.length) el.innerHTML = `<div class="card"><h2>Janek zmienił</h2>${l.map((t) => `<p class="small" style="margin:4px 0">${esc(t)}</p>`).join("")}</div>`; }).catch(() => {});
  const settings = F.doc(db, "users", user.uid, "settings", "main");
  let share = false, ws = [], goal = null;
  const draw = () => {
    const a = avg7(ws), first = ws[0]?.v;
    document.getElementById("mine").innerHTML = `<div class="card"><h2>Moja waga · tylko dla mnie</h2>
      ${a != null ? `<div class="big">${fmt1(a)} kg</div><p class="small">średnia 7 dni${first != null && ws.length > 1 ? ` · ${sign(a - first)} kg od pierwszego wpisu` : ""}</p>` : `<p class="small">Wpisz wagę rano, na czczo. W apce Janka pojawi się dopiero, gdy włączysz „Pokaż Jankowi”. Uwaga: Janek zna hasło do tej strony.</p>`}
      ${chart(ws)}${goalLine(ws, goal)}
      ${(() => { const a1 = avg7(ws), prev = ws.filter((x) => x.t <= ws[ws.length - 1].t - 7 * 864e5); const a0 = avg7(prev);
        return a1 != null && a0 != null ? `<p class="small" style="margin:6px 0 0">Tydzień do tygodnia: <b class="${a1 - a0 < 0 ? "good" : ""}">${sign(a1 - a0)} kg</b>. Waga skacze z dnia na dzień, liczy się średnia.</p>` : ""; })()}
      ${ws.length ? `<details style="margin-top:8px"><summary class="small">Ostatnie ważenia</summary>${ws.slice(-10).reverse().map((x) => { const d = new Date(x.t);
        return `<div class="row"><div class="grow small">${DAYS[d.getDay()]} ${d.getDate()}.${String(d.getMonth() + 1).padStart(2, "0")}</div><div class="kcal">${fmt1(x.v)} kg</div><button class="del" data-wdel="${iso(d)}" aria-label="Usuń">×</button></div>`; }).join("")}</details>` : ""}
      <div class="addrow" style="margin-top:10px"><input id="kg" type="text" inputmode="decimal" step="0.1" placeholder="Waga dziś (kg)"><button class="btn" id="kgb">Zapisz</button></div>
      <div class="addrow" style="margin-top:8px"><input id="goalIn" type="text" inputmode="decimal" placeholder="Cel (kg), opcjonalnie" value="${goal ? fmt1(goal) : ""}"><button class="btn ghost" id="goalB">Cel</button></div><div class="err" id="goalErr"></div>
      <div class="toggle" style="margin-top:14px"><div><div>Pokaż Jankowi</div><div class="small">Średnią, zmianę i wykres tygodni, bez pojedynczych ważeń.</div></div><button class="sw ${share ? "on" : ""}" id="share" aria-label="Pokaż Jankowi"></button></div>
    </div>`;
    document.getElementById("goalB").onclick = async () => {
      const raw = String(document.getElementById("goalIn").value).trim(), v = parseFloat(raw.replace(",", "."));
      const err = (t) => { const e = document.getElementById("goalErr"); if (e) e.textContent = t; };
      if (!raw) return F.setDoc(settings, { goalKg: F.deleteField() }, { merge: true });
      if (!(v >= 35 && v <= 200)) return err("Wpisz cel w kg, np. 68 albo 68,5.");
      if (ws.length && v >= ws[0].v) return err(`Cel powinien być niżej niż pierwsze ważenie (${fmt1(ws[0].v)} kg).`);
      err(""); await F.setDoc(settings, { goalKg: v }, { merge: true });
    };
    document.querySelectorAll("[data-wdel]").forEach((b) => (b.onclick = () => F.deleteDoc(F.doc(db, "users", user.uid, "weights", b.dataset.wdel))));
    document.getElementById("kgb").onclick = async () => {
      const v = parseFloat(String(document.getElementById("kg").value).replace(",", "."));
      if (!(v >= 30 && v <= 250)) return;
      await F.setDoc(F.doc(db, "users", user.uid, "weights", iso(new Date())), { kg: v, at: Date.now() });
    };
    document.getElementById("share").onclick = async () => {
      share = !share;
      await F.setDoc(settings, { shareWeight: share }, { merge: true });
      if (!share) await F.setDoc(H("progress", "julka"), { avg7: F.deleteField(), change: F.deleteField(), series: F.deleteField() }, { merge: true }).catch(() => {});
      publish();
    };
  };
  const publish = () => {
    if (!share || !ws.length) return;
    const a = avg7(ws);
    // Wykres dla Janka: tylko średnie tygodniowe (12 tygodni), bez pojedynczych ważeń.
    const wk = {}; ws.forEach((x) => { const k = iso(monday(new Date(x.t))); (wk[k] = wk[k] || []).push(x.v); });
    const series = Object.keys(wk).sort().slice(-12).map((k) => ({ w: k, kg: Math.round((wk[k].reduce((s, v) => s + v, 0) / wk[k].length) * 10) / 10 }));
    F.setDoc(H("progress", "julka"), { avg7: Math.round(a * 10) / 10, change: Math.round((a - ws[0].v) * 10) / 10, series, updated: Date.now() }, { merge: true });
  };
  unsubs.push(F.onSnapshot(settings, (s) => { share = !!s.data()?.shareWeight; goal = s.data()?.goalKg || null; draw(); drawSila(s.data() || {}); drawShare(s.data() || {}); }, onErr));
  // Wspólny progres: czy Janek może zmieniać jej trening (siła). Domyślnie nie; Julka włącza sama.
  const drawShare = (cfg) => {
    const el = document.getElementById("shareSet"); if (!el) return;
    el.innerHTML = `<div class="card"><h2>Janek a mój plan</h2>
      <div class="toggle"><div><div>Janek może zmieniać mój trening</div><div class="small">Powtórzenia i ciężar w ćwiczeniach siły. Zobaczysz, co zmienił. Posiłki ustawia i tak w swojej apce.</div></div><button class="sw ${cfg.allowEdit ? "on" : ""}" id="allowEd" aria-label="Janek może zmieniać"></button></div></div>`;
    document.getElementById("allowEd").onclick = async () => {
      const on = !cfg.allowEdit;
      await F.setDoc(settings, { allowEdit: on }, { merge: true });
      await F.setDoc(H("progress", "julka"), { allowEdit: on, updated: Date.now() }, { merge: true }).catch(() => {});
      if (on) applyJanekEdits().catch(() => {});
    };
  };
  // Siła (R29): domyślnie wyłączona, Julka włącza sama; Janek widzi tylko serię tygodni i tylko po udostępnieniu.
  const drawSila = (cfg) => {
    const el = document.getElementById("silaSet"); if (!el) return;
    el.innerHTML = `<div class="card"><h2>Siła · 20 min</h2>
      <div class="toggle"><div><div>Trening siłowy w dni wolne</div><div class="small">3 razy w tygodniu po 20 min: goblet, hip thrust, wiosłowanie, pompki od blatu. Nigdy po nocce.</div></div><button class="sw ${cfg.strength ? "on" : ""}" id="silaOn" aria-label="Siła"></button></div>
      ${cfg.strength ? `<div class="toggle" style="margin-top:14px"><div><div>Pokaż Jankowi serię</div><div class="small">Tylko „seria N tyg.”, bez szczegółów.</div></div><button class="sw ${cfg.shareStrength ? "on" : ""}" id="silaShare" aria-label="Pokaż serię"></button></div>` : ""}
    </div>`;
    document.getElementById("silaOn").onclick = () => F.setDoc(settings, { strength: !cfg.strength }, { merge: true });
    const sh = document.getElementById("silaShare");
    if (sh) sh.onclick = async () => {
      const on = !cfg.shareStrength;
      await F.setDoc(settings, { shareStrength: on }, { merge: true });
      const st = await F.getDoc(F.doc(db, "users", user.uid, "strength", "state")).catch(() => null);
      await silaPublish(st?.data()?.dates || [], on, silaState(st?.data()?.ex));
    };
  };
  unsubs.push(F.onSnapshot(F.query(F.collection(db, "users", user.uid, "weights"), F.where(F.documentId(), ">=", iso(addDays(new Date(), -180)))), (s) => {
    ws = s.docs.map((d) => ({ t: new Date(d.id + "T12:00:00").getTime(), v: d.data().kg })).filter((x) => x.v);
    draw(); publish();
  }, onErr));
}

function onErr(e) {
  console.warn(e);
  if (e?.code === "permission-denied") { app$.insertAdjacentHTML("beforeend", `<div class="card err">Brak dostępu do domu. Janek mógł zmienić hasło: Progres → Wyloguj i wpisz nowe.</div>`); }
}

let myName = "Julka", editsUnsub = null;
function render() {
  clearSubs();
  localStorage.setItem("tab", tab);
  nav$.classList.remove("hidden");
  nav$.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  ({ dzis: viewDzis, tydzien: viewTydzien, zakupy: viewZakupy, pakt: viewPakt, postepy: viewPostepy }[tab] || viewDzis)();
  if (tab === "postepy") app$.insertAdjacentHTML("beforeend", `<button class="link" id="out">Wyloguj</button>`) || (document.getElementById("out").onclick = () => A.signOut(auth));
}
nav$.querySelectorAll("button").forEach((b) => (b.onclick = () => { tab = b.dataset.tab; render(); }));

async function main() {
  if (!home) home = await loadHome();
  if (!home) return joinView();
  const s = await F.getDoc(F.doc(db, "users", user.uid, "settings", "main")).catch(() => null);
  myName = s?.data()?.name || "Julka";
  // QA AACY1: zmiany Janka w sile wchodzą od razu (przy starcie i gdy przyjdą), nie dopiero w „Moim progresie”.
  applyJanekEdits().catch(() => {});
  if (editsUnsub) editsUnsub();
  editsUnsub = F.onSnapshot(F.query(HC("edits"), F.where("status", "==", "new"), F.where("by", "==", "Janek")), (q) => { if (!q.empty) applyJanekEdits().catch(() => {}); }, () => {});
  render();
}

A.onAuthStateChanged(auth, (u) => {
  clearSubs(); user = u; home = null; if (editsUnsub) { editsUnsub(); editsUnsub = null; }
  if (!u) return loginView();
  main().catch((e) => loginView("Nie wyszło: " + (e?.message || e)));
});
