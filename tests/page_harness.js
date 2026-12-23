/* Runs a page script in Node on a small stand-in DOM, with every request held until a test
   answers it. That is what lets a test deliver an older answer after a newer one. */
"use strict";

class El {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.attrs = {}; this.dataset = {}; this.handlers = {};
    this._text = ""; this.className = ""; this.hidden = false; this.value = ""; this.title = "";
    this.style = { setProperty() {}, removeProperty() {} };
    const has = (c) => this.className.split(/\s+/).includes(c);
    this.classList = {
      add: (...c) => c.forEach((n) => { if (!has(n)) this.className += " " + n; }),
      remove: (...c) => { this.className = this.className.split(/\s+/).filter((n) => !c.includes(n)).join(" "); },
      contains: has,
      toggle: (c, on) => (on === undefined ? !has(c) : on) ? this.classList.add(c) : this.classList.remove(c),
    };
  }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
  set textContent(v) { this._text = String(v); this.children = []; }
  set innerHTML(v) { this.textContent = ""; }
  get firstChild() { return this.children[0] || null; }
  get options() { return this.children; }
  appendChild(c) { this.children.push(c); c.parentNode = this; return c; }
  removeChild(c) { this.children.splice(this.children.indexOf(c), 1); return c; }
  insertBefore(c) { this.children.unshift(c); c.parentNode = this; return c; }
  after() {}
  remove() { const list = this.parentNode && this.parentNode.children; if (list) list.splice(list.indexOf(this), 1); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this.handlers[type] = this.handlers[type] || []).push(fn); }
  fire(type) { (this.handlers[type] || []).forEach((fn) => fn({ target: this, preventDefault() {} })); }
  /* class selectors only (".x", "tag.x"), which is what the page scripts look rows up by */
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector) {
    const m = /^([a-z]*)\.([\w-]+)$/.exec(selector);
    return m ? this.all().filter((n) => (!m[1] || n.tagName === m[1]) && n.classList.contains(m[2])) : [];
  }
  replaceWith(other) {
    const list = this.parentNode.children;
    list[list.indexOf(this)] = other;
    other.parentNode = this.parentNode;
  }
  animate() { return {}; }
  closest() { return this._closest || (this._closest = new El("div")); }
  focus() {}
  contains() { return true; }
  scrollIntoView() {}
  all() { return this.children.reduce((out, c) => out.concat(c, c.all ? c.all() : []), []); }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/* `sources` are the scripts in page order; main.js and chips.js are the real ones, only
   `fetch` is replaced. `options.search` is the address's query string, `options.motion` turns
   the reduced-motion preference off. */
function page(sources, options = {}) {
  const ids = {};
  const ready = [];
  const requests = [];
  const byId = (id) => ids[id] || (ids[id] = new El("div"));
  const listeners = { document: {}, window: {} }; /* type -> handlers still attached */
  const listen = (on) => (type, fn) => { (on[type] = on[type] || []).push(fn); };
  const unlisten = (on) => (type, fn) => { on[type] = (on[type] || []).filter((f) => f !== fn); };
  const document = {
    getElementById: byId,
    createElement: (t) => new El(t),
    createElementNS: (ns, t) => new El(t),
    createTextNode: (t) => { const n = new El("#text"); n.textContent = t; return n; },
    documentElement: new El("html"),
    body: new El("body"),
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener: (type, fn) => {
      if (type === "DOMContentLoaded") ready.push(fn);
      else listen(listeners.document)(type, fn);
    },
    removeEventListener: unlisten(listeners.document),
  };
  function fetch(url, init) {
    const signal = init && init.signal;
    return new Promise((resolve, reject) => {
      if (signal) signal.addEventListener("abort", () => reject(new Error("aborted")));
      requests.push({
      url,
      signal,
      reply: (body, status) => resolve({
        ok: !status || status < 400,
        status: status || 200,
        json: () => Promise.resolve(body),
      }),
    });
    });
  }
  const address = { replaceState() {} };
  const window = {
    location: { search: options.search || "", pathname: "/", hash: "" },
    history: address,
    matchMedia: () => ({ matches: !options.motion, addEventListener() {} }),
    addEventListener: listen(listeners.window),
    removeEventListener: unlisten(listeners.window),
    setTimeout,
    innerWidth: 1440,
    innerHeight: 900,
  };
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const globals = {
    window, document, fetch, history: address, localStorage: storage, sessionStorage: storage,
    MutationObserver: class { observe() {} },
    requestAnimationFrame() {}, /* a frame never comes: the page stays at its first one */
    Option: function (text, value) {
      const o = new El("option"); o.textContent = text; o.value = value; return o;
    },
  };
  /* a page that runs on a clock gets one a test moves by hand */
  let time = 0;
  let timers = [];
  let nextTimer = 0;
  const later = (fn, ms, every) => {
    timers.push({ id: ++nextTimer, due: time + (ms || 0), fn, every });
    return nextTimer;
  };
  const clear = (id) => { timers = timers.filter((t) => t.id !== id); };
  if (options.clock) {
    Object.assign(globals, {
      setTimeout: (fn, ms) => later(fn, ms),
      setInterval: (fn, ms) => later(fn, ms, ms || 1),
      clearTimeout: clear,
      clearInterval: clear,
      performance: { now: () => time },
    });
    window.setTimeout = globals.setTimeout;
  }
  /* run every timer due in the next `ms`, letting promises settle between them */
  async function tick(ms) {
    const end = time + ms;
    for (;;) {
      await new Promise((resolve) => setImmediate(resolve));
      const next = timers.filter((t) => t.due <= end).sort((a, b) => a.due - b.due || a.id - b.id)[0];
      if (!next) break;
      time = next.due;
      if (next.every) next.due += next.every; else clear(next.id);
      next.fn();
    }
    time = end;
  }
  Object.assign(globals, options.globals);
  Object.entries(options.dataset || {}).forEach(([id, set]) => Object.assign(byId(id).dataset, set));
  sources.forEach((source) => {
    new Function(...Object.keys(globals), source)(...Object.values(globals));
  });
  ready.forEach((fn) => fn());
  const open = (part) => requests.filter((r) => !r.done && r.url.includes(part));
  return {
    window,
    byId,
    requests,
    listeners,
    tick,
    open,
    settle,
    /* answer held requests; `body` is a value or a function of the URL */
    async answer(hits, body, status) {
      hits.forEach((r) => {
        r.done = true;
        r.reply(typeof body === "function" ? body(r.url) : body, status);
      });
      await settle();
    },
    /* a click on the chip of the row `#id` whose `attr` is `value` */
    async chip(id, attr, value) {
      const button = new El("button");
      button.setAttribute(attr, value);
      button._closest = button;
      (byId(id).handlers.click || []).forEach((fn) => fn({ target: button }));
      await settle();
    },
  };
}

module.exports = { page, El };
