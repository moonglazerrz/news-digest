// Collects the news into site/ for the web version. Run by .github/workflows/news.yml.
// It opens news.html in a browser and uses that page's own code, so both always follow the same rules.
// Only headlines, the publishers' short summaries, links and picture addresses are saved, never article text.
const fs = require("fs");
const path = require("path");
const {chromium} = require("playwright");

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
    return await page.evaluate(async () => {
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
          report.push(`${count ? "WORKS " : r.reasons.length ? "FAILED" : "QUIET "}  ${section.name}: ${r.source} (${count})${count ? "" : " " + (r.reasons.join("; ") || r.error)}`);
        }
      }
      return {data, report};
    });
  } finally {
    await browser.close();
  }
}

async function main() {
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

module.exports = {collect};
if (require.main === module) main();
