# my.event

Application mobile-first de billetterie pour la RDC. my.event by ThomasCorp propose les événements, les billets QR, le portefeuille E-Bucks, la connexion par e-mail et les pages de stands numériques.

## Lancer en local

```sh
npm install
Copy-Item .env.example .env
npm run db:validate
npm run db:generate
npm run db:migrate -- --name init
npm run dev:api
```

Dans un second terminal :

```sh
npm run dev
```

L’interface est disponible sur `http://localhost:5173` et l’API sur `http://localhost:3000`. En développement, l’OTP fixe `123456` peut être activé avec `OTP_DEV_MODE=true`. Le crédit E-Bucks de démonstration ne transfère pas d’argent réel.

Pour une base Supabase, configure `DATABASE_URL` avec l’URL de connexion adaptée à l’application et `DIRECT_URL` avec la connexion directe de la base, utilisée par Prisma Migrate. Applique ensuite les migrations avec `npm run db:migrate`. L’API NestJS doit tourner sur un hébergement Node.js accessible publiquement; le frontend peut être servi séparément. Configure `VITE_API_URL`, `WEB_ORIGIN` et `APP_URL` avec les adresses publiques correspondantes.

## Connexion par e-mail

L’OTP de production est envoyé par SMTP. Renseigne `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` et `SMTP_FROM`, puis mets `OTP_DEV_MODE=false`. Remplace également `JWT_SECRET` et `OTP_HASH_SECRET` par des secrets aléatoires. Les routes sont `POST /api/auth/request-code`, `POST /api/auth/verify-code` et `GET /api/auth/me`; un code expire après cinq minutes.

Les comptes existants ayant seulement un numéro doivent être associés à une adresse e-mail avant de pouvoir se connecter avec ce nouvel écran. Pour attribuer le rôle administrateur à un compte initial, renseigne `ADMIN_EMAIL` avant `npm run db:seed`.

## Dépôts GeniusPay

La page « Mon argent » demande le montant, le numéro Mobile Money et l’opérateur. Les dépôts acceptent de 1 000 à 1 000 000 FC. Configure côté serveur `GENIUSPAY_BASE_URL` (base `https://geniuspay.ci/api/v1/merchant`), `GENIUSPAY_ENVIRONMENT` (`sandbox` ou `live`), `GENIUSPAY_API_KEY`, `GENIUSPAY_API_SECRET`, `GENIUSPAY_WEBHOOK_SECRET` et `GENIUSPAY_CURRENCY` (`CDF` pour la RDC). GeniusPay attend `X-API-Key` et `X-API-Secret`; les clés sandbox commencent par `pk_sandbox_` et `sk_sandbox_`, les clés de production par `pk_live_` et `sk_live_`. L’API complète automatiquement l’endpoint `/payments`. Configure dans GeniusPay le webhook public `POST /api/webhooks/geniuspay` et son secret côté serveur. Seul un webhook signé, récent et du même environnement crédite le portefeuille. GeniusPay peut convertir le montant CDF en XOF dans son webhook; le portefeuille my.event crédite le montant FC demandé qui est conservé dans le paiement local. Sans les clés et le secret webhook, aucun dépôt réel ne démarre.

Le retour de paiement utilise `APP_URL`. Les clés GeniusPay et SMTP restent côté serveur et ne doivent jamais être placées dans les variables `VITE_*`.

## Stands numériques

À l’étape de création d’événement, l’organisateur peut saisir jusqu’à huit noms de stands. Après création, my.event affiche pour chacun un lien public et un lien privé à transmettre à son gérant. Le gérant peut changer la description et l’affiche/menu à partir d’une URL d’image, ajouter des articles avec prix et photo, puis masquer ou afficher les articles. Les images sont actuellement renseignées par lien HTTPS; le téléversement direct vers Supabase Storage reste à connecter.

Routes : `POST /api/organizer/events/:eventId/stands`, `GET /api/stands/:slug`, `GET/PATCH /api/stands/:slug/manage`, `POST /api/stands/:slug/manage/items` et `PATCH /api/stands/:slug/manage/items/:itemId`. Le lien de gestion contient un jeton privé; il faut le transmettre uniquement au gérant concerné. La page publique du stand est visible quand l’événement est publié.

## Événements et billets

L’organisateur crée un événement avec `POST /api/organizer/events`, le modifie avec `PATCH /api/organizer/events/:id` et l’envoie en validation avec `POST /api/organizer/events/:id/submit`. La modération utilise `GET /api/admin/events` et `PATCH /api/admin/events/:id/review`. Portefeuille et billets : `GET /api/wallet`, `GET /api/tickets/mine`, `POST /api/tickets/purchase` et `POST /api/tickets/scan`. Les routes privées requièrent un jeton Bearer et les rôles appropriés.

Avant le déploiement, désactive les réglages OTP de démonstration, ajoute les secrets SMTP/GeniusPay, vérifie les URL publiques et exécute `npm run build`.
