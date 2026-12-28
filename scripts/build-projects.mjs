#!/usr/bin/env node
/* ==========================================================================
   build-projects.mjs — GitHub → Groq → projects.json
   Runs inside GitHub Actions (Node 20+, no npm packages: built-in fetch).
   The Groq key only ever lives in the Actions environment — never in the site.

   Env:
     GH_USERNAME     (required) whose public repos to list
     GITHUB_TOKEN    (optional) higher GitHub rate limit; Actions provides it
     GROQ_API_KEY    (optional) without it, GitHub descriptions are used
     GROQ_MODEL      (optional) any current Groq chat model
     PORTFOLIO_REPO  (optional) repo name to skip; defaults to this repo in Actions

   Local run:  GH_USERNAME=you node scripts/build-projects.mjs [--dry-run]
   ========================================================================== */

import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'projects.json');
const OVERRIDES_FILE = path.join(ROOT, 'overrides.json');

const USER = (process.env.GH_USERNAME || '').trim();
const GH_TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const GROQ_KEY = (process.env.GROQ_API_KEY || '').trim();
const GROQ_MODEL = (process.env.GROQ_MODEL || '').trim() || 'llama-3.3-70b-versatile';
const PORTFOLIO_REPO = (process.env.PORTFOLIO_REPO || (process.env.GITHUB_REPOSITORY || '').split('/')[1] || '').toLowerCase();
const DRY_RUN = process.argv.includes('--dry-run');

const FEATURE_TOPIC = 'portfolio-featured';
const HIDE_TOPIC = 'hide-from-portfolio';
const CATEGORIES = ['Web App', 'Mobile', 'AI/ML', 'Tool', 'Game', 'Library', 'Other'];
const README_LIMIT = 4000;
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_GAP_MS = 1000;

const SYSTEM_PROMPT =
  "You write short, factual project summaries for a developer's portfolio that recruiters will read. " +
  'Use only facts from the given repo data. Never invent features, users, metrics or awards. Return JSON only.';

/* ------------------------------------------------------------------------ */

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log('[projects]', ...a);
const warn = (...a) => console.warn('[projects] ⚠', ...a);
const sha = s => createHash('sha256').update(s).digest('hex').slice(0, 16);

const titleCase = name => String(name).replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/\b\w/g, c => c.toUpperCase());

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (err) {
    if (err.code !== 'ENOENT') warn(`could not read ${path.basename(file)}: ${err.message}`);
    return fallback;
  }
}

/* ---------------- GitHub ---------------- */

async function gh(url, { allow404 = false } = {}) {
  const res = await fetch(url.startsWith('http') ? url : `https://api.github.com${url}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'portfolio-depot-bot',
      ...(GH_TOKEN ? { Authorization: `Bearer ${GH_TOKEN}` } : {}),
    },
  });
  if (allow404 && res.status === 404) return null;
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`GitHub ${res.status} for ${url}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

async function listRepos(user) {
  const all = [];
  for (let page = 1; page <= 30; page++) {
    const batch = await gh(`/users/${encodeURIComponent(user)}/repos?per_page=100&sort=updated&type=owner&page=${page}`);
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

/** README as plain-ish text, trimmed. Badges, images and HTML are stripped to save tokens. */
async function fetchReadme(owner, repo) {
  try {
    const data = await gh(`/repos/${owner}/${repo}/readme`, { allow404: true });
    if (!data || !data.content) return '';
    const raw = Buffer.from(data.content, data.encoding || 'base64').toString('utf8');
    return raw
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')            // images / badges
      .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '') // linked badges
      .replace(/<[^>]+>/g, ' ')                          // html tags
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, README_LIMIT);
  } catch (err) {
    warn(`README for ${repo}: ${err.message}`);
    return '';
  }
}

/* ---------------- Groq ---------------- */

let lastGroqCall = 0;

async function groqSummary(repo, readme) {
  const wait = lastGroqCall + GROQ_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);

  const user = [
    `Repo name: ${repo.name}`,
    `GitHub description: ${repo.description || '(none)'}`,
    `Main language: ${repo.language || '(unknown)'}`,
    `Topics: ${(repo.topics || []).join(', ') || '(none)'}`,
    `README (trimmed):\n${readme || '(no README)'}`,
    '',
    'Return {"summary": "max 2 sentences, max 220 characters, plain English, says what it does and what it is built with", ' +
    '"tech": ["up to 4 technologies actually mentioned"], ' +
    '"category": "one of: Web App, Mobile, AI/ML, Tool, Game, Library, Other"}',
  ].join('\n');

  const body = JSON.stringify({
    model: GROQ_MODEL,
    temperature: 0.3,
    max_tokens: 300,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: user },
    ],
  });

  for (let attempt = 1; attempt <= 2; attempt++) {
    lastGroqCall = Date.now();
    const res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${GROQ_KEY}`, 'Content-Type': 'application/json' },
      body,
    });

    if (res.status === 429 && attempt === 1) {
      const retryAfter = Number(res.headers.get('retry-after'));
      const ms = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 60000) : 5000;
      warn(`Groq rate limit on ${repo.name}; retrying in ${Math.round(ms / 1000)}s`);
      await sleep(ms);
      continue;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Groq ${res.status}: ${text.slice(0, 200)}`);
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || '';
    return cleanAi(JSON.parse(content));
  }
  throw new Error('Groq rate limit (after retry)');
}

