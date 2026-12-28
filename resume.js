/* ==========================================================================
   Résumé / CV link: the ONE place to connect your CV.

   Option A: put your PDF in this folder named  resume.pdf  (nothing to edit).
   Option B: paste a full link below, e.g. a Google Drive "anyone with the link" URL.

   Every element with  data-resume  uses this (the "Download CV" nav button and
   the Résumé link in Say Hello). Until the PDF exists they stay visible but
   disabled, with a small "Soon" tag. Nothing links to a missing file.
   ========================================================================== */
window.RESUME_URL = 'resume.pdf';

(() => {
  'use strict';

  const url = String(window.RESUME_URL || '').trim();
  const links = [...document.querySelectorAll('[data-resume]')];
  if (!links.length) return;

  // A résumé click must never reach the container stage (no claw moves).
  const stop = e => e.stopPropagation();
  links.forEach(link => {
    link.addEventListener('click', stop);
    link.addEventListener('pointerdown', stop);
    link.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  });

  const external = /^https?:\/\//i.test(url) && new URL(url, location.href).origin !== location.origin;

  const enable = () => links.forEach(link => {
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener';
    link.removeAttribute('aria-disabled');
    link.removeAttribute('title');
    if (!external) link.setAttribute('download', 'Sanchit-Garg-Resume.pdf');
  });

  const disable = () => links.forEach(link => {
    link.removeAttribute('href');
    link.removeAttribute('target');
    link.removeAttribute('download');
    link.setAttribute('aria-disabled', 'true');
    link.title = 'Résumé coming soon';
  });

  disable();                         // safe default until we know the file exists
  if (!url) return;
  if (external) { enable(); return; } // can't check other sites; trust the link

  fetch(url, { method: 'HEAD', cache: 'no-store' })
    .then(res => {
      const type = res.headers.get('content-type') || '';
      if (res.ok && !/text\/html/i.test(type)) enable();
    })
    .catch(() => { /* stays disabled */ });
})();
