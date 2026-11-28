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

// ---------- logowanie ----------
function loginView(msg = "") {
  nav$.classList.add("hidden");
  app$.innerHTML = `
    <h1>Nasz dom</h1><p class="sub">Posiłki, zakupy i postępy, wspólne z Jankiem.</p>
    <div class="card">
      <input id="em" type="email" placeholder="E-mail" autocomplete="username">
      <input id="pw" type="password" placeholder="Hasło (min. 6 znaków)" autocomplete="current-password">
      <div class="err" id="err">${esc(msg)}</div>
      <button class="btn" id="in">Zaloguj</button>
      <button class="link" id="up">Nie mam konta: załóż</button>
      <button class="link" id="reset">Nie pamiętam hasła</button>
    </div>`;
  const em = () => document.getElementById("em").value.trim(), pw = () => document.getElementById("pw").value;
  const err = (e) => (document.getElementById("err").textContent = authErr(e));
  document.getElementById("in").onclick = () => A.signInWithEmailAndPassword(auth, em(), pw()).catch(err);
  document.getElementById("up").onclick = () => A.createUserWithEmailAndPassword(auth, em(), pw()).catch(err);
  document.getElementById("reset").onclick = () => A.sendPasswordResetEmail(auth, em()).then(() => (document.getElementById("err").textContent = "Wysłane: sprawdź pocztę.")).catch(err);
}
function authErr(e) {
  const c = e?.code || "";
  if (c.includes("invalid-email")) return "Zły adres e-mail.";
  if (c.includes("weak-password")) return "Hasło musi mieć co najmniej 6 znaków.";
  if (c.includes("email-already-in-use")) return "To konto już istnieje: zaloguj się.";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found")) return "Zły e-mail albo hasło.";
  if (c.includes("network")) return "Brak internetu.";
  return "Nie wyszło: " + (e?.message || c);
}

