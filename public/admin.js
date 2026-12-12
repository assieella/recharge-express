// Espace administration
let token = store.get("adminToken");
let known = new Set(), firstLoad = true, pollTimer = null, offset = 0, delai = 120;

function showScreen(id) { $$(".screen").forEach((s) => s.classList.toggle("active", s.id === id)); }

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#loginErr"); err.hidden = true;
  try {
    const r = await api("/api/admin/login", { method: "POST", body: { password: $("#lPwd").value } });
    token = r.token; store.set("adminToken", token); $("#lPwd").value = "";
    start();
  } catch (x) { err.textContent = x.message; err.hidden = false; }
});
function logout() { token = null; store.del("adminToken"); clearInterval(pollTimer); showScreen("s-login"); }
async function call(path, opts = {}) {
  try { return await api(path, { ...opts, token }); }
  catch (e) { if (e.status === 401) { logout(); toast(e.message); } throw e; }
}

// ---------------------------------------------------------------- onglets
let tab = "t-orders";
$$("#s-main > .navtabs button").forEach((b) => b.addEventListener("click", () => {
  tab = b.dataset.tab;
  $$("#s-main > .navtabs button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  ["t-orders", "t-cabines", "t-settle", "t-summary"].forEach((t) => ($("#" + t).hidden = t !== tab));
  if (tab === "t-orders") loadOrders();
  if (tab === "t-cabines") loadCabines();
  if (tab === "t-settle") loadSettle();
  if (tab === "t-summary") loadSummary();
}));
$("#soundBtn").addEventListener("click", () => { alerte.unlock(); alerte.ring(); $("#soundBtn").hidden = true; });

// ---------------------------------------------------------------- commandes
function head(o) {
  return `<div class="card-head"><span class="op-tag ${o.operator}">${OP_NAMES[o.operator]}</span><b>n° ${o.numero}</b>
    <span class="status-pill ${o.status}">${esc(o.statusLabel)}</span></div>`;
}
function lineOrder(o) {
  const quoi = o.kind === "credit" ? `${fcfa(o.amount)} de crédit` : `<b>${esc(o.label)}</b> (${fcfa(o.amount)})`;
  return `<p class="meta">${quoi} pour <b>${fmtPhone(o.phone)}</b> · total payé ${fcfa(o.total)}</p>`;
}
function cabineLine(o) {
  return o.cabineName ? `<p class="meta">Cabine : <b>${esc(o.cabineName)}</b> (${fmtPhone(o.cabinePhone)})${o.reference ? ` · réf. <b>${esc(o.reference)}</b>` : ""}</p>` : "";
}
function payLine(o) {
  const via = o.paymentMethod === "orange" ? "Orange Money" : "Wave";
  return `<p class="meta">Payé par <b style="color:${o.paymentMethod === "orange" ? "#FF7900" : "#0A8FBF"}">${via}</b> depuis le <b>${fmtPhone(o.payerPhone || o.wavePhone || "") || "non précisé"}</b>${o.payRef ? ` · réf. <b class="ref">${esc(o.payRef)}</b>` : ""}</p>${o.hasReceipt ? `<button class="btn line" data-recu="${o.id}">📎 Voir le reçu</button>` : ""}`;
}
function autoLine(o) {
  if (!o.autoPaid || o.checkedAt) return "";
  return `<p class="auto-note">Envoyée automatiquement (client de confiance). Contrôle ce paiement dans ${o.paymentMethod === "orange" ? "Orange Money" : "Wave"}.</p>
    <div class="actions">${btn(o.id, "paiement_controle", "Paiement vu ✓", "go")}${btn(o.id, "faux_paiement", "Faux paiement : bloquer", "stop", "Confirmer : paiement introuvable")}</div>`;
}
function btn(id, action, label, cls = "", confirmLabel = "") {
  return `<button class="btn ${cls}" data-id="${id}" data-action="${action}" ${confirmLabel ? `data-confirm="${esc(confirmLabel)}"` : ""}>${label}</button>`;
}

function renderOrders(data) {
  const now = Date.now() + offset;
  const by = (s) => data.active.filter((o) => o.status === s);
  const pay = by("paiement_a_verifier"), inc = by("a_verifier"), unpaid = by("attente_paiement");
  const active = data.active.filter((o) => ["disponible", "attribuee", "effectuee"].includes(o.status));

  $("#gPay").innerHTML = pay.length ? pay.map((o) => `
    <div class="card hot">${head(o)}
      <div class="card-head"><span class="big-amount">${fcfa(o.total)}</span><span class="meta">il y a ${depuis(o.paidClaimedAt, now)}</span></div>
      ${payLine(o)}
      ${lineOrder(o)}
      <div class="actions">${btn(o.id, "paiement_recu", "Paiement reçu", "go")}${btn(o.id, "faux_paiement", "Faux paiement : bloquer", "stop", "Confirmer : paiement introuvable")}${btn(o.id, "annuler", "Annuler", "line", "Confirmer l'annulation")}</div>
    </div>`).join("") : `<p class="empty">Aucun paiement à vérifier.</p>`;

  $("#gIncident").innerHTML = inc.length ? inc.map((o) => {
    const delaiDepasse = o.incident === "delai";
    const msg = delaiDepasse
      ? `La cabine n'a pas validé dans le délai. Appelez-la avant toute action.`
      : `Le client dit ne pas avoir reçu sa recharge.`;
    const acts = delaiDepasse
      ? btn(o.id, "recharge_faite", "La cabine a rechargé", "go") +
        btn(o.id, "remettre_disponible", "Pas rechargé : redonner aux cabines", "line", "Confirmer : la recharge n'a pas été faite")
      : btn(o.id, "terminer", "Recharge bien reçue", "go", "Confirmer : recharge vérifiée") +
        btn(o.id, "remettre_disponible", "Pas reçue : redonner aux cabines", "line", "Confirmer : la recharge n'a pas été faite");
    return `<div class="card alert">${head(o)}<p class="err">${msg}</p>${lineOrder(o)}${cabineLine(o)}
      <p class="meta">Client : ${o.paymentMethod === "orange" ? "Orange Money" : "Wave"} ${o.wavePhone ? fmtPhone(o.wavePhone) : "non précisé"}</p>
      <div class="actions">${acts}${btn(o.id, "annuler", "Annuler et rembourser", "stop", "Confirmer l'annulation")}</div></div>`;
  }).join("") : `<p class="empty">Aucun incident.</p>`;

  $("#gActive").innerHTML = active.length ? active.map((o) => {
    let info = "", acts = "";
    if (o.status === "disponible") {
      info = `<p class="meta">En attente d'une cabine depuis ${depuis(o.paidAt, now)}</p>`;
      acts = btn(o.id, "annuler", "Annuler", "stop", "Confirmer l'annulation");
    } else if (o.status === "attribuee") {
      const left = Math.max(0, Math.round((new Date(o.acceptedAt).getTime() + delai * 1000 - now) / 1000));
      info = cabineLine(o) + `<p class="meta">Temps restant : ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}</p>`;
    } else {
      info = cabineLine(o) + `<p class="meta">Attente du client depuis ${depuis(o.doneAt, now)}</p>`;
      acts = btn(o.id, "terminer", "Terminer pour le client", "line", "Confirmer : terminer");
    }
    return `<div class="card${o.autoPaid && !o.checkedAt ? " auto" : ""}">${head(o)}${lineOrder(o)}${o.autoPaid ? payLine(o) : ""}${info}${acts ? `<div class="actions">${acts}</div>` : ""}${autoLine(o)}</div>`;
  }).join("") : `<p class="empty">Rien en cours.</p>`;

  $("#unpaidCount").textContent = unpaid.length ? `(${unpaid.length})` : "";
  $("#gUnpaid").innerHTML = unpaid.length ? unpaid.map((o) => `
    <div class="card">${head(o)}${lineOrder(o)}<p class="meta">Créée à ${heure(o.createdAt)} · paiement depuis ${o.wavePhone ? fmtPhone(o.wavePhone) : "non précisé"}</p>
      <div class="actions">${btn(o.id, "paiement_recu", "Paiement reçu", "go")}${btn(o.id, "annuler", "Annuler", "stop", "Confirmer l'annulation")}</div></div>`).join("")
    : `<p class="meta">Aucune.</p>`;

  $("#gRecent").innerHTML = data.recent.length ? data.recent.map((o) => `
    <div class="row-line"><span>n° ${o.numero} · ${OP_NAMES[o.operator]} · ${o.kind === "credit" ? "Crédit" : esc(o.label)} · ${fmtPhone(o.phone)} · <span class="status-pill ${o.status}">${esc(o.statusLabel)}${o.status === "annulee" && o.incident === "expiree" ? " (non payée)" : o.status === "annulee" && o.incident === "client" ? " (par le client)" : ""}</span>${o.cabineName ? " · " + esc(o.cabineName) : ""}
      ${o.status === "annulee" && ["expiree", "client"].includes(o.incident) ? btn(o.id, "paiement_recu", "Paiement reçu quand même", "line", "Confirmer : paiement vérifié dans Wave") : ""}${o.incident === "faux_paiement" ? " · <b style=\"color:var(--blaze)\">faux paiement</b>" : ""}</span><b>${fcfa(o.total)}</b></div>${o.autoPaid && !o.checkedAt && o.status !== "annulee" ? `<div class="card auto" style="margin:.3rem 0 .8rem">${payLine(o)}${autoLine(o)}</div>` : ""}`).join("")
    : `<p class="meta">Aucune pour le moment.</p>`;

  $$("[data-recu]").forEach((b) => b.addEventListener("click", () => voirRecu(b.dataset.recu)));
  $$("[data-action]").forEach((b) => {
    const run = () => act(b.dataset.id, b.dataset.action);
    if (b.dataset.confirm) twoStep(b, b.dataset.confirm, run);
    else b.addEventListener("click", async () => { b.disabled = true; await run(); });
  });

  const todo = pay.length + inc.length;
  $("#todoCount").textContent = todo; $("#todoCount").hidden = !todo;
  const fresh = [...pay, ...inc].filter((o) => !known.has(o.id + o.status));
  [...pay, ...inc].forEach((o) => known.add(o.id + o.status));
  if (fresh.length && !firstLoad) alerte.ring("Allô Cabine", fresh[0].status === "a_verifier" ? "Incident à vérifier" : "Paiement à vérifier");
  firstLoad = false;
}

async function voirRecu(id) {
  try {
    const r = await fetch(`/api/admin/orders/${id}/receipt`, { headers: { Authorization: "Bearer " + token } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Capture introuvable.");
    const url = URL.createObjectURL(await r.blob());
    const box = document.createElement("div");
    box.className = "lightbox";
    box.innerHTML = `<div><img src="${url}" alt="Reçu de la commande n° ${id}"><button class="btn">Fermer</button></div>`;
    const close = () => { URL.revokeObjectURL(url); box.remove(); };
    box.addEventListener("click", (e) => { if (e.target === box || e.target.tagName === "BUTTON") close(); });
    document.body.appendChild(box);
  } catch (x) { toast(x.message); }
}
async function act(id, action) {
  try {
    const r = await call(`/api/admin/orders/${id}/action`, { method: "POST", body: { action } });
    toast(action === "faux_paiement"
      ? (r.dejaRechargee ? "Numéros bloqués. Attention : la recharge était déjà prise par une cabine." : "Commande annulée et numéros bloqués.")
      : "C'est fait.");
    if (action === "faux_paiement") loadBlocked();
  }
  catch (e) { toast(e.message); }
  loadOrders();
}

let serviceOuvert = null, autoInit = false;
function renderService(st) {
  if (!autoInit || !$("#autoForm").contains(document.activeElement)) {
    $("#autoOn").checked = st.autoLiberation; $("#autoMax").value = st.plafondAuto; autoInit = true;
  }
  $("#autoNote").textContent = st.autoLiberation
    ? `Actif : un client qui a déjà eu un paiement vérifié par toi part directement aux cabines, jusqu'à ${st.plafondAuto.toLocaleString("fr-FR")} F et ${st.autoParJour} commandes par jour. Les autres attendent ta validation.`
    : "Désactivé : tous les paiements attendent ta validation.";
  serviceOuvert = st.commandesOuvertes;
  $("#serviceState").textContent = st.commandesOuvertes ? "Ouvertes" : "Fermées";
  $("#serviceState").className = "status-pill " + (st.commandesOuvertes ? "terminee" : "annulee");
  $("#serviceNote").textContent = st.commandesOuvertes
    ? "Les clients peuvent passer commande."
    : "Les clients voient « Service bientôt disponible » et ne peuvent pas commander.";
  if (!$("#serviceBtn").disabled) $("#serviceBtn").textContent = st.commandesOuvertes ? "Fermer les commandes" : "Ouvrir les commandes";
  $("#waNote").textContent = st.notifWhatsApp
    ? "Notification WhatsApp activée : vous recevez un message à chaque inscription de cabine."
    : "Notification WhatsApp non configurée (variables CALLMEBOT_PHONE et CALLMEBOT_APIKEY dans Railway).";
}
$("#serviceBtn").addEventListener("click", async () => {
  const b = $("#serviceBtn"), ouvrir = !serviceOuvert;
  const ok = window.confirm(ouvrir
    ? "Ouvrir les commandes ?\n\nLes clients pourront commander tout de suite. Vérifiez qu'au moins une cabine est disponible."
    : "Fermer les commandes ?\n\nLes clients verront « Service bientôt disponible ».");
  if (!ok) return;
  b.disabled = true; b.textContent = "Un instant…";
  try {
    const r = await call("/api/admin/settings", { method: "POST", body: { commandesOuvertes: ouvrir } });
    toast(r.commandesOuvertes ? "Commandes ouvertes ✅" : "Commandes fermées.");
  } catch (e) {
    $("#serviceNote").textContent = "Erreur : " + e.message; toast(e.message);
  } finally { b.disabled = false; }
  loadOrders();
});
$("#autoForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await call("/api/admin/settings", { method: "POST", body: { autoLiberation: $("#autoOn").checked, plafondAuto: $("#autoMax").value } });
    toast("Réglage enregistré."); $("#autoOn").blur(); $("#autoMax").blur();
  } catch (x) { toast(x.message); }
  loadOrders();
});
async function loadBlocked() {
  try {
    const list = await call("/api/admin/blocked");
    $("#blockCount").textContent = list.length ? `(${list.length})` : "";
    $("#blockList").innerHTML = list.length ? list.map((b) => `<div class="row-line"><span><b>${fmtPhone(b.phone)}</b> · ${esc(b.reason || "")}${b.order_id ? ` · commande n° ${b.order_id}` : ""} · ${heure(b.created_at)}</span>
      <button class="btn line" data-unblock="${esc(b.phone)}">Débloquer</button></div>`).join("") : `<p class="meta">Aucun numéro bloqué.</p>`;
    $$("[data-unblock]").forEach((b) => twoStep(b, "Confirmer", async () => {
      try { await call(`/api/admin/blocked/${b.dataset.unblock}`, { method: "DELETE" }); toast("Numéro débloqué."); loadBlocked(); } catch (x) { toast(x.message); }
    }));
  } catch (x) {}
}
$("#waTestBtn").addEventListener("click", async () => {
  try { await call("/api/admin/test-whatsapp", { method: "POST" }); toast("Message envoyé, regardez WhatsApp."); }
  catch (e) { toast(e.message); }
});

let lastSig = "", lastPending = 0;
async function loadOrders() {
  try {
    const [data, st] = await Promise.all([call("/api/admin/orders"), call("/api/admin/status")]);
    offset = new Date(data.serverTime).getTime() - Date.now();
    delai = st.delai;
    $("#who").textContent = `${st.cabinesEnLigne} cabine(s) en ligne`;
    $("#dbWarn").hidden = st.persistent;
    renderService(st);
    if (firstLoad) loadBlocked();
    $("#pendCount").textContent = st.cabinesEnAttente; $("#pendCount").hidden = !st.cabinesEnAttente;
    if (st.cabinesEnAttente > lastPending && !firstLoad) alerte.ring("Allô Cabine", "Nouvelle cabine à valider");
    lastPending = st.cabinesEnAttente;
    // On ne redessine pas pendant qu'un bouton attend sa confirmation
    if ($(".btn.armed")) return;
    const sig = JSON.stringify([...data.active, ...data.recent].map((o) => [o.id, o.status, o.incident, o.checkedAt]));
    if (sig !== lastSig || data.active.some((o) => ["disponible", "attribuee", "effectuee", "paiement_a_verifier"].includes(o.status))) {
      lastSig = sig;
      renderOrders(data);
    }
  } catch (e) {}
}

// ---------------------------------------------------------------- cabines
$("#cPhone").addEventListener("input", (e) => { e.target.value = fmtPhone(ciDigits(e.target.value)); });
$("#cabLink").textContent = location.origin + "/cabine";
$("#joinLink").textContent = location.origin + "/devenir-cabine";
$("#cabForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#cabErr"); err.hidden = true;
  try {
    await call("/api/admin/cabines", { method: "POST", body: {
      name: $("#cName").value, phone: ciDigits($("#cPhone").value), pin: $("#cPin").value,
      operators: $$("input[name=cOps]:checked").map((x) => x.value)
    } });
    toast("Cabine ajoutée.");
    $("#cName").value = ""; $("#cPhone").value = ""; $("#cPin").value = "";
    loadCabines();
  } catch (x) { err.textContent = x.message; err.hidden = false; }
});

