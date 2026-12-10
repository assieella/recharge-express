// Espace cabine
let token = store.get("cabineToken");
let feed = null, offset = 0, known = new Set(), firstLoad = true, pollTimer = null, tickTimer = null;
const STATUT_CABINE = { effectuee: "Attente du client", terminee: "Terminée", a_verifier: "À vérifier" };

function showScreen(id) { $$(".screen").forEach((s) => s.classList.toggle("active", s.id === id)); }

// ---------------------------------------------------------------- connexion
$("#lPhone").addEventListener("input", (e) => { e.target.value = fmtPhone(ciDigits(e.target.value)); });
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#loginErr"); err.hidden = true;
  try {
    const r = await api("/api/cabine/login", { method: "POST", body: { phone: ciDigits($("#lPhone").value), pin: $("#lPin").value } });
    token = r.token; store.set("cabineToken", token);
    $("#lPin").value = "";
    start();
  } catch (x) { err.textContent = x.message; err.hidden = false; }
});
function logout() {
  token = null; store.del("cabineToken");
  clearInterval(pollTimer); clearInterval(tickTimer);
  showScreen("s-login");
}
$("#logoutBtn").addEventListener("click", logout);

async function call(path, opts = {}) {
  try { return await api(path, { ...opts, token }); }
  catch (e) { if (e.status === 401 || e.status === 403) { logout(); toast(e.message); } throw e; }
}

