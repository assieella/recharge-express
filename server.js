import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import CONFIG from "./config.js";
import OFFRES from "./offres.js";
import { openDb } from "./db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const DELAI = Number(process.env.DELAI_SECONDES) || CONFIG.delaiRechargeSecondes;

const db = await openDb();
if (!db.persistent) {
  console.warn("⚠️  Base de données temporaire (pas de DATABASE_URL). Ajoutez PostgreSQL sur Railway pour garder les données.");
}

// ------------------------------------------------------------------ réglages modifiables depuis l'admin
// Commandes fermées par défaut tant que l'admin ne les ouvre pas (aucune cabine partenaire au lancement)
let commandesOuvertes = false;
// Envoi automatique aux cabines pour les clients de confiance (déjà payé une fois, paiement vérifié)
let autoLiberation = true, plafondAuto = 2000;
const AUTO_PAR_JOUR = 3;
{
  const r = await db.q("SELECT key, value FROM settings");
  const S = Object.fromEntries(r.rows.map((x) => [x.key, x.value]));
  commandesOuvertes = S.commandes_ouvertes === "1";
  if (S.auto_liberation !== undefined) autoLiberation = S.auto_liberation === "1";
  if (S.plafond_auto !== undefined) plafondAuto = Number.parseInt(S.plafond_auto, 10) || 2000;
}
async function saveSetting(key, value) {
  await db.q(`INSERT INTO settings(key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [key, String(value)]);
}
async function estBloque(...phones) {
  const list = phones.filter(Boolean);
  if (!list.length) return false;
  const r = await db.q("SELECT 1 FROM blocked WHERE phone = ANY($1) LIMIT 1", [list]);
  return !!r.rows[0];
}
const fmtTel = (p) => String(p || "").replace(/(\d{2})(?=\d)/g, "$1 ");
const fcfaTxt = (n) => Number(n).toLocaleString("fr-FR").replace(/\u202f|\u00a0/g, " ") + " F";
const MSG_FERME = "Service bientôt disponible. Nous lançons Allô Cabine très prochainement, revenez vite !";

// ------------------------------------------------------------------ notification WhatsApp (CallMeBot, gratuit)
// Variables Railway : CALLMEBOT_PHONE (ex. +2250504775774) et CALLMEBOT_APIKEY
async function notifWhatsApp(texte) {
  const phone = process.env.CALLMEBOT_PHONE, key = process.env.CALLMEBOT_APIKEY;
  if (!phone || !key) return false;
  try {
    const url = `${process.env.CALLMEBOT_URL || "https://api.callmebot.com/whatsapp.php"}?phone=${encodeURIComponent(phone)}&apikey=${encodeURIComponent(key)}&text=${encodeURIComponent(texte)}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    const body = await r.text();
    if (!r.ok || /error|invalid/i.test(body.slice(0, 300))) { console.warn("Notification WhatsApp refusée :", r.status, body.slice(0, 200)); return false; }
    return true;
  } catch (e) { console.warn("Notification WhatsApp impossible :", e.message); return false; }
}

const app = express();
app.set("trust proxy", true);
// La déclaration de paiement peut contenir une capture du reçu (image compressée par le téléphone)
app.use("/api/orders/:id/paid", express.json({ limit: "1mb" }));
app.use(express.json({ limit: "20kb" }));
app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Referrer-Policy", "same-origin");
  res.set("X-Frame-Options", "SAMEORIGIN");
  next();
});

// ------------------------------------------------------------------ outils
const OPS = CONFIG.operateurs;
const STATUTS = {
  attente_paiement: "En attente de paiement",
  paiement_a_verifier: "Paiement à vérifier",
  disponible: "Disponible",
  attribuee: "Attribuée",
  effectuee: "Recharge faite, attente du client",
  terminee: "Terminée",
  a_verifier: "À vérifier",
  annulee: "Annulée"
};

function frais(m) {
  const palier = CONFIG.grilleFrais.find((p) => m <= p.max);
  if (palier) return palier.frais;
  const brut = (CONFIG.gainNet + (CONFIG.tauxWave + CONFIG.tauxReglement) * m) / (1 - CONFIG.tauxWave);
  return Math.ceil(brut / 5) * 5;
}
const digits = (s) => String(s || "").replace(/\D/g, "");
function ciPhone(raw) {
  let d = digits(raw);
  if (d.startsWith("00225")) d = d.slice(5);
  else if (d.startsWith("225") && d.length > 10) d = d.slice(3);
  return /^(01|05|07)\d{8}$/.test(d) ? d : null;
}
const newToken = () => crypto.randomBytes(24).toString("hex");
function hashPin(pin, salt) {
  return crypto.scryptSync(String(pin), salt, 32).toString("hex");
}
function safeEqual(a, b) {
  const ba = Buffer.from(String(a)), bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
const fail = (res, code, message) => res.status(code).json({ error: message });
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error(e);
  fail(res, 500, "Erreur du serveur. Réessayez.");
});
async function logEvent(q, orderId, actor, action, note = null) {
  await q("INSERT INTO order_events(order_id, actor, action, note) VALUES ($1,$2,$3,$4)", [orderId, actor, action, note]);
}
function waveUrl(total) {
  if (!CONFIG.waveLienMarchand) return null;
  const sep = CONFIG.waveLienMarchand.includes("?") ? "&" : "?";
  return CONFIG.waveLienMarchand + sep + "amount=" + total;
}

// Limiteur simple (mémoire) : n essais par fenêtre
const buckets = new Map();
function hit(key, windowMs) {
  const now = Date.now();
  const b = buckets.get(key) || { n: 0, reset: now + windowMs };
  if (now > b.reset) { b.n = 0; b.reset = now + windowMs; }
  b.n++;
  buckets.set(key, b);
  return b.n;
}
function blocked(key, max) {
  const b = buckets.get(key);
  return !!b && Date.now() <= b.reset && b.n >= max;
}
// Compte chaque appel (création de commandes)
const limited = (key, max, windowMs) => hit(key, windowMs) > max;
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (now > b.reset) buckets.delete(k);
}, 60000).unref();

// Délai dépassé : la commande passe "à vérifier", elle n'est JAMAIS réattribuée automatiquement
async function sweepTimeouts() {
  const r = await db.q(
    `UPDATE orders SET status='a_verifier', incident='delai', updated_at=now()
     WHERE status='attribuee' AND accepted_at < now() - ($1 * interval '1 second')
     RETURNING id`,
    [DELAI]
  );
  for (const row of r.rows) await logEvent(db.q, row.id, "systeme", "delai_depasse");
  // Commandes jamais payées : annulées automatiquement
  const x = await db.q(
    `UPDATE orders SET status='annulee', incident='expiree', cancelled_at=now(), updated_at=now()
     WHERE status='attente_paiement' AND created_at < now() - ($1 * interval '1 hour')
     RETURNING id`,
    [CONFIG.expirationHeures ?? 3]
  );
  for (const row of x.rows) await logEvent(db.q, row.id, "systeme", "expiree");
  // Les captures de reçus ne sont gardées que 60 jours
  await db.q("DELETE FROM receipts WHERE created_at < now() - interval '60 days'");
}
setInterval(() => sweepTimeouts().catch(console.error), 10000).unref();

