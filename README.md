# howto.cloud

The business card website for howto.cloud at <https://howto.cloud>.

The site is one static page in `public/`. Cloudflare Workers serves it as static assets. A small Worker in `src/worker.js` handles `POST /api/contact`. That endpoint returns the contact email address only after a passed Cloudflare Turnstile check. The address is not in the page source or in this repository.

## Run locally

You need Node.js and Wrangler.

1. Copy `.dev.vars.example` to `.dev.vars`. The file uses Turnstile's public testing keys.
2. Run `wrangler dev`.
3. Open <http://127.0.0.1:8787>.

On `localhost`, private network addresses and `.local` names, the page uses Turnstile's testing site key instead of the production key. To test on a phone, run `wrangler dev --ip 0.0.0.0` and open the computer's network address on the phone. The Copy button does not work there, because browsers allow the clipboard only on HTTPS pages and `localhost`.

## Run the tests

```sh
node --test
```

## Deploy

Every push to `main` deploys the site. Cloudflare Workers Builds runs `npx wrangler deploy` for each push. You can also deploy from your computer with `wrangler deploy`.

### First setup

The first deployment needed these steps:

1. In the Cloudflare dashboard, create a Turnstile widget in managed mode for `howto.cloud`.
2. Put the widget's site key in the `data-sitekey` attribute in `public/index.html`.
3. Run `wrangler secret put TURNSTILE_SECRET` and paste the widget's secret key.
4. Run `wrangler secret put CONTACT_EMAIL` and type the address to show.
5. Run `wrangler deploy`. The custom domain in `wrangler.jsonc` attaches `howto.cloud` to the Worker.
6. In the Worker settings, under Builds, connect this GitHub repository with `main` as the production branch.

`TURNSTILE_HOSTNAMES` in `wrangler.jsonc` lists the hostnames that tokens must come from. If you serve the site on another hostname, add it there.

## Link preview image

`public/og.png` is a 1200 by 630 screenshot of the page in dark mode, with "reduce motion" on and the links hidden. If you change the name or the tagline, take the screenshot again.
