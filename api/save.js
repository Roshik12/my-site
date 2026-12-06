/* POST /api/save  { scope: 'net'|'code', text, by }  + Authorization: Bearer <Firebase ID token>
   The only way to change a note. Empty text deletes it. The server sets the timestamp. */
const { app, sameOrigin, limit, configProblem } = require('./_lib');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST' || !sameOrigin(req)) return res.status(403).json({ error: 'forbidden' });
  const cp = configProblem(); if (cp) return res.status(500).json({ error: cp });
  const h = req.headers.authorization || '';
  let claims;
  try { claims = await app().auth().verifyIdToken(h.startsWith('Bearer ') ? h.slice(7) : ''); }
  catch (_) { return res.status(401).json({ error: 'bad token' }); }

  const { scope, text, by } = req.body || {};
  const key = scope === 'code' ? (claims.code ? 'c_' + claims.code : '') : claims.net; // taken from the token, never from the browser
  if (!key) return res.status(400).json({ error: 'no note for this session' });
  if (!limit('w:' + claims.uid, 60, 10000)) return res.status(429).json({ error: 'slow down' });
  if (typeof text !== 'string' || text.length > 100000) return res.status(400).json({ error: 'text too long' });

  try {
    const ref = app().database().ref('saves/' + key);
    if (text === '') await ref.remove();
    else await ref.set({ text, timestamp: app().database.ServerValue.TIMESTAMP, by: String(by || '').slice(0, 40) });
    res.status(200).json({ ok: true });
  } catch (e) { console.error('save error', e.message); res.status(500).json({ error: 'server: ' + String(e.message).slice(0, 140) }); }
};
