# Multi-Agent Content Pipeline

An internal tool for a marketing team: agents on the Claude API write email newsletters and blog
articles, check them, test the result and send drafts to the email platform. Managed from a Telegram
bot and a PWA dashboard that installs on a phone.

> Demo copy of a project that runs in production. Keys, client data and company names are removed,
> so it won't run as is. The working repos are private, I can show them on a call.

## Agents (`server/agents/`)

| Agent | What it does |
|---|---|
| `generator.js` | Writes an email or article from a short brief, using brand rules and examples |
| `rag.js` | Vector memory: Jina embeddings + Supabase pgvector, pulls relevant past tasks into the prompt |
| `qa.js` | A separate model call that reviews the draft against a checklist |
| `normalize.js` | Fixes HTML for email clients (tables, inline styles, image sizes) |
| `tester.js` | Checks links, images and required blocks in the result |
| `sendsay.js` | Uploads images and creates a draft campaign in the email platform via API |
| `blog.js` | Publishes an article to a CRM without an API through browser automation (Puppeteer) |
| `reminders.js` | Deadline reminders for the team |

`pipelineLog.js` records every step, so a failed run can be inspected.

## Interfaces

- Telegram bot: (`server/bot/`): send a brief, approve or reject the draft with buttons, get notifications.
- PWA dashboard: (`client/`): tabs for letters, banners, articles and reminders.
- Notifications: with fallback: web push -> Telegram -> email.

## Stack

Node.js, Express, Claude API, Supabase + pgvector, Jina embeddings, Puppeteer, SQLite, Telegram Bot API, Web Push (VAPID), PWA.
