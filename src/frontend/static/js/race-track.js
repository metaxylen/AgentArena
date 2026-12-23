/* AgentArena: the race itself (race-track.js, T-519)

   A television tracking shot of four cars on a floodlit straight, drawn on a canvas, with
   position, letter and time over it (that list is also the text equivalent of the scene). The
   road and the lamps rush past while agents work; the camera leans to the leader. One neutral
   dark scene: the lane colours (the --lane-* tokens) are only the cars' paint.

     var race = AgentArena.raceTrack.mount(host, { labels, maxSteps });
     race.update(ev, state, animate)  after every lane event; state = that lane's {status, steps, durationMs}
     race.time(label, ms)             the running lane clock
     race.name(label, text)           the reveal
     race.winner(label)               the judge's pick
     race.destroy()

   Honest mapping: how far along a running car is comes only from its step count of the step
   budget (a curve that only ever grows with the steps, always short of the finish line); a car
   that answered sprints over the line and rests there in finishing order, so it is always ahead
   of every car still running. Cars on the same step run level and share a position number.
*/
(function () {
  "use strict";

  var AA = window.AgentArena = window.AgentArena || {};
  var X0 = -11.5, SPAN = 23;               /* world units: the grid, and grid to the furthest finisher */
  var GAP = 1.75, ROAD = 3.7;              /* lane spacing, half the road */
  var LINE_U = 0.89;                       /* the finish line: past every running car, before every finisher */

  function el(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }

  /* how far along the straight a car is, 0..1; monotonic in steps, finished beats running */
  function progress(status, steps, maxSteps, finish) {
    if (status === "Done") return 1 - (Math.max(1, finish) - 1) * 0.033;
    var f = Math.min(steps, maxSteps) / (maxSteps + 1);
    return 0.82 * (1 - Math.pow(1 - f, 2.2)) / (1 - Math.pow(1 / (maxSteps + 1), 2.2));
  }

  /* the car of the Quick battle draw (CAR_PARTS and body path in home.js, a 64x142 drawing,
     nose up), laid on the road nose first: [along, across] in car units */
  var OUTLINE = [[28, 6], [36, 6], [40, 40], [49, 58], [52, 84], [47, 96], [44, 128], [20, 128], [17, 96], [12, 84], [15, 58], [24, 40]]
    .map(function (v) { return [(71 - v[1]) / 45, (v[0] - 32) / 42]; });

  function wrap(v, m) { return ((v % m) + m) % m; }

  /* a theme token (#rrggbb) as the page resolves it on this element */
  function token(node, name, fallback) {
    var v = getComputedStyle(node).getPropertyValue(name).trim();
    return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
  }

  function rgba(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
  }

  function mount(host, opts) {
    var labels = opts.labels.slice();
    var max = opts.maxSteps;
    var reduced = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    var accent = token(host, "--violet", "#a79be0");
    var dead = false, raf = 0, last = 0, W = 0, H = 0, dpr = 1;
    var scroll = 0, pace = 0, punch = 0, focus = 0;
    var cam = null, backdrop = null, sparks = [], flash = 0, calloutTimer = 0, finished = 0, winnerLabel = null;

    var root = el("div", "rtk");
    var stage = el("div", "rtk-stage");
    var canvas = el("canvas", "rtk-canvas");
    canvas.setAttribute("aria-hidden", "true");
    var ctx = canvas.getContext("2d");
    var callout = el("div", "rtk-callout");
    callout.setAttribute("aria-hidden", "true");
    var tower = el("ol", "rtk-tower");
    tower.setAttribute("aria-label", "Running order");
    stage.appendChild(canvas);
    stage.appendChild(callout);
    root.appendChild(tower);
    root.appendChild(stage);
    host.textContent = "";
    host.appendChild(root);

    var cars = {};
    var ahead = {};  /* per pair of cars: the one that was last strictly ahead */
    var order = labels.slice();
    labels.forEach(function (label, i) {
      var color = token(host, "--lane-" + label.toLowerCase(), "#8a93a8");
      var row = el("li", "rtk-row");
      row.style.setProperty("--c", color);
      var pos = el("span", "rtk-pos", "\u2013");
      var tag = el("span", "rtk-tag", label);
      tag.setAttribute("aria-hidden", "true");
      var name = el("span", "rtk-name visually-hidden", "Agent " + label);
      var state = el("span", "rtk-state visually-hidden", "On the grid");
      var time = el("span", "rtk-time", "0.00s");
      [pos, tag, name, state, time].forEach(function (n) { row.appendChild(n); });
      tower.appendChild(row);
      cars[label] = {
        label: label, lane: i, color: color, status: "Waiting", steps: 0,
        u: 0, v: 0, target: 0, finish: 0, boost: 0, smoke: 0,
        row: row, posEl: pos, nameEl: name, stateEl: state, timeEl: time
      };
    });

    function laneZ(car) { return (car.lane - (labels.length - 1) / 2) * GAP; }
    function xOf(u) { return X0 + u * SPAN; }
    function isOut(car) { return car.status === "Error" || car.status === "Step limit"; }

    /* ---------- camera: beside the road, raised and pitched down ---------- */

    function view(x, y, z) {
      var cy = 17, cz = 22, p = Math.atan2(cy, cz);
      var ry = y - cy, rz = z - cz;
      var depth = -ry * Math.sin(p) - rz * Math.cos(p);
      var up = ry * Math.cos(p) - rz * Math.sin(p);
      return [x / depth, -up / depth, depth];
    }

    function fit() {
      var half = W < 500 ? 15.8 : 14.6;
      var kx = (W / 2) / view(half, 0, ROAD * 0.4)[0];
      var far = view(0, 0, -ROAD)[1], near = view(0, 0, ROAD)[1];
      var top = H * (W < 500 ? 0.34 : H < 380 ? 0.23 : 0.27), bottom = H * 0.93;
      var ky = (bottom - top) / (near - far);
      cam = { kx: kx, ky: ky, ox: W / 2, oy: top - ky * far };
    }

    function P(x, y, z) {
      var s = view(x, y, z);
      return [cam.ox + cam.kx * s[0], cam.oy + cam.ky * s[1], cam.kx / s[2]];  /* [2] = px per unit */
    }

    function quad(c, pts, fill) {
      c.beginPath();
      pts.forEach(function (p, i) { if (i) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); });
      c.closePath();
      c.fillStyle = fill;
      c.fill();
    }

    /* ---------- the night behind the road, drawn once per size ---------- */

    function paintBackdrop() {
      backdrop = document.createElement("canvas");
      backdrop.width = canvas.width;
      backdrop.height = canvas.height;
      var c = backdrop.getContext("2d");
      c.scale(dpr, dpr);
      c.fillStyle = "#0a0b0f";
      c.fillRect(0, 0, W, H);
      var g = c.createRadialGradient(W / 2, -H * 0.2, 0, W / 2, -H * 0.2, Math.max(W * 0.6, H));
      g.addColorStop(0, "rgba(215,222,240,0.14)");
      g.addColorStop(1, "rgba(215,222,240,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    }

    /* ---------- the road, rushing past ---------- */

    function band(z0, z1, x0, x1, fill) {
      quad(ctx, [P(x0, 0, z0), P(x1, 0, z0), P(x1, 0, z1), P(x0, 0, z1)], fill);
    }

    function wall(x0, x1, z, h, fill) {
      quad(ctx, [P(x0, 0, z), P(x1, 0, z), P(x1, h, z), P(x0, h, z)], fill);
    }

    function drawRoad() {
      var far = P(0, 0, -ROAD), near = P(0, 0, ROAD);
      var road = ctx.createLinearGradient(0, far[1], 0, near[1]);
      road.addColorStop(0, "#15171e");
      road.addColorStop(1, "#23262f");
      band(-ROAD, ROAD, -26, 26, road);
      var x, i, z, m = Math.min(1, pace);

      /* pools of floodlight sweeping under the cars, one per mast */
      ctx.globalCompositeOperation = "lighter";
      for (x = -22 - wrap(scroll, 11); x < 30; x += 11) {
        var pool = P(x, 0, -0.4), r = pool[2] * 4.2;
        ctx.save();
        ctx.translate(pool[0], pool[1]); ctx.scale(1, 0.62);
        var light = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        light.addColorStop(0, "rgba(205,214,240," + (0.06 + m * 0.06) + ")");
        light.addColorStop(1, "rgba(205,214,240,0)");
        ctx.fillStyle = light;
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      ctx.globalCompositeOperation = "source-over";

      /* trackside: barrier blocks and floodlight masts going by */
      for (x = -24 - wrap(scroll, 4); x < 24; x += 4) {
        wall(x, x + 2, -ROAD - 1, 0.7, "#262933");
        wall(x + 2, x + 4, -ROAD - 1, 0.7, "#15171d");
      }
      for (x = -22 - wrap(scroll, 11); x < 26; x += 11) {
        var foot = P(x, 0, -ROAD - 1.7), top = P(x, 3.6, -ROAD - 1.7);
        ctx.strokeStyle = "rgba(170,176,192,0.35)";
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(foot[0], foot[1]); ctx.lineTo(top[0], top[1]); ctx.stroke();
        ctx.fillStyle = "rgba(232,236,246,0.9)";
        ctx.fillRect(top[0] - 7, top[1] - 2, 14, 4);
      }
      /* kerbs */
      [-ROAD, ROAD].forEach(function (edge) {
        for (var k = -26 - wrap(scroll, 2.4), n = 0; k < 26; k += 1.2, n++) {
          band(edge - 0.13, edge + 0.13, k, k + 1.2, n % 2 ? "#9ea3b1" : "#3a3e49");
        }
      });
      /* lane dashes and grain stretch with speed */
      for (i = 1; i < labels.length; i++) {
        z = (i - labels.length / 2) * GAP;
        for (x = -26 - wrap(scroll, 3.2); x < 26; x += 3.2) band(z - 0.03, z + 0.03, x, x + 0.9 + m * 0.9, "rgba(220,224,236,0.24)");
      }
      for (i = 0; i < 44; i++) {
        var gx = wrap(i * 7.31 - scroll, 44) - 22, gz = wrap(i * 2.17, 2 * ROAD - 0.6) - ROAD + 0.3;
        band(gz, gz + 0.045, gx, gx + 0.2 + m * 1.6, "rgba(206,212,228," + (0.04 + (i % 4) * 0.025) + ")");
      }

      /* the finish line and its gantry: fixed, the place everyone is driving for */
      var lx = xOf(LINE_U), w = 2 * ROAD / 14;
      for (i = 0; i < 14; i++) {
        for (var j = 0; j < 2; j++) {
          band(-ROAD + i * w, -ROAD + (i + 1) * w, lx + j * 0.32, lx + (j + 1) * 0.32, (i + j) % 2 ? "#e9ebf2" : "#0a0b0f");
        }
      }
      var g0 = P(lx, 0, -ROAD - 0.3), g1 = P(lx, 1.35, -ROAD - 0.3);
      ctx.strokeStyle = "#aab0c0";
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(g0[0], g0[1]); ctx.lineTo(g1[0], g1[1]); ctx.stroke();
      ctx.fillStyle = "#e9ebf2";
      ctx.fillRect(g1[0] - 30, g1[1] - 18, 60, 20);
      ctx.fillStyle = "#0a0b0f";
      ctx.font = "700 15px 'Barlow Condensed', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("FINISH", g1[0], g1[1] - 7);
    }

    /* streaks of air while the field is at speed */
    function drawWind() {
      var m = Math.min(1, pace);
      if (m < 0.05 || reduced) return;
      ctx.lineWidth = 1.2;
      for (var i = 0; i < 16; i++) {
        var x = W - wrap(scroll * (cam.kx * 0.04) * 42 + i * 211.3, W + 240) + 60;
        var y = H * 0.2 + wrap(i * 97.7, H * 0.8);
        ctx.strokeStyle = "rgba(220,224,236," + (0.05 + (i % 3) * 0.035) * m + ")";
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 40 + (i % 5) * 22, y); ctx.stroke();
      }
    }

    /* ---------- the cars ---------- */

    function leaders() {
      var top = 0, who = [];
      labels.forEach(function (l) {
        var c = cars[l];
        if (isOut(c)) return;
        var score = c.status === "Done" ? 1000 - c.finish : c.steps;
        if (score > top) { top = score; who = [l]; } else if (score === top && top) who.push(l);
      });
      return who;
    }

    /* the light a car drags behind it: longer at speed and on a surge */
    function drawTrail(car) {
      if (isOut(car)) return;
      var moving = car.status === "Running";
      var len = (moving ? 0.1 * Math.min(1, pace) : 0.02) + Math.abs(car.v) * 0.4 + car.boost * 0.12;
      var x = xOf(car.u) - 1.1, z = laneZ(car), tail = x - len * SPAN;
      var head = P(x, 0.3, z), end = P(tail, 0.3, z);
      var g = ctx.createLinearGradient(head[0], head[1], end[0], end[1]);
      g.addColorStop(0, rgba(car.color, 0.34 + car.boost * 0.45));
      g.addColorStop(1, rgba(car.color, 0));
      quad(ctx, [P(x, 0.3, z - 0.3), P(tail, 0.3, z - 0.04), P(tail, 0.3, z + 0.04), P(x, 0.3, z + 0.3)], g);
    }

    function carPlace(car, now) {
      var q = { x: xOf(car.u), z: laneZ(car) };
      if (car.status === "Running" && !reduced) {
        /* never more than a nose: the order on screen stays the order of the steps */
        q.x += Math.sin(now / 430 + car.lane * 1.9) * 0.16;
        q.z += Math.sin(now / 290 + car.lane * 2.6) * 0.07;
      }
      return q;
    }

    function drawCar(car, now) {
      var q = carPlace(car, now);
      var out = isOut(car);
      var live = car.status === "Running" && !reduced;
      var yaw = out ? 0.55 : 0;   /* a stopped car sits skewed across its lane */
      var dx = Math.cos(yaw), dz = Math.sin(yaw), nx = -dz, nz = dx;
      var shake = live ? Math.sin(now / 31 + car.lane * 2) * 0.015 : 0;
      var size = W < 500 ? 1.05 : H < 380 ? 0.8 : 0.9;
      function at(f, s, h) { return P(q.x + (dx * f * 1.25 + nx * s) * size, h * 1.2 * size + shake, q.z + (dz * f * 1.25 + nz * s) * size); }
      var mid = at(0, 0, 0), unit = mid[2];

      var who = leaders();
      var lit = reduced || Math.floor(now / 380) % 2 === 0;
      var shine = out ? (lit ? 0.4 : 0.08) : Math.max(car.boost * 0.45, who.length === 1 && who[0] === car.label ? 0.32 : 0);
      if (shine > 0) {
        var paint = out ? "#ff4a40" : car.color;
        ctx.globalCompositeOperation = "lighter";
        var g = ctx.createRadialGradient(mid[0], mid[1], 0, mid[0], mid[1], unit * 2.6);
        g.addColorStop(0, rgba(paint, shine));
        g.addColorStop(1, rgba(paint, 0));
        ctx.fillStyle = g;
        ctx.save();
        ctx.translate(mid[0], mid[1]); ctx.scale(1, 0.55); ctx.translate(-mid[0], -mid[1]);
        ctx.beginPath(); ctx.arc(mid[0], mid[1], unit * 2.6, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        ctx.globalCompositeOperation = "source-over";
      }

      var body = out ? "#565a68" : car.color;
      function flat(pts, h, fill) { quad(ctx, pts.map(function (v) { return at(v[0], v[1], h); }), fill); }
      /* a slab: its sides first, the lit top over them */
      function slab(pts, lo, hi, fill) {
        pts.forEach(function (v, i) {
          var w = pts[(i + 1) % pts.length];
          quad(ctx, [at(v[0], v[1], lo), at(w[0], w[1], lo), at(w[0], w[1], hi), at(v[0], v[1], hi)], "#0d0f14");
        });
        flat(pts, hi, fill);
      }
      /* an upright tyre with turning spokes */
      function wheel(f, s, rad) {
        var ring = [], hub = [];
        for (var i = 0; i < 12; i++) {
          var a = Math.PI * 2 * i / 12;
          ring.push(at(f + Math.cos(a) * rad, s, rad + Math.sin(a) * rad));
          hub.push(at(f + Math.cos(a) * rad * 0.5, s, rad + Math.sin(a) * rad * 0.5));
        }
        flat([[f - rad, s - 0.13], [f + rad, s - 0.13], [f + rad, s + 0.13], [f - rad, s + 0.13]], rad * 2, "#1a1c23");
        quad(ctx, ring, "#050608");
        quad(ctx, hub, "#777d8d");
        var spin = live ? -scroll * 2.3 : 0;
        ctx.strokeStyle = "#e6e9f2";
        ctx.lineWidth = 1.4;
        for (var k = 0; k < 3; k++) {
          var t = spin + Math.PI * 2 * k / 3, a0 = at(f, s, rad), a1 = at(f + Math.cos(t) * rad * 0.8, s, rad + Math.sin(t) * rad * 0.8);
          ctx.beginPath(); ctx.moveTo(a0[0], a0[1]); ctx.lineTo(a1[0], a1[1]); ctx.stroke();
        }
      }
      flat([[1.5, -0.55], [1.5, 0.55], [-1.3, 0.62], [-1.3, -0.62]], 0.02, "rgba(0,0,0,0.55)");
      wheel(-0.82, -0.57, 0.34);
      wheel(0.69, -0.52, 0.28);
      slab([[1.22, -0.55], [1.42, -0.55], [1.42, 0.55], [1.22, 0.55]], 0.08, 0.17, body);
      slab(OUTLINE, 0.16, 0.42, body);
      flat([[1.4, -0.035], [1.4, 0.035], [0.55, 0.07], [0.55, -0.07]], 0.43, "rgba(255,255,255,0.7)");
      flat([[0.5, -0.17], [0.5, 0.17], [-0.15, 0.17], [-0.15, -0.17]], 0.44, "#0b0d12");
      slab([[0.02, -0.15], [0.02, 0.15], [-0.85, 0.1], [-0.85, -0.1]], 0.42, 0.64, body);
      var helmet = at(0.16, 0, 0.56);
      ctx.fillStyle = "#eef0f6";
      ctx.beginPath(); ctx.arc(helmet[0], helmet[1], Math.max(1.5, unit * 0.11), 0, Math.PI * 2); ctx.fill();
      wheel(-0.82, 0.57, 0.34);
      wheel(0.69, 0.52, 0.28);
      slab([[-1.49, -0.57], [-1.27, -0.57], [-1.27, 0.57], [-1.49, 0.57]], 0.62, 0.72, body);
      if (car.boost > 0.05) {  /* the kick of a surge */
        var reach = 0.6 + car.boost * 1.6 + (reduced ? 0 : Math.sin(now / 23 + car.lane) * 0.2);
        ctx.globalCompositeOperation = "lighter";
        quad(ctx, [at(-1.35, -0.16, 0.34), at(-1.35 - reach, 0, 0.34), at(-1.35, 0.16, 0.34)], rgba(car.color, 0.85));
        quad(ctx, [at(-1.35, -0.08, 0.35), at(-1.35 - reach * 0.55, 0, 0.35), at(-1.35, 0.08, 0.35)], "rgba(255,244,214,0.9)");
        ctx.globalCompositeOperation = "source-over";
      }
      var rear = at(-1.3, 0, 0.3);
      ctx.fillStyle = "#ff5a4e";
      ctx.beginPath(); ctx.arc(rear[0], rear[1], Math.max(1.5, unit * 0.1), 0, Math.PI * 2); ctx.fill();
    }

    /* the letter behind each car */
    function drawTags(now) {
      labels.forEach(function (l) {
        var car = cars[l], out = isOut(car), q = carPlace(car, now);
        var p = P(q.x - (W < 500 ? 2.75 : 2.05), 0.45, q.z);
        var text = car.label + (out ? "  DNF" : "");
        ctx.font = "700 16px 'Barlow Condensed', sans-serif";
        var w = Math.max(24, ctx.measureText(text).width + 14);
        var x = Math.max(2, Math.min(W - w - 2, p[0] - w / 2 - (out ? 12 : 0))), y = p[1] - 10.5;
        ctx.fillStyle = out ? "#b8362e" : car.color;
        ctx.fillRect(x, y, w, 21);
        if (winnerLabel === car.label) { ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.strokeRect(x - 2, y - 2, w + 4, 25); }
        ctx.fillStyle = out ? "#fff" : "#0a0b0f";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text, x + w / 2, y + 11);
      });
    }

    function burst(car, n) {
      if (reduced || !cam) return;
      var p = P(xOf(car.u) - 1.6, 0.4, laneZ(car));
      for (var i = 0; i < n; i++) {
        var a = Math.PI * 2 * Math.random(), sp = 50 + Math.random() * 230;
        sparks.push({ x: p[0], y: p[1], vx: Math.cos(a) * sp - 120, vy: Math.sin(a) * sp * 0.6 - 70, life: 1, smoke: false });
      }
    }

    function drawSparks(dt) {
      sparks = sparks.filter(function (s) {
        s.life -= dt * (s.smoke ? 0.55 : 1.6);
        if (s.life <= 0) return false;
        s.x += s.vx * dt; s.y += s.vy * dt;
        if (s.smoke) {
          ctx.fillStyle = "rgba(150,154,166," + 0.24 * s.life + ")";
          ctx.beginPath(); ctx.arc(s.x, s.y, 4 + (1 - s.life) * 17, 0, Math.PI * 2); ctx.fill();
        } else {
          s.vy += 220 * dt;
          ctx.strokeStyle = "rgba(255,226,170," + s.life + ")";
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * 0.035, s.y - s.vy * 0.035); ctx.stroke();
        }
        return true;
      });
    }

    function draw(now, dt) {
      if (!cam) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(backdrop, 0, 0);
      /* the camera leans in on the leader and kicks on a surge */
      var zoom = reduced ? 1 : 1 + Math.min(1, pace) * 0.02 + punch * 0.045;
      var fx = W / 2 + focus, fy = H * 0.66;
      var jx = reduced ? 0 : Math.sin(now / 19) * punch * 4, jy = reduced ? 0 : Math.cos(now / 23) * punch * 3;
      ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * (fx * (1 - zoom) + jx), dpr * (fy * (1 - zoom) + jy));
      drawRoad();
      /* far lane first; each light trail under its own car */
      labels.forEach(function (l) {
        ctx.globalCompositeOperation = "lighter";
        drawTrail(cars[l]);
        ctx.globalCompositeOperation = "source-over";
        drawCar(cars[l], now);
      });
      drawSparks(dt);
      drawWind();
      drawTags(now);
      if (flash > 0) {
        var p = P(xOf(LINE_U), 0.5, 0);
        var g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], W * 0.4);
        g.addColorStop(0, "rgba(255,255,255," + flash * 0.75 + ")");
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = "source-over";
        flash = Math.max(0, flash - dt * 2.2);
      }
    }

    function frame(now) {
      raf = 0;
      if (dead) return;
      if (!root.isConnected) { api.destroy(); return; }
      var dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
      last = now;
      var racing = labels.some(function (l) { return cars[l].status === "Running"; });
      pace += ((racing ? 1 : 0) - pace) * Math.min(1, dt * (racing ? 3.5 : 1.8));
      if (!racing && pace < 0.02) pace = 0;
      scroll += pace * 30 * dt;
      punch = Math.max(0, punch - dt * 2.4);
      var who = leaders();
      var aim = who.length === 1 ? (cars[who[0]].u - 0.5) * W * 0.6 : 0;
      focus += (Math.max(-W * 0.3, Math.min(W * 0.3, aim)) - focus) * Math.min(1, dt * 2.5);
      var busy = sparks.length > 0 || flash > 0 || pace > 0 || punch > 0;
      labels.forEach(function (l) {
        var car = cars[l];
        /* a critically damped spring: quick away, hard braking, never past its mark */
        var k = car.status === "Done" ? 26 : 45;
        car.v += ((car.target - car.u) * k - car.v * 2 * Math.sqrt(k)) * dt;
        car.u += car.v * dt;
        if (car.u > car.target && !isOut(car)) { car.u = car.target; car.v = 0; }
        car.boost = Math.max(0, car.boost - dt * 1.2);
        if (car.smoke > 0) {
          car.smoke -= dt;
          var p = P(xOf(car.u), 0.6, laneZ(car));
          if (Math.random() < 0.55) sparks.push({ x: p[0], y: p[1], vx: -60 - Math.random() * 40, vy: -30 - Math.random() * 30, life: 1, smoke: true });
          busy = true;
        }
        if (Math.abs(car.target - car.u) > 0.001 || car.boost > 0) busy = true;
      });
      draw(now, dt);
      if (busy) kick(); else last = 0;
    }

    function kick() {
      if (!raf && !dead && !reduced && W) raf = requestAnimationFrame(frame);
    }

    function still() {
      labels.forEach(function (l) { var c = cars[l]; c.u = c.target; c.v = 0; });
      if (W) draw(performance.now(), 0);
    }

    function resize() {
      var w = stage.clientWidth, h = stage.clientHeight;
      if (dead || !w || !h) return;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = w; H = h;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      fit();
      paintBackdrop();
      draw(performance.now(), 0);
      kick();
    }

    /* ---------- television graphics ---------- */

    function say(kicker, text, color) {
      callout.textContent = "";
      callout.appendChild(el("span", "rtk-callout-kicker", kicker));
      callout.appendChild(el("strong", null, text));
      callout.style.setProperty("--c", color);
      callout.classList.remove("is-on");
      void callout.offsetWidth;
      callout.classList.add("is-on");
      clearTimeout(calloutTimer);
      calloutTimer = setTimeout(function () { callout.classList.remove("is-on"); }, 1700);
    }

    function group(c) { return c.status === "Done" ? 0 : isOut(c) ? 2 : 1; }

    function level(a, b) { return group(a) === 1 && group(b) === 1 && a.steps === b.steps; }

    function reorder(animate) {
      var prev = order.slice();
      order = prev.slice().sort(function (x, y) {
        var a = cars[x], b = cars[y];
        return group(a) - group(b) || (group(a) === 0 ? a.finish - b.finish : b.steps - a.steps) || prev.indexOf(x) - prev.indexOf(y);
      });
      var moved = order.join() !== prev.join();
      if (moved) order.forEach(function (l) { tower.appendChild(cars[l].row); });
      var started = labels.some(function (l) { return cars[l].steps > 0 || cars[l].status === "Done"; });
      var shared = 0;
      order.forEach(function (l, i) {
        var c = cars[l];
        if (!i || !level(c, cars[order[i - 1]])) shared = i + 1;
        var tied = (i && level(c, cars[order[i - 1]])) || (order[i + 1] && level(c, cars[order[i + 1]]));
        c.posEl.textContent = group(c) === 2 ? "DNF" : started ? (tied ? "=" : "P") + shared : "\u2013";
        c.row.classList.toggle("is-lead", i === 0 && started && group(c) !== 2 && !(order[1] && level(c, cars[order[1]])));
      });
      if (!moved || !animate || reduced) return;
      /* a card that changed place settles in where it now is: nothing slides across another card */
      order.forEach(function (l, i) {
        var row = cars[l].row;
        if (prev[i] !== l && row.animate) {
          row.animate([{ transform: "translateY(7px)", opacity: 0.45 }, { transform: "none", opacity: 1 }],
            { duration: 280, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
        }
      });
    }

    /* the car this one has just got past: one that was last strictly ahead of it. Drawing level
       is not a pass, and neither is moving up the strip inside a tie */
    function passedBy(car) {
      var passed = null;
      labels.forEach(function (l) {
        var o = cars[l];
        if (o === car || isOut(o) || isOut(car)) return;
        var key = car.lane < o.lane ? car.label + l : l + car.label;
        var d = score(car) - score(o);
        if (!d) return;
        if (d > 0 && ahead[key] === l && o.status === "Running" && (!passed || score(o) > score(passed))) passed = o;
        ahead[key] = d > 0 ? car.label : l;
      });
      return passed;
    }

    function score(c) { return c.status === "Done" ? 1000 - c.finish : c.steps; }

    function stateText(car) {
      if (car.status === "Done") return "Finished";
      if (car.status === "Error") return "Stopped: error";
      if (car.status === "Step limit") return "Out: step limit";
      return car.steps ? "Step " + car.steps + " of " + max : "Running";
    }

    var api = {
      update: function (ev, st, animate) {
        var car = cars[ev.participant_label];
        if (!car || !st) return;
        var was = car.status, stepsBefore = car.steps;
        car.status = st.status;
        car.steps = st.steps;
        if (st.status === "Done" && was !== "Done") car.finish = ++finished;
        /* a car that is out stops, and is left behind while the others race on */
        car.target = isOut(car) ? progress("Running", car.steps, max, 0) * 0.45 : progress(car.status, car.steps, max, car.finish);
        car.timeEl.textContent = ((st.durationMs || 0) / 1000).toFixed(2) + "s";
        car.stateEl.textContent = stateText(car);
        car.row.classList.toggle("is-out", isOut(car));
        reorder(animate);
        var passed = passedBy(car);
        if (!animate) { still(); return; }

        var name = car.nameEl.textContent;
        if (ev.type === "tool_call") {
          car.boost = 1;
          punch = Math.max(punch, 0.5);
          burst(car, 16);
        } else if (car.steps > stepsBefore) {
          car.boost = Math.max(car.boost, 0.55);
        }
        if (car.status === "Done" && was !== "Done") {
          car.boost = 1;
          setTimeout(function () {
            if (dead) return;
            flash = car.finish === 1 ? 1 : 0.4;
            punch = car.finish === 1 ? 1 : 0.5;
            burst(car, car.finish === 1 ? 60 : 20);
            kick();
          }, reduced ? 0 : 420);
          if (car.finish === 1) say("First to finish", name, car.color);
        } else if (isOut(car) && was !== car.status) {
          car.smoke = 2.4;
          say(car.status === "Error" ? "Retired" : "Step limit", name + " is out", "#ff5a4e");
        } else if (car.status === "Running") {
          if (passed) {
            punch = Math.max(punch, 0.7);
            say("Overtake", name + " passes " + passed.nameEl.textContent, car.color);
          }
        }
        if (reduced) still(); else kick();
      },
      time: function (label, ms) {
        if (cars[label]) cars[label].timeEl.textContent = (ms / 1000).toFixed(2) + "s";
      },
      name: function (label, text) {
        var c = cars[label];
        if (!c) return;
        c.nameEl.classList.remove("visually-hidden");
        c.nameEl.textContent = text;
        c.nameEl.title = text;
      },
      winner: function (label) {
        winnerLabel = label;
        if (!cars[label]) return;
        cars[label].row.classList.add("is-winner");
        if (W) draw(performance.now(), 0);
      },
      destroy: function () {
        dead = true;
        if (raf) cancelAnimationFrame(raf);
        clearTimeout(calloutTimer);
        if (observer) observer.disconnect(); else window.removeEventListener("resize", resize);
      }
    };

    var observer = window.ResizeObserver ? new ResizeObserver(resize) : null;
    if (observer) observer.observe(stage); else window.addEventListener("resize", resize);
    resize();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(resize);
    return api;
  }

  AA.raceTrack = { mount: mount, progress: progress };
})();