// ---------- dołączenie do domu ----------
async function loadHome() {
  const s = await F.getDoc(F.doc(db, "users", user.uid, "settings", "main")).catch(() => null);
  return s?.exists() ? s.data().home || null : null;
}
function joinView(msg = "") {
  nav$.classList.add("hidden");
  app$.innerHTML = `
    <h1>Wspólny dom</h1><p class="sub">Kod jest w apce Janka: Ustawienia → Wspólny dom.</p>
    <div class="card">
      <input id="code" type="text" placeholder="Kod domu" autocapitalize="characters" autocomplete="off">
      <input id="nm" type="text" placeholder="Twoje imię" value="Julka">
      <div class="err" id="err">${esc(msg)}</div>
      <button class="btn" id="join">Dołącz</button>
      <button class="link" id="out">Wyloguj</button>
    </div>`;
  document.getElementById("out").onclick = () => A.signOut(auth);
  document.getElementById("join").onclick = async () => {
    const code = document.getElementById("code").value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    const name = document.getElementById("nm").value.trim() || "Julka";
    if (code.length < 6) return (document.getElementById("err").textContent = "Kod ma co najmniej 6 znaków.");
    try {
      await F.updateDoc(F.doc(db, "households", code), { members: F.arrayUnion(user.uid) });
      await F.setDoc(F.doc(db, "households", code), { names: { [user.uid]: name } }, { merge: true });
      await F.setDoc(F.doc(db, "users", user.uid, "settings", "main"), { home: code, name }, { merge: true });
      home = code; main();
    } catch (e) {
      document.getElementById("err").textContent = e?.code === "not-found" || e?.code === "permission-denied" ? "Zły kod albo dom jest już pełny." : "Nie wyszło: " + (e?.message || e);
    }
  };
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
async function silaPublish(dates, share) {
  const ref = H("progress", "julka");
  // lastWeek: poniedziałek ostatniego treningu, żeby u Janka seria gasła sama, gdy Julka przestanie (QA AAU5).
  const last = [...dates].sort().pop();
  if (share) await F.setDoc(ref, { strengthWeeks: silaStreak(dates), lastWeek: last ? iso(monday(new Date(last + "T12:00:00"))) : F.deleteField(), updated: Date.now() }, { merge: true }).catch(() => {});
  else await F.setDoc(ref, { strengthWeeks: F.deleteField(), lastWeek: F.deleteField() }, { merge: true }).catch(() => {});
}
function silaCard(el, today) {
  const set = F.doc(db, "users", user.uid, "settings", "main");
  const stRef = F.doc(db, "users", user.uid, "strength", "state");
  Promise.all([F.getDoc(set), F.getDoc(stRef), F.getDoc(H("days", iso(today))), F.getDoc(H("days", iso(addDays(today, -1))))]).then(([s, st, d0, d1]) => {
    const cfg = s.data() || {};
    if (!cfg.strength) return (el.innerHTML = "");
    const state = silaState(st.data()?.ex), dates = st.data()?.dates || [];
    const thisWeek = dates.filter((x) => x >= iso(monday(today))).length;
    const doneToday = dates.includes(iso(today));
    const ok = silaOkDay(d0.data()?.julkaShift, d1.data()?.julkaShift);
    const list = SILA.map((e) => { const x = state[e.k]; return `<div class="row"><div class="grow">${esc(e.n)}</div><div class="kcal">3 × ${x.reps}${x.kg ? ` · ${x.kg} kg` : x.lower ? ` · blat niżej ×${x.lower}` : ""}</div></div>`; }).join("");
    const streak = silaStreak(dates);
    el.innerHTML = `<div class="card"><h2>Siła · 20 min</h2>${
      doneToday ? `<p>Zrobione dziś ✓ ${streak >= 2 ? `Seria: ${streak} tyg.` : ""}</p>${st.data()?.prevDay === iso(today) && st.data()?.prevEx ? `<button class="btn ghost" id="silaUndo">Cofnij</button>` : ""}` :
      !ok ? `<p class="small">Dziś odpoczynek: trening tylko w dni wolne i nigdy po nocce.</p>` :
      thisWeek >= SILA_WEEK ? `<p class="small">W tym tygodniu już ${thisWeek} razy. Wystarczy, odpoczynek też buduje.</p>` :
      `${list}<p class="small" style="margin:8px 0">Przerwa 60–90 s. Ostatnie 2 powtórzenia mają być ciężkie, ale czyste.</p><button class="btn" id="silaDone">Zrobione</button>`
    }</div>`;
    const b = document.getElementById("silaDone");
    if (b) b.onclick = async () => {
      const next = Object.fromEntries(SILA.map((e) => [e.k, silaNext(state[e.k])]));
      const nd = [...new Set([...dates, iso(today)])].sort().slice(-120);
      await F.setDoc(stRef, { ex: next, dates: nd, prevEx: state, prevDay: iso(today) }, { merge: true });
      await silaPublish(nd, !!cfg.shareStrength);
      silaCard(el, today);
    };
    // Cofnięcie „Zrobione” z dziś: wraca poprzednia progresja (QA AAU5).
    const u = document.getElementById("silaUndo");
    if (u) u.onclick = async () => {
      if (st.data()?.prevDay !== iso(today)) return;
      const nd = dates.filter((x) => x !== iso(today));
      await F.setDoc(stRef, { ex: st.data().prevEx, dates: nd, prevEx: F.deleteField(), prevDay: F.deleteField() }, { merge: true });
      await silaPublish(nd, !!cfg.shareStrength);
      silaCard(el, today);
    };
  }).catch(onErr);
}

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
  shell(dayIdx === 0 ? "Dziś" : dayLabel(d, dayIdx), `${d.getDate()} ${GEN[d.getMonth()]}`, `<div class="chips">${chips}</div><div id="meet"></div><div id="sila"></div><div id="days"><div class="card small">Ładowanie…</div></div>`);
  if (dayIdx === 0) silaCard(document.getElementById("sila"), today);
  if (dayIdx === 0) meetCard(document.getElementById("meet"));
  app$.querySelectorAll(".chip").forEach((b) => (b.onclick = () => { dayIdx = +b.dataset.i; render(); }));
  unsubs.push(F.onSnapshot(H("days", id), (s) => {
    const x = s.exists() ? s.data() : {};
    const ju = x.julka?.meals || [], ja = x.janek?.meals || [], eaten = x.julkaEaten || {};
    const sum = ju.reduce((a, m) => a + (m.kcal || 0), 0), ate = ju.filter((m) => eaten[m.slot]).reduce((a, m) => a + (m.kcal || 0), 0);
    const shift = x.julkaShift ? `<span class="tag">${esc(x.julkaShift)}</span>` : "";
    const mine = ju.length ? ju.map((m) => `
      <div class="row ${eaten[m.slot] ? "done" : ""}">
        <button class="check ${eaten[m.slot] ? "on" : ""}" data-slot="${esc(m.slot)}" aria-label="Zjedzone">${eaten[m.slot] ? "✓" : ""}</button>
        <div class="grow"><div class="small">${esc(m.label)}</div>${esc(m.name)}</div><div class="kcal">≈ ${Math.round(m.kcal || 0)} kcal</div>
      </div>`).join("") : `<p class="small">Brak planu na ten dzień. Janek ustawia go w swojej apce.</p>`;
    const his = ja.length ? ja.map((m) => `
      <div class="row ${m.eaten ? "done" : ""}"><div class="grow"><div class="small">${esc(m.label)}</div>${esc(m.name)}</div><div class="kcal">${m.eaten ? "✓ " : ""}${Math.round(m.kcal || 0)} kcal</div></div>`).join("") : `<p class="small">Brak planu.</p>`;
    document.getElementById("days").innerHTML = `
      <div class="card"><h2>Moje posiłki${shift}</h2>${mine}${ju.length ? `<p class="small" style="margin:10px 0 0">Zjedzone ≈ ${Math.round(ate)} z ≈ ${Math.round(sum)} kcal (orientacyjnie)</p>` : ""}</div>
      <div class="card"><h2>Janek</h2>${his}</div>`;
    document.querySelectorAll("#days .check").forEach((b) => (b.onclick = () => {
      const on = !eaten[b.dataset.slot];
      F.setDoc(H("days", id), { julkaEaten: { [b.dataset.slot]: on }, julkaEatenAt: Date.now() }, { merge: true });
    }));
  }, onErr));
}

