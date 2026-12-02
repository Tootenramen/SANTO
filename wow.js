/* SANTO: the live window (a simulation with made-up data) and the video player */
(function () {
  var win = document.querySelector('#live .win');
  if (!win) return;
  var steps = [
    ['#22d3ee', 'ARRIVES', 'SANTO', 'An alert lands.', ['<b>Impossible travel on a privileged account</b>']],
    ['#8fb4ff', 'RANKED', 'CELIA', 'This one goes first.', ['Privileged account &middot; high severity']],
    ['#ff3fb5', 'EXPLAINED', 'ANA', 'What it means.', ['Two sign-ins, too far apart for one trip.']],
    ['#38e08a', 'DRAFTED', 'POWER', 'Here is the draft.', ['Case &rarr; your OK &rarr; sign out']],
    ['#ffb454', 'YOUR CALL', 'YOU', 'Your call.', []],
    ['#f6e84a', 'ON RECORD', 'THE RECORD', 'Written down.', []]
  ];
  var rail = win.querySelector('.rail'), screen = win.querySelector('.screen');
  var at = 0, said = '', ms = 0, seen = false, hover = false;
  steps.forEach(function (s, i) {
    var b = document.createElement('button');
    b.type = 'button'; b.style.setProperty('--c', s[0]); b.innerHTML = s[1] + '<u></u>';
    b.onclick = function () { show(i); };
    rail.appendChild(b);
  });
  var tabs = rail.children;
  /* the approval step waits much longer: nobody gets approved for you */
  function life() { return at === 4 ? 9000 : 3200; }
  function show(i) {
    at = i; ms = 0;
    if (i === 0) said = '';
    var s = steps[i], lines = s[4];
    if (i === 5) lines = [said === 'yes' ? 'Approved by you' : said === 'no' ? 'Declined by you. Nothing ran.' : 'No answer from you. Nothing ran.'];
    screen.style.setProperty('--c', s[0]);
    screen.innerHTML = '<span class="who2">' + s[2] + '</span><h3>' + s[3] + '</h3>' + lines.map(function (l) { return '<div class="ln">' + l + '</div>'; }).join('') +
      (i === 4 ? '<div class="yesno"><button type="button" data-a="yes">APPROVE</button><button type="button" data-a="no">SAY NO</button></div>' : '');
    [].forEach.call(tabs, function (b, n) {
      b.classList.toggle('on', n === i); b.classList.toggle('did', n < i);
      b.lastChild.style.transform = 'scaleX(0)';
    });
  }
  screen.addEventListener('click', function (e) {
    var a = e.target.getAttribute('data-a');
    if (a) { said = a; show(5); }
  });
  win.addEventListener('mouseenter', function () { hover = true; });
  win.addEventListener('mouseleave', function () { hover = false; });
  setInterval(function () {
    if (!seen || document.hidden || (hover && at === 4)) return;
    ms += 100;
    tabs[at].lastChild.style.transform = 'scaleX(' + Math.min(1, ms / life()) + ')';
    if (ms >= life()) show((at + 1) % steps.length);
  }, 100);
  show(0);
  new IntersectionObserver(function (e) {
    var now = e[e.length - 1].isIntersecting;
    if (now && !seen) show(0);
    seen = now;
  }, { threshold: .3 }).observe(win);

  /* one player, five explainers: it moves on after each one has had its turn */
  var reel = document.querySelector('.reel');
  if (!reel) return;
  var pt = reel.querySelectorAll('.tabs button'), pn = reel.querySelectorAll('.pane'), cur = 0, inView = false, held = 0;
  function shown(n) { return n === cur || n === (cur + 1) % pn.length; }
  function sync() { [].forEach.call(pn, function (p, n) { var v = p.querySelector('video'); v.muted = true; if (shown(n) && inView) { var q = v.play(); if (q && q.catch) q.catch(function () {}); } else v.pause(); }); }
  function pick(i) {
    cur = i; held = 0;
    [].forEach.call(pt, function (b, n) { b.classList.toggle('on', shown(n)); b.setAttribute('aria-selected', String(shown(n))); pn[n].classList.toggle('on', shown(n)); pn[n].style.order = (n - i + pn.length) % pn.length; });
    sync();
  }
  [].forEach.call(pt, function (b, n) { b.onclick = function () { pick(n); held = -20; }; });
  setInterval(function () { if (inView && !document.hidden && ++held >= 8) pick((cur + 2) % pn.length); }, 1000);
  new IntersectionObserver(function (e) { inView = e[e.length - 1].isIntersecting; sync(); }, { threshold: .3 }).observe(reel);
  pick(0);
})();

