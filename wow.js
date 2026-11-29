/* SANTO: the live window (a simulation with made-up data) and the video player */
(function () {
  var win = document.querySelector('#live .win');
  if (!win) return;
  var steps = [
    ['#22d3ee', 'ARRIVES', 'SANTO · THE DOOR', 'An alert lands.', ['<b>Impossible travel on a privileged account</b>', 'Source: sample alert tool &middot; severity high', 'Kept exactly as it arrived.']],
    ['#8fb4ff', 'RANKED', 'CELIA', 'This one goes first.', ['Privileged account', 'High severity', 'Needs a person. The reasons are right there.']],
    ['#ff3fb5', 'EXPLAINED', 'ANA', 'Here is what it means.', ['One account signed in from two places too far apart for one trip.', 'Check first: was it a VPN, or the real owner?', 'I advise. You decide.']],
    ['#38e08a', 'DRAFTED', 'POWER', 'You said it. Here is the draft.', ['You: &ldquo;Open a case, ask me, then sign that account out.&rdquo;', '1 &middot; Open a case', '2 &middot; Wait for a person', '3 &middot; Sign the account out']],
    ['#ffb454', 'YOUR CALL', 'YOU', 'The draft is waiting for you.', ['Go ahead. Press one.']],
    ['#f6e84a', 'ON RECORD', 'THE AUDIT TRAIL', 'Written down.', []]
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
    if (i === 5) lines = ['Alert received', 'Ranked, explained and drafted', said === 'yes' ? 'Approved by you' : said === 'no' ? 'Declined by you. Nothing ran.' : 'No answer from you. Nothing ran.'];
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
