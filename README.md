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

## Déploiement sur Vercel

Le frontend Vite est servi depuis `dist/`. La fonction `api/[...path].ts` expose l’API NestJS sur le même domaine (`/api/*`), notamment le webhook GeniusPay. En production, le frontend utilise automatiquement son propre domaine comme origine d’API; en local il continue d’utiliser `http://localhost:3000`. La route GeniusPay à enregistrer est `https://VOTRE-DOMAINE/api/webhooks/geniuspay`.

Vercel doit disposer des variables serveur runtime : `DATABASE_URL`, `JWT_SECRET`, `OTP_HASH_SECRET`, `APP_URL=https://myevent-topaz.vercel.app`, `GENIUSPAY_BASE_URL`, `GENIUSPAY_ENVIRONMENT`, `GENIUSPAY_API_KEY`, `GENIUSPAY_API_SECRET`, `GENIUSPAY_CURRENCY` et `GENIUSPAY_WEBHOOK_SECRET`. Pour les photos, ajoute `SUPABASE_URL`, la clé secrète API `SUPABASE_SECRET_KEY` (préfixe `sb_secret_`; l’ancienne `SUPABASE_SERVICE_ROLE_KEY` reste compatible) et `SUPABASE_STORAGE_BUCKET=event-photos`. Ces clés restent côté serveur. Ajoute aussi les variables SMTP pour l’inscription par e-mail. Le secret webhook se nomme `GENIUSPAY_WEBHOOK_SECRET` et doit correspondre à l’environnement sélectionné dans `GENIUSPAY_ENVIRONMENT` (`sandbox` ou `live`). Les variables `GENIUSPAY_API_KEY` et `GENIUSPAY_API_SECRET` doivent être celles du même environnement. Ne préfixe aucun secret avec `VITE_`.

## Connexion par e-mail

L’OTP de production est envoyé par SMTP. Renseigne `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` et `SMTP_FROM`, puis mets `OTP_DEV_MODE=false`. Remplace également `JWT_SECRET` et `OTP_HASH_SECRET` par des secrets aléatoires. Les routes sont `POST /api/auth/request-code`, `POST /api/auth/verify-code` et `GET /api/auth/me`; un code expire après cinq minutes.

Les comptes existants ayant seulement un numéro doivent être associés à une adresse e-mail avant de pouvoir se connecter avec ce nouvel écran. Pour attribuer le rôle administrateur à un compte initial, renseigne `ADMIN_EMAIL` avant `npm run db:seed`.

## Paiements GeniusPay et crédit E-Bucks

La page « Mon argent » permet de payer par Mobile Money pour créditer le portefeuille en E-Bucks après confirmation GeniusPay. Les paiements vont de 1 000 à 1 000 000 FC. Le formulaire permet l’auto-détection, M-Pesa/Vodacom, Airtel Money et Orange Money en RDC. Configure côté serveur `GENIUSPAY_BASE_URL` (base `https://geniuspay.ci/api/v1/merchant`), `GENIUSPAY_ENVIRONMENT` (`sandbox` ou `live`), `GENIUSPAY_API_KEY`, `GENIUSPAY_API_SECRET`, `GENIUSPAY_WEBHOOK_SECRET` et `GENIUSPAY_CURRENCY` (`USD` côté GeniusPay en RDC). `APP_URL` doit être l’origine publique HTTPS (`https://myevent-topaz.vercel.app`) afin que GeniusPay accepte les URLs de retour. Le serveur retire les guillemets accidentels et utilise l’URL de production Vercel si `APP_URL` est invalide. GeniusPay attend `X-API-Key` et `X-API-Secret`; les clés sandbox commencent par `pk_sandbox_` et `sk_sandbox_`, les clés de production par `pk_live_` et `sk_live_`. En production, le mode est déterminé par le préfixe de la paire de clés (la paire doit venir du même compte et du même environnement), même si `GENIUSPAY_ENVIRONMENT` n’a pas été mis à jour. L’API complète automatiquement l’endpoint `/payments`. Configure dans GeniusPay le webhook public `POST /api/webhooks/geniuspay` et son secret côté serveur; compare ce secret à celui configuré dans le tableau de bord, car sa présence seule ne prouve pas qu’il correspond. GeniusPay transmet l’environnement dans l’en-tête `X-Webhook-Environment` ou dans le corps. Seul un webhook signé, récent et du même environnement crédite le portefeuille. Dans Administration → Paramètres, « Vérifier les clés » appelle le contrôle du compte GeniusPay en lecture seule et ne déclenche aucun paiement. La page Mon argent accepte un montant en CDF ou en USD. Le taux my.event est fixé à 1 USD = 2 300 FC; GeniusPay reçoit un montant USD arrondi au centime. Après confirmation du webhook, le portefeuille crédite les E-Bucks équivalents et déduit la commission active.

