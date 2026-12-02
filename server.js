'use strict';
/*
 * Arsip Kantor — MVP lokal untuk folder Synology.
 * Node.js tanpa dependensi npm (hanya modul bawaan).
 *
 * Mode:
 *  - Demo (default): aktif bila DEMO=1 ATAU DSM_URL tidak di-set.
 *  - DSM asli: aktif bila DSM_URL di-set DAN DEMO != 1.
 *    Contoh: DSM_URL=https://192.168.111.29:5001 node server.js
 * Mode aktif selalu dicetak di log saat server start.
 *
 * Mode DSM: endpoint tulis (upload) bersifat best-effort — lihat komentar
 * di dsmUpload(). Izin file sepenuhnya ditegakkan oleh DSM sendiri.
 * Mode demo: izin ditegakkan di server di sini (lihat requireWrite()).
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = parseInt(process.env.PORT || '8787', 10);
const DSM_URL = process.env.DSM_URL || '';
const DEMO = process.env.DEMO === '1' || !DSM_URL;
const DSM_BASE = (DSM_URL || 'http://192.168.111.29:5000').replace(/\/+$/, '');
const PUBLIC_DIR = path.join(__dirname, 'public');

/* ---------------- Sesi ---------------- */
const sessions = new Map(); // sid_local -> { username, dsmSid, createdAt }
function newSession(data) {
  const id = crypto.randomBytes(24).toString('hex');
  sessions.set(id, { ...data, createdAt: Date.now() });
  return id;
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > -1) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function getSession(req) {
  const id = parseCookies(req).sid_local;
  return id && sessions.has(id) ? { id, ...sessions.get(id) } : null;
}

/* ---------------- Link kirim (upload anonim) ----------------
 * Token adalah satu-satunya kunci: siapa pun yang memegang token bisa
 * mengunggah ke folder tujuan, tapi tidak bisa melihat, mengunduh, atau
 * menghapus apa pun. Record disimpan di memori (MVP).
 */
const fileRequests = new Map(); // token -> record
function hashPassword(pw) {
  return crypto.createHash('sha256').update(String(pw), 'utf8').digest('hex');
}
function newFileRequestToken() {
  return crypto.randomBytes(24).toString('base64url');
}
// Mengembalikan { rec } bila token berlaku, atau { status, error } bila tidak.
function checkFileRequest(token) {
  const rec = token ? fileRequests.get(token) : null;
  if (!rec) return { status: 404, error: 'tidak-ditemukan' };
  if (rec.revoked || rec.expiresAt <= Date.now()) return { status: 410, error: 'link-tidak-berlaku' };
  return { rec };
}
function sanitizeFilename(raw) {
  const base = String(raw || '').split(/[\\/]/).pop().trim().replace(/^\.+/, '');
  return base;
}
function splitExt(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? { stem: name.slice(0, i), ext: name.slice(i) } : { stem: name, ext: '' };
}

/* ---------------- Penyimpanan pengguna & pohon file demo ----------------
 * Model izin: tiap pengguna punya izin bawaan (defaultPerm) plus
 * penimpaan per jalur (overrides), dicocokkan dari awalan jalur
 * terpanjang. "rw" = boleh tulis, "ro" = hanya lihat & unduh.
 *
 * Pengguna disimpan di userStore yang bisa diubah admin lewat API
 * /api/admin/* (tambah manual, impor CSV, ubah izin, hapus). Record:
 * { username, password, display, role: "admin"|"user",
 *   defaultPerm: "rw"|"ro", overrides: { path: "rw"|"ro" },
 *   origin: "contoh"|"impor"|"manual" }.
 *
 * CATATAN MODE DSM: store ini hanya daftar izin (roster) untuk halaman
 * ini. Impor/menambah pengguna di sini TIDAK membuat akun DSM — nama
 * pengguna harus sama dengan nama akun DSM yang sudah ada, login tetap
 * diteruskan ke DSM, dan izin DSM tetap penentu akhir.
 */
function seedUsers() {
  return {
    admin:    { username: 'admin',    password: 'admin123',    display: 'Admin',            role: 'admin', defaultPerm: 'rw', overrides: {},                        origin: 'contoh' },
    editor:   { username: 'editor',   password: 'editor123',   display: 'Editor (contoh)',   role: 'user',  defaultPerm: 'rw', overrides: {},                        origin: 'contoh' },
    viewer:   { username: 'viewer',   password: 'viewer123',   display: 'Viewer (contoh)',   role: 'user',  defaultPerm: 'ro', overrides: {},                        origin: 'contoh' },
    keuangan: { username: 'keuangan', password: 'keuangan123', display: 'Keuangan (contoh)', role: 'user',  defaultPerm: 'ro', overrides: { '/Keuangan 2026': 'rw' }, origin: 'contoh' },
  };
}
const userStore = seedUsers();

