/* AgentArena — Elo history (S-09), shared by the leaderboard and the agent card.
   Reads GET /api/leaderboard/history: every agent's Elo points, the seeded record first
   (seq 0 to seed_rounds), then one step per vote. Draws three things in plain SVG:
   - chart(): the large "Elo over time" chart, labelled line ends instead of a legend, lead
     changes marked, a hover / keyboard crosshair that reads every value, and a table alternative;
   - sparkline(): the small trend in a timing-tower row, last point as a dot, value on hover/focus;
   - arrival(): what the visitor's own vote changed, for the leaderboard's arrival animation. */
(function () {
  "use strict";

  var ns = "http://www.w3.org/2000/svg";
  var int = new Intl.NumberFormat("en-US");
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- pure helpers (also run in Node by the tests) ---------- */

  /* Elo of `points` at x = seq: the last point at or before it, null before the first */
  function valueAt(points, seq) {
    var value = null;
    for (var i = 0; i < points.length && points[i].seq <= seq; i++) value = points[i].elo;
    return value;
  }

  /* Piecewise x scale: the seeded record gets `seedShare` of the width, the votes the rest, so
     a dozen votes are not squeezed against forty seeded rounds. Without votes the seed fills it. */
  function makeXScale(seedRounds, minSeq, maxSeq, x0, x1, seedShare) {
    var seedEnd = Math.min(seedRounds, maxSeq);
    var hasSeed = minSeq <= seedRounds;
    var hasVotes = maxSeq > seedRounds;
    var split = !hasVotes ? x1 : !hasSeed ? x0 : x0 + (x1 - x0) * seedShare;
    return function (seq) {
      if (seq <= seedRounds && hasSeed) {
        var span = seedEnd - minSeq;
        return span <= 0 ? x0 : x0 + ((seq - minSeq) / span) * (split - x0);
      }
      var lo = hasSeed ? seedRounds : minSeq;
      var range = maxSeq - lo;
      return range <= 0 ? x1 : split + ((seq - lo) / range) * (x1 - split);
    };
  }

  /* boxes are [left, right] extents in the order they matter: the indexes of those to keep, each
     at least `gap` clear of every box kept before it */
  function keepApart(boxes, gap) {
    var kept = [];
    boxes.forEach(function (b, i) {
      var clear = kept.every(function (k) { return b[0] >= boxes[k][1] + gap || b[1] <= boxes[k][0] - gap; });
      if (clear) kept.push(i);
    });
    return kept;
  }

  /* y positions of end labels pushed apart to at least `gap`, kept inside [lo, hi], order kept */
  function spreadLabels(ys, gap, lo, hi) {
    var order = ys.map(function (y, i) { return i; }).sort(function (a, b) { return ys[a] - ys[b]; });
    var out = ys.slice();
    var prev = -Infinity;
    order.forEach(function (i) { out[i] = Math.max(out[i], prev + gap, lo); prev = out[i]; });
    var next = Infinity;
    order.slice().reverse().forEach(function (i) { out[i] = Math.min(out[i], next - gap, hi); next = out[i]; });
    return out;
  }

  /* round tick values covering lo..hi, about `count` of them */
  function niceTicks(lo, hi, count) {
    var raw = (hi - lo) / Math.max(1, count);
    var mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    var step = [1, 2, 2.5, 5, 10].map(function (m) { return m * mag; }).filter(function (s) { return s >= raw; })[0] || mag * 10;
    var ticks = [];
    for (var v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(Math.round(v));
    return ticks;
  }

  /* every vote step at which the leader changed: [{seq, slug}], oldest first */
  function leadChanges(agents, seedRounds) {
    var seqs = {};
    agents.forEach(function (a) { a.points.forEach(function (p) { if (p.seq > seedRounds) seqs[p.seq] = true; }); });
    var leader = leaderAt(agents, seedRounds);
    var changes = [];
    Object.keys(seqs).map(Number).sort(function (a, b) { return a - b; }).forEach(function (seq) {
      var now = leaderAt(agents, seq);
      if (now && now !== leader) changes.push({ seq: seq, slug: now });
      leader = now;
    });
    return changes;
  }

  function leaderAt(agents, seq) {
    var best = null, bestElo = -Infinity;
    agents.forEach(function (a) {
      var v = valueAt(a.points, seq);
      if (v != null && v > bestElo) { best = a.slug; bestElo = v; }
    });
    return best;
  }

  /* the headline over the chart: who leads by how much, who moved most since the first vote */
  function storyLine(agents, seedRounds) {
    if (!agents.length) return null;
    var byElo = agents.slice().sort(function (a, b) { return b.elo - a.elo; });
    var votes = {};
    var mover = null, moverDelta = 0;
    agents.forEach(function (a) {
      var start = valueAt(a.points, seedRounds);
      a.points.forEach(function (p) { if (p.seq > seedRounds) votes[p.seq] = true; });
      if (start == null) return;
      var d = a.elo - start;
      if (Math.abs(d) > Math.abs(moverDelta)) { mover = a; moverDelta = d; }
    });
    return {
      leader: byElo[0],
      margin: byElo.length > 1 ? byElo[0].elo - byElo[1].elo : 0,
      mover: mover,
      moverDelta: moverDelta,
      votes: Object.keys(votes).length
    };
  }

  /* what the visitor's vote on `battleId` changed: {seq, slugs, before: {slug: elo},
     after: {slug: elo}}, every agent's Elo just before and just after that one vote; later votes
     are not in it. The API names the battle only on the visitor's own point, so other votes on
     the same battle are never taken for this one. null when the vote is not on this board, or
     when the kept history no longer reaches behind it: the server drops the oldest points, and
     then "before" is unknown and a lane can be missing. */
  function arrival(agents, battleId) {
    var seq = null;
    agents.forEach(function (a) {
      a.points.forEach(function (p) { if (p.battle_id === battleId) seq = p.seq; });
    });
    if (seq == null || agents.some(function (a) { return !a.points.length || a.points[0].seq >= seq; })) return null;
    var before = {}, after = {}, slugs = [];
    agents.forEach(function (a) {
      var was = valueAt(a.points, seq - 1), is = valueAt(a.points, seq);
      before[a.slug] = was;
      after[a.slug] = is;
      if (a.points.some(function (p) { return p.seq === seq; })) slugs.push(a.slug);
    });
    return { seq: seq, slugs: slugs, before: before, after: after };
  }

  /* slugs ordered by rating, highest first; ties keep the given order */
  function rankOrder(ratings, slugs) {
    return slugs.slice().sort(function (a, b) { return ratings[b] - ratings[a]; });
  }

  function hexRgb(hex) {
    var h = String(hex || "").replace("#", "");
    if (h.length === 3) h = h.split("").map(function (c) { return c + c; }).join("");
    var n = parseInt(h, 16);
    if (h.length !== 6 || isNaN(n)) return [128, 128, 128];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function luminance(hex) {
    var c = hexRgb(hex).map(function (v) {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  /* an agent's colour, lifted on the dark surface or deepened on the light one until a 2 px line
     reads; colours that already read are returned as they are */
  function laneInk(hex, dark) {
    var rgb = hexRgb(hex);
    var target = dark ? 255 : 0;
    var t = 0;
    var mixed = hex;
    while (t < 0.7 && (dark ? luminance(mixed) < 0.16 : luminance(mixed) > 0.3)) {
      t += 0.1;
      mixed = "#" + rgb.map(function (v) {
        var m = Math.round(v + (target - v) * t);
        return (m < 16 ? "0" : "") + m.toString(16);
      }).join("");
    }
    return mixed;
  }

  /* ---------- DOM helpers ---------- */

  function svgEl(tag, attrs, parent) {
    var node = document.createElementNS(ns, tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, String(attrs[k])); });
    if (parent) parent.appendChild(node);
    return node;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function isDark() { return document.documentElement.getAttribute("data-bs-theme") === "dark"; }

  function signed(d) { return (d > 0 ? "+" : d < 0 ? "−" : "±") + int.format(Math.abs(Math.round(d))); }

  function ordinal(n) {
    var s = ["th", "st", "nd", "rd"], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  /* re-draw on theme change: the line colours depend on the surface */
  var themeWatchers = [];
  if (window.MutationObserver) {
    new MutationObserver(function () { themeWatchers.forEach(function (fn) { fn(); }); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ["data-bs-theme"] });
  }
  function onTheme(fn) { themeWatchers.push(fn); }

  /* `options` go to fetch: Arena TV passes a signal, so a request that hangs is aborted */
  function load(category, options) {
    return window.AgentArena.fetchJson("/api/leaderboard/history?category=" + encodeURIComponent(category || "all"), options);
  }

  /* ---------- the big chart ---------- */

  /* x label of a step: "Seeded record" before the first vote, "Vote 7" after */
  function stepLabel(seq, seedRounds, firstVote) {
    if (seq <= seedRounds) return seq === 0 ? "Start of the seeded record" : "Seeded record, round " + seq + " of " + seedRounds;
    return "Vote " + (seq - firstVote + 1);
  }

  /* line path with one-step ramps: Elo only moves at a vote, so it is flat until the step before */
  function linePath(points, x, y, untilSeq) {
    var d = "";
    points.forEach(function (p, i) {
      if (i === 0) { d += "M" + x(p.seq).toFixed(1) + " " + y(p.elo).toFixed(1); return; }
      var prev = points[i - 1];
      if (p.seq - prev.seq > 1) d += "L" + x(p.seq - 1).toFixed(1) + " " + y(prev.elo).toFixed(1);
      d += "L" + x(p.seq).toFixed(1) + " " + y(p.elo).toFixed(1);
    });
    if (untilSeq != null && points.length) {
      var last = points[points.length - 1];
      if (untilSeq > last.seq) d += "L" + x(untilSeq).toFixed(1) + " " + y(last.elo).toFixed(1);
    }
    return d;
  }

  /* `opts`: focus (slug: one agent in colour, the rest as ghosts), drawFrom (seq: segments after it
     draw in), height, onPick(slug) for a click on a line end. Returns {highlight(slug|null), replay(seq)}. */
  function chart(container, data, opts) {
    opts = opts || {};
    var api = { highlight: function () {}, replay: function () {} };
    container.textContent = "";
    var agents = (data.agents || []).filter(function (a) { return a.points && a.points.length; });
    if (!agents.length) {
      window.AgentArena.showEmpty(container, "No Elo history on this board yet.", { href: "/arena", label: "Start a battle" });
      return api;
    }
    var seedRounds = data.seed_rounds;
    var focus = opts.focus || null;
    var dark = isDark();

    var allSeqs = {};
    var minElo = Infinity, maxElo = -Infinity;
    agents.forEach(function (a) {
      a.points.forEach(function (p) {
        allSeqs[p.seq] = true;
        if (p.elo < minElo) minElo = p.elo;
        if (p.elo > maxElo) maxElo = p.elo;
      });
    });
    var seqs = Object.keys(allSeqs).map(Number).sort(function (a, b) { return a - b; });
    var minSeq = seqs[0], maxSeq = seqs[seqs.length - 1];
    var voteSeqs = seqs.filter(function (s) { return s > seedRounds; });
    var firstVote = voteSeqs.length ? voteSeqs[0] : null;

    var width = Math.max(300, Math.floor(container.clientWidth));
    var narrow = width < 640;
    var height = opts.height || (narrow ? 260 : 300);
    var m = { top: 30, right: narrow ? 112 : 148, bottom: 34, left: 44 };
    var x0 = m.left, x1 = width - m.right;
    var y0 = m.top, y1 = height - m.bottom;
    var pad = Math.max(12, (maxElo - minElo) * 0.06);
    var lo = minElo - pad;
    /* the zone names sit inside the plot: the highest line stays 26 px under its top edge */
    var band = 26;
    var hi = maxElo + Math.max(pad, (maxElo - lo) * band / (y1 - y0 - band));
    var x = makeXScale(seedRounds, minSeq, maxSeq, x0, x1, narrow ? 0.3 : 0.36);
    var y = function (v) { return y1 - ((v - lo) / (hi - lo)) * (y1 - y0); };

    var wrap = el("div", "eh-chart" + (focus ? " has-focus" : ""));
    container.appendChild(wrap);
    var svg = svgEl("svg", { viewBox: "0 0 " + width + " " + height, width: width, height: height, class: "eh-svg", "aria-hidden": "true" }, wrap);

    /* zones: the seeded record is shaded and named, the votes are open ground */
    var split = firstVote != null ? x(seedRounds) : x1;
    if (minSeq <= seedRounds) {
      svgEl("rect", { x: x0, y: y0, width: Math.max(0, split - x0), height: y1 - y0, class: "eh-seed-zone" }, svg);
      var seedLabel = svgEl("text", { x: x0 + 8, y: y0 + 14, class: "eh-zone-label" }, svg);
      seedLabel.textContent = opts.unseeded ? "No votes" : narrow ? "Seeded" : "Seeded record";
      /* on a phone the shaded zone is narrow: its name would run into the votes label */
      if (narrow && split - x0 < 96) seedLabel.setAttribute("display", "none");
    }
    var tiny = width < 480; /* the "N votes" label would sit on a series line; the header already says Votes N */
    if (firstVote != null) {
      svgEl("line", { x1: split, y1: y0 - 8, x2: split, y2: y1, class: "eh-split" }, svg);
      if (!tiny) {
        var votesLabel = svgEl("text", { x: split + 8, y: y0 + 14, class: "eh-zone-label is-votes" }, svg);
        votesLabel.textContent = voteSeqs.length + (narrow ? "" : " recorded") + (voteSeqs.length === 1 ? " vote" : " votes");
      }
    }

    niceTicks(lo, hi, narrow ? 4 : 5).forEach(function (t) {
      if (t < lo || t > hi) return;
      svgEl("line", { x1: x0, y1: y(t), x2: x1, y2: y(t), class: "eh-grid" }, svg);
      var label = svgEl("text", { x: x0 - 8, y: y(t) + 4, class: "eh-tick", "text-anchor": "end" }, svg);
      label.textContent = int.format(t);
    });
    svgEl("line", { x1: x0, y1: y1, x2: x1, y2: y1, class: "eh-axis" }, svg);
    var xStart = svgEl("text", { x: x0, y: y1 + 20, class: "eh-tick" }, svg);
    xStart.textContent = narrow && firstVote != null ? "" : opts.unseeded ? "Start" : "Season start";
    if (firstVote != null) {
      var xVote = svgEl("text", { x: split + 4, y: y1 + 20, class: "eh-tick" }, svg);
      xVote.textContent = "Voting starts";
    }
    var xNow = svgEl("text", { x: x1, y: y1 + 20, class: "eh-tick", "text-anchor": "end" }, svg);
    xNow.textContent = "Now";

    /* lines: ghosts first, the focus or the board on top */
    var layer = svgEl("g", { class: "eh-lines" }, svg);
    var byslug = {};
    var drawFrom = opts.drawFrom;
    var order = agents.slice().sort(function (a, b) {
      if (focus) return (a.slug === focus) - (b.slug === focus);
      return a.elo - b.elo;
    });
    order.forEach(function (a) {
      var ink = laneInk(a.color, dark);
      var ghost = focus && a.slug !== focus;
      var g = svgEl("g", { class: "eh-line" + (ghost ? " is-ghost" : "") }, layer);
      g.style.setProperty("--lane-ink", ink);
      var seedPts = a.points.filter(function (p) { return p.seq <= seedRounds; });
      var votePts = a.points.filter(function (p) { return p.seq > seedRounds; });
      if (seedPts.length) svgEl("path", { d: linePath(seedPts, x, y, firstVote != null ? null : maxSeq), class: "eh-path is-seed" }, g);
      var lastSeed = seedPts.length ? [seedPts[seedPts.length - 1]] : [];
      var old = lastSeed.concat(votePts.filter(function (p) { return drawFrom == null || p.seq <= drawFrom; }));
      var fresh = votePts.filter(function (p) { return drawFrom != null && p.seq > drawFrom; });
      if (firstVote != null && old.length) {
        svgEl("path", { d: linePath(old, x, y, fresh.length ? null : maxSeq), class: "eh-path" }, g);
      }
      var freshPath = null;
      if (fresh.length) {
        var from = old.length ? [old[old.length - 1]] : [];
        freshPath = svgEl("path", { d: linePath(from.concat(fresh), x, y, maxSeq), class: "eh-path is-fresh" }, g);
      }
      var last = a.points[a.points.length - 1];
      var endX = x(Math.max(maxSeq, last.seq));
      var dot = svgEl("circle", { cx: endX, cy: y(last.elo), r: ghost ? 2 : 3.5, class: "eh-end" }, g);
      byslug[a.slug] = { g: g, fresh: freshPath, dot: dot, ink: ink, agent: a };
    });

    /* lead changes in the vote era, the last two named */
    if (!focus && firstVote != null) {
      var flags = svgEl("g", { class: "eh-flags" }, svg);
      var boxes = [];
      /* newest first, so the current leader's flag always shows */
      var drawn = leadChanges(agents, seedRounds).slice(-2).reverse().map(function (c) {
        var who = byslug[c.slug];
        var fx = x(c.seq), fy = y(valueAt(who.agent.points, c.seq));
        var g = svgEl("g", {}, flags);
        svgEl("line", { x1: fx, y1: y0 - 6, x2: fx, y2: fy - 5, class: "eh-flag-stem" }, g);
        svgEl("path", { d: "M" + fx + " " + (fy - 4) + "l4 4l-4 4l-4 -4z", class: "eh-flag-mark", style: "fill:" + who.ink }, g);
        var toLeft = fx > x1 - 140;
        var tx = toLeft ? fx - 4 : fx + 4;
        var t = svgEl("text", { x: tx, y: y0 - 12, class: "eh-flag-text", "text-anchor": toLeft ? "end" : "start" }, g);
        t.textContent = who.agent.display_name + " takes 1st";
        /* a chart drawn while hidden measures nothing: estimate from the letter count then */
        var w = (t.getComputedTextLength && t.getComputedTextLength()) || t.textContent.length * 9;
        boxes.push(toLeft ? [tx - w, tx] : [tx, tx + w]);
        return g;
      });
      /* an older label extends right and a newer one left, so compare the boxes, not the x positions */
      var keep = keepApart(boxes, 12);
      drawn.forEach(function (g, i) { if (keep.indexOf(i) === -1) flags.removeChild(g); });
    }

    /* labelled line ends: name and Elo, pushed apart so none overlap */
    var labelled = focus ? agents.filter(function (a) { return a.slug === focus; }) : agents;
    var ends = labelled.map(function (a) { return y(a.elo); });
    var spread = spreadLabels(ends, 17, y0 + 6, y1 - 2);
    var labels = svgEl("g", { class: "eh-labels" }, svg);
    labelled.forEach(function (a, i) {
      var info = byslug[a.slug];
      var lg = svgEl("g", { class: "eh-label", "data-slug": a.slug }, labels);
      lg.style.setProperty("--lane-ink", info.ink);
      if (Math.abs(spread[i] - ends[i]) > 2) {
        svgEl("path", { d: "M" + (x1 + 5) + " " + ends[i] + "L" + (x1 + 10) + " " + spread[i], class: "eh-leader-line" }, lg);
      }
      var name = svgEl("text", { x: x1 + 13, y: spread[i] + 4, class: "eh-label-name" }, lg);
      /* the Elo figure is hidden on narrow screens, so the whole name gets its room */
      var short = narrow && a.display_name.length > 14 ? a.display_name.slice(0, 13) + "…" : a.display_name;
      name.textContent = short;
      var val = svgEl("text", { x: width - 2, y: spread[i] + 4, class: "eh-label-elo", "text-anchor": "end" }, lg);
      val.textContent = int.format(a.elo);
      if (narrow) val.setAttribute("display", "none");
      info.label = lg;
      info.value = val;
      if (opts.onPick) {
        lg.addEventListener("click", function () { opts.onPick(a.slug); });
      }
      lg.addEventListener("mouseenter", function () { api.highlight(a.slug); });
      lg.addEventListener("mouseleave", function () { api.highlight(null); });
    });

    /* crosshair, readable by pointer and by keyboard */
    var cross = svgEl("g", { class: "eh-cross", visibility: "hidden" }, svg);
    var crossLine = svgEl("line", { x1: 0, y1: y0, x2: 0, y2: y1, class: "eh-cross-line" }, cross);
    var crossDots = {};
    agents.forEach(function (a) {
      if (focus && a.slug !== focus) return;
      var c = svgEl("circle", { r: 4, class: "eh-cross-dot" }, cross);
      c.style.fill = byslug[a.slug].ink;
      crossDots[a.slug] = c;
    });
    var tip = el("div", "eh-tip");
    tip.hidden = true;
    wrap.appendChild(tip);
    var live = el("div", "visually-hidden");
    live.setAttribute("aria-live", "polite");
    wrap.appendChild(live);

    var stepIndex = seqs.length - 1;
    function readStep(index, announce) {
      stepIndex = Math.max(0, Math.min(seqs.length - 1, index));
      var seq = seqs[stepIndex];
      var cx = x(seq);
      cross.setAttribute("visibility", "visible");
      crossLine.setAttribute("x1", String(cx));
      crossLine.setAttribute("x2", String(cx));
      var rows = [];
      agents.forEach(function (a) {
        var v = valueAt(a.points, seq);
        if (v == null) return;
        rows.push({ a: a, v: v });
        var dot = crossDots[a.slug];
        if (dot) { dot.setAttribute("cx", String(cx)); dot.setAttribute("cy", String(y(v))); }
      });
      rows.sort(function (p, q) { return q.v - p.v; });
      var battle = null;
      agents.forEach(function (a) { a.points.forEach(function (p) { if (p.seq === seq && p.battle_id != null) battle = p.battle_id; }); });
      tip.textContent = "";
      var head = el("div", "eh-tip-head", (opts.unseeded && seq <= seedRounds ? "No votes yet" : stepLabel(seq, seedRounds, firstVote)));
      if (battle != null) head.appendChild(el("span", "eh-tip-own", "your vote, battle #" + battle));
      tip.appendChild(head);
      var shown = focus ? rows.filter(function (r) { return r.a.slug === focus; }) : rows;
      shown.forEach(function (r) {
        var line = el("div", "eh-tip-row");
        var sw = el("span", "eh-tip-swatch");
        sw.style.background = byslug[r.a.slug].ink;
        line.appendChild(sw);
        line.appendChild(el("span", "eh-tip-name", r.a.display_name));
        line.appendChild(el("span", "eh-tip-val font-mono tabular-nums", int.format(r.v)));
        tip.appendChild(line);
      });
      if (focus && shown.length) {
        var place = rows.indexOf(shown[0]) + 1;
        tip.appendChild(el("div", "eh-tip-foot", ordinal(place) + " of " + rows.length + " at this point"));
      }
      tip.hidden = false;
      var tipW = tip.offsetWidth || 180;
      var left = cx + 14 + tipW > width ? cx - 14 - tipW : cx + 14;
      tip.style.left = Math.max(0, left) + "px";
      tip.style.top = y0 + "px";
      if (announce) {
        live.textContent = (opts.unseeded && seq <= seedRounds ? "No votes yet" : stepLabel(seq, seedRounds, firstVote)) + ": " +
          shown.map(function (r) { return r.a.display_name + " " + int.format(r.v); }).join(", ") + ".";
      }
    }
    function hideCross() {
      cross.setAttribute("visibility", "hidden");
      tip.hidden = true;
    }
    function nearest(px) {
      var best = 0, dist = Infinity;
      seqs.forEach(function (s, i) {
        var dd = Math.abs(x(s) - px);
        if (dd < dist) { dist = dd; best = i; }
      });
      return best;
    }
    var hit = svgEl("rect", { x: x0, y: y0, width: x1 - x0, height: y1 - y0, class: "eh-hit" }, svg);
    hit.addEventListener("pointermove", function (e) {
      var box = svg.getBoundingClientRect();
      readStep(nearest((e.clientX - box.left) * (width / box.width)), false);
    });
    hit.addEventListener("pointerleave", hideCross);

    wrap.tabIndex = 0;
    wrap.setAttribute("role", "group");
    var story = storyLine(agents, seedRounds);
    wrap.setAttribute("aria-label", (focus ? "Elo over time of " + (byslug[focus] ? byslug[focus].agent.display_name : "the agent") : "Elo over time of every agent") +
      ". Use the left and right arrow keys to read the values at each step; Home and End jump to the first and the last." +
      (story && !focus ? " " + story.leader.display_name + " leads with " + int.format(story.leader.elo) + "." : ""));
    wrap.addEventListener("keydown", function (e) {
      var step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -10, PageDown: 10 }[e.key];
      if (step) { readStep(stepIndex + step, true); e.preventDefault(); }
      else if (e.key === "Home") { readStep(0, true); e.preventDefault(); }
      else if (e.key === "End") { readStep(seqs.length - 1, true); e.preventDefault(); }
      else if (e.key === "Escape") hideCross();
    });
    wrap.addEventListener("focus", function () { readStep(stepIndex, true); });
    wrap.addEventListener("blur", hideCross);

    api.highlight = function (slug) {
      wrap.classList.toggle("is-highlighting", !!slug);
      Object.keys(byslug).forEach(function (s) {
        byslug[s].g.classList.toggle("is-hot", s === slug);
        if (byslug[s].label) byslug[s].label.classList.toggle("is-hot", s === slug);
      });
    };

    /* draw the fresh segments in, then pop their end dots; nothing moves under reduced motion */
    api.replay = function (delay) {
      if (reduceMotion) return;
      Object.keys(byslug).forEach(function (s) {
        var info = byslug[s];
        if (!info.fresh || !info.fresh.getTotalLength) return;
        var len = info.fresh.getTotalLength();
        info.fresh.style.strokeDasharray = len + " " + len;
        info.fresh.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }],
          { duration: 900, delay: delay || 0, easing: "cubic-bezier(0.23, 1, 0.32, 1)", fill: "backwards" });
        info.dot.animate([{ r: 0 }, { r: 7, offset: 0.6 }, { r: 3.5 }],
          { duration: 500, delay: (delay || 0) + 750, easing: "ease-out", fill: "backwards" });
        if (info.label) {
          info.label.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 400, delay: (delay || 0) + 700, fill: "backwards" });
        }
      });
    };
    if (drawFrom != null) api.replay(opts.delay || 0);

    container.appendChild(dataTable(agents, seedRounds, focus));
    return api;
  }

  /* the text alternative: start, before the votes, now, change, peak per agent */
  function dataTable(agents, seedRounds, focus) {
    var details = el("details", "eh-data");
    details.appendChild(el("summary", null, "Show the chart as a table"));
    var table = el("table", "table aa-table lb-table eh-data-table");
    var caption = el("caption", "visually-hidden", "Elo of each agent at the season start, before the votes, now, and its peak");
    table.appendChild(caption);
    var thead = el("thead");
    var hr = el("tr");
    ["Agent", "Season start", "Before votes", "Now", "Change from seed", "Peak"].forEach(function (h, i) {
      var th = el("th", i ? "lb-num" : null, h);
      th.scope = "col";
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    table.appendChild(thead);
    var tbody = el("tbody");
    /* the rows read in ranking order, highest Elo now first */
    agents.filter(function (a) { return !focus || a.slug === focus; })
      .sort(function (a, b) { return b.elo - a.elo; }).forEach(function (a) {
      var tr = el("tr");
      var th = el("th", null, a.display_name);
      th.scope = "row";
      tr.appendChild(th);
      var start = a.points[0].elo;
      var atVote = valueAt(a.points, seedRounds);
      var peak = Math.max.apply(null, a.points.map(function (p) { return p.elo; }));
      [int.format(start), atVote == null ? "–" : int.format(atVote), int.format(a.elo),
        atVote == null ? "–" : signed(a.elo - atVote), int.format(peak)].forEach(function (v) {
        tr.appendChild(el("td", "lb-num font-mono tabular-nums", v));
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    details.appendChild(table);
    return details;
  }

  /* ---------- sparkline ---------- */

  /* the last `count` points of one agent, x by order; last point a dot; hover or focus reads a value */
  function sparkline(agent, opts) {
    opts = opts || {};
    var W = opts.width || 96, H = opts.height || 28, padX = 4, padY = 5;
    var pts = agent.points.slice(-(opts.count || 24));
    var box = el("span", "eh-spark");
    box.style.setProperty("--lane-ink", laneInk(agent.color, isDark()));
    if (pts.length < 2) return box;
    var vals = pts.map(function (p) { return p.elo; });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    if (hi - lo < 8) { lo -= 4; hi += 4; }
    var xi = function (i) { return padX + (i / (pts.length - 1)) * (W - padX * 2 - 3); };
    var yv = function (v) { return H - padY - ((v - lo) / (hi - lo)) * (H - padY * 2); };
    var svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, width: W, height: H, class: "eh-spark-svg", "aria-hidden": "true" }, box);
    var d = pts.map(function (p, i) { return (i ? "L" : "M") + xi(i).toFixed(1) + " " + yv(p.elo).toFixed(1); }).join("");
    svgEl("path", { d: d + "L" + xi(pts.length - 1).toFixed(1) + " " + H + "L" + xi(0).toFixed(1) + " " + H + "Z", class: "eh-spark-area" }, svg);
    var line = svgEl("path", { d: d, class: "eh-spark-line" }, svg);
    var last = pts.length - 1;
    svgEl("circle", { cx: xi(last), cy: yv(vals[last]), r: 2.6, class: "eh-spark-end" }, svg);
    var marker = svgEl("circle", { r: 2.6, class: "eh-spark-mark", visibility: "hidden" }, svg);
    var tip = el("span", "eh-spark-tip font-mono tabular-nums");
    tip.hidden = true;
    box.appendChild(tip);

    var first = vals[0];
    box.tabIndex = 0;
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", "Elo trend over the last " + pts.length + " points: " + int.format(first) + " to " + int.format(vals[last]) +
      " (" + signed(vals[last] - first) + ")");
    var at = last;
    function show(i) {
      at = Math.max(0, Math.min(last, i));
      marker.setAttribute("cx", String(xi(at)));
      marker.setAttribute("cy", String(yv(vals[at])));
      marker.setAttribute("visibility", "visible");
      tip.textContent = int.format(vals[at]) + (pts[at].seed ? " seeded" : at === last ? " now" : "");
      tip.style.left = (xi(at) / W * 100) + "%";
      tip.hidden = false;
    }
    function hide() { marker.setAttribute("visibility", "hidden"); tip.hidden = true; }
    svg.addEventListener("pointermove", function (e) {
      var r = svg.getBoundingClientRect();
      show(Math.round(((e.clientX - r.left) / r.width * W - padX) / (W - padX * 2 - 3) * last));
    });
    svg.addEventListener("pointerleave", function () { if (document.activeElement !== box) hide(); });
    box.addEventListener("focus", function () { show(last); });
    box.addEventListener("blur", hide);
    box.addEventListener("keydown", function (e) {
      var step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (step) { show(at + step); e.preventDefault(); }
    });
    box.line = line;
    return box;
  }

  window.AgentArena = window.AgentArena || {};
  window.AgentArena.eloHistory = {
    load: load,
    chart: chart,
    sparkline: sparkline,
    arrival: arrival,
    rankOrder: rankOrder,
    storyLine: storyLine,
    signed: signed,
    ordinal: ordinal,
    laneInk: laneInk,
    onTheme: onTheme,
    reduceMotion: reduceMotion
  };
})();