Pour essayer le vrai sandbox en local, expose temporairement l’API sur une URL HTTPS publique avec un tunnel, puis enregistre cette URL comme webhook GeniusPay. Garde `APP_URL` sur l’adresse locale du frontend pour le retour après paiement, `WEB_ORIGIN` doit autoriser son origine, et `VITE_API_URL` doit pointer vers l’API joignable depuis le navigateur. GeniusPay ne peut pas appeler directement `localhost`. Remplace les clés sandbox par les clés live et mets `GENIUSPAY_ENVIRONMENT=live` uniquement sur l’environnement de production; ne réutilise jamais le secret webhook live en local.

Le retour de paiement utilise `APP_URL`. Les clés GeniusPay et SMTP restent côté serveur et ne doivent jamais être placées dans les variables `VITE_*`.

## Stands numériques

À l’étape de création d’événement, l’organisateur peut saisir jusqu’à huit noms de stands. Après création, my.event affiche pour chacun un lien public et un lien privé à transmettre à son gérant. Le gérant peut changer la description et l’affiche/menu à partir d’une URL d’image, ajouter des articles avec prix et photo, puis masquer ou afficher les articles. Les images sont actuellement renseignées par lien HTTPS; le téléversement direct vers Supabase Storage reste à connecter.

Routes : `POST /api/organizer/events/:eventId/stands`, `GET /api/stands/:slug`, `GET/PATCH /api/stands/:slug/manage`, `POST /api/stands/:slug/manage/items` et `PATCH /api/stands/:slug/manage/items/:itemId`. Le lien de gestion contient un jeton privé; il faut le transmettre uniquement au gérant concerné. La page publique du stand est visible quand l’événement est publié.

## Événements et billets

Lors de la création d’un événement, l’organisateur peut joindre jusqu’à quatre photos JPG, PNG ou WebP. Elles sont redimensionnées et compressées dans le navigateur, puis téléversées dans Supabase Storage pour les afficher dans les événements publics et l’écran de validation. Après mise à jour du code, applique les migrations sur la base avec `npx prisma migrate deploy`, puis redémarre l’API.

Les photos d’événement sont téléversées par l’API dans Supabase Storage; seule leur URL publique est gardée dans PostgreSQL. Configure `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (clé `sb_secret_` recommandée) et `SUPABASE_STORAGE_BUCKET` dans l’environnement de l’API; `SUPABASE_SERVICE_ROLE_KEY` fonctionne encore pour les projets utilisant l’ancienne clé. Le bucket est créé et rendu public en lecture par l’API au premier téléversement; les fichiers acceptés sont JPG, PNG et WebP. Après configuration, exécute `npm run storage:migrate-event-photos` pour déplacer les anciennes photos encodées dans la base. Ne place jamais la clé secrète dans une variable `VITE_*` ni dans le navigateur.

L’organisateur crée un événement avec `POST /api/organizer/events`, le modifie avec `PATCH /api/organizer/events/:id` et l’envoie en validation avec `POST /api/organizer/events/:id/submit`. La modération utilise `GET /api/admin/events` et `PATCH /api/admin/events/:id/review`. Portefeuille et billets : `GET /api/wallet`, `GET /api/tickets/mine`, `POST /api/tickets/purchase` et `POST /api/tickets/scan`. Les routes privées requièrent un jeton Bearer et les rôles appropriés.

Avant le déploiement, désactive les réglages OTP de démonstration, ajoute les secrets SMTP/GeniusPay, vérifie les URL publiques et exécute `npm run build`.