const editBlock = (c) => `
        <form class="edit" data-edit hidden>
          <label>Nom de la cabine<input name="name" value="${esc(c.name)}" maxlength="60" required></label>
          <label>Gérant<input name="gerant" value="${esc(c.gerant || "")}" maxlength="60"></label>
          <label>Commune<input name="commune" value="${esc(c.commune || "")}" maxlength="60"></label>
          <label>Téléphone de la cabine<input name="phone" value="${fmtPhone(c.phone)}" inputmode="tel" required></label>
          <label>Numéro Wave (paiements)<input name="wave_phone" value="${fmtPhone(c.wave_phone || c.phone)}" inputmode="tel"></label>
          <div class="actions"><button class="btn go" type="submit">Enregistrer</button><button class="btn line" type="button" data-cancel>Annuler</button></div>
        </form>`;
const editButtons = `<button class="btn line" data-editbtn>Modifier</button><button class="btn stop" data-del>Supprimer</button>`;
function wireEdit(card, id) {
  const form = $("[data-edit]", card);
  $("[data-editbtn]", card).addEventListener("click", () => { form.hidden = !form.hidden; if (!form.hidden) form.querySelector("input").focus(); });
  $("[data-cancel]", card).addEventListener("click", () => { form.hidden = true; });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    fd.phone = ciDigits(fd.phone); fd.wave_phone = ciDigits(fd.wave_phone);
    try { await call(`/api/admin/cabines/${id}`, { method: "PATCH", body: { infos: fd } }); toast("Cabine modifiée."); loadCabines(); }
    catch (x) { toast(x.message); }
  });
  twoStep($("[data-del]", card), "Confirmer la suppression", async () => {
    try { await call(`/api/admin/cabines/${id}`, { method: "DELETE" }); toast("Cabine supprimée."); loadCabines(); }
    catch (x) { toast(x.message); }
  });
}

