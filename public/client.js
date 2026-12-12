// Espace client
const OPS = {
  orange: { nom: "Orange", prefixe: "07", couleur: "var(--flare)", texte: "#FFFFFF" },
  mtn:    { nom: "MTN",    prefixe: "05", couleur: "var(--nectar)", texte: "#3A1A00" },
  moov:   { nom: "Moov",   prefixe: "01", couleur: "var(--bloom)", texte: "#FFFFFF" }
};
let CFG = null;
const state = { op: null, phone: "", kind: "credit", amount: 0, offerId: null, label: "", desc: "", order: null };
let pollTimer = null;

function frais(m) {
  const palier = CFG.grilleFrais.find((p) => m <= p.max);
  if (palier) return palier.frais;
  const brut = (CFG.gainNet + (CFG.tauxWave + (CFG.tauxReglement || 0)) * m) / (1 - CFG.tauxWave);
  return Math.ceil(brut / 5) * 5;
}

function show(id) {
  $$(".screen").forEach((s) => s.classList.toggle("active", s.id === id));
  window.scrollTo(0, 0);
  if (id !== "s-track") stopPoll();
  if (id === "s-home") refreshResume();
}
$$("[data-go]").forEach((b) => b.addEventListener("click", () => show(b.dataset.go)));

function setAccent(op) {
  const root = document.documentElement.style;
  if (!op) { root.removeProperty("--accent"); root.removeProperty("--on-accent"); return; }
  root.setProperty("--accent", OPS[op].couleur);
  root.setProperty("--on-accent", OPS[op].texte);
}

function helpLinks(text) {
  const href = `https://wa.me/225${CFG.whatsappEquipe}?text=${encodeURIComponent(text)}`;
  $$(".helpLink").forEach((a) => (a.href = href));
}

// ---------------------------------------------------------------- accueil
$$(".band").forEach((b) => b.addEventListener("click", () => {
  if (CFG && CFG.commandesOuvertes === false) { toast(CFG.messageFerme); $("#soon").scrollIntoView({ behavior: "smooth", block: "center" }); return; }
  if (!CFG) return;
  state.op = b.dataset.op;
  setAccent(state.op);
  $("#opLabel").textContent = OPS[state.op].nom;
  $("#phone").placeholder = OPS[state.op].prefixe + " 00 00 00 00";
  const last = store.get("dernierNumero_" + state.op);
  if (last && !state.phone) { state.phone = last; $("#phone").value = fmtPhone(last); }
  renderAmounts();
  setKind("credit");
  checkPhone();
  show("s-order");
}));

async function refreshResume() {
  const cur = store.get("commandeEnCours");
  const banner = $("#resume");
  if (!cur) { banner.hidden = true; return; }
  try {
    const o = await api(`/api/orders/${cur.id}?t=${cur.token}`);
    if (o.status === "terminee" || o.status === "annulee") { store.del("commandeEnCours"); banner.hidden = true; return; }
    $("#resumeText").textContent = `Commande n° ${o.numero} en cours`;
    banner.hidden = false;
    banner.onclick = (e) => { e.preventDefault(); openOrder(o, cur.token); };
  } catch (e) {
    if (e.status === 404) store.del("commandeEnCours");
    banner.hidden = true;
  }
}

// ---------------------------------------------------------------- commande
$("#phone").addEventListener("input", (e) => {
  const d = ciDigits(e.target.value);
  e.target.value = fmtPhone(d);
  state.phone = d;
  checkPhone(); validate();
});
function checkPhone() {
  const h = $("#phoneHint"), d = state.phone, op = OPS[state.op];
  h.className = "hint";
  if (!d.length) { h.textContent = "Numéro ivoirien à 10 chiffres"; return; }
  if ((d.length === 1 && d !== "0") || (d.length >= 2 && !/^(01|05|07)/.test(d))) {
    h.className = "warn"; h.textContent = "Seuls les numéros ivoiriens (+225) commençant par 01, 05 ou 07 sont acceptés."; return;
  }
  if (d.length < 10) { h.textContent = `${10 - d.length} chiffre(s) manquant(s)`; return; }
  if (op && !d.startsWith(op.prefixe)) {
    h.className = "warn"; h.textContent = `Ce numéro ne commence pas par ${op.prefixe}. Vérifie que c'est bien un numéro ${op.nom}.`; return;
  }
  h.textContent = "Numéro valide";
}

