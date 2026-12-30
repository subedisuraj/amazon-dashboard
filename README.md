# Amazon seller dashboard

A private, phone-first dashboard for one Amazon seller account. You run it on your own server with your own keys.

- **Today:** sales by day and product, and what needs attention
- **Ads:** spend, ACoS, campaigns and search terms
- **Profit:** net profit after Amazon fees, ads, refunds and product costs
- **Stock:** on hand and inbound units, and the date to place your next order
- **Reviews:** sends Amazon's "Request a Review" for you, when you turn it on
- **Chat:** ask Claude about your numbers, or have it prepare ad changes that you confirm

It works with Amazon's North America API, and all amounts are in US dollars.

## What you need

- An Amazon Professional seller account
- Selling Partner API access (step 1)
- A server with Docker, a domain name, and [Traefik](https://traefik.io) handling HTTPS. Only want to try it? See "Run it on your computer".
- Optional: Amazon Ads API access, for the Ads page
- Optional: a Claude subscription or API key, for Chat

## What you fill in

| File | Copy it from | What goes in it |
|---|---|---|
| `app/.env` | `app/.env.example` | Amazon keys, your sign-in, your domain, optional Ads and Claude keys |
| `app/shop.js` | `app/shop.example.js` | Your store name and products |
| `app/deploy.env` | `app/deploy.env.example` | Your server address, only if you use `deploy.sh` |

Git ignores all three, so your keys and products are never committed. Keep it that way.

## Setup

### 1. Get your Amazon keys

1. In Seller Central, open **Apps and Services > Develop Apps**, register as a private developer and create an app.
2. Ask for these roles:
   - **Amazon Fulfillment** and **Inventory and Order Tracking**: orders, sales and stock
   - **Finance and Accounting**: refunds
   - **Selling Partner Insights**: the profit report
   - **Amazon Warehousing and Distribution**: stock in AWD
   - **Buyer Solicitation**: review requests
3. Authorize the app for your own account and copy the refresh token.

Amazon changes role names now and then. If a page shows a 403 error, compare your roles with Amazon's
[role mappings](https://developer-docs.amazon/sp-api/docs/role-mappings).

### 2. Copy the settings files

```bash
git clone <this repository>
cd <the folder>/app
cp .env.example .env
cp shop.example.js shop.js
```

### 3. Describe your products

Edit `shop.js`: your store name, and one entry per product with its SKUs and ASINs. The comments in the file explain each line.
Products you leave out still show up, each SKU on its own.

### 4. Create your sign-in

This asks for a password and prints one line, with every `$` already doubled as Docker Compose needs:

```bash
docker run --rm -it httpd:2.4-alpine sh -c 'htpasswd -nB admin | sed "s/\\$/\$\$/g"'
```

Paste the line that starts with `admin:` into `.env` after `DASH_BASIC_AUTH=`. `admin` is your username; change it if you like.

### 5. Fill in `.env`

Required: the three `SP_API_` keys, `SP_API_MARKETPLACE_ID`, `DASHBOARD_TZ`, `DASH_BASIC_AUTH` and `DASH_HOST`.

Leave `REVIEW_AUTOSEND=off` until you have looked at the Reviews page. When it is on, the app sends real messages to your customers.

### 6. Start it

Point your domain at the server, then run this in the `app` folder on the server:

```bash
docker compose up -d --build
```

`docker-compose.yml` expects a Traefik entrypoint named `websecure` and a certificate resolver named `letsencrypt`. Change the labels
if yours have other names. Open your domain and sign in. The first sales data takes about a minute and the profit report a few minutes.

**Run only one copy with your real keys.** Two copies would both send review requests.

## Optional: Ads

Apply for access to the [Amazon Ads API](https://advertising.amazon.com/API), create a Login with Amazon app, and put its client ID,
secret and refresh token in the three `ADS_` lines. The app reads your US ads profile and fills in past data in the background, which can take a few hours.

## Optional: Chat

Use one of these in `.env`, then run `docker compose up -d`:

- **Your Claude subscription, for your own use only:** run `claude setup-token` on a computer with
  [Claude Code](https://code.claude.com) and put the result after `CLAUDE_CODE_OAUTH_TOKEN=`. It lasts one year.
- **An API key** from the Claude Console after `ANTHROPIC_API_KEY=`. Use this if anyone other than you uses the dashboard.

Chat can only read this dashboard's data. An ad change becomes a card, and nothing happens until you tap Confirm. You can undo a change
afterwards. Limits: $50 a day per campaign, $3 per bid and 100 items per change. Change them with the `CHAT_MAX_` settings.

Your questions and the figures needed to answer them are sent to Anthropic.

## Run it on your computer

With Node 22 or newer, in the `app` folder:

```bash
npm ci
node --env-file=.env server.js
```

Open http://localhost:8500. Keep `REVIEW_AUTOSEND=off`, and don't run it while a server copy is using the same keys.

## Optional: reorder reminders on Windows

A separate, older tool in the main folder shows a Windows notification when it is time to reorder, and builds a local `dashboard.html`.
Copy `env.example` to `env` and `config.example.mjs` to `config.mjs`, fill both in, then run `node fetch.mjs`.
`install-task.ps1` runs it every morning.

## Before you share your copy

Never publish `.env`, `env`, `shop.js`, `config.mjs`, `deploy.env` or the `data` folder. They hold your keys, products and sales. Run
`git status --ignored` to see what git is leaving out.

How each part works: [app/README.md](app/README.md). Design rules: [DESIGN.md](DESIGN.md).

## License

[MIT](LICENSE). Not affiliated with Amazon.