async function loadCabines() {
  try {
    const data = await call("/api/admin/cabines");
    const list = data.cabines, seuil = data.seuilNonHonorees;
    const pend = list.filter((c) => c.pending);
    $("#pendCount").textContent = pend.length; $("#pendCount").hidden = !pend.length;
    const pendHtml = pend.map((c) => `
      <div class="card hot" data-pend="${c.id}">
        <div class="card-head"><b>${esc(c.name)}</b><span class="status-pill paiement_a_verifier">Inscription à valider</span></div>
        <p class="meta">Gérant : <b>${esc(c.gerant || "")}</b> · ${esc(c.commune || "")}</p>
        <p class="meta">Téléphone : <b>${fmtPhone(c.phone)}</b> · Wave : <b>${fmtPhone(c.wave_phone || c.phone)}</b></p>
        <p class="meta">Opérateurs : ${c.operators.split(",").map((k) => OP_NAMES[k]).join(", ")} · inscrite le ${heure(c.created_at)}</p>
        ${c.reunion ? `<p class="meta">Réunion en ligne : de préférence le <b>${{ matin: "matin", "apres-midi": "après-midi", soir: "soir" }[c.reunion]}</b></p>` : ""}
        <div class="actions">
          <a class="btn line" href="tel:+225${c.phone}">Appeler</a>
          <button class="btn go" data-decide="valider">Valider</button>
          <button class="btn stop" data-decide="refuser">Refuser</button>
          <button class="btn line" data-editbtn>Modifier</button>
        </div>${editBlock(c)}</div>`).join("");
    const actives = list.filter((c) => !c.pending);
    $("#cabList").innerHTML = pendHtml + (actives.length ? actives.map((c) => {
      const ops = c.operators.split(",");
      return `<div class="card" data-cab="${c.id}">
        <div class="card-head"><b>${esc(c.name)}</b>
          <span class="status-pill ${c.active ? (c.en_ligne ? "terminee" : "annulee") : "a_verifier"}">${c.active ? (c.en_ligne ? "En ligne" : "Hors ligne") : "Désactivée"}</span></div>
        <p class="meta">${fmtPhone(c.phone)}${c.commune ? " · " + esc(c.commune) : ""}${c.gerant ? " · " + esc(c.gerant) : ""} · vue à ${c.last_seen_at ? heure(c.last_seen_at) : "jamais"}</p>
        <p class="meta">Non honorées : <b style="color:${c.non_honorees >= Math.ceil(seuil * .7) ? "var(--blaze)" : "inherit"}">${c.non_honorees} / ${seuil}</b>${!c.active && c.non_honorees >= seuil ? " · retirée automatiquement" : ""} · ${c.cgu_version === data.cguVersion ? `conditions acceptées le ${heure(c.cgu_accepted_at)}` : "<b>conditions pas encore acceptées</b>"}</p>
        <div class="checks">${Object.keys(OP_NAMES).map((k) =>
          `<label><input type="checkbox" data-op="${k}" ${ops.includes(k) ? "checked" : ""}> ${OP_NAMES[k]}</label>`).join("")}</div>
        <div class="actions">
          <button class="btn line" data-toggle>${c.active ? "Désactiver" : "Réactiver"}</button>
          <input type="text" inputmode="numeric" maxlength="6" placeholder="Nouveau code" data-pin style="max-width:9rem;padding:.5rem .8rem">
          <button class="btn line" data-setpin>Changer le code</button>
        </div>
        <div class="actions">${editButtons}</div>${editBlock(c)}</div>`;
    }).join("") : `<p class="empty">Aucune cabine. Commencez par créer la vôtre.</p>`);
    $$("[data-pend]").forEach((card) => $$("[data-decide]", card).forEach((b) => {
      const run = async () => {
        try {
          await call(`/api/admin/cabines/${card.dataset.pend}`, { method: "PATCH", body: { decision: b.dataset.decide } });
          toast(b.dataset.decide === "valider" ? "Cabine validée. Elle peut se connecter." : "Inscription refusée.");
          loadCabines();
        } catch (e) { toast(e.message); }
      };
      if (b.dataset.decide === "refuser") twoStep(b, "Confirmer le refus", run); else b.addEventListener("click", run);
    }));
    $$("[data-pend]").forEach((card) => {
      const form = $("[data-edit]", card), id = card.dataset.pend;
      $("[data-editbtn]", card).addEventListener("click", () => { form.hidden = !form.hidden; });
      $("[data-cancel]", card).addEventListener("click", () => { form.hidden = true; });
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = Object.fromEntries(new FormData(form)); fd.phone = ciDigits(fd.phone); fd.wave_phone = ciDigits(fd.wave_phone);
        try { await call(`/api/admin/cabines/${id}`, { method: "PATCH", body: { infos: fd } }); toast("Inscription corrigée."); loadCabines(); }
        catch (x) { toast(x.message); }
      });
    });
    $$("[data-cab]").forEach((card) => {
      const id = card.dataset.cab, c = actives.find((x) => String(x.id) === id);
      $$("[data-op]", card).forEach((cb) => cb.addEventListener("change", async () => {
        const ops = $$("[data-op]:checked", card).map((x) => x.dataset.op);
        try { await call(`/api/admin/cabines/${id}`, { method: "PATCH", body: { operators: ops } }); toast("Opérateurs mis à jour."); }
        catch (e) { toast(e.message); loadCabines(); }
      }));
      $("[data-toggle]", card).addEventListener("click", async () => {
        try { await call(`/api/admin/cabines/${id}`, { method: "PATCH", body: { active: !c.active } }); loadCabines(); }
        catch (e) { toast(e.message); }
      });
      $("[data-setpin]", card).addEventListener("click", async () => {
        try { await call(`/api/admin/cabines/${id}`, { method: "PATCH", body: { pin: $("[data-pin]", card).value } }); toast("Code changé."); loadCabines(); }
        catch (e) { toast(e.message); }
      });
      wireEdit(card, id);
    });
  } catch (e) { toast(e.message); }
}