// ------------------------------------------------------------------ authentification
async function auth(req, role) {
  const h = req.get("authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!token) return null;
  const r = await db.q(
    "SELECT * FROM sessions WHERE token=$1 AND role=$2 AND expires_at > now()",
    [token, role]
  );
  return r.rows[0] || null;
}
function needCabine(fn) {
  return wrap(async (req, res) => {
    const s = await auth(req, "cabine");
    if (!s) return fail(res, 401, "Session expirée. Reconnectez-vous.");
    const c = await db.q("SELECT * FROM cabines WHERE id=$1", [s.cabine_id]);
    const cab = c.rows[0];
    if (!cab || !cab.active) return fail(res, 403, "Cette cabine est désactivée.");
    await db.q("UPDATE cabines SET last_seen_at=now() WHERE id=$1", [cab.id]);
    req.cabine = cab;
    return fn(req, res);
  });
}
function needAdmin(fn) {
  return wrap(async (req, res) => {
    const s = await auth(req, "admin");
    if (!s) return fail(res, 401, "Session expirée. Reconnectez-vous.");
    return fn(req, res);
  });
}

// ------------------------------------------------------------------ API publique (client)
app.get("/api/config", (req, res) => {
  res.json({
    nomService: CONFIG.nomService,
    proprietaire: CONFIG.proprietaire,
    grilleFrais: CONFIG.grilleFrais,
    gainNet: CONFIG.gainNet,
    tauxWave: CONFIG.tauxWave,
    tauxReglement: CONFIG.tauxReglement,
    montantMinimum: CONFIG.montantMinimum,
    montantMaximum: CONFIG.montantMaximum,
    montantsProposes: CONFIG.montantsProposes,
    numeroMarchandWave: CONFIG.numeroMarchandWave,
    orangeMoneyLien: CONFIG.orangeMoneyLien || null,
    waveLien: !!CONFIG.waveLienMarchand,
    whatsappEquipe: CONFIG.whatsappEquipe,
    commandesOuvertes,
    messageFerme: MSG_FERME,
    operateurs: OPS,
    offres: OFFRES
  });
});

function clientView(o) {
  return {
    id: o.id,
    numero: String(o.id).padStart(5, "0"),
    status: o.status,
    statusLabel: STATUTS[o.status],
    operator: o.operator,
    phone: o.phone,
    kind: o.kind,
    label: o.label,
    amount: o.amount,
    fee: o.fee,
    total: o.total,
    waveUrl: waveUrl(o.total),
    createdAt: o.created_at
  };
}

app.post("/api/orders", wrap(async (req, res) => {
  if (!commandesOuvertes) return fail(res, 503, MSG_FERME);
  if (limited("order:" + req.ip, 40, 10 * 60e3)) return fail(res, 429, "Trop de commandes. Réessayez plus tard.");
  const { operator, phone, amount, wavePhone, kind = "credit", offerId, description } = req.body || {};
  if (!OPS[operator]) return fail(res, 400, "Opérateur inconnu.");
  const p = ciPhone(phone);
  if (!p) return fail(res, 400, "Numéro ivoirien invalide (01, 05 ou 07 + 8 chiffres).");
  let m, label;
  if (kind === "forfait") {
    // Le prix vient du catalogue, jamais du navigateur
    const offre = (OFFRES[operator] || []).find((x) => x.id === offerId);
    if (!offre) return fail(res, 400, "Forfait introuvable. Actualisez la page.");
    m = offre.prix;
    label = `${offre.nom} · ${offre.detail}`;
  } else if (kind === "credit" || kind === "autre") {
    m = Number.parseInt(amount, 10);
    if (!Number.isInteger(m) || m < CONFIG.montantMinimum || m > CONFIG.montantMaximum) {
      return fail(res, 400, `Montant entre ${CONFIG.montantMinimum} et ${CONFIG.montantMaximum} FCFA.`);
    }
    if (kind === "autre") {
      const d = String(description || "").trim().replace(/\s+/g, " ").slice(0, 120);
      if (d.length < 3) return fail(res, 400, "Décrivez l'offre souhaitée.");
      label = "Autre offre : " + d;
    } else label = "Crédit";
  } else return fail(res, 400, "Type de recharge inconnu.");
  const w = wavePhone ? ciPhone(wavePhone) : null;
  if (await estBloque(p, w)) return fail(res, 403, "Ce numéro ne peut pas commander. Contactez-nous sur WhatsApp.");
  const fee = frais(m);
  const token = newToken();
  const r = await db.q(
    `INSERT INTO orders(client_token, operator, phone, amount, fee, total, commission, wave_phone, status, ip, kind, label)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'attente_paiement',$9,$10,$11) RETURNING *`,
    [token, operator, p, m, fee, m + fee, CONFIG.commissionCabine, w, req.ip, kind, label]
  );
  const o = r.rows[0];
  await logEvent(db.q, o.id, "client", "creee");
  res.json({ ...clientView(o), token });
}));

async function clientOrder(req) {
  const id = Number.parseInt(req.params.id, 10);
  const t = String((req.body && req.body.t) || req.query.t || "");
  if (!id || !t) return null;
  const r = await db.q("SELECT * FROM orders WHERE id=$1", [id]);
  const o = r.rows[0];
  return o && safeEqual(o.client_token, t) ? o : null;
}

app.get("/api/orders/:id", wrap(async (req, res) => {
  const o = await clientOrder(req);
  if (!o) return fail(res, 404, "Commande introuvable.");
  res.json(clientView(o));
}));

// Le client annule lui-même, seulement tant qu'il n'a pas dit avoir payé
app.post("/api/orders/:id/cancel", wrap(async (req, res) => {
  const o = await clientOrder(req);
  if (!o) return fail(res, 404, "Commande introuvable.");
  const r = await db.q(
    `UPDATE orders SET status='annulee', incident='client', cancelled_at=now(), updated_at=now()
     WHERE id=$1 AND status='attente_paiement' RETURNING *`, [o.id]);
  if (!r.rows[0]) return fail(res, 409, "Cette commande ne peut plus être annulée. Écrivez-nous sur WhatsApp.");
  await logEvent(db.q, o.id, "client", "annulee_par_client");
  res.json(clientView(r.rows[0]));
}));

app.post("/api/orders/:id/paid", wrap(async (req, res) => {
  const o = await clientOrder(req);
  if (!o) return fail(res, 404, "Commande introuvable.");
  if (o.status !== "attente_paiement") return res.json(clientView(o));
  if (limited("paid:" + req.ip, 40, 10 * 60e3)) return fail(res, 429, "Trop d'essais. Réessayez dans quelques minutes.");
  const body = req.body || {};
  const method = body.method === "orange" && CONFIG.orangeMoneyLien ? "orange" : "wave";
  const payer = ciPhone(body.payer);
  const ref = String(body.ref || "").replace(/\s+/g, "").slice(0, 40);
  if (!payer) return fail(res, 400, "Indique le numéro qui a fait le paiement (10 chiffres).");
  // Capture du reçu (facultative si l'identifiant est donné)
  let recu = null;
  if (body.receipt) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.receipt));
    if (!m) return fail(res, 400, "La capture doit être une image (photo ou capture d'écran).");
    const buf = Buffer.from(m[2], "base64");
    const magic = buf.subarray(0, 12).toString("hex");
    const okType = (m[1] === "image/jpeg" && magic.startsWith("ffd8ff")) || (m[1] === "image/png" && magic.startsWith("89504e47"))
      || (m[1] === "image/webp" && buf.subarray(8, 12).toString() === "WEBP");
    if (!okType || buf.length < 2000) return fail(res, 400, "Cette image ne peut pas être lue. Refais la capture.");
    if (buf.length > 750 * 1024) return fail(res, 413, "Image trop lourde. Refais une capture d'écran.");
    const hash = crypto.createHash("sha256").update(buf).digest("hex");
    const dup = await db.q("SELECT order_id FROM receipts WHERE hash=$1 AND order_id<>$2", [hash, o.id]);
    if (dup.rows[0]) return fail(res, 409, "Cette capture a déjà été envoyée pour une autre commande.");
    recu = { mime: m[1], buf, hash };
  }
  if (!ref && !recu) return fail(res, 400, "Ajoute la capture de ton reçu ou recopie l'identifiant de la transaction.");
  if (ref && !/^[A-Za-z0-9._\-]{6,40}$/.test(ref)) return fail(res, 400, "Recopie l'identifiant de la transaction indiqué sur ton reçu (au moins 6 caractères).");
  if (ref) {
    const used = await db.q("SELECT id FROM orders WHERE upper(pay_ref)=upper($1) AND id<>$2", [ref, o.id]);
    if (used.rows[0]) return fail(res, 409, "Cet identifiant de transaction a déjà été utilisé pour une autre commande.");
  }
  const bloque = await estBloque(payer, o.phone, o.wave_phone);

  // Client de confiance : au moins un paiement déjà vérifié par l'équipe depuis ce numéro
  let auto = false;
  if (autoLiberation && !bloque && o.total <= plafondAuto) {
    const conf = await db.q(
      `SELECT COUNT(*)::int AS n FROM orders WHERE (payer_phone=$1 OR (payer_phone IS NULL AND wave_phone=$1))
         AND paid_at IS NOT NULL AND auto_paid=FALSE AND status <> 'annulee'`, [payer]);
    const jour = await db.q(
      `SELECT COUNT(*)::int AS n FROM orders WHERE payer_phone=$1 AND auto_paid AND paid_at > now() - interval '24 hours'`, [payer]);
    auto = conf.rows[0].n > 0 && jour.rows[0].n < AUTO_PAR_JOUR;
  }
  let r;
  try {
    r = await db.q(
      auto
        ? `UPDATE orders SET status='disponible', paid_claimed_at=now(), paid_at=now(), auto_paid=TRUE, payment_method=$2, pay_ref=$3, payer_phone=$4, updated_at=now()
           WHERE id=$1 AND status='attente_paiement' RETURNING *`
        : `UPDATE orders SET status='paiement_a_verifier', paid_claimed_at=now(), payment_method=$2, pay_ref=$3, payer_phone=$4, updated_at=now()
           WHERE id=$1 AND status='attente_paiement' RETURNING *`,
      [o.id, method, ref || null, payer]);
  } catch (e) {
    if (String(e.message).includes("unique") || e.code === "23505") return fail(res, 409, "Cet identifiant de transaction a déjà été utilisé pour une autre commande.");
    throw e;
  }
  const n = r.rows[0];
  if (n && recu) {
    await db.q(`INSERT INTO receipts(order_id, mime, data, hash) VALUES ($1,$2,$3,$4)
                ON CONFLICT (order_id) DO UPDATE SET mime=EXCLUDED.mime, data=EXCLUDED.data, hash=EXCLUDED.hash, created_at=now()`,
      [o.id, recu.mime, recu.buf, recu.hash]);
  }
  if (n) {
    await logEvent(db.q, o.id, "client", auto ? "paiement_confiance_auto" : "dit_avoir_paye", `${method} ${ref || "(capture)"} depuis ${payer}`);
    const via = method === "orange" ? "Orange Money" : "Wave";
    notifWhatsApp(auto
      ? `✅ Allô Cabine : commande n° ${o.id} envoyée automatiquement aux cabines (client de confiance)\n\n${fcfaTxt(o.total)} par ${via}\nRéf : ${ref || "—"}${recu ? "\n📎 Capture du reçu dans l'admin" : ""}\nPayeur : ${fmtTel(payer)}\n\nContrôle quand tu peux dans ${via}. Si le paiement n'y est pas : admin → « Faux paiement ».`
      : `💰 Allô Cabine : paiement à vérifier, commande n° ${o.id}\n\n${fcfaTxt(o.total)} par ${via}\nRéf : ${ref || "—"}${recu ? "\n📎 Capture du reçu dans l'admin" : ""}\nPayeur : ${fmtTel(payer)}${bloque ? "\n⚠️ Numéro bloqué" : ""}\n\nVérifie dans ${via} puis valide : https://www.allocabine.com/admin`).catch(() => {});
  }
  res.json(clientView(n || o));
}));

