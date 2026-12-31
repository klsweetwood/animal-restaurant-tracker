// Finds picture addresses. A game says where its pictures live in game.json:
//   { "source": "fandom", "wiki": "name" }  names are files or pages on <name>.fandom.com
//   (nothing)                               names are ordinary addresses

const BATCH = 40;

// "Page_name#Section" links to a section.
export const pageUrl = (game, page) =>
  (game.images?.source === 'fandom' ? `https://${game.images.wiki}.fandom.com/wiki/${encodeURIComponent(page).replaceAll('%23', '#').replaceAll('%2F', '/')}` : page);

async function askWiki(wiki, titles, props, pick) {
  const found = new Map();
  const jobs = [];
  for (let i = 0; i < titles.length; i += BATCH) jobs.push(titles.slice(i, i + BATCH));
  await Promise.all(jobs.map(async batch => {
    try {
      const params = new URLSearchParams({ action: 'query', titles: batch.join('|'), redirects: '1', format: 'json', origin: '*', ...props });
      const res = await fetch(`https://${wiki}.fandom.com/api.php?${params}`);
      if (!res.ok) return;
      const { query = {} } = await res.json();
      const follow = new Map([...(query.normalized || []), ...(query.redirects || [])].map(r => [r.from, r.to]));
      const urls = new Map(Object.values(query.pages || {}).map(p => [p.title, pick(p)]));
      for (const title of batch) {
        let t = title;
        for (let hops = 0; follow.has(t) && hops < 3; hops++) t = follow.get(t);
        const url = urls.get(t) || urls.get(t.replace(/_/g, ' '));
        if (url) found.set(title, url);
      }
    } catch { /* offline: the caller falls back */ }
  }));
  return found;
}

function showFirstThatLoads(img, urls) {
  const next = () => {
    const url = urls.shift();
    if (url) img.src = url;
    else img.remove();
  };
  img.onload = () => img.classList.add('loaded');
  img.onerror = next;
  next();
}

// wanted: [{ img, files: [names], page }]
export async function loadImages(game, wanted) {
  if (game.images?.source !== 'fandom') {
    for (const { img, files } of wanted) showFirstThatLoads(img, [...files]);
    return;
  }
  const { wiki } = game.images;
  const files = [...new Set(wanted.flatMap(w => w.files.map(f => `File:${f}`)))];
  const pages = [...new Set(wanted.map(w => w.page).filter(Boolean))];
  const [fileUrls, pageUrls] = await Promise.all([
    askWiki(wiki, files, { prop: 'imageinfo', iiprop: 'url' }, p => p.imageinfo?.[0]?.url),
    askWiki(wiki, pages, { prop: 'pageimages', piprop: 'original|thumbnail', pithumbsize: '120' }, p => p.original?.source || p.thumbnail?.source),
  ]);
  for (const { img, files: names, page } of wanted) {
    showFirstThatLoads(img, [
      ...names.map(f => fileUrls.get(`File:${f}`)),
      pageUrls.get(page),
      ...names.map(f => `https://${wiki}.fandom.com/wiki/Special:FilePath/${encodeURIComponent(f)}`),
    ].filter(Boolean));
  }
}