// ---------------------------------------------------------------- règlements
async function loadSettle() {
  try {
    const d = await call("/api/admin/settlements");
    $("#settleNote").textContent = `« Dû » = recharges terminées (confirmées). Frais de transfert estimés à ${Math.round(d.tauxReglement * 1000) / 10} % du montant réglé.`;
    $("#settleList").innerHTML = d.cabines.length ? d.cabines.map((c) => `
      <div class="card" data-set="${c.id}">
        <div class="card-head"><b>${esc(c.name)}</b><span class="meta">Wave : ${fmtPhone(c.wave_phone || c.phone)}</span></div>
        <div class="tiles">
          <div class="tile"><span>Dû</span><b>${fcfa(c.du)}</b></div>
          <div class="tile"><span>Réglé</span><b>${fcfa(c.regle)}</b></div>
          <div class="tile key"><span>Reste à régler</span><b>${fcfa(c.reste)}</b></div>
          <div class="tile"><span>En attente client</span><b>${fcfa(c.en_attente)}</b></div>
        </div>
        <div class="actions">
          <input type="number" inputmode="numeric" min="1" value="${Math.max(0, c.reste)}" data-amt style="max-width:9rem;padding:.5rem .8rem" aria-label="Montant">
          <select data-method style="padding:.5rem .8rem;border:2px solid var(--line);border-radius:.75rem;background:var(--field)" aria-label="Moyen">
            <option>Wave</option><option>Orange Money</option><option>MTN MoMo</option><option>Moov Money</option><option>Espèces</option>
          </select>
          <input type="text" maxlength="80" placeholder="Référence" data-ref style="max-width:11rem;padding:.5rem .8rem" aria-label="Référence">
          <button class="btn" data-pay>Enregistrer le règlement</button>
        </div>
        <p class="meta" data-fee></p>
      </div>`).join("") : `<p class="empty">Aucune cabine.</p>`;
    $$("[data-set]").forEach((card) => {
      const amt = $("[data-amt]", card), feeP = $("[data-fee]", card);
      const upd = () => { const v = parseInt(amt.value, 10) || 0; feeP.textContent = v ? `Frais de transfert estimés : ${fcfa(Math.round(v * d.tauxReglement))}` : ""; };
      amt.addEventListener("input", upd); upd();
      $("[data-pay]", card).addEventListener("click", async () => {
        try {
          await call("/api/admin/settlements", { method: "POST", body: {
            cabineId: card.dataset.set, amount: amt.value, method: $("[data-method]", card).value, reference: $("[data-ref]", card).value } });
          toast("Règlement enregistré."); loadSettle();
        } catch (e) { toast(e.message); }
      });
    });
    $("#settleHist").innerHTML = d.historique.length ? d.historique.map((r) =>
      `<div class="row-line"><span>${heure(r.created_at)} · ${esc(r.name)} · ${esc(r.method || "")} ${esc(r.reference || "")}</span><b>${fcfa(r.amount)}</b></div>`).join("")
      : `<p class="meta">Aucun règlement.</p>`;
  } catch (e) { toast(e.message); }
}

