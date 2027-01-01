// Finds pictures for concerts, events and any story without one. collect.js runs this inside news.html,
// so it can use that page's functions and lists. Pictures are kept as addresses only, and each one is opened first to check it.
// It also picks up to 3 key sentences per story, so "Show more" works at once.
module.exports = async function findPhotos(data) {
  const report = [], photos = {}, started = Date.now(), LIMIT = 150000;
  const timeLeft = () => Date.now() - started < LIMIT;
  const COMMON = /^(the|and|for|with|from|world|tour|concert|live|singapore|asia|2026|2027|musical|festival|show|event|art|week)$/;
  const keys = name => [...new Set(name.toLowerCase().replace(/['’]s\b/g, "").match(/[a-z0-9]{3,}/g) || [])].filter(w => !COMMON.test(w));
  const NOT_PHOTO = /logo|icon|sprite|placeholder|default|avatar|eligibility|banner-ad|qr-?code|\.svg/i;

  const pages = new Map();
  const readPage = address => {
    if (!pages.has(address)) pages.set(address, fetch(address, {signal: AbortSignal.timeout(15000), credentials: "omit"}).then(async r => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return new DOMParser().parseFromString(await r.text(), "text/html");
    }));
    return pages.get(address);
  };
  // general: the page covers many events, so only take a picture that is named after this one.
  function picturesOn(doc, address, name, general) {
    const wanted = keys(name), named = [];
    for (const img of doc.querySelectorAll("img, source")) {
      const set = (img.getAttribute("srcset") || img.getAttribute("data-srcset") || "").split(/,\s+/).pop().trim().split(/\s+/)[0];
      const src = webImage(set || img.getAttribute("data-src") || img.getAttribute("data-lazy-src") || img.getAttribute("src"), address);
      if (!/^https:/.test(src) || NOT_PHOTO.test(src)) continue;
      let text = (img.getAttribute("alt") || "") + " " + src.split("/").pop();
      try { text = decodeURIComponent(text); } catch {}
      text = text.toLowerCase();
      const hits = wanted.filter(w => text.includes(w)).length;
      if (hits && hits >= Math.min(general ? 2 : 1, wanted.length)) named.push({src, hits});
    }
    named.sort((a, b) => b.hits - a.hits);
    const main = ["og:image", "twitter:image"].map(n => doc.querySelector(`meta[property="${n}"],meta[name="${n}"]`)?.getAttribute("content"))
      .filter(Boolean).map(src => webImage(src, address)).filter(src => src && !NOT_PHOTO.test(src));
    return [...new Set([...(general ? [] : main), ...named.map(n => n.src)])].slice(0, 4);
  }

  // Wikipedia has free pictures of most performers and venues. Each one is shown with a link back to its page.
  async function wikipedia(title, mustBe) {
    const ask = "https://en.wikipedia.org/w/api.php?" + new URLSearchParams({action: "query", format: "json", formatversion: 2, redirects: 1,
      prop: "pageimages|description", piprop: "thumbnail", pithumbsize: 960, titles: title, origin: "*"});
    const page = (await (await fetch(ask, {signal: AbortSignal.timeout(12000)})).json()).query?.pages?.[0];
    if (!page?.thumbnail?.source || (mustBe && !mustBe.test(page.description || ""))) return [];
    return [{src: webImage(page.thumbnail.source), link: "https://en.wikipedia.org/wiki/" + encodeURIComponent(page.title.replace(/ /g, "_")), title: page.title}];
  }
  const MUSIC = /singer|band|group|musician|rapper|duo|trio|songwriter|composer|entertainer|vocalist|dj\b|orchestra/i;
  const VENUE_PAGES = [[/ArtScience/, "ArtScience Museum"], [/National Gallery/, "National Gallery Singapore"], [/Flower Dome|Floral Fantasy|Gardens by the Bay/, "Gardens by the Bay"],
    [/Sands/, "Marina Bay Sands"], [/National Stadium/, "National Stadium, Singapore"], [/Indoor Stadium/, "Singapore Indoor Stadium"], [/Suntec/, "Suntec Singapore Convention and Exhibition Centre"],
    [/Singapore Expo/, "Singapore Expo"], [/Esplanade/, "Esplanade – Theatres on the Bay"], [/Chinatown/, "Chinatown, Singapore"], [/Asian Civilisations/, "Asian Civilisations Museum"], [/Geylang Serai/, "Geylang Serai"], [/F1 Pit/, "Marina Bay Street Circuit"], [/Sentosa/, "Sentosa"]];

  const plain = new Set();
  const checked = new Map();
  const works = src => {
    if (!checked.has(src)) checked.set(src, (async () => {
      const reply = await fetch(src, {signal: AbortSignal.timeout(15000), credentials: "omit", referrerPolicy: "no-referrer"});
      if (!reply.ok) return false;
      const size = await createImageBitmap(await reply.blob());
      if (size.width < 300 || size.width / size.height <= 0.5 || size.width / size.height >= 4) return false;
      if (isPlain(size)) { plain.add(src); return false; }
      return true;
    })().catch(() => false));
    return checked.get(src);
  };
  async function collectFor(name, tries) {
    const good = [], why = [];
    for (const [from, find] of tries) {
      if (good.length >= 2 || !timeLeft()) break;
      try {
        let added = 0;
        // Tour and event artwork can have a flat background, so that is fine here.
        for (const photo of await find()) if (!added && (await works(photo.src) || plain.has(photo.src))) { good.push(photo); added++; }
        why.push(`${from} ${added ? "ok" : "none"}`);
      } catch (error) { why.push(`${from} ${error.message}`); }
    }
    photos[name] = good.map(({src, credit, link}) => credit ? {src, credit, link} : {src});
    report.push(`${good.length ? "PHOTO " : "NO PIC"}  ${name}: ${why.join(", ")}`);
  }

  // Gardens by the Bay writes its dates in one clear form, and sometimes extends a show. Its own page beats the list.
  const dates = {};
  function readDates(doc, event) {
    if (event.runs.length !== 1 || !/^https:\/\/www\.gardensbythebay\.com\.sg\/.*\/calendar-of-events\//.test(event.info)) return;
    const text = doc.body.textContent.replace(/\s+/g, " "), day = "(\\d{1,2} [A-Z][a-z]{2,8})";
    // "Mon, 8 Jun 2026 - Sun, 4 Jul 2027" or, within one year, "Fri, 15 Jan - Sun, 28 Feb 2027"
    const found = text.match(new RegExp(`\\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,? ${day}(?: (20\\d\\d))?\\s*(?:-|–|to)\\s*(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,? ${day} (20\\d\\d)`));
    const times = found ? [`${found[1]} ${found[2] || found[4]}`, `${found[3]} ${found[4]}`].map(d => Date.parse(d + " 12:00 +0800")) : [];
    const run = times.every(t => t > 0) && times.map(ymd), [start, end] = event.runs[0];
    if (!run?.length || run[0] > run[1] || run[0] > end || run[1] < start) {  // no dates, or those of something else on the page
      const at = Math.max(0, text.search(/Date (?:&|and) Time/i));
      report.push(`DATES   ${event.name}: not found on the organiser's page: ${text.slice(at, at + 110)}`);
      return;
    }
    const same = run.join() === event.runs[0].join();
    report.push(`DATES   ${event.name}: ${same ? "correct" : `list says ${event.runs[0].join(" to ")}, organiser says ${run.join(" to ")}, so that is used`}`);
    dates[event.name] = run;
  }

  const jobs = [], today = ymd(Date.now());
  const top = topGigs(data.gigs?.shows || []);
  for (const gig of [...top, ...GIGS.filter(g => !top.some(t => t.artist === g.artist) && g.nights.at(-1) >= today)]) {
    jobs.push(() => collectFor(gig.artist, [
      ["event page", async () => gig.info ? picturesOn(await readPage(gig.info), gig.info, gig.artist, false).map(src => ({src})) : []],
      ["Songkick", async () => gig.image ? [{src: gig.image}] : []],
      ["Wikipedia", async () => {
        const plain = gig.artist.replace(/\s*\(.*\)/, "");
        for (const title of [plain, `${plain} (singer)`, `${plain} (band)`]) {
          const found = await wikipedia(title, MUSIC);
          if (found.length) return found.map(f => ({...f, credit: "Photo: Wikipedia"}));
        }
        return [];
      }],
    ]));
  }
  for (const event of EVENTS.filter(e => e.runs.at(-1)[1] >= today)) {
    jobs.push(() => collectFor(event.name, [
      ["event page", async () => {
        const page = event.pic || event.info, doc = await readPage(page);
        if (page === event.info) readDates(doc, event);
        return picturesOn(doc, page, event.name, !!event.noPhoto && !event.pic).map(src => ({src}));
      }],
      ["venue on Wikipedia", async () => {
        const venue = VENUE_PAGES.find(([pattern]) => pattern.test(event.place.join(" ")));
        return venue ? (await wikipedia(venue[1])).map(f => ({...f, credit: `Photo of the venue: ${f.title}, Wikipedia`})) : [];
      }],
    ]));
  }
  // Every story's picture is checked. Without a real photo, try the story page, then a file photo of the person or company named.
  const FAMOUS = /politician|president|prime minister|premier|chancellor|leader|monarch|king of|queen of|pope|secretary|company|corporation|conglomerate|airline|automaker|manufacturer|organi[sz]ation|cartel|agency|central bank/i;
  async function filePhoto(story) {
    const head = new Set(story.title.match(/[A-Z][\w’'-]{2,}/g) || []);
    const names = (story.summary + " " + story.title).match(/\b[A-Z][a-zé’'-]+(?: [A-Z][a-zé’'-]+){1,3}/g) || [];
    for (const name of new Set(names.flatMap(n => [n, n.split(" ").slice(-2).join(" ")]))) {
      if (!head.has(name.split(" ").pop())) continue;
      for (const photo of await wikipedia(name, FAMOUS)) {
        if (await works(photo.src)) return {src: photo.src, credit: {credit: `File photo: ${photo.title}, Wikipedia`, link: photo.link}};
      }
    }
  }
  const readTwice = async story => await fetchArticle(story) || (await new Promise(next => setTimeout(next, 3000)), await fetchArticle(story));
  const stories = [], without = [], points = [], dry = [];
  const all = Object.values(data.sections).flatMap(s => s.stories), shared = src => all.some((s, i) => s.image === src && all.findIndex(t => t.image === src) !== i && s.link !== all.find(t => t.image === src).link);
  for (const story of new Map(all.map(s => [s.link, s])).values()) {
    jobs.push(async () => {
      if (!timeLeft()) return;
      // Up to 3 key sentences, always shown with the publisher's name and a link to the story.
      let article = articles[story.link];
      if (!story.points?.length && !isGoogle(story.link)) {
        if (!article?.points?.length) article = await readTwice(story) || article;
        const found = (article?.points || []).filter(balanced).slice(0, 3);
        if (found.length) points.push({link: story.link, points: found});
        else dry.push(`NO MORE   ${story.source}: ${story.title.slice(0, 60)}: ${article ? "no clear key points" : story.problem || "no reason given"}`);
      }
      // A picture this job cannot open may still open for a reader, so a feed's picture only goes if it is really a logo.
      if (story.image && !shared(story.image) && (await works(story.image) || !plain.has(story.image))) return;
      let why = story.image ? "feed picture is a logo" : "no picture in the feed", found;
      if (!isGoogle(story.link)) {
        article ||= isGoogle(story.link) ? null : await fetchArticle(story);
        const src = article && realPhoto(article.image, story);
        if (src && await works(src)) found = {src};
        else why += !article ? `, story page could not be read (${story.problem || "no reason given"})` : !article.image ? ", none on the story page" : `, ${plain.has(src) || !src ? "logo" : "unusable"} on the story page: ${article.image}`;
      }
      found ||= await filePhoto(story).catch(() => undefined);
      stories.push({link: story.link, src: found?.src || "", credit: found?.credit});
      without.push(`${found?.credit ? "FILE PIC" : found ? "PAGE PIC" : "NO PIC  "}  ${story.source}: ${story.title.slice(0, 60)}: ${found && !found.credit ? "story page" : why}`);
    });
  }
  const worker = async () => { for (let job; (job = jobs.shift());) await job(); };
  await Promise.all([1, 2, 3, 4, 5].map(worker));
  report.sort();
  report.push(...without.sort(), ...dry.sort());
  report.push(`Key points: found for ${points.length} stories, missing for ${dry.length}.`);
  const count = kind => without.filter(line => line.startsWith(kind)).length;
  report.push(`Story pictures: ${all.length} stories. From story pages: ${count("PAGE")}. File photos: ${count("FILE")}. None: ${count("NO PIC")}.`);
  return {photos, dates, stories, points, report};
};
