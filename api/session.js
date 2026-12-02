/* POST /api/session  { captcha, code?, cid }  ->  { token, net }
   Checks the captcha, works out your network from the request, and mints a Firebase token that can
   only read YOUR network's note (and your sync code's note). */
const { app, netKey, sameOrigin, limit, configProblem } = require('./_lib');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST' || !sameOrigin(req)) return res.status(403).json({ error: 'forbidden' });
  const cp = configProblem(); if (cp) return res.status(500).json({ error: cp });
  const { captcha, code, cid } = req.body || {};
  const net0 = netKey(req);
  if (!limit('s:' + net0, 20, 60000)) return res.status(429).json({ error: 'slow down' });

  const secret = process.env.RECAPTCHA_SECRET; // if unset, captcha is skipped (set it to turn captcha on)
  if (secret) {
    try {
      const r = await fetch('https://www.google.com/recaptcha/api/siteverify', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ secret, response: String(captcha || '') })
      });
      const v = await r.json();
      if (!v.success || (v.score !== undefined && v.score < 0.4)) return res.status(403).json({ error: 'captcha' });
    } catch (_) { return res.status(503).json({ error: 'captcha unavailable' }); }
  }

  const id = /^[A-Za-z0-9_]{8,40}$/.test(String(cid || '')) ? String(cid) : 'x' + Math.random().toString(36).slice(2, 12);
  const c = /^[A-Z0-9]{6,32}$/.test(String(code || '')) ? String(code) : '';
  const net = net0 || 'dev_' + id;
  try {
    const token = await app().auth().createCustomToken('d_' + id, { net, code: c });
    res.status(200).json({ token, net });
  } catch (e) { console.error('session error', e.message); res.status(500).json({ error: 'server: ' + String(e.message).slice(0, 140) }); }
};
