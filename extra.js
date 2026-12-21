const webpush = require('web-push');
module.exports = (app, db, auth) => {
  db.exec(`CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
  CREATE TABLE IF NOT EXISTS push(endpoint TEXT PRIMARY KEY, uid INT, sub TEXT, tz INT, lang TEXT, dl INT, md INT);
  CREATE TABLE IF NOT EXISTS sent(k TEXT PRIMARY KEY);`);
  let row = db.prepare("SELECT v FROM kv WHERE k='vapid'").get();
  if (!row) { row = { v: JSON.stringify(webpush.generateVAPIDKeys()) }; db.prepare("INSERT INTO kv VALUES('vapid',?)").run(row.v); }
  const keys = JSON.parse(row.v);
  webpush.setVapidDetails('mailto:admin@example.com', keys.publicKey, keys.privateKey);
  for (const f of ['features.js', 'sw.js', 'manifest.json']) app.get('/' + f, (q, s) => s.sendFile(__dirname + '/' + f));
  app.post('/api/schedule-photo', auth, async (q, s) => {
    const str = { type: 'string' };
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${process.env.AI_MODEL || 'gemini-3.8-flash'}:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [
            { inlineData: { mimeType: 'image/jpeg', data: String(q.body.image || '') } },
            { text: 'Это фото расписания занятий. Выпиши все занятия. День переведи на русский, время в формате HH:MM. Ничего не выдумывай. Если это не расписание, верни пустой список.' }
          ] }],
          generationConfig: { responseMimeType: 'application/json', responseJsonSchema: { type: 'array', items: { type: 'object', properties: {
            day: { type: 'string', enum: ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'] }, start: str, finish: str, subject: str
          }, required: ['day', 'start', 'finish', 'subject'] } } }
        })
      });
      const d = await r.json();
      if (d.error) return s.status(502).json({ error: d.error.message });
      s.json({ lessons: JSON.parse(d.candidates[0].content.parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('')) });
    } catch (x) { console.error(x); s.status(500).json({ error: 'Не удалось прочитать фото' }); }
  });
  app.get('/api/push/key', auth, (q, s) => s.json({ key: keys.publicKey }));
  app.post('/api/push', auth, (q, s) => {
    const { sub, tz, lang, dl, md } = q.body;
    if (!sub?.endpoint) return s.sendStatus(400);
    db.prepare('INSERT OR REPLACE INTO push VALUES(?,?,?,?,?,?,?)').run(sub.endpoint, q.uid, JSON.stringify(sub), tz | 0, lang || 'ru', dl ? 1 : 0, md ? 1 : 0);
    s.json({ ok: 1 });
  });
  app.post('/api/push/off', auth, (q, s) => { db.prepare('DELETE FROM push WHERE endpoint=? AND uid=?').run(String(q.body.endpoint), q.uid); s.json({ ok: 1 }); });
  const M = {
    ru: [(t, h) => `«${t}»: осталось меньше ${h} ч.`, 'Отметьте своё настроение сегодня'],
    kk: [(t, h) => `«${t}»: ${h} сағаттан аз уақыт қалды`, 'Бүгінгі көңіл күйіңізді белгілеңіз'],
    en: [(t, h) => `"${t}": less than ${h} h left`, 'Mark your mood today']
  };
  const send = async (p, key, body, url) => {
    if (db.prepare('SELECT 1 FROM sent WHERE k=?').get(key)) return;
    try {
      await webpush.sendNotification(JSON.parse(p.sub), JSON.stringify({ body, url }));
      db.prepare('INSERT OR IGNORE INTO sent VALUES(?)').run(key);
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push WHERE endpoint=?').run(p.endpoint);
      else console.error('push:', e.message);
    }
  };
  const tick = async () => {
    for (const p of db.prepare('SELECT * FROM push').all()) {
      const m = M[p.lang] || M.ru;
      if (p.dl) for (const t of db.prepare('SELECT * FROM tasks WHERE uid=? AND done=0').all(p.uid)) {
        const h = (Date.parse(t.deadline + 'Z') + p.tz * 60000 - Date.now()) / 36e5;
        const l = [1, 6, 12].find((x) => h <= x);
        if (h > 0 && l) await send(p, `${p.endpoint}|${t.id}|${t.deadline}|${l}`, m[0](t.title, l), '/');
      }
      const local = new Date(Date.now() - p.tz * 60000), d = local.toISOString().slice(0, 10);
      if (p.md && local.getUTCHours() >= 20 && !db.prepare('SELECT 1 FROM moods WHERE uid=? AND day=?').get(p.uid, d))
        await send(p, `${p.endpoint}|mood|${d}`, m[1], '/?tab=su');
    }
  };
  setInterval(() => tick().catch(console.error), 60000);
};
