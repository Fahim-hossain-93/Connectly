// Optional: copy everything from the old SQLite data.db into the XAMPP MySQL database.
// Usage: start MySQL in XAMPP, run `npm start` once (creates the tables), stop it, then `npm run migrate`.
// It refuses to run if the MySQL users table already has rows (so it never duplicates data).
const { DatabaseSync } = require('node:sqlite');
const mysql = require('mysql2/promise');
const path = require('path');

(async () => {
  const lite = new DatabaseSync(path.join(__dirname, 'data.db'), { readOnly: true });
  const my = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'connectly'
  });
  const [[{ n }]] = await my.query('SELECT COUNT(*) n FROM users');
  if (n > 0) { console.log('MySQL already has users. To import, empty the database first (drop it in phpMyAdmin and run npm start once).'); process.exit(1); }

  const order = ['users', 'posts', 'likes', 'comments', 'messages', 'friendships', 'stories'];
  await my.query('SET FOREIGN_KEY_CHECKS=0');
  for (const t of order) {
    const rows = lite.prepare(`SELECT * FROM ${t}`).all();
    for (const r of rows) {
      const cols = Object.keys(r);
      await my.query(`INSERT INTO ${t} (${cols.map(c => '`' + c + '`').join(',')}) VALUES (${cols.map(() => '?').join(',')})`, cols.map(c => r[c]));
    }
    console.log(`${t}: ${rows.length} rows copied`);
  }
  await my.query('SET FOREIGN_KEY_CHECKS=1');
  await my.end();
  console.log('Done.');
})().catch(e => { console.error(e.message); process.exit(1); });