app.post("/api/orders/:id/confirm", wrap(async (req, res) => {
  const o = await clientOrder(req);
  if (!o) return fail(res, 404, "Commande introuvable.");
  const received = req.body && req.body.received === true;
  const r = received
    ? await db.q(
        `UPDATE orders SET status='terminee', confirmed_at=now(), confirmed_by='client', updated_at=now()
         WHERE id=$1 AND status='effectuee' RETURNING *`, [o.id])
    : await db.q(
        `UPDATE orders SET status='a_verifier', incident='non_recu', updated_at=now()
         WHERE id=$1 AND status='effectuee' RETURNING *`, [o.id]);
  if (!r.rows[0]) return fail(res, 409, "Cette commande ne peut plus être confirmée.");
  await logEvent(db.q, o.id, "client", received ? "recu" : "non_recu");
  res.json(clientView(r.rows[0]));
}));

// ------------------------------------------------------------------ espace cabine
// Places partenaires : chiffre réel, calculé à partir des cabines inscrites
app.get("/api/partenaires/places", wrap(async (req, res) => {
  const r = await db.q("SELECT COUNT(*)::int AS n FROM cabines");
  const total = CONFIG.placesPartenaires || 20;
  res.json({ total, prises: Math.min(r.rows[0].n, total), restantes: Math.max(0, total - r.rows[0].n) });
}));

