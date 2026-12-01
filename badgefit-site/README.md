# BadgeFit website

Static pages, no build step, edited by hand: `index.html` (the landing page for beta testers),
`links.html` (the link-in-bio page for Instagram and TikTok), `support.html` and `privacy.html`
(the same policy as frontend/public/privacy.html: keep the two the same), with `style.css` and `img/`.
deploy/setup.sh copies this folder onto the server (SITE_DOMAIN, badgefit.com.au).

## Placeholders to fill

| Placeholder      | What goes there                                         |
|------------------|---------------------------------------------------------|
| Join the beta    | Until the TestFlight public link is in, the buttons open an email to badgefit.au@gmail.com. Replace every `mailto:badgefit.au@gmail.com?subject=...` join link with the TestFlight link. |
| Socials          | instagram.com/badgefit.au, tiktok.com/@badgefit.au, the Facebook page (filled in). |
| Source code      | github.com/Mokedad/BadgeFit: must be public for the AGPL licence. |

## Screenshots

`img/` holds screenshots of the app without exercise pictures: the exercise media are licensed
to openGym only and must not appear on the website. Retake them after design changes, from a
demo profile (no real names), at 2x of a 390 by 844 phone:

| File | Screen |
|------|--------|
| app-welcome.png | Hayden's first screen (the first minute) |
| app-road.png | The Road, three weeks into a plan (also the link preview) |
| app-day.png | A day opened on the Road: a run's shape, start, the short version, on shift |
| app-hayden.png | Hayden's sheet: his words in a bubble and the questions |
| app-mypct.png | My PCT: your six standards and what moved at the last check |
| app-run.png | A guided run in the navy session look |
| app-done.png | The Done screen after a session |

Hayden's moods and kit on the page are drawn from the app's own art (components/HaydenBot.jsx,
`botSvg` with the gold line), so they match the app exactly.
