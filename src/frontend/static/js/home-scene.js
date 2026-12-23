/* AgentArena — the night circuit behind the home hero.
   Four cars of light on one loop. They do not move on their own: home.js reports the replay
   on screen with "aa:replay" events (lane, progress, finish), and each car drives to where
   its agent is. The frame loop stops as soon as the cars rest, and while the hero is off
   screen. With reduced motion every report is drawn at once. */
(function () {
  "use strict";

  var canvas = document.getElementById("heroScene");
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext("2d");
  var track = document.createElement("canvas");
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var N = 720;                 /* points around the loop */
  var START = 0.33;            /* where the line is (part of the loop): bottom left, under the headline's button */
  var LANES = ["A", "B", "C", "D"];
  var w = 0, h = 0, dpr = 1, gap = 12;
  var paths = [];              /* one list of points per lane */
  var colours = [];
  var dark = true;
  var cars = LANES.map(function () { return { p: 0, to: 0, on: false, flare: 0 }; });
  var frame = 0;
  var visible = true;
  var last = 0;

  function readColours() {
    var css = getComputedStyle(document.documentElement);
    dark = document.documentElement.getAttribute("data-bs-theme") !== "light";
    colours = LANES.map(function (l) { return css.getPropertyValue("--lane-" + l.toLowerCase()).trim(); });
  }

  /* a rounded-rectangle loop with a kink, so it reads as a circuit and not an oval */
  function point(t, lane) {
    var c = Math.cos(t), s = Math.sin(t);
    var off = (lane - 1.5) * gap;
    var rx = w * 0.47 - off, ry = h * 0.5 - 52 - off;
    var x = w / 2 + rx * Math.sign(c) * Math.pow(Math.abs(c), 0.55);
    var y = h / 2 + ry * Math.sign(s) * Math.pow(Math.abs(s), 0.55);
    /* the back straight dips into a chicane */
    if (s < 0) y += Math.exp(-Math.pow((c - 0.1) / 0.16, 2)) * 34;
    return [x, y];
  }

  function at(lane, p) {
    /* progress runs right-to-left in t, so the cars cross the near straight left to right */
    var u = START - p;
    var i = ((Math.round(u * N) % N) + N) % N;
    return paths[lane][i];
  }

  function line(g, lane, from, to) {
    g.beginPath();
    var steps = Math.max(2, Math.ceil(Math.abs(to - from) * N));
    for (var k = 0; k <= steps; k++) {
      var pt = at(lane, from + (to - from) * k / steps);
      if (k) g.lineTo(pt[0], pt[1]);
      else g.moveTo(pt[0], pt[1]);
    }
  }

  /* the part that never changes: tarmac, lane lines and the chequered line */
  function drawTrack() {
    var g = track.getContext("2d");
    track.width = canvas.width;
    track.height = canvas.height;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.lineJoin = "round";
    var ink = dark ? "141,176,255" : "40,44,60";
    var mid = [];
    for (var i = 0; i < N; i++) mid.push(point(i / N * Math.PI * 2, 1.5));
    g.beginPath();
    mid.forEach(function (p, k) { if (k) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); });
    g.closePath();
    g.strokeStyle = "rgba(" + ink + ",0.16)";
    g.lineWidth = gap * 4 + 4;
    g.stroke();
    g.strokeStyle = dark ? "rgb(14,17,27)" : "rgb(232,230,224)";
    g.lineWidth = gap * 4;
    g.stroke();
    g.lineWidth = 1;
    paths.forEach(function (path, lane) {
      g.beginPath();
      path.forEach(function (p, k) { if (k) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); });
      g.closePath();
      g.strokeStyle = colours[lane];
      g.globalAlpha = 0.2;
      g.stroke();
    });
    g.globalAlpha = 1;
    var a = at(0, 0), b = at(3, 0);
    var size = 6;
    var top = Math.min(a[1], b[1]) - gap / 2, bottom = Math.max(a[1], b[1]) + gap / 2;
    g.fillStyle = "rgba(" + (dark ? "236,237,239" : "22,23,26") + ",0.75)";
    for (var y = 0; top + y * size < bottom; y++) {
      for (var x = 0; x < 2; x++) if ((x + y) % 2 === 0) g.fillRect(a[0] + (x - 1) * size, top + y * size, size, size);
    }
  }

  function resize() {
    var box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    w = box.width;
    h = box.height;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    gap = w < 700 ? 8 : 13;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    paths = LANES.map(function (l, lane) {
      var out = [];
      for (var i = 0; i < N; i++) out.push(point(i / N * Math.PI * 2, lane));
      return out;
    });
    drawTrack();
    paint();
  }

  function paint() {
    if (!paths.length) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(track, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = "round";
    ctx.globalCompositeOperation = dark ? "lighter" : "source-over";
    cars.forEach(function (car, lane) {
      if (!car.on) return;
      var colour = colours[lane];
      ctx.strokeStyle = colour;
      /* the road already driven stays lit */
      if (car.p > 0.002) {
        line(ctx, lane, 0, car.p);
        ctx.globalAlpha = 0.3;
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
      /* the tail: three strokes, each shorter, wider and brighter */
      [[0.16, 9, 0.12], [0.09, 5, 0.35], [0.035, 4, 0.95]].forEach(function (s) {
        line(ctx, lane, car.p - s[0], car.p);
        ctx.lineWidth = s[1];
        ctx.globalAlpha = s[2];
        ctx.stroke();
      });
      var head = at(lane, car.p);
      var r = 22 + car.flare * 46;
      var glow = ctx.createRadialGradient(head[0], head[1], 0, head[0], head[1], r);
      glow.addColorStop(0, colour);
      glow.addColorStop(1, "transparent");
      ctx.globalAlpha = dark ? 0.55 + car.flare * 0.35 : 0.3;
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(head[0], head[1], r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = dark ? "#fff" : colour;
      ctx.beginPath();
      ctx.arc(head[0], head[1], 3, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  function tick(now) {
    frame = 0;
    var dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    var busy = false;
    cars.forEach(function (car) {
      var d = car.to - car.p;
      car.p += d * Math.min(1, dt * 4);
      if (Math.abs(d) > 0.001) busy = true;
      else car.p = car.to;
      car.flare = Math.max(0, car.flare - dt * 1.4);
      if (car.flare > 0) busy = true;
    });
    paint();
    if (busy) wake();
  }

  function wake() {
    if (!frame && visible) frame = window.requestAnimationFrame(tick);
  }

  document.addEventListener("aa:replay", function (e) {
    var d = e.detail;
    if (d.reset) {
      cars.forEach(function (car, lane) {
        car.on = d.labels.indexOf(LANES[lane]) >= 0;
        car.p = 0;
        car.to = 0;
        car.flare = 0;
      });
    } else {
      var car = cars[LANES.indexOf(d.label)];
      if (!car) return;
      if (d.p > car.to + 0.001) car.flare = Math.max(car.flare, d.p >= 1 ? 1 : 0.45);
      car.to = d.p;
    }
    if (reduced) {
      cars.forEach(function (car) { car.p = car.to; car.flare = 0; });
      paint();
    } else {
      wake();
    }
  });

  if (window.IntersectionObserver) {
    new IntersectionObserver(function (entries) {
      visible = entries[0].isIntersecting;
      if (visible) wake();
    }).observe(canvas);
  }

  new MutationObserver(function () {
    readColours();
    if (w) { drawTrack(); paint(); }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-bs-theme"] });

  if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas);
  else window.addEventListener("resize", resize);

  /* the circuit leans a little with the pointer; a transform, so nothing is redrawn */
  var hero = canvas.parentNode;
  if (!reduced && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
    hero.addEventListener("pointermove", function (e) {
      var box = hero.getBoundingClientRect();
      var x = (e.clientX - box.left) / box.width - 0.5;
      var y = (e.clientY - box.top) / box.height - 0.5;
      canvas.style.transform = "translate3d(" + (x * -14).toFixed(1) + "px, " + (y * -12).toFixed(1) + "px, 0)";
    });
  }

  readColours();
  resize();
})();