// Inscription publique : la cabine reste « en attente » jusqu'à validation par l'administration
app.post("/api/cabine/inscription", wrap(async (req, res) => {
  if (limited("inscription:" + req.ip, 30, 3600e3)) return fail(res, 429, "Trop d'inscriptions. Réessayez plus tard.");
  const b = req.body || {};
  const name = String(b.name || "").trim().slice(0, 60);
  const gerant = String(b.gerant || "").trim().slice(0, 60);
  const commune = String(b.commune || "").trim().slice(0, 60);
  const phone = ciPhone(b.phone);
  const wave = b.wavePhone ? ciPhone(b.wavePhone) : null;
  const pin = String(b.pin || "");
  const ops = cleanOps(b.operators);
  const reunion = ["matin", "apres-midi", "soir"].includes(b.reunion) ? b.reunion : null;
  if (!name) return fail(res, 400, "Nom de la cabine requis.");
  if (!gerant) return fail(res, 400, "Nom du gérant requis.");
  if (!commune) return fail(res, 400, "Commune ou quartier requis.");
  if (!phone) return fail(res, 400, "Numéro ivoirien invalide.");
  if (b.wavePhone && !wave) return fail(res, 400, "Numéro Wave invalide.");
  if (!/^\d{4,6}$/.test(pin)) return fail(res, 400, "Code secret de 4 à 6 chiffres.");
  if (!ops) return fail(res, 400, "Choisissez au moins un opérateur.");
  if (b.cgu !== true) return fail(res, 400, "Vous devez accepter les Conditions générales de partenariat.");
  const salt = crypto.randomBytes(16).toString("hex");
  try {
    await db.q(
      `INSERT INTO cabines(name, phone, pin_hash, pin_salt, operators, active, pending, gerant, commune, wave_phone, reunion,
         cgu_version, cgu_accepted_at, cgu_ip)
       VALUES ($1,$2,$3,$4,$5,FALSE,TRUE,$6,$7,$8,$9,$10,now(),$11)`,
      [name, phone, hashPin(pin, salt), salt, ops, gerant, commune, wave || phone, reunion, CONFIG.cguVersion, req.ip]);
    res.json({ ok: true });
    try {
    const fmt = (p) => p.replace(/(\d{2})(?=\d)/g, "$1 ");
    const creneau = { matin: "matin", "apres-midi": "après-midi", soir: "soir" }[reunion] || "non précisé";
    notifWhatsApp(`🆕 Allô Cabine : nouvelle cabine inscrite\n\nCabine : ${name}\nGérant : ${gerant}\nCommune : ${commune}\nTéléphone : ${fmt(phone)}\nOpérateurs : ${String(ops).split(",").map((k) => (OPS[k] && OPS[k].nom) || k).join(", ")}\nRéunion : ${creneau}\n\nÀ valider sur https://www.allocabine.com/admin`);
    } catch (e) { console.warn("Notification inscription :", e.message); }
  } catch (e) {
    if (String(e.message).includes("unique") || e.code === "23505") return fail(res, 409, "Ce numéro est déjà inscrit.");
    throw e;
  }
}));

app.post("/api/cabine/login", wrap(async (req, res) => {
  const phone = ciPhone(req.body && req.body.phone);
  const pin = String((req.body && req.body.pin) || "");
  if (!phone || !pin) return fail(res, 400, "Numéro et code requis.");
  // Seuls les échecs comptent : 8 erreurs par numéro, 30 par connexion, puis 15 minutes d'attente
  const kPhone = "login:" + phone, kIp = "loginip:" + req.ip;
  if (blocked(kPhone, 8) || blocked(kIp, 30)) return fail(res, 429, "Trop d'essais. Attendez 15 minutes.");
  const r = await db.q("SELECT * FROM cabines WHERE phone=$1", [phone]);
  const c = r.rows[0];
  if (!c || !safeEqual(hashPin(pin, c.pin_salt), c.pin_hash)) {
    hit(kPhone, 15 * 60e3); hit(kIp, 15 * 60e3);
    return fail(res, 401, "Numéro ou code incorrect.");
  }
  if (c.pending) return fail(res, 403, "Votre inscription est en cours de validation. Nous vous appelons très vite.");
  if (!c.active) return fail(res, 403, "Cette cabine est désactivée.");
  const token = newToken();
  await db.q(
    "INSERT INTO sessions(token, role, cabine_id, expires_at) VALUES ($1,'cabine',$2, now() + interval '30 days')",
    [token, c.id]
  );
  res.json({ token, name: c.name });
}));

function cabineOps(c) {
  return c.operators.split(",").filter((k) => OPS[k]);
}
function cabineOrderView(o, withPhone) {
  return {
    id: o.id,
    numero: String(o.id).padStart(5, "0"),
    operator: o.operator,
    kind: o.kind,
    label: o.label,
    amount: o.amount,
    status: o.status,
    incident: o.incident,
    phone: withPhone ? o.phone : undefined,
    reference: o.reference,
    acceptedAt: o.accepted_at,
    deadline: o.accepted_at ? new Date(new Date(o.accepted_at).getTime() + DELAI * 1000) : null,
    createdAt: o.created_at,
    doneAt: o.done_at,
    confirmedAt: o.confirmed_at,
    du: o.amount + o.commission
  };
}

app.get("/api/cabine/feed", needCabine(async (req, res) => {
  const c = req.cabine;
  const ops = cabineOps(c);
  const current = await db.q(
    `SELECT * FROM orders WHERE cabine_id=$1 AND (status='attribuee' OR (status='a_verifier' AND incident='delai'))
     ORDER BY accepted_at LIMIT 1`, [c.id]);
  const waiting = await db.q(
    "SELECT * FROM orders WHERE cabine_id=$1 AND status='effectuee' ORDER BY done_at DESC", [c.id]);
  const cguOk = c.cgu_version === CONFIG.cguVersion;
  const available = c.available && cguOk
    ? await db.q(
        "SELECT * FROM orders WHERE status='disponible' AND operator = ANY($1) ORDER BY paid_at LIMIT 20", [ops])
    : { rows: [] };
  res.json({
    cabine: { name: c.name, available: c.available, operators: ops, cguOk, cguVersion: CONFIG.cguVersion },
    serverTime: new Date(),
    delai: DELAI,
    current: current.rows[0] ? cabineOrderView(current.rows[0], true) : null,
    waiting: waiting.rows.map((o) => cabineOrderView(o, false)),
    available: available.rows.map((o) => cabineOrderView(o, false))
  });
}));