const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;
function isPerm(v) { return v === 'rw' || v === 'ro'; }
// Validasi satu record pengguna baru. Mengembalikan pesan alasan (string)
// bila tidak valid, atau null bila valid. Dipakai buat pengguna manual
// dan per baris impor CSV.
function validateNewUser(rec) {
  if (!rec.username || !USERNAME_RE.test(rec.username)) return 'Nama pengguna harus 3–32 karakter: huruf, angka, titik, garis bawah, atau tanda hubung.';
  if (!rec.password || String(rec.password).length < 6) return 'Kata sandi harus minimal 6 karakter.';
  if (!isPerm(rec.defaultPerm)) return 'Izin bawaan harus "rw" atau "ro".';
  for (const [p, perm] of Object.entries(rec.overrides || {})) {
    if (!isPerm(perm)) return `Izin folder "${p}" harus "rw" atau "ro".`;
    const node = findNode(p);
    if (!node || node.type !== 'folder') return `Folder "${p}" tidak ditemukan.`;
  }
  return null;
}
function validateOverrides(overrides) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return 'Daftar izin folder tidak valid.';
  for (const [p, perm] of Object.entries(overrides)) {
    if (!isPerm(perm)) return `Izin folder "${p}" harus "rw" atau "ro".`;
    const node = findNode(p);
    if (!node || node.type !== 'folder') return `Folder "${p}" tidak ditemukan.`;
  }
  return null;
}
function publicAdminUser(u) {
  // Daftar untuk admin: TANPA kata sandi, jangan pernah ditambah.
  return { username: u.username, display: u.display, role: u.role, defaultPerm: u.defaultPerm, overrides: { ...u.overrides }, origin: u.origin };
}

/* Parser CSV kecil (RFC 4180-ish): mendukung tanda kutip ganda, koma dan
 * baris baru di dalam kutip, serta kutip lolos (""). */
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  const src = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); field = ''; rows.push(row); row = []; }
    else if (c !== '\r') field += c;
  }
  row.push(field); rows.push(row);
  return rows.filter((r) => !(r.length === 1 && r[0].trim() === ''));
}
// Terima folder sebagai nama ("Keuangan 2026") atau jalur ("/Keuangan 2026").
// Mengembalikan jalur ternormalisasi bila folder itu ada, selain itu null.
function resolveFolderPath(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  const candidate = clean.startsWith('/') ? '/' + splitPath(clean).join('/') : '/' + clean;
  const node = findNode(candidate);
  return node && node.type === 'folder' ? candidate : null;
}

let stamp = Date.now();
function folder(name, children = []) {
  return { name, type: 'folder', children, modified: stamp -= 60000 };
}
function file(name, content) {
  return { name, type: 'file', content, size: Buffer.byteLength(content), modified: stamp -= 45000 };
}

const demoTree = folder('', [
  folder('Dokumen Kantor', [
    file('Surat Edaran Desember.txt', 'Surat Edaran\n\nKepada seluruh staf,\n\nJam kerja tanggal 24 dan 31 Desember berakhir pukul 15.00.\nSelamat berlibur.\n\n— Tata Usaha\n'),
    file('Daftar Hadir Rapat.txt', 'Daftar hadir rapat koordinasi\nTanggal: 1 Desember 2026\n\n1. Kepala Tata Usaha\n2. Staf Keuangan\n3. Staf Umum\n'),
    file('Panduan Mengarsipkan Surat.pdf', '%PDF-placeholder\nDokumen ini contoh tempat untuk berkas PDF panduan mengarsipkan surat.\n'),
    file('Foto Kegiatan.txt', 'Contoh tempat untuk foto kegiatan kantor. Pada mode DSM asli, berkas gambar asli akan tampil di sini.\n'),
  ]),
  folder('Keuangan 2026', [
    file('Rekap Januari.txt', 'Rekap keuangan Januari 2026\n\nPemasukan: Rp 0\nPengeluaran operasional: Rp 0\nCatatan: contoh data demo.\n'),
    file('Invoice Vendor.pdf', '%PDF-placeholder\nContoh tempat untuk invoice vendor dalam format PDF.\n'),
    file('Daftar Gaji - Rahasia.txt', 'Contoh berkas terbatas. Hanya pengguna dengan izin folder Keuangan yang dapat melihat folder ini pada data demo bila izinnya diatur demikian.\n'),
  ]),
  folder('Arsip Bersama', [
    file('SOP Pengarsipan.txt', 'SOP Pengarsipan\n\n1. Beri nama file dengan format Tanggal - Perihal.\n2. Simpan ke folder tahun berjalan.\n3. Jangan menyimpan file kerja di desktop pribadi.\n'),
    file('Template Surat.txt', 'Kop surat kantor\n\nNomor: …\nPerihal: …\n\nIsi surat.\n'),
  ]),
]);

function splitPath(p) {
  return String(p || '/').split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
}
function findNode(p) {
  let node = demoTree;
  for (const seg of splitPath(p)) {
    if (!node || node.type !== 'folder') return null;
    node = node.children.find((c) => c.name === seg) || null;
  }
  return node;
}
function findParent(p) {
  const segs = splitPath(p);
  const name = segs.pop();
  const parent = findNode('/' + segs.join('/'));
  return { parent, name };
}
function permFor(username, p) {
  const user = userStore[username];
  if (!user) return 'ro';
  const target = '/' + splitPath(p).join('/');
  let best = null;
  for (const key of Object.keys(user.overrides)) {
    if (target === key || target.startsWith(key + '/')) {
      if (!best || key.length > best.length) best = key;
    }
  }
  return best ? user.overrides[best] : user.defaultPerm;
}
function publicUser(username) {
  const u = userStore[username];
  return { username, display: u.display, defaultPerm: u.defaultPerm, role: u.role };
}