/** Cut text to max 220 characters, preferring a sentence end. */
function trim220(text) {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= 220) return t;
  const cut = t.slice(0, 220);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > 80 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…';
}

/** Validate and tidy whatever the model returned. Throws if unusable. */
function cleanAi(j) {
  if (!j || typeof j !== 'object') throw new Error('not an object');
  const summary = trim220(typeof j.summary === 'string' ? j.summary : '');
  if (!summary) throw new Error('empty summary');
  const tech = Array.isArray(j.tech)
    ? [...new Set(j.tech.filter(t => typeof t === 'string').map(t => t.trim()).filter(t => t && t.length <= 30))].slice(0, 4)
    : [];
  const category = CATEGORIES.find(c => c.toLowerCase() === String(j.category || '').trim().toLowerCase()) || 'Other';
  return { summary, tech, category };
}

/** First real paragraph of a README (no headings, code, tables, lists or badges). */
function readmeBlurb(readme) {
  if (!readme) return '';
  const text = readme
    .replace(/```[\s\S]*?```/g, '\n')
    .split('\n')
    .filter(line => !/^\s*(#|\||>|[-*+] |\d+\.\s|<|\[|!|=|---)/.test(line))
    .join('\n');
  for (const para of text.split(/\n\s*\n/)) {
    const clean = para
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')   // [text](url) -> text
      .replace(/[*_`~]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const boilerplate = /bootstrapped with|create-next-app|create react app|this template|getting started|^url:|https?:\/\/|sample images|check it out live/i;
    if (clean.length >= 40 && /[a-z]{3}/i.test(clean) && !boilerplate.test(clean)) return trim220(clean);
  }
  return '';
}

/** Used when there is no Groq key or the AI call fails: GitHub description → README → "A <language> project." */
function fallbackSummary(repo, readme) {
  const desc = (repo.description || '').trim();
  return {
    summary: trim220(desc) || readmeBlurb(readme) || (repo.language ? `A ${repo.language} project.` : 'A project.'),
    tech: [],
    category: 'Other',
  };
}

/* ---------------- main ---------------- */

async function main() {
  if (!USER || /^\[ADD/.test(USER)) {
    console.error('GH_USERNAME is not set. Add it as a repository variable (Settings → Secrets and variables → Actions → Variables).');
    process.exit(1);
  }
  if (!GROQ_KEY) warn('GROQ_API_KEY not set — using GitHub descriptions instead of AI summaries.');
  log(`user=${USER} model=${GROQ_MODEL} skip=${PORTFOLIO_REPO || '(none)'}${DRY_RUN ? ' (dry run)' : ''}`);

  const previous = await readJson(OUT_FILE, { projects: [] });
  const overrides = await readJson(OVERRIDES_FILE, {});
  const cache = new Map(
    previous.sample ? [] : (previous.projects || []).filter(p => !p.sample).map(p => [p.name, p])
  );

  // 1–2. Fetch and filter
  const repos = (await listRepos(USER)).filter(r => {
    const name = r.name.toLowerCase();
    const o = overrides[r.name] || {};
    return !r.fork
      && !r.archived
      && !r.private
      && name !== PORTFOLIO_REPO
      && name !== USER.toLowerCase()                       // profile README repo
      && !(r.topics || []).includes(HIDE_TOPIC)
      && o.hide !== true;
  });
  log(`${repos.length} repos after filtering`);

  // 3. Featured: topic "portfolio-featured" (or override featured:true), max 3 by stars, topped up by stars
  const byStars = (a, b) => b.stargazers_count - a.stargazers_count || Date.parse(b.pushed_at) - Date.parse(a.pushed_at);
  const wantsFeature = r => {
    const o = overrides[r.name] || {};
    if (o.featured === false) return false;
    return o.featured === true || (r.topics || []).includes(FEATURE_TOPIC);
  };
  const featured = repos.filter(wantsFeature).sort(byStars).slice(0, 3);
  if (featured.length < 3) {
    featured.push(...repos.filter(r => !featured.includes(r) && (overrides[r.name] || {}).featured !== false)
      .sort(byStars).slice(0, 3 - featured.length));
  }
  const featuredSet = new Set(featured.map(r => r.name));

  // 4–7. Details + AI summary (cached)
  let aiCalls = 0, reused = 0, fallbacks = 0;
  const projects = [];

  for (const r of repos) {
    const prev = cache.get(r.name);
    const description = r.description || '';

    // A README can only change with a push, so skip fetching it when nothing moved.
    const unchanged = prev && prev.pushedAt === r.pushed_at && (prev.description || '') === description;
    const readme = unchanged ? null : await fetchReadme(r.owner.login, r.name);
    const hash = unchanged ? prev.hash : sha(`${readme}\n${description}`);

    let ai;
    // prev.ai holds the raw AI result (before overrides), so removing an override restores it.
    const canReuse = prev && prev.ai && prev.hash === hash && prev.pushedAt === r.pushed_at
      && (prev.ai.source === 'groq' || !GROQ_KEY);

    if (canReuse) {
      ai = { ...prev.ai };
      reused++;
    } else {
      const text = readme ?? await fetchReadme(r.owner.login, r.name);
      if (GROQ_KEY) {
        try {
          ai = { ...(await groqSummary(r, text)), source: 'groq' };
          aiCalls++;
          log(`✓ ${r.name}: ${ai.summary}`);
        } catch (err) {
          warn(`${r.name}: AI failed (${err.message}) — using fallback`);
        }
      }
      if (!ai) {
        ai = { ...fallbackSummary(r, text), source: 'fallback' };
        fallbacks++;
      }
    }

    projects.push({
      name: r.name,
      title: titleCase(r.name),
      url: r.html_url,
      homepage: r.homepage || '',
      description,
      language: r.language || '',
      topics: r.topics || [],
      stars: r.stargazers_count,
      createdAt: r.created_at,
      pushedAt: r.pushed_at,
      summary: ai.summary,
      tech: [...ai.tech],
      category: ai.category,
      featured: featuredSet.has(r.name),
      hash,
      ai,
    });
  }

  // 8. Manual overrides win last (hide/featured were applied above)
  for (const p of projects) {
    const o = overrides[p.name];
    if (!o) continue;
    if (typeof o.summary === 'string' && o.summary.trim()) p.summary = o.summary.trim();
    if (typeof o.live === 'string') p.homepage = o.live.trim();
    if (typeof o.title === 'string' && o.title.trim()) p.title = o.title.trim();
    if (Array.isArray(o.tech)) p.tech = o.tech.slice(0, 4);
    if (typeof o.category === 'string' && o.category.trim()) p.category = o.category.trim();
    if (typeof o.badge === 'string' && o.badge.trim()) p.badge = o.badge.trim().slice(0, 12);
    if (Number.isFinite(o.order)) p.order = o.order;
  }

  // 9. Sort: featured first (by override "order", then stars), then most recently pushed
  projects.sort((a, b) =>
    (b.featured - a.featured)
    || (a.featured && b.featured ? (a.order ?? 99) - (b.order ?? 99) : 0)
    || (a.featured && b.featured ? b.stars - a.stars : 0)
    || Date.parse(b.pushedAt) - Date.parse(a.pushedAt));

  const changed = previous.sample
    || previous.username !== USER
    || JSON.stringify(previous.projects || []) !== JSON.stringify(projects);

  log(`AI calls: ${aiCalls}, reused: ${reused}, fallbacks: ${fallbacks}, featured: ${[...featuredSet].join(', ') || '(none)'}`);

  if (!changed) {
    log('No changes — projects.json left as is.');
    return;
  }

  const out = { generatedAt: new Date().toISOString(), username: USER, projects };
  if (DRY_RUN) {
    console.log(JSON.stringify(out, null, 2));
    return;
  }
  await writeFile(OUT_FILE, JSON.stringify(out, null, 2) + '\n');
  log(`Wrote ${projects.length} projects to projects.json`);
}

main().catch(err => {
  console.error('[projects] fatal:', err);
  process.exit(1);
});