// Acceptation des conditions (cabines créées par l'admin, ou nouvelle version des conditions)
app.post("/api/cabine/cgu", needCabine(async (req, res) => {
  if (!(req.body && req.body.accept === true)) return fail(res, 400, "Cochez la case pour accepter les conditions.");
  await db.q("UPDATE cabines SET cgu_version=$2, cgu_accepted_at=now(), cgu_ip=$3 WHERE id=$1",
    [req.cabine.id, CONFIG.cguVersion, req.ip]);
  res.json({ ok: true });
}));

app.post("/api/cabine/available", needCabine(async (req, res) => {
  const v = !!(req.body && req.body.available);
  await db.q("UPDATE cabines SET available=$2 WHERE id=$1", [req.cabine.id, v]);
  res.json({ available: v });
}));

app.post("/api/cabine/orders/:id/accept", needCabine(async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const c = req.cabine;
  if (c.cgu_version !== CONFIG.cguVersion) return fail(res, 409, "Acceptez d'abord les Conditions générales de partenariat.");
  if (!c.available) return fail(res, 409, "Passez en « Disponible » pour accepter des commandes.");
  const result = await db.tx(async (q) => {
    // Une cabine à la fois : on verrouille la ligne de la cabine
    await q("SELECT id FROM cabines WHERE id=$1 FOR UPDATE", [c.id]);
    const busy = await q(
      `SELECT 1 FROM orders WHERE cabine_id=$1 AND (status='attribuee' OR (status='a_verifier' AND incident='delai')) LIMIT 1`,
      [c.id]);
    if (busy.rows.length) return { error: "Terminez d'abord votre commande en cours." };
    // Verrouillage : une seule cabine peut passer la commande de "disponible" à "attribuee"
    const r = await q(
      `UPDATE orders SET status='attribuee', cabine_id=$2, accepted_at=now(), updated_at=now()
       WHERE id=$1 AND status='disponible' AND operator = ANY($3) RETURNING *`,
      [id, c.id, cabineOps(c)]);
    if (!r.rows[0]) return { error: "Commande déjà attribuée." };
    await logEvent(q, id, "cabine:" + c.id, "acceptee");
    return { order: r.rows[0] };
  });
  if (result.error) return fail(res, 409, result.error);
  res.json(cabineOrderView(result.order, true));
}));

app.post("/api/cabine/orders/:id/done", needCabine(async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const ref = String((req.body && req.body.reference) || "").trim().slice(0, 80);
  if (ref.length < 3) return fail(res, 400, "Entrez la référence de la transaction.");
  const r = await db.q(
    `UPDATE orders SET status='effectuee', reference=$3, incident=NULL, done_at=now(), updated_at=now()
     WHERE id=$1 AND cabine_id=$2 AND (status='attribuee' OR (status='a_verifier' AND incident='delai'))
     RETURNING *`, [id, req.cabine.id, ref]);
  if (!r.rows[0]) return fail(res, 409, "Cette commande ne vous est plus attribuée.");
  await logEvent(db.q, id, "cabine:" + req.cabine.id, "recharge_faite", ref);
  res.json(cabineOrderView(r.rows[0], true));
}));

app.get("/api/cabine/gains", needCabine(async (req, res) => {
  const id = req.cabine.id;
  const tot = await db.q(
    `SELECT
       COUNT(*) FILTER (WHERE status='terminee')::int AS terminees,
       COALESCE(SUM(amount) FILTER (WHERE status='terminee'),0)::int AS avance,
       COALESCE(SUM(commission) FILTER (WHERE status='terminee'),0)::int AS commissions,
       COUNT(*) FILTER (WHERE status='terminee' AND confirmed_at::date = now()::date)::int AS terminees_jour,
       COALESCE(SUM(amount + commission) FILTER (WHERE status='terminee' AND confirmed_at::date = now()::date),0)::int AS du_jour,
       COALESCE(SUM(amount + commission) FILTER (WHERE status='effectuee'),0)::int AS en_attente
     FROM orders WHERE cabine_id=$1`, [id]);
  const regle = await db.q("SELECT COALESCE(SUM(amount),0)::int AS regle FROM settlements WHERE cabine_id=$1", [id]);
  const recent = await db.q(
    `SELECT * FROM orders WHERE cabine_id=$1 AND status IN ('terminee','effectuee','a_verifier')
     ORDER BY COALESCE(confirmed_at, done_at, accepted_at) DESC LIMIT 30`, [id]);
  const regs = await db.q("SELECT * FROM settlements WHERE cabine_id=$1 ORDER BY created_at DESC LIMIT 20", [id]);
  const t = tot.rows[0];
  const du = t.avance + t.commissions;
  res.json({
    ...t, du, regle: regle.rows[0].regle, reste: du - regle.rows[0].regle,
    nonHonorees: req.cabine.non_honorees, seuilNonHonorees: CONFIG.seuilNonHonorees,
    recent: recent.rows.map((o) => cabineOrderView(o, false)),
    reglements: regs.rows
  });
}));

// ------------------------------------------------------------------ administration
app.post("/api/admin/login", wrap(async (req, res) => {
  if (!ADMIN_PASSWORD) return fail(res, 503, "Ajoutez la variable ADMIN_PASSWORD dans Railway pour activer l'administration.");
  if (blocked("admin:" + req.ip, 10)) return fail(res, 429, "Trop d'essais. Attendez 15 minutes.");
  const pwd = String((req.body && req.body.password) || "");
  if (!safeEqual(pwd, ADMIN_PASSWORD)) { hit("admin:" + req.ip, 15 * 60e3); return fail(res, 401, "Mot de passe incorrect."); }
  const token = newToken();
  await db.q("INSERT INTO sessions(token, role, expires_at) VALUES ($1,'admin', now() + interval '7 days')", [token]);
  res.json({ token });
}));

app.get("/api/admin/status", needAdmin(async (req, res) => {
  const online = await db.q(
    `SELECT COUNT(*) FILTER (WHERE active AND available AND last_seen_at > now() - interval '30 seconds')::int AS n,
            COUNT(*) FILTER (WHERE pending)::int AS attente FROM cabines`);
  res.json({ persistent: db.persistent, mode: db.mode, cabinesEnLigne: online.rows[0].n, cabinesEnAttente: online.rows[0].attente, delai: DELAI,
    commandesOuvertes, autoLiberation, plafondAuto, autoParJour: AUTO_PAR_JOUR,
    notifWhatsApp: !!(process.env.CALLMEBOT_PHONE && process.env.CALLMEBOT_APIKEY) });
}));

