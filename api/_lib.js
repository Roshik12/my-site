/* Shared helpers for the token system (files starting with "_" are not public endpoints). */
const admin = require('firebase-admin');

function app() {
  if (!admin.apps.length) {
    // secret key lives only in Vercel env vars, never in the repo
    admin.initializeApp({
      credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)),
      databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://share-roshik-com-np-default-rtdb.asia-southeast1.firebasedatabase.app'
    });
  }
  return admin;
}

// the network key comes from the request itself, so a browser can't claim someone else's network
function netKey(req) {
  let ip = String(req.headers['x-real-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress || '').trim();
  const m = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (m) ip = m[1];
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip.replace(/\./g, '_');
  if (/^[0-9a-f:]+$/i.test(ip) && ip.includes(':')) { // IPv6: keep the /64 network prefix
    const [h, t = ''] = ip.split('::'), a = h ? h.split(':') : [], b = t ? t.split(':') : [];
    const full = [...a, ...(ip.includes('::') ? Array(Math.max(0, 8 - a.length - b.length)).fill('0') : []), ...b].map(g => (g || '0').toLowerCase());
    if (full.length >= 4) return 'v6-' + full.slice(0, 4).join('-');
  }
  return '';
}

// only your own site may call these endpoints from a browser
const sameOrigin = req => { const o = req.headers.origin; return !o || /^https:\/\/((www\.)?roshik\.com\.np|my-site[\w-]*\.vercel\.app)$/.test(o); };

// small in-memory limiter (best effort: serverless instances don't share memory)
const hits = new Map();
function limit(key, max, ms) {
  const now = Date.now(), a = (hits.get(key) || []).filter(t => now - t < ms);
  if (a.length >= max) return false;
  a.push(now); hits.set(key, a);
  if (hits.size > 5000) hits.clear();
  return true;
}

module.exports = { app, netKey, sameOrigin, limit };
