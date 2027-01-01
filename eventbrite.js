// "node eventbrite.js" reads Eventbrite's public Singapore listing pages and saves eventbrite.json.
// Eventbrite refuses GitHub's computers, so this is not part of collect.js. Run it once a day at most, and push the file.
// If Eventbrite refuses, nothing is saved and the old list stays. Do not try to get around that.
// Saved per event: name, one-line summary, dates, venue, picture address and the link to Eventbrite.
const findTickets = async () => {
  const BASE = "https://www.eventbrite.sg/d/singapore--singapore/";
  // kind (as on the page's buttons): [listing pages, and what an event must mention if those pages are loosely sorted]
  const KINDS = {
    Comedy: [["comedy/", "comedy/?page=2", "stand-up-comedy/"], /comed|stand.?up|improv|open mic/i],
    Music: [["music/", "music/?page=2"]],
    "Food & Drink": [["food-and-drink/"], /food|drink|dining|dinner|lunch|brunch|wine|beer|whisky|cocktail|coffee|tea\b|tasting|cook|bak(?:e|ing)|chocolate|cheese|cuisine|supper|bbq/i],
    "Art & Workshops": [["art/", "workshops/"], /art|paint|craft|workshop|pottery|ceramic|draw|photograph|theatre|dance|jewel|sew|candle|resin/i],
    Networking: [["networking/"]],
    Tech: [["technology/"]],
    Fitness: [["fitness/"]],
    Family: [["family/", "kids/"], /famil|kids?\b|child|parent|toddler|baby|junior/i],
    Free: [["free--events/", "free--events/?page=2"]],
  };
  // Then the next two weekends, where most events are, and the weeks up to the fifth one, by date.
  const today = ymd(Date.now()), dated = [], [saturday] = weekend(1);
  const between = (from, to, pages) => { for (let page = 1; page <= pages; page++) dated.push(`events/?${page > 1 ? `page=${page}&` : ""}start_date=${from}&end_date=${to}`); };
  between(...weekend(0), 3);
  between(saturday, addDays(saturday, 1), 3);
  between(today, addDays(today, 6), 1);
  for (let week = 1; week < 5; week++) between(addDays(today, week * 7), addDays(today, week * 7 + 6), 2);
  KINDS[""] = [dated];
  // Eventbrite's own categories, as shown on this page.
  const SAME = {Comedy: "Comedy", Music: "Music", "Food & Drink": "Food & Drink", "Performing & Visual Arts": "Art & Workshops", "Science & Technology": "Tech", "Sports & Fitness": "Fitness"};
  const read = body => {
    const start = body.indexOf("__SERVER_DATA__ = "), script = body.slice(start + 18, body.indexOf("</script>", start));
    if (start < 0) throw new Error("no event list on the page");
    // Other lines may follow the data, so stop at the first end of statement that gives a complete object.
    for (let end = script.indexOf("};"); end >= 0; end = script.indexOf("};", end + 1)) {
      try { return JSON.parse(script.slice(0, end + 1)).search_data.events.results; } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    }
    throw new Error("could not read the event list");
  };
  const latest = ymd(Date.now() + 120 * 24 * HOUR), found = new Map(), report = [];
  const jobs = Object.entries(KINDS).flatMap(([kind, [pages, only]]) => pages.map(page => async () => {
    const {all, reasons} = await race(BASE + page, read);
    let count = 0;
    for (const e of all) {
      const venue = e.primary_venue, tags = (e.tags || []).map(t => t.display_name).join(" ");
      if (!e.name || e.is_online_event || e.is_cancelled || !venue?.name || venue.address?.country !== "SG") continue;
      if (!/^https:\/\/www\.eventbrite\.(sg|com)\/e\//.test(e.url) || e.end_date < today || e.start_date > latest) continue;
      if (only && !only.test(`${e.name} ${e.summary} ${tags}`)) continue;
      const event = found.get(e.url) || {name: e.name.trim(), about: shorten(clean(e.summary || ""), 160), start: e.start_date, time: e.start_time, end: e.end_date || e.start_date, endTime: e.end_time,
        venue: venue.name.trim(), address: venue.address.localized_address_display || "", link: e.url, image: webImage(e.image?.image_sizes?.medium || e.image?.url), more: e.num_children > 1, kinds: []};
      for (const k of [kind, ...(e.tags || []).filter(t => /^Eventbrite(Sub)?Category$/.test(t.prefix)).map(t => SAME[t.display_name])]) if (k && !event.kinds.includes(k)) event.kinds.push(k);
      found.set(e.url, event);
      count++;
    }
    report.push(`${all.length ? "WORKS " : "FAILED"}  Eventbrite ${page} ${all.length ? `${count} of ${all.length} used` : reasons.join("; ")}`);
  }));
  await Promise.all([1, 2, 3].map(async () => { while (jobs.length) await jobs.shift()(); }));
  return {events: [...found.values()], report};
};

async function main() {
  const fs = require("fs"), path = require("path"), {chromium} = require("playwright");
  const browser = await chromium.launch({args: ["--disable-web-security"]});
  try {
    const context = await browser.newContext({userAgent: "Mozilla/5.0 (compatible; PersonalNewsDigest/1.0)"}), page = await context.newPage();
    await page.addInitScript(() => { window.COLLECTING = true; });
    await page.goto("file://" + path.join(__dirname, "news.html"));
    await page.evaluate(() => { ROUTES.splice(1); });
    const {events, report} = await page.evaluate(findTickets);
    console.log(report.sort().join("\n"));
    if (events.length < 20) {
      console.error(`Only ${events.length} events, so eventbrite.json is left as it was.`);
      process.exitCode = 1;
      return;
    }
    const lines = events.sort((a, b) => a.link.localeCompare(b.link)).map(event => JSON.stringify(event));
    fs.writeFileSync(path.join(__dirname, "eventbrite.json"), `{"made":${Date.now()},"events":[\n${lines.join(",\n")}\n]}\n`);
    console.log(`Saved ${events.length} events.`);
  } finally {
    await browser.close();
  }
}
module.exports = findTickets;
if (require.main === module) main();
