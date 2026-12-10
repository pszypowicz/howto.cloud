# howto.cloud

The business card website for howto.cloud at <https://howto.cloud>.

The site is one static page in `public/`. Cloudflare Workers serves it as static assets. A small Worker in `src/worker.js` handles `POST /api/contact`. That endpoint returns the contact email address only after a passed Cloudflare Turnstile check. The address is not in the page source or in this repository.

## Run locally

You need Node.js and Wrangler.

1. Copy `.dev.vars.example` to `.dev.vars`. The file uses Turnstile's public testing keys.
2. Run `wrangler dev`.
3. Open <http://127.0.0.1:8787>.

## Run the tests

```sh
node --test
```

## Deploy

The first deployment needs these steps. Later deployments need only `wrangler deploy`.

1. In the Cloudflare dashboard, create a Turnstile widget in managed mode for `howto.cloud`, `localhost` and `127.0.0.1`.
2. Put the widget's site key in the `data-sitekey` attribute in `public/index.html`.
3. Run `wrangler secret put TURNSTILE_SECRET` and paste the widget's secret key.
4. Run `wrangler secret put CONTACT_EMAIL` and type the address to show.
5. Run `wrangler deploy`.
6. In the Worker settings, add `howto.cloud` as a custom domain.

`TURNSTILE_HOSTNAMES` in `wrangler.jsonc` lists the hostnames that tokens must come from. If you serve the site on another hostname, add it there.

## Link preview image

`public/og.png` is a 1200 by 630 screenshot of the page in dark mode, with "reduce motion" on and the links hidden. If you change the name or the tagline, take the screenshot again.