/* wide screens: zoom the heading and the demo window until together they fill one screen */
(function () {
  var parts = ['#live .whead', '#live .frame', '#live .winnote'].map(function (q) { return document.querySelector(q); });
  if (parts.some(function (p) { return !p; })) return;
  function fit() {
    var reel = document.querySelector('#live .reel');
    parts.forEach(function (p) { p.style.zoom = ''; });
    if (reel) reel.style.marginTop = '';
    if (innerWidth < 900 || innerWidth < innerHeight) return;
    var span = parts[2].getBoundingClientRect().bottom - parts[0].querySelector('.gkick').getBoundingClientRect().top;
    var k = Math.max(.65, Math.min(1.7, (innerHeight - 100) / span, innerWidth * .95 / parts[1].getBoundingClientRect().width));
    parts.forEach(function (p) { p.style.zoom = k.toFixed(3); });
    /* the video tabs begin under the bottom edge: they are the next stop, not part of this one */
    var tall = parts[2].getBoundingClientRect().bottom - parts[0].querySelector('.gkick').getBoundingClientRect().top;
    var above = Math.max(84, Math.min(150, innerHeight - tall - 24));
    if (reel) reel.style.marginTop = Math.max(44, Math.ceil(innerHeight - above - tall + 24)) + 'px';
  }
  addEventListener('resize', fit);
  addEventListener('load', fit);
  if (document.fonts) document.fonts.ready.then(fit);
  fit();
})();
/* phones: tap a "follow the light" block to open its detail, one at a time */
(function () {
  var ol = document.querySelector('#light ol'); if (!ol) return;
  function toggle(li) { var was = li.classList.contains('open'); ol.querySelectorAll('li.open').forEach(function (x) { x.classList.remove('open'); x.setAttribute('aria-expanded', 'false'); }); if (!was) { li.classList.add('open'); li.setAttribute('aria-expanded', 'true'); } }
  ol.querySelectorAll('li').forEach(function (li) { li.tabIndex = 0; li.setAttribute('role', 'button'); li.setAttribute('aria-expanded', 'false'); });
  ol.addEventListener('click', function (e) { var li = e.target.closest('li'); if (li && innerWidth <= 600) toggle(li); });
  ol.addEventListener('keydown', function (e) { var li = e.target.closest && e.target.closest('li'); if (li && innerWidth <= 600 && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(li); } });
})();

/* phones: the demo window and the video blocks each shrink to fit the screen that is really visible */
(function () {
  var parts = ['#live .whead', '#live .frame', '#live .winnote'].map(function (q) { return document.querySelector(q); });
  var reel = document.querySelector('#live .reel');
  if (parts.some(function (p) { return !p; })) return;
  function fitPhone() {
    var phone = innerWidth <= 600 && innerHeight > innerWidth;
    var set = function (els, k) { els.forEach(function (e) { if (e) e.style.zoom = k >= .999 ? '' : k.toFixed(3); }); };
    if (!phone) { if (innerWidth <= 600) return; if (parts[0].style.zoom === '' && (!reel || reel.style.zoom === '')) return; if (innerWidth < 900) { set(parts, 1); set([reel], 1); } return; }
    /* some phone browsers report a height that runs under their own bars, so never trust more than about 78% of the screen */
    var room = Math.min(innerHeight, (window.visualViewport && visualViewport.height) || innerHeight, (screen.height || innerHeight) * .78) - 28;
    set(parts, 1); set([reel], 1);
    var top = parts[0].querySelector('.gkick').getBoundingClientRect().top, span = parts[2].getBoundingClientRect().bottom - top;
    if (span > room) { var k = Math.max(.5, room / span); set(parts, k); }
    if (reel) { var kk = 1; for (var i = 0; i < 6; i++) { var h = reel.getBoundingClientRect().height; if (h <= room || kk <= .45) break; kk = Math.max(.45, kk * room / h * .98); set([reel], kk); } }
  }
  addEventListener('resize', fitPhone);
  addEventListener('orientationchange', fitPhone);
  addEventListener('load', fitPhone);
  if (document.fonts) document.fonts.ready.then(fitPhone);
  fitPhone();
})();