app.post("/api/admin/settings", needAdmin(async (req, res) => {
  const b = req.body || {};
  if (typeof b.commandesOuvertes === "boolean") {
    await saveSetting("commandes_ouvertes", b.commandesOuvertes ? "1" : "0");
    commandesOuvertes = b.commandesOuvertes;
  }
  if (typeof b.autoLiberation === "boolean") {
    await saveSetting("auto_liberation", b.autoLiberation ? "1" : "0");
    autoLiberation = b.autoLiberation;
  }
  if (b.plafondAuto !== undefined) {
    const v = Number.parseInt(b.plafondAuto, 10);
    if (!Number.isInteger(v) || v < 100 || v > 50000) return fail(res, 400, "Plafond entre 100 et 50 000 F.");
    await saveSetting("plafond_auto", v);
    plafondAuto = v;
  }
  res.json({ commandesOuvertes, autoLiberation, plafondAuto });
}));

app.get("/api/admin/orders/:id/receipt", needAdmin(async (req, res) => {
  const r = await db.q("SELECT mime, data FROM receipts WHERE order_id=$1", [Number.parseInt(req.params.id, 10)]);
  if (!r.rows[0]) return fail(res, 404, "Pas de capture pour cette commande.");
  res.set("Content-Type", r.rows[0].mime).set("Cache-Control", "private, no-store").send(Buffer.from(r.rows[0].data));
}));

app.get("/api/admin/blocked", needAdmin(async (req, res) => {
  const r = await db.q("SELECT phone, reason, order_id, created_at FROM blocked ORDER BY created_at DESC LIMIT 200");
  res.json(r.rows);
}));
app.delete("/api/admin/blocked/:phone", needAdmin(async (req, res) => {
  await db.q("DELETE FROM blocked WHERE phone=$1", [String(req.params.phone)]);
  res.json({ ok: true });
}));

app.post("/api/admin/test-whatsapp", needAdmin(async (req, res) => {
  if (!process.env.CALLMEBOT_PHONE || !process.env.CALLMEBOT_APIKEY) return fail(res, 400, "Ajoutez CALLMEBOT_PHONE et CALLMEBOT_APIKEY dans les variables Railway.");
  const ok = await notifWhatsApp("✅ Allô Cabine : les notifications WhatsApp fonctionnent.");
  if (!ok) return fail(res, 502, "Envoi refusé. Vérifiez le numéro et la clé CallMeBot.");
  res.json({ ok: true });
}));

function adminOrderView(o) {
  return {
    ...cabineOrderView(o, true),
    fee: o.fee, total: o.total, commission: o.commission,
    wavePhone: o.wave_phone,
    paymentMethod: o.payment_method,
    payRef: o.pay_ref, payerPhone: o.payer_phone, autoPaid: o.auto_paid, checkedAt: o.checked_at, hasReceipt: !!o.has_receipt,
    cabineId: o.cabine_id, cabineName: o.cabine_name || null, cabinePhone: o.cabine_phone || null,
    statusLabel: STATUTS[o.status],
    paidClaimedAt: o.paid_claimed_at, paidAt: o.paid_at, cancelledAt: o.cancelled_at, confirmedBy: o.confirmed_by,
    updatedAt: o.updated_at
  };
}

app.get("/api/admin/orders", needAdmin(async (req, res) => {
  const sel = `SELECT o.*, c.name AS cabine_name, c.phone AS cabine_phone,
    EXISTS (SELECT 1 FROM receipts rc WHERE rc.order_id=o.id) AS has_receipt
    FROM orders o LEFT JOIN cabines c ON c.id=o.cabine_id`;
  const active = await db.q(
    `${sel} WHERE o.status IN ('paiement_a_verifier','disponible','attribuee','effectuee','a_verifier')
       OR (o.status='attente_paiement' AND o.created_at > now() - interval '48 hours')
     ORDER BY o.id DESC LIMIT 300`);
  const recent = await db.q(
    `${sel} WHERE o.status IN ('terminee','annulee') ORDER BY o.updated_at DESC LIMIT 50`);
  res.json({
    serverTime: new Date(),
    active: active.rows.map(adminOrderView),
    recent: recent.rows.map(adminOrderView)
  });
}));

