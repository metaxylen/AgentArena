/* Race result poster (T-419-B, replaces the T-419 card).
   After the vote reveals the names, battle.js fires "aa:battle-result". This file then reads
   GET /api/battles/<id> for each lane's time, cost, steps and check, works out the 70/15/15
   split the way scoring.py does, and draws a race "result poster" on a <canvas>: chequered
   header, podium order in lane colours, final scores with the split, finish times and gaps,
   the judge's pick against the blind vote, the battle id and its short link.
   Two sizes (1200 x 630 landscape, 1080 x 1350 portrait) and two styles (graphite, paper).
   The preview dialog builds the poster in about 1.5 s (rows slide in in finishing order, bars
   fill, scores count up); a click or any key finishes it at once, and under
   prefers-reduced-motion it is drawn finished. Every exported file is the finished frame.
   Before the vote the panel stays hidden, which keeps blind voting honest; "aa:battle-reset"
   (Replay) hides it again. */
(function () {
  "use strict";

  var SIZES = {
    landscape: { w: 1200, h: 630 },
    portrait: { w: 1080, h: 1350 }
  };
  var BUILD_MS = 1500;

  /* the race control tokens of main.css, fixed here so a poster looks the same wherever it lands */
  var THEMES = {
    graphite: {
      bg: "#0F1012", surface: "#16171A", surface2: "#1C1D21", ink: "#ECEDEF", ink2: "#C9CBD0",
      muted: "#9B9EA7", faint: "#62656D", border: "#25272B", borderStrong: "#34363C",
      good: "#B7A4FF", bad: "#FF6B6B", live: "#F5A524",
      lanes: { A: "#5E8EFF", B: "#FF8B3D", C: "#EBC03A", D: "#F26AAE" }
    },
    paper: {
      bg: "#F2F0EA", surface: "#FBFAF7", surface2: "#ECE9E1", ink: "#16171A", ink2: "#2D2F34",
      muted: "#5C5E64", faint: "#8D8F95", border: "#DCD8CE", borderStrong: "#C4BFB2",
      good: "#5B3CC4", bad: "#B82626", live: "#8A5200",
      lanes: { A: "#2353CC", B: "#A6450A", C: "#735A00", D: "#B02F6B" }
    }
  };

  var DISPLAY = '"Barlow Condensed", "Arial Narrow", sans-serif';
  var SANS = '"Inter Variable", Inter, Arial, sans-serif';
  var MONO = '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace';
  var CATEGORY = { math: "Math", code: "Code", file_qa: "File QA", reasoning: "Reasoning", arena_hard: "Arena Hard" };

  /* ---------- data: pure functions, run in Node by the tests ---------- */

  /* The 70/15/15 split of each final score, as scoring.py and battle.js's scoreBreakdown work it
     out: correctness from the check (judge_score / 10 on judge-only tasks), speed and cost
     against the fastest and cheapest correct agent. A lane with no answer earns nothing. A split
     that does not add up to the judge's final score is null, so no poster shows a split the
     server did not use. */
  function splitPoints(rows) {
    function correct(r) {
      if (!r.answered) return 0;
      return r.passed === null ? Math.min(Math.max((r.judgeScore || 0) / 10, 0), 1) : (r.passed ? 1 : 0);
    }
    var right = rows.filter(function (r) {
      return r.answered && (r.passed === null ? (r.judgeScore || 0) >= 8 : r.passed === true);
    });
    var fastest = Math.min.apply(null, right.map(function (r) { return r.durationMs; }));
    var cheapest = Math.min.apply(null, right.map(function (r) { return r.costUsd; }));
    var out = {};
    rows.forEach(function (r) {
      var isRight = right.indexOf(r) !== -1;
      var speed = isRight && r.durationMs > 0 ? fastest / r.durationMs : 0;
      var cost = !isRight ? 0 : r.costUsd === cheapest ? 1 : (cheapest && r.costUsd ? cheapest / r.costUsd : 0);
      var p = { correct: 70 * correct(r), speed: 15 * speed, cost: 15 * cost };
      out[r.label] = Math.abs(p.correct + p.speed + p.cost - r.score) <= 0.3 ? p : null;
    });
    return out;
  }

  function fmtTime(ms) {
    if (ms == null || !isFinite(ms)) return "–";
    var s = ms / 1000;
    if (s < 60) return s.toFixed(2) + "s";
    var m = Math.floor(s / 60);
    var rest = s - m * 60;
    return m + ":" + (rest < 10 ? "0" : "") + rest.toFixed(2);
  }

  /* the gap to the winner's time, the way a timing screen shows it */
  function fmtGap(ms, leaderMs) {
    if (ms == null || leaderMs == null) return "";
    var d = (ms - leaderMs) / 1000;
    return (d >= 0 ? "+" : "−") + Math.abs(d).toFixed(2) + "s";
  }

  function fmtCost(usd) {
    if (usd == null) return "–";
    return "$" + (usd < 0.01 ? usd.toFixed(4) : usd.toFixed(3));
  }

  function categoryName(key) {
    return CATEGORY[key] || String(key || "").replace(/_/g, " ");
  }

  /* Judge against the blind vote. vote is a lane label, "tie", or null when there was none. */
  function verdict(judgeLabel, vote, mode) {
    if (mode === "side") return { kind: "side", word: "NO VOTE", text: "Side by side, no vote" };
    if (vote == null) return { kind: "none", word: "NOT VOTED", text: "No vote" };
    var agreed = vote === "tie" ? !judgeLabel : vote === judgeLabel;
    return agreed
      ? { kind: "agree", word: "SAME CALL", text: "Judge and vote agree" }
      : { kind: "split", word: "SPLIT DECISION", text: "Judge and vote disagree" };
  }

  /* Poster data from the result event, the battle body and the visitor's vote, best first. */
  function buildPoster(detail, body, vote, link) {
    var names = {};
    (detail.rows || []).forEach(function (r) { names[r.label] = r.name; });
    var battle = body.battle || {};
    var rows = (body.participants || []).map(function (p) {
      var s = p.score || {};
      return {
        label: p.label,
        name: p.display_name || names[p.label] || "Agent " + p.label,
        score: s.final_score != null ? Number(s.final_score) : 0,
        passed: s.check_passed === undefined ? null : s.check_passed,
        judgeScore: s.judge_score,
        answered: p.final_answer != null,
        durationMs: p.duration_ms,
        costUsd: p.cost_usd,
        steps: p.steps
      };
    });
    var parts = splitPoints(rows);
    rows.forEach(function (r) { r.part = parts[r.label]; });
    rows.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      if (a.label === detail.winnerLabel) return -1;
      if (b.label === detail.winnerLabel) return 1;
      return (a.durationMs || 0) - (b.durationMs || 0);
    });
    var task = battle.task || detail.task || {};
    return {
      battleId: detail.battleId,
      title: task.title || "Battle",
      category: categoryName(task.category),
      difficulty: task.difficulty ? String(task.difficulty).toUpperCase() : "",
      mode: battle.mode || "blind",
      winnerLabel: detail.winnerLabel || null,
      vote: vote,
      verdict: verdict(detail.winnerLabel || null, vote, battle.mode),
      link: link,
      rows: rows
    };
  }

  /* ---------- drawing ---------- */

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function ease(x) { x = clamp01(x); return 1 - Math.pow(1 - x, 3); }
  /* progress of one piece of the build that runs from a to b of the whole timeline */
  function seg(t, a, b) { return t >= 1 ? 1 : ease((t - a) / (b - a)); }

  function fit(ctx, str, width) {
    str = String(str);
    if (ctx.measureText(str).width <= width) return str;
    while (str.length > 1 && ctx.measureText(str + "…").width > width) str = str.slice(0, -1);
    return str.replace(/\s+$/, "") + "…";
  }

  function wrap(ctx, str, width, maxLines) {
    var words = String(str).split(/\s+/);
    var lines = [];
    var line = "";
    words.forEach(function (word) {
      var next = line ? line + " " + word : word;
      if (!line || ctx.measureText(next).width <= width) line = next;
      else { lines.push(line); line = word; }
    });
    if (line) lines.push(line);
    if (lines.length > maxLines) {
      var last = lines.slice(maxLines - 1).join(" ");
      lines = lines.slice(0, maxLines - 1);
      var cut = last;
      while (cut.length > 1 && ctx.measureText(cut + "…").width > width) cut = cut.slice(0, -1);
      lines.push(cut.replace(/\s+$/, "") + "…");
    }
    return lines;
  }

  function text(ctx, str, x, y, font, color, align) {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align || "left";
    ctx.fillText(str, x, y);
  }

  /* tracked caps for the small labels (canvas letterSpacing where the browser has it) */
  function label(ctx, str, x, y, size, color, align) {
    var spaced = "letterSpacing" in ctx;
    if (spaced) ctx.letterSpacing = Math.round(size * 0.12) + "px";
    text(ctx, String(str).toUpperCase(), x, y, "600 " + size + "px " + MONO, color, align);
    if (spaced) ctx.letterSpacing = "0px";
  }

  /* the chequered flag: two rows of squares that flip in from the left as t runs */
  function chequer(ctx, w, rows, size, c, t) {
    var cols = Math.ceil(w / size);
    for (var i = 0; i < cols; i++) {
      var p = ease(t * 1.6 - (i / cols) * 0.6);
      if (p <= 0) continue;
      for (var j = 0; j < rows; j++) {
        ctx.fillStyle = (i + j) % 2 ? c.bg : c.ink;
        var h = size * p;
        ctx.fillRect(i * size, j * size + (size - h) / 2, size, h);
      }
    }
  }

  function mark(ctx, x, y, size, c) {
    var cell = size / 4;
    ctx.fillStyle = c.bg;
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = c.ink;
    for (var i = 0; i < 4; i++) {
      for (var j = 0; j < 4; j++) if ((i + j) % 2 === 0) ctx.fillRect(x + i * cell, y + j * cell, cell, cell);
    }
    ctx.strokeStyle = c.ink;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 0.75, y + 0.75, size - 1.5, size - 1.5);
  }

  function wordmark(ctx, x, y, size, c) {
    var font = "700 " + size + "px " + DISPLAY;
    ctx.font = font;
    var m = size * 0.66;
    mark(ctx, x, y - m * 0.98, m, c);
    text(ctx, "AGENT", x + m + size * 0.28, y, font, c.ink);
    text(ctx, "ARENA", x + m + size * 0.28 + ctx.measureText("AGENT").width, y, font, c.muted);
  }

  /* the lanes in the battle as a livery stripe under the flag */
  function livery(ctx, y, w, h, rows, c, t) {
    var labels = rows.map(function (r) { return r.label; }).sort();
    var each = w / labels.length;
    labels.forEach(function (l, i) {
      ctx.fillStyle = c.lanes[l] || c.ink;
      ctx.fillRect(i * each, y, each * seg(t, 0.05 + i * 0.04, 0.3 + i * 0.04), h);
    });
  }

  /* the 70/15/15 slots, each filled with what the lane earned; one plain bar when there is no split */
  function splitBar(ctx, x, y, w, h, row, c, p) {
    var lane = c.lanes[row.label] || c.ink;
    var gap = 3;
    if (!row.part) {
      ctx.fillStyle = c.surface2;
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = lane;
      ctx.fillRect(x, y, w * Math.min(row.score, 100) / 100 * p, h);
      return;
    }
    var slots = [["correct", 70, 1], ["speed", 15, 0.7], ["cost", 15, 0.45]];
    var sx = x;
    slots.forEach(function (s) {
      var sw = (w - gap * 2) * s[1] / 100;
      ctx.fillStyle = c.border;
      ctx.fillRect(sx, y, sw, h);
      ctx.globalAlpha *= s[2];
      ctx.fillStyle = lane;
      ctx.fillRect(sx, y, sw * clamp01(row.part[s[0]] / s[1]) * p, h);
      ctx.globalAlpha /= s[2];
      sx += sw + gap;
    });
  }

  /* winner flag: a small 3 x 2 chequer */
  function flag(ctx, x, y, size, c) {
    var cell = size / 3;
    for (var i = 0; i < 3; i++) {
      for (var j = 0; j < 2; j++) {
        ctx.fillStyle = (i + j) % 2 ? c.bg : c.ink;
        ctx.fillRect(x + i * cell, y + j * cell, cell, cell);
      }
    }
    ctx.strokeStyle = c.ink;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, size - 1, cell * 2 - 1);
  }

  function nameOf(P, which) {
    if (which === "tie") return "A tie";
    var row = P.rows.filter(function (r) { return r.label === which; })[0];
    return row ? row.name : null;
  }

  /* judge's pick and the blind vote side by side, then the verdict word in a box */
  function verdictStrip(ctx, P, x, y, w, c, a) {
    if (a <= 0) return;
    ctx.globalAlpha = a;
    var boxW = 230;
    var colW = (w - boxW - 40) / 2;
    var cells = [
      ["Judge's pick", P.winnerLabel, P.winnerLabel ? nameOf(P, P.winnerLabel) : "No clear winner"],
      ["Blind vote", P.vote, P.mode === "side" ? "No vote taken" : P.vote ? nameOf(P, P.vote) : "Not voted"]
    ];
    cells.forEach(function (cell, i) {
      var cx = x + i * (colW + 20);
      label(ctx, cell[0], cx, y, 12, c.muted);
      var lane = cell[1] && cell[1] !== "tie" ? c.lanes[cell[1]] : c.faint;
      ctx.fillStyle = lane;
      ctx.fillRect(cx, y + 16, 5, 30);
      ctx.font = "700 24px " + SANS;
      text(ctx, fit(ctx, cell[2] || "–", colW - 24), cx + 17, y + 40, ctx.font, c.ink);
    });
    var tone = P.verdict.kind === "agree" ? c.good : P.verdict.kind === "split" ? c.live : c.faint;
    var bx = x + w - boxW;
    ctx.strokeStyle = tone;
    ctx.lineWidth = 2;
    ctx.strokeRect(bx + 1, y - 16, boxW - 2, 66);
    label(ctx, "Judge vs vote", bx + boxW / 2, y + 4, 11, tone, "center");
    ctx.font = "700 30px " + DISPLAY;
    text(ctx, fit(ctx, P.verdict.word, boxW - 20), bx + boxW / 2, y + 38, ctx.font, c.ink, "center");
    ctx.globalAlpha = 1;
  }

  /* one classification row: position, lane stripe, name, split bar, final, time and gap */
  function classRow(ctx, P, row, i, cols, y, h, c, t, leaderMs) {
    var start = cols.start + i * cols.stagger;
    var a = seg(t, start, start + 0.2);
    if (a <= 0) return;
    var lane = c.lanes[row.label] || c.ink;
    var win = row.label === P.winnerLabel;
    ctx.save();
    ctx.translate((1 - a) * -36, 0);
    ctx.globalAlpha = a;
    if (win) {
      ctx.fillStyle = c.surface2;
      ctx.fillRect(cols.pos - 14, y + 3, cols.right - cols.pos + 28, h - 6);
    }
    var mid = y + h / 2;
    ctx.textBaseline = "middle";
    text(ctx, String(i + 1), cols.pos, mid + 2, "700 " + Math.round(Math.min(h * 0.6, 46)) + "px " + DISPLAY, win ? c.ink : c.muted);
    ctx.fillStyle = lane;
    ctx.fillRect(cols.stripe, y + 10, 6, h - 20);
    var nameFont = "700 " + cols.nameSize + "px " + SANS;
    ctx.font = nameFont;
    var name = fit(ctx, row.name, cols.nameW - (win ? 34 : 0));
    text(ctx, name, cols.name, mid - cols.nameSize * 0.42, nameFont, c.ink);
    if (win) flag(ctx, cols.name + ctx.measureText(name).width + 12, mid - cols.nameSize * 0.42 - 8, 24, c);
    var sub = "AGENT " + row.label + " · " + (row.steps != null ? row.steps + " STEPS · " : "") + fmtCost(row.costUsd);
    var bad = !row.answered || row.passed === false;
    if (!row.answered) sub = "AGENT " + row.label + " · NO ANSWER";
    else if (row.passed === false) sub += " · WRONG";
    var subFont = "500 " + cols.subSize + "px " + MONO;
    ctx.font = subFont;
    text(ctx, fit(ctx, sub, cols.nameW), cols.name, mid + cols.nameSize * 0.66, subFont, bad ? c.bad : c.muted);
    splitBar(ctx, cols.bar, mid - cols.barH / 2, cols.barW, cols.barH, row, c, seg(t, start + 0.05, start + 0.3));
    var shown = row.score * seg(t, start + 0.05, start + 0.3);
    text(ctx, shown.toFixed(1), cols.final, mid + 1, "700 " + cols.finalSize + "px " + MONO, win ? c.ink : c.ink2, "right");
    text(ctx, fmtTime(row.durationMs), cols.right, mid - cols.subSize * 0.62, "600 " + Math.round(cols.subSize * 1.45) + "px " + MONO, c.ink, "right");
    var gap = win ? "WINNER" : fmtGap(row.durationMs, leaderMs);
    text(ctx, gap, cols.right, mid + cols.subSize * 1.05, "600 " + cols.subSize + "px " + MONO, win ? lane : c.muted, "right");
    ctx.textBaseline = "alphabetic";
    ctx.restore();
  }

  function columnHeads(ctx, cols, y, c, a) {
    if (a <= 0) return;
    ctx.globalAlpha = a;
    var gap = 3;
    var unit = (cols.barW - gap * 2) / 100;
    label(ctx, "Pos", cols.pos, y, 11, c.faint);
    label(ctx, "Agent", cols.name, y, 11, c.faint);
    label(ctx, "Correct /70", cols.bar, y, 11, c.faint);
    label(ctx, "Spd", cols.bar + unit * 70 + gap, y, 11, c.faint);
    label(ctx, "Cost", cols.bar + unit * 85 + gap * 2, y, 11, c.faint);
    label(ctx, "Final", cols.final, y, 11, c.faint, "right");
    label(ctx, "Time / gap", cols.right, y, 11, c.faint, "right");
    ctx.fillStyle = c.border;
    ctx.fillRect(cols.pos - 14, y + 10, cols.right - cols.pos + 28, 1);
    ctx.globalAlpha = 1;
  }

  function header(ctx, P, W, pad, top, c, t) {
    var a = seg(t, 0.08, 0.3);
    ctx.globalAlpha = a;
    wordmark(ctx, pad, top, 34, c);
    label(ctx, "Official result", W - pad, top - 18, 12, c.muted, "right");
    label(ctx, "Battle #" + P.battleId, W - pad, top + 2, 16, c.ink, "right");
    ctx.globalAlpha = 1;
  }

  function titleBlock(ctx, P, x, y, w, size, maxLines, c, t) {
    var a = seg(t, 0.12, 0.36);
    ctx.globalAlpha = a;
    var meta = [P.category, P.difficulty, P.rows.length + " agents", P.mode === "side" ? "side by side" : "blind vote"]
      .filter(Boolean).join("  ·  ");
    label(ctx, meta, x, y, 14, c.muted);
    var font = "700 " + size + "px " + DISPLAY;
    ctx.font = font;
    var lines = wrap(ctx, P.title.toUpperCase(), w, maxLines);
    var lineH = size * 0.96;
    var dy = (1 - a) * 14;
    lines.forEach(function (line, i) {
      text(ctx, line, x, y + 14 + lineH * (i + 1) - size * 0.1 + dy, font, c.ink);
    });
    ctx.globalAlpha = 1;
    return y + 14 + lineH * lines.length;
  }

  function footer(ctx, P, W, H, pad, c, a) {
    if (a <= 0) return;
    ctx.globalAlpha = a;
    ctx.fillStyle = c.border;
    ctx.fillRect(pad, H - 52, W - pad * 2, 1);
    label(ctx, "Final = 70 correctness + 15 speed + 15 cost", pad, H - 22, 11, c.faint);
    text(ctx, P.link + "  →", W - pad, H - 22, "600 16px " + MONO, c.ink, "right");
    ctx.globalAlpha = 1;
  }

  function drawLandscape(ctx, P, c, t) {
    var W = 1200;
    var H = 630;
    var pad = 56;
    chequer(ctx, W, 2, 14, c, seg(t, 0, 0.32));
    livery(ctx, 28, W, 5, P.rows, c, t);
    header(ctx, P, W, pad, 84, c, t);
    var titleSize = P.title.length > 34 ? 44 : 54;
    var end = titleBlock(ctx, P, pad, 124, W - pad * 2, titleSize, 2, c, t);
    var footTop = H - 136;
    var cols = {
      start: 0.28, stagger: 0.09, pos: pad, stripe: pad + 40, name: pad + 60, nameW: 350, nameSize: 23, subSize: 12,
      bar: pad + 432, barW: 330, barH: 18, final: pad + 868, finalSize: 30, right: W - pad
    };
    var headY = end + 26;
    columnHeads(ctx, cols, headY, c, seg(t, 0.22, 0.4));
    var rowsTop = headY + 16;
    var rowH = Math.min(74, (footTop - 26 - rowsTop) / P.rows.length);
    var leader = P.rows[0] ? P.rows[0].durationMs : null;
    P.rows.forEach(function (row, i) { classRow(ctx, P, row, i, cols, rowsTop + i * rowH, rowH, c, t, leader); });
    verdictStrip(ctx, P, pad, footTop + 18, W - pad * 2, c, seg(t, 0.7, 0.9));
    footer(ctx, P, W, H, pad, c, seg(t, 0.8, 1));
  }

  /* podium: P2 left, P1 centre, P3 right, each block in its lane colour, rising from the floor */
  function podium(ctx, P, W, top, floor, c, t) {
    var order = [1, 0, 2].filter(function (i) { return P.rows[i]; });
    var tallest = Math.max(160, Math.min(380, floor - top - 160));
    var heights = [tallest, Math.round(tallest * 0.72), Math.round(tallest * 0.5)];
    var bw = 290;
    var gap = 18;
    var total = order.length * bw + (order.length - 1) * gap;
    var x0 = (W - total) / 2;
    order.forEach(function (rank, k) {
      var row = P.rows[rank];
      var lane = c.lanes[row.label] || c.ink;
      var x = x0 + k * (bw + gap);
      var start = 0.26 + [0.2, 0.1, 0][rank];
      var p = seg(t, start, start + 0.3);
      var full = heights[rank];
      var h = full * p;
      if (p <= 0) return;
      ctx.fillStyle = lane;
      ctx.fillRect(x, floor - h, bw, h);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, floor - h, bw, h);
      ctx.clip();
      text(ctx, String(rank + 1), x + 22, floor - h + 104, "700 112px " + DISPLAY, c.bg);
      label(ctx, "Agent " + row.label, x + bw - 18, floor - h + 32, 13, c.bg, "right");
      text(ctx, row.score.toFixed(1), x + bw - 18, floor - h + 74, "700 34px " + MONO, c.bg, "right");
      ctx.restore();
      var a = seg(t, start + 0.18, start + 0.4);
      ctx.globalAlpha = a;
      var top = floor - h;
      text(ctx, fmtTime(row.durationMs) + (rank === 0 ? "  WINNER" : "  " + fmtGap(row.durationMs, P.rows[0].durationMs)), x, top - 16, "600 16px " + MONO, rank === 0 ? lane : c.muted);
      ctx.font = "700 30px " + SANS;
      var lines = wrap(ctx, row.name, bw, 2);
      lines.forEach(function (line, i) {
        text(ctx, line, x, top - 46 - (lines.length - 1 - i) * 36, ctx.font, c.ink);
      });
      if (rank === 0) flag(ctx, x, top - 46 - lines.length * 36 - 12, 36, c);
      ctx.globalAlpha = 1;
    });
    ctx.fillStyle = c.ink;
    ctx.fillRect(60, floor, (W - 120) * seg(t, 0.22, 0.45), 3);
  }

  function drawPortrait(ctx, P, c, t) {
    var W = 1080;
    var H = 1350;
    var pad = 60;
    chequer(ctx, W, 2, 18, c, seg(t, 0, 0.32));
    livery(ctx, 36, W, 6, P.rows, c, t);
    header(ctx, P, W, pad, 108, c, t);
    var end = titleBlock(ctx, P, pad, 164, W - pad * 2, P.title.length > 40 ? 62 : 76, 3, c, t);
    /* the podium takes whatever the classification below does not need */
    var floor = 1150 - 74 - P.rows.length * 68;
    podium(ctx, P, W, end, floor, c, t);
    var cols = {
      start: 0.46, stagger: 0.07, pos: pad, stripe: pad + 36, name: pad + 56, nameW: 300, nameSize: 22, subSize: 12,
      bar: pad + 388, barW: 270, barH: 16, final: pad + 770, finalSize: 26, right: W - pad
    };
    var headY = floor + 58;
    columnHeads(ctx, cols, headY, c, seg(t, 0.45, 0.6));
    var rowH = 68;
    var leader = P.rows[0] ? P.rows[0].durationMs : null;
    P.rows.forEach(function (row, i) { classRow(ctx, P, row, i, cols, headY + 16 + i * rowH, rowH, c, t, leader); });
    verdictStrip(ctx, P, pad, 1196, W - pad * 2, c, seg(t, 0.78, 0.94));
    footer(ctx, P, W, H, pad, c, seg(t, 0.84, 1));
  }

  /* draws poster P on canvas at build progress t (1 = finished) */
  function drawPoster(canvas, P, opts) {
    var size = SIZES[opts.format] || SIZES.landscape;
    var c = THEMES[opts.theme] || THEMES.graphite;
    var t = opts.t == null ? 1 : opts.t;
    if (canvas.width !== size.w) canvas.width = size.w;
    if (canvas.height !== size.h) canvas.height = size.h;
    var ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = c.bg;
    ctx.fillRect(0, 0, size.w, size.h);
    if (opts.format === "portrait") drawPortrait(ctx, P, c, t);
    else drawLandscape(ctx, P, c, t);
  }

  /* ---------- page ---------- */

  var panel = typeof document !== "undefined" && document.getElementById("sharePanel");
  if (!panel) {
    if (typeof module !== "undefined") {
      module.exports = {
        splitPoints: splitPoints, fmtTime: fmtTime, fmtGap: fmtGap, fmtCost: fmtCost,
        verdict: verdict, buildPoster: buildPoster, wrap: wrap, SIZES: SIZES, THEMES: THEMES
      };
    }
    return;
  }

  function $(id) { return document.getElementById(id); }
  var dialog = $("posterDialog");
  var stage = $("posterCanvas");
  var thumb = $("posterThumbCanvas");
  var status = $("posterStatus");
  var shareBtn = $("posterShareBtn");
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var state = { format: "landscape", theme: "graphite" };
  var poster = null;
  var battleId = null;
  var raf = 0;
  var fontsReady = null;

  /* the canvas only draws with a face that has loaded, so ask for each one the poster uses */
  function loadFonts() {
    if (fontsReady) return fontsReady;
    if (!document.fonts || !document.fonts.load) return (fontsReady = Promise.resolve());
    fontsReady = Promise.all([
      "700 40px \"Barlow Condensed\"", "400 20px \"Inter Variable\"", "700 20px \"Inter Variable\"",
      "500 16px \"JetBrains Mono Variable\"", "700 16px \"JetBrains Mono Variable\""
    ].map(function (f) { return document.fonts.load(f).catch(function () { return null; }); }))
      .then(function () { return document.fonts.ready; });
    return fontsReady;
  }

  function say(msg) {
    status.textContent = "";
    setTimeout(function () { status.textContent = msg; }, 30);
  }

  function shortLink(id) { return window.location.host + "/battle/" + id; }
  function fullLink(id) { return window.location.origin + "/battle/" + id; }

  /* the visitor's vote: the picked button on this page, else their own vote from the history */
  function readVote(id, mode) {
    if (mode === "side") return Promise.resolve(null);
    var picked = document.querySelector("#voteButtons .is-picked");
    if (picked && picked.dataset.value) return Promise.resolve(picked.dataset.value);
    return window.AgentArena.fetchJson("/api/battles/history?status=all&limit=100").then(function (body) {
      var item = (body.battles || []).filter(function (b) { return String(b.id) === String(id); })[0];
      if (!item || !item.my_vote) return null;
      return item.my_vote.label || "tie";
    }).catch(function () { return null; });
  }

  function prepare(d) {
    return window.AgentArena.fetchJson("/api/battles/" + d.battleId).then(function (body) {
      return readVote(d.battleId, body.battle && body.battle.mode).then(function (vote) {
        return buildPoster(d, body, vote, shortLink(d.battleId));
      });
    }).catch(function () {
      /* the event alone still makes a poster: names, scores and the winner */
      return buildPoster(d, {
        battle: { task: d.task },
        participants: (d.rows || []).map(function (r) {
          return { label: r.label, display_name: r.name, final_answer: "", score: { final_score: r.score } };
        })
      }, null, shortLink(d.battleId));
    });
  }

  function render(t) { drawPoster(stage, poster, { format: state.format, theme: state.theme, t: t }); }

  function stopBuild() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  /* skip: a click or a key during the build shows the finished poster */
  function finish() {
    if (!raf) return;
    stopBuild();
    render(1);
  }

  function build() {
    stopBuild();
    if (reduced) { render(1); return; }
    var start = performance.now();
    function frame(now) {
      var t = Math.min(1, (now - start) / BUILD_MS);
      render(t);
      raf = t < 1 ? requestAnimationFrame(frame) : 0;
    }
    render(0);
    raf = requestAnimationFrame(frame);
  }

  function fileName() {
    return "agentarena-battle-" + poster.battleId + "-" + state.format + ".png";
  }

  /* always the finished frame on a canvas of its own, so a file never catches the build half way */
  function pngBlob() {
    return new Promise(function (resolve, reject) {
      var canvas = document.createElement("canvas");
      drawPoster(canvas, poster, { format: state.format, theme: state.theme, t: 1 });
      canvas.toBlob(function (blob) { if (blob) resolve(blob); else reject(new Error("no image")); }, "image/png");
    });
  }

  function download() {
    return pngBlob().then(function (blob) {
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = fileName();
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      say("Downloaded " + fileName() + ".");
    }).catch(function () { say("Could not make the image in this browser."); });
  }

  /* Clipboard API with the blob passed as a promise, so Safari keeps the click's permission;
     where an image cannot go on the clipboard the poster is downloaded instead */
  function copyImage() {
    if (!(navigator.clipboard && navigator.clipboard.write && window.ClipboardItem)) {
      say("This browser cannot copy images, so the poster was downloaded instead.");
      return download();
    }
    return navigator.clipboard.write([new window.ClipboardItem({ "image/png": pngBlob() })]).then(function () {
      say("Poster copied. Paste it into a post or a chat.");
    }, function () {
      say("Copying was blocked, so the poster was downloaded instead.");
      return download();
    });
  }

  function copyLink() {
    var url = fullLink(battleId);
    function done() {
      if (dialog.open) say("Link copied: " + url);
      else window.AgentArena.showToast("Link copied.", "success");
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(url).then(done, function () { window.prompt("Copy this link:", url); });
    }
    window.prompt("Copy this link:", url);
    return Promise.resolve();
  }

  /* native share: the image where the browser takes files, otherwise the link and a line */
  function share() {
    var win = poster.rows[0];
    var data = {
      title: "AgentArena battle #" + poster.battleId,
      text: (win ? win.name + " wins “" + poster.title + "”" : poster.title) + " on AgentArena.",
      url: fullLink(poster.battleId)
    };
    return pngBlob().then(function (blob) {
      var file = new File([blob], fileName(), { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) data.files = [file];
      return navigator.share(data);
    }).catch(function (err) {
      if (err && err.name === "AbortError") return;
      say("Sharing did not work here; use Download PNG or Copy image.");
    });
  }

  function syncToggles() {
    document.querySelectorAll("[data-poster-format]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.posterFormat === state.format));
    });
    document.querySelectorAll("[data-poster-theme]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.posterTheme === state.theme));
    });
    dialog.classList.toggle("is-portrait", state.format === "portrait");
  }

  function open() {
    if (!poster) return;
    syncToggles();
    status.textContent = "";
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    build();
  }

  function close() {
    stopBuild();
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }

  document.addEventListener("aa:battle-result", function (e) {
    battleId = e.detail.battleId;
    Promise.all([prepare(e.detail), loadFonts()]).then(function (res) {
      if (battleId !== e.detail.battleId) return;
      poster = res[0];
      drawPoster(thumb, poster, { format: "landscape", theme: "graphite", t: 1 });
      panel.hidden = false;
    });
  });

  document.addEventListener("aa:battle-reset", function () {
    poster = null;
    panel.hidden = true;
    if (dialog.open) close();
  });

  $("sharePosterBtn").addEventListener("click", open);
  $("posterThumb").addEventListener("click", open);
  $("shareCopyBtn").addEventListener("click", copyLink);
  $("posterDownloadBtn").addEventListener("click", function () { finish(); download(); });
  $("posterCopyBtn").addEventListener("click", function () { finish(); copyImage(); });
  $("posterLinkBtn").addEventListener("click", copyLink);
  $("posterCloseBtn").addEventListener("click", close);
  if (typeof navigator.share === "function") {
    shareBtn.hidden = false;
    shareBtn.addEventListener("click", function () { finish(); share(); });
  }
  stage.addEventListener("click", finish);
  dialog.addEventListener("keydown", function (e) { if (e.key !== "Tab" && e.key !== "Shift") finish(); });
  dialog.addEventListener("close", stopBuild);
  /* a click on the backdrop (the dialog element itself, outside its frame) closes it */
  dialog.addEventListener("click", function (e) { if (e.target === dialog) close(); });
  document.querySelectorAll("[data-poster-format]").forEach(function (b) {
    b.addEventListener("click", function () { state.format = b.dataset.posterFormat; syncToggles(); build(); });
  });
  document.querySelectorAll("[data-poster-theme]").forEach(function (b) {
    b.addEventListener("click", function () { state.theme = b.dataset.posterTheme; syncToggles(); build(); });
  });

  /* for a quick check from the browser console and for the screenshot script */
  window.AgentArena = window.AgentArena || {};
  window.AgentArena.drawPoster = drawPoster;
  window.AgentArena.buildPoster = buildPoster;
})();
