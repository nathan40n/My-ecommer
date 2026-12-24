# ហាងអនឡាញខ្មែរ

ហាងអនឡាញ mobile-first ប្រើ Node.js, Express និង SQLite។ ចំណុចប្រទាក់ជាភាសាខ្មែរ និងប្រើ Kantumruy Pro។

## តម្រូវការ

- Node.js 20 ឬថ្មីជាងនេះ
- npm

## ដំណើរការក្នុង local

```sh
npm install
cp .env.example .env
```

កែ `.env` ហើយកំណត់ `ADMIN_PASSWORD` និង `SESSION_SECRET` ជាតម្លៃខ្លាំង និងខុសគ្នា។ បន្ទាប់មក៖

```sh
npm start
```

បើក `http://localhost:3000` សម្រាប់ហាង និង `http://localhost:3000/admin.html` សម្រាប់អ្នកគ្រប់គ្រង។ SQLite database ត្រូវបានបង្កើតនៅ `data/shop.db` ដោយស្វ័យប្រវត្តិ។ រូបថតត្រូវបានរក្សាទុកក្នុង `public/uploads/`។

## API សំខាន់ៗ

- `GET /api/products` — បញ្ជីទំនិញ រួមមានប្រភេទ តម្លៃចាស់/ថ្មី ស្តុក និងរូបភាព។
- `POST /api/orders` — បង្កើតកុម្ម៉ង់; server គណនាតម្លៃ និងកាត់ស្តុកក្នុង transaction។
- `POST /api/admin/login`, `POST /api/admin/logout` — ចូល/ចេញពីផ្ទាំងអ្នកគ្រប់គ្រង។
- `/api/admin/products` — បន្ថែម កែ លុបទំនិញ និងបង្ហោះរូបភាព (ត្រូវការអ្នកគ្រប់គ្រង)។
- `GET /api/admin/orders`, `PATCH /api/admin/orders/:id/status` — មើលកុម្ម៉ង់ និងប្តូរស្ថានភាព។
- `GET /api/health` — health check។

ស្ថានភាព `paid` មិនអាចកំណត់តាមផ្ទាំងអ្នកគ្រប់គ្រងទេ។ វាត្រូវបន្ថែមដោយ webhook ដែលបានផ្ទៀងផ្ទាត់ពីអ្នកផ្តល់សេវាបង់ប្រាក់។

## Telegram

បង្កើត bot និងកំណត់ `TELEGRAM_BOT_TOKEN` និង `TELEGRAM_CHAT_ID` ក្នុង environment របស់ម៉ាស៊ីនមេ។ ការផ្ញើសារកើតឡើងក្រោយពេលកុម្ម៉ង់បានរក្សាទុក។ បើ Telegram មិនដំណើរការ កុម្ម៉ង់នៅតែរក្សាទុក ហើយកំហុសត្រូវបានកត់ក្នុង server log។

## ការទូទាត់ KHQR

មិនទាន់បើកការទូទាត់ពិតទេ។ មុន deploy ដើម្បីទទួលប្រាក់ ត្រូវជ្រើស ABA PayWay ឬអ្នកផ្តល់សេវាដែលមាន webhook, ទទួល merchant sandbox/production credentials និងអនុវត្តតាមឯកសារ API ផ្លូវការរបស់ពួកគេ។ Webhook ត្រូវផ្ទៀងផ្ទាត់ signature និងស្ថានភាពជាមួយ provider, ផ្គូផ្គង transaction reference និងចំនួនរៀល, ហើយធ្វើឱ្យ idempotent មុនកំណត់កុម្ម៉ង់ជា `paid`។ កុំទុកឱ្យ browser ឬអ្នកគ្រប់គ្រងកំណត់ `paid` ដោយខ្លួនឯង។

## ដាក់លើម៉ាស៊ីនមេ

1. បង្កើត DNS `A`/`AAAA` record ឱ្យឈ្មោះដែនចង្អុលទៅម៉ាស៊ីនមេ។ ដាក់ Nginx ឬ Caddy ជា reverse proxy ទៅ Node.js នៅ port ខាងក្នុង។
2. បើក HTTPS ដោយ Let's Encrypt និងបញ្ជូន HTTP ទៅ HTTPS។ កំណត់ `NODE_ENV=production`, `TRUST_PROXY=1` តែពេលសេវាកម្មនៅពីក្រោយ reverse proxy ដែលអ្នកគ្រប់គ្រង ហើយកុំបើក port របស់ Node.js ជាសាធារណៈ។
3. កំណត់ `ADMIN_PASSWORD`, `SESSION_SECRET`, database/upload paths និង Telegram secrets ជា environment secrets របស់ម៉ាស៊ីនមេ។ កុំដាក់ `.env` ក្នុង Git។
4. `express-session` ប្រើ MemoryStore សម្រាប់ការអភិវឌ្ឍប៉ុណ្ណោះ។ មុនប្រើ production ដែលមាន traffic ឬច្រើន instance ត្រូវប្តូរទៅ session store persistent និងកំណត់ process manager/service ឱ្យចាប់ផ្តើមឡើងវិញដោយសុវត្ថិភាព។
5. កំណត់សិទ្ធិថត database និង uploads ឱ្យ Node.js user អាចសរសេរបានតែថតចាំបាច់។ កុំដាក់ credentials ឬ backup នៅក្នុង `public/`។

## Backup និង restore

ប្រើ SQLite online backup API (មិនចម្លងតែឯកសារ `.db` ខណៈ WAL កំពុងដំណើរការ)៖

```sh
npm run backup -- /var/backups/shop
```

ដាក់ការងារនេះក្នុង cron/systemd timer ប្រចាំថ្ងៃ, រក្សា backup ដែលបានអ៊ិនគ្រីបនៅក្រៅម៉ាស៊ីនមេ និងសាកល្បង restore ជាប្រចាំ។ Backup រួមមាន database ប៉ុណ្ណោះ; រូបថតក្នុង `public/uploads/` ត្រូវបម្រុងទុកដាច់ដោយឡែក។ សម្រាប់ restore, បញ្ឈប់ app ជាមុន រួចដាក់ backup database និង uploads ត្រឡប់ទៅទីតាំងដែលបានកំណត់។

## សាកល្បង

```sh
npm test
```
