/* AgentArena — the ground: a fine hexagonal field behind every page, lit from the upper left.
   Drawn once per size and theme on canvas. The pointer moves a soft lamp that picks out the
   cells under it, and scrolling lets the near layer drift a few pixels: transforms only.
   With reduced motion it is one still picture. Lines are calmer in the text column. */
(function () {
  "use strict";

  var variant = window.AA_GROUND || "c";
  var BLEED = 48;
  var LAMP = 640;
  var W = 0, H = 0, dpr = 1;
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  function make(tag, cls) {
    var n = document.createElement(tag);
    n.className = cls;
    return n;
  }

  var root = make("div", "aa-ground");
  root.setAttribute("aria-hidden", "true");
  var far = make("canvas", "aa-ground-layer");
  var near = make("canvas", "aa-ground-layer");
  var lamp = make("div", "aa-ground-lamp");
  var lit = make("canvas", "aa-ground-layer");
  root.appendChild(far);
  root.appendChild(near);
  lamp.appendChild(lit);
  root.appendChild(lamp);
  document.body.insertBefore(root, document.body.firstChild);

  /* the same field on every page and reload */
  function random(seed) {
    return function () {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
  }

  function rgb(token, fallback) {
    var v = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    var m = /^#([0-9a-f]{6})$/i.exec(v);
    if (!m) return fallback;
    var n = parseInt(m[1], 16);
    return (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255);
  }

  /* light falls from the upper left; the text column in the middle stays quieter */
  function light(x, y) {
    var dx = x - W * 0.08, dy = y + H * 0.12;
    var f = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) / Math.sqrt(W * W + H * H));
    var half = Math.min(W, 1320) / 2;
    var off = Math.min(1, Math.abs(x - W / 2) / half);
    var calm = 0.5 + 0.5 * off * off;
    return (0.12 + 0.88 * f * f) * calm;
  }

  function centres(r) {
    var list = [], dx = Math.sqrt(3) * r, dy = 1.5 * r;
    for (var row = -1; row * dy < H + BLEED * 2 + r; row++) {
      for (var col = -1; col * dx < W + BLEED * 2 + dx; col++) {
        list.push([col * dx + (row & 1 ? dx / 2 : 0) - BLEED, row * dy - BLEED]);
      }
    }
    return list;
  }

  function corner(c, r, i) {
    var a = Math.PI / 180 * (60 * i - 90);
    return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
  }

  function edges(g, c, r, from, to) {
    g.beginPath();
    var p = corner(c, r, from);
    g.moveTo(p[0], p[1]);
    for (var i = from + 1; i <= to; i++) {
      p = corner(c, r, i);
      g.lineTo(p[0], p[1]);
    }
  }

  function size(canvas) {
    var w = W + BLEED * 2, h = H + BLEED * 2;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    var g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, BLEED * dpr, BLEED * dpr);
    g.lineJoin = "round";
    g.lineCap = "round";
    return g;
  }

  /* three edges a cell, so that a shared edge is drawn once */
  function mesh(g, r, ink, alpha, flat) {
    g.lineWidth = 1;
    centres(r).forEach(function (c) {
      g.strokeStyle = "rgba(" + ink + "," + (alpha * (flat ? 1 : light(c[0], c[1]))).toFixed(4) + ")";
      edges(g, c, r, 0, 3);
      g.stroke();
    });
  }

  /* a cell raised off the field: face, a lit upper-left rim, a shadow below */
  function tile(g, c, r, t, k) {
    var f = light(c[0], c[1]) * k;
    edges(g, c, r, 0, 6);
    g.fillStyle = "rgba(" + t.ink + "," + (t.face * f).toFixed(4) + ")";
    g.fill();
    g.lineWidth = 1.5;
    edges(g, c, r, 1, 4);
    g.strokeStyle = "rgba(" + t.shade + "," + (t.drop * f).toFixed(4) + ")";
    g.stroke();
    edges(g, c, r, 4, 7);
    g.strokeStyle = "rgba(" + t.rim + "," + (t.shine * f).toFixed(4) + ")";
    g.stroke();
  }

  /* circuit traces that only ever run along the hexagon edges */
  function traces(g, r, t, count, k) {
    var rnd = random(911), cells = centres(r);
    var step = [0, 1, 2, 3, 4, 5].map(function (i) {
      var a = Math.PI / 180 * (60 * i + 30);
      return [r * Math.cos(a), r * Math.sin(a)];
    });
    for (var n = 0; n < count; n++) {
      var p = corner(cells[Math.floor(rnd() * cells.length)], r, 2);
      var colour = n % 9 === 4 ? t.violet : t.ink;
      var f = light(p[0], p[1]) * k;
      var dir = 0, turn = 1, len = 4 + Math.floor(rnd() * 9);
      var x = p[0], y = p[1];
      g.beginPath();
      g.moveTo(x, y);
      for (var s = 0; s < len; s++) {
        dir = (dir + turn + 6) % 6;
        turn = -turn;
        if (rnd() < 0.16) turn = -turn;
        x += step[dir][0];
        y += step[dir][1];
        g.lineTo(x, y);
      }
      g.lineWidth = 1.25;
      g.strokeStyle = "rgba(" + colour + "," + (t.trace * f).toFixed(4) + ")";
      g.stroke();
      [[p[0], p[1]], [x, y]].forEach(function (q) {
        g.beginPath();
        g.arc(q[0], q[1], 2.5, 0, Math.PI * 2);
        g.stroke();
      });
    }
  }

  function theme() {
    var dark = document.documentElement.getAttribute("data-bs-theme") === "dark";
    return dark
      ? { ink: "198,205,224", violet: rgb("--good", "167,155,224"), rim: "214,220,238", shade: "0,0,0",
          line: 0.095, trace: 0.19, face: 0.036, shine: 0.19, drop: 0.75, lamp: 0.13 }
      : { ink: "40,44,62", violet: rgb("--good", "88,71,153"), rim: "255,255,255", shade: "40,44,62",
          line: 0.085, trace: 0.16, face: 0.022, shine: 0.95, drop: 0.13, lamp: 0.12 };
  }

  function draw() {
    W = window.innerWidth;
    H = Math.max(window.innerHeight, root.clientHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    var t = theme(), a = size(far), b = size(near), c = size(lit);
    var area = (W * H) / (1440 * 900);
    var rnd = random(77);
    if (variant === "a") {
      mesh(a, 30, t.ink, t.line);
      centres(30).forEach(function (cell) { if (rnd() < 0.055) tile(b, cell, 27, t, 1); });
      mesh(c, 30, t.ink, t.lamp, true);
    } else if (variant === "b") {
      mesh(a, 26, t.ink, t.line * 0.6);
      traces(b, 26, t, Math.round(70 * area), 1);
      traces(c, 26, t, Math.round(70 * area), 1.2);
      mesh(c, 26, t.ink, t.lamp * 0.6, true);
    } else {
      mesh(a, 18, t.ink, t.line * 0.65);
      centres(46).forEach(function (cell) {
        var roll = rnd();
        if (roll < 0.17) tile(b, cell, 43, t, roll < 0.05 ? 1.5 : 0.9);
      });
      traces(b, 46, t, Math.round(14 * area), 0.8);
      mesh(c, 18, t.ink, t.lamp, true);
    }
  }

  /* ---------- One slow response: the lamp follows, the near layer drifts ---------- */
  var goal = { x: 0, y: 0, s: 0, seen: false };
  var now = { x: 0, y: 0, s: 0 };
  var frame = 0;

  function place() {
    var x = now.x - LAMP / 2, y = now.y - LAMP / 2;
    var drift = -Math.min(BLEED - 8, now.s * 0.04);
    var sway = goal.seen ? (now.x / W - 0.5) * -10 : 0;
    near.style.transform = "translate3d(" + sway.toFixed(2) + "px," + drift.toFixed(2) + "px,0)";
    lamp.style.transform = "translate3d(" + x.toFixed(1) + "px," + y.toFixed(1) + "px,0)";
    lit.style.transform = "translate3d(" + (-x).toFixed(1) + "px," + (-y).toFixed(1) + "px,0)";
  }

  function tick() {
    var left = 0;
    ["x", "y", "s"].forEach(function (k) {
      now[k] += (goal[k] - now[k]) * 0.05;
      left += Math.abs(goal[k] - now[k]);
    });
    place();
    frame = left > 0.5 ? window.requestAnimationFrame(tick) : 0;
  }

  function wake() {
    if (!frame && !reduced.matches) frame = window.requestAnimationFrame(tick);
  }

  window.addEventListener("pointermove", function (e) {
    if (e.pointerType === "touch" || reduced.matches) return;
    if (!goal.seen) {
      goal.seen = true;
      now.x = e.clientX;
      now.y = e.clientY;
      root.classList.add("is-lamp");
    }
    goal.x = e.clientX;
    goal.y = e.clientY;
    wake();
  }, { passive: true });

  window.addEventListener("scroll", function () {
    goal.s = window.scrollY;
    wake();
  }, { passive: true });

  var wait = 0;
  window.addEventListener("resize", function () {
    window.clearTimeout(wait);
    wait = window.setTimeout(function () {
      /* a phone's address bar changes the height on every scroll: not worth a redraw */
      if (window.innerWidth !== W || window.innerHeight > H) draw();
    }, 150);
  });

  new MutationObserver(draw).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-bs-theme"]
  });

  draw();
})();
