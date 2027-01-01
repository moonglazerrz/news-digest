// Collects the news into site/ for the web version. Run by .github/workflows/news.yml.
// It opens news.html in a browser and uses that page's own code, so both always follow the same rules.
// Saved per story: headline, short summary, link, picture address and up to 3 key sentences.
// The rest of an article is never saved. The page always names the publisher and links to the story.
const fs = require("fs");
const path = require("path");
const {chromium} = require("playwright");

const findPhotos = require("./photos.js");
const findTickets = require("./eventbrite.js");

const OUT = path.join(__dirname, "site");

// What is on the published page now. Gossip and lifestyle stories stay until they are too old,
// because the section page they come from does not list the same stories every time.
async function published(file = "data.json") {
  const [owner, name] = (process.env.GITHUB_REPOSITORY || "").split("/");
  if (!name) return null;
  try {
    const reply = await fetch(`https://${owner}.github.io/${name}/${file}?${Date.now()}`, {signal: AbortSignal.timeout(15000)});
    return reply.ok ? await reply.json() : null;
  } catch { return null; }
}

async function collect(prepare = async () => {}, before = null) {
  // Browsers normally stop a page reading other sites' feeds. This job reads them directly instead of through helpers.
  const browser = await chromium.launch({args: ["--disable-web-security"]});
  try {
    const context = await browser.newContext({userAgent: "Mozilla/5.0 (compatible; PersonalNewsDigest/1.0)"});
    const page = await context.newPage();
    await prepare(page);
    await page.addInitScript(() => { window.COLLECTING = true; });
    await page.goto("file://" + path.join(__dirname, "news.html"));
    const found = await page.evaluate(async before => {
      ROUTES.splice(1);
      PAGE_ROUTES.splice(1);
      // Story pages read by an earlier run are not opened again, which is quicker and kinder to the publishers.
      for (const [link, article] of Object.entries(before?.seen || {})) articles[link] = {...article, at: Date.now()};
      const data = {made: Date.now(), expected: SECTIONS.filter(s => !s.own).map(s => s.name), sections: {}, gigs: null}, report = [];
      for (const [i, section] of SECTIONS.entries()) {
        if (section.own && section.own !== loadGigs) continue;
        await load(i, true);
        const {digest, gigs, results} = state[i];
        if (digest) data.sections[section.name] = {...digest, stories: digest.stories.map(({title, summary, points, link, time, source, image, also}) => ({title, summary, points, link, time, source, image, also}))};
        const kept = section.days > 1 && data.sections[section.name];
        if (kept) {
          const found = kept.stories.length;
          kept.stories = keepEarlier(kept.stories, before?.sections?.[section.name]?.stories || [], section);
          if (kept.stories.length > found) report.push(`KEPT    ${section.name}: ${kept.stories.length - found} from the last run`);
          kept.note = makeNote(results, kept.stories, !!section.big);
        }
        if (gigs) data.gigs = gigs;
        for (const r of results || []) {
          const count = r.recent ? r.recent.length : gigs?.shows.length || 0;
          report.push(`${count ? "WORKS " : r.reasons.length ? "FAILED" : "QUIET "}  ${section.name}: ${r.source} (${count})${count ? (r.links ? ` of ${r.total} read, ${r.links} links` : "") : " " + (r.reasons.join("; ") || `${r.error}; ${r.links ? `${r.links} links, ` : ""}${r.total} stories read, newest ${r.newest ? new Date(r.newest).toISOString().slice(0, 16) : `undated (${r.rawDate || "no date given"})`}`)}`);
        }
      }
      // Some sites only let this job in now and then, so a picture found last time is used again.
      const known = new Map(Object.values(before?.sections || {}).flatMap(s => s.stories).filter(s => s.image && !s.credit && realPhoto(s.image, s)).map(s => [s.link, s.image]));
      const points = new Map(Object.values(before?.sections || {}).flatMap(s => s.stories).filter(s => s.points?.length).map(s => [s.link, s.points.slice(0, 3)]));
      for (const {stories} of Object.values(data.sections)) for (const s of stories) {
        s.image ||= known.get(s.link) || "";
        if (!s.points?.length) s.points = points.get(s.link) || [];
      }
      // Everything read in this run, and the last two weeks of earlier runs, for the Search tab.
      const extra = await Promise.all(LIBRARY_FEEDS.map(feed => loadFeed(feed, 14)));
      for (const r of extra) report.push(`${r.recent.length ? "WORKS " : "FAILED"}  Library: ${r.url.slice(0, 90)} (${r.recent.length}) ${r.recent.length ? "" : r.reasons.join("; ") || r.error}`);
      const library = new Map();
      for (const s of [...Object.values(data.sections).flatMap(x => x.stories), ...state.flatMap(x => x.results || []).flatMap(r => r.recent || []), ...extra.flatMap(r => r.recent), ...(before?.archive || [])]) {
        if (!library.has(s.link) && !isGoogle(s.link) && isRecent(s, 14)) library.set(s.link, {title: s.title, summary: shorten(s.summary || "", 200), link: s.link, time: s.time, source: s.source, image: realPhoto(s.image, s)});
      }
      const archive = [...library.values()].sort((a, b) => b.time - a.time).slice(0, 2500);
      return {data, report, archive};
    }, before);
    // Eventbrite changes slowly, so twice a day is enough. If it cannot be read, the last list stays.
    found.tickets = before?.tickets;
    if (!(Date.now() - found.tickets?.made < 11 * 3600e3)) {
      const {events, report} = await page.evaluate(findTickets);
      found.report.push(...report.sort(), `Eventbrite: ${events.length} events.`);
      if (events.length >= 20) found.tickets = {made: Date.now(), events};
    }
    const pictures = await page.evaluate(findPhotos, found.data);
    found.seen = await page.evaluate(() => Object.fromEntries([...looked].filter(link => articles[link]?.time)
      .map(link => [link, (({title, about, image, time, points}) => ({title, about: shorten(about || ""), image, time, points: (points || []).slice(0, 3)}))(articles[link])])));
    found.data.photos = pictures.photos;
    found.data.dates = pictures.dates;
    for (const {link, src, credit} of pictures.stories) {
      for (const {stories} of Object.values(found.data.sections)) for (const s of stories) if (s.link === link) Object.assign(s, {image: src, credit});
    }
    for (const {link, points} of pictures.points) {
      for (const {stories} of Object.values(found.data.sections)) for (const s of stories) if (s.link === link) s.points = points;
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
          "has a bad link": (g.buy || g.info) && (!g.buy || isLink(g.buy[1])) && (!g.info || isLink(g.info)),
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
  const before = await published() || {};
  [before.seen, before.archive, before.tickets] = await Promise.all(["seen.json", "archive.json", "eventbrite.json"].map(file => published(file)));
  const {data, seen, archive, tickets, report} = await collect(undefined, before);
  console.log(report.join("\n"));
  if (!Object.keys(data.sections).length) {
    console.error("Nothing could be collected, so the published page is left as it was.");
    process.exit(1);
  }
  fs.mkdirSync(OUT, {recursive: true});
  const source = fs.readFileSync(path.join(__dirname, "news.html"), "utf8");
  data.version = require("crypto").createHash("sha256").update(source).digest("hex").slice(0, 12);
  fs.writeFileSync(path.join(OUT, "index.html"), source.replace('const VERSION = "";', `const VERSION = "${data.version}";`));
  const missing = data.expected.filter(name => !data.sections[name]);
  if (missing.length) console.log(`No stories for: ${missing.join(", ")}. The page will try to load these itself.`);
  delete data.expected;
  fs.writeFileSync(path.join(OUT, "data.json"), JSON.stringify(data));
  fs.writeFileSync(path.join(OUT, "seen.json"), JSON.stringify(seen));
  fs.writeFileSync(path.join(OUT, "archive.json"), JSON.stringify(archive));
  if (tickets) fs.writeFileSync(path.join(OUT, "eventbrite.json"), JSON.stringify(tickets));
  console.log(`Search library: ${archive.length} stories. Eventbrite: ${tickets?.events.length || 0} events.`);
  console.log(`Story pages remembered: ${Object.keys(before.seen || {}).length} before, ${Object.keys(seen).length} now.`);
  console.log(`Saved ${Object.keys(data.sections).length} news tabs.`);
}

module.exports = {collect, checkLists};
if (require.main === module) main();
