/* Results share card (T-419).
   After the vote reveals the names, battle.js fires "aa:battle-result" with the task, each
   lane's real name and final score, and the judge's winner. This file then shows two buttons:
   "Download result card" draws a 1200 x 630 PNG on a <canvas> in the page's own colours (so it
   follows dark mode) and "Copy link" copies the battle URL. Before the vote the buttons stay
   hidden, which keeps blind voting honest. "aa:battle-reset" (Replay) hides them again. */
(function () {
  "use strict";

  var panel = document.getElementById("sharePanel");
  if (!panel) return;
  var downloadBtn = document.getElementById("shareDownloadBtn");
  var copyBtn = document.getElementById("shareCopyBtn");
  var W = 1200;
  var H = 630;
  var result = null;

  function cssVar(name, fallback) {
    var value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
  }

  function colors() {
    return {
      bg: cssVar("--bg", "#F6F7F9"),
      surface: cssVar("--surface", "#FFFFFF"),
      ink: cssVar("--ink", "#14171F"),
      muted: cssVar("--muted", "#5B6270"),
      border: cssVar("--border", "#E3E6EB"),
      accent: cssVar("--accent", "#2358E6"),
      gold: cssVar("--lane-c", "#9A6700"),
      lanes: {
        A: cssVar("--lane-a", "#2F6BFF"),
        B: cssVar("--lane-b", "#F26B1D"),
        C: cssVar("--lane-c", "#9A6700"),
        D: cssVar("--lane-d", "#D1346B")
      }
    };
  }

  function font(weight, size) {
    var family = cssVar("--font-sans", "Arial, sans-serif");
    return weight + " " + size + "px " + family;
  }

  /* Splits `text` into at most `maxLines` lines no wider than `width`; the last one ends with
     an ellipsis when the text did not fit. */
  function wrap(ctx, text, width, maxLines) {
    var words = String(text).split(/\s+/);
    var lines = [];
    var line = "";
    words.forEach(function (word) {
      var next = line ? line + " " + word : word;
      if (!line || ctx.measureText(next).width <= width) {
        line = next;
      } else {
        lines.push(line);
        line = word;
      }
    });
    if (line) lines.push(line);
    if (lines.length <= maxLines) return lines;
    lines = lines.slice(0, maxLines);
    var last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(last + "…").width > width) last = last.slice(0, -1);
    lines[maxLines - 1] = last.replace(/\s+$/, "") + "…";
    return lines;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function crown(ctx, x, y, size, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y + size);
    ctx.lineTo(x, y + size * 0.3);
    ctx.lineTo(x + size * 0.28, y + size * 0.6);
    ctx.lineTo(x + size * 0.5, y);
    ctx.lineTo(x + size * 0.72, y + size * 0.6);
    ctx.lineTo(x + size, y + size * 0.3);
    ctx.lineTo(x + size, y + size);
    ctx.closePath();
    ctx.fill();
  }

  function categoryName(category) {
    return String(category || "").replace(/_/g, " ").replace(/\b\w/g, function (c) {
      return c.toUpperCase();
    });
  }

  function draw(canvas) {
    var c = colors();
    var ctx = canvas.getContext("2d");
    canvas.width = W;
    canvas.height = H;

    ctx.fillStyle = c.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = c.surface;
    roundRect(ctx, 32, 32, W - 64, H - 64, 20);
    ctx.fill();
    ctx.strokeStyle = c.border;
    ctx.lineWidth = 2;
    ctx.stroke();

    var left = 80;
    var right = W - 80;
    ctx.textBaseline = "top";

    /* category and the AgentArena mark */
    ctx.fillStyle = c.accent;
    ctx.font = font(700, 22);
    ctx.fillText(categoryName(result.task.category).toUpperCase(), left, 72);
    ctx.textAlign = "right";
    ctx.fillStyle = c.ink;
    ctx.font = font(800, 26);
    ctx.fillText("AgentArena", right, 70);
    ctx.textAlign = "left";

    /* task title, two lines at most */
    ctx.fillStyle = c.ink;
    ctx.font = font(800, 46);
    var titleLines = wrap(ctx, result.task.title, right - left, 2);
    titleLines.forEach(function (line, i) {
      ctx.fillText(line, left, 112 + i * 56);
    });

    /* one row per agent: name, score bar, score, crown on the winner */
    var rows = result.rows;
    var top = 250;
    var rowH = Math.min(78, (H - 64 - 60 - top) / rows.length);
    var barLeft = left + 330;
    var barRight = right - 120;
    rows.forEach(function (row, i) {
      var y = top + i * rowH;
      var mid = y + rowH / 2;
      var isWinner = row.label === result.winnerLabel;
      var laneColor = c.lanes[row.label] || c.accent;

      ctx.fillStyle = laneColor;
      ctx.beginPath();
      ctx.arc(left + 9, mid, 9, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = c.ink;
      ctx.font = font(isWinner ? 800 : 600, 28);
      ctx.textBaseline = "middle";
      var name = row.name || "Agent " + row.label;
      var nameWidth = barLeft - (left + 32) - (isWinner ? 50 : 16);
      while (name.length > 1 && ctx.measureText(name).width > nameWidth) name = name.slice(0, -2) + "…";
      ctx.fillText(name, left + 32, mid);
      if (isWinner) crown(ctx, left + 40 + ctx.measureText(name).width, mid - 14, 28, c.gold);

      var score = Math.max(0, Math.min(100, Number(row.score) || 0));
      ctx.fillStyle = c.border;
      roundRect(ctx, barLeft, mid - 12, barRight - barLeft, 24, 12);
      ctx.fill();
      if (score > 0) {
        ctx.fillStyle = laneColor;
        roundRect(ctx, barLeft, mid - 12, Math.max(24, (barRight - barLeft) * score / 100), 24, 12);
        ctx.fill();
      }
      ctx.fillStyle = c.ink;
      ctx.font = font(700, 28);
      ctx.textAlign = "right";
      ctx.fillText(score.toFixed(1), right, mid);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
    });

    /* footer */
    ctx.fillStyle = c.muted;
    ctx.font = font(500, 20);
    var winner = rows.filter(function (r) { return r.label === result.winnerLabel; })[0];
    var verdict = winner ? "Judge's pick: " + (winner.name || "Agent " + winner.label) : "Judge: no clear winner";
    ctx.fillText(verdict + "  ·  Battle #" + result.battleId, left, H - 64 - 36);
  }

  function download() {
    if (!result) return;
    var canvas = document.createElement("canvas");
    draw(canvas);
    canvas.toBlob(function (blob) {
      if (!blob) {
        window.AgentArena.showToast("Could not make the card in this browser.", "danger");
        return;
      }
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "agentarena-battle-" + result.battleId + ".png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }, "image/png");
  }

  function copyLink() {
    var url = window.location.href;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () {
        window.AgentArena.showToast("Link copied.", "success");
      }, function () {
        window.prompt("Copy this link:", url);
      });
    } else {
      window.prompt("Copy this link:", url);
    }
  }

  document.addEventListener("aa:battle-result", function (e) {
    result = e.detail;
    panel.hidden = false;
  });

  document.addEventListener("aa:battle-reset", function () {
    result = null;
    panel.hidden = true;
  });

  downloadBtn.addEventListener("click", download);
  copyBtn.addEventListener("click", copyLink);

  /* exposed for a quick check from the browser console */
  window.AgentArena = window.AgentArena || {};
  window.AgentArena.drawShareCard = function (canvas, detail) {
    result = detail;
    draw(canvas);
  };
})();