app.post("/api/admin/orders/:id/action", needAdmin(async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const action = String((req.body && req.body.action) || "");
  const rules = {
    // Paiement vérifié dans Wave : la commande est envoyée aux cabines
    paiement_recu: { from: ["attente_paiement", "paiement_a_verifier", "annulee"],
      set: "status='disponible', paid_at=now(), incident=NULL, cancelled_at=NULL" },
    // Commande refusée ou remboursée
    annuler: { from: ["attente_paiement", "paiement_a_verifier", "disponible", "a_verifier"],
      set: "status='annulee', incident='admin', cancelled_at=now()" },
    // Vérifié que la recharge n'a PAS été faite : on la redonne aux cabines
    remettre_disponible: { from: ["a_verifier"],
      set: "status='disponible', cabine_id=NULL, accepted_at=NULL, reference=NULL, incident=NULL, done_at=NULL" },
    // Vérifié que la cabine a bien rechargé (délai dépassé) : on attend la confirmation du client
    recharge_faite: { from: ["a_verifier"], incident: "delai",
      set: "status='effectuee', incident=NULL, done_at=now()" },
    // Le client s'est trompé, ou ne répond pas : on termine
    terminer: { from: ["effectuee", "a_verifier"],
      set: "status='terminee', incident=NULL, confirmed_at=now(), confirmed_by='admin'" }
  };
  // Contrôle a posteriori d'une commande envoyée automatiquement : paiement vu dans Wave / Orange Money
  if (action === "paiement_controle") {
    const r = await db.q("UPDATE orders SET checked_at=now(), updated_at=now() WHERE id=$1 AND auto_paid RETURNING *", [id]);
    if (!r.rows[0]) return fail(res, 409, "Commande introuvable.");
    await logEvent(db.q, id, "admin", "paiement_controle");
    return res.json(adminOrderView(r.rows[0]));
  }
  // Faux paiement : on bloque les numéros du client, et on annule si aucune cabine n'a encore rechargé
  if (action === "faux_paiement") {
    const chk = await db.q("SELECT * FROM orders WHERE id=$1", [id]);
    const o = chk.rows[0];
    if (!o) return fail(res, 404, "Commande introuvable.");
    for (const ph of new Set([o.payer_phone, o.wave_phone, o.phone].filter(Boolean))) {
      await db.q(`INSERT INTO blocked(phone, reason, order_id) VALUES ($1, 'faux paiement', $2) ON CONFLICT (phone) DO NOTHING`, [ph, id]);
    }
    const r = await db.q(
      `UPDATE orders SET status='annulee', incident='faux_paiement', cancelled_at=now(), checked_at=now(), updated_at=now()
       WHERE id=$1 AND status IN ('attente_paiement','paiement_a_verifier','disponible') RETURNING *`, [id]);
    await logEvent(db.q, id, "admin", "faux_paiement");
    const fin = r.rows[0] || (await db.q("UPDATE orders SET checked_at=now() WHERE id=$1 RETURNING *", [id])).rows[0];
    return res.json({ ...adminOrderView(fin), dejaRechargee: !r.rows[0] });
  }
  const rule = rules[action];
  if (!rule) return fail(res, 400, "Action inconnue.");
  if (action === "paiement_recu") {
    const chk = await db.q("SELECT status, incident FROM orders WHERE id=$1", [id]);
    const o = chk.rows[0];
    if (o && o.status === "annulee" && !["expiree", "client"].includes(o.incident)) {
      return fail(res, 409, "Cette commande a été annulée par l'administration.");
    }
  }
  if (action === "terminer") {
    const chk = await db.q("SELECT status, incident, cabine_id FROM orders WHERE id=$1", [id]);
    const o = chk.rows[0];
    if (o && o.status === "a_verifier" && (o.incident !== "non_recu" || !o.cabine_id)) {
      return fail(res, 409, "Action impossible sur cette commande.");
    }
  }
  // Une commande redonnée aux cabines après vérification compte comme « non honorée » pour la cabine qui l'avait
  let fautive = null;
  if (action === "remettre_disponible") {
    const chk = await db.q("SELECT cabine_id FROM orders WHERE id=$1 AND status='a_verifier'", [id]);
    fautive = chk.rows[0] ? chk.rows[0].cabine_id : null;
  }
  const extra = rule.incident ? " AND incident=$3" : "";
  const params = rule.incident ? [id, rule.from, rule.incident] : [id, rule.from];
  const r = await db.q(
    `UPDATE orders SET ${rule.set}, updated_at=now() WHERE id=$1 AND status = ANY($2)${extra} RETURNING *`, params);
  if (!r.rows[0]) return fail(res, 409, "La commande a changé entre-temps. Actualisez.");
  await logEvent(db.q, id, "admin", action);
  if (fautive) {
    const c = await db.q("UPDATE cabines SET non_honorees = non_honorees + 1 WHERE id=$1 RETURNING non_honorees", [fautive]);
    const n = c.rows[0] ? c.rows[0].non_honorees : 0;
    await logEvent(db.q, id, "systeme", "non_honoree", `cabine ${fautive} : ${n}/${CONFIG.seuilNonHonorees}`);
    if (n >= CONFIG.seuilNonHonorees) {
      await db.q("UPDATE cabines SET active=FALSE, available=FALSE WHERE id=$1", [fautive]);
      await db.q("DELETE FROM sessions WHERE role='cabine' AND cabine_id=$1", [fautive]);
      await logEvent(db.q, id, "systeme", "cabine_retiree", `cabine ${fautive}`);
    }
  }
  res.json(adminOrderView(r.rows[0]));
}));

app.get("/api/admin/cabines", needAdmin(async (req, res) => {
  const r = await db.q(
    `SELECT c.id, c.name, c.phone, c.operators, c.active, c.available, c.last_seen_at, c.created_at,
       c.pending, c.gerant, c.commune, c.wave_phone, c.reunion, c.non_honorees, c.cgu_version, c.cgu_accepted_at,
       (c.available AND c.last_seen_at > now() - interval '30 seconds') AS en_ligne
     FROM cabines c ORDER BY c.pending DESC, c.id`);
  res.json({ seuilNonHonorees: CONFIG.seuilNonHonorees, cguVersion: CONFIG.cguVersion, cabines: r.rows });
}));

function cleanOps(list) {
  const ops = (Array.isArray(list) ? list : []).filter((k) => OPS[k]);
  return ops.length ? ops.join(",") : null;
}

