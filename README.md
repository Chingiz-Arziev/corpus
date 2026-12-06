# Corpus

Маркетплейс датасетов для обучения и оценки ИИ внутри Telegram: Mini App, бот и API.
Покупатели платят звёздами Telegram (Stars), продавцы получают заработок и подтверждают
TON-кошелёк для выплат.

- Зачем и для кого — [docs/business-requirements.md](docs/business-requirements.md)
- Что именно делает продукт — [docs/product-requirements.md](docs/product-requirements.md)
- Как устроен — [docs/architecture.md](docs/architecture.md)
- Что сделано и что дальше — [docs/roadmap.md](docs/roadmap.md)

## Быстрый старт

Нужен только Node.js 24 или новее. Docker, PostgreSQL и Telegram для локальной работы не нужны.

```bash
npm install
npm run dev          # база данных, API и Mini App; Ctrl+C останавливает всё
```

В другом терминале, пока работает `npm run dev`:

```bash
npm run seed         # демо-объявления (создаются через настоящий API)
npm run dev:link     # ссылки для входа в браузере под разными пользователями
```

`npm run dev:link` печатает ссылки вида `http://localhost:5173/#tgWebAppData=…` для
администратора, двух продавцов и покупателя. Ссылка несёт данные запуска в том же виде, в каком
их передаёт Telegram, и API проверяет подпись по-настоящему — только подписаны они локальным
токеном-заглушкой. С настоящим токеном бота скрипт работать отказывается.

```bash
npm run dev:link -- --as buyer --theme dark     # один пользователь, тёмная тема
npm run dev:link -- --id 42 --name "Test" --lang ru
```

Что в локальном режиме отключено: оплата звёздами и сообщения бота (нужен настоящий бот),
привязка кошелька (кошельку нужен публичный HTTPS-адрес приложения). Интерфейс об этом прямо
сообщает, ничего не имитируется.

## Команды

| Команда | Что делает |
|---|---|
| `npm run dev` | Встроенный PostgreSQL, миграции, API (`:3000`) и Mini App (`:5173`) с пересборкой |
| `npm run seed` | Демо-данные в локальной базе |
| `npm run dev:link` | Ссылки для входа без Telegram |
| `npm run test` | Все автотесты (API — на настоящем PostgreSQL, поднимается сам) |
| `npm run typecheck` | Проверка типов во всех пакетах |
| `npm run lint` | ESLint с проверками по типам |
| `npm run build` | Сборка всех пакетов |
| `npm run bot:setup -w @corpus/api` | Подключение настоящего бота: webhook, команды, кнопка меню |

## Состав репозитория

```
packages/shared   Контракты API: схемы zod, константы, расчёт комиссии. Общие для сервера и клиента
apps/api          NestJS + Prisma + PostgreSQL: вход, объявления, файлы, заказы, оплата, кошелёк, модерация
apps/mini-app     React + Vite: интерфейс покупателя, продавца и администратора
docs              Требования, архитектура, план
scripts           Запуск локального окружения
```

## Настройка

Все настройки API — переменные окружения, описаны в [apps/api/.env.example](apps/api/.env.example).
`npm run dev` при первом запуске сам создаёт `apps/api/.env` со случайными секретами.
Сервер не стартует, если переменная отсутствует или неверна, и называет её в сообщении.

Настройки сборки Mini App — в [apps/mini-app/.env.example](apps/mini-app/.env.example).

Файлов настроек API два, оба не попадают в git:

- `apps/api/.env` — локальная разработка, с токеном-заглушкой. Настоящий токен сюда класть не
  нужно: с ним отключаются `npm run dev:link` и `npm run seed`, а войти можно будет только из
  Telegram.
- `apps/api/.env.production` — боевые значения: токен и имя бота, ID администратора, секреты.
  Строки с пометкой `TODO` заполняются перед первым развёртыванием.

## Подключение настоящего бота