// ---------------------------------------------------------------- onglets
$$(".navtabs button").forEach((b) => b.addEventListener("click", () => {
  $$(".navtabs button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  $("#t-orders").hidden = b.dataset.tab !== "t-orders";
  $("#t-gains").hidden = b.dataset.tab !== "t-gains";
  if (b.dataset.tab === "t-gains") loadGains();
}));

// ---------------------------------------------------------------- disponibilité et alertes
$("#availSwitch").addEventListener("click", async () => {
  alerte.unlock(); $("#soundBtn").hidden = true;
  const next = !(feed && feed.cabine.available);
  try { await call("/api/cabine/available", { method: "POST", body: { available: next } }); await poll(); }
  catch (e) { toast(e.message); }
});
$("#soundBtn").addEventListener("click", () => { alerte.unlock(); alerte.ring(); $("#soundBtn").hidden = true; });

// ---------------------------------------------------------------- commandes
async function poll() {
  try {
    feed = await call("/api/cabine/feed");
    offset = new Date(feed.serverTime).getTime() - Date.now();
    render();
  } catch (e) {}
}

function render() {
  const f = feed;
  // Conditions à accepter avant de recevoir des commandes
  const needCgu = !f.cabine.cguOk;
  $("#t-cgu").hidden = !needCgu;
  $(".navtabs").hidden = needCgu;
  if (needCgu) { $("#t-orders").hidden = true; $("#t-gains").hidden = true; $("#who").textContent = f.cabine.name; return; }
  else if ($("#t-orders").hidden && $("#t-gains").hidden) $("#t-orders").hidden = false;
  $("#who").textContent = f.cabine.name;
  const sw = $("#availSwitch");
  sw.setAttribute("aria-checked", String(f.cabine.available));
  $("#availText").textContent = f.cabine.available ? "Je suis disponible" : "Je ne suis pas disponible";

  // Commande en cours
  const cur = f.current, box = $("#currentBox");
  if (!cur) { box.innerHTML = ""; box.dataset.id = ""; }
  else if (box.dataset.id !== String(cur.id) || box.dataset.incident !== String(cur.incident)) {
    box.dataset.id = cur.id; box.dataset.incident = cur.incident;
    const late = cur.status === "a_verifier";
    box.innerHTML = `
      <div class="card ${late ? "alert" : "hot"}">
        <div class="card-head"><span class="op-tag ${cur.operator}">${OP_NAMES[cur.operator]}</span><b>n° ${cur.numero}</b><span class="timer" id="timer"></span></div>
        ${late ? `<p class="notice" style="margin:0;border-color:var(--blaze)">Délai dépassé. Si tu as déjà rechargé, entre la référence et valide. Sinon, ne recharge plus : l'administration va vérifier.</p>` : ""}
        ${cur.kind === "credit"
          ? `<p class="meta">Envoie ce crédit</p><div class="big-amount">${fcfa(cur.amount)}</div>`
          : `<p class="meta">${cur.kind === "autre" ? "Offre demandée par le client" : "Active ce forfait"}</p>
             <div class="big-amount" style="font-size:1.5rem;line-height:1.2">${esc(cur.label)}</div>
             <p class="meta">Prix : <b>${fcfa(cur.amount)}</b>${cur.kind === "autre" ? " · si le prix ne correspond pas, appelle l'administration avant de recharger" : ""}</p>`}
        <p class="meta">au numéro</p>
        <div class="card-head"><span class="big-phone">${fmtPhone(cur.phone)}</span><button class="copy" id="copyPhone">Copier</button></div>
        <div class="field">
          <label for="refInput">Référence de la transaction</label>
          <input type="text" id="refInput" maxlength="80" placeholder="Copiée du SMS de l'opérateur" autocomplete="off">
        </div>
        <button class="cta" id="doneBtn" style="background:#1C8C4E">Recharge faite</button>
      </div>`;
    $("#copyPhone").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(cur.phone); toast("Numéro copié"); } catch (e) { toast(cur.phone); }
    });
    $("#doneBtn").addEventListener("click", async () => {
      const btn = $("#doneBtn"); btn.disabled = true;
      try {
        await call(`/api/cabine/orders/${cur.id}/done`, { method: "POST", body: { reference: $("#refInput").value } });
        toast("Merci ! Le client va confirmer la réception.");
        await poll();
      } catch (e) { toast(e.message); }
      finally { btn.disabled = false; }
    });
  }
  tick();

  // Nouvelles commandes
  const list = $("#availList");
  const sig = [f.cabine.available, !!cur, ...f.available.map((o) => o.id)].join(",");
  const redraw = list.dataset.sig !== sig; // on ne redessine que si la liste a changé
  list.dataset.sig = sig;
  if (!redraw) { /* rien */ }
  else if (!f.cabine.available) {
    list.innerHTML = `<p class="empty">Passe en « disponible » pour voir les commandes.</p>`;
  } else if (!f.available.length) {
    list.innerHTML = `<p class="empty">Aucune commande pour le moment. Garde cette page ouverte.</p>`;
  } else {
    list.innerHTML = f.available.map((o) => `
      <div class="card">
        <div class="card-head"><span class="op-tag ${o.operator}">${OP_NAMES[o.operator]}</span><b>n° ${o.numero}</b></div>
        ${o.kind === "credit" ? "" : `<span class="op-label">${esc(o.label)}</span>`}
        <div class="card-head"><span class="big-amount">${fcfa(o.amount)}</span>
          <button class="btn go" data-accept="${o.id}" ${cur ? "disabled" : ""}>Accepter</button></div>
      </div>`).join("");
    $$("[data-accept]", list).forEach((b) => b.addEventListener("click", () => accept(b)));
  }
  const fresh = f.available.filter((o) => !known.has(o.id));
  f.available.forEach((o) => known.add(o.id));
  if (fresh.length && !firstLoad) alerte.ring("Nouvelle commande", `${OP_NAMES[fresh[0].operator]} · ${fcfa(fresh[0].amount)}`);
  firstLoad = false;

  // En attente du client
  $("#waitingBox").hidden = !f.waiting.length;
  $("#waitingList").innerHTML = f.waiting.map((o) => `
    <div class="card"><div class="card-head"><span class="op-tag ${o.operator}">${OP_NAMES[o.operator]}</span><b>n° ${o.numero}</b><span>${o.kind === "credit" ? "" : esc(o.label) + " · "}${fcfa(o.amount)}</span></div>
    <p class="meta">Recharge faite à ${heure(o.doneAt)}. Le client doit confirmer.</p></div>`).join("");
}

async function accept(btn) {
  alerte.unlock(); $("#soundBtn").hidden = true;
  btn.disabled = true;
  try {
    await call(`/api/cabine/orders/${btn.dataset.accept}/accept`, { method: "POST" });
    window.scrollTo(0, 0);
  } catch (e) { toast(e.message); }
  await poll();
}

function tick() {
  const t = $("#timer"), cur = feed && feed.current;
  if (!t || !cur) return;
  const left = Math.round((new Date(cur.deadline).getTime() - (Date.now() + offset)) / 1000);
  if (cur.status === "a_verifier" || left <= 0) { t.textContent = "Délai dépassé"; t.classList.add("late"); return; }
  t.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  t.classList.toggle("late", left <= 30);
}

// ---------------------------------------------------------------- gains
async function loadGains() {
  try {
    const g = await call("/api/cabine/gains");
    $("#gainTiles").innerHTML = [
      ["Aujourd'hui", `${g.terminees_jour} cmd · ${fcfa(g.du_jour)}`, false],
      ["Total dû par TAPA", fcfa(g.du), false],
      ["Déjà réglé", fcfa(g.regle), false],
      ["Reste à recevoir", fcfa(g.reste), true],
      ["En attente du client", fcfa(g.en_attente), false],
      ["Commandes terminées", String(g.terminees), false],
      ["Commandes non honorées", `${g.nonHonorees} / ${g.seuilNonHonorees}`, g.nonHonorees >= Math.ceil(g.seuilNonHonorees * .7)]
    ].map(([l, v, key]) => `<div class="tile ${key ? "key" : ""}"><span>${l}</span><b>${v}</b></div>`).join("");
    $("#regList").innerHTML = g.reglements.length
      ? g.reglements.map((r) => `<div class="row-line"><span>${heure(r.created_at)} · ${esc(r.method || "")} ${esc(r.reference || "")}</span><b>${fcfa(r.amount)}</b></div>`).join("")
      : `<p class="meta">Aucun règlement pour le moment.</p>`;
    $("#histList").innerHTML = g.recent.length
      ? g.recent.map((o) => `<div class="row-line"><span>n° ${o.numero} · ${OP_NAMES[o.operator]} · ${o.kind === "credit" ? "Crédit" : esc(o.label)} · ${STATUT_CABINE[o.status] || o.status}</span><b>${fcfa(o.du)}</b></div>`).join("")
      : `<p class="meta">Aucune commande pour le moment.</p>`;
  } catch (e) { toast(e.message); }
}

$("#cguBtn").addEventListener("click", async () => {
  if (!$("#cguCheck").checked) { toast("Cochez la case pour accepter les conditions."); return; }
  try { await call("/api/cabine/cgu", { method: "POST", body: { accept: true } }); toast("Merci ! Vous pouvez recevoir des commandes."); await poll(); }
  catch (e) { toast(e.message); }
});

// ---------------------------------------------------------------- démarrage
function start() {
  showScreen("s-main");
  firstLoad = true; known = new Set();
  poll();
  clearInterval(pollTimer); clearInterval(tickTimer);
  pollTimer = setInterval(poll, 3000);
  tickTimer = setInterval(tick, 1000);
}
if (token) start();
