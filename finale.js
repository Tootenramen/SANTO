/* SANTO grand finale. Runs through mock.js's SANTO_FRAME hook. */
(function () {
  var v = document.getElementById('jewel'), stage = document.getElementById('stage');
  var cv = document.createElement('canvas'); cv.id = 'fxc'; cv.setAttribute('aria-hidden', 'true'); stage.appendChild(cv);
  var g = cv.getContext('2d'), W, H;
  function size() { W = cv.width = innerWidth; H = cv.height = innerHeight; } size(); addEventListener('resize', size);
  var clamp = function (x) { return Math.min(1, Math.max(0, x)); };
  var ease = function (t) { return t * t * (3 - 2 * t); };
  var $ = function (s) { return document.querySelector(s); };
  var ready = function () { return v.readyState >= 2; };
  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---- 5 · THE GRAND FINALE ---- */
  var off = document.createElement('canvas'), og = off.getContext('2d'), dust = [];
  for (var d = 0; d < 170; d++) dust.push({ a: Math.random() * 6.283, r: Math.random(), s: .4 + Math.random(), h: Math.random() * 360 });
  function finale(s) {
    var f = $('#finale'), h = s.h, r = f.getBoundingClientRect();
    var p = clamp(-r.top / (r.height - h)), near = clamp((h - r.top) / h) * clamp(r.bottom / h);
    g.clearRect(0, 0, W, H);
    $('#finale .fw1').style.opacity = ease(clamp((p - .72) / .12));
    if (near <= 0) { v.style.opacity = 1; return; }
    var T = performance.now() * .001, cx = W / 2, cy = H / 2, R = Math.hypot(W, H) * .62;
    /* ACT 1 - the stone charges: it swells, its heartbeat speeds up, it starts to shake */
    var c = clamp(p / .37), beat = p < .39 ? Math.pow(Math.max(0, Math.sin(c * c * 38)), 6) : 0, shake = p < .39 && !calm ? Math.pow(c, 4) * 14 : 0;
    var gone = ease(clamp((p - .385) / .05));
    if (r.top < h) v.style.transform = 'translate3d(' + Math.sin(T * 71) * shake + 'px,' + Math.cos(T * 87) * shake + 'px,0) scale(' + (1 + ease(c) * 1.2 + beat * .09 * c) + ')';
    v.style.opacity = 1 - gone * .95;
    var sh = $('#shade'); if (sh) sh.style.opacity = Math.min(+sh.style.opacity, 1 - near);
    g.globalCompositeOperation = 'lighter';
    var burst = near * ease(c);
    for (var i = 0; i < 28; i++) {
      var a = i / 28 * 6.283 + T * .07 + p * 3, rg = g.createRadialGradient(cx, cy, 0, cx, cy, R);
      rg.addColorStop(0, 'hsla(' + i * 26 + ',100%,65%,' + (.2 + beat * .25) * burst * (1 - gone * .55) + ')'); rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, R, a, a + .06); g.closePath(); g.fill();
    }
    dust.forEach(function (q) {
      var m = (q.r + T * .05 * q.s + p * q.s * 1.6) % 1, mm = p < .39 ? 1 - m : m; /* sucked in, then blown out */
      g.strokeStyle = 'hsla(' + q.h + ',100%,72%,' + burst * (1 - mm * .8) + ')'; g.lineWidth = 1 + mm * 2.6;
      var len = .012 + shake * .004 + beat * .03;
      g.beginPath(); g.moveTo(cx + Math.cos(q.a) * mm * R, cy + Math.sin(q.a) * mm * R); g.lineTo(cx + Math.cos(q.a) * (mm + len) * R, cy + Math.sin(q.a) * (mm + len) * R); g.stroke();
    });
    /* ACT 2 - it breaks into light: three shockwaves */
    for (var w = 0; w < 3; w++) {
      var q2 = clamp((p - .39 - w * .025) / .2);
      if (q2 > 0 && q2 < 1) { g.strokeStyle = 'hsla(' + (w * 120 + p * 900) + ',100%,70%,' + (1 - q2) + ')'; g.lineWidth = 26 * (1 - q2) + 2; g.beginPath(); g.arc(cx, cy, ease(q2) * R * 1.15, 0, 6.2832); g.stroke(); }
    }
    g.globalCompositeOperation = 'source-over';
    /* ACT 3 - SANTO slams in one letter at a time, the jewel footage alive inside it */
    if (p > .41 && ready()) {
      if (off.width !== W || off.height !== H) { off.width = W; off.height = H; }
      og.globalCompositeOperation = 'source-over'; og.clearRect(0, 0, W, H);
      var face = function (px) { return '900 ' + px + 'px "Segoe UI",Arial,sans-serif'; };
      var fs = W * .23; og.font = face(fs); fs *= W * .9 / og.measureText('SANTO').width;
      /* colour travels left to right */
      var run = (T * .22) % 1, gr = og.createLinearGradient(-W + run * W, 0, W + run * W, 0), cols = ['#22d3ee', '#3b6bff', '#b14dff', '#ff3fb5', '#ffb454', '#38e08a'];
      for (var j = 0; j <= 12; j++) gr.addColorStop(j / 12, cols[j % 6]);
      og.fillStyle = gr; og.fillRect(0, 0, W, H);
      var vw2 = W * 1.4, vh2 = vw2 * 9 / 16;
      og.globalCompositeOperation = 'overlay'; og.drawImage(v, cx - vw2 / 2, cy - vh2 / 2, vw2, vh2);
      og.globalCompositeOperation = 'screen'; og.globalAlpha = .32; og.drawImage(v, cx - vw2 / 2, cy - vh2 / 2, vw2, vh2); og.globalAlpha = 1;
      og.globalCompositeOperation = 'destination-in'; og.font = face(fs); og.textAlign = 'left'; og.textBaseline = 'middle'; og.fillStyle = '#000';
      var word = 'SANTO', full = og.measureText(word).width, x0 = cx - full / 2, ty = H * .45;
      og.fillText(word, x0, ty);
      for (var n = 0; n < 5; n++) {
        var t = clamp((p - .43 - n * .022) / .05); if (t <= 0) continue;
        var lx = x0 + og.measureText(word.slice(0, n)).width, rx = x0 + og.measureText(word.slice(0, n + 1)).width, mid = (lx + rx) / 2;
        var z = 1 + Math.pow(1 - t, 3) * 3.2;
        g.save(); g.globalAlpha = clamp(t * 2); g.translate(mid, ty); g.scale(z, z); g.translate(-mid, -ty);
        g.shadowColor = 'hsla(' + (n * 70 + 190) + ',100%,62%,.85)'; g.shadowBlur = 26 + (1 - t) * 60;
        g.drawImage(off, lx, ty - fs * .62, rx - lx, fs * 1.24, lx, ty - fs * .62, rx - lx, fs * 1.24); g.restore();
        var hit = clamp(1 - Math.abs(t - .92) / .08);
        if (hit > 0 && t < 1) { g.fillStyle = 'rgba(255,255,255,' + hit * .14 + ')'; g.fillRect(0, 0, W, H); }
      }
    }
    var flash = calm ? 0 : clamp(1 - Math.abs(p - .405) / .035) * near;
    if (flash > 0) { g.fillStyle = 'rgba(255,255,255,' + flash + ')'; g.fillRect(0, 0, W, H); }
  }

  window.SANTO_FRAME = finale;

  /* short team videos play only while on screen */
  [].forEach.call(document.querySelectorAll('.crew video'), function (x) {
    x.muted = true;
    new IntersectionObserver(function (e) { if (e[0].isIntersecting) { var q = x.play(); if (q && q.catch) q.catch(function () {}); } else x.pause(); }, { threshold: .4 }).observe(x);
  });
})();
