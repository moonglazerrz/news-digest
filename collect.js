// Collects the news into site/ for the web version. Run by .github/workflows/news.yml.
// It opens news.html in a browser and uses that page's own code, so both always follow the same rules.
// Only headlines, the publishers' short summaries, links and picture addresses are saved, never article text.
const fs = require("fs");
const path = require("path");
const {chromium} = require("playwright");

const findPhotos = require("./photos.js");

const OUT = path.join(__dirname, "site");

async function collect(prepare = async () => {}) {
  // Browsers normally stop a page reading other sites' feeds. This job reads them directly instead of through helpers.
  const browser = await chromium.launch({args: ["--disable-web-security"]});
  try {
    const context = await browser.newContext({userAgent: "Mozilla/5.0 (compatible; PersonalNewsDigest/1.0)"});
    const page = await context.newPage();
    await prepare(page);
    await page.addInitScript(() => { window.COLLECTING = true; });
    await page.goto("file://" + path.join(__dirname, "news.html"));
    const found = await page.evaluate(async () => {
      ROUTES.splice(1);
      PAGE_ROUTES.splice(1);
      working = Infinity;  // no pictures or key points here: the reader's own browser adds those
      const data = {made: Date.now(), expected: SECTIONS.filter(s => !s.own).map(s => s.name), sections: {}, gigs: null}, report = [];
      for (const [i, section] of SECTIONS.entries()) {
        if (section.own && section.own !== loadGigs) continue;
        await load(i, true);
        const {digest, gigs, results} = state[i];
        if (digest) data.sections[section.name] = {...digest, stories: digest.stories.map(({title, summary, link, time, source, image, also}) => ({title, summary, link, time, source, image, also}))};
        if (gigs) data.gigs = gigs;
        for (const r of results || []) {
          const count = r.recent ? r.recent.length : gigs?.shows.length || 0;
          report.push(`${count ? "WORKS " : r.reasons.length ? "FAILED" : "QUIET "}  ${section.name}: ${r.source} (${count})${count ? "" : " " + (r.reasons.join("; ") || `${r.error}; ${r.links ? `${r.links} links, ` : ""}${r.total} stories read, newest ${r.newest ? new Date(r.newest).toISOString().slice(0, 16) : `undated (${r.rawDate || "no date given"})`}`)}`);
        }
      }
      return {data, report};
    });
    const pictures = await page.evaluate(findPhotos, found.data);
    found.data.photos = pictures.photos;
    for (const {link, src, credit} of pictures.stories) {
      for (const {stories} of Object.values(found.data.sections)) for (const s of stories) if (s.link === link) Object.assign(s, {image: src, credit});
    }
    found.report.push(...pictures.report);
    return found;
  } finally {
    await browser.close();
  }
}

// Checks the hand-kept concert and event lists, so a bad edit stops here and the published page stays as it was.
async function checkLists() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => { window.COLLECTING = true; });
    await page.goto("file://" + path.join(__dirname, "news.html"));
    return await page.evaluate(() => {
      const problems = [], isDay = day => /^\d{4}-\d\d-\d\d$/.test(day) && !isNaN(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
      const isLink = link => { try { return new URL(link).protocol === "https:"; } catch { return false; } };
      const seen = new Set();
      const check = (name, tests) => {
        for (const [what, ok] of Object.entries(tests)) if (!ok) problems.push(`${name || "(no name)"}: ${what}`);
      };
      for (const e of EVENTS) {
        check(e.name, {
          "needs a name and icon": e.name && e.icon, "is listed twice": !seen.has(e.name),
          "has a bad date": e.runs?.length && e.runs.every(([a, b]) => isDay(a) && isDay(b) && a <= b),
          "needs a place": e.place?.[0], "needs big from 1 to 3": [1, 2, 3].includes(e.big),
          "has a bad link": isLink(e.info) && (!e.buy || isLink(e.buy[1])),
        });
        seen.add(e.name);
      }
      for (const g of GIGS) {
        check(g.artist, {
          "needs an artist and venue": g.artist && g.venue, "has a bad date": g.nights?.length && g.nights.every(isDay),
          "has a bad link": isLink(g.buy?.[1]) && (!g.info || isLink(g.info)),
        });
      }
      if (!isDay(EVENTS_CHECKED)) problems.push("EVENTS_CHECKED is not a date");
      return {problems, events: EVENTS.length, gigs: GIGS.length};
    });
  } finally {
    await browser.close();
  }
}

async function main() {
  const lists = await checkLists();
  console.log(`Lists: ${lists.events} events, ${lists.gigs} concerts.`);
  if (lists.problems.length) {
    console.error("Problems in the lists in news.html:\n" + lists.problems.join("\n"));
    process.exit(1);
  }
  if (process.argv.includes("--check")) return;
  const {data, report} = await collect();
  console.log(report.join("\n"));
  if (!Object.keys(data.sections).length) {
    console.error("Nothing could be collected, so the published page is left as it was.");
    process.exit(1);
  }
  fs.mkdirSync(OUT, {recursive: true});
  fs.copyFileSync(path.join(__dirname, "news.html"), path.join(OUT, "index.html"));
  const missing = data.expected.filter(name => !data.sections[name]);
  if (missing.length) console.log(`No stories for: ${missing.join(", ")}. The page will try to load these itself.`);
  delete data.expected;
  fs.writeFileSync(path.join(OUT, "data.json"), JSON.stringify(data));
  console.log(`Saved ${Object.keys(data.sections).length} news tabs.`);
}

module.exports = {collect, checkLists};
if (require.main === module) main();