// Onglets : crédit, internet, réseaux sociaux, autre
$$(".tabs button").forEach((b) => b.addEventListener("click", () => setKind(b.dataset.kind)));
function setKind(k) {
  state.kind = k; state.amount = 0; state.offerId = null; state.label = ""; state.desc = "";
  $$(".tabs button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.kind === k)));
  $("#choiceCredit").hidden = k !== "credit";
  $("#choiceOffers").hidden = !(k === "internet" || k === "reseaux");
  $("#choiceOther").hidden = k !== "autre";
  $$("#amounts .chip").forEach((x) => x.setAttribute("aria-pressed", "false"));
  $("#customAmt").value = ""; $("#amtHint").textContent = "";
  $("#otherDesc").value = ""; $("#otherAmt").value = "";
  if (k === "internet" || k === "reseaux") renderOffers(k);
  validate();
}
function renderOffers(cat) {
  const list = (CFG.offres[state.op] || []).filter((o) => o.cat === cat).sort((a, b) => a.prix - b.prix);
  $("#offersLegend").textContent = cat === "internet" ? "Choisis ton forfait internet" : "Choisis ton forfait réseaux sociaux";
  $("#offers").innerHTML = list.length ? list.map((o) => `
    <button class="offer" data-offer="${esc(o.id)}" aria-pressed="false">
      <span><b>${esc(o.nom)}</b><em>${esc(o.detail)}</em></span>
      <span class="price">${fcfa(o.prix)}</span>
    </button>`).join("") : `<p class="hint">Aucun forfait de ce type. Utilise l'onglet « Autre ».</p>`;
  $$("#offers .offer").forEach((b) => b.addEventListener("click", () => {
    $$("#offers .offer").forEach((x) => x.setAttribute("aria-pressed", "false"));
    b.setAttribute("aria-pressed", "true");
    const o = list.find((x) => x.id === b.dataset.offer);
    state.offerId = o.id; state.amount = o.prix; state.label = `${o.nom} · ${o.detail}`;
    validate();
  }));
}
function updOther() {
  state.desc = $("#otherDesc").value.trim();
  const v = parseInt($("#otherAmt").value, 10) || 0;
  state.amount = v >= CFG.montantMinimum && v <= CFG.montantMaximum ? v : 0;
  validate();
}
$("#otherDesc").addEventListener("input", updOther);
$("#otherAmt").addEventListener("input", updOther);

function renderAmounts() {
  const box = $("#amounts");
  box.innerHTML = CFG.montantsProposes.map((m) =>
    `<button class="chip" data-amt="${m}" aria-pressed="false">${m.toLocaleString("fr-FR").replace(/ | /g, " ")}<span>+ ${frais(m)} de frais</span></button>`
  ).join("");
  $$(".chip", box).forEach((c) => c.addEventListener("click", () => {
    $$(".chip", box).forEach((x) => x.setAttribute("aria-pressed", "false"));
    c.setAttribute("aria-pressed", "true");
    $("#customAmt").value = ""; $("#amtHint").textContent = "";
    state.amount = +c.dataset.amt; validate();
  }));
  $("#customAmt").value = "";
  $("#customAmt").min = CFG.montantMinimum;
  $("#customAmt").max = CFG.montantMaximum;
}
$("#customAmt").addEventListener("input", (e) => {
  $$("#amounts .chip").forEach((x) => x.setAttribute("aria-pressed", "false"));
  const v = parseInt(e.target.value, 10) || 0;
  const ok = v >= CFG.montantMinimum && v <= CFG.montantMaximum;
  state.amount = ok ? v : 0;
  $("#amtHint").textContent = !v ? "" : ok
    ? `+ ${fcfa(frais(v))} de frais de service`
    : `Entre ${fcfa(CFG.montantMinimum)} et ${fcfa(CFG.montantMaximum)}`;
  $("#amtHint").className = !v || ok ? "hint" : "warn";
  validate();
});
function validate() {
  const choix = state.kind === "credit" ? state.amount >= CFG.montantMinimum
    : state.kind === "autre" ? state.amount > 0 && state.desc.length >= 3
    : !!state.offerId;
  $("#toRecap").disabled = !(ciValide(state.phone) && choix);
}

// ---------------------------------------------------------------- récapitulatif
$("#toRecap").addEventListener("click", () => {
  const f = frais(state.amount);
  $("#recapList").innerHTML = [
    ["Réseau", OPS[state.op].nom],
    ["Numéro", intl(state.phone)],
    ...(state.kind === "credit" ? [["Crédit", fcfa(state.amount)]]
      : state.kind === "autre" ? [["Offre demandée", state.desc], ["Prix", fcfa(state.amount)]]
      : [["Forfait", state.label], ["Prix", fcfa(state.amount)]]),
    ["Frais de service", fcfa(f)]
  ].map(([k, v]) => `<div class="row"><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("");
  $("#recapTotal").textContent = fcfa(state.amount + f);
  if (!$("#wavePhone").value) $("#wavePhone").value = fmtPhone(state.phone);
  $("#createErr").hidden = true;
  store.set("dernierNumero_" + state.op, state.phone);
  show("s-recap");
});
$("#wavePhone").addEventListener("input", (e) => { e.target.value = fmtPhone(ciDigits(e.target.value)); });
$("#payerPhone").addEventListener("input", (e) => { e.target.value = fmtPhone(ciDigits(e.target.value)); });

$("#createBtn").addEventListener("click", async () => {
  const btn = $("#createBtn");
  btn.disabled = true; $("#createErr").hidden = true;
  try {
    const wave = ciDigits($("#wavePhone").value);
    const o = await api("/api/orders", {
      method: "POST",
      body: {
        operator: state.op, phone: state.phone, amount: state.amount, wavePhone: ciValide(wave) ? wave : null,
        kind: state.kind === "credit" ? "credit" : state.kind === "autre" ? "autre" : "forfait",
        offerId: state.offerId, description: state.desc
      }
    });
    store.set("commandeEnCours", { id: o.id, token: o.token });
    openOrder(o, o.token);
  } catch (e) {
    $("#createErr").textContent = e.message; $("#createErr").hidden = false;
  } finally { btn.disabled = false; }
});

// ---------------------------------------------------------------- paiement
function openOrder(o, token) {
  state.order = { ...o, token };
  setAccent(o.operator);
  $$(".payNum").forEach((n) => (n.textContent = o.numero));
  helpLinks(`Bonjour, j'ai une question sur ma commande n° ${o.numero} (${fcfa(o.total)}).`);
  if (o.status === "attente_paiement") {
    $("#payAmount").textContent = fcfa(o.total);
    $("#omAmount").textContent = fcfa(o.total);
    $("#omTab").hidden = !CFG.orangeMoneyLien;
    if (CFG.orangeMoneyLien) $("#omLink").href = CFG.orangeMoneyLien;
    setPay(store.get("moyenPaiement") === "orange" && CFG.orangeMoneyLien ? "orange" : "wave");
    $("#payerPhone").value = $("#wavePhone").value || fmtPhone(o.phone);
    $("#payRef").value = ""; resetRecu();
    if (o.waveUrl) { $("#waveLink").href = o.waveUrl; $("#waveLink").hidden = false; $("#merchantBox").hidden = true; }
    else { $("#waveLink").hidden = true; $("#merchantBox").hidden = false; $("#merchantNum").textContent = intl(CFG.numeroMarchandWave); }
    show("s-pay");
  } else {
    renderTrack(o);
    show("s-track");
    startPoll();
  }
}
// Choix du moyen de paiement
function setPay(m) {
  state.pay = m;
  $$(".paytabs button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.pay === m)));
  $("#payWave").hidden = m !== "wave";
  $("#payOrange").hidden = m !== "orange";
  $("#refHint").textContent = m === "orange"
    ? "Tu le trouves dans le SMS de confirmation Orange Money ou dans l'historique Max it."
    : "Tu le trouves dans Wave : touche ce paiement dans ton historique pour voir son identifiant.";
  store.set("moyenPaiement", m);
}
$$(".paytabs button").forEach((b) => b.addEventListener("click", () => setPay(b.dataset.pay)));
$("#copyAmt").addEventListener("click", async () => {
  const b = $("#copyAmt");
  try { await navigator.clipboard.writeText(String(state.order.total)); b.textContent = "Montant copié ✓"; }
  catch (e) { b.textContent = String(state.order.total); }
  setTimeout(() => (b.textContent = "Copier le montant"), 2000);
});
$("#copyNum").addEventListener("click", async () => {
  const b = $("#copyNum");
  try { await navigator.clipboard.writeText("+225" + CFG.numeroMarchandWave); b.textContent = "Copié ✓"; }
  catch (e) { b.textContent = "Sélectionnez le numéro"; }
  setTimeout(() => (b.textContent = "Copier"), 2000);
});
twoStep($("#cancelBtn"), "Confirmer l'annulation", async () => {
  const o = state.order;
  try {
    await api(`/api/orders/${o.id}/cancel`, { method: "POST", body: { t: o.token } });
    store.del("commandeEnCours");
    state.order = null; state.amount = 0; state.op = null; state.kind = "credit";
    setAccent(null);
    show("s-home");
    toast("Commande annulée.");
  } catch (e) { toast(e.message); }
});
// Capture du reçu : réduite dans le téléphone avant l'envoi (≈ 100 à 300 Ko)
let recuData = null;
function lireImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const max = 1400, k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      let q = 0.8, d = c.toDataURL("image/jpeg", q);
      while (d.length > 900000 && q > 0.35) { q -= 0.15; d = c.toDataURL("image/jpeg", q); }
      resolve(d);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Image illisible. Refais la capture.")); };
    img.src = url;
  });
}
$("#recuFile").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    recuData = await lireImage(f);
    $("#recuPreview").src = recuData; $("#recuPreview").hidden = false;
    $("#recuLabel").textContent = "✓ Capture ajoutée · toucher pour changer";
    $("#recuBox").classList.add("ok");
  } catch (x) { recuData = null; toast(x.message); }
});
function resetRecu() {
  recuData = null; $("#recuFile").value = ""; $("#recuPreview").hidden = true; $("#recuPreview").removeAttribute("src");
  $("#recuLabel").textContent = "📎 Ajouter la capture d'écran du paiement"; $("#recuBox").classList.remove("ok");
}

