/* Shared jewel camera for all five mockups: scroll zooms the jewel in, then slides it left.
   Per-page tuning via data attributes on <body>: data-start, data-gain, data-slide.
   Optional hook: window.SANTO_FRAME({y,h,zoomP,moveP}) */
(function () {
  var v = document.getElementById('jewel'), shade = document.getElementById('shade');
  var b = document.body.dataset;
  var START = parseFloat(b.start || .78), GAIN = parseFloat(b.gain || .3), SLIDE = parseFloat(b.slide || .27);
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var clamp = function (x, a, c) { return Math.min(c, Math.max(a, x)); };
  var ease = function (t) { return t * t * (3 - 2 * t); };
  // The rotating jewel is the page itself, so it always plays. iOS (Low Power Mode, Reduce Motion, in-app browsers) can block autoplay: retry on any touch.
  var tryPlay = function () { var p = v.play(); if (p && p.catch) p.catch(function () {}); };
  tryPlay();
  ['touchstart', 'touchend', 'pointerdown', 'click', 'scroll', 'keydown'].forEach(function (ev) { addEventListener(ev, function () { if (v.paused) tryPlay(); }, { passive: true }); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && v.paused) tryPlay(); });
  v.addEventListener('canplay', function () { if (v.paused) tryPlay(); });

  // word-by-word reveal for any .reveal paragraph
  var revs = [].map.call(document.querySelectorAll('.reveal'), function (el) {
    var words = el.textContent.trim().split(/\s+/);
    el.innerHTML = words.map(function (w) { return '<span' + (/^(SANTO|jewel|color|Color)/.test(w) ? ' class="hl"' : '') + '>' + w + '</span>'; }).join(' ');
    return { el: el, spans: el.querySelectorAll('span') };
  });

  // fade-in on enter
  var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) e.target.classList.add('in'); }); }, { threshold: .15 });
  [].forEach.call(document.querySelectorAll('.rise'), function (el) { io.observe(el); });

  var heroFade = [].slice.call(document.querySelectorAll('.hero-fade'));

  // Figma-style smooth scrolling: desktop wheel input is eased (inertia), phones keep native touch and the camera is eased instead
  var coarse = matchMedia('(pointer:coarse)').matches, smooth = !coarse && !reduce;
  var cur = scrollY, target = scrollY, lastSet = scrollY, camY = scrollY;
  var maxY = function () { return document.documentElement.scrollHeight - innerHeight; };
  if (smooth) {
    document.documentElement.style.scrollBehavior = 'auto';
    addEventListener('wheel', function (e) {
      if (e.ctrlKey) return;
      e.preventDefault();
      target = clamp(target + e.deltaY * (e.deltaMode === 1 ? 32 : 1), 0, maxY());
    }, { passive: false });
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href^="#"]');
      if (!a || a.getAttribute('href').length < 2) return;
      var el = document.querySelector(a.getAttribute('href'));
      if (el) { e.preventDefault(); target = clamp(el.getBoundingClientRect().top + scrollY, 0, maxY()); }
    });
  }

  function frame() {
    if (smooth) {
      if (Math.abs(scrollY - lastSet) > 2) { cur = target = scrollY; }      // scrollbar drag or keys: follow them
      else { cur += (target - cur) * .085; if (Math.abs(target - cur) < .4) cur = target; scrollTo(0, cur); }
      lastSet = scrollY; camY = scrollY;
    } else { camY += (scrollY - camY) * .14; if (Math.abs(scrollY - camY) < .3) camY = scrollY; }
    var h = innerHeight, y = camY, narrow = innerWidth <= 768;
    var zoomP = ease(clamp(y / h, 0, 1));
    var moveP = ease(clamp((y - h * .5) / (h * .9), 0, 1));
    var scale = narrow ? 1 + zoomP * .22 : START + zoomP * GAIN;
    var tx = narrow ? -moveP * .2 * innerWidth : -moveP * SLIDE * innerWidth + (1 - moveP) * .28 * innerWidth;
    // phones: the jewel starts in the open space between headline and text, then settles mid-screen
    var ty = 0, gap = narrow && document.querySelector('.jgap');
    if (gap) { var g = gap.getBoundingClientRect(); ty = (g.top + scrollY + g.height / 2 - innerHeight / 2) * (1 - moveP); }
    v.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0) scale(' + scale + ')';
    if (shade) shade.style.opacity = clamp(moveP * 1.2, 0, 1);
    var f = clamp(1 - y / (h * .55), 0, 1);
    heroFade.forEach(function (el) { el.style.opacity = f; });
    revs.forEach(function (r) {
      var rc = r.el.getBoundingClientRect(), p = clamp((h * .85 - rc.top) / (h * .65), 0, 1), n = Math.round(p * r.spans.length);
      for (var i = 0; i < r.spans.length; i++) r.spans[i].classList.toggle('on', i < n);
    });
    if (window.SANTO_FRAME) window.SANTO_FRAME({ y: y, h: h, zoomP: zoomP, moveP: moveP });
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

})();
