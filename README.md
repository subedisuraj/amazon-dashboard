# Amazon seller dashboard

A private, phone-first dashboard for one Amazon seller account. You run it on your own server with your own keys.

- **Today:** sales by day and product, and what needs attention
- **Ads:** spend, ACoS, campaigns and search terms
- **Profit:** net profit after Amazon fees, ads, refunds and product costs
- **Stock:** on hand and inbound units, and the date to place your next order
- **Reviews:** sends Amazon's "Request a Review" for you, when you turn it on
- **Chat:** ask Claude about your numbers, or have it prepare ad changes that you confirm

It works with Amazon's North America API, and all amounts are in US dollars.

<p>
  <img src="docs/today.png" width="24%" alt="Today page: units sold in the last 7 days as a bar chart, and what needs attention">
  <img src="docs/ads.png" width="24%" alt="Ads page: ACoS against its target, spend, ad sales and clicks">
  <img src="docs/profit.png" width="24%" alt="Profit page: net profit for 30 days, a bar chart and where the money went">
  <img src="docs/stock.png" width="24%" alt="Stock page: days of stock on hand and inbound, and when to place the next order">
</p>

The pictures show a made-up store with made-up numbers. The app follows your device's light or dark setting.

## What you need

- An Amazon Professional seller account. You must be its primary user to authorize the app.
- Selling Partner API access (step 1). Amazon reviews your request, so start with this.
- A server with [Docker](https://docs.docker.com/engine/install/) and [Docker Compose](https://docs.docker.com/compose/), a domain name,
  and [Traefik](https://doc.traefik.io/traefik/setup/docker/) handling HTTPS. Only want to try it? See [Run it on your computer](#run-it-on-your-computer).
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

Amazon's overview: [Onboarding as a developer](https://developer-docs.amazon/sp-api/docs/onboarding-overview).

1. **Register as a private developer.** In Seller Central, open **Apps and Services > Develop Apps** and fill in the developer profile.
   Under **Data Access**, choose **Private Developer**. Amazon reviews it and may ask questions by email. Answer within five days, or it closes the case.
   Guide: [Register as a private developer](https://developer-docs.amazon/sp-api/docs/register-as-a-private-developer)
2. **Ask for these roles** in the profile, and tick them again when you create the app. What each one covers:
   [Selling Partner API roles](https://developer-docs.amazon/sp-api/docs/roles-in-the-selling-partner-api)

   | Role | Used for |
   |---|---|
   | Amazon Fulfillment, Inventory and Order Tracking | Orders, sales and stock |
   | Finance and Accounting | Refunds |
   | Selling Partner Insights | The profit report |
   | Amazon Warehousing and Distribution | Stock in AWD |
   | Buyer Solicitation | Review requests |

3. **Create the app.** Once you are approved, go back to **Develop Apps** and choose **Add new app client**. Leave it as a draft: a private app
   does not need to be published. Guide: [Register your application](https://developer-docs.amazon/sp-api/docs/registering-your-application)
4. **Copy the client ID and client secret** of the app.
   Guide: [View your application credentials](https://developer-docs.amazon/sp-api/docs/viewing-your-application-information-and-credentials)
5. **Authorize the app for your own account** with **Authorize app**, and copy the refresh token it shows.
   Guide: [Authorize private applications](https://developer-docs.amazon/sp-api/docs/self-authorization)

New or changed roles can take up to an hour to work. If you add a role later, authorize the app again and use the new refresh token.

### 2. Get the code and copy the settings files

Run this on your server:

```bash
git clone https://github.com/subedisuraj/amazon-dashboard.git
cd amazon-dashboard/app
cp .env.example .env
cp shop.example.js shop.js
```

### 3. Describe your products

Edit `shop.js`: your store name, and one entry per product with its SKUs and ASINs. The comments in the file explain each line.
Products you leave out still show up, each SKU on its own.

### 4. Create your sign-in

Run this on your server. It asks for a password and prints one line, with every `$` already doubled as Docker Compose needs:

```bash
docker run --rm -it httpd:2.4-alpine sh -c 'htpasswd -nB admin | sed "s/\\$/\$\$/g"'
```

Paste the line that starts with `admin:` into `.env` after `DASH_BASIC_AUTH=`. `admin` is your username; change it if you like.
The command is Apache's [htpasswd](https://httpd.apache.org/docs/2.4/programs/htpasswd.html), so your password itself is never stored.

### 5. Fill in `.env`

Required: the three `SP_API_` keys, `SP_API_MARKETPLACE_ID`, `DASHBOARD_TZ`, `DASH_BASIC_AUTH` and `DASH_HOST`.

- `SP_API_MARKETPLACE_ID`: find yours in Amazon's list of [marketplace IDs](https://developer-docs.amazon/sp-api/docs/store-identifiers)
- `DASHBOARD_TZ`: a name from the [time zone list](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones), such as `America/New_York`
- `DASH_HOST`: your dashboard's address without `https://`

Leave `REVIEW_AUTOSEND=off` until you have looked at the Reviews page. When it is on, the app sends real messages to your customers.
Don't delete the line: without it, review requests start switched on.

### 6. Start it

Point your domain at the server, then run this in the `app` folder on the server:

```bash
docker compose up -d --build
```

`docker-compose.yml` expects a Traefik entrypoint named `websecure` and a certificate resolver named `letsencrypt`. Change the labels
if yours have other names. No Traefik yet? Follow its [Docker setup guide](https://doc.traefik.io/traefik/setup/docker/) first.

Open your domain and sign in. The first sales data takes about a minute and the profit report a few minutes.

**Run only one copy with your real keys.** Two copies would both send review requests.

## Optional: Ads

The Ads API is separate from the Selling Partner API and needs its own approval. Amazon's overview:
[Amazon Ads API onboarding](https://advertising.amazon.com/API/docs/en-us/guides/onboarding/overview).

1. [Create a Login with Amazon app](https://advertising.amazon.com/API/docs/en-us/guides/onboarding/create-lwa-app). Make a new one, even if you have one for the Selling Partner API.
2. [Apply for access](https://advertising.amazon.com/API/docs/en-us/guides/onboarding/apply-for-access) as a direct advertiser.
3. [Assign the access to your app](https://advertising.amazon.com/API/docs/en-us/guides/onboarding/assign-api-access) from the link in Amazon's approval email.
4. [Create an authorization grant](https://advertising.amazon.com/API/docs/en-us/guides/get-started/create-authorization-grant), then
   [exchange it for a refresh token](https://advertising.amazon.com/API/docs/en-us/guides/get-started/retrieve-access-token).
5. Put the client ID, client secret and refresh token in the three `ADS_` lines of `.env`, then run `docker compose up -d`.

The app reads your US ads profile and fills in past data in the background, which can take a few hours.

## Optional: Chat

Use one of these in `.env`, then run `docker compose up -d`:

- **Your Claude subscription, for your own use only:** [install Claude Code](https://code.claude.com/docs/en/setup) on a computer, run
  `claude setup-token` and put the result after `CLAUDE_CODE_OAUTH_TOKEN=`. It lasts one year. Guide: [Authentication](https://code.claude.com/docs/en/authentication)
- **An API key** from the Claude Console after `ANTHROPIC_API_KEY=`. Use this if anyone other than you uses the dashboard.
  Guide: [Get started with Claude](https://platform.claude.com/docs/en/get-started)

Chat can only read this dashboard's data. An ad change becomes a card, and nothing happens until you tap Confirm. You can undo a change
afterwards. Limits: $50 a day per campaign, $3 per bid and 100 items per change. Change them with the `CHAT_MAX_` settings.

Your questions and the figures needed to answer them are sent to Anthropic.

## Run it on your computer

Do steps 1 to 5 above first (`DASH_HOST` can stay as it is). Then, with [Node.js](https://nodejs.org/en/download) 22 or newer, in the `app` folder:

```bash
npm ci
node --env-file=.env server.js
```

Open http://localhost:8500 in Chrome, Edge or Firefox. Keep `REVIEW_AUTOSEND=off`, and don't run it while a server copy is using the same keys.

## Update and back up

To update, run this in the `app` folder on the server. Your settings and data stay:

```bash
git pull
docker compose up -d --build
```

Your data lives in a [Docker volume](https://docs.docker.com/engine/storage/volumes/). To copy it out:

```bash
docker compose stop
docker compose cp dashboard:/data ~/dashboard-backup
docker compose start
```

The copy holds your sales and orders, so keep it private.

## If something does not work

Start with the log: `docker compose logs --tail 50 dashboard`. `https://your-domain/health` also shows the last error of each part.

| What you see | What to do |
|---|---|
| The right password is refused | Check `DASH_BASIC_AUTH`: every `$` must be written as `$$`. Eight wrong tries block you for 15 minutes. |
| A 403 error | A role is missing or new. Compare yours with Amazon's [role mappings](https://developer-docs.amazon/sp-api/docs/role-mappings), then authorize again and wait an hour. |
| The Ads page is empty | Check the three `ADS_` lines. The first reports can take a few hours. |
| Chat says it is not connected | Neither Claude line in `.env` is filled in. |
| A change in `.env` does nothing | Run `docker compose up -d` again. After a change in `shop.js`, add `--build`. |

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
