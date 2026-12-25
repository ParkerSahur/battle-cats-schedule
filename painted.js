/* Motion for the "Painted Cats" background style: cursor parallax, the cat's eyes and the
 * floating embers. Decoration only, and it does nothing while another style is chosen. */
"use strict";
(() => {
  const root = document.documentElement;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const scene = document.querySelector(".painted");
  const layers = [...scene.querySelectorAll("[data-depth]")];
  const pupils = [...scene.querySelectorAll(".pupil")];
  const head = scene.querySelector(".head");
  const veil = scene.querySelector(".veil");
  const canvas = scene.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const aim = { x: 0, y: 0 }, now = { x: 0, y: 0 };
  let cursor = null;
  let width = 0, height = 0, embers = [], spark = null, sparkColor = "", checked = 0, frame = 0, last = 0, depth = 0;

  /** A soft glowing dot in the accent color, drawn once and copied for every ember. */
  function makeSpark(color) {
    const dot = document.createElement("canvas");
    dot.width = dot.height = 32;
    const paint = dot.getContext("2d");
    const glow = paint.createRadialGradient(16, 16, 0, 16, 16, 16);
    glow.addColorStop(0, "#fff4d6");
    glow.addColorStop(0.18, color);
    glow.addColorStop(1, "transparent");
    paint.fillStyle = glow;
    paint.fillRect(0, 0, 32, 32);
    return dot;
  }

  const newEmber = (anywhere) => ({
    x: Math.random() * width, y: anywhere ? Math.random() * height : height + 20,
    size: 3 + Math.random() ** 3 * 15, rise: 14 + Math.random() * 38, sway: Math.random() * 6.3, speed: 0.4 + Math.random(),
  });

  function resize() {
    const scale = Math.min(devicePixelRatio || 1, 1.5);
    width = innerWidth;
    height = innerHeight;
    canvas.width = width * scale;
    canvas.height = height * scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const wanted = Math.round(Math.min(70, 18 + width / 28));
    embers = Array.from({ length: wanted }, (_, i) => embers[i] || newEmber(true));
  }

  const clamp = (v) => Math.max(-1, Math.min(1, v));

  function draw(time) {
    frame = requestAnimationFrame(draw);
    const dt = Math.min(0.05, (time - last) / 1000);
    last = time;
    if (!spark || time - checked > 1000) { // follow the color customizer
      checked = time;
      const color = getComputedStyle(root).getPropertyValue("--accent").trim();
      if (color !== sparkColor) spark = makeSpark(sparkColor = color);
    }
    now.x += (aim.x - now.x) * Math.min(1, dt * 4);
    now.y += (aim.y - now.y) * Math.min(1, dt * 4);
    // Scrolling moves you into the painting: near layers grow more, and the big cat rises.
    depth += (Math.min(1, scrollY / 1400) - depth) * Math.min(1, dt * 6);
    for (const layer of layers) {
      const d = layer.dataset.depth;
      const rise = layer === head ? depth * -110 : 0;
      layer.style.transform = `translate3d(${(-now.x * d * 0.5).toFixed(2)}px, ${(rise - now.y * d * 0.22).toFixed(2)}px, 0) scale(${(1 + depth * d * 0.004).toFixed(4)})`;
    }
    const box = head.getBoundingClientRect();
    if (cursor) {
      const x = clamp((cursor.x - box.left - box.width / 2) / (width / 2) * 1.4) * 40;
      const y = clamp((cursor.y - box.top - box.height * 0.38) / (height / 2) * 1.4) * 14;
      for (const pupil of pupils) { // the right eye is mirrored, so its x is too
        pupil.setAttribute("transform", `translate(${("flip" in pupil.dataset ? -x : x).toFixed(1)} ${y.toFixed(1)})`);
      }
    }
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = "lighter";
    for (const e of embers) {
      e.sway += dt * e.speed;
      e.x += (Math.sin(e.sway) * 16 + 7) * dt;
      e.y -= e.rise * dt;
      if (e.y < -20 || e.x > width + 40) Object.assign(e, newEmber(false));
      ctx.globalAlpha = Math.max(0, Math.min(1, e.y / (height * 0.3) + 0.15)) * (0.5 + 0.4 * Math.sin(e.sway * 3.1));
      ctx.drawImage(spark, e.x - e.size / 2, e.y - e.size / 2, e.size, e.size);
    }
    ctx.globalAlpha = 1;
  }

  /** Calm the painting a little once you scroll into the lists. */
  const dim = () => { veil.style.opacity = Math.min(1, scrollY / 600) * 0.34; };

  /** Run only when this style is chosen, the tab is showing and motion is welcome. */
  function start() {
    cancelAnimationFrame(frame);
    if (still.matches) for (const layer of layers) layer.style.transform = "";
    if (root.dataset.backdrop !== "painted" || still.matches || document.hidden) return ctx.clearRect(0, 0, width, height);
    resize();
    last = performance.now();
    frame = requestAnimationFrame(draw);
  }

  new MutationObserver(start).observe(root, { attributeFilter: ["data-backdrop"] });
  addEventListener("scroll", dim, { passive: true });
  addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    cursor = { x: e.clientX, y: e.clientY };
    aim.x = e.clientX / innerWidth * 2 - 1;
    aim.y = e.clientY / innerHeight * 2 - 1;
  }, { passive: true });
  addEventListener("resize", () => { if (root.dataset.backdrop === "painted") resize(); });
  document.addEventListener("visibilitychange", start);
  still.addEventListener("change", start);
  dim();
  start();
})();
