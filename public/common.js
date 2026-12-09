// Outils partagés par les trois espaces
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const fcfa = (n) => Number(n || 0).toLocaleString("fr-FR").replace(/ | /g, " ") + " FCFA";
const digits = (s) => String(s || "").replace(/\D/g, "");
const fmtPhone = (d) => String(d || "").replace(/(\d{2})(?=\d)/g, "$1 ").trim();
const intl = (d) => "+225 " + fmtPhone(d);
const pad = (n) => String(n).padStart(5, "0");
const OP_NAMES = { orange: "Orange", mtn: "MTN", moov: "Moov" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const heure = (d) => d ? new Date(d).toLocaleString("fr-FR", { timeZone: "Africa/Abidjan", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }) : "";
const depuis = (d, now = Date.now()) => {
  if (!d) return "";
  const s = Math.max(0, Math.round((now - new Date(d).getTime()) / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
};

function ciDigits(raw) {
  let d = digits(raw);
  if (d.startsWith("00225")) d = d.slice(5);
  else if (d.startsWith("225") && d.length > 10) d = d.slice(3);
  return d.slice(0, 10);
}
const ciValide = (d) => /^(01|05|07)\d{8}$/.test(d);

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

async function api(path, { method = "GET", body, token } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch (e) {
    throw Object.assign(new Error("Connexion impossible. Vérifiez votre internet."), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Erreur."), { status: res.status });
  return data;
}

let toastTimer;
function toast(msg) {
  let t = $(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}

// Bouton en deux temps : 1er clic arme, 2e clic confirme
function twoStep(btn, label, run) {
  btn.addEventListener("click", async () => {
    if (!btn.classList.contains("armed")) {
      btn.dataset.label = btn.textContent;
      btn.textContent = label;
      btn.classList.add("armed");
      setTimeout(() => { if (btn.isConnected && btn.classList.contains("armed")) { btn.classList.remove("armed"); btn.textContent = btn.dataset.label; } }, 4000);
      return;
    }
    btn.disabled = true;
    try { await run(); } finally { btn.disabled = false; }
  });
}

// Alerte sonore (déverrouillée par un premier toucher de l'utilisateur)
const alerte = {
  ctx: null,
  unlock() {
    try {
      this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx.state === "suspended") this.ctx.resume();
    } catch (e) {}
    if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
  },
  ring(title, body) {
    if (this.ctx) {
      const t0 = this.ctx.currentTime;
      [0, 0.22, 0.44].forEach((d, i) => {
        const o = this.ctx.createOscillator(), g = this.ctx.createGain();
        o.frequency.value = i === 2 ? 1175 : 880;
        g.gain.setValueAtTime(0.0001, t0 + d);
        g.gain.exponentialRampToValueAtTime(0.4, t0 + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.18);
        o.connect(g).connect(this.ctx.destination);
        o.start(t0 + d); o.stop(t0 + d + 0.2);
      });
    }
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    if (document.hidden && "Notification" in window && Notification.permission === "granted") {
      try { new Notification(title, { body }); } catch (e) {}
    }
  }
};

// Menu du site, le même sur toutes les pages
function siteMenu(active) {
  const links = [
    ["commander", "/", "Commander une recharge"],
    ["partenaire", "/devenir-cabine", "Devenir cabine partenaire"],
    ["cabine", "/cabine", "Espace cabine"],
    ["admin", "/admin", "Administration"]
  ];
  const nav = document.createElement("nav");
  nav.className = "sitebar";
  nav.setAttribute("aria-label", "Menu du site");
  nav.innerHTML = `
    <a class="brand" href="/">Recharge Express</a>
    <button class="menu-btn" type="button" aria-expanded="false" aria-controls="siteMenu">
      <span class="burger" aria-hidden="true"></span>Menu</button>
    <ul class="menu" id="siteMenu" hidden>
      ${links.map(([k, href, label]) =>
        `<li><a href="${href}"${k === active ? ' aria-current="page"' : ""}>${label}${k === "admin" ? ' <span aria-hidden="true">🔒</span>' : ""}</a></li>`).join("")}
    </ul>`;
  document.querySelector(".app").prepend(nav);
  const btn = nav.querySelector(".menu-btn"), menu = nav.querySelector(".menu");
  const set = (open) => { menu.hidden = !open; btn.setAttribute("aria-expanded", String(open)); };
  btn.addEventListener("click", (e) => { e.stopPropagation(); set(menu.hidden); });
  document.addEventListener("click", (e) => { if (!nav.contains(e.target)) set(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { set(false); btn.focus(); } });
}
