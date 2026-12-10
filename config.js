// =====================================================================
//  RÉGLAGES DE RECHARGE EXPRESS — la seule partie à modifier
// =====================================================================
export default {
  nomService: "Allô Cabine",
  proprietaire: "TAPA CONSEIL",

  // Frais de service payés par le client (les 1 % de Wave sont déjà inclus)
  // jusqu'à "max" FCFA de recharge -> "frais" FCFA
  grilleFrais: [
    { max: 499,  frais: 55 },
    { max: 999,  frais: 115 },
    { max: 4999, frais: 200 },
    { max: 9999, frais: 300 }
  ],
  // Au-delà de la grille : frais calculés pour garder ce gain net après Wave et le paiement de la cabine
  gainNet: 100,
  tauxWave: 0.01,

  montantMinimum: 100,
  montantMaximum: 50000,
  montantsProposes: [200, 500, 1000, 2000, 5000, 10000],

  // Paiement client
  waveLienMarchand: "https://pay.wave.com/m/M_ci_PdQV2t0G8Dpm/c/ci/",
  numeroMarchandWave: "0504775774",
  // Deuxième moyen de paiement : lien marchand Orange Money (ouvre Max it au nom de TAPA CONSEIL)
  orangeMoneyLien: "https://multi.app.orange-money.com/app/v1/kapptivate/qrcode/odyssee/?id=codgen1-b747b27d68584fabaca3f179f7621725&v=1",
  // Numéro WhatsApp du service client (10 chiffres, sans +225)
  whatsappEquipe: "0160254102",

  // Conditions générales de partenariat : changer la date oblige les cabines à les accepter à nouveau
  cguVersion: "2026-12-09",
  // Nombre de commandes non honorées avant le retrait automatique d'une cabine
  seuilNonHonorees: 10,

  // Nombre de places proposées aux cabines partenaires (affiché sur la page d'inscription)
  placesPartenaires: 20,

  // Une commande non payée est annulée automatiquement après ce nombre d'heures
  expirationHeures: 3,

  // Temps laissé à une cabine pour faire la recharge après l'avoir acceptée
  delaiRechargeSecondes: 120,

  // Commission versée à la cabine en plus du montant de la recharge (FCFA par commande)
  // 0 = la cabine gagne déjà sa marge d'opérateur sur le crédit vendu
  commissionCabine: 0,

  // Pour le bilan : frais estimés des plateformes de paiement (à vérifier avec vos contrats)
  tauxEncaissement: 0.01, // ce que Wave retient sur le paiement du client
  tauxReglement: 0.01,    // ce que coûte le paiement des cabines

  operateurs: {
    orange: { nom: "Orange", prefixe: "07" },
    mtn:    { nom: "MTN",    prefixe: "05" },
    moov:   { nom: "Moov",   prefixe: "01" }
  }
};
