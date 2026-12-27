# Connectly (XAMPP MySQL version)
1. Install Node.js 22.5 or newer (LTS) from https://nodejs.org
2. Open the XAMPP Control Panel and click **Start** next to **MySQL**
3. In this folder run:  npm install
4. Then run:            npm start
5. Open the address it prints (usually http://localhost:3000)

The `connectly` database and all tables are created automatically on first start.
View the data in phpMyAdmin: http://localhost/phpmyadmin -> `connectly`.

## Database settings
Defaults match a fresh XAMPP install: host 127.0.0.1, port 3306, user `root`, empty password.
If you changed them, set environment variables before `npm start`
(DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME). Example on Windows (cmd):
    set DB_PASSWORD=mypassword && npm start

Prefer manual setup? Import `schema.sql` in phpMyAdmin (Import tab).

## Moving your old SQLite data (optional)
Run `npm start` once, stop it with Ctrl+C, then `npm run migrate`. This copies users, posts, chats etc. from `data.db`.
Skip this if you only had demo data; it is recreated automatically.

Demo logins (password demo123): maya@demo.com, arif@demo.com, nusrat@demo.com, tanvir@demo.com, sadia@demo.com

## Photos
Use the Photo button in the composer to attach an image (JPG/PNG/WebP/GIF, max 5 MB). Demo posts come with sample photos (public/demo/). Uploads are stored in public/uploads/.