1. Создайте бота у [@BotFather](https://t.me/BotFather), получите токен.
2. Разверните API и Mini App по HTTPS (см. ниже).
3. В окружении API задайте: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`,
   `TELEGRAM_WEBHOOK_SECRET`, `ADMIN_TELEGRAM_IDS` (ваш Telegram ID), `SUPPORT_CONTACT`,
   `TERMS_URL`, `PUBLIC_API_URL`, `MINI_APP_URL`.
4. Выполните `npm run bot:setup -w @corpus/api` (сначала можно с `-- --dry-run`). Скрипт
   ставит webhook с секретом, команды `/start`, `/terms`, `/support`, `/paysupport` и кнопку меню.
   Чтобы взять настройки из другого файла: `npm run bot:setup -w @corpus/api -- --env .env.production`.
5. В BotFather: Bot Settings → Configure Mini App → укажите адрес Mini App как основной.
   Без этого не работают ссылки на датасеты вида `t.me/<бот>?startapp=d_<id>`.

Отдельно включать приём звёзд не нужно: счёт в валюте `XTR` может выставить любой бот.

## Развёртывание

Схема: **Mini App — на Netlify, API — на площадке с постоянно работающим сервером, PostgreSQL
и диском** (Railway, Render, Fly.io или свой сервер с Docker). Обе части разворачиваются из
одного Git-репозитория.

Целиком на Netlify проект не помещается. Серверный код там — короткоживущие функции: запрос
не больше 6 МБ, нет диска и постоянного процесса. А API хранит файлы датасетов до 2 ГБ и
обязан за 10 секунд ответить Telegram перед списанием звёзд. По той же причине не подходят
бесплатные тарифы, где сервер «засыпает».

### 1. Репозиторий

```bash
git add -A
git commit -m "Corpus: first version"
git remote add origin <адрес вашего репозитория>
git push -u origin main
```

Файлы `.env` и `.env.production` в репозиторий не попадают — секреты задаются на площадках.

### 2. API

В корне лежит [Dockerfile](Dockerfile); площадки, которые разворачивают из Git, находят его сами.

1. Создайте сервис из репозитория.
2. Добавьте PostgreSQL и передайте его строку подключения в `DATABASE_URL`.
3. Подключите постоянный том, например в `/data`, и задайте `STORAGE_DIR=/data/storage`.
   Без тома загруженные датасеты пропадут при следующем развёртывании.
4. Перенесите переменные из `apps/api/.env.production`. `PUBLIC_API_URL` — адрес, который
   площадка выдала сервису; `MINI_APP_URL` — адрес сайта на Netlify (шаг 3).
5. Проверьте: `<адрес API>/api/v1/health` отвечает `{"status":"ok"}`.

Контейнер при каждом запуске сам применяет миграции базы и затем стартует сервер.

Без Docker то же самое делается командами:

```bash
npm ci --workspace @corpus/shared --workspace @corpus/api --include-workspace-root
npm run build -w @corpus/shared && npm run build -w @corpus/api
npm run db:deploy -w @corpus/api
NODE_ENV=production npm run start -w @corpus/api
```

### 3. Mini App на Netlify

1. Add new site → Import an existing project → выберите репозиторий. Команда сборки и папка
   берутся из [netlify.toml](netlify.toml), вручную задавать их не нужно.
2. В настройках сайта добавьте переменную окружения `VITE_API_URL` — адрес API из шага 2.
   Без неё сборка остановится с понятным сообщением.
3. Адрес сайта (`https://<имя>.netlify.app`) запишите в `MINI_APP_URL` у API и перезапустите API:
   с этого адреса API принимает запросы браузера, и его же подписывают кошельки TON.

### 4. Бот

1. Впишите оба адреса в `apps/api/.env.production`.
2. `npm run bot:setup -w @corpus/api -- --env .env.production`
3. В BotFather назначьте адрес Netlify основным Mini App бота.

### Что ещё учесть

- `TRUST_PROXY_HOPS=1` за маршрутизатором площадки — иначе ограничение частоты запросов
  считает всех одним клиентом.
- Том с файлами и база — постоянные данные: настройте резервные копии.
- `TON_NETWORK=mainnet` включайте после проверки привязки кошелька в тестовой сети.
- Свой домен не обязателен, но его можно подключить и к Netlify, и к площадке API.

## Проверки

```bash
npm run lint && npm run typecheck && npm run test && npm run build
```

Тесты API запускают настоящий PostgreSQL на порту 54330 и ходят в сервер по HTTP; Telegram и
TON Center заменены заглушкой на уровне сети, поэтому проверяется весь путь запроса, включая
подписи. Что проверено и что ещё нет — в [docs/roadmap.md](docs/roadmap.md).

### Замечания `npm audit`

На 6 декабря 2026 `npm audit` показывает 7 замечаний, ни одно не достижимо из запросов
пользователей:

- `effect` (через CLI Prisma) и `minimatch` (через CLI NestJS) — инструменты сборки и миграций,
  пользовательский ввод в них не попадает.
- `zod` 3.x внутри `@ton/ton` — используется только HTTP-клиентами этой библиотеки, которые
  проект не вызывает (из неё берутся лишь описания контрактов кошельков; с TON Center API
  общается собственным клиентом). Исправленной версии zod 3 нет; уход от `@ton/ton` — в roadmap.

## Windows и путь с кириллицей

PostgreSQL не запускается из папки, в пути которой есть не-ASCII символы (например,
«Документы»). Поэтому встроенная база и её данные живут в `%LOCALAPPDATA%\corpus-dev`
(изменить: переменная `CORPUS_DEV_HOME`). Удаление этой папки сбрасывает локальную базу.