// ---------------------------------------------------------------- bilan
let days = 1;
$$("#periods button").forEach((b) => b.addEventListener("click", () => {
  days = +b.dataset.days;
  $$("#periods button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  loadSummary();
}));
async function loadSummary() {
  try {
    const s = await call(`/api/admin/summary?days=${days}`);
    const pct = (x) => Math.round(x * 1000) / 10 + " %";
    $("#sumTiles").innerHTML = [
      ["Commandes terminées", String(s.commandes)],
      ["Encaissé (clients)", fcfa(s.encaisse)],
      ["Dû aux cabines", fcfa(s.duCabines)],
      ["Frais de service", fcfa(s.frais_service)],
      [`Frais de paiement (${pct(s.tauxEncaissement)})`, "− " + fcfa(s.fraisEncaissement)],
      [`Frais de règlement (${pct(s.tauxReglement)})`, "− " + fcfa(s.fraisReglement)],
      ["Commissions cabines", "− " + fcfa(s.commissions)],
      ["Marge nette TAPA", fcfa(s.margeNette), true],
      ["En cours", String(s.en_cours)],
      ["Incidents", String(s.incidents)],
      ["Annulées", String(s.annulees)]
    ].map(([l, v, key]) => `<div class="tile ${key ? "key" : ""}"><span>${l}</span><b>${v}</b></div>`).join("");
    $("#sumNote").textContent = "Frais de paiement (Wave, Orange Money) et de règlement estimés avec les taux du fichier config.js. À ajuster avec vos contrats.";
  } catch (e) { toast(e.message); }
}

// ---------------------------------------------------------------- démarrage
function start() {
  showScreen("s-main");
  firstLoad = true; known = new Set(); lastSig = "";
  loadOrders();
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (tab === "t-orders") loadOrders(); }, 5000);
}
if (token) start();