/* ---------------- Util HTTP ---------------- */
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { return {}; }
}
function requireAuth(req, res) {
  const s = getSession(req);
  if (!s) { sendJson(res, 401, { error: 'belum-login', message: 'Masuk dulu untuk melihat file.' }); return null; }
  return s;
}
function requireWrite(req, res, session, targetPath) {
  // Aturan kritis mode demo: izin tulis diperiksa di server, bukan hanya UI.
  if (DEMO && permFor(session.username, targetPath) !== 'rw') {
    sendJson(res, 403, { error: 'read-only', message: 'Akun ini hanya bisa melihat dan mengunduh file di folder ini.' });
    return false;
  }
  return true;
}

/* ---------------- Klien DSM (mode asli) ---------------- */
function dsmRequest(apiPath, params, opts = {}) {
  return new Promise((resolve, reject) => {
    const base = new URL(DSM_BASE);
    const qs = new URLSearchParams(params).toString();
    const isPost = !!opts.body;
    const reqPath = apiPath + (isPost ? '' : (qs ? '?' + qs : ''));
    const lib = base.protocol === 'https:' ? https : http;
    const req = lib.request({
      hostname: base.hostname,
      port: base.port || (base.protocol === 'https:' ? 443 : 80),
      path: reqPath,
      method: isPost ? 'POST' : 'GET',
      rejectUnauthorized: false, // sertifikat self-signed umum di LAN Synology
      headers: opts.headers || (isPost ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    }, (resp) => {
      const chunks = [];
      resp.on('data', (c) => chunks.push(c));
      resp.on('end', () => resolve({ status: resp.statusCode, headers: resp.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}
async function dsmJson(apiPath, params) {
  const r = await dsmRequest(apiPath, params);
  try { return JSON.parse(r.body.toString('utf8')); } catch { return { success: false }; }
}
const FS = '/webapi/entry.cgi';
async function dsmList(session, p) {
  const segs = splitPath(p);
  if (!segs.length) {
    const data = await dsmJson(FS, { api: 'SYNO.FileStation.List', version: '2', method: 'list_share', additional: '["real_path","owner","time","perm","type"]', _sid: session.dsmSid });
    if (!data.success) throw new Error('dsm-list-share-gagal');
    return (data.data.shares || []).map((s) => ({ name: s.name, type: 'folder', modified: s.additional && s.additional.time ? s.additional.time.mtime * 1000 : null }));
  }
  const folderPath = '/' + segs.join('/');
  const data = await dsmJson(FS, { api: 'SYNO.FileStation.List', version: '2', method: 'list', folder_path: folderPath, additional: '["real_path","owner","time","perm","type","size"]', _sid: session.dsmSid });
  if (!data.success) throw new Error('dsm-list-gagal');
  return (data.data.files || []).map((f) => ({ name: f.name, type: f.isdir ? 'folder' : 'file', size: f.additional ? f.additional.size : undefined, modified: f.additional && f.additional.time ? f.additional.time.mtime * 1000 : null }));
}
// Best-effort: FileStation Upload mewajibkan multipart dengan field "file".
// Di sini multipart itu dibangun manual dari body mentah yang dikirim frontend.
async function dsmUpload(session, dirPath, name, buf) {
  const boundary = '----arsip' + crypto.randomBytes(8).toString('hex');
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return new Promise((resolve, reject) => {
    const base = new URL(DSM_BASE);
    const lib = base.protocol === 'https:' ? https : http;
    const fullPath = `${FS}?api=SYNO.FileStation.Upload&version=2&method=upload&_sid=${encodeURIComponent(session.dsmSid)}&path=${encodeURIComponent(dirPath)}&create_parents=true`;
    const req = lib.request({ hostname: base.hostname, port: base.port || (base.protocol === 'https:' ? 443 : 80), path: fullPath, method: 'POST', rejectUnauthorized: false, headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` } }, (resp) => {
      const chunks = [];
      resp.on('data', (c) => chunks.push(c));
      resp.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { resolve({ success: false }); } });
    });
    req.on('error', reject);
    req.write(head); req.write(buf); req.write(tail); req.end();
  });
}

/* ---------------- Penanganan API ---------------- */
async function handleApi(req, res, url) {
  const route = url.pathname;

  if (route === '/api/login' && req.method === 'POST') {
    const { username, password } = await readJson(req);
    if (!username || !password) return sendJson(res, 400, { error: 'kurang-data', message: 'Isi nama pengguna dan kata sandi.' });
    if (DEMO) {
      const u = userStore[username];
      if (!u || u.password !== password) return sendJson(res, 401, { error: 'login-gagal', message: 'Nama pengguna atau kata sandi tidak cocok. Periksa lagi ejaannya, lalu coba lagi.' });
      const id = newSession({ username });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': `sid_local=${id}; HttpOnly; Path=/; SameSite=Lax` });
      return res.end(JSON.stringify({ ok: true, user: publicUser(username), mode: 'demo' }));
    }
    // Mode DSM asli: teruskan ke SYNO.API.Auth, kata sandi tidak disimpan.
    try {
      const body = new URLSearchParams({ account: username, passwd: password, session: 'FileStation', format: 'sid' }).toString();
      const data = JSON.parse((await dsmRequest('/webapi/auth.cgi?api=SYNO.API.Auth&version=7&method=login', {}, { body })).body.toString('utf8'));
      if (!data.success || !data.data || !data.data.sid) return sendJson(res, 401, { error: 'login-gagal', message: 'DSM menolak masuk. Periksa nama pengguna, kata sandi, dan izin aplikasi File Station untuk akun ini.' });
      const id = newSession({ username, dsmSid: data.data.sid });
      // Peran diambil dari daftar izin (userStore) bila nama ini terdaftar
      // di sana; login-nya sendiri tetap diputuskan DSM.
      const roster = userStore[username];
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': `sid_local=${id}; HttpOnly; Path=/; SameSite=Lax` });
      return res.end(JSON.stringify({ ok: true, user: { username, display: roster ? roster.display : username, defaultPerm: roster ? roster.defaultPerm : 'rw', role: roster ? roster.role : 'user' }, mode: 'dsm' }));
    } catch {
      return sendJson(res, 502, { error: 'dsm-tidak-terjangkau', message: 'Server DSM tidak terjangkau. Periksa alamat DSM_URL dan jaringan kantor.' });
    }
  }

  if (route === '/api/logout' && req.method === 'POST') {
    const s = getSession(req);
    if (s) {
      if (!DEMO && s.dsmSid) { try { await dsmRequest('/webapi/auth.cgi?api=SYNO.API.Auth&version=7&method=logout&session=FileStation', { _sid: s.dsmSid }); } catch { /* abaikan */ } }
      sessions.delete(s.id);
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': 'sid_local=; HttpOnly; Path=/; Max-Age=0' });
    return res.end(JSON.stringify({ ok: true }));
  }

  /* ---- Endpoint publik link kirim: TANPA login, token adalah kuncinya.
   * Sengaja diletakkan sebelum requireAuth. Endpoint lain (/api/list,
   * /api/download, dst.) tetap wajib login dan tidak menerima token. */
  if (route.startsWith('/api/public/')) {
    const token = decodeURIComponent(route.slice('/api/public/'.length).split('/')[0]);
    const sub = route.slice('/api/public/'.length + token.length + 1);

    if (sub === 'info' && req.method === 'GET') {
      const chk = checkFileRequest(token);
      if (!chk.rec) return sendJson(res, chk.status, { error: chk.error, message: chk.error === 'link-tidak-berlaku' ? 'Link ini sudah tidak berlaku. Minta link baru ke pengirim permintaan.' : 'Link ini tidak ditemukan. Periksa lagi alamat link yang kamu terima.' });
      // Hanya info minimal: jangan pernah membocorkan folder tujuan / isi.
      return sendJson(res, 200, { needsPassword: !!chk.rec.passwordHash, expiresAt: chk.rec.expiresAt, maxBytes: chk.rec.maxBytes });
    }

    if (sub === 'upload' && req.method === 'POST') {
      const chk = checkFileRequest(token);
      if (!chk.rec) return sendJson(res, chk.status, { error: chk.error, message: chk.error === 'link-tidak-berlaku' ? 'Link ini sudah tidak berlaku. Minta link baru ke pengirim permintaan.' : 'Link ini tidak ditemukan. Periksa lagi alamat link yang kamu terima.' });
      const rec = chk.rec;
      if (rec.passwordHash) {
        const given = req.headers['x-link-password'];
        if (!given || hashPassword(given) !== rec.passwordHash) {
          return sendJson(res, 403, { error: 'password-salah', message: 'Kata sandi link salah. Periksa kata sandi yang diberikan bersama link ini, lalu coba lagi.' });
        }
      }
      const name = sanitizeFilename(url.searchParams.get('name') || '');
      if (!name) return sendJson(res, 400, { error: 'nama-salah', message: 'Nama file tidak valid. Ganti nama file, lalu coba lagi.' });
      const buf = await readBody(req);
      if (buf.length > rec.maxBytes) {
        return sendJson(res, 413, { error: 'file-terlalu-besar', message: 'File ini lebih besar dari batas link. Kecilkan file atau minta link dengan batas lebih besar.' });
      }
      if (DEMO) {
        const target = findNode(rec.targetPath);
        if (!target || target.type !== 'folder') return sendJson(res, 404, { error: 'tidak-ada', message: 'Folder tujuan link ini sudah tidak ada. Minta link baru ke pengirim permintaan.' });
        let inbox = target.children.find((c) => c.type === 'folder' && c.name === 'Upload anonim');
        if (!inbox) { inbox = { name: 'Upload anonim', type: 'folder', children: [], modified: Date.now() }; target.children.push(inbox); }
        // Jangan pernah menimpa: nama yang sudah ada diberi akhiran (2), (3), …
        let storedAs = name;
        if (inbox.children.some((c) => c.name === storedAs)) {
          const { stem, ext } = splitExt(name);
          let n = 2;
          while (inbox.children.some((c) => c.name === `${stem} (${n})${ext}`)) n += 1;
          storedAs = `${stem} (${n})${ext}`;
        }
        inbox.children.push({ name: storedAs, type: 'file', content: buf.toString('utf8'), size: buf.length, modified: Date.now() });
        inbox.modified = Date.now();
        rec.uploadCount += 1;
        return sendJson(res, 200, { ok: true, storedAs });
      }
      // Mode DSM: unggah memakai SID DSM milik sesi pembuat link, bila sesi
      // itu masih hidup di memori server. Tanpa sesi itu, unggahan anonim
      // tidak bisa diteruskan ke DSM.
      const creator = rec.creatorSessionId ? sessions.get(rec.creatorSessionId) : null;
      if (!creator || !creator.dsmSid) {
        return sendJson(res, 501, { error: 'dsm-session-berakhir', message: 'Sesi pembuat link di server sudah berakhir, jadi unggahan belum bisa diteruskan ke DSM. Minta pembuat link masuk lagi, lalu buat link baru.' });
      }
      try {
        const dirPath = '/' + splitPath(rec.targetPath).join('/') + '/Upload anonim';
        // Cegah timpa semampunya: periksa daftar folder inbox dulu.
        let storedAs = name;
        try {
          const existing = await dsmList({ dsmSid: creator.dsmSid }, dirPath);
          if (existing.some((e) => e.name === storedAs)) {
            const { stem, ext } = splitExt(name);
            let n = 2;
            while (existing.some((e) => e.name === `${stem} (${n})${ext}`)) n += 1;
            storedAs = `${stem} (${n})${ext}`;
          }
        } catch { /* folder inbox belum ada; dsmUpload memakai create_parents */ }
        const data = await dsmUpload({ dsmSid: creator.dsmSid }, dirPath, storedAs, buf);
        if (!data.success) return sendJson(res, 502, { error: 'dsm-gagal', message: 'DSM menolak unggahan ini. Coba lagi sebentar lagi.' });
        rec.uploadCount += 1;
        return sendJson(res, 200, { ok: true, storedAs });
      } catch { return sendJson(res, 502, { error: 'dsm-gagal', message: 'Unggahan ke DSM gagal. Coba lagi sebentar lagi.' }); }
    }

    return sendJson(res, 404, { error: 'tidak-ada', message: 'Permintaan ini tidak dikenal.' });
  }

  const session = requireAuth(req, res);
  if (!session) return;

  /* ---- Kelola link kirim (wajib login) ---- */
  if (route === '/api/file-requests' && req.method === 'POST') {
    const body = await readJson(req);
    const targetPath = String(body.path || '/');
    const expiresInHours = body.expiresInHours === undefined ? 168 : Number(body.expiresInHours);
    const maxSizeMB = body.maxSizeMB === undefined ? 50 : Number(body.maxSizeMB);
    if (!Number.isFinite(expiresInHours) || expiresInHours < 0) return sendJson(res, 400, { error: 'data-salah', message: 'Masa berlaku tidak valid. Pilih masa berlaku, lalu coba lagi.' });
    if (!Number.isFinite(maxSizeMB) || maxSizeMB <= 0) return sendJson(res, 400, { error: 'data-salah', message: 'Batas ukuran harus lebih dari 0 MB.' });
    // Hanya pemilik izin tulis di folder itu yang boleh membuat link ke sana.
    if (!requireWrite(req, res, session, targetPath)) return;
    if (DEMO) {
      const node = findNode(targetPath);
      if (!node || node.type !== 'folder') return sendJson(res, 404, { error: 'tidak-ada', message: 'Folder tujuan tidak ditemukan. Muat ulang daftar file, lalu coba lagi.' });
    }
    const token = newFileRequestToken();
    const rec = {
      token,
      targetPath: '/' + splitPath(targetPath).join('/'),
      createdBy: session.username,
      creatorSessionId: session.id,
      createdAt: Date.now(),
      // expiresInHours = 0 diterima (untuk pengujian): link langsung kedaluwarsa.
      expiresAt: Date.now() + Math.round(expiresInHours * 3600 * 1000),
      maxBytes: Math.round(maxSizeMB * 1024 * 1024),
      passwordHash: body.password ? hashPassword(body.password) : null,
      revoked: false,
      uploadCount: 0,
    };
    if (rec.targetPath === '') rec.targetPath = '/';
    fileRequests.set(token, rec);
    return sendJson(res, 200, { token, url: '/kirim/' + token, expiresAt: rec.expiresAt, maxBytes: rec.maxBytes });
  }

  if (route === '/api/file-requests' && req.method === 'GET') {
    const mine = [...fileRequests.values()]
      .filter((r) => r.createdBy === session.username)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => ({
        token: r.token, url: '/kirim/' + r.token, targetPath: r.targetPath,
        createdAt: r.createdAt, expiresAt: r.expiresAt, maxBytes: r.maxBytes,
        hasPassword: !!r.passwordHash, revoked: r.revoked, uploadCount: r.uploadCount,
      }));
    return sendJson(res, 200, { links: mine });
  }

  if (route.startsWith('/api/file-requests/') && req.method === 'DELETE') {
    const token = decodeURIComponent(route.slice('/api/file-requests/'.length));
    const rec = fileRequests.get(token);
    if (!rec) return sendJson(res, 404, { error: 'tidak-ada', message: 'Link ini tidak ditemukan.' });
    if (rec.createdBy !== session.username) return sendJson(res, 403, { error: 'bukan-pemilik', message: 'Hanya pembuat link yang bisa mencabut link ini.' });
    rec.revoked = true;
    return sendJson(res, 200, { ok: true, token });
  }

  if (route === '/api/me' && req.method === 'GET') {
    if (DEMO) return sendJson(res, 200, { user: publicUser(session.username), mode: 'demo' });
    const roster = userStore[session.username];
    return sendJson(res, 200, { user: { username: session.username, display: roster ? roster.display : session.username, defaultPerm: roster ? roster.defaultPerm : 'rw', role: roster ? roster.role : 'user' }, mode: 'dsm' });
  }

  /* ---- Kelola pengguna (khusus admin) ----
   * Di mode demo store ini adalah sumber kebenaran login + izin.
   * Di mode DSM store ini hanya daftar izin: impor TIDAK membuat akun
   * DSM, nama harus sama dengan akun DSM, izin DSM penentu akhir. */
  if (route.startsWith('/api/admin/')) {
    const caller = userStore[session.username];
    if (!caller || caller.role !== 'admin') {
      return sendJson(res, 403, { error: 'bukan-admin', message: 'Hanya pengelola (admin) yang bisa mengelola pengguna.' });
    }

    if (route === '/api/admin/users' && req.method === 'GET') {
      return sendJson(res, 200, { users: Object.values(userStore).map(publicAdminUser) });
    }

    if (route === '/api/admin/users' && req.method === 'POST') {
      const body = await readJson(req);
      const rec = {
        username: String(body.username || '').trim(),
        password: String(body.password || ''),
        display: String(body.display || '').trim() || String(body.username || '').trim(),
        defaultPerm: body.defaultPerm,
        overrides: body.overrides || {},
      };
      const invalid = validateNewUser(rec);
      if (invalid) return sendJson(res, 400, { error: 'data-salah', message: invalid });
      if (userStore[rec.username]) return sendJson(res, 409, { error: 'sudah-ada', message: 'Nama pengguna itu sudah dipakai. Pakai nama lain.' });
      userStore[rec.username] = { ...rec, role: 'user', origin: 'manual' };
      return sendJson(res, 200, { ok: true, user: publicAdminUser(userStore[rec.username]) });
    }

    if (route === '/api/admin/import' && req.method === 'POST') {
      const body = await readJson(req);
      const rows = parseCsv(body.csv || '');
      if (!rows.length) return sendJson(res, 400, { error: 'csv-kosong', message: 'Isi CSV kosong. Tempel isi CSV atau pilih file CSV dulu.' });
      const header = rows[0].map((h) => h.trim().toLowerCase());
      const HEADERS = {
        en: ['username', 'password', 'display', 'default_perm', 'override_folder', 'override_perm'],
        id: ['nama_pengguna', 'kata_sandi', 'nama', 'izin_bawaan', 'folder_khusus', 'izin_folder_khusus'],
      };
      const isHeader = (want) => want.length === header.length && want.every((h, i) => h === header[i]);
      if (!isHeader(HEADERS.en) && !isHeader(HEADERS.id)) {
        return sendJson(res, 400, { error: 'header-salah', message: 'Baris pertama CSV harus berisi judul kolom: username,password,display,default_perm,override_folder,override_perm (atau versi bahasa Indonesianya).' });
      }
      const added = [], skipped = [], errors = [];
      const seenInFile = new Set();
      for (let i = 1; i < rows.length; i++) {
        const line = i + 1; // nomor baris 1-based, judul kolom = baris 1
        const cells = rows[i];
        const rec = {
          username: String(cells[0] || '').trim(),
          password: String(cells[1] || ''),
          display: String(cells[2] || '').trim() || String(cells[0] || '').trim(),
          defaultPerm: String(cells[3] || '').trim().toLowerCase(),
          overrides: {},
        };
        const folderRaw = String(cells[4] || '').trim();
        const folderPerm = String(cells[5] || '').trim().toLowerCase();
        if (folderRaw) {
          const resolved = resolveFolderPath(folderRaw);
          if (!resolved) { errors.push({ line, reason: `Folder "${folderRaw}" tidak ditemukan.` }); continue; }
          if (!isPerm(folderPerm)) { errors.push({ line, reason: `Izin folder khusus harus "rw" atau "ro".` }); continue; }
          rec.overrides[resolved] = folderPerm;
        }
        if (userStore[rec.username] || seenInFile.has(rec.username)) {
          skipped.push({ line, username: rec.username, reason: 'Nama pengguna sudah ada.' });
          continue;
        }
        const invalid = validateNewUser(rec);
        if (invalid) { errors.push({ line, reason: invalid }); continue; }
        seenInFile.add(rec.username);
        userStore[rec.username] = { ...rec, role: 'user', origin: 'impor' };
        added.push(rec.username);
      }
      return sendJson(res, 200, { added, skipped, errors, total: rows.length - 1 });
    }

    if (route.startsWith('/api/admin/users/') && (req.method === 'PATCH' || req.method === 'DELETE')) {
      const targetName = decodeURIComponent(route.slice('/api/admin/users/'.length));
      const target = userStore[targetName];
      if (!target) return sendJson(res, 404, { error: 'tidak-ada', message: 'Pengguna itu tidak ditemukan.' });

      if (req.method === 'DELETE') {
        if (targetName === session.username) return sendJson(res, 400, { error: 'admin-sendiri', message: 'Kamu tidak bisa menghapus akunmu sendiri.' });
        if (target.origin === 'contoh') return sendJson(res, 400, { error: 'pengguna-contoh', message: 'Pengguna contoh bawaan tidak bisa dihapus.' });
        delete userStore[targetName];
        // Cabut sesi pengguna yang dihapus supaya tidak bisa lanjut masuk.
        for (const [sid, s] of sessions) if (s.username === targetName) sessions.delete(sid);
        return sendJson(res, 200, { ok: true, username: targetName });
      }

      // PATCH
      const body = await readJson(req);
      const isSelf = targetName === session.username;
      if (isSelf && (body.role !== undefined || body.defaultPerm === 'ro')) {
        return sendJson(res, 400, { error: 'admin-sendiri', message: 'Admin tidak bisa menurunkan izin atau peran akunnya sendiri.' });
      }
      if (body.defaultPerm !== undefined && !isPerm(body.defaultPerm)) {
        return sendJson(res, 400, { error: 'data-salah', message: 'Izin bawaan harus "rw" atau "ro".' });
      }
      if (body.password !== undefined && String(body.password).length < 6) {
        return sendJson(res, 400, { error: 'data-salah', message: 'Kata sandi harus minimal 6 karakter.' });
      }
      if (body.overrides !== undefined) {
        const invalid = validateOverrides(body.overrides);
        if (invalid) return sendJson(res, 400, { error: 'data-salah', message: invalid });
      }
      if (body.display !== undefined) target.display = String(body.display).trim() || target.display;
      if (body.defaultPerm !== undefined) target.defaultPerm = body.defaultPerm;
      if (body.overrides !== undefined) target.overrides = { ...body.overrides };
      if (body.password !== undefined) target.password = String(body.password);
      return sendJson(res, 200, { ok: true, user: publicAdminUser(target) });
    }

    return sendJson(res, 404, { error: 'tidak-ada', message: 'Permintaan ini tidak dikenal.' });
  }

  if (route === '/api/list' && req.method === 'GET') {
    const p = url.searchParams.get('path') || '/';
    if (DEMO) {
      const node = findNode(p);
      if (!node || node.type !== 'folder') return sendJson(res, 404, { error: 'tidak-ada', message: 'Folder ini tidak ditemukan. Muat ulang halaman untuk melihat daftar terbaru.' });
      const entries = node.children.map((c) => ({
        name: c.name, type: c.type, size: c.type === 'file' ? c.size : undefined,
        modified: c.modified, perm: permFor(session.username, (p === '/' ? '' : p) + '/' + c.name),
      })).sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, 'id') : a.type === 'folder' ? -1 : 1));
      return sendJson(res, 200, { path: p, perm: permFor(session.username, p), entries });
    }
    try {
      const entries = await dsmList(session, p);
      // Izin mode DSM ditegakkan DSM; UI menampilkan kontrol tulis secara
      // optimistis dan DSM menolak bila akun ternyata hanya-read.
      return sendJson(res, 200, { path: p, perm: 'rw', entries });
    } catch { return sendJson(res, 502, { error: 'dsm-gagal', message: 'DSM gagal memberikan daftar file. Coba lagi sebentar lagi.' }); }
  }

  if (route === '/api/download' && req.method === 'GET') {
    const p = url.searchParams.get('path') || '';
    if (DEMO) {
      const node = findNode(p);
      if (!node || node.type !== 'file') return sendJson(res, 404, { error: 'tidak-ada', message: 'File ini tidak ditemukan.' });
      const isPdfPlaceholder = node.content.startsWith('%PDF-placeholder');
      res.writeHead(200, {
        'Content-Type': isPdfPlaceholder ? 'application/pdf' : 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(node.name)}"`,
      });
      return res.end(isPdfPlaceholder ? node.content.replace('%PDF-placeholder', '') : node.content);
    }
    try {
      const qs = new URLSearchParams({ api: 'SYNO.FileStation.Download', version: '2', method: 'download', path: '/' + splitPath(p).join('/'), mode: 'download', _sid: session.dsmSid }).toString();
      const r = await dsmRequest(FS + '?' + qs, {});
      res.writeHead(200, { 'Content-Type': (r.headers && r.headers['content-type']) || 'application/octet-stream', 'Content-Disposition': `attachment; filename="${encodeURIComponent(splitPath(p).pop() || 'file')}"` });
      return res.end(r.body);
    } catch { return sendJson(res, 502, { error: 'dsm-gagal', message: 'Unduhan gagal. Coba lagi sebentar lagi.' }); }
  }

  if (route === '/api/upload' && req.method === 'POST') {
    // Kontrak unggah: body mentah, nama file lewat query ?path=&name=
    const dir = url.searchParams.get('path') || '/';
    const name = (url.searchParams.get('name') || '').trim();
    if (!name || name.includes('/') || name.includes('\\')) return sendJson(res, 400, { error: 'nama-salah', message: 'Nama file tidak valid. Ganti nama file, lalu coba lagi.' });
    if (!requireWrite(req, res, session, dir)) return;
    const buf = await readBody(req);
    if (DEMO) {
      const parent = findNode(dir);
      if (!parent || parent.type !== 'folder') return sendJson(res, 404, { error: 'tidak-ada', message: 'Folder tujuan tidak ditemukan.' });
      const existing = parent.children.find((c) => c.name === name);
      const text = buf.toString('utf8');
      if (existing && existing.type === 'file') { existing.content = text; existing.size = buf.length; existing.modified = Date.now(); }
      else parent.children.push({ name, type: 'file', content: text, size: buf.length, modified: Date.now() });
      return sendJson(res, 200, { ok: true, name });
    }
    try {
      const data = await dsmUpload(session, '/' + splitPath(dir).join('/'), name, buf);
      if (!data.success) return sendJson(res, 403, { error: 'ditolak-dsm', message: 'DSM menolak unggahan ini. Akun ini mungkin hanya boleh melihat dan mengunduh di folder ini.' });
      return sendJson(res, 200, { ok: true, name });
    } catch { return sendJson(res, 502, { error: 'dsm-gagal', message: 'Unggahan ke DSM gagal. Coba lagi sebentar lagi.' }); }
  }

  if (route === '/api/folder' && req.method === 'POST') {
    const { path: dir, name } = await readJson(req);
    const clean = String(name || '').trim();
    if (!clean || clean.includes('/')) return sendJson(res, 400, { error: 'nama-salah', message: 'Isi nama folder tanpa tanda garis miring.' });
    if (!requireWrite(req, res, session, dir || '/')) return;
    if (DEMO) {
      const parent = findNode(dir || '/');
      if (!parent || parent.type !== 'folder') return sendJson(res, 404, { error: 'tidak-ada', message: 'Folder induk tidak ditemukan.' });
      if (parent.children.some((c) => c.name === clean)) return sendJson(res, 409, { error: 'sudah-ada', message: 'Sudah ada file atau folder dengan nama itu. Pakai nama lain.' });
      parent.children.push({ name: clean, type: 'folder', children: [], modified: Date.now() });
      return sendJson(res, 200, { ok: true, name: clean });
    }
    try {
      const data = await dsmJson(FS, { api: 'SYNO.FileStation.CreateFolder', version: '2', method: 'create', folder_path: '/' + splitPath(dir || '/').join('/'), name: clean, _sid: session.dsmSid });
      if (!data.success) return sendJson(res, 403, { error: 'ditolak-dsm', message: 'DSM menolak membuat folder di sini. Akun ini mungkin hanya boleh melihat dan mengunduh.' });
      return sendJson(res, 200, { ok: true, name: clean });
    } catch { return sendJson(res, 502, { error: 'dsm-gagal', message: 'DSM tidak terjangkau. Coba lagi sebentar lagi.' }); }
  }

  if (route === '/api/rename' && req.method === 'POST') {
    const { path: p, newName } = await readJson(req);
    const clean = String(newName || '').trim();
    if (!p || !clean || clean.includes('/')) return sendJson(res, 400, { error: 'nama-salah', message: 'Isi nama baru tanpa tanda garis miring.' });
    if (!requireWrite(req, res, session, p)) return;
    if (DEMO) {
      const { parent, name } = findParent(p);
      const node = parent && parent.children.find((c) => c.name === name);
      if (!node) return sendJson(res, 404, { error: 'tidak-ada', message: 'File ini tidak ditemukan. Muat ulang daftar file.' });
      if (parent.children.some((c) => c.name === clean && c !== node)) return sendJson(res, 409, { error: 'sudah-ada', message: 'Sudah ada nama itu di folder ini. Pakai nama lain.' });
      node.name = clean; node.modified = Date.now();
      return sendJson(res, 200, { ok: true, name: clean });
    }
    try {
      const segs = splitPath(p);
      const data = await dsmJson(FS, { api: 'SYNO.FileStation.Rename', version: '2', method: 'rename', path: '/' + segs.join('/'), name: clean, _sid: session.dsmSid });
      if (!data.success) return sendJson(res, 403, { error: 'ditolak-dsm', message: 'DSM menolak mengganti nama di sini.' });
      return sendJson(res, 200, { ok: true, name: clean });
    } catch { return sendJson(res, 502, { error: 'dsm-gagal', message: 'DSM tidak terjangkau. Coba lagi sebentar lagi.' }); }
  }

  if (route === '/api/delete' && req.method === 'POST') {
    const { path: p } = await readJson(req);
    if (!p || p === '/') return sendJson(res, 400, { error: 'nama-salah', message: 'Pilih file atau folder yang akan dihapus.' });
    if (!requireWrite(req, res, session, p)) return;
    if (DEMO) {
      const { parent, name } = findParent(p);
      const idx = parent ? parent.children.findIndex((c) => c.name === name) : -1;
      if (idx < 0) return sendJson(res, 404, { error: 'tidak-ada', message: 'File ini tidak ditemukan. Muat ulang daftar file.' });
      parent.children.splice(idx, 1);
      return sendJson(res, 200, { ok: true });
    }
    try {
      // Best-effort: Delete di DSM berjalan sebagai tugas asinkron (start).
      const data = await dsmJson(FS, { api: 'SYNO.FileStation.Delete', version: '2', method: 'start', path: '/' + splitPath(p).join('/'), recursive: 'true', _sid: session.dsmSid });
      if (!data.success) return sendJson(res, 403, { error: 'ditolak-dsm', message: 'DSM menolak menghapus di sini.' });
      return sendJson(res, 200, { ok: true });
    } catch { return sendJson(res, 502, { error: 'dsm-gagal', message: 'DSM tidak terjangkau. Coba lagi sebentar lagi.' }); }
  }

  return sendJson(res, 404, { error: 'tidak-ada', message: 'Permintaan ini tidak dikenal.' });
}

/* ---------------- File statis ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
function serveStatic(req, res, url) {
  let rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
  const full = path.join(PUBLIC_DIR, rel);
  if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Halaman tidak ditemukan.');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else if (url.pathname.startsWith('/kirim/')) {
      // Halaman publik pengirim file: token dibaca kirim.js dari alamat.
      const full = path.join(PUBLIC_DIR, 'kirim.html');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(full).pipe(res);
    }
    else serveStatic(req, res, url);
  } catch (err) {
    if (!res.headersSent) sendJson(res, 500, { error: 'server', message: 'Terjadi gangguan di server. Coba lagi sebentar lagi.' });
    console.error(err);
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Arsip Kantor berjalan di http://localhost:${PORT}`);
    console.log(DEMO
      ? 'Mode aktif: DEMO (data contoh di memori, DSM tidak dihubungi). Set DSM_URL untuk mode DSM asli.'
      : `Mode aktif: DSM ASLI -> ${DSM_BASE}`);
  });
}
module.exports = server;