$("#paidBtn").addEventListener("click", async () => {
  const o = state.order, btn = $("#paidBtn");
  btn.disabled = true;
  try {
    const payer = ciDigits($("#payerPhone").value), ref = $("#payRef").value.replace(/\s+/g, "");
    if (!ciValide(payer)) { toast("Indique le numéro qui a payé (10 chiffres)."); $("#payerPhone").focus(); return; }
    if (!recuData && ref.length < 6) { toast("Ajoute la capture de ton reçu ou recopie l'identifiant de la transaction."); return; }
    if (ref && ref.length < 6) { toast("L'identifiant de la transaction semble incomplet."); $("#payRef").focus(); return; }
    btn.textContent = "Envoi…";
    const r = await api(`/api/orders/${o.id}/paid`, { method: "POST", body: { t: o.token, method: state.pay || "wave", payer, ref, receipt: recuData || undefined } });
    resetRecu();
    openOrder(r, o.token);
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; btn.textContent = "J'ai payé"; }
});

// ---------------------------------------------------------------- suivi
const ORDRE = { attente_paiement: 0, paiement_a_verifier: 1, disponible: 2, attribuee: 2, effectuee: 3, terminee: 4 };
function renderTrack(o) {
  state.order = { ...state.order, ...o };
  const quoi = o.kind === "credit" ? `${fcfa(o.amount)} de crédit` : o.label;
  $("#trackSummary").textContent = `${OP_NAMES[o.operator]} · ${intl(o.phone)} · ${quoi}`;
  const lvl = ORDRE[o.status] ?? -1;
  const steps = [
    ["Commande reçue", ""],
    ["Vérification du paiement", lvl === 1 ? "Nous vérifions ton paiement." : ""],
    ["Recharge en cours", lvl === 2 ? "Une cabine partenaire s'occupe de ta recharge." : ""],
    ["Recharge reçue", ""]
  ];
  $("#track").innerHTML = steps.map(([t, sub], i) => {
    const cls = i < lvl ? "ok" : i === lvl ? "now" : "";
    return `<li class="${cls}"><span class="dot">${i < lvl ? "✓" : i + 1}</span><div><b>${t}</b>${sub ? `<span class="meta">${sub}</span>` : ""}</div></li>`;
  }).join("");
  $("#askBox").hidden = o.status !== "effectuee";
  $("#askText").textContent = o.kind === "credit"
    ? `La cabine a envoyé ${fcfa(o.amount)} sur le ${intl(o.phone)}. Vérifie ton solde.`
    : `La cabine a activé ton forfait sur le ${intl(o.phone)}. Vérifie ton solde internet.`;
  const n = $("#trackNotice");
  n.hidden = true;
  if (o.status === "terminee") { n.textContent = "Merci ! Ta recharge est terminée."; n.hidden = false; }
  if (o.status === "a_verifier") { n.textContent = "Nous vérifions ta recharge. Notre équipe te contacte sur WhatsApp si besoin."; n.hidden = false; }
  if (o.status === "annulee") { n.textContent = "Commande annulée. Si tu as déjà payé, écris-nous sur WhatsApp avec ton numéro de commande."; n.hidden = false; }
  $("#againBtn").hidden = !(o.status === "terminee" || o.status === "annulee");
  if (o.status === "terminee" || o.status === "annulee") { store.del("commandeEnCours"); stopPoll(); }
}
function startPoll() {
  stopPoll();
  pollTimer = setInterval(async () => {
    const o = state.order;
    if (!o) return;
    try { renderTrack(await api(`/api/orders/${o.id}?t=${o.token}`)); } catch (e) {}
  }, 5000);
}
function stopPoll() { clearInterval(pollTimer); pollTimer = null; }

