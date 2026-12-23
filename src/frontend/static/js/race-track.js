/* AgentArena: the race itself (race-track.js, T-519)

   A circuit seen from a television camera, drawn on a canvas, with the running order as TV
   graphics over it (that list is also the text equivalent of the scene).

     var race = AgentArena.raceTrack.mount(host, { labels, maxSteps });
     race.update(ev, state, animate)  after every lane event; state = that lane's {status, steps, cost, durationMs}
     race.time(label, ms)             the running lane clock
     race.name(label, text)           the reveal
     race.winner(label)               the judge's pick
     race.destroy()

   Honest mapping: a running car stands at its step count of the step budget (a curve that only
   ever grows with the steps, always short of the finish); a car that answered sprints to the
   finish and rests there in finishing order, so it is always ahead of every car still running.
   Cars on the same step stand level and share a position number. Nothing creeps on its own.
*/
(function () {
  "use strict";

  var AA = window.AgentArena = window.AgentArena || {};
  var COLORS = { A: "#5E8EFF", B: "#FF8B3D", C: "#EBC03A", D: "#F26AAE" };
  var HALF = 9, RADIUS = 5.8, GAP = 1.32;   /* world units: half a straight, mid radius, lane spacing */
  var EDGE_IN = RADIUS - 2.85, EDGE_OUT = RADIUS + 2.85;
  var usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 });

  function el(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }

  /* how far round the lap a car stands, 0..1; monotonic in steps, finished beats running */
  function progress(status, steps, maxSteps, finish) {
    if (status === "Done") return 1 - (Math.max(1, finish) - 1) * 0.03;
    var f = Math.min(steps, maxSteps) / (maxSteps + 1);
    return 0.88 * (1 - Math.pow(1 - f, 1.7)) / (1 - Math.pow(1 / (maxSteps + 1), 1.7));
  }

  /* a point of the lap: t in 0..1 from the finish line, radius r. Ground x, z and heading */
  function lap(t, r) {
    var s = 2 * HALF, arc = Math.PI * r, total = 2 * s + 2 * arc;
    var d = (((t % 1) + 1) % 1) * total, a;
    if (d < HALF) return { x: d, z: r, dx: 1, dz: 0 };
    d -= HALF;
    if (d < arc) { a = d / r; return { x: HALF + r * Math.sin(a), z: r * Math.cos(a), dx: Math.cos(a), dz: -Math.sin(a) }; }
    d -= arc;
    if (d < s) return { x: HALF - d, z: -r, dx: -1, dz: 0 };
    d -= s;
    if (d < arc) { a = d / r; return { x: -HALF - r * Math.sin(a), z: -r * Math.cos(a), dx: -Math.cos(a), dz: Math.sin(a) }; }
    d -= arc;
    return { x: -HALF + d, z: r, dx: 1, dz: 0 };
  }

  function rgba(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
  }

  function mount(host, opts) {
    var labels = opts.labels.slice();
    var max = opts.maxSteps;
    var reduced = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    var dead = false, raf = 0, last = 0, W = 0, H = 0, dpr = 1;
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
    var order = labels.slice();
    labels.forEach(function (label, i) {
      var row = el("li", "rtk-row");
      row.style.setProperty("--c", COLORS[label] || "#9aa4b8");
      var pos = el("span", "rtk-pos", "\u2013");
      var tag = el("span", "rtk-tag", label);
      tag.setAttribute("aria-hidden", "true");
      var name = el("span", "rtk-name", "Agent " + label);
      var state = el("span", "rtk-state", "On the grid");
      var cost = el("span", "rtk-cost", usd.format(0));
      var time = el("span", "rtk-time", "0.00s");
      [pos, tag, name, state, time, cost].forEach(function (n) { row.appendChild(n); });
      tower.appendChild(row);
      cars[label] = {
        label: label, lane: i, color: COLORS[label] || "#9aa4b8", status: "Waiting", steps: 0,
        u: 0, v: 0, target: 0, finish: 0, boost: 0, tool: "", toolUntil: 0, smoke: 0,
        row: row, posEl: pos, nameEl: name, stateEl: state, costEl: cost, timeEl: time
      };
    });

    function radiusOf(car) { return RADIUS + (car.lane - (labels.length - 1) / 2) * GAP; }
    function isOut(car) { return car.status === "Error" || car.status === "Step limit"; }

    /* ---------- camera ---------- */

    /* pinhole camera above the front straight, pitched down at the infield */
    function view(x, y, z) {
      var cy = 17, cz = 25, p = Math.atan2(cy, cz - 0.6);
      var ry = y - cy, rz = z - cz;
      var depth = -ry * Math.sin(p) - rz * Math.cos(p);
      var up = ry * Math.cos(p) - rz * Math.sin(p);
      return [x / depth, -up / depth, depth];
    }

    function fit() {
      var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
      for (var i = 0; i < 80; i++) {
        var q = lap(i / 80, EDGE_OUT + 0.4), s = view(q.x, 0, q.z);
        minX = Math.min(minX, s[0]); maxX = Math.max(maxX, s[0]);
        minY = Math.min(minY, s[1]); maxY = Math.max(maxY, s[1]);
      }
      var top = H * 0.16, bottom = H * 0.04, side = 10;
      var kx = (W - 2 * side) / (maxX - minX);
      var ky = (H - top - bottom) / (maxY - minY);
      var k = Math.min(kx, ky);
      /* a little stretch: wide on a wide stage, tall on a phone, so the circuit fills it */
      var sx = Math.min(kx, k * 1.25), sy = Math.min(ky, k * (W < 500 ? 2 : 1.4));
      cam = { kx: sx, ky: sy, k: k, ox: W / 2 - sx * (minX + maxX) / 2, oy: top + (H - top - bottom) / 2 - sy * (minY + maxY) / 2 };
    }

    function P(x, y, z) {
      var s = view(x, y, z);
      return [cam.ox + cam.kx * s[0], cam.oy + cam.ky * s[1], cam.k / s[2]];  /* [2] = px per unit */
    }

    function ringPath(c, r, from, to, n) {
      for (var i = 0; i <= n; i++) {
        var q = lap(from + (to - from) * i / n, r), s = P(q.x, 0, q.z);
        if (i) c.lineTo(s[0], s[1]); else c.moveTo(s[0], s[1]);
      }
    }

    function quad(c, pts, fill) {
      c.beginPath();
      pts.forEach(function (p, i) { if (i) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); });
      c.closePath();
      c.fillStyle = fill;
      c.fill();
    }

    /* ---------- the circuit, drawn once per size ---------- */

    function paintBackdrop() {
      backdrop = document.createElement("canvas");
      backdrop.width = canvas.width;
      backdrop.height = canvas.height;
      var c = backdrop.getContext("2d");
      c.scale(dpr, dpr);
      var sky = c.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, "#03040a");
      sky.addColorStop(0.35, "#0a0f20");
      sky.addColorStop(1, "#05070f");
      c.fillStyle = sky;
      c.fillRect(0, 0, W, H);

      /* the grandstand crowd behind the back straight, and the floodlights */
      var horizon = P(0, 0, -EDGE_OUT - 1.2)[1];
      var i, x, y;
      for (i = 0; i < 620; i++) {
        x = (i * 137.508) % W;
        y = horizon - 4 - ((i * 53.7) % Math.max(20, horizon * 0.65));
        c.fillStyle = i % 17 === 0 ? "rgba(255,255,255,0.6)" : "rgba(150,170,220," + (0.1 + (i % 5) * 0.045) + ")";
        c.fillRect(x, y, 1.7, 1.7);
      }
      [0.06, 0.34, 0.66, 0.94].forEach(function (fx) {
        var g = c.createRadialGradient(W * fx, 2, 0, W * fx, 2, H * 0.6);
        g.addColorStop(0, "rgba(200,218,255,0.34)");
        g.addColorStop(0.07, "rgba(140,170,255,0.11)");
        g.addColorStop(1, "rgba(140,170,255,0)");
        c.fillStyle = g;
        c.fillRect(0, 0, W, H);
      });

      c.strokeStyle = "rgba(110,135,200,0.10)";
      c.lineWidth = 1;
      for (i = -26; i <= 26; i += 2) {
        var a = P(i, 0, -EDGE_OUT - 1.2), b = P(i, 0, EDGE_OUT + 4);
        c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
      }
      for (i = -8; i <= 12; i += 2) {
        var l = P(-28, 0, i), r = P(28, 0, i);
        c.beginPath(); c.moveTo(l[0], l[1]); c.lineTo(r[0], r[1]); c.stroke();
      }

      /* asphalt */
      c.beginPath();
      ringPath(c, EDGE_OUT, 0, 1, 160);
      ringPath(c, EDGE_IN, 0, 1, 160);
      var road = c.createLinearGradient(0, horizon, 0, H);
      road.addColorStop(0, "#151b2e");
      road.addColorStop(1, "#252e47");
      c.fillStyle = road;
      c.fill("evenodd");

      /* kerbs */
      [EDGE_IN, EDGE_OUT].forEach(function (edge) {
        for (var k = 0; k < 96; k++) {
          c.beginPath();
          ringPath(c, edge, k / 96, (k + 1) / 96, 4);
          c.strokeStyle = k % 2 ? "#d9dfee" : "#c9342f";
          c.lineWidth = 3.5;
          c.stroke();
        }
      });
      c.setLineDash([7, 11]);
      c.strokeStyle = "rgba(200,215,255,0.17)";
      c.lineWidth = 1.2;
      for (i = 1; i < labels.length; i++) {
        c.beginPath();
        ringPath(c, RADIUS + (i - labels.length / 2) * GAP, 0, 1, 160);
        c.stroke();
      }
      c.setLineDash([]);

      /* one timing line per step, so the distance on screen reads as steps */
      for (i = 1; i <= max; i++) {
        var mid = lap(progress("Running", i, max, 0), RADIUS), nx = -mid.dz, nz = mid.dx;
        var m0 = P(mid.x - nx * 2.8, 0, mid.z - nz * 2.8), m1 = P(mid.x + nx * 2.8, 0, mid.z + nz * 2.8);
        c.strokeStyle = "rgba(180,200,255,0.20)";
        c.lineWidth = 1;
        c.beginPath(); c.moveTo(m0[0], m0[1]); c.lineTo(m1[0], m1[1]); c.stroke();
      }

      /* the chequered finish line */
      var w = (EDGE_OUT - EDGE_IN) / 10;
      for (i = 0; i < 10; i++) {
        for (var j = 0; j < 3; j++) {
          var z0 = EDGE_IN + i * w, x0 = -0.6 + j * 0.4;
          quad(c, [P(x0, 0, z0), P(x0 + 0.4, 0, z0), P(x0 + 0.4, 0, z0 + w), P(x0, 0, z0 + w)],
            (i + j) % 2 ? "#f2f4fa" : "#0b0e18");
        }
      }
      /* gantry over the line */
      var g0 = P(0, 0, EDGE_IN - 0.25), g1 = P(0, 2.8, EDGE_IN - 0.25), g2 = P(0, 2.8, EDGE_OUT + 0.25);
      c.strokeStyle = "#8b98ba";
      c.lineWidth = 3;
      c.beginPath(); c.moveTo(g0[0], g0[1]); c.lineTo(g1[0], g1[1]); c.stroke();
      c.strokeStyle = "rgba(139,152,186,0.4)";
      c.beginPath(); c.moveTo(g1[0], g1[1]); c.lineTo(g2[0], g2[1]); c.stroke();
      c.fillStyle = "#e8ecf8";
      c.font = "700 14px 'Barlow Condensed', sans-serif";
      c.textAlign = "center";
      c.textBaseline = "bottom";
      c.fillText("FINISH", g1[0], g1[1] - 4);
    }

    /* ---------- the moving layer ---------- */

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

    function drawInfield() {
      var at = P(-5.2, 0, 0.15), unit = at[2];
      var who = leaders();
      var solo = who.length === 1 ? cars[who[0]] : null;
      var big = Math.max(28, Math.min(76, unit * 2.3));
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (solo) {
        var g = ctx.createRadialGradient(at[0], at[1], 0, at[0], at[1], unit * 8);
        g.addColorStop(0, rgba(solo.color, 0.26));
        g.addColorStop(1, rgba(solo.color, 0));
        ctx.fillStyle = g;
        ctx.fillRect(at[0] - unit * 9, at[1] - unit * 8, unit * 18, unit * 16);
      }
      ctx.fillStyle = "#aab6d8";
      ctx.font = "600 15px 'Barlow Condensed', sans-serif";
      ctx.fillText(solo ? (solo.status === "Done" ? "FIRST HOME" : "LEADER") : who.length ? "LEVEL" : "ON THE GRID", at[0], at[1] - big * 0.6);
      ctx.fillStyle = solo ? solo.color : "#e8ecf8";
      ctx.font = "700 " + Math.round(big * (solo ? 1 : 0.55)) + "px 'Barlow Condensed', sans-serif";
      ctx.fillText(solo ? solo.label : who.length ? who.join(" \u00b7 ") : labels.join(" \u00b7 "), at[0], at[1] + big * 0.1);
    }

    function drawTrail(car, now) {
      if (isOut(car)) return;
      var r = radiusOf(car);
      var moving = car.status === "Running";
      var len = Math.min(car.u + 0.015, (moving ? 0.075 : 0.035) + Math.abs(car.v) * 0.3 + car.boost * 0.07);
      var n = 24, left = [], right = [], core = [], i;
      for (i = 0; i <= n; i++) {
        var q = lap(car.u - len * i / n, r), w = 0.34 * (1 - i / n) + 0.02;
        left.push(P(q.x - q.dz * w, 0.14, q.z + q.dx * w));
        right.unshift(P(q.x + q.dz * w, 0.14, q.z - q.dx * w));
        core.push(P(q.x, 0.16, q.z));
      }
      var head = core[0], tail = core[n];
      var flicker = moving && !reduced ? 0.85 + 0.15 * Math.sin(now / 45 + car.lane) : 1;
      var g = ctx.createLinearGradient(head[0], head[1], tail[0], tail[1]);
      g.addColorStop(0, rgba(car.color, 0.8 * flicker));
      g.addColorStop(1, rgba(car.color, 0));
      quad(ctx, left.concat(right), g);
      var hot = ctx.createLinearGradient(head[0], head[1], tail[0], tail[1]);
      hot.addColorStop(0, "rgba(255,255,255,0.75)");
      hot.addColorStop(0.6, "rgba(255,255,255,0)");
      ctx.strokeStyle = hot;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (i = 0; i <= n; i++) { if (i) ctx.lineTo(core[i][0], core[i][1]); else ctx.moveTo(core[i][0], core[i][1]); }
      ctx.stroke();
    }

    function drawCar(car, now) {
      var q = lap(car.u, radiusOf(car));
      var out = isOut(car);
      var yaw = out ? 0.6 : 0;   /* a stopped car sits skewed across its lane */
      var dx = q.dx * Math.cos(yaw) - q.dz * Math.sin(yaw), dz = q.dx * Math.sin(yaw) + q.dz * Math.cos(yaw);
      var nx = -dz, nz = dx;
      var shake = car.status === "Running" && !reduced ? Math.sin(now / 31 + car.lane * 2) * 0.015 : 0;
      function at(f, s, h) { return P(q.x + dx * f * 1.2 + nx * s * 0.95, h * 1.15 + shake, q.z + dz * f * 1.2 + nz * s * 0.95); }
      var mid = at(0, 0, 0), unit = mid[2];
      var lit = !out || reduced || Math.floor(now / 380) % 2 === 0;

      ctx.globalCompositeOperation = "lighter";
      var g = ctx.createRadialGradient(mid[0], mid[1], 0, mid[0], mid[1], unit * 2.4);
      g.addColorStop(0, rgba(out ? "#ff3b30" : car.color, out ? (lit ? 0.42 : 0.1) : 0.4 + car.boost * 0.35));
      g.addColorStop(1, rgba(out ? "#ff3b30" : car.color, 0));
      ctx.fillStyle = g;
      ctx.save();
      ctx.translate(mid[0], mid[1]); ctx.scale(1, 0.55); ctx.translate(-mid[0], -mid[1]);
      ctx.beginPath(); ctx.arc(mid[0], mid[1], unit * 2.4, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      if (!out && car.status !== "Done") {  /* headlight beam */
        var n0 = at(1.6, 0, 0.1), f0 = at(3.6, -0.8, 0), f1 = at(3.6, 0.8, 0);
        var beam = ctx.createLinearGradient(n0[0], n0[1], (f0[0] + f1[0]) / 2, (f0[1] + f1[1]) / 2);
        beam.addColorStop(0, "rgba(220,232,255,0.22)");
        beam.addColorStop(1, "rgba(220,232,255,0)");
        quad(ctx, [n0, f0, f1], beam);
      }
      ctx.globalCompositeOperation = "source-over";

      var body = out ? "#565d75" : car.color;
      function flat(pts, h, fill) { quad(ctx, pts.map(function (v) { return at(v[0], v[1], h); }), fill); }
      /* a slab: its sides first, the lit top over them */
      function slab(pts, lo, hi, fill) {
        pts.forEach(function (v, i) {
          var w = pts[(i + 1) % pts.length];
          quad(ctx, [at(v[0], v[1], lo), at(w[0], w[1], lo), at(w[0], w[1], hi), at(v[0], v[1], hi)], "#0b0e19");
        });
        flat(pts, hi, fill);
      }
      /* an upright tyre: a disc in the plane along the car */
      function wheel(f, s, rad) {
        var ring = [], hub = [];
        for (var i = 0; i < 12; i++) {
          var a = Math.PI * 2 * i / 12;
          ring.push(at(f + Math.cos(a) * rad, s, rad + Math.sin(a) * rad));
          hub.push(at(f + Math.cos(a) * rad * 0.45, s, rad + Math.sin(a) * rad * 0.45));
        }
        flat([[f - rad, s - 0.13], [f + rad, s - 0.13], [f + rad, s + 0.13], [f - rad, s + 0.13]], rad * 2, "#171a26");
        quad(ctx, ring, "#05060b");
        quad(ctx, hub, out ? "#7a8099" : "#dfe5f5");
      }
      var near = at(0, 1, 0)[1] > at(0, -1, 0)[1] ? 1 : -1;
      flat([[1.5, -0.55], [1.5, 0.55], [-1.3, 0.62], [-1.3, -0.62]], 0.02, "rgba(0,0,0,0.55)");
      wheel(-0.82, -0.56 * near, 0.33);
      wheel(0.82, -0.5 * near, 0.27);
      slab([[1.38, -0.52], [1.62, -0.52], [1.62, 0.52], [1.38, 0.52]], 0.08, 0.17, body);
      slab([[1.6, -0.08], [1.6, 0.08], [0.55, 0.2], [0.15, 0.4], [-0.75, 0.4], [-1.15, 0.2], [-1.15, -0.2], [-0.75, -0.4], [0.15, -0.4], [0.55, -0.2]], 0.16, 0.42, body);
      flat([[1.55, -0.04], [1.55, 0.04], [0.5, 0.08], [0.5, -0.08]], 0.43, "rgba(255,255,255,0.8)");
      flat([[0.5, -0.17], [0.5, 0.17], [-0.15, 0.17], [-0.15, -0.17]], 0.44, "#090c16");
      slab([[0.02, -0.15], [0.02, 0.15], [-0.85, 0.1], [-0.85, -0.1]], 0.42, 0.64, body);
      var helmet = at(0.16, 0, 0.56);
      ctx.fillStyle = "#f4f6ff";
      ctx.beginPath(); ctx.arc(helmet[0], helmet[1], Math.max(1.5, unit * 0.11), 0, Math.PI * 2); ctx.fill();
      wheel(-0.82, 0.56 * near, 0.33);
      wheel(0.82, 0.5 * near, 0.27);
      slab([[-1.38, -0.55], [-1.08, -0.55], [-1.08, 0.55], [-1.38, 0.55]], 0.62, 0.72, body);
      var rear = at(-1.3, 0, 0.3);
      ctx.fillStyle = out ? "#ff3b30" : "#ff6a5e";
      ctx.beginPath(); ctx.arc(rear[0], rear[1], Math.max(1.5, unit * 0.1), 0, Math.PI * 2); ctx.fill();
    }

    /* the letter flag over each car; flags that would cover each other stack upwards */
    function drawTags(now) {
      var placed = [];
      labels.map(function (l) {
        var q = lap(cars[l].u, radiusOf(cars[l]));
        return { car: cars[l], p: P(q.x, 1, q.z) };
      }).sort(function (a, b) { return b.p[1] - a.p[1]; }).forEach(function (t) {
        var car = t.car, out = isOut(car);
        var text = car.label + (out ? "  DNF" : car.status === "Done" ? "  P" + car.finish : "");
        if (car.toolUntil > now) text = car.label + "  " + car.tool;
        ctx.font = "700 16px 'Barlow Condensed', sans-serif";
        var w = Math.max(24, ctx.measureText(text).width + 16), x = t.p[0] - w / 2, y = t.p[1] - 36;
        x = Math.max(2, Math.min(W - w - 2, x));
        var covers = function (b) { return x < b[0] + b[2] + 2 && x + w + 2 > b[0] && y < b[1] + 24 && y + 24 > b[1]; };
        for (var i = 0; i < 6 && placed.some(covers); i++) y -= 24;
        y = Math.max(2, y);
        placed.push([x, y, w]);
        ctx.strokeStyle = rgba(car.color, 0.75);
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(t.p[0], t.p[1]); ctx.lineTo(x + w / 2, y + 22); ctx.stroke();
        ctx.fillStyle = out ? "#b8231b" : car.color;
        ctx.fillRect(x, y, w, 22);
        if (winnerLabel === car.label) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.strokeRect(x - 1, y - 1, w + 2, 24); }
        ctx.fillStyle = out ? "#fff" : "#080a12";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text, x + w / 2, y + 12);
      });
    }

    function burst(car, n, color) {
      if (reduced || !cam) return;
      var q = lap(car.u, radiusOf(car)), p = P(q.x, 0.3, q.z);
      for (var i = 0; i < n; i++) {
        var a = Math.PI * 2 * Math.random(), sp = 50 + Math.random() * 240;
        sparks.push({ x: p[0], y: p[1], vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.6 - 70, life: 1, color: color || car.color, smoke: false });
      }
    }

    function drawSparks(dt) {
      sparks = sparks.filter(function (s) {
        s.life -= dt * (s.smoke ? 0.55 : 1.5);
        if (s.life <= 0) return false;
        s.x += s.vx * dt; s.y += s.vy * dt;
        if (s.smoke) {
          ctx.fillStyle = "rgba(150,155,170," + 0.24 * s.life + ")";
          ctx.beginPath(); ctx.arc(s.x, s.y, 4 + (1 - s.life) * 17, 0, Math.PI * 2); ctx.fill();
        } else {
          s.vy += 220 * dt;
          ctx.strokeStyle = rgba(s.color, s.life);
          ctx.lineWidth = 2.2;
          ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * 0.035, s.y - s.vy * 0.035); ctx.stroke();
        }
        return true;
      });
    }

    function draw(now, dt) {
      if (!cam) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(backdrop, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawInfield();
      ctx.globalCompositeOperation = "lighter";
      labels.forEach(function (l) { drawTrail(cars[l], now); });
      ctx.globalCompositeOperation = "source-over";
      labels.map(function (l) { return cars[l]; })
        .sort(function (a, b) { return lap(a.u, radiusOf(a)).z - lap(b.u, radiusOf(b)).z; })
        .forEach(function (car) { drawCar(car, now); });
      drawSparks(dt);
      drawTags(now);
      if (flash > 0) {
        var p = P(0, 0.5, RADIUS);
        var g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], W * 0.45);
        g.addColorStop(0, "rgba(255,255,255," + flash * 0.8 + ")");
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
      var busy = sparks.length > 0 || flash > 0;
      labels.forEach(function (l) {
        var car = cars[l];
        /* a critically damped spring: quick away, hard braking, never past its mark */
        var k = car.status === "Done" ? 36 : 60;
        car.v += ((car.target - car.u) * k - car.v * 2 * Math.sqrt(k)) * dt;
        car.u += car.v * dt;
        if (car.u > car.target) { car.u = car.target; car.v = 0; }
        car.boost = Math.max(0, car.boost - dt * 1.2);
        if (car.smoke > 0) {
          car.smoke -= dt;
          var q = lap(car.u, radiusOf(car)), p = P(q.x, 0.5, q.z);
          if (Math.random() < 0.55) sparks.push({ x: p[0], y: p[1], vx: -10 + Math.random() * 20, vy: -30 - Math.random() * 30, life: 1, smoke: true });
          busy = true;
        }
        if (car.status === "Running" || (isOut(car) && winnerLabel === null) ||
            Math.abs(car.target - car.u) > 0.001 || car.boost > 0 || car.toolUntil > now) busy = true;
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
      calloutTimer = setTimeout(function () { callout.classList.remove("is-on"); }, 1800);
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
      var before = moved ? order.map(function (l) { return cars[l].row.getBoundingClientRect(); }) : null;
      if (moved) order.forEach(function (l) { tower.appendChild(cars[l].row); });
      var started = labels.some(function (l) { return cars[l].steps > 0 || cars[l].status === "Done"; });
      var shared = 0;
      order.forEach(function (l, i) {
        var c = cars[l];
        if (!i || !level(c, cars[order[i - 1]])) shared = i + 1;
        c.posEl.textContent = group(c) === 2 ? "DNF" : started ? "P" + shared : "\u2013";
        c.row.classList.toggle("is-lead", i === 0 && started && group(c) !== 2 && !(order[1] && level(c, cars[order[1]])));
      });
      if (!moved || !animate || reduced) return;
      order.forEach(function (l, i) {
        var row = cars[l].row, now = row.getBoundingClientRect();
        var mx = before[i].left - now.left, my = before[i].top - now.top;
        if ((mx || my) && row.animate) {
          row.animate([{ transform: "translate(" + mx + "px," + my + "px)" }, { transform: "none" }],
            { duration: 520, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
        }
      });
    }

    function stateText(car, ev) {
      if (car.status === "Done") return "Finished";
      if (car.status === "Error") return "Stopped: error";
      if (car.status === "Step limit") return "Out: step limit";
      if (ev.type === "tool_call") return "Tool: " + ev.tool;
      return car.steps ? "Step " + car.steps + " / " + max : "Away";
    }

    var api = {
      update: function (ev, st, animate) {
        var car = cars[ev.participant_label];
        if (!car || !st) return;
        var was = car.status, stepsBefore = car.steps, prev = order.slice();
        car.status = st.status;
        car.steps = st.steps;
        if (st.status === "Done" && was !== "Done") car.finish = ++finished;
        /* a car that is out stops where it was */
        car.target = progress(isOut(car) ? "Running" : car.status, car.steps, max, car.finish);
        car.costEl.textContent = usd.format(st.cost || 0);
        car.timeEl.textContent = ((st.durationMs || 0) / 1000).toFixed(2) + "s";
        car.stateEl.textContent = stateText(car, ev);
        car.row.classList.toggle("is-out", isOut(car));
        reorder(animate);
        if (!animate) { still(); return; }

        var name = car.nameEl.textContent;
        if (ev.type === "tool_call") {
          car.tool = ev.tool; car.toolUntil = performance.now() + 1100; car.boost = 1;
          burst(car, 18);
        } else if (car.steps > stepsBefore) {
          car.boost = Math.max(car.boost, 0.6);
        }
        if (car.status === "Done" && was !== "Done") {
          car.boost = 1;
          setTimeout(function () {
            if (dead) return;
            flash = car.finish === 1 ? 1 : 0.45;
            burst(car, car.finish === 1 ? 70 : 24, car.finish === 1 ? "#ffffff" : car.color);
            kick();
          }, reduced ? 0 : 430);
          say(car.finish === 1 ? "First to finish" : "Finish", name + " takes P" + car.finish, car.color);
        } else if (isOut(car) && was !== car.status) {
          car.smoke = 2.4;
          say(car.status === "Error" ? "Retired" : "Step limit", name + " is out", "#ff5a4e");
        } else if (car.status === "Running") {
          var at = order.indexOf(car.label);
          var passed = at < prev.indexOf(car.label) ? cars[order[at + 1]] : null;
          if (passed && passed.steps > 0 && car.steps > passed.steps) {
            say("Overtake", name + " passes " + passed.nameEl.textContent + (at === 0 ? " for the lead" : ""), car.color);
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
