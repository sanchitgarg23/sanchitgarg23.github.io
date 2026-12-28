/* ==========================================================================
   THE CONTAINER YARD — projects.js
   Loads ./projects.json (written by GitHub Actions), then search / filter /
   sort / render. Never calls GitHub or Groq from the browser.
   ========================================================================== */
(() => {
  'use strict';

  // GitHub username — only used for the error-state link if projects.json can't load
  const FALLBACK_USERNAME = 'sanchitgarg23';

  // The seven container colours: background, dark border, title ink (dark ink on light colours for contrast)
  const COLOURS = [
    { c: '#e5322d', d: '#a91f1b', ink: '#ffffff' },  // red
    { c: '#f26a1f', d: '#b84a10', ink: '#ffffff' },  // orange
    { c: '#f6b919', d: '#c08a0a', ink: '#1a1405' },  // yellow
    { c: '#1d55d8', d: '#123a9c', ink: '#ffffff' },  // blue
    { c: '#97a1ad', d: '#6c7682', ink: '#11161d' },  // grey
    { c: '#e5322d', d: '#a91f1b', ink: '#ffffff' },  // red
    { c: '#2546b8', d: '#172f80', ink: '#ffffff' },  // navy
  ];

  const $ = id => document.getElementById(id);
  const grid = $('grid');
  const q = $('q');
  const sortSel = $('sort');
  const langsBox = $('langs');
  const status = $('status');

  const state = { all: [], query: '', lang: '', sort: 'updated' };

  /* ---------- helpers ---------- */

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isUrl = u => typeof u === 'string' && /^https?:\/\//i.test(u.trim());
  const hashString = s => [...String(s)].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;  // FNV-1a
  const titleCase = name => String(name).replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\b\w/g, c => c.toUpperCase());

  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  function ago(iso) {
    const t = Date.parse(iso);
    if (!t) return '';
    const s = (t - Date.now()) / 1000;
    const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
    for (const [u, sec] of units) if (Math.abs(s) >= sec) return rtf.format(Math.round(s / sec), u);
    return 'just now';
  }
  const isNew = iso => Date.now() - Date.parse(iso) < 30 * 86400000;

  function techOf(p) {
    if (p.tech && p.tech.length) return p.tech.slice(0, 4);
    if (p.topics && p.topics.length) return p.topics.filter(t => !/^(portfolio-featured|hide-from-portfolio)$/.test(t)).slice(0, 4);
    return p.language ? [p.language] : [];
  }

  /* ---------- rendering ---------- */

  function card(p) {
    const col = COLOURS[hashString(p.name) % COLOURS.length];
    const title = p.title || titleCase(p.name);
    const tech = techOf(p);
    const summary = p.summary || p.description || (p.language ? `A ${p.language} project.` : 'A project.');
    const links = [
      isUrl(p.url) ? `<a href="${esc(p.url)}" target="_blank" rel="noopener" aria-label="${esc(title)} — code on GitHub">Code <span aria-hidden="true">↗</span></a>` : '',
      isUrl(p.homepage) ? `<a href="${esc(p.homepage)}" target="_blank" rel="noopener" aria-label="${esc(title)} — live site">Live <span aria-hidden="true">↗</span></a>` : '',
    ].join('');

    return `
      <li class="card" style="--c:${col.c};--dk:${col.d};--ink:${col.ink}">
        <article aria-labelledby="t-${esc(p.name)}">
          <div class="card-door">
            <div class="badges">
              ${p.featured ? '<span class="badge top">★ TOP 3</span>' : ''}
              ${isNew(p.createdAt) ? '<span class="badge new">NEW</span>' : ''}
            </div>
            ${p.language ? `<span class="lang-tag">${esc(p.language)}</span>` : ''}
            <h2 class="card-title" id="t-${esc(p.name)}">${esc(title)}</h2>
            ${p.category && p.category !== 'Other' ? `<span class="cat">${esc(p.category)}</span>` : ''}
          </div>
          <div class="plate">
            <p class="summary">${esc(summary)}</p>
            ${tech.length ? `<ul class="chip-list">${tech.map(t => `<li class="chip">${esc(t)}</li>`).join('')}</ul>` : ''}
            <div class="plate-foot">
              <p class="meta"><span aria-label="${p.stars || 0} stars">★ ${p.stars || 0}</span> · updated ${esc(ago(p.pushedAt))}</p>
              <p class="links">${links}</p>
            </div>
          </div>
        </article>
      </li>`;
  }

  function visible() {
    const words = state.query.toLowerCase().split(/\s+/).filter(Boolean);
    const list = state.all.filter(p => {
      if (state.lang && p.language !== state.lang) return false;
      if (!words.length) return true;
      const hay = [p.name, p.title, p.summary, p.description, p.category, ...(p.topics || []), ...(p.tech || [])]
        .join(' ').toLowerCase();
      return words.every(w => hay.includes(w));
    });

    const by = {
      updated: (a, b) => Date.parse(b.pushedAt) - Date.parse(a.pushedAt),
      stars: (a, b) => (b.stars || 0) - (a.stars || 0) || Date.parse(b.pushedAt) - Date.parse(a.pushedAt),
      name: (a, b) => (a.title || a.name).localeCompare(b.title || b.name),
    }[state.sort];

    // Featured (Top 3) always first, then the chosen order
    return list.sort((a, b) => (b.featured === true) - (a.featured === true) || by(a, b));
  }

  function render() {
    const list = visible();
    grid.setAttribute('aria-busy', 'false');
    grid.innerHTML = list.map(card).join('');
    $('empty').hidden = list.length > 0;
    status.textContent = list.length === state.all.length
      ? `${list.length} projects`
      : `${list.length} of ${state.all.length} projects match`;
  }

  function renderLanguages() {
    const counts = {};
    state.all.forEach(p => { if (p.language) counts[p.language] = (counts[p.language] || 0) + 1; });
    const langs = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));
    langsBox.insertAdjacentHTML('beforeend', langs.map(l =>
      `<button type="button" class="filter" aria-pressed="false" data-lang="${esc(l)}">${esc(l)} <span class="count">${counts[l]}</span></button>`
    ).join(''));
  }

  function setLang(lang) {
    state.lang = lang;
    langsBox.querySelectorAll('.filter').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
    render();
  }

  /* ---------- events ---------- */

  let typing = 0;
  q.addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(() => { state.query = q.value.trim(); render(); }, 120);
  });
  sortSel.addEventListener('change', () => { state.sort = sortSel.value; render(); });
  langsBox.addEventListener('click', e => {
    const b = e.target.closest('.filter');
    if (b) setLang(b.dataset.lang);
  });
  $('reset').addEventListener('click', () => {
    q.value = '';
    state.query = '';
    setLang('');
    q.focus();
  });

  /* ---------- load ---------- */

  async function load() {
    try {
      const res = await fetch(`projects.json?v=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data.projects)) throw new Error('Bad projects.json');

      state.all = data.projects;

      const when = Date.parse(data.generatedAt);
      $('updated').textContent = 'Pulled live from GitHub · last updated ' + (when
        ? new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(when)
        : 'recently');
      $('sample-note').hidden = !data.sample;

      if (data.username && !/^\[ADD/.test(data.username)) {
        $('gh-link').href = `https://github.com/${encodeURIComponent(data.username)}?tab=repositories`;
      }

      renderLanguages();
      render();
    } catch (err) {
      console.error('[Yard] could not load projects.json:', err);
      grid.innerHTML = '';
      grid.setAttribute('aria-busy', 'false');
      $('updated').textContent = 'Pulled live from GitHub';
      if (!/^\[ADD/.test(FALLBACK_USERNAME)) {
        $('gh-link').href = `https://github.com/${encodeURIComponent(FALLBACK_USERNAME)}?tab=repositories`;
      }
      $('error').hidden = false;
      status.textContent = 'Projects could not be loaded.';
    }
  }

  load();
})();
