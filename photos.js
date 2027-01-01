// Finds pictures for concerts, events and any story without one. collect.js runs this inside news.html,
// so it can use that page's functions and lists. Only picture addresses are kept, and each one is opened first to check it.
module.exports = async function findPhotos(data) {
  const report = [], photos = {}, started = Date.now(), LIMIT = 150000;
  const timeLeft = () => Date.now() - started < LIMIT;
  const COMMON = /^(the|and|for|with|from|world|tour|concert|live|singapore|asia|2026|2027|musical|festival|show|event|art|week)$/;
  const keys = name => [...new Set(name.toLowerCase().replace(/['’]s\b/g, "").match(/[a-z0-9]{3,}/g) || [])].filter(w => !COMMON.test(w));
  const NOT_PHOTO = /logo|icon|sprite|placeholder|default|avatar|banner-ad|qr-?code|\.svg/i;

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
    [/Singapore Expo/, "Singapore Expo"], [/Esplanade/, "Esplanade – Theatres on the Bay"], [/Chinatown/, "Chinatown, Singapore"], [/F1 Pit/, "Marina Bay Street Circuit"], [/Sentosa/, "Sentosa"]];

  const checked = new Map();
  const works = src => {
    if (!checked.has(src)) checked.set(src, (async () => {
      const reply = await fetch(src, {signal: AbortSignal.timeout(15000), credentials: "omit", referrerPolicy: "no-referrer"});
      if (!reply.ok) return false;
      const size = await createImageBitmap(await reply.blob());
      return size.width >= 300 && size.width / size.height > 0.5 && size.width / size.height < 4;
    })().catch(() => false));
    return checked.get(src);
  };
  async function collectFor(name, tries) {
    const good = [], why = [];
    for (const [from, find] of tries) {
      if (good.length >= 2 || !timeLeft()) break;
      try {
        let added = 0;
        for (const photo of await find()) if (!added && await works(photo.src)) { good.push(photo); added++; }
        why.push(`${from} ${added ? "ok" : "none"}`);
      } catch (error) { why.push(`${from} ${error.message}`); }
    }
    photos[name] = good.map(({src, credit, link}) => credit ? {src, credit, link} : {src});
    report.push(`${good.length ? "PHOTO " : "NO PIC"}  ${name}: ${why.join(", ")}`);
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
        const page = event.pic || event.info;
        return picturesOn(await readPage(page), page, event.name, !!event.noPhoto && !event.pic).map(src => ({src}));
      }],
      ["venue on Wikipedia", async () => {
        const venue = VENUE_PAGES.find(([pattern]) => pattern.test(event.place.join(" ")));
        return venue ? (await wikipedia(venue[1])).map(f => ({...f, credit: `Photo of the venue: ${f.title}, Wikipedia`})) : [];
      }],
    ]));
  }
  // Stories whose feed has no picture: use the main picture of the story page.
  const stories = [], bare = [...new Map(Object.values(data.sections).flatMap(s => s.stories).filter(s => !s.image && !isGoogle(s.link)).map(s => [s.link, s])).values()];
  for (const story of bare) {
    jobs.push(async () => {
      const src = timeLeft() && (await fetchArticle(story))?.image;
      if (src) stories.push({link: story.link, src});
    });
  }
  const worker = async () => { for (let job; (job = jobs.shift());) await job(); };
  await Promise.all([1, 2, 3, 4, 5].map(worker));
  report.sort();
  report.push(`Story pictures: found ${stories.length} of ${bare.length} that were missing.`);
  return {photos, stories, report};
};
