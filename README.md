# News digest

A phone-friendly page with Singapore, world, oil and gas, tech, gossip, lifestyle, concert, event, search and Eventbrite tabs.

- `news.html` is the whole page. It also works as a single file opened in Chrome.
- `collect.js` gathers headlines, short summaries, links and up to 3 key sentences per story into `data.json`, using the page's own rules.
- It also keeps headlines and short summaries of the last 14 days in `archive.json`, for the Search tab. Live searches go to Google News and Bing News through public helper sites. Saved searches stay on the device.
- `eventbrite.js` lists public Singapore events from Eventbrite in `eventbrite.json`, once a day.
- `.github/workflows/news.yml` runs that every 3 hours and publishes the result with GitHub Pages.

All stories belong to their publishers. The page links to the original for each one.
