// =====================================================================
//  CATALOGUE DES FORFAITS — à mettre à jour quand les opérateurs changent leurs offres
//  cat : "internet" ou "reseaux" (réseaux sociaux)
//  Le client peut aussi choisir « Autre offre » pour toute offre absente de la liste.
// =====================================================================
export default {
  // Source : site Orange CI (promos, 08/12/2026) et comparatif phonerol.com (mis à jour le 01/04/2026)
  // À VÉRIFIER au #144# ou sur Max it : Orange ne publie pas sa grille complète en ligne.
  orange: [
    { id: "o-i-200",   cat: "internet", nom: "Pass 220 Mo",        detail: "2 jours",             prix: 200 },
    { id: "o-i-1000",  cat: "internet", nom: "Pass 1,5 Go",        detail: "7 jours",             prix: 1000 },
    { id: "o-i-max1000", cat: "internet", nom: "Pass Max it 4 Go", detail: "7 jours",             prix: 1000 },
    { id: "o-i-2500",  cat: "internet", nom: "Pass 3,5 Go",        detail: "30 jours",            prix: 2500 },
    { id: "o-m-2500",  cat: "internet", nom: "Pass Urbain 7 Go + 200 min", detail: "7 jours, appels et internet", prix: 2500 },
    { id: "o-i-5000",  cat: "internet", nom: "Pass 7,2 Go",        detail: "30 jours",            prix: 5000 },
    { id: "o-i-10000", cat: "internet", nom: "Pass 15 Go",         detail: "30 jours",            prix: 10000 },
    { id: "o-i-20000", cat: "internet", nom: "Pass 36 Go",         detail: "30 jours",            prix: 20000 },
    { id: "o-n-250",   cat: "internet", nom: "Pass Nuit 2 Go",     detail: "de 22 h à 7 h",       prix: 250 },
    { id: "o-r-300a",  cat: "reseaux",  nom: "Réseaux sociaux 450 Mo", detail: "3 jours · WhatsApp, Facebook, YouTube…", prix: 300 },
    { id: "o-r-300b",  cat: "reseaux",  nom: "TikTok + WhatsApp 600 Mo", detail: "7 jours",       prix: 300 },
    { id: "o-r-500",   cat: "reseaux",  nom: "Réseaux sociaux illimité", detail: "1 jour · sans TikTok", prix: 500 },
    { id: "o-r-500b",  cat: "reseaux",  nom: "Pass Spécial RS 1,5 Go", detail: "7 jours · tous réseaux sociaux", prix: 500 },
    { id: "o-r-800",   cat: "reseaux",  nom: "Réseaux sociaux illimité + TikTok", detail: "1 jour", prix: 800 }
  ],

  // Source : site officiel mtn.ci (offre internet mobile, code *105*6#) et phonerol.com (nuit, réseaux sociaux, 01/04/2026)
  mtn: [
    { id: "m-i-150",   cat: "internet", nom: "Pass 150 Mo",  detail: "1 jour",   prix: 150 },
    { id: "m-i-200",   cat: "internet", nom: "Pass 220 Mo",  detail: "2 jours",  prix: 200 },
    { id: "m-i-300",   cat: "internet", nom: "Pass 340 Mo",  detail: "3 jours",  prix: 300 },
    { id: "m-i-400",   cat: "internet", nom: "Pass 450 Mo",  detail: "3 jours",  prix: 400 },
    { id: "m-i-500",   cat: "internet", nom: "Pass 750 Mo",  detail: "3 jours",  prix: 500 },
    { id: "m-i-1000",  cat: "internet", nom: "Pass 1,2 Go",  detail: "7 jours",  prix: 1000 },
    { id: "m-i-1500",  cat: "internet", nom: "Pass 2,2 Go",  detail: "7 jours",  prix: 1500 },
    { id: "m-i-1800",  cat: "internet", nom: "Pass 2 Go",    detail: "30 jours", prix: 1800 },
    { id: "m-i-2000",  cat: "internet", nom: "Pass 2,5 Go",  detail: "30 jours", prix: 2000 },
    { id: "m-i-2500",  cat: "internet", nom: "Pass 3,5 Go",  detail: "30 jours", prix: 2500 },
    { id: "m-i-5000",  cat: "internet", nom: "Pass 7,2 Go",  detail: "30 jours", prix: 5000 },
    { id: "m-i-10000", cat: "internet", nom: "Pass 15 Go",   detail: "30 jours", prix: 10000 },
    { id: "m-i-15000", cat: "internet", nom: "Pass 30 Go",   detail: "30 jours", prix: 15000 },
    { id: "m-n-150",   cat: "internet", nom: "Pass Nuit 500 Mo", detail: "de 23 h à 7 h", prix: 150 },
    { id: "m-n-200",   cat: "internet", nom: "Pass Nuit 2 Go + 30 min", detail: "de 23 h à 7 h, appels locaux", prix: 200 },
    { id: "m-r-150",   cat: "reseaux",  nom: "Réseaux sociaux illimité", detail: "12 heures", prix: 150 },
    { id: "m-r-300",   cat: "reseaux",  nom: "Réseaux sociaux illimité", detail: "24 heures", prix: 300 },
    { id: "m-r-500",   cat: "reseaux",  nom: "Réseaux sociaux illimité", detail: "42 heures", prix: 500 }
  ],

  // Source : site officiel moov-africa.ci (forfaits classics, Data Folie et spéciaux, 08/12/2026)
  moov: [
    { id: "v-i-150",   cat: "internet", nom: "Forfait 150 Mo",  detail: "2 jours",  prix: 150 },
    { id: "v-i-200",   cat: "internet", nom: "Forfait 220 Mo",  detail: "2 jours",  prix: 200 },
    { id: "v-i-300",   cat: "internet", nom: "Forfait 400 Mo",  detail: "2 jours",  prix: 300 },
    { id: "v-i-500",   cat: "internet", nom: "Forfait 750 Mo",  detail: "3 jours",  prix: 500 },
    { id: "v-i-750",   cat: "internet", nom: "Forfait 1 Go",    detail: "7 jours",  prix: 750 },
    { id: "v-i-1000",  cat: "internet", nom: "Forfait 1,5 Go",  detail: "5 jours",  prix: 1000 },
    { id: "v-i-1500",  cat: "internet", nom: "Forfait 2,5 Go",  detail: "10 jours", prix: 1500 },
    { id: "v-i-2000",  cat: "internet", nom: "Forfait 3 Go",    detail: "30 jours", prix: 2000 },
    { id: "v-i-4900",  cat: "internet", nom: "Forfait 7,4 Go",  detail: "30 jours", prix: 4900 },
    { id: "v-i-9900",  cat: "internet", nom: "Forfait 20 Go",   detail: "30 jours", prix: 9900 },
    { id: "v-i-14900", cat: "internet", nom: "Forfait 30 Go",   detail: "30 jours", prix: 14900 },
    { id: "v-i-19900", cat: "internet", nom: "Forfait 45 Go",   detail: "30 jours", prix: 19900 },
    { id: "v-i-24000", cat: "internet", nom: "Forfait 150 Go",  detail: "30 jours", prix: 24000 },
    { id: "v-i-29000", cat: "internet", nom: "Forfait 300 Go",  detail: "30 jours", prix: 29000 },
    { id: "v-i-39000", cat: "internet", nom: "Forfait 400 Go",  detail: "30 jours", prix: 39000 },
    { id: "v-f-200",   cat: "internet", nom: "Data Folie 650 Mo", detail: "2 jours", prix: 200 },
    { id: "v-f-500",   cat: "internet", nom: "Data Folie 2 Go",   detail: "3 jours", prix: 500 },
    { id: "v-f-1000",  cat: "internet", nom: "Data Folie 4 Go",   detail: "7 jours", prix: 1000 },
    { id: "v-f-1500",  cat: "internet", nom: "Data Folie 6 Go",   detail: "7 jours", prix: 1500 },
    { id: "v-n-200",   cat: "internet", nom: "Forfait Nuit 2 Go + 30 min", detail: "de 23 h à 5 h", prix: 200 },
    { id: "v-r-200",   cat: "reseaux",  nom: "Réseaux sociaux 500 Mo", detail: "24 heures", prix: 200 },
    { id: "v-r-300",   cat: "reseaux",  nom: "TikTok 1 Go",    detail: "3 jours",  prix: 300 }
  ]
};