function viewZakupy() {
  shell("Zakupy", "Wspólna lista: odhaczenie widzi też Janek.", `
    <div class="card"><div class="addrow"><input id="add" type="text" placeholder="Dopisz (np. papier, mleko)"><button class="btn" id="addb">+</button></div></div>
    <div id="list"><div class="card small">Ładowanie…</div></div>`);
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
  return `<svg class="chart" viewBox="0 0 300 120" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="var(--diet)" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
}
const avg7 = (ws) => { if (!ws.length) return null; const last = ws[ws.length - 1].t; const w = ws.filter((x) => x.t > last - 7 * 864e5); return w.reduce((a, x) => a + x.v, 0) / w.length; };

function viewPostepy() {
  shell("Postępy", "", `<div id="janek"><div class="card small">Ładowanie…</div></div><div id="mine"></div><div id="silaSet"></div><div id="julka"></div>`);
  unsubs.push(F.onSnapshot(H("progress", "janek"), (s) => {
    const p = s.data();
    document.getElementById("janek").innerHTML = `<div class="card"><h2>Janek</h2>${p ? `
      ${p.change != null ? `<div class="big ${p.change < 0 ? "good" : ""}">${sign(p.change)} kg</div><p class="small">od startu, średnia 7 dni ${p.avg7 != null ? fmt1(p.avg7) + " kg" : ""}</p>` : ""}
      ${(p.lines || []).map((l) => `<div class="row"><div class="grow">${esc(l)}</div></div>`).join("")}` : `<p class="small">Janek jeszcze nie zsynchronizował apki.</p>`}</div>`;
  }, onErr));
  const settings = F.doc(db, "users", user.uid, "settings", "main");
  let share = false, ws = [];
  const draw = () => {
    const a = avg7(ws), first = ws[0]?.v;
    document.getElementById("mine").innerHTML = `<div class="card"><h2>Moja waga · tylko dla mnie</h2>
      ${a != null ? `<div class="big">${fmt1(a)} kg</div><p class="small">średnia 7 dni${first != null && ws.length > 1 ? ` · ${sign(a - first)} kg od pierwszego wpisu` : ""}</p>` : `<p class="small">Wpisz wagę rano, na czczo. Nikt jej nie widzi, dopóki sama nie włączysz.</p>`}
      ${chart(ws)}
      <div class="addrow" style="margin-top:10px"><input id="kg" type="number" inputmode="decimal" step="0.1" placeholder="Waga dziś (kg)"><button class="btn" id="kgb">Zapisz</button></div>
      <div class="toggle" style="margin-top:14px"><div><div>Pokaż Jankowi</div><div class="small">Tylko średnią i zmianę, bez pojedynczych ważeń.</div></div><button class="sw ${share ? "on" : ""}" id="share" aria-label="Pokaż Jankowi"></button></div>
    </div>`;
    document.getElementById("kgb").onclick = async () => {
      const v = parseFloat(String(document.getElementById("kg").value).replace(",", "."));
      if (!(v >= 30 && v <= 250)) return;
      await F.setDoc(F.doc(db, "users", user.uid, "weights", iso(new Date())), { kg: v, at: Date.now() });
    };
    document.getElementById("share").onclick = async () => {
      share = !share;
      await F.setDoc(settings, { shareWeight: share }, { merge: true });
      if (!share) await F.setDoc(H("progress", "julka"), { avg7: F.deleteField(), change: F.deleteField() }, { merge: true }).catch(() => {});
      publish();
    };
  };
  const publish = () => {
    if (!share || !ws.length) return;
    const a = avg7(ws);
    F.setDoc(H("progress", "julka"), { avg7: Math.round(a * 10) / 10, change: Math.round((a - ws[0].v) * 10) / 10, updated: Date.now() }, { merge: true });
  };
  unsubs.push(F.onSnapshot(settings, (s) => { share = !!s.data()?.shareWeight; draw(); drawSila(s.data() || {}); }, onErr));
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
      await silaPublish(st?.data()?.dates || [], on);
    };
  };
  unsubs.push(F.onSnapshot(F.query(F.collection(db, "users", user.uid, "weights"), F.orderBy(F.documentId()), F.limitToLast(120)), (s) => {
    ws = s.docs.map((d) => ({ t: new Date(d.id + "T12:00:00").getTime(), v: d.data().kg })).filter((x) => x.v);
    draw(); publish();
  }, onErr));
}

function onErr(e) {
  console.warn(e);
  if (e?.code === "permission-denied") { app$.insertAdjacentHTML("beforeend", `<div class="card err">Brak dostępu do domu. Wyloguj się i dołącz jeszcze raz.</div>`); }
}

let myName = "Julka";
function render() {
  clearSubs();
  localStorage.setItem("tab", tab);
  nav$.classList.remove("hidden");
  nav$.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  ({ dzis: viewDzis, zakupy: viewZakupy, pakt: viewPakt, postepy: viewPostepy }[tab] || viewDzis)();
  if (tab === "postepy") app$.insertAdjacentHTML("beforeend", `<button class="link" id="out">Wyloguj (${esc(user.email)})</button>`) || (document.getElementById("out").onclick = () => A.signOut(auth));
}
nav$.querySelectorAll("button").forEach((b) => (b.onclick = () => { tab = b.dataset.tab; render(); }));

async function main() {
  if (!home) home = await loadHome();
  if (!home) return joinView();
  const s = await F.getDoc(F.doc(db, "users", user.uid, "settings", "main")).catch(() => null);
  myName = s?.data()?.name || "Julka";
  render();
}

A.onAuthStateChanged(auth, (u) => {
  clearSubs(); user = u; home = null;
  if (!u) return loginView();
  main().catch((e) => loginView("Nie wyszło: " + (e?.message || e)));
});
