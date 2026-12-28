/* ==========================================================================
   THE PORTFOLIO DEPOT — claw.js
   Builds the 3D containers, runs the pick sequence (release → travel → drop →
   grip → lift → open), queues clicks, handles resize, Escape, deep links and
   renders the Top 3 projects from projects.json.
   No framework, no dependencies.
   ========================================================================== */
(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     Fallback Top 3 — used only if projects.json can't be loaded.
     TODO [ADD: Project 1 name · one line · repo URL · live URL]
     TODO [ADD: Project 2 ...]
     TODO [ADD: Project 3 ...]
     A link is hidden automatically when its URL is empty.
     ------------------------------------------------------------------------ */
  /* ------------------------------------------------------------------------
     Achievement certificates — paste each certificate URL here.
     Empty = the "View Certificate" button stays disabled ("Coming soon").
     ------------------------------------------------------------------------ */
  const CERTIFICATES = {
    sih: '',    // Smart India Hackathon 2025
    gdg: '',    // GDG
    klymo: '',  // Klymo 1.0
  };

  const FALLBACK_PROJECTS = [
    { title: '[ADD: Project 1 name]', summary: '[ADD: one line about it]', tech: ['[ADD]', '[ADD]'], url: '', homepage: '' },
    { title: '[ADD: Project 2 name]', summary: '[ADD: one line about it]', tech: ['[ADD]', '[ADD]'], url: '', homepage: '' },
    { title: '[ADD: Project 3 name]', summary: '[ADD: one line about it]', tech: ['[ADD]', '[ADD]'], url: '', homepage: '' },
  ];

  /* ------------------------------------------------------------------------
     Constants
     ------------------------------------------------------------------------ */

  // Timings from the brief (ms)
  const T = { close: 450, lower: 850, release: 240, travel: 750, drop: 560, grip: 240, lift: 950, doors: 750 };

  // Pile layout: x, y (fractions of the stage), rotateX, rotateY, rotateZ
  const DESK = [
    [.48, .66, -14, -24,   6],
    [.13, .86, -16,  28,  16],
    [.36, .90, -12, -20, -10],
    [.60, .88, -14,  24,  12],
    [.86, .86, -16, -30, -14],
    [.25, .68, -14,  30, -12],
    [.73, .68, -14, -26,  16],
  ];
  const MOBILE = [
    [.50, .64, -14, -22,   6],
    [.17, .91, -16,  26,  14],
    [.50, .93, -12, -18, -10],
    [.84, .90, -14,  22,  12],
    [.20, .77, -16, -26, -14],
    [.52, .79, -14,  26, -12],
    [.82, .76, -14, -24,  14],
  ];

  const DOOR_OPEN = 122;          // degrees
  const FINGER_OPEN = 16;         // degrees
  const GRIP = 42;                // head top → container top (head 34 + arm 6 + gap 2)
  const CAR_W = 68, CAR_H = 34, HEAD_W = 72, ROD_W = 8;

  // Accent colours (readable on dark navy) used for the Top 3 cards
  const ACCENTS = ['#ff6e64', '#ff9150', '#ffd23f', '#7ea6ff', '#c9d2dc', '#ff6e64', '#95acff'];

  /* ------------------------------------------------------------------------
     Easing
     ------------------------------------------------------------------------ */

  function cubicBezier(x1, y1, x2, y2) {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const sx = t => ((ax * t + bx) * t + cx) * t;
    const sy = t => ((ay * t + by) * t + cy) * t;
    const dx = t => (3 * ax * t + 2 * bx) * t + cx;
    return x => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 8; i++) {
        const err = sx(t) - x;
        if (Math.abs(err) < 1e-6) return sy(t);
        const d = dx(t);
        if (Math.abs(d) < 1e-6) break;
        t -= err / d;
      }
      let lo = 0, hi = 1; t = x;
      for (let i = 0; i < 30; i++) {
        const v = sx(t);
        if (Math.abs(v - x) < 1e-6) break;
        if (v < x) lo = t; else hi = t;
        t = (lo + hi) / 2;
      }
      return sy(t);
    };
  }
  const EASE = cubicBezier(.55, 0, .25, 1);           // every movement
  const BOUNCE = t => {                                // springy finger snap
    const c1 = 1.9, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };
  const SPRING = (() => {                              // soft door spring
    const raw = t => 1 - Math.exp(-6.2 * t) * Math.cos(9.5 * t);
    const end = raw(1);
    return t => raw(t) + (1 - end) * t;
  })();

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const rad = d => d * Math.PI / 180;

  /* ------------------------------------------------------------------------
     DOM
     ------------------------------------------------------------------------ */

  const stage = document.getElementById('stage');
  const live = document.getElementById('live');
  const clawEl = stage.querySelector('.claw');
  const parts = {
    car: clawEl.querySelector('.carriage'),
    rod: clawEl.querySelector('.rod'),
    head: clawEl.querySelector('.head'),
    arms: clawEl.querySelector('.arms'),
    fl: clawEl.querySelector('.finger.l'),
    fr: clawEl.querySelector('.finger.r'),
  };
  const navLinks = [...document.querySelectorAll('[data-pick]')];
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const phoneQuery = matchMedia('(max-width: 700px)');

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* Build the faces, doors and button of each container around its <section>. */
  const boxes = [...stage.querySelectorAll('.box')].map((el, i) => {
    const name = el.dataset.name;
    const [l1, l2] = el.dataset.label.split('|').map(esc);
    const content = el.querySelector('.content');
    const label = `<span class="label">${l1}<br>${l2}</span>`;

    const body = document.createElement('div');
    body.className = 'box-body';
    body.innerHTML = `
      <button class="face hit" type="button" aria-label="Open ${esc(name)} container" aria-expanded="false"></button>
      <div class="face front" aria-hidden="true">
        <div class="door l"><div class="door-out">${label}<span class="code">${esc(el.dataset.code || '')}</span></div><div class="door-in"></div></div>
        <div class="door r"><div class="door-out">${label}<span class="tag">${esc(el.dataset.tag || '')}</span></div><div class="door-in"></div></div>
      </div>
      <div class="face top" aria-hidden="true"></div>
      <div class="face end l" aria-hidden="true"></div>
      <div class="face end r" aria-hidden="true"></div>
      <div class="face in-l" aria-hidden="true"></div>
      <div class="face in-r" aria-hidden="true"></div>
      <div class="face in-top" aria-hidden="true"></div>
      <div class="face in-bot" aria-hidden="true"></div>
      <div class="face wall"></div>`;
    body.querySelector('.wall').appendChild(content);
    el.appendChild(body);

    content.inert = true;
    return {
      i, el, body, content, name,
      slug: el.dataset.slug,
      hit: body.querySelector('.hit'),
      dl: body.querySelector('.door.l'),
      dr: body.querySelector('.door.r'),
      heading: content.querySelector('h2'),
      p: 0,        // 0 = in the pile, 1 = lifted to top centre
      door: 0,     // door angle in degrees
      last: '',
    };
  });

  const SLUGS = Object.fromEntries(boxes.map(b => [b.slug, b.i]));
  SLUGS.portfolio = 0;
  SLUGS.projects = SLUGS.work;
  SLUGS.featured = SLUGS.work;
  SLUGS.resume = 0;
  SLUGS.hello = 0;
  SLUGS.intro = 0;

  /* ------------------------------------------------------------------------
     Layout (recomputed on resize)
     ------------------------------------------------------------------------ */

  const L = {};

  function measure() {
    const r = stage.getBoundingClientRect();
    L.W = r.width;
    L.H = r.height;
    L.mobile = phoneQuery.matches;

    if (L.mobile) {
      L.bw = Math.min(L.W * .38, 170);
      L.bh = L.bw * .6;
      L.bd = L.bw * .56;
    } else {
      L.bw = clamp(L.W * .2, 200, 310);
      L.bh = L.bw * .43;
      L.bd = L.bw * .4;
    }

    L.railY = parseFloat(getComputedStyle(stage).getPropertyValue('--rail-y')) || 40;
    L.carTop = L.railY + 8 - CAR_H / 2;
    L.headTopMin = L.carTop + CAR_H + 12;       // shortest rod
    L.liftTop = L.headTopMin + GRIP;            // top edge of the lifted container
    L.liftH = L.mobile ? 1.24 : 1.4;            // the lifted box also grows a little taller, so its content fits at a readable size
    L.lift = liftScale();
  }

  function table() { return L.mobile ? MOBILE : DESK; }

  /** Visual height of a tilted container at size multiplier s (sh = extra height factor). */
  function visH(s, rx, sh = 1) {
    const r = rad(Math.abs(rx));
    return s * (L.bh * sh * Math.cos(r) + L.bd * Math.sin(r));
  }

  /** ~1.95× (2.4× on phones), but never wider than the stage or low enough to bury the pile. */
  function liftScale() {
    // ~1.95× on desktop, but use the room on tablets/large screens (up to ~60% of the stage width)
    const wanted = L.mobile ? 2.4 : Math.max(1.95, (L.W * .6) / L.bw);
    const pad = L.mobile ? 14 : 48;
    const byWidth = (L.W - pad * 2) / L.bw;
    // top of the pile, counting the corners raised by each container's rotateZ
    const pileTop = Math.min(...table().map(p => {
      const z = rad(Math.abs(p[4]));
      return p[1] * L.H - (visH(1, p[2]) * Math.cos(z) + L.bw * Math.sin(z)) / 2;
    }));
    // may overlap the highest pile corners by ~16px: the held box hangs in front of them
    const byHeight = (pileTop + 16 - L.liftTop) / (visH(1, -7, L.liftH) * 1.06);   // 1.06 ≈ perspective
    return Math.max(1.2, Math.min(wanted, byWidth, byHeight));
  }

  function pilePose(i) {
    const [x, y, rx, ry, rz] = table()[i];
    return { x: x * L.W, y: y * L.H, rx, ry, rz, s: 1, sh: 1 };
  }

  function liftPose() {
    const s = L.lift, rx = -7, ry = L.mobile ? -8 : -11;
    return { x: L.W / 2, y: L.liftTop + visH(s, rx, L.liftH) / 2, rx, ry, rz: 0, s, sh: L.liftH };
  }

  /** Pose of a container somewhere between the pile (p=0) and the top centre (p=1). */
  function poseOf(b) {
    const a = pilePose(b.i);
    if (b.p <= 0) return a;
    const z = liftPose();
    const p = b.p;
    const q = 1 - (1 - p) * (1 - p);   // height leads, so the path arcs like a real lift
    return {
      x: lerp(a.x, z.x, p),
      y: lerp(a.y, z.y, q),
      rx: lerp(a.rx, z.rx, p),
      ry: lerp(a.ry, z.ry, p),
      rz: lerp(a.rz, z.rz, p),
      s: lerp(1, z.s, p),
      sh: lerp(1, z.sh, p),
    };
  }

  const topOf = P => P.y - visH(P.s, P.rx, P.sh) / 2;
  const fingerLen = P => 12 + visH(P.s, P.rx, P.sh) * .5;
  const pileZ = b => 10 + Math.round(table()[b.i][1] * 100);

  /* ------------------------------------------------------------------------
     Rendering
     ------------------------------------------------------------------------ */

  const claw = { x: 0, top: 0, span: 0, flen: 0, open: 1 };
  let held = null;

  function renderBox(b) {
    const P = poseOf(b);
    const w = L.bw * P.s, h = L.bh * P.s * P.sh, d = L.bd * P.s;
    const key = [P.x, P.y, P.rx, P.ry, P.rz, w, h, b.door].map(n => n.toFixed(2)).join();
    if (key === b.last) return;
    b.last = key;

    const st = b.el.style;
    st.setProperty('--w', w.toFixed(2) + 'px');
    st.setProperty('--h', h.toFixed(2) + 'px');
    st.setProperty('--d', d.toFixed(2) + 'px');
    st.transform = `translate3d(${(P.x - w / 2).toFixed(2)}px, ${(P.y - h / 2).toFixed(2)}px, 0)`;
    b.body.style.transform =
      `translateY(var(--hov)) rotateX(${P.rx.toFixed(2)}deg) rotateY(${P.ry.toFixed(2)}deg) rotateZ(${P.rz.toFixed(2)}deg)`;
    b.dl.style.transform = `rotateY(${(-b.door).toFixed(2)}deg)`;
    b.dr.style.transform = `rotateY(${b.door.toFixed(2)}deg)`;
  }

  /** While holding a container, the claw is derived from it, so they never drift apart. */
  function syncClawTo(b) {
    const P = poseOf(b);
    claw.x = P.x;
    claw.top = topOf(P) - GRIP;
    claw.span = 1.06 * L.bw * P.s;
    claw.flen = fingerLen(P);
  }

  function renderClaw() {
    if (held) syncClawTo(held);
    const { x, top, span, flen, open } = claw;
    const carBottom = L.carTop + CAR_H;
    const rodLen = Math.max(4, top - carBottom + 10);

    parts.car.style.transform = `translate3d(${x - CAR_W / 2}px, ${L.carTop}px, 0)`;
    parts.rod.style.transform = `translate3d(${x - ROD_W / 2}px, ${carBottom - 5}px, 0) scaleY(${rodLen / 40})`;
    parts.head.style.transform = `translate3d(${x - HEAD_W / 2}px, ${top}px, 0)`;
    parts.arms.style.width = `${span}px`;
    parts.arms.style.transform = `translate3d(${x - span / 2}px, ${top + 28}px, 0)`;
    parts.fl.style.height = parts.fr.style.height = `${flen}px`;
    parts.fl.style.transform = `rotate(${FINGER_OPEN * open}deg)`;
    parts.fr.style.transform = `rotate(${-FINGER_OPEN * open}deg)`;
  }

  function renderAll(force) {
    boxes.forEach(b => {
      if (force) b.last = '';
      if (b !== held) b.el.style.zIndex = pileZ(b);
      renderBox(b);
    });
    renderClaw();
  }

  /* ------------------------------------------------------------------------
     Tween engine (promise-based; instant with reduced motion)
     ------------------------------------------------------------------------ */

  function tween(ms, ease, step, active = []) {
    const draw = () => { active.forEach(renderBox); renderClaw(); };
    if (motionQuery.matches || ms <= 0 || document.hidden) {
      step(1);
      draw();
      return Promise.resolve();
    }
    return new Promise(resolve => {
      const t0 = performance.now();
      const frame = now => {
        const t = Math.min(1, (now - t0) / ms);
        step(ease(t));
        draw();
        if (t < 1) requestAnimationFrame(frame);
        else resolve();
      };
      requestAnimationFrame(frame);
    });
  }

  /* ------------------------------------------------------------------------
     The pick sequence
     ------------------------------------------------------------------------ */

  function setOpen(b, open) {
    b.el.classList.toggle('is-open', open);
    b.content.inert = !open;
    b.hit.setAttribute('aria-expanded', String(open));
    b.hit.tabIndex = open ? -1 : 0;
  }

  async function pick(i, { focus }) {
    const b = boxes[i];

    if (held === b) {
      if (focus) b.heading.focus({ preventScroll: true });
      return;
    }

    b.el.classList.add('is-target');

    // 1. Put back whatever we're holding
    if (held) {
      const h = held;
      setOpen(h, false);
      const d0 = h.door;
      await tween(T.close, EASE, t => { h.door = d0 * (1 - t); }, [h]);
      await tween(T.lower, EASE, t => { h.p = 1 - t; }, [h]);
      await tween(T.release, BOUNCE, t => { claw.open = t; }, [h]);
      held = null;
      h.el.classList.remove('is-held');
      h.el.style.zIndex = pileZ(h);
    }

    // 2. Travel along the rail to above the chosen container, fingers open
    const s = { ...claw };
    await tween(T.travel, EASE, t => {
      const P = pilePose(i);
      claw.x = lerp(s.x, P.x, t);
      claw.top = lerp(s.top, L.headTopMin, t);
      claw.span = lerp(s.span, 1.06 * L.bw, t);
      claw.flen = lerp(s.flen, fingerLen(P), t);
      claw.open = lerp(s.open, 1, t);
    });

    // 3. Drop onto it
    const top0 = claw.top;
    await tween(T.drop, EASE, t => {
      const P = pilePose(i);
      claw.x = P.x;
      claw.top = lerp(top0, topOf(P) - GRIP, t);
    });

    // 4. Grip
    await tween(T.grip, EASE, t => { claw.open = 1 - t; });
    held = b;
    b.el.classList.remove('is-target');
    b.el.classList.add('is-held');
    b.el.style.zIndex = 200;

    // 5. Lift to the top centre — straightens and grows (real width/height/depth)
    await tween(T.lift, EASE, t => { b.p = t; }, [b]);

    // 6. Swing the doors open; content fades in on the way
    let shown = false;
    await tween(T.doors, x => x, t => {
      b.door = DOOR_OPEN * SPRING(t);
      if (!shown && t > .28) { shown = true; setOpen(b, true); }
    }, [b]);
    b.door = DOOR_OPEN;
    renderBox(b);
    setOpen(b, true);

    // 7. Tell everyone
    live.textContent = `${b.name} opened`;
    updateLocation(b);
    if (focus) b.heading.focus({ preventScroll: true });
  }

  function updateLocation(b) {
    if (b.i === 0) {
      if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    } else if (location.hash !== `#${b.slug}`) {
      history.replaceState(null, '', `#${b.slug}`);
    }
    navLinks.forEach(a => {
      if (SLUGS[a.dataset.pick] === b.i) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
  }

  /* Queue: one sequence at a time; clicks during a sequence keep only the latest. */
  let running = false;
  let pending = null;

  function request(i, opts = { focus: true }) {
    if (i == null || !boxes[i]) return;
    pending = { i, opts };
    if (!running) run();
  }

  async function run() {
    running = true;
    clawEl.classList.add('is-busy');
    try {
      while (pending) {
        const job = pending;
        pending = null;
        await pick(job.i, job.opts);
      }
    } finally {
      running = false;
      clawEl.classList.remove('is-busy');
    }
  }

  /* ------------------------------------------------------------------------
     Input
     ------------------------------------------------------------------------ */

  stage.addEventListener('click', e => {
    const el = e.target.closest('.box');
    if (!el || e.target.closest('.content')) return;   // links inside an open container never move the claw
    const b = boxes.find(x => x.el === el);
    if (!b) return;
    // MY RESUME: a real click also opens the CV in a new tab (inside the click, so it isn't blocked).
    // Auto-open on load, Escape and deep links only run the claw.
    request(b.i);
  });

  navLinks.forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    request(SLUGS[a.dataset.pick]);
  }));

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.defaultPrevented) request(0);
  });

  window.addEventListener('hashchange', () => {
    const i = SLUGS[location.hash.slice(1)];
    if (i != null) request(i);
  });

  // The stage clips its overflow; never let focus scroll it sideways or down.
  stage.addEventListener('scroll', () => { stage.scrollTop = 0; stage.scrollLeft = 0; });

  /* ------------------------------------------------------------------------
     Resize
     ------------------------------------------------------------------------ */

  let resizeFrame = 0;
  const onResize = () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => { measure(); renderAll(true); });
  };
  new ResizeObserver(onResize).observe(stage);
  phoneQuery.addEventListener?.('change', onResize);

  /* ------------------------------------------------------------------------
     Top 3 projects (from projects.json → featured)
     ------------------------------------------------------------------------ */

  const hashString = s => [...String(s)].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;  // FNV-1a
  const isUrl = u => typeof u === 'string' && /^https?:\/\//i.test(u.trim());
  const titleCase = name => String(name).replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\b\w/g, c => c.toUpperCase());

  function renderTop3(list) {
    const ul = document.getElementById('top3');
    if (!ul) return;
    ul.innerHTML = list.slice(0, 3).map(p => {
      const title = p.title || titleCase(p.name || '');
      const tech = (p.tech && p.tech.length ? p.tech : (p.topics && p.topics.length ? p.topics : [p.language])).filter(Boolean).slice(0, 3);
      const color = ACCENTS[hashString(p.name || title) % ACCENTS.length];
      const links = [
        isUrl(p.homepage) ? `<a href="${esc(p.homepage)}" target="_blank" rel="noopener" aria-label="${esc(title)} live site">Live ↗</a>` : '',
        isUrl(p.url) ? `<a href="${esc(p.url)}" target="_blank" rel="noopener" aria-label="${esc(title)} source code">Code ↗</a>` : '',
      ].join('');
      return `
        <li class="card${p.badge ? ' has-badge' : ''}" style="--cc:${color}">
          <h3>${esc(title)}${p.badge ? ` <span class="card-badge">${esc(p.badge)}</span>` : ''}</h3>
          <p>${esc(p.summary || p.description || '')}</p>
          ${tech.length ? `<ul class="chip-list">${tech.map(t => `<li class="chip">${esc(t)}</li>`).join('')}</ul>` : ''}
          ${links ? `<div class="card-links">${links}</div>` : ''}
        </li>`;
    }).join('');
  }

  async function loadTop3() {
    let list = [];
    try {
      const res = await fetch(`projects.json?v=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const all = Array.isArray(data.projects) ? data.projects : [];
        list = all.filter(p => p.featured);
        if (list.length < 3) list = list.concat(all.filter(p => !p.featured)).slice(0, 3);
      }
    } catch { /* fall through to the fallback list */ }
    renderTop3(list.length ? list : FALLBACK_PROJECTS);
  }

  function setupCertificates() {
    document.querySelectorAll('[data-cert]').forEach(link => {
      const url = CERTIFICATES[link.dataset.cert];
      if (!isUrl(url)) return;               // stays disabled
      link.href = url.trim();
      link.target = '_blank';
      link.rel = 'noopener';
      link.removeAttribute('aria-disabled');
      ['click', 'pointerdown'].forEach(t => link.addEventListener(t, e => e.stopPropagation()));
      link.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
    });
  }

  /* ------------------------------------------------------------------------
     Boot
     ------------------------------------------------------------------------ */

  measure();
  claw.x = L.W / 2;
  claw.top = L.headTopMin;
  claw.span = 1.06 * L.bw;
  claw.flen = 12 + visH(1, -14) * .5;
  claw.open = 1;
  renderAll(true);
  renderTop3(FALLBACK_PROJECTS);
  loadTop3();
  setupCertificates();

  const start = SLUGS[location.hash.slice(1)] ?? 0;
  setTimeout(() => request(start, { focus: start !== 0 }), 500);

  // Developer reminder: count the placeholders still waiting to be filled in.
  const todo = (document.documentElement.innerHTML.match(/\[ADD/g) || []).length;
  if (todo) console.info(`%c[Depot] ${todo} "[ADD: …]" placeholders left on this page.`, 'color:#f6b919;font-weight:bold');
})();