async function confirmRecu(received) {
  const o = state.order;
  $("#yesBtn").disabled = $("#noBtn").disabled = true;
  try { renderTrack(await api(`/api/orders/${o.id}/confirm`, { method: "POST", body: { t: o.token, received } })); }
  catch (e) { toast(e.message); }
  finally { $("#yesBtn").disabled = $("#noBtn").disabled = false; }
}
$("#yesBtn").addEventListener("click", () => confirmRecu(true));
$("#noBtn").addEventListener("click", () => confirmRecu(false));
$("#againBtn").addEventListener("click", () => {
  state.order = null; state.amount = 0; state.op = null; state.kind = "credit";
  $("#wavePhone").value = "";
  setAccent(null);
  show("s-home");
});

// ---------------------------------------------------------------- démarrage
(async () => {
  try {
    CFG = await api("/api/config");
    const min = CFG.grilleFrais[0].frais;
    $("#homeFoot").innerHTML = `Crédit et forfaits Orange, MTN et Moov en Côte d'Ivoire. <strong>Frais de service dès ${fcfa(min)}</strong>. Paiement par Wave ou Orange Money.`;
    $("#soon").hidden = CFG.commandesOuvertes !== false;
    document.body.classList.toggle("ferme", CFG.commandesOuvertes === false);
    refreshResume();
  } catch (e) {
    toast("Connexion impossible. Rechargez la page.");
  }
})();
