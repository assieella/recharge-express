# Recharge Express

Réseau de cabines partenaires pour la recharge de crédit (Orange, MTN, Moov) en Côte d'Ivoire.
Propriété de TAPA CONSEIL.

- `/` : espace client (commande, paiement Wave, suivi, confirmation de réception)
- `/cabine` : espace cabine (nouvelles commandes, accepter, recharger, gains)
- `/admin` : administration (paiements, incidents, cabines, règlements, bilan)

Réglages (frais, délai, lien Wave, taux) : `config.js`.
Catalogue des forfaits Orange, MTN, Moov : `offres.js`.

Variables Railway :
- `DATABASE_URL` : base PostgreSQL (`${{Postgres.DATABASE_URL}}`)
- `ADMIN_PASSWORD` : mot de passe de l'administration
