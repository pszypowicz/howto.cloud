# howto.cloud

The business card website for howto.cloud at <https://howto.cloud>.

The site is one static page in `public/`. Cloudflare Workers serves it as static assets. A small Worker in `src/worker.js` handles `POST /api/contact`. That endpoint returns the contact email address only after a passed Cloudflare Turnstile check. The address is not in the page source or in this repository.

## Run locally

You need Node.js and Wrangler.

1. Copy `.dev.vars.example` to `.dev.vars`. The file uses Turnstile's public testing keys.
2. Run `wrangler dev`.
3. Open <http://127.0.0.1:8787>.

On `localhost`, private network addresses and `.local` names, the page uses Turnstile's testing site key instead of the production key. To test on a phone, run `wrangler dev --ip 0.0.0.0` and open the computer's network address on the phone. The Copy button does not work there, because browsers allow the clipboard only on HTTPS pages and `localhost`.

## Tune the clouds

A pause button in the top right corner stops and starts the animation. The browser remembers the choice. Without a stored choice, the animation follows the "reduce motion" setting of the system.

A cog button next to it opens a panel that changes the cloud while the page runs. Every visitor has it. It has controls for the theme, the opacity, the characters and their weight, the amount and size of the cloud, the motion, and the lighter area around the text. It also shows how long each update of the cloud takes.

The panel changes the page only in your browser. It keeps your changes in the browser's local storage until you press Reset all. A dot on the cog shows that changes are kept. The box at the bottom lists the values that differ from the defaults. To make them the defaults, copy them into `settings` in `public/cloud.js`, and the opacity into `--cloud` in `public/style.css`.

## Speed on slow devices

The page measures how long each update of the cloud takes. If the median of two 2-second windows in a row is over 20 ms, the characters grow one step, which leaves fewer of them to draw. There are two steps, to 1.25 and 1.6 times the font size. The characters do not shrink again until the browser tab closes.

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

`public/og.png` is a 1200 by 630 screenshot of the page in dark mode, with "reduce motion" on and the links and the corner buttons hidden. If you change the name or the tagline, take the screenshot again.
