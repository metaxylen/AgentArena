"use strict";
(function () {
  var params = new URLSearchParams(location.search);
  var printing = params.has("print");
  var root = document.documentElement;
  var stage = document.getElementById("stage");
  var slides = Array.prototype.slice.call(stage.querySelectorAll(".slide"));
  var bar = document.getElementById("bar");
  var wipe = document.getElementById("wipe");
  var drawer = document.getElementById("drawer");
  var help = document.getElementById("help");
  var current = -1;
  var started = null;
  var slideStarted = Date.now();
  var presenter = null;
  var reduced = printing || params.has("still") || matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Slides that open a new part of the talk get the four-lane wipe.
  var SECTION_STARTS = [1, 3, 4, 7, 11, 13, 15];

  function fmt(value, decimals) {
    return value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }

  function count(slide) {
    slide.querySelectorAll("[data-count]").forEach(function (node) {
      var end = Number(node.dataset.count);
      var decimals = Number(node.dataset.decimals || 0);
      if (reduced) { node.textContent = fmt(end, decimals); return; }
      var t0 = null;
      node.textContent = fmt(0, decimals);
      requestAnimationFrame(function step(now) {
        if (t0 === null) t0 = now + 450;
        var k = Math.min(Math.max((now - t0) / 1100, 0), 1);
        node.textContent = fmt(end * (1 - Math.pow(1 - k, 3)), decimals);
        if (k < 1 && slide.classList.contains("on")) requestAnimationFrame(step);
        else node.textContent = fmt(end, decimals);
      });
    });
  }

  function placePins() {
    stage.querySelectorAll(".shot").forEach(function (figure) {
      var shot = window.SHOTS[figure.dataset.shot];
      figure.querySelector("img").style.aspectRatio = shot.w + " / " + shot.h;
      figure.querySelectorAll(".pin").forEach(function (pin) {
        var box = shot.marks[pin.dataset.mark];
        var at = pin.dataset.at;
        var x = at === "l" ? box[0] : box[0] + box[2];
        var y = at === "te" ? 0 : at === "tr" ? box[1] : at === "br" ? 100 : box[1] + Math.min(box[3], 100 - box[1]) / 2;
        pin.style.left = Math.min(Math.max(x, 0), 100) + "%";
        pin.style.top = y + "%";
      });
    });
  }

  function drawElo() {
    var chart = document.getElementById("eloChart");
    var min = 1240, max = 1740;
    function pos(v) { return 290 + (v - min) / (max - min) * 700; }
    chart.querySelectorAll("div").forEach(function (row) {
      var lo = pos(Number(row.dataset.lo)), hi = pos(Number(row.dataset.hi));
      var range = document.createElement("i");
      range.style.left = lo + "px";
      range.style.width = (hi - lo) + "px";
      var dot = document.createElement("b");
      dot.style.left = pos(Number(row.dataset.e)) + "px";
      var label = document.createElement("em");
      label.textContent = fmt(Number(row.dataset.e), 0);
      row.append(range, dot, label);
    });
  }

  function notesOf(i) {
    var t = slides[i].querySelector("template.notes");
    return { text: t.content.textContent.trim(), time: Number(t.dataset.time), who: t.dataset.who };
  }

  function titleOf(i) {
    var h = slides[i].querySelector("h1, h2");
    return h.textContent.trim();
  }

  function clock(seconds) {
    var s = Math.max(0, Math.round(seconds));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }

  function planned(i) {
    var sum = 0;
    for (var k = 0; k < i; k++) sum += notesOf(k).time;
    return sum;
  }

  function line(doc, tag, text, style) {
    var node = doc.createElement(tag);
    node.textContent = text;
    if (style) node.style.cssText = style;
    return node;
  }

  function renderNotes() {
    var n = notesOf(current);
    if (!drawer.hidden) drawer.textContent = n.who + ", " + n.time + " s. " + n.text;
    if (!presenter || presenter.closed) return;
    var doc = presenter.document;
    var total = started ? (Date.now() - started) / 1000 : 0;
    var onSlide = (Date.now() - slideStarted) / 1000;
    doc.body.textContent = "";
    doc.body.append(
      line(doc, "p", "Slide " + (current + 1) + " of " + slides.length + "  |  " + n.who, "color:#c3bee6"),
      line(doc, "h1", titleOf(current), "font-size:30px"),
      line(doc, "p", "This slide " + clock(onSlide) + " of " + clock(n.time), "font-size:40px;font-weight:700;color:" + (n.time && onSlide > n.time ? "#ff6b78" : "#a78bfa")),
      line(doc, "p", "Talk " + clock(total) + ", plan at end of this slide " + clock(planned(current + 1)), "font-size:20px"),
      line(doc, "p", n.text, "font-size:24px;line-height:1.5"),
      line(doc, "p", current + 1 < slides.length ? "Next: " + titleOf(current + 1) : "Last slide", "color:#c3bee6")
    );
  }

  function openPresenter() {
    presenter = window.open("", "aa-presenter", "width=640,height=720");
    if (!presenter) { drawer.hidden = false; renderNotes(); return; }
    presenter.document.title = "Presenter notes";
    presenter.document.body.style.cssText = "background:#0d0a20;color:#f6f4ff;font-family:system-ui,sans-serif;padding:24px";
    presenter.document.onkeydown = onKey;
    renderNotes();
  }

  function show(i) {
    i = Math.min(Math.max(i, 0), slides.length - 1);
    if (i === current) return;
    var forward = i > current;
    var first = current === -1;
    function swap() {
      slides.forEach(function (slide, k) {
        slide.classList.toggle("on", k === i);
        slide.classList.toggle("gone", k < i);
        slide.setAttribute("aria-hidden", String(k !== i));
      });
      count(slides[i]);
    }
    current = i;
    slideStarted = Date.now();
    if (!started && i > 0) started = Date.now();
    clearTimeout(show.pending);
    wipe.classList.remove("go");
    if (!reduced && !first && forward && SECTION_STARTS.indexOf(i) !== -1) {
      void wipe.offsetWidth;
      wipe.classList.add("go");
      show.pending = setTimeout(swap, 520);
    } else {
      swap();
    }
    bar.style.width = ((i + 1) / slides.length * 100) + "%";
    history.replaceState(null, "", "#" + (i + 1));
    renderNotes();
  }

  function fit() {
    if (printing) return;
    var k = Math.min(innerWidth / 1920, innerHeight / 1080);
    stage.style.transform = "scale(" + k + ") translate(-50%, -50%)";
  }

  function setReduced(value) {
    reduced = value;
    root.classList.toggle("reduced", reduced);
    if (current >= 0) count(slides[current]);
  }

  function fullScreen() {
    var change = document.fullscreenElement ? document.exitFullscreen()
      : root.requestFullscreen && root.requestFullscreen();
    if (change) change.catch(function () {}); // the browser may refuse; the deck fits the window anyway
  }

  function onKey(event) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    var k = event.key;
    if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].indexOf(k) !== -1) show(current + 1);
    else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].indexOf(k) !== -1) show(current - 1);
    else if (k === "Home") { started = null; show(0); }
    else if (k === "End") show(slides.length - 1);
    else if (k === "f" || k === "F") fullScreen();
    else if (k === "n" || k === "N") openPresenter();
    else if (k === "s" || k === "S") { drawer.hidden = !drawer.hidden; renderNotes(); }
    else if (k === "r" || k === "R") setReduced(!reduced);
    else if (k === "b" || k === "B" || k === ".") document.body.classList.toggle("black");
    else if (k === "?" || k === "h") help.hidden = !help.hidden;
    else if (k === "Escape") { help.hidden = true; drawer.hidden = true; document.body.classList.remove("black"); }
    else return;
    event.preventDefault();
  }

  placePins();
  drawElo();
  root.classList.toggle("reduced", reduced);

  if (printing) {
    document.body.classList.add("print");
    slides.forEach(function (slide) { slide.classList.add("on"); current = 0; count(slide); });
    return;
  }

  var idle;
  addEventListener("mousemove", function () {
    document.body.classList.remove("idle");
    clearTimeout(idle);
    idle = setTimeout(function () { document.body.classList.add("idle"); }, 2000);
  });
  addEventListener("keydown", onKey);
  addEventListener("resize", fit);
  addEventListener("click", function (event) { show(current + (event.clientX < innerWidth * 0.2 ? -1 : 1)); });
  addEventListener("hashchange", function () { show(Number(location.hash.slice(1)) - 1 || 0); });
  setInterval(renderNotes, 1000);
  fit();
  show(Number(location.hash.slice(1)) - 1 || 0);
})();
