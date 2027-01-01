# News digest

A phone-friendly page with Singapore, world, oil and gas, tech, gossip, lifestyle, concert and event tabs.

- `news.html` is the whole page. It also works as a single file opened in Chrome.
- `collect.js` gathers headlines, short summaries, links and key points from the publishers' own feeds into `data.json`, using the page's own rules.
- `.github/workflows/news.yml` runs that every 3 hours and publishes the result with GitHub Pages.

All stories belong to their publishers. The page links to the original for each one.
