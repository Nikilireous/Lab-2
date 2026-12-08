# Лабораторная №6 — WebSocket и Node.js

## Запуск

Из корня репозитория запустить `docker compose -f compose.lab6.yaml up -d --build --wait`. Понадобится заполненный `.env` с отдельными `JAVA_DB_PASSWORD` и `NODE_DB_PASSWORD`; новые переменные показаны в `.env.example`. Сайт открывается на `http://127.0.0.1:5500`, Swagger — на `http://127.0.0.1:5500/swagger/`. Остановить сервисы можно командой `docker compose -f compose.lab6.yaml down`. Команда без `-v` сохраняет PostgreSQL и журнал.

## Архитектура и история

Актуальная схема, настройка прав PostgreSQL и запуск описаны в [ARCHITECTURE.md](ARCHITECTURE.md).
Панель CSV и журнал находятся на странице `/history`. Java записывает событие в PostgreSQL вместе с изменением студента. Node.js читает журнал из PostgreSQL и доставляет администраторам уведомления по `/ws`.

## CSV

`GET /api/students/export` доступен администратору и выдаёт UTF-8 CSV с заголовками `isuId,fullName,group,dormitory,room,settlementDate,isForeign,notes`. Данные читаются из Java страницами по 100 строк и передаются потоком с контролем скорости, поэтому весь список не загружается в память Node.js. Кавычки, запятые и переносы строк экранируются.

`POST /api/students/import` принимает `text/csv` с теми же заголовками и CSRF-заголовком. Строки разбираются потоком и по одной создаются через Java. Импорт **не перезаписывает** существующих студентов: одинаковый ИСУ ID даёт конфликт `409`, который считается в отчёте. Ошибочные строки также считаются и показываются с номером строки. Уже добавленные строки сохраняются, если следующая строка ошибочна; ответ содержит `created`, `conflicts`, `invalid`, `errors`. Размер загрузки через Nginx ограничен 64 МБ.

## Проверки

`cd node-backend && npm ci && npm test` проверяет разбор CSV. `cd angular-frontend && npm ci && npm run build` проверяет клиент и SSR. `docker compose -f compose.lab6.yaml config --quiet` проверяет конфигурацию контейнеров.
