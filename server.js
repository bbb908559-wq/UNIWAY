require('dotenv').config();
const express = require('express'), { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs'), jwt = require('jsonwebtoken');
const db = new DatabaseSync('uniway2.db');
const SECRET = process.env.JWT_SECRET || 'dev-secret', ADMIN = process.env.ADMIN_KEY || 'admin123';
const C = {
  subjects: ['name'],
  tasks: ['title', 'subject', 'deadline', 'priority', 'done', 'done_at'],
  schedule: ['day', 'start', 'finish', 'subject']
};
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE, hash TEXT, name TEXT, university TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS subjects(id INTEGER PRIMARY KEY, uid INT, name TEXT);
CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY, uid INT, title TEXT, subject TEXT, deadline TEXT, priority TEXT, done INT DEFAULT 0, done_at TEXT);
CREATE TABLE IF NOT EXISTS schedule(id INTEGER PRIMARY KEY, uid INT, day TEXT, start TEXT, finish TEXT, subject TEXT);
CREATE TABLE IF NOT EXISTS moods(uid INT, day TEXT, level INT, PRIMARY KEY(uid, day));
CREATE TABLE IF NOT EXISTS visits(uid INT, day TEXT, seconds INT DEFAULT 0, PRIMARY KEY(uid, day));`);

try { db.exec('ALTER TABLE users ADD COLUMN avatar TEXT'); } catch {}

const app = express();
app.use(express.json({ limit: '1mb' }));
const all = (sql, ...a) => db.prepare(sql).all(...a);
const day = () => new Date().toISOString().slice(0, 10);
const sign = (id) => jwt.sign({ id }, SECRET, { expiresIn: '30d' });
const auth = (q, s, n) => {
  try { q.uid = jwt.verify((q.headers.authorization || '').slice(7), SECRET).id; n(); }
  catch { s.status(401).json({ error: 'Сначала войдите' }); }
};

app.post('/api/register', (q, s) => {
  const { email, password, name, university } = q.body;
  if (!email || !password || password.length < 6) return s.status(400).json({ error: 'Нужны email и пароль от 6 символов' });
  try {
    const r = db.prepare('INSERT INTO users(email,hash,name,university) VALUES(?,?,?,?)')
      .run(email.toLowerCase(), bcrypt.hashSync(password, 10), name || '', university || '');
    s.json({ token: sign(Number(r.lastInsertRowid)) });
  } catch { s.status(409).json({ error: 'Этот email уже зарегистрирован' }); }
});

app.post('/api/login', (q, s) => {
  const u = all('SELECT * FROM users WHERE email=?', (q.body.email || '').toLowerCase())[0];
  if (!u || !bcrypt.compareSync(q.body.password || '', u.hash)) return s.status(401).json({ error: 'Неверный email или пароль' });
  s.json({ token: sign(u.id) });
});

app.get('/api/all', auth, (q, s) => {
  const u = q.uid;
  s.json({
    user: all('SELECT id,email,name,university,avatar FROM users WHERE id=?', u)[0],
    subjects: all('SELECT * FROM subjects WHERE uid=?', u),
    tasks: all('SELECT * FROM tasks WHERE uid=?', u),
    schedule: all('SELECT * FROM schedule WHERE uid=?', u),
    moods: all('SELECT day,level FROM moods WHERE uid=?', u),
    visits: all('SELECT day,seconds FROM visits WHERE uid=?', u)
  });
});

app.post('/api/t/:t', auth, (q, s) => {
  const c = C[q.params.t]; if (!c) return s.sendStatus(404);
  const r = db.prepare(`INSERT INTO ${q.params.t}(uid,${c}) VALUES(?${',?'.repeat(c.length)})`)
    .run(q.uid, ...c.map((k) => q.body[k] ?? null));
  s.json({ id: Number(r.lastInsertRowid) });
});
app.patch('/api/t/:t/:id', auth, (q, s) => {
  const c = (C[q.params.t] || []).filter((k) => k in q.body); if (!c.length) return s.sendStatus(400);
  db.prepare(`UPDATE ${q.params.t} SET ${c.map((k) => k + '=?').join()} WHERE id=? AND uid=?`)
    .run(...c.map((k) => q.body[k]), q.params.id, q.uid);
  s.json({ ok: 1 });
});
app.delete('/api/t/:t/:id', auth, (q, s) => {
  if (!C[q.params.t]) return s.sendStatus(404);
  db.prepare(`DELETE FROM ${q.params.t} WHERE id=? AND uid=?`).run(q.params.id, q.uid);
  s.json({ ok: 1 });
});

app.put('/api/profile', auth, (q, s) => {
  db.prepare('UPDATE users SET name=?, university=? WHERE id=?').run(q.body.name || '', q.body.university || '', q.uid);
  s.json({ ok: 1 });
});
app.put('/api/avatar', auth, (q, s) => {
  const a = String(q.body.avatar || '');
  if (!a.startsWith('data:image/') || a.length > 200000) return s.status(400).json({ error: 'Картинка слишком большая' });
  db.prepare('UPDATE users SET avatar=? WHERE id=?').run(a, q.uid);
  s.json({ ok: 1 });
});
app.post('/api/mood', auth, (q, s) => {
  db.prepare('INSERT OR REPLACE INTO moods(uid,day,level) VALUES(?,?,?)').run(q.uid, day(), Math.min(5, Math.max(1, +q.body.level || 3)));
  s.json({ ok: 1 });
});
app.post('/api/beat', auth, (q, s) => {
  db.prepare('INSERT INTO visits(uid,day,seconds) VALUES(?,?,0) ON CONFLICT(uid,day) DO UPDATE SET seconds=seconds+30').run(q.uid, day());
  s.json({ ok: 1 });
});

const SYS = {
  study: 'Ты Study Help AI: подробно и понятно объясняешь учебные темы, приводишь примеры.',
  summary: 'Ты Text Summary AI: сокращаешь текст и выделяешь основные мысли списком.',
  ideas: 'Ты Idea Generator AI: предлагаешь идеи для проектов и исследований.',
  english: 'Ты English Tutor AI: учишь английскому, исправляешь ошибки и объясняешь их.',
  open: 'Ты Open AI — универсальный помощник UNIWAY: выполняешь любые задачи и отвечаешь на любые вопросы. Ты управляешь данными студента через инструменты (предметы, задачи, расписание): когда студент просит что-то добавить, удалить или отметить — делай это инструментами, затем коротко подтверди.',
  slides: 'Ты Presentation Maker AI: создаёшь план и содержание презентации: для каждого слайда заголовок, тезисы и идея картинки.',
  support: 'Ты Psychology Bot AI: помогаешь следить за настроением и справляться со стрессом. Выслушивай, поддерживай, давай практические советы. Не ставь диагнозов.',
  analysis: 'Ты аналитик UNIWAY: по данным студента скажи, по каким предметам он успевает хорошо, а где отстаёт, и дай рекомендации.'
};
const str = (d) => ({ type: 'string', description: d });
const TOOLS = [
  { name: 'add_subject', description: 'Добавить предмет', input_schema: { type: 'object', properties: { name: str('название') }, required: ['name'] } },
  { name: 'delete_subject', description: 'Удалить предмет', input_schema: { type: 'object', properties: { name: str('название') }, required: ['name'] } },
  { name: 'add_task', description: 'Добавить задачу с дедлайном', input_schema: { type: 'object', properties: { title: str('название'), subject: str('предмет'), deadline: str('YYYY-MM-DDTHH:MM'), priority: { type: 'string', enum: ['1', '2', '3'], description: '1 низкая, 2 средняя, 3 максимальная' } }, required: ['title', 'subject', 'deadline'] } },
  { name: 'complete_task', description: 'Отметить задачу выполненной', input_schema: { type: 'object', properties: { title: str('часть названия') }, required: ['title'] } },
  { name: 'delete_task', description: 'Удалить задачу', input_schema: { type: 'object', properties: { title: str('часть названия') }, required: ['title'] } },
  { name: 'add_schedule', description: 'Добавить занятие в расписание', input_schema: { type: 'object', properties: { day: str('Понедельник..Суббота'), start: str('HH:MM'), finish: str('HH:MM'), subject: str('предмет') }, required: ['day', 'start', 'finish', 'subject'] } },
  { name: 'delete_schedule', description: 'Удалить занятие из расписания', input_schema: { type: 'object', properties: { day: str('день'), subject: str('предмет') }, required: ['day', 'subject'] } }
];
const ensureSubject = (u, n) => { if (!all('SELECT 1 FROM subjects WHERE uid=? AND name=?', u, n).length) db.prepare('INSERT INTO subjects(uid,name) VALUES(?,?)').run(u, n); };
const run = (u, n, a) => {
  if (n === 'add_subject') ensureSubject(u, a.name);
  else if (n === 'delete_subject') db.prepare('DELETE FROM subjects WHERE uid=? AND name=?').run(u, a.name);
  else if (n === 'add_task') { ensureSubject(u, a.subject); db.prepare('INSERT INTO tasks(uid,title,subject,deadline,priority,done) VALUES(?,?,?,?,?,0)').run(u, a.title, a.subject, a.deadline, a.priority || '2'); }
  else if (n === 'complete_task') db.prepare('UPDATE tasks SET done=1, done_at=? WHERE uid=? AND title LIKE ?').run(day(), u, '%' + a.title + '%');
  else if (n === 'delete_task') db.prepare('DELETE FROM tasks WHERE uid=? AND title LIKE ?').run(u, '%' + a.title + '%');
  else if (n === 'add_schedule') { ensureSubject(u, a.subject); db.prepare('INSERT INTO schedule(uid,day,start,finish,subject) VALUES(?,?,?,?,?)').run(u, a.day, a.start, a.finish, a.subject); }
  else if (n === 'delete_schedule') db.prepare('DELETE FROM schedule WHERE uid=? AND day=? AND subject=?').run(u, a.day, a.subject);
  else return 'неизвестный инструмент';
  return 'ok';
};

app.post('/api/ai', auth, async (q, s) => {
  const u = q.uid, { mode, prompt, history } = q.body;
  if (!process.env.GEMINI_API_KEY) return s.json({ text: '.env файлында GEMINI_API_KEY жоқ' });
  const ctx = `Предметы: ${all('SELECT name FROM subjects WHERE uid=?', u).map((x) => x.name).join(', ')}. ` +
    `Задачи: ${JSON.stringify(all('SELECT title,subject,deadline,done FROM tasks WHERE uid=?', u))}. ` +
    `Расписание: ${JSON.stringify(all('SELECT day,start,finish,subject FROM schedule WHERE uid=?', u))}. ` +
    `Настроение (1-5): ${JSON.stringify(all('SELECT day,level FROM moods WHERE uid=? ORDER BY day DESC LIMIT 7', u))}.`;
  const system = (SYS[mode] || SYS.open) + ` Сегодня ${day()}. Отвечай на языке студента — свободно, развёрнуто и как живой собеседник. Данные студента: ` + ctx;
  const contents = (history || []).filter((m) => ['user', 'assistant'].includes(m.role)).slice(-10)
    .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.content) }] }))
    .concat([{ role: 'user', parts: [{ text: String(prompt || '') }] }]);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${process.env.AI_MODEL || 'gemini-3.8-flash'}:generateContent`;
  try {
    for (let i = 0; i < 6; i++) {
      const body = { systemInstruction: { parts: [{ text: system }] }, contents };
      if (mode === 'open') body.tools = [{ functionDeclarations: TOOLS.map((t) => ({ name: t.name, description: t.description, parameters: t.input_schema })) }];
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
      const d = await r.json();
      if (d.error) { console.error(d.error); return s.json({ text: d.error.message }); }
      const content = d.candidates?.[0]?.content;
      const parts = content?.parts || [];
      const calls = parts.filter((p) => p.functionCall);
      if (!calls.length)
        return s.json({ text: parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('') || 'Жауап келмеді, қайта жазып көріңіз' });
      contents.push(content);
      contents.push({ role: 'user', parts: calls.map(({ functionCall: c }) => ({
        functionResponse: { id: c.id, name: c.name, response: { result: run(u, c.name, c.args || {}) } }
      })) });
    }
    s.json({ text: 'Готово' });
  } catch (e) { console.error(e); s.status(500).json({ error: 'ИИ недоступен' }); }
});

app.get('/api/admin', (q, s) => {
  if (q.query.key !== ADMIN) return s.sendStatus(403);
  const o = {};
  for (const t of ['users', 'subjects', 'tasks', 'schedule', 'moods', 'visits'])
    o[t] = all(`SELECT * FROM ${t}`).map((r) => { delete r.hash; if (r.avatar) r.avatar = '(есть)'; return r; });
  s.json(o);
});

require('./extra')(app, db, auth);
app.use('/music', express.static(require('path').join(__dirname, 'music')));
app.get(['/', '/index.html'], (q, s) => s.sendFile(__dirname + '/index.html'));
app.get('/admin.html', (q, s) => s.sendFile(__dirname + '/admin.html'));
app.listen(process.env.PORT || 3000, () => console.log('UNIWAY: http://localhost:3000  |  База: http://localhost:3000/admin.html'));