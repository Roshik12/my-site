/* Call effects: neon air-drawing + hookah smoke, driven by hand/face tracking.
   The result is composited onto your camera and sent to everyone in the call.
   MediaPipe loads only when you first use it. */
(function () {
  const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/';
  const COLORS = ['#00f3ff', '#ff00e6', '#39ff14', '#fff01f', '#ff5e00', '#bc13fe', '#e2e8f0'], ERASE_R = 44;
  let color = COLORS[0], smokeColor = '#e2e8f0', size = 7, mode = 'DRAW', glow = .25, sw = [];
  let hands, face, vid, cv, cx, ink, ix, track, raf, ui, st, on = false, busy = false, tf = 0;
  const hv = { x: 0, y: 0 }; let hprev = null;
  let frames = 0, last = null, cur = null, buf = [], hand = null, mouth = null, charge = 0, smoke = [], rings = [], ringMode = false, lastRing = 0;
  const libs = {};

  const load = (name, file) => libs[name] || (libs[name] = new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = CDN + name + '/' + file; s.crossOrigin = 'anonymous';
    s.onload = ok; s.onerror = () => { delete libs[name]; no(new Error('Could not load ' + name)); };
    document.head.appendChild(s);
  }));
  // Safari freezes video/canvas elements that aren't in the page, so keep them in the DOM but invisible
  const park = el => { el.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none;z-index:-1'; document.body.appendChild(el); return el; };
  let lt = -1, lts = 0;
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(',');

  // index up = draw, open palm = erase, anything else = pause
  function gesture(l) {
    const d = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2, w = l[0];
    const up = (t, p) => d(l[t], w) > d(l[p], w) * 1.15;
    const f = [up(8, 6), up(12, 10), up(16, 14), up(20, 18)];
    if (f.filter(Boolean).length >= 4) return 'ERASE';
    return f[0] && !f[1] && !f[2] && !f[3] ? 'DRAW' : 'PAUSE';
  }

  function onHand(r) {
    frames++;
    const l = r.multiHandLandmarks && r.multiHandLandmarks[0];
    if (!l) { last = cur = hand = hprev = null; hv.x = hv.y = 0; buf = []; return say(false); }
    const W = cv.width, H = cv.height;
    const gx = (l[5].x * .45 + l[9].x * .35 + l[2].x * .2) * W, gy = (l[5].y * .45 + l[9].y * .35 + l[2].y * .2) * H;
    const ang = Math.atan2(gy - l[0].y * H, gx - l[0].x * W), L = H * .16;
    const now = performance.now();
    if (hprev) { const dt = Math.max(.016, (now - hprev.t) / 1000); hv.x += ((gx - hprev.x) / dt - hv.x) * .5; hv.y += ((gy - hprev.y) / dt - hv.y) * .5; }
    hprev = { x: gx, y: gy, t: now };
    hand = { gx, gy, ang, L, tx: gx + Math.cos(ang) * L, ty: gy + Math.sin(ang) * L };
    say(true);
    if (mode !== 'DRAW') return;
    buf.push(gesture(l)); if (buf.length > 4) buf.shift();
    const g = ['ERASE', 'DRAW', 'PAUSE'].sort((a, b) => buf.filter(v => v === b).length - buf.filter(v => v === a).length)[0];
    const p = g === 'ERASE' ? l[9] : l[8], x = p.x * W, y = p.y * H;
    const s = last ? { x: last.x + (x - last.x) * .5, y: last.y + (y - last.y) * .5 } : { x, y };
    cur = { x: s.x, y: s.y, g };
    if (g === 'DRAW') {
      ix.save(); ix.lineCap = ix.lineJoin = 'round'; ix.strokeStyle = color; ix.lineWidth = size;
      ix.shadowColor = color; ix.shadowBlur = size * 2.2;
      ix.beginPath(); ix.moveTo((last || s).x, (last || s).y); ix.lineTo(s.x, s.y); ix.stroke(); ix.restore();
      ix.save(); ix.strokeStyle = '#fff'; ix.lineWidth = Math.max(1.5, size * .34); ix.lineCap = 'round'; // white-hot core
      ix.beginPath(); ix.moveTo((last || s).x, (last || s).y); ix.lineTo(s.x, s.y); ix.stroke(); ix.restore();
      last = s;
    } else {
      last = null;
      if (g === 'ERASE') { ix.save(); ix.globalCompositeOperation = 'destination-out'; ix.beginPath(); ix.arc(s.x, s.y, ERASE_R, 0, 7); ix.fill(); ix.restore(); }
    }
  }

  function onFace(r) {
    const l = r.multiFaceLandmarks && r.multiFaceLandmarks[0];
    if (!l) { mouth = null; return; }
    const W = cv.width, H = cv.height, u = l[13], d = l[14];
    const fh = Math.hypot((l[152].x - l[10].x) * W, (l[152].y - l[10].y) * H) || 1;
    const op = Math.hypot((d.x - u.x) * W, (d.y - u.y) * H), wd = Math.hypot((l[291].x - l[61].x) * W, (l[291].y - l[61].y) * H) || 1;
    mouth = { x: (u.x + d.x) / 2 * W, y: (u.y + d.y) / 2 * H, open: op / fh, aspect: op / wd };
  }

  const sprites = {};
  function puffSprite(hex) {
    if (sprites[hex]) return sprites[hex];
    const S = 96, c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d'), col = rgb(hex);
    for (let i = 0; i < 14; i++) { // overlapping soft blobs = a wispy cloud
      const a = Math.random() * 6.28, d = Math.random() * S * .22, x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d, r = S * (.14 + Math.random() * .2);
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(${col},.22)`); gr.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    }
    return sprites[hex] = c;
  }

  // glass vase with water, brass stem, clay bowl and glowing coals (drawn at (x,y) = bottom centre)
  function vase(x, y, u, t, inh) {
    cx.save(); cx.translate(x, y); cx.scale(u, u);
    cx.beginPath(); cx.moveTo(-16, -92); cx.bezierCurveTo(-24, -62, -52, -42, -46, -8); cx.quadraticCurveTo(-42, 6, 0, 6); cx.quadraticCurveTo(42, 6, 46, -8); cx.bezierCurveTo(52, -42, 24, -62, 16, -92); cx.closePath();
    cx.fillStyle = 'rgba(15,23,42,.55)'; cx.fill();
    cx.save(); cx.clip(); cx.fillStyle = 'rgba(226,232,240,.4)'; cx.fillRect(-54, -42 + Math.sin(t * (inh ? 14 : 2.5)) * 2.5, 108, 60); cx.restore();
    cx.strokeStyle = 'rgba(255,255,255,.4)'; cx.lineWidth = 1.6; cx.stroke();
    cx.fillStyle = '#d97706'; cx.fillRect(-16, -106, 32, 16); cx.fillRect(-5, -190, 10, 86);
    cx.beginPath(); cx.ellipse(0, -190, 28, 6, 0, 0, 7); cx.fill();
    cx.beginPath(); cx.moveTo(-16, -212); cx.lineTo(-9, -190); cx.lineTo(9, -190); cx.lineTo(16, -212); cx.closePath(); cx.fillStyle = '#6b2f15'; cx.fill();
    cx.fillStyle = `rgb(${145 + glow * 110 | 0},${45 + glow * 105 | 0},25)`; cx.shadowColor = '#ff4500'; cx.shadowBlur = 8 + glow * 18;
    cx.fillRect(-11, -220, 9, 8); cx.fillRect(2, -221, 9, 9);
    cx.restore();
  }

  function hookah() {
    const W = cv.width, H = cv.height, u = H / 900, t = performance.now() * .001;
    const bx = W * .86, by = H * .95, px = bx - 18 * u, py = by - 98 * u; // vase position and hose port
    const near = hand && mouth && Math.hypot(hand.tx - mouth.x, hand.ty - mouth.y) < H * .11;
    if (near) { charge = Math.min(100, charge + 1.4); glow = Math.min(1, glow + .1); }
    else {
      glow = Math.max(.25, glow - .03);
      if (mouth && mouth.open > .03 && charge > 3) {
        if (ringMode || (mouth.aspect > .42 && mouth.open > .045)) { // short, round burst -> vortex ring
          const now = performance.now();
          if (now - lastRing > 300) { lastRing = now; rings.push({ x: mouth.x, y: mouth.y, vx: (Math.random() - .5) * .8 + hv.x / 600, vy: -1.7, r: 12, th0: 7, th: 7, life: 0, maxLife: 115, ph: Math.random() * 6.28 }); }
          charge -= 1.4;
        } else {
        for (let i = 0; i < 4; i++) smoke.push({ x: mouth.x + (Math.random() - .5) * 10, y: mouth.y + (Math.random() - .5) * 6, vx: (Math.random() - .5) * 2.2 + hv.x / 400, vy: -.6 - Math.random() * 1.6, r: 10 + Math.random() * 10, max: 70 + Math.random() * 60, life: 0, maxLife: 90 + Math.random() * 80, ph: Math.random() * 6.28, spin: (Math.random() - .5) * .03, rot: Math.random() * 6.28 });
        if (smoke.length > 240) smoke.splice(0, smoke.length - 240);
          charge -= 1.6;
        }
      } else charge = Math.max(0, charge - .05);
    }
    if (Math.random() < (near ? .35 : .06)) smoke.push({ x: bx + (Math.random() - .5) * 8 * u, y: by - 224 * u, vx: (Math.random() - .5) * .4, vy: -.9 - Math.random() * .6, r: 6, max: 26, life: 0, maxLife: 55, k: .4 }); // wisp off the coals
    vase(bx, by, u, t, near);
    cx.save(); cx.lineCap = 'round';
    const gr = H * .07, ex = hand ? hand.gx - Math.cos(hand.ang) * gr : bx - 70 * u, ey = hand ? hand.gy - Math.sin(hand.ang) * gr : by - 30 * u;
    cx.beginPath(); cx.moveTo(px, py); cx.quadraticCurveTo((px + ex) / 2, Math.max(py, ey) + H * .12, ex, ey); // hose sags between vase and pipe
    cx.strokeStyle = '#1e1b2e'; cx.lineWidth = Math.max(4, 12 * u * 1.6); cx.stroke();
    cx.strokeStyle = smokeColor; cx.globalAlpha = .4; cx.lineWidth = Math.max(2, 4 * u * 1.6); cx.setLineDash([9, 8]); cx.stroke(); cx.restore();
    if (hand) {
      cx.save(); cx.translate(hand.gx, hand.gy); cx.rotate(hand.ang); cx.lineWidth = 2;
      cx.fillStyle = '#7e22ce'; cx.strokeStyle = '#fbbf24'; cx.fillRect(-gr, -H * .014, gr + hand.L * .3, H * .028); cx.strokeRect(-gr, -H * .014, gr + hand.L * .3, H * .028);
      cx.fillStyle = '#d6b36a'; cx.fillRect(hand.L * .3, -H * .008, hand.L * .55, H * .016);
      cx.fillStyle = near ? smokeColor : '#f8fafc'; if (near) { cx.shadowColor = smokeColor; cx.shadowBlur = 16; }
      cx.fillRect(hand.L * .85, -H * .01, hand.L * .15, H * .02); cx.restore();
    }
    hv.x *= .97; hv.y *= .97;
    const spr = puffSprite(smokeColor), R = H * .22, sp = Math.hypot(hv.x, hv.y);
    smoke = smoke.filter(p => ++p.life < p.maxLife);
    smoke.forEach(p => {
      const k = p.life / p.maxLife, ph = p.ph || 0;
      p.vx += Math.sin(p.y * .012 + t * 1.7 + ph) * .06 + (Math.random() - .5) * .03; // turbulence
      p.vy += Math.cos(p.x * .012 - t * 1.3 + ph) * .03 - .03 * (1 - k * .8);         // warm smoke rises, then cools and hangs
      if (hand) { // a moving hand drags the air along and swirls it around the hand
        const dx = p.x - hand.gx, dy = p.y - hand.gy, d = Math.hypot(dx, dy) || 1;
        if (d < R && sp > 5) {
          const f = (1 - d / R) ** 2, nx = -hv.y / sp, ny = hv.x / sp, side = (dx * nx + dy * ny) > 0 ? 1 : -1;
          p.vx += hv.x / 60 * .35 * f + nx * side * sp / 60 * .08 * f;
          p.vy += hv.y / 60 * .35 * f + ny * side * sp / 60 * .08 * f;
        }
      }
      p.vx *= .985; p.vy *= .985;                                                     // air drag
      p.x += p.vx; p.y += p.vy; p.rot = (p.rot || 0) + (p.spin || .01);
      const r = (p.r + (p.max - p.r) * Math.pow(k, .5)) * (p.k ? u * 1.4 : 1);        // fast mixing with room air at first, then slower
      const a = (p.k || 1) * .6 * Math.min(1, k * 6) * Math.pow(1 - k, 1.4); // dense white near the mouth, lingering droplets
      cx.save(); cx.globalAlpha = a; cx.translate(p.x, p.y); cx.rotate(p.rot); cx.drawImage(spr, -r, -r, r * 2, r * 2); cx.restore();
    });
    drawRings(u);
  }

  function drawRings(u) {
    const c = rgb(smokeColor), R = cv.height * .22, sp = Math.hypot(hv.x, hv.y);
    rings = rings.filter(g => ++g.life < g.maxLife);
    rings.forEach(g => {
      const k = g.life / g.maxLife;
      if (hand) {
        const dx = g.x - hand.gx, dy = g.y - hand.gy, d = Math.hypot(dx, dy) || 1;
        if (d < R && sp > 5) { const f = (1 - d / R) ** 2; g.vx += hv.x / 60 * .3 * f; g.vy += hv.y / 60 * .3 * f; }
      }
      g.vx *= .985; g.vy *= .985;
      g.x += g.vx + Math.sin(g.life * .06 + g.ph) * .5; g.y += g.vy;
      g.r += 1.1 * (1 - k * .6); g.th = g.th0 + k * 14;                      // ring grows, slows and thickens as it dissolves
      if (g.life % 3 === 0) { const a = Math.random() * 6.28; smoke.push({ x: g.x + Math.cos(a) * g.r, y: g.y + Math.sin(a) * g.r * .72, vx: g.vx * .3, vy: g.vy * .3, r: 5, max: 22, life: 0, maxLife: 45, k: .5, ph: Math.random() * 6.28 }); }
      cx.save(); cx.translate(g.x, g.y); cx.scale(1, .72); cx.beginPath(); cx.arc(0, 0, g.r, 0, 7);
      cx.strokeStyle = `rgba(${c},${.75 * Math.pow(1 - k, 1.3)})`; cx.lineWidth = g.th * Math.max(.6, u * 1.3); cx.shadowColor = `rgba(${c},.8)`; cx.shadowBlur = 14; cx.stroke(); cx.restore();
    });
  }

  function say(h) { if (st) st.textContent = (h ? 'Hand ✓' + (mode === 'HOOKAH' ? ' · puff ' + Math.round(charge) + '%' : '') : 'Show your hand to the camera') + ' · AI ' + frames; }

  function tick() {
    if (!on) return;
    try {
      cx.drawImage(vid, 0, 0, cv.width, cv.height);
      if (vid.currentTime !== lt) { lt = vid.currentTime; lts = performance.now(); }
      else if (performance.now() - lts > 2500 && st) st.textContent = 'Camera feed stalled - try Chrome';
      if (mode === 'DRAW') {
        cx.drawImage(ink, 0, 0);
        if (cur) { cx.beginPath(); cx.arc(cur.x, cur.y, cur.g === 'ERASE' ? ERASE_R : size + 4, 0, 7); cx.strokeStyle = cur.g === 'ERASE' ? '#fb7185' : cur.g === 'DRAW' ? color : '#fbbf24'; cx.lineWidth = 2; cx.stroke(); }
      } else hookah();
      if (!busy) {
        busy = true;
        (async () => {
          try { await hands.send({ image: vid }); if (mode === 'HOOKAH' && face && (tf++ & 1) === 0) await face.send({ image: vid }); }
          catch (e) { if (st) st.textContent = 'Tracking error: ' + (e.message || e); }
          busy = false;
        })();
      }
    } catch (e) { if (st) st.textContent = 'Effect error: ' + e.message; }
    raf = requestAnimationFrame(tick);
  }

  const fire = v => window.dispatchEvent(new CustomEvent('callfx', { detail: v }));
  function hl() { sw.forEach(b => { b.style.borderColor = b.dataset.c === (mode === 'HOOKAH' ? smokeColor : color) ? '#fff' : '#fff3'; }); if (ui) ui.querySelectorAll('[data-mode]').forEach(b => { b.style.background = b.dataset.mode === (on ? mode : 'OFF') ? 'rgba(255,255,255,.38)' : 'rgba(255,255,255,.1)'; }); }

  const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(msg)), ms))]);

  async function ensureFace() {
    if (face) return;
    await load('face_mesh', 'face_mesh.js');
    const f = new window.FaceMesh({ locateFile: x => CDN + 'face_mesh/' + x });
    f.setOptions({ maxNumFaces: 1, refineLandmarks: false, minDetectionConfidence: .55, minTrackingConfidence: .55 });
    f.onResults(onFace);
    await withTimeout(f.initialize(), 25000, 'Face tracking took too long to load');
    face = f;
  }

  async function setMode(m) {
    if (m === 'HOOKAH' && !face && on) {
      if (st) st.textContent = 'Loading face tracking…';
      videocall.setVideoTrack(videocall.cameraTrack()); // keep sending your normal camera while it loads
      try { await ensureFace(); } catch (e) { if (st) st.textContent = e.message; m = mode; }
      if (track) videocall.setVideoTrack(track);
    }
    mode = m; last = cur = null; buf = []; hl();
  }

  function panel() {
    if (ui) return ui;
    ui = document.createElement('div');
    ui.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:92px;z-index:2147483000;display:none;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;max-width:94vw;padding:8px 12px;border-radius:16px;background:rgba(15,15,25,.88);border:1px solid rgba(255,255,255,.18);color:#fff;font:12px system-ui,sans-serif';
    ui.style.display = 'none';
    document.addEventListener('securitypolicyviolation', e => { if (st && /jsdelivr|eval|blob|wasm/i.test(e.blockedURI + e.violatedDirective + e.sourceFile)) st.textContent = 'Blocked by site policy: ' + e.violatedDirective + ' <- ' + (e.blockedURI || 'eval'); });
    const mk = (t, fn, extra) => { const b = document.createElement('button'); b.textContent = t; b.onclick = fn; b.style.cssText = 'border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.1);color:#fff;border-radius:10px;padding:5px 9px;font:inherit;cursor:pointer'; Object.assign(b.dataset, extra || {}); return b; };
    sw = COLORS.map(c => { const b = document.createElement('button'); b.setAttribute('aria-label', 'Color ' + c); b.dataset.c = c; b.style.cssText = `width:22px;height:22px;padding:0;border-radius:50%;cursor:pointer;background:${c};border:2px solid #fff3`; b.onclick = () => { if (mode === 'HOOKAH') smokeColor = c; else color = c; hl(); }; return b; });
    const rg = document.createElement('input'); rg.type = 'range'; rg.min = 2; rg.max = 24; rg.value = size; rg.style.width = '70px'; rg.setAttribute('aria-label', 'Brush size'); rg.oninput = () => { size = +rg.value; };
    st = document.createElement('span'); st.style.opacity = '.8';
    ui.append(mk('Off', () => pick('OFF'), { mode: 'OFF' }), mk('✏️ Neon draw', () => pick('DRAW'), { mode: 'DRAW' }), mk('💨 Hookah', () => pick('HOOKAH'), { mode: 'HOOKAH' }), ...sw, rg, mk('⭕ Rings', function () { ringMode = !ringMode; this.style.background = ringMode ? 'rgba(255,255,255,.38)' : 'rgba(255,255,255,.1)'; }), mk('Clear', () => { ix && ix.clearRect(0, 0, ink.width, ink.height); smoke = []; rings = []; }), st);
    document.body.appendChild(ui); hl();
    return ui;
  }

  async function start(m) {
    if (on) return setMode(m);
    const cam = window.videocall && videocall.cameraTrack();
    if (!cam) throw new Error('Start a video call first');
    // Everything heavy loads BEFORE we touch your outgoing video, so the call never freezes while it loads
    if (st) st.textContent = 'Loading hand tracking…';
    await load('hands', 'hands.js');
    if (!hands) {
      const h = new window.Hands({ locateFile: f => CDN + 'hands/' + f });
      h.setOptions({ maxNumHands: 1, modelComplexity: 0, minDetectionConfidence: .6, minTrackingConfidence: .6 });
      h.onResults(onHand);
      await withTimeout(h.initialize(), 25000, 'Hand tracking took too long to load');
      hands = h;
    }
    if (m === 'HOOKAH') { if (st) st.textContent = 'Loading face tracking…'; await ensureFace(); }
    vid = document.createElement('video'); vid.muted = true; vid.playsInline = true; vid.autoplay = true; vid.setAttribute('playsinline', '');
    park(vid); vid.srcObject = new MediaStream([cam]); await vid.play();
    cv = document.createElement('canvas'); cv.width = vid.videoWidth || 1280; cv.height = vid.videoHeight || 720; park(cv);
    lt = -1; lts = performance.now();
    ink = document.createElement('canvas'); ink.width = cv.width; ink.height = cv.height;
    cx = cv.getContext('2d'); ix = ink.getContext('2d');
    frames = 0;
    await withTimeout(hands.send({ image: vid }), 15000, 'Hand tracking did not respond'); // test one frame first
    track = cv.captureStream(30).getVideoTracks()[0]; track.contentHint = 'motion';
    mode = m; on = true; last = cur = hand = mouth = null; buf = []; charge = 0; smoke = []; rings = [];
    hl(); say(false);
    cx.drawImage(vid, 0, 0, cv.width, cv.height);
    videocall.setVideoTrack(track);
    tick(); fire(true);
  }

  // silent=true when the whole call is ending (videocall handles its own tracks)
  function stop(silent) {
    if (!on && !track) return;
    on = false; cancelAnimationFrame(raf);
    if (ui && silent) ui.style.display = 'none';
    fire(false); hl();
    if (!silent && window.videocall) { const cam = videocall.cameraTrack(); if (cam) videocall.setVideoTrack(cam); }
    if (track) { track.stop(); track = null; }
    if (vid) { vid.srcObject = null; vid.remove && vid.remove(); vid = null; }
    if (cv && cv.remove) cv.remove();
  }

  // the sparkle button opens/closes the filter chooser immediately (nothing has to load first)
  function menu() { const p = panel(); const open = p.style.display === 'none'; p.style.display = open ? 'flex' : 'none'; return open; }
  async function pick(m) {
    try { if (m === 'OFF') stop(); else { if (st) st.textContent = 'Loading…'; await start(m); } }
    catch (e) { if (st) st.textContent = e.message || 'Effect unavailable'; }
    hl();
  }

  window.callfx = { menu, pick, reset: () => stop(true), isOn: () => on };
})();