app.post("/api/admin/cabines", needAdmin(async (req, res) => {
  const b = req.body || {};
  const name = String(b.name || "").trim().slice(0, 60);
  const phone = ciPhone(b.phone);
  const pin = String(b.pin || "");
  const ops = cleanOps(b.operators);
  if (!name) return fail(res, 400, "Nom de la cabine requis.");
  if (!phone) return fail(res, 400, "Numéro ivoirien invalide.");
  if (!/^\d{4,6}$/.test(pin)) return fail(res, 400, "Code de 4 à 6 chiffres.");
  if (!ops) return fail(res, 400, "Choisissez au moins un opérateur.");
  const salt = crypto.randomBytes(16).toString("hex");
  try {
    const r = await db.q(
      `INSERT INTO cabines(name, phone, pin_hash, pin_salt, operators) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [name, phone, hashPin(pin, salt), salt, ops]);
    res.json({ id: r.rows[0].id });
  } catch (e) {
    if (String(e.message).includes("unique") || e.code === "23505") return fail(res, 409, "Ce numéro a déjà une cabine.");
    throw e;
  }
}));

app.patch("/api/admin/cabines/:id", needAdmin(async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const b = req.body || {};
  if (b.decision === "valider") {
    const r = await db.q("UPDATE cabines SET pending=FALSE, active=TRUE WHERE id=$1 AND pending RETURNING id", [id]);
    if (!r.rows[0]) return fail(res, 409, "Cette demande a déjà été traitée.");
    return res.json({ ok: true });
  }
  if (b.decision === "refuser") {
    const r = await db.q("DELETE FROM cabines WHERE id=$1 AND pending RETURNING id", [id]);
    if (!r.rows[0]) return fail(res, 409, "Cette demande a déjà été traitée.");
    return res.json({ ok: true });
  }
  if (typeof b.active === "boolean") {
    await db.q("UPDATE cabines SET active=$2, available = available AND $2 WHERE id=$1", [id, b.active]);
    // Réactiver une cabine remet son compteur de commandes non honorées à zéro
    if (b.active) await db.q("UPDATE cabines SET non_honorees=0 WHERE id=$1", [id]);
    if (!b.active) await db.q("DELETE FROM sessions WHERE role='cabine' AND cabine_id=$1", [id]);
  }
  if (b.infos) {
    const f = b.infos;
    const name = String(f.name || "").trim().slice(0, 60);
    const gerant = String(f.gerant || "").trim().slice(0, 60);
    const commune = String(f.commune || "").trim().slice(0, 60);
    const phone = ciPhone(f.phone);
    const wave = f.wave_phone ? ciPhone(f.wave_phone) : phone;
    if (!name) return fail(res, 400, "Nom de la cabine requis.");
    if (!phone) return fail(res, 400, "Numéro de la cabine invalide (10 chiffres, 01, 05 ou 07).");
    if (!wave) return fail(res, 400, "Numéro Wave invalide (10 chiffres, 01, 05 ou 07).");
    try {
      const r = await db.q("UPDATE cabines SET name=$2, gerant=$3, commune=$4, phone=$5, wave_phone=$6 WHERE id=$1 RETURNING id",
        [id, name, gerant || null, commune || null, phone, wave]);
      if (!r.rows[0]) return fail(res, 404, "Cabine introuvable.");
    } catch (e) {
      if (String(e.message).includes("unique") || e.code === "23505") return fail(res, 409, "Ce numéro est déjà utilisé par une autre cabine.");
      throw e;
    }
  }
  if (b.operators) {
    const ops = cleanOps(b.operators);
    if (!ops) return fail(res, 400, "Choisissez au moins un opérateur.");
    await db.q("UPDATE cabines SET operators=$2 WHERE id=$1", [id, ops]);
  }
  if (b.pin !== undefined) {
    const pin = String(b.pin);
    if (!/^\d{4,6}$/.test(pin)) return fail(res, 400, "Code de 4 à 6 chiffres.");
    const salt = crypto.randomBytes(16).toString("hex");
    await db.q("UPDATE cabines SET pin_hash=$2, pin_salt=$3 WHERE id=$1", [id, hashPin(pin, salt), salt]);
    await db.q("DELETE FROM sessions WHERE role='cabine' AND cabine_id=$1", [id]);
  }
  res.json({ ok: true });
}));

// Supprimer une cabine (erreur d'inscription). Une cabine qui a déjà traité des commandes
// ou reçu des règlements est gardée pour l'historique : on la désactive à la place.
app.delete("/api/admin/cabines/:id", needAdmin(async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const used = await db.q(
    `SELECT (SELECT COUNT(*) FROM orders WHERE cabine_id=$1)::int AS cmd,
            (SELECT COUNT(*) FROM settlements WHERE cabine_id=$1)::int AS reg`, [id]);
  const u = used.rows[0];
  if (u.cmd || u.reg) return fail(res, 409, `Cette cabine a déjà ${u.cmd} commande(s) et ${u.reg} règlement(s) : elle ne peut pas être supprimée. Désactivez-la plutôt.`);
  await db.q("DELETE FROM sessions WHERE role='cabine' AND cabine_id=$1", [id]);
  const r = await db.q("DELETE FROM cabines WHERE id=$1 RETURNING id", [id]);
  if (!r.rows[0]) return fail(res, 404, "Cabine introuvable.");
  res.json({ ok: true });
}));

app.get("/api/admin/settlements", needAdmin(async (req, res) => {
  const r = await db.q(
    `SELECT c.id, c.name, c.phone, c.wave_phone,
       COALESCE((SELECT SUM(amount + commission) FROM orders WHERE cabine_id=c.id AND status='terminee'),0)::int AS du,
       COALESCE((SELECT SUM(amount + commission) FROM orders WHERE cabine_id=c.id AND status='effectuee'),0)::int AS en_attente,
       COALESCE((SELECT SUM(amount) FROM settlements WHERE cabine_id=c.id),0)::int AS regle
     FROM cabines c WHERE NOT c.pending ORDER BY c.id`);
  const hist = await db.q(
    `SELECT s.*, c.name FROM settlements s JOIN cabines c ON c.id=s.cabine_id ORDER BY s.created_at DESC LIMIT 50`);
  res.json({
    tauxReglement: CONFIG.tauxReglement,
    cabines: r.rows.map((x) => ({ ...x, reste: x.du - x.regle })),
    historique: hist.rows
  });
}));

app.post("/api/admin/settlements", needAdmin(async (req, res) => {
  const b = req.body || {};
  const cabineId = Number.parseInt(b.cabineId, 10);
  const amount = Number.parseInt(b.amount, 10);
  if (!cabineId || !Number.isInteger(amount) || amount <= 0) return fail(res, 400, "Montant invalide.");
  const c = await db.q("SELECT id FROM cabines WHERE id=$1", [cabineId]);
  if (!c.rows[0]) return fail(res, 404, "Cabine introuvable.");
  await db.q("INSERT INTO settlements(cabine_id, amount, method, reference) VALUES ($1,$2,$3,$4)",
    [cabineId, amount, String(b.method || "").slice(0, 30), String(b.reference || "").slice(0, 80)]);
  res.json({ ok: true });
}));

app.get("/api/admin/summary", needAdmin(async (req, res) => {
  const days = Number.parseInt(req.query.days, 10) || 0;
  const since = days ? `AND confirmed_at >= date_trunc('day', now()) - ($1 * interval '1 day') + interval '1 day'` : "";
  const params = days ? [days] : [];
  const t = await db.q(
    `SELECT COUNT(*)::int AS commandes,
       COALESCE(SUM(total),0)::int AS encaisse,
       COALESCE(SUM(amount),0)::int AS recharges,
       COALESCE(SUM(fee),0)::int AS frais_service,
       COALESCE(SUM(commission),0)::int AS commissions
     FROM orders WHERE status='terminee' ${since}`, params);
  const sinceCreated = days ? `AND created_at >= date_trunc('day', now()) - ($1 * interval '1 day') + interval '1 day'` : "";
  const other = await db.q(
    `SELECT
       COUNT(*) FILTER (WHERE status='annulee')::int AS annulees,
       COUNT(*) FILTER (WHERE status='a_verifier')::int AS incidents,
       COUNT(*) FILTER (WHERE status IN ('disponible','attribuee','effectuee','paiement_a_verifier'))::int AS en_cours
     FROM orders WHERE TRUE ${sinceCreated}`, params);
  const x = t.rows[0];
  const fraisEncaissement = Math.round(x.encaisse * CONFIG.tauxEncaissement);
  const fraisReglement = Math.round((x.recharges + x.commissions) * CONFIG.tauxReglement);
  res.json({
    ...x, ...other.rows[0],
    tauxEncaissement: CONFIG.tauxEncaissement, tauxReglement: CONFIG.tauxReglement,
    fraisEncaissement, fraisReglement,
    duCabines: x.recharges + x.commissions,
    margeNette: x.frais_service - fraisEncaissement - fraisReglement - x.commissions
  });
}));

// ------------------------------------------------------------------ pages
app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] }));
app.get("/health", (req, res) => res.json({ ok: true, base: db.mode }));
app.use((req, res) => {
  if (req.path.startsWith("/api/")) return fail(res, 404, "Introuvable.");
  res.status(404).sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`${CONFIG.nomService} en ligne sur le port ${PORT} (base ${db.mode})`);
});
