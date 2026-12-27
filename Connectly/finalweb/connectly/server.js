const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const UPLOAD_DIR = path.join(__dirname, 'public', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ======================= DATABASE (XAMPP MySQL / MariaDB) =======================
// Defaults match a fresh XAMPP install (user "root", no password). Override with env vars if needed.
const DB = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'connectly'
};
let pool;

const one = async (sql, ...a) => (await pool.query(sql, a))[0][0];
const all = async (sql, ...a) => (await pool.query(sql, a))[0];
const run = async (sql, ...a) => {
  const [r] = await pool.query(sql, a);
  return { insertId: r.insertId, changes: r.affectedRows };
};

async function initDb() {
  // 1) create the database if it does not exist yet
  const boot = await mysql.createConnection({ host: DB.host, port: DB.port, user: DB.user, password: DB.password });
  await boot.query(`CREATE DATABASE IF NOT EXISTS \`${DB.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await boot.end();

  // 2) pool. Times are kept in UTC and returned as 'YYYY-MM-DD HH:MM:SS' strings (feed.js expects that).
  pool = mysql.createPool({ ...DB, waitForConnections: true, connectionLimit: 10, charset: 'utf8mb4', dateStrings: true });
  pool.pool.on('connection', c => c.query("SET time_zone = '+00:00'"));

  // 3) tables
  const tables = [
`CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  is_demo TINYINT NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB`,
`CREATE TABLE IF NOT EXISTS posts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  content TEXT NOT NULL,
  image VARCHAR(255) NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB`,
`CREATE TABLE IF NOT EXISTS likes (
  post_id INT NOT NULL,
  user_id INT NOT NULL,
  PRIMARY KEY (post_id, user_id),
  FOREIGN KEY (post_id) REFERENCES posts(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB`,
`CREATE TABLE IF NOT EXISTS comments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  post_id INT NOT NULL,
  user_id INT NOT NULL,
  content TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (post_id) REFERENCES posts(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB`,
`CREATE TABLE IF NOT EXISTS messages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  from_id INT NOT NULL,
  to_id INT NOT NULL,
  content TEXT NOT NULL,
  is_read TINYINT NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (from_id) REFERENCES users(id),
  FOREIGN KEY (to_id) REFERENCES users(id)
) ENGINE=InnoDB`,
`CREATE TABLE IF NOT EXISTS friendships (
  id INT AUTO_INCREMENT PRIMARY KEY,
  requester_id INT NOT NULL,
  addressee_id INT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (requester_id) REFERENCES users(id),
  FOREIGN KEY (addressee_id) REFERENCES users(id)
) ENGINE=InnoDB`,
`CREATE TABLE IF NOT EXISTS stories (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  content TEXT NOT NULL,
  bg INT NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB`];
  for (const t of tables) await pool.query(t);

  // upgrades (safe to run every start): avatars, videos, shares, follows
  const addColumn = async (table, col, ddl) => {
    if (!(await one('SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND COLUMN_NAME=?', DB.database, table, col)))
      await pool.query(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
  };
  await addColumn('users', 'avatar', 'VARCHAR(500) NULL');
  await addColumn('posts', 'video', 'VARCHAR(500) NULL');
  await addColumn('posts', 'shared_from', 'INT NULL');
  // profile fields (bio, about, cover colour)
  for (const [c, d] of [['bio', 'VARCHAR(300) NULL'], ['work', 'VARCHAR(120) NULL'], ['education', 'VARCHAR(120) NULL'],
    ['lives_in', 'VARCHAR(120) NULL'], ['hometown', 'VARCHAR(120) NULL'], ['relationship', 'VARCHAR(30) NULL'], ['cover', 'TINYINT NULL']])
    await addColumn('users', c, d);
  await pool.query('ALTER TABLE posts MODIFY image VARCHAR(500) NULL');   // photos can now be web URLs
  await pool.query(`CREATE TABLE IF NOT EXISTS follows (
    follower_id INT NOT NULL,
    followee_id INT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (follower_id, followee_id),
    FOREIGN KEY (follower_id) REFERENCES users(id),
    FOREIGN KEY (followee_id) REFERENCES users(id)
  ) ENGINE=InnoDB`);
}

const areFriends = async (a, b) => !!(await one(`SELECT 1 FROM friendships WHERE status='accepted' AND
  ((requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?))`, a, b, b, a));
const friendIds = async me => (await all(`SELECT CASE WHEN requester_id=? THEN addressee_id ELSE requester_id END AS id
  FROM friendships WHERE status='accepted' AND (requester_id=? OR addressee_id=?)`, me, me, me)).map(r => r.id);
const marks = list => list.map(() => '?').join(',');

// ======================= DEMO DATA =======================
const DEMO_USERS = [
  ['Maya Rahman', 'maya@demo.com'], ['Arif Hasan', 'arif@demo.com'], ['Nusrat Jahan', 'nusrat@demo.com'],
  ['Tanvir Ahmed', 'tanvir@demo.com'], ['Sadia Islam', 'sadia@demo.com']
];
const ago = m => `DATE_SUB(NOW(), INTERVAL ${Number(m)} MINUTE)`;   // numbers only, safe to inline

async function seedDemo() {
  if (await one('SELECT 1 FROM users WHERE is_demo=1')) return;
  const hash = bcrypt.hashSync('demo123', 10);
  const ids = [];
  for (const [n, e] of DEMO_USERS)
    ids.push((await run('INSERT INTO users (name,email,password_hash,is_demo) VALUES (?,?,?,1)', n, e, hash)).insertId);
  const [maya, arif, nusrat, tanvir, sadia] = ids;
  for (let i = 0; i < ids.length; i++)               // demo people are friends with each other
    for (let j = i + 1; j < ids.length; j++)
      await run("INSERT INTO friendships (requester_id,addressee_id,status) VALUES (?,?,'accepted')", ids[i], ids[j]);

  const posts = [
    [maya, 'Sunrise from the rooftop this morning. Worth waking up at 5am for.', 35],
    [arif, 'Finally finished my first full-stack project. Node, MySQL and a lot of coffee.', 90],
    [nusrat, 'Weekend plan: books, tea, and absolutely no screens. Recommendations welcome!', 210],
    [tanvir, 'Match day! Who is watching tonight?', 400],
    [sadia, 'Tried a new biryani place today. Ten out of ten, would eat again.', 700],
    [maya, 'Tip of the day: take a short walk before opening your laptop. It changes everything.', 1300]
  ];
  const postIds = [];
  for (const [u, t, m] of posts)
    postIds.push((await run(`INSERT INTO posts (user_id,content,created_at) VALUES (?,?,${ago(m)})`, u, t)).insertId);
  for (let i = 0; i < postIds.length; i++)
    for (let k = 0; k < ids.length; k++)
      if (ids[k] !== posts[i][0] && (i + k) % 2 === 0)
        await run('INSERT IGNORE INTO likes (post_id,user_id) VALUES (?,?)', postIds[i], ids[k]);
  await run('INSERT INTO comments (post_id,user_id,content) VALUES (?,?,?)', postIds[0], arif, 'Beautiful shot!');
  await run('INSERT INTO comments (post_id,user_id,content) VALUES (?,?,?)', postIds[1], maya, 'Congratulations, this is huge.');
  await run('INSERT INTO comments (post_id,user_id,content) VALUES (?,?,?)', postIds[1], sadia, 'Show us a demo!');

  for (const [u, t, bg, m] of [[maya, 'Golden hour hits different today.', 4, 20], [arif, 'Shipping a new feature tonight.', 0, 45],
    [nusrat, 'Rainy day, warm tea.', 3, 120], [tanvir, 'Gym done. Pizza earned.', 1, 300],
    [sadia, 'Sketching new ideas.', 2, 500]])
    await run(`INSERT INTO stories (user_id,content,bg,created_at) VALUES (?,?,?,${ago(m)})`, u, t, bg);
  console.log('Demo data created. Demo logins: maya@demo.com / demo123 (also arif, nusrat, tanvir, sadia)');
}

// ---------- real-life demo media ----------
// Profile photos: randomuser.me portraits. Photos: loremflickr (real Flickr photos by keyword, "lock" keeps them stable).
// Videos: free sample clips. All are loaded from the web, so the computer needs internet. Swap any URL for your own file in public/demo/.
const portrait = p => `https://randomuser.me/api/portraits/${p}.jpg`;
const photo = (kw, n) => `https://loremflickr.com/800/600/${kw}?lock=${n}`;
const GV = 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/';
const VID = {   // local files in public/demo/ (no internet needed, never blocked)
  flower: '/demo/flower.mp4',
  road: '/demo/road.mp4',
  escape: '/demo/escape.mp4',
  ride: '/demo/ride.mp4'
};
const OLD_VID = {   // old web links that stopped working; rewritten on every start
  'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4': VID.flower,
  [GV + 'SubaruOutbackOnStreetAndDirt.mp4']: VID.road,
  [GV + 'ForBiggerEscapes.mp4']: VID.escape,
  [GV + 'ForBiggerJoyrides.mp4']: VID.ride
};
const DEMO_AVATARS = {
  'maya@demo.com': 'women/44', 'arif@demo.com': 'men/32', 'nusrat@demo.com': 'women/65',
  'tanvir@demo.com': 'men/75', 'sadia@demo.com': 'women/68',
  'rafi@demo.com': 'men/46', 'lamia@demo.com': 'women/12', 'imran@demo.com': 'men/22',
  'farhana@demo.com': 'women/33', 'zubair@demo.com': 'men/52', 'mitu@demo.com': 'women/90'
};
// [bio, works at, studied at, lives in, from, relationship, cover colour 0-5]
const DEMO_PROFILES = {
  'maya@demo.com':    ['Early riser, rooftop dreamer and amateur photographer. Chasing sunrises one morning at a time.', 'Freelance photographer', 'University of Dhaka', 'Dhaka, Bangladesh', 'Sylhet, Bangladesh', 'Single', 4],
  'arif@demo.com':    ['Full-stack developer in the making. Node, MySQL and way too much coffee.', 'Software developer', 'BUET', 'Dhaka, Bangladesh', 'Rajshahi, Bangladesh', 'Single', 5],
  'nusrat@demo.com':  ['Books, tea and quiet weekends. Ask me for a reading list.', 'Librarian', 'Jahangirnagar University', 'Savar, Bangladesh', 'Khulna, Bangladesh', 'In a relationship', 2],
  'tanvir@demo.com':  ['Football addict. If there is a match on, I am watching it.', 'Sports analyst', 'North South University', 'Dhaka, Bangladesh', 'Chattogram, Bangladesh', 'Single', 3],
  'sadia@demo.com':   ['Foodie and part-time illustrator. Always hunting for the best biryani in town.', 'Food blogger', 'Independent University, Bangladesh', 'Dhaka, Bangladesh', 'Comilla, Bangladesh', 'Engaged', 1],
  'rafi@demo.com':    ['Landscape photographer. Light, rivers and long walks with a 50mm lens.', 'Landscape photographer', 'University of Chittagong', 'Chattogram, Bangladesh', 'Sylhet, Bangladesh', null, 0],
  'lamia@demo.com':   ['Travel blogger exploring Bangladesh one road at a time. Sea, hills and dirt roads.', 'Travel blogger', 'Dhaka University', "Cox's Bazar, Bangladesh", 'Barishal, Bangladesh', 'Single', 3],
  'imran@demo.com':   ['Home chef. Sunday brunch is a lifestyle. Recipes and kitchen disasters.', 'Home chef and recipe writer', 'Shahjalal University', 'Sylhet, Bangladesh', 'Sylhet, Bangladesh', 'Married', 1],
  'farhana@demo.com': ['Running coach. 5k before sunrise, always. Come run with me.', 'Running coach', 'University of Rajshahi', 'Rajshahi, Bangladesh', 'Rajshahi, Bangladesh', null, 2],
  'zubair@demo.com':  ['UX designer. Clean desks, clean interfaces, weekend rides.', 'UX designer', 'BRAC University', 'Dhaka, Bangladesh', 'Mymensingh, Bangladesh', 'In a relationship', 5],
  'mitu@demo.com':    ['Nature guide who lives for misty mornings in the hills. Quiet places only.', 'Nature guide', 'Khulna University', 'Bandarban, Bangladesh', 'Khulna, Bangladesh', 'Single', 4]
};
const DEMO_PHOTOS = [['Sunrise from the rooftop', photo('sunrise,rooftop', 11)], ['first full-stack project', photo('laptop,coding', 12)],
  ['Weekend plan', photo('tea,books', 13)], ['Match day', photo('football,stadium', 14)],
  ['biryani place', photo('biryani,food', 15)], ['short walk before', photo('walking,park', 16)]];

async function refreshDemoMedia() {
  for (const [oldUrl, local] of Object.entries(OLD_VID))
    await run('UPDATE posts SET video=? WHERE video=?', local, oldUrl);
  // any other web link or "urlA|urlB" list in posts.video is unreliable: switch it to a local clip
  const locals = Object.values(VID);
  for (const r of await all("SELECT id, video FROM posts WHERE video LIKE 'http%' OR video LIKE '%|%'"))
    await run('UPDATE posts SET video=? WHERE id=?', locals[r.id % locals.length], r.id);
  for (const [email, p] of Object.entries(DEMO_AVATARS))
    await run('UPDATE users SET avatar=? WHERE email=? AND is_demo=1', portrait(p), email);
  for (const [email, p] of Object.entries(DEMO_PROFILES))      // bios, only filled in while still empty
    await run('UPDATE users SET bio=?,work=?,lives_in=?,hometown=?,relationship=?,cover=?,education=? WHERE email=? AND is_demo=1 AND bio IS NULL AND work IS NULL',
      p[0], p[1], p[3], p[4], p[5], p[6], p[2], email);
  for (const [t, url] of DEMO_PHOTOS)
    await run("UPDATE posts SET image=? WHERE (image IS NULL OR image LIKE '/demo/%') AND content LIKE ? AND user_id IN (SELECT id FROM (SELECT id FROM users WHERE is_demo=1) d)",
      url, '%' + t + '%');
}

// Public "creator" accounts: not your friends, so they show up as people to follow and as suggested posts
const CREATORS = [
  ['Rafi Chowdhury', 'rafi@demo.com'], ['Lamia Khan', 'lamia@demo.com'], ['Imran Sheikh', 'imran@demo.com'],
  ['Farhana Akter', 'farhana@demo.com'], ['Zubair Alam', 'zubair@demo.com'], ['Mitu Das', 'mitu@demo.com']
];
async function seedCreators() {
  if (await one("SELECT 1 FROM users WHERE email='rafi@demo.com'")) return;
  const hash = bcrypt.hashSync('demo123', 10), u = {};
  for (const [n, e] of CREATORS)
    u[e] = (await run('INSERT INTO users (name,email,password_hash,is_demo) VALUES (?,?,?,1)', n, e, hash)).insertId;
  const posts = [   // [creator, text, photo, video, minutes ago]
    ['rafi@demo.com', 'Chasing the last light by the river this evening. Shot on a 50mm.', photo('river,sunset', 21), null, 60],
    ['rafi@demo.com', 'Found this beauty in the garden today. Nature never disappoints.', null, VID.flower, 600],
    ['lamia@demo.com', "Cox's Bazar at sunrise. The longest beach I have ever walked.", photo('beach,sea', 22), null, 150],
    ['lamia@demo.com', 'Road trip day 3. Dirt roads and open sky.', null, VID.road, 900],
    ['imran@demo.com', 'Sunday brunch from scratch: eggs, sourdough and fresh herbs.', photo('brunch,breakfast', 23), null, 240],
    ['farhana@demo.com', 'Morning run done. 5k before the city wakes up.', photo('running,jogging', 24), null, 320],
    ['zubair@demo.com', 'My desk setup after the weekend overhaul. Cable management is therapy.', photo('desk,workspace', 25), null, 480],
    ['zubair@demo.com', 'Weekend ride with friends. Pack light, go far.', null, VID.ride, 1100],
    ['mitu@demo.com', 'Morning mist in the hills. Total silence.', photo('mountains,mist', 26), null, 200],
    ['mitu@demo.com', 'Little escape from the noise. Where should I go next?', null, VID.escape, 1400]
  ];
  const mains = [];
  for (const e of ['maya@demo.com', 'arif@demo.com', 'nusrat@demo.com', 'tanvir@demo.com', 'sadia@demo.com'])
    mains.push((await one('SELECT id FROM users WHERE email=?', e) || {}).id);
  const COMMENTS = ['Stunning!', 'Love this so much.', 'This made my day.', 'Wow, how did you take this?', 'Need to go there too!'];
  for (let i = 0; i < posts.length; i++) {
    const [e, text, img, vid, m] = posts[i];
    const pid = (await run(`INSERT INTO posts (user_id,content,image,video,created_at) VALUES (?,?,?,?,${ago(m)})`, u[e], text, img, vid)).insertId;
    for (let k = 0; k < mains.length; k++)
      if (mains[k] && (i + k) % 3 !== 0) await run('INSERT IGNORE INTO likes (post_id,user_id) VALUES (?,?)', pid, mains[k]);
    if (mains[i % 5]) await run('INSERT INTO comments (post_id,user_id,content) VALUES (?,?,?)', pid, mains[i % 5], COMMENTS[i % COMMENTS.length]);
  }
  console.log('Creator accounts created (people to follow): rafi, lamia, imran, farhana, zubair, mitu @demo.com / demo123');
}

// Give every new (or old) real user a few demo friends so the app is never empty
async function ensureStarterFriends(uid) {
  if (await one('SELECT 1 FROM users WHERE id=? AND is_demo=1', uid)) return;
  if (await one('SELECT 1 FROM friendships WHERE requester_id=? OR addressee_id=?', uid, uid)) return;
  const id = async e => ((await one('SELECT id FROM users WHERE email=?', e)) || {}).id;
  const maya = await id('maya@demo.com'), arif = await id('arif@demo.com'), nusrat = await id('nusrat@demo.com');
  if (!maya || !arif || !nusrat) return;
  await run("INSERT INTO friendships (requester_id,addressee_id,status) VALUES (?,?,'accepted')", maya, uid);
  await run("INSERT INTO friendships (requester_id,addressee_id,status) VALUES (?,?,'accepted')", arif, uid);
  await run("INSERT INTO friendships (requester_id,addressee_id,status) VALUES (?,?,'pending')", nusrat, uid);
  await run('INSERT INTO messages (from_id,to_id,content) VALUES (?,?,?)', maya, uid, 'Welcome to Connectly! Say hi any time.');
  await run('INSERT INTO messages (from_id,to_id,content) VALUES (?,?,?)', arif, uid, 'Hey! Have a look at my latest post in your feed.');
}

// Demo people react like real ones
const REPLIES = ['Haha, nice one!', 'That sounds great. Tell me more.', 'Totally agree with you.', 'Let us catch up this weekend.',
  'Thanks for the message!', 'Love that. Send me a photo next time.'];
const isDemo = async id => !!(await one('SELECT 1 FROM users WHERE id=? AND is_demo=1', id));
function demoAccepts(demoId, me) {
  setTimeout(async () => { try {
    if ((await run("UPDATE friendships SET status='accepted' WHERE requester_id=? AND addressee_id=? AND status='pending'", me, demoId)).changes)
      await run('INSERT INTO messages (from_id,to_id,content) VALUES (?,?,?)', demoId, me, 'Thanks for adding me! Great to connect.');
  } catch (e) {} }, 4000);
}
function demoReplies(demoId, me) {
  setTimeout(async () => { try {
    await run('INSERT INTO messages (from_id,to_id,content) VALUES (?,?,?)', demoId, me, REPLIES[Math.floor(Math.random() * REPLIES.length)]);
  } catch (e) {} }, 1800);
}

// ======================= APP =======================
const app = express();
app.use(express.json({ limit: '8mb' }));
app.use(session({
  secret: 'change-this-secret-in-production',
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, maxAge: 1000 * 60 * 60 * 24 * 7 }
}));
const needLogin = (req, res, next) =>
  req.session.userId ? next() : res.status(401).json({ error: 'Please log in.' });
const h = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);   // async error catcher

// ---------- auth ----------
app.post('/api/register', h(async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) return res.status(400).json({ error: 'Fill in all fields.' });
  if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  try {
    const info = await run('INSERT INTO users (name,email,password_hash) VALUES (?,?,?)',
      name.trim(), email.trim().toLowerCase(), bcrypt.hashSync(password, 10));
    req.session.userId = info.insertId;
    await ensureStarterFriends(req.session.userId);
    res.json({ ok: true });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(400).json({ error: 'That email is already registered.' });
    throw e;
  }
}));
app.post('/api/login', h(async (req, res) => {
  const { email, password } = req.body;
  const user = await one('SELECT * FROM users WHERE email = ?', (email || '').trim().toLowerCase());
  if (!user || !bcrypt.compareSync(password || '', user.password_hash))
    return res.status(401).json({ error: 'Wrong email or password.' });
  req.session.userId = user.id;
  await ensureStarterFriends(user.id);
  res.json({ ok: true });
}));
app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get('/api/me', needLogin, h(async (req, res) =>
  res.json(await one('SELECT id,name,email,is_demo,avatar FROM users WHERE id = ?', req.session.userId))));

// ---------- posts (yours + friends' + people you follow) ----------
const POST_SQL = `SELECT p.id, p.user_id, p.content, p.image, p.video, p.shared_from, p.created_at, u.name, u.avatar, u.is_demo,
    (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes,
    (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS liked,
    (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comment_count,
    (SELECT COUNT(*) FROM posts s WHERE s.shared_from = COALESCE(p.shared_from, p.id)) AS shares,
    o.user_id AS o_user_id, o.content AS o_content, o.image AS o_image, o.video AS o_video, o.created_at AS o_created_at,
    ou.name AS o_name, ou.avatar AS o_avatar
  FROM posts p JOIN users u ON u.id = p.user_id
  LEFT JOIN posts o ON o.id = p.shared_from LEFT JOIN users ou ON ou.id = o.user_id`;
// Whatever is stored in posts.video, always send the browser a playable local clip
const LOCAL_VIDEOS = Object.values(VID);
const fixVideo = (key, v) => !v ? null : (/^\/demo\/[\w.-]+\.mp4$|^\/uploads\//.test(v) ? v : LOCAL_VIDEOS[Number(key) % LOCAL_VIDEOS.length]);
const fixPost = r => ({ ...r, video: fixVideo(r.id, r.video), o_video: fixVideo(r.shared_from || r.id, r.o_video) });
const followIds = async me => (await all('SELECT followee_id AS id FROM follows WHERE follower_id=?', me)).map(r => r.id);

app.get('/api/posts', needLogin, h(async (req, res) => {
  const me = req.session.userId, friends = await friendIds(me), follows = await followIds(me);
  const ids = [...new Set([me, ...friends, ...follows])], fr = new Set(friends);
  const rows = await all(`${POST_SQL} WHERE p.user_id IN (${marks(ids)}) ORDER BY p.created_at DESC, p.id DESC LIMIT 50`, me, ...ids);
  res.json(rows.map(r => ({ ...fixPost(r), rel: r.user_id === me ? 'me' : fr.has(r.user_id) ? 'friend' : 'following' })));
}));
// posts from public demo creators you do not follow yet
app.get('/api/suggested-posts', needLogin, h(async (req, res) => {
  const me = req.session.userId, skip = [...new Set([me, ...await friendIds(me), ...await followIds(me)])];
  const rows = await all(`${POST_SQL} WHERE u.is_demo=1 AND p.shared_from IS NULL AND p.user_id NOT IN (${marks(skip)})
    ORDER BY (p.video IS NOT NULL) DESC, p.created_at DESC LIMIT 6`, me, ...skip);
  res.json(rows.map(r => ({ ...fixPost(r), rel: 'suggested' })));
}));
// ---------- follow ----------
app.get('/api/follow-suggestions', needLogin, h(async (req, res) => {
  const me = req.session.userId;
  res.json(await all(`SELECT u.id, u.name, u.avatar, u.is_demo,
      (SELECT COUNT(*) FROM follows f WHERE f.followee_id=u.id) AS followers
    FROM users u WHERE u.is_demo=1 AND u.id != ?
      AND u.id NOT IN (SELECT followee_id FROM follows WHERE follower_id=?)
      AND NOT EXISTS (SELECT 1 FROM friendships f WHERE f.status='accepted' AND
          ((f.requester_id=? AND f.addressee_id=u.id) OR (f.requester_id=u.id AND f.addressee_id=?)))
    ORDER BY followers DESC, u.name LIMIT 6`, me, me, me, me));
}));
app.post('/api/follow/:userId', needLogin, h(async (req, res) => {       // follow / unfollow toggle
  const me = req.session.userId, other = Number(req.params.userId);
  if (!other || other === me || !(await one('SELECT 1 FROM users WHERE id=?', other)))
    return res.status(400).json({ error: 'That person does not exist.' });
  if ((await run('DELETE FROM follows WHERE follower_id=? AND followee_id=?', me, other)).changes)
    return res.json({ ok: true, following: false });
  await run('INSERT IGNORE INTO follows (follower_id,followee_id) VALUES (?,?)', me, other);
  res.json({ ok: true, following: true });
}));

// ---------- profiles ----------
const RELATIONSHIPS = ['Single', 'In a relationship', 'Engaged', 'Married', "It's complicated"];
app.get('/api/users/:id/profile', needLogin, h(async (req, res) => {
  const me = req.session.userId, id = Number(req.params.id);
  const u = id ? await one('SELECT id,name,is_demo,avatar,bio,work,education,lives_in,hometown,relationship,cover,created_at FROM users WHERE id=?', id) : null;
  if (!u) return res.status(404).json({ error: 'This profile does not exist.' });
  const isMe = id === me;
  const theirFriends = await friendIds(id), myFriends = new Set(await friendIds(me));
  let rel = 'none', requestId = null;
  if (isMe) rel = 'me';
  else if (myFriends.has(id)) rel = 'friend';
  else if (await one("SELECT 1 FROM friendships WHERE requester_id=? AND addressee_id=? AND status='pending'", me, id)) rel = 'sent';
  else {
    const inc = await one("SELECT id FROM friendships WHERE requester_id=? AND addressee_id=? AND status='pending'", id, me);
    if (inc) { rel = 'received'; requestId = inc.id; }
  }
  const following = !isMe && !!(await one('SELECT 1 FROM follows WHERE follower_id=? AND followee_id=?', me, id));
  const n = async (sql) => Number((await one(sql, id)).n);
  const canSee = isMe || rel === 'friend' || following || !!u.is_demo;     // same rule as sharing posts
  const out = { ...u, rel, request_id: requestId, following, can_see: canSee,
    friend_count: theirFriends.length,
    mutual: isMe ? 0 : theirFriends.filter(f => myFriends.has(f)).length,
    followers: await n('SELECT COUNT(*) n FROM follows WHERE followee_id=?'),
    following_count: await n('SELECT COUNT(*) n FROM follows WHERE follower_id=?'),
    post_count: await n('SELECT COUNT(*) n FROM posts WHERE user_id=?'),
    friends: [], posts: [] };
  if (canSee) {
    if (theirFriends.length)
      out.friends = await all(`SELECT id,name,avatar FROM users WHERE id IN (${marks(theirFriends)}) ORDER BY name LIMIT 9`, ...theirFriends);
    out.posts = (await all(`${POST_SQL} WHERE p.user_id=? ORDER BY p.created_at DESC, p.id DESC LIMIT 50`, me, id))
      .map(r => ({ ...fixPost(r), rel: 'profile' }));
  }
  res.json(out);
}));
app.put('/api/me/profile', needLogin, h(async (req, res) => {
  const me = req.session.userId, b = req.body || {};
  const clean = (v, max) => String(v == null ? '' : v).trim().slice(0, max) || null;
  const name = String(b.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Your name cannot be empty.' });
  const cur = await one('SELECT avatar FROM users WHERE id=?', me);
  let avatar = cur.avatar;
  if (b.avatar === null) avatar = null;                                   // remove photo
  else if (typeof b.avatar === 'string' && b.avatar) try { avatar = saveImage(b.avatar); } catch (e) { return res.status(400).json({ error: e.message }); }
  await run('UPDATE users SET name=?,bio=?,work=?,education=?,lives_in=?,hometown=?,relationship=?,cover=?,avatar=? WHERE id=?',
    name, clean(b.bio, 300), clean(b.work, 120), clean(b.education, 120), clean(b.lives_in, 120), clean(b.hometown, 120),
    RELATIONSHIPS.includes(b.relationship) ? b.relationship : null, Math.min(5, Math.max(0, Number(b.cover) || 0)), avatar, me);
  if (avatar !== cur.avatar) removeImage(cur.avatar);
  res.json({ ok: true });
}));
app.post('/api/friends/unfriend/:userId', needLogin, h(async (req, res) => {
  const me = req.session.userId, other = Number(req.params.userId);
  await run(`DELETE FROM friendships WHERE status='accepted' AND
    ((requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?))`, me, other, other, me);
  res.json({ ok: true });
}));

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
function saveImage(dataUrl) {                      // returns '/uploads/name.ext' or throws
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) throw new Error('Please choose a JPG, PNG, WebP or GIF image.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 5 * 1024 * 1024) throw new Error('Photo is too large (max 5 MB).');
  const name = crypto.randomBytes(12).toString('hex') + '.' + EXT[m[1]];
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return '/uploads/' + name;
}
const removeImage = img => {                       // only ever deletes files we uploaded, never demo photos
  if (img && /^\/uploads\/[a-f0-9]+\.\w+$/.test(img)) fs.unlink(path.join(__dirname, 'public', img), () => {});
};
app.post('/api/posts', needLogin, h(async (req, res) => {
  const content = (req.body.content || '').trim().slice(0, 2000);
  if (!content && !req.body.image) return res.status(400).json({ error: 'Write something or add a photo first.' });
  let image = null;
  if (req.body.image) try { image = saveImage(req.body.image); } catch (e) { return res.status(400).json({ error: e.message }); }
  await run('INSERT INTO posts (user_id,content,image) VALUES (?,?,?)', req.session.userId, content, image);
  res.json({ ok: true });
}));
app.delete('/api/posts/:id', needLogin, h(async (req, res) => {
  const post = await one('SELECT id, image FROM posts WHERE id=? AND user_id=?', req.params.id, req.session.userId);
  if (!post) return res.status(404).json({ error: 'Post not found, or it is not yours.' });
  const shares = (await all('SELECT id FROM posts WHERE shared_from=?', post.id)).map(r => r.id);
  for (const id of [...shares, post.id]) {                       // the post and every share of it
    await run('DELETE FROM likes WHERE post_id=?', id);
    await run('DELETE FROM comments WHERE post_id=?', id);
    await run('DELETE FROM posts WHERE id=?', id);
  }
  removeImage(post.image);
  res.json({ ok: true });
}));
app.post('/api/posts/:id/share', needLogin, h(async (req, res) => {     // share = repost on your own feed
  const me = req.session.userId;
  const post = await one('SELECT id, user_id, shared_from FROM posts WHERE id=?', req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  const orig = post.shared_from || post.id;
  const src = post.shared_from ? await one('SELECT user_id FROM posts WHERE id=?', orig) : post;
  const allowed = src && (src.user_id === me || await isDemo(src.user_id) || await areFriends(me, src.user_id) ||
    !!(await one('SELECT 1 FROM follows WHERE follower_id=? AND followee_id=?', me, src.user_id)));
  if (!allowed) return res.status(403).json({ error: 'You cannot share this post.' });
  if (await one('SELECT 1 FROM posts WHERE user_id=? AND shared_from=?', me, orig))
    return res.status(400).json({ error: 'You already shared this post.' });
  const note = (req.body.content || '').trim().slice(0, 2000);
  await run('INSERT INTO posts (user_id,content,shared_from) VALUES (?,?,?)', me, note, orig);
  res.json({ ok: true });
}));
app.post('/api/posts/:id/like', needLogin, h(async (req, res) => {
  const a = [req.params.id, req.session.userId];
  if (!(await run('DELETE FROM likes WHERE post_id=? AND user_id=?', ...a)).changes)
    await run('INSERT IGNORE INTO likes (post_id,user_id) VALUES (?,?)', ...a);
  res.json({ ok: true });
}));
app.get('/api/posts/:id/comments', needLogin, h(async (req, res) =>
  res.json(await all(`SELECT c.content, u.name, u.id AS user_id, u.avatar FROM comments c JOIN users u ON u.id=c.user_id
    WHERE c.post_id=? ORDER BY c.id`, req.params.id))));
app.post('/api/posts/:id/comments', needLogin, h(async (req, res) => {
  const content = (req.body.content || '').trim().slice(0, 1000);
  if (!content) return res.status(400).json({ error: 'Write a comment first.' });
  await run('INSERT INTO comments (post_id,user_id,content) VALUES (?,?,?)', req.params.id, req.session.userId, content);
  res.json({ ok: true });
}));

// ---------- stories (24 hours) ----------
app.get('/api/stories', needLogin, h(async (req, res) => {
  const me = req.session.userId, ids = [me, ...await friendIds(me)];
  res.json(await all(`SELECT s.id, s.user_id, s.content, s.bg, s.created_at, u.name, u.is_demo, u.avatar
    FROM stories s JOIN users u ON u.id=s.user_id
    WHERE s.user_id IN (${marks(ids)}) AND s.created_at > DATE_SUB(NOW(), INTERVAL 1 DAY)
    ORDER BY s.created_at, s.id`, ...ids));
}));
app.post('/api/stories', needLogin, h(async (req, res) => {
  const content = (req.body.content || '').trim().slice(0, 180);
  const bg = Math.min(5, Math.max(0, Number(req.body.bg) || 0));
  if (!content) return res.status(400).json({ error: 'Write something for your story.' });
  await run('INSERT INTO stories (user_id,content,bg) VALUES (?,?,?)', req.session.userId, content, bg);
  res.json({ ok: true });
}));

// ---------- friends ----------
app.get('/api/requests', needLogin, h(async (req, res) =>
  res.json(await all(`SELECT f.id, u.id AS user_id, u.name, u.is_demo, u.avatar FROM friendships f
    JOIN users u ON u.id=f.requester_id WHERE f.addressee_id=? AND f.status='pending' ORDER BY f.id DESC`, req.session.userId))));

app.get('/api/suggestions', needLogin, h(async (req, res) => {
  const me = req.session.userId;
  res.json(await all(`SELECT u.id, u.name, u.is_demo, u.avatar,
      EXISTS(SELECT 1 FROM friendships f WHERE f.requester_id=? AND f.addressee_id=u.id AND f.status='pending') AS requested
    FROM users u WHERE u.id != ?
      AND NOT EXISTS (SELECT 1 FROM friendships f WHERE f.status='accepted' AND
          ((f.requester_id=? AND f.addressee_id=u.id) OR (f.requester_id=u.id AND f.addressee_id=?)))
      AND NOT EXISTS (SELECT 1 FROM friendships f WHERE f.status='pending' AND f.requester_id=u.id AND f.addressee_id=?)
    ORDER BY requested, u.is_demo DESC, u.name LIMIT 30`, me, me, me, me, me));
}));

app.post('/api/friends/request/:userId', needLogin, h(async (req, res) => {
  const me = req.session.userId, other = Number(req.params.userId);
  if (!other || other === me || !(await one('SELECT 1 FROM users WHERE id=?', other)))
    return res.status(400).json({ error: 'That person does not exist.' });
  if (await areFriends(me, other)) return res.status(400).json({ error: 'You are already friends.' });
  if (await one("SELECT 1 FROM friendships WHERE requester_id=? AND addressee_id=? AND status='pending'", me, other))
    return res.status(400).json({ error: 'Request already sent.' });
  const reverse = await one("SELECT id FROM friendships WHERE requester_id=? AND addressee_id=? AND status='pending'", other, me);
  if (reverse) await run("UPDATE friendships SET status='accepted' WHERE id=?", reverse.id);   // they already asked you
  else {
    await run("INSERT INTO friendships (requester_id,addressee_id,status) VALUES (?,?,'pending')", me, other);
    if (await isDemo(other)) demoAccepts(other, me);
  }
  res.json({ ok: true });
}));
app.post('/api/friends/:id/accept', needLogin, h(async (req, res) => {
  await run("UPDATE friendships SET status='accepted' WHERE id=? AND addressee_id=? AND status='pending'", req.params.id, req.session.userId);
  res.json({ ok: true });
}));
app.post('/api/friends/:id/decline', needLogin, h(async (req, res) => {
  await run("DELETE FROM friendships WHERE id=? AND addressee_id=? AND status='pending'", req.params.id, req.session.userId);
  res.json({ ok: true });
}));

// ---------- chat (friends only) ----------
app.get('/api/users', needLogin, h(async (req, res) => {          // = your friends, with last message + unread
  const me = req.session.userId, ids = await friendIds(me);
  if (!ids.length) return res.json([]);
  res.json(await all(`
    SELECT u.id, u.name, u.is_demo, u.avatar,
      (SELECT content FROM messages m WHERE (m.from_id=u.id AND m.to_id=?) OR (m.from_id=? AND m.to_id=u.id) ORDER BY m.id DESC LIMIT 1) AS last_message,
      (SELECT created_at FROM messages m WHERE (m.from_id=u.id AND m.to_id=?) OR (m.from_id=? AND m.to_id=u.id) ORDER BY m.id DESC LIMIT 1) AS last_at,
      (SELECT COUNT(*) FROM messages m WHERE m.from_id=u.id AND m.to_id=? AND m.is_read=0) AS unread
    FROM users u WHERE u.id IN (${marks(ids)})
    ORDER BY last_at IS NULL, last_at DESC, u.name`, me, me, me, me, me, ...ids));
}));
app.get('/api/messages/:peerId', needLogin, h(async (req, res) => {
  const me = req.session.userId, peer = Number(req.params.peerId), after = Number(req.query.after) || 0;
  if (!peer || peer === me || !(await areFriends(me, peer))) return res.status(403).json({ error: 'You can only chat with friends.' });
  const rows = await all(`SELECT id, from_id, content, created_at FROM messages
    WHERE ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?)) AND id > ? ORDER BY id LIMIT 200`, me, peer, peer, me, after);
  await run('UPDATE messages SET is_read=1 WHERE from_id=? AND to_id=? AND is_read=0', peer, me);
  res.json(rows);
}));
app.post('/api/messages/:peerId', needLogin, h(async (req, res) => {
  const me = req.session.userId, peer = Number(req.params.peerId);
  const content = (req.body.content || '').trim().slice(0, 2000);
  if (!content) return res.status(400).json({ error: 'Write a message first.' });
  if (!peer || peer === me || !(await areFriends(me, peer))) return res.status(403).json({ error: 'You can only chat with friends.' });
  await run('INSERT INTO messages (from_id,to_id,content) VALUES (?,?,?)', me, peer, content);
  if (await isDemo(peer)) demoReplies(peer, me);
  res.json({ ok: true });
}));

// ---------- pages ----------
app.get('/', (req, res) =>
  res.sendFile(path.join(__dirname, 'public', req.session.userId ? 'feed.html' : 'index.html')));
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

app.use((err, req, res, next) => {                 // any database/server error ends up here
  console.error(err);
  res.status(500).json({ error: 'Server error. Is MySQL running in XAMPP?' });
});

function start(port) {
  const server = app.listen(port, () => console.log('Open http://localhost:' + port));
  server.on('error', err => {
    if (err.code === 'EADDRINUSE' && port < 3010) {
      console.log('Port ' + port + ' is busy, trying ' + (port + 1) + '...');
      start(port + 1);
    } else throw err;
  });
}

(async () => {
  try {
    await initDb();
    await seedDemo();
    await seedCreators();
    await refreshDemoMedia();
    for (const f of Object.values(VID)) {      // tell you right away if a demo clip is missing
      const p = path.join(__dirname, 'public', f);
      if (!fs.existsSync(p)) console.warn('MISSING VIDEO FILE: ' + p + '  (copy the .mp4 files into public/demo/)');
    }
    console.log(`Connected to MySQL database "${DB.database}" at ${DB.host}:${DB.port}`);
    start(Number(process.env.PORT) || 3000);
  } catch (e) {
    console.error('\nCould not connect to MySQL:', e.message);
    console.error('Open the XAMPP Control Panel and click Start next to MySQL, then run npm start again.');
    process.exit(1);
  }
})();
