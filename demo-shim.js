'use strict';
/*
 * Arsip Kantor — demo statis untuk GitHub Pages.
 *
 * Di versi Node, semua panggilan /api/* dijawab server.js (mode demo).
 * Di GitHub Pages tidak ada server, jadi file ini meniru persis semantik
 * API demo server.js di dalam browser:
 *  - Pengguna demo: admin/admin123 (pengelola), editor/editor123
 *    (rw semua), viewer/viewer123 (ro semua), keuangan/keuangan123
 *    (ro, kecuali rw di /Keuangan 2026). Pengguna disimpan di store
 *    yang bisa diubah admin (tambah/impor/ubah izin/hapus) dan ikut
 *    tersimpan di localStorage; API /api/admin/* meniru server.js.
 *  - Tulis dari konteks read-only -> 403 {error:"read-only"}.
 *  - Link kirim (file-request): buat hanya bila boleh tulis (selain itu
 *    403), token acak, kedaluwarsa (0 jam = langsung kedaluwarsa -> 410),
 *    kata sandi diperiksa dari header x-link-password (403
 *    "password-salah"), ukuran maksimum -> 413, unggahan masuk ke
 *    "<folder tujuan>/Upload anonim" dan tidak pernah menimpa
 *    ("nama (2).ext"), info publik hanya mengembalikan
 *    needsPassword/expiresAt/maxBytes.
 *
 * Seluruh keadaan (pohon file termasuk isi file teks hasil unggahan,
 * sesi pengguna, dan record link kirim) disimpan di localStorage
 * dengan satu kunci di bawah. Data hanya ada di browser ini.
 */
(function () {
  var STORAGE_KEY = 'arsipKantorDemoV1';
  var nativeFetch = window.fetch.bind(window);

  /* ---------------- Penyimpanan pengguna (sama seperti server.js) ---------------- */
  function seedUsers() {
    return {
      admin:    { username: 'admin',    password: 'admin123',    display: 'Admin',            role: 'admin', defaultPerm: 'rw', overrides: {},                        origin: 'contoh' },
      editor:   { username: 'editor',   password: 'editor123',   display: 'Editor (contoh)',   role: 'user',  defaultPerm: 'rw', overrides: {},                        origin: 'contoh' },
      viewer:   { username: 'viewer',   password: 'viewer123',   display: 'Viewer (contoh)',   role: 'user',  defaultPerm: 'ro', overrides: {},                        origin: 'contoh' },
      keuangan: { username: 'keuangan', password: 'keuangan123', display: 'Keuangan (contoh)', role: 'user',  defaultPerm: 'ro', overrides: { '/Keuangan 2026': 'rw' }, origin: 'contoh' },
    };
  }
  var USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;
  function isPerm(v) { return v === 'rw' || v === 'ro'; }
  function validateNewUser(rec) {
    if (!rec.username || !USERNAME_RE.test(rec.username)) return 'Nama pengguna harus 3–32 karakter: huruf, angka, titik, garis bawah, atau tanda hubung.';
    if (!rec.password || String(rec.password).length < 6) return 'Kata sandi harus minimal 6 karakter.';
    if (!isPerm(rec.defaultPerm)) return 'Izin bawaan harus "rw" atau "ro".';
    var keys = Object.keys(rec.overrides || {});
    for (var i = 0; i < keys.length; i++) {
      if (!isPerm(rec.overrides[keys[i]])) return 'Izin folder "' + keys[i] + '" harus "rw" atau "ro".';
      var node = findNode(keys[i]);
      if (!node || node.type !== 'folder') return 'Folder "' + keys[i] + '" tidak ditemukan.';
    }
    return null;
  }
  function validateOverrides(overrides) {
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return 'Daftar izin folder tidak valid.';
    var keys = Object.keys(overrides);
    for (var i = 0; i < keys.length; i++) {
      if (!isPerm(overrides[keys[i]])) return 'Izin folder "' + keys[i] + '" harus "rw" atau "ro".';
      var node = findNode(keys[i]);
      if (!node || node.type !== 'folder') return 'Folder "' + keys[i] + '" tidak ditemukan.';
    }
    return null;
  }
  function publicAdminUser(u) {
    // Daftar untuk admin: TANPA kata sandi, jangan pernah ditambah.
    var ov = {};
    Object.keys(u.overrides || {}).forEach(function (k) { ov[k] = u.overrides[k]; });
    return { username: u.username, display: u.display, role: u.role, defaultPerm: u.defaultPerm, overrides: ov, origin: u.origin };
  }
  /* Parser CSV kecil (RFC 4180-ish) — sama seperti server.js. */
  function parseCsv(text) {
    var rows = [];
    var row = [], field = '', inQuotes = false;
    var src = String(text || '').replace(/^\uFEFF/, '');
    for (var i = 0; i < src.length; i++) {
      var c = src[i];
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
    return rows.filter(function (r) { return !(r.length === 1 && r[0].trim() === ''); });
  }
  function resolveFolderPath(raw) {
    var clean = String(raw || '').trim();
    if (!clean) return null;
    var candidate = clean.charAt(0) === '/' ? '/' + splitPath(clean).join('/') : '/' + clean;
    var node = findNode(candidate);
    return node && node.type === 'folder' ? candidate : null;
  }

  /* ---------------- Pohon file contoh (sama seperti server.js) ---------------- */
  function seedTree() {
    var stamp = Date.now();
    function folder(name, children) {
      stamp -= 60000;
      return { name: name, type: 'folder', children: children || [], modified: stamp };
    }
    function file(name, content) {
      stamp -= 45000;
      return { name: name, type: 'file', content: content, size: utf8Length(content), modified: stamp };
    }
    return folder('', [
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
  }
  function utf8Length(s) { return new TextEncoder().encode(String(s)).length; }

  /* ---------------- Keadaan persisten ---------------- */
  var state;
  function loadState() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.tree && Array.isArray(parsed.requests)) {
          // Migrasi: state lama belum punya store pengguna — tanam
          // pengguna contoh, pertahankan pohon file/sesi/link yang ada.
          if (!parsed.users || typeof parsed.users !== 'object') parsed.users = seedUsers();
          return parsed;
        }
      }
    } catch (e) { /* data rusak -> tanam ulang */ }
    return { tree: seedTree(), sessionUser: null, requests: [], users: seedUsers() };
  }
  function saveState() {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* penyimpanan penuh/diblokir */ }
  }
  state = loadState();

  /* ---------------- Util pohon & izin (meniru server.js) ---------------- */
  function splitPath(p) {
    return String(p || '/').split('/').filter(Boolean).map(function (s) {
      try { return decodeURIComponent(s); } catch (e) { return s; }
    });
  }
  function findNode(p) {
    var node = state.tree;
    var segs = splitPath(p);
    for (var i = 0; i < segs.length; i++) {
      if (!node || node.type !== 'folder') return null;
      var found = null;
      for (var j = 0; j < node.children.length; j++) {
        if (node.children[j].name === segs[i]) { found = node.children[j]; break; }
      }
      node = found;
    }
    return node;
  }
  function findParent(p) {
    var segs = splitPath(p);
    var name = segs.pop();
    var parent = findNode('/' + segs.join('/'));
    return { parent: parent, name: name };
  }
  function permFor(username, p) {
    var user = state.users[username];
    if (!user) return 'ro';
    var target = '/' + splitPath(p).join('/');
    var best = null;
    Object.keys(user.overrides).forEach(function (key) {
      if (target === key || target.indexOf(key + '/') === 0) {
        if (!best || key.length > best.length) best = key;
      }
    });
    return best ? user.overrides[best] : user.defaultPerm;
  }
  function publicUser(username) {
    var u = state.users[username];
    return { username: username, display: u.display, defaultPerm: u.defaultPerm, role: u.role };
  }
  function sanitizeFilename(raw) {
    var base = String(raw || '').split(/[\\/]/).pop().trim().replace(/^\.+/, '');
    return base;
  }
  function splitExt(name) {
    var i = name.lastIndexOf('.');
    return i > 0 ? { stem: name.slice(0, i), ext: name.slice(i) } : { stem: name, ext: '' };
  }
  function newToken() {
    var bytes = new Uint8Array(24);
    window.crypto.getRandomValues(bytes);
    var bin = '';
    bytes.forEach(function (b) { bin += String.fromCharCode(b); });
    return window.btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  async function hashPassword(pw) {
    var buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(pw)));
    return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  /* ---------------- Util respons & permintaan ---------------- */
  function jsonRes(status, obj) {
    return new Response(JSON.stringify(obj), {
      status: status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  function getHeader(headers, name) {
    if (!headers) return null;
    if (typeof headers.get === 'function') return headers.get(name);
    var lower = name.toLowerCase();
    for (var k in headers) { if (k.toLowerCase() === lower) return headers[k]; }
    return null;
  }
  async function readJsonBody(opts) {
    if (!opts.body) return {};
    if (typeof opts.body === 'string') {
      try { return JSON.parse(opts.body); } catch (e) { return {}; }
    }
    if (typeof opts.body.text === 'function') {
      try { return JSON.parse(await opts.body.text()); } catch (e) { return {}; }
    }
    return {};
  }
  async function readRawBody(opts) {
    var body = opts.body;
    if (!body) return { text: '', size: 0 };
    if (typeof body === 'string') return { text: body, size: utf8Length(body) };
    if (typeof body.text === 'function') {
      var text = await body.text();
      return { text: text, size: typeof body.size === 'number' ? body.size : utf8Length(text) };
    }
    return { text: String(body), size: utf8Length(String(body)) };
  }

  var READ_ONLY_RES = function () {
    return jsonRes(403, { error: 'read-only', message: 'Akun ini hanya bisa melihat dan mengunduh file di folder ini.' });
  };
  function requireSession() {
    return state.sessionUser && state.users[state.sessionUser] ? state.sessionUser : null;
  }
  function notLoggedIn() {
    return jsonRes(401, { error: 'belum-login', message: 'Masuk dulu untuk melihat file.' });
  }

  /* ---------------- Link kirim ---------------- */
  function findRequest(token) {
    for (var i = 0; i < state.requests.length; i++) {
      if (state.requests[i].token === token) return state.requests[i];
    }
    return null;
  }
  function checkFileRequest(token) {
    var rec = token ? findRequest(token) : null;
    if (!rec) return { status: 404, error: 'tidak-ditemukan' };
    if (rec.revoked || rec.expiresAt <= Date.now()) return { status: 410, error: 'link-tidak-berlaku' };
    return { rec: rec };
  }
  function publicLinkError(chk) {
    return jsonRes(chk.status, {
      error: chk.error,
      message: chk.error === 'link-tidak-berlaku'
        ? 'Link ini sudah tidak berlaku. Minta link baru ke pengirim permintaan.'
        : 'Link ini tidak ditemukan. Periksa lagi alamat link yang kamu terima.',
    });
  }
  // PAGES: app.js menampilkan window.location.origin + data.url di versi
  // Node (url diawali "/"). Di Pages, url dibuat relatif tanpa garis miring
  // depan dan app.js (patch Pages) me-resolve-nya terhadap alamat halaman,
  // supaya bekerja juga di subpath proyek (mis. /synology-drive-mvp/).
  function requestUrl(token) { return 'kirim.html?token=' + token; }

  /* ---------------- Penanganan API demo ---------------- */
  async function handleApi(route, searchParams, opts) {
    var method = (opts.method || 'GET').toUpperCase();

    if (route === '/api/login' && method === 'POST') {
      var cred = await readJsonBody(opts);
      if (!cred.username || !cred.password) return jsonRes(400, { error: 'kurang-data', message: 'Isi nama pengguna dan kata sandi.' });
      var u = state.users[cred.username];
      if (!u || u.password !== cred.password) {
        return jsonRes(401, { error: 'login-gagal', message: 'Nama pengguna atau kata sandi tidak cocok. Periksa lagi ejaannya, lalu coba lagi.' });
      }
      state.sessionUser = cred.username;
      saveState();
      return jsonRes(200, { ok: true, user: publicUser(cred.username), mode: 'demo' });
    }

    if (route === '/api/logout' && method === 'POST') {
      state.sessionUser = null;
      saveState();
      return jsonRes(200, { ok: true });
    }

    /* Endpoint publik link kirim: tanpa login, sebelum pemeriksaan sesi. */
    if (route.indexOf('/api/public/') === 0) {
      var rest = route.slice('/api/public/'.length);
      var token = decodeURIComponent(rest.split('/')[0]);
      var sub = rest.slice(rest.split('/')[0].length + 1);

      if (sub === 'info' && method === 'GET') {
        var chkInfo = checkFileRequest(token);
        if (!chkInfo.rec) return publicLinkError(chkInfo);
        // Hanya info minimal — tidak pernah membocorkan folder tujuan / isi.
        return jsonRes(200, { needsPassword: !!chkInfo.rec.passwordHash, expiresAt: chkInfo.rec.expiresAt, maxBytes: chkInfo.rec.maxBytes });
      }

      if (sub === 'upload' && method === 'POST') {
        var chkUp = checkFileRequest(token);
        if (!chkUp.rec) return publicLinkError(chkUp);
        var rec = chkUp.rec;
        if (rec.passwordHash) {
          var given = getHeader(opts.headers, 'x-link-password');
          if (!given || (await hashPassword(given)) !== rec.passwordHash) {
            return jsonRes(403, { error: 'password-salah', message: 'Kata sandi link salah. Periksa kata sandi yang diberikan bersama link ini, lalu coba lagi.' });
          }
        }
        var name = sanitizeFilename(searchParams.get('name') || '');
        if (!name) return jsonRes(400, { error: 'nama-salah', message: 'Nama file tidak valid. Ganti nama file, lalu coba lagi.' });
        var raw = await readRawBody(opts);
        if (raw.size > rec.maxBytes) {
          return jsonRes(413, { error: 'file-terlalu-besar', message: 'File ini lebih besar dari batas link. Kecilkan file atau minta link dengan batas lebih besar.' });
        }
        var target = findNode(rec.targetPath);
        if (!target || target.type !== 'folder') {
          return jsonRes(404, { error: 'tidak-ada', message: 'Folder tujuan link ini sudah tidak ada. Minta link baru ke pengirim permintaan.' });
        }
        var inbox = null;
        target.children.forEach(function (c) { if (c.type === 'folder' && c.name === 'Upload anonim') inbox = c; });
        if (!inbox) {
          inbox = { name: 'Upload anonim', type: 'folder', children: [], modified: Date.now() };
          target.children.push(inbox);
        }
        var storedAs = name;
        var exists = function (n) { return inbox.children.some(function (c) { return c.name === n; }); };
        if (exists(storedAs)) {
          var parts = splitExt(name);
          var n = 2;
          while (exists(parts.stem + ' (' + n + ')' + parts.ext)) n += 1;
          storedAs = parts.stem + ' (' + n + ')' + parts.ext;
        }
        inbox.children.push({ name: storedAs, type: 'file', content: raw.text, size: raw.size, modified: Date.now() });
        inbox.modified = Date.now();
        rec.uploadCount += 1;
        saveState();
        return jsonRes(200, { ok: true, storedAs: storedAs });
      }

      return jsonRes(404, { error: 'tidak-ada', message: 'Permintaan ini tidak dikenal.' });
    }

    var username = requireSession();
    if (!username) return notLoggedIn();

    /* ---- Kelola pengguna (khusus admin) — meniru server.js ---- */
    if (route.indexOf('/api/admin/') === 0) {
      var caller = state.users[username];
      if (!caller || caller.role !== 'admin') {
        return jsonRes(403, { error: 'bukan-admin', message: 'Hanya pengelola (admin) yang bisa mengelola pengguna.' });
      }

      if (route === '/api/admin/users' && method === 'GET') {
        return jsonRes(200, { users: Object.keys(state.users).map(function (k) { return publicAdminUser(state.users[k]); }) });
      }

      if (route === '/api/admin/users' && method === 'POST') {
        var nBody = await readJsonBody(opts);
        var nRec = {
          username: String(nBody.username || '').trim(),
          password: String(nBody.password || ''),
          display: String(nBody.display || '').trim() || String(nBody.username || '').trim(),
          defaultPerm: nBody.defaultPerm,
          overrides: nBody.overrides || {},
        };
        var nInvalid = validateNewUser(nRec);
        if (nInvalid) return jsonRes(400, { error: 'data-salah', message: nInvalid });
        if (state.users[nRec.username]) return jsonRes(409, { error: 'sudah-ada', message: 'Nama pengguna itu sudah dipakai. Pakai nama lain.' });
        nRec.role = 'user'; nRec.origin = 'manual';
        state.users[nRec.username] = nRec;
        saveState();
        return jsonRes(200, { ok: true, user: publicAdminUser(nRec) });
      }

      if (route === '/api/admin/import' && method === 'POST') {
        var iBody = await readJsonBody(opts);
        var rows = parseCsv(iBody.csv || '');
        if (!rows.length) return jsonRes(400, { error: 'csv-kosong', message: 'Isi CSV kosong. Tempel isi CSV atau pilih file CSV dulu.' });
        var header = rows[0].map(function (h) { return h.trim().toLowerCase(); });
        var HEAD_EN = ['username', 'password', 'display', 'default_perm', 'override_folder', 'override_perm'];
        var HEAD_ID = ['nama_pengguna', 'kata_sandi', 'nama', 'izin_bawaan', 'folder_khusus', 'izin_folder_khusus'];
        var isHeader = function (want) {
          return want.length === header.length && want.every(function (h, i) { return h === header[i]; });
        };
        if (!isHeader(HEAD_EN) && !isHeader(HEAD_ID)) {
          return jsonRes(400, { error: 'header-salah', message: 'Baris pertama CSV harus berisi judul kolom: username,password,display,default_perm,override_folder,override_perm (atau versi bahasa Indonesianya).' });
        }
        var added = [], skipped = [], errors = [];
        var seenInFile = {};
        for (var ri = 1; ri < rows.length; ri++) {
          var line = ri + 1; // nomor baris 1-based, judul kolom = baris 1
          var cells = rows[ri];
          var iRec = {
            username: String(cells[0] || '').trim(),
            password: String(cells[1] || ''),
            display: String(cells[2] || '').trim() || String(cells[0] || '').trim(),
            defaultPerm: String(cells[3] || '').trim().toLowerCase(),
            overrides: {},
          };
          var folderRaw = String(cells[4] || '').trim();
          var folderPerm = String(cells[5] || '').trim().toLowerCase();
          if (folderRaw) {
            var resolved = resolveFolderPath(folderRaw);
            if (!resolved) { errors.push({ line: line, reason: 'Folder "' + folderRaw + '" tidak ditemukan.' }); continue; }
            if (!isPerm(folderPerm)) { errors.push({ line: line, reason: 'Izin folder khusus harus "rw" atau "ro".' }); continue; }
            iRec.overrides[resolved] = folderPerm;
          }
          if (state.users[iRec.username] || seenInFile[iRec.username]) {
            skipped.push({ line: line, username: iRec.username, reason: 'Nama pengguna sudah ada.' });
            continue;
          }
          var iInvalid = validateNewUser(iRec);
          if (iInvalid) { errors.push({ line: line, reason: iInvalid }); continue; }
          seenInFile[iRec.username] = true;
          iRec.role = 'user'; iRec.origin = 'impor';
          state.users[iRec.username] = iRec;
          added.push(iRec.username);
        }
        saveState();
        return jsonRes(200, { added: added, skipped: skipped, errors: errors, total: rows.length - 1 });
      }

      if (route.indexOf('/api/admin/users/') === 0 && (method === 'PATCH' || method === 'DELETE')) {
        var targetName = decodeURIComponent(route.slice('/api/admin/users/'.length));
        var target = state.users[targetName];
        if (!target) return jsonRes(404, { error: 'tidak-ada', message: 'Pengguna itu tidak ditemukan.' });

        if (method === 'DELETE') {
          if (targetName === username) return jsonRes(400, { error: 'admin-sendiri', message: 'Kamu tidak bisa menghapus akunmu sendiri.' });
          if (target.origin === 'contoh') return jsonRes(400, { error: 'pengguna-contoh', message: 'Pengguna contoh bawaan tidak bisa dihapus.' });
          delete state.users[targetName];
          if (state.sessionUser === targetName) state.sessionUser = null;
          saveState();
          return jsonRes(200, { ok: true, username: targetName });
        }

        var pBody = await readJsonBody(opts);
        var isSelf = targetName === username;
        if (isSelf && (pBody.role !== undefined || pBody.defaultPerm === 'ro')) {
          return jsonRes(400, { error: 'admin-sendiri', message: 'Admin tidak bisa menurunkan izin atau peran akunnya sendiri.' });
        }
        if (pBody.defaultPerm !== undefined && !isPerm(pBody.defaultPerm)) {
          return jsonRes(400, { error: 'data-salah', message: 'Izin bawaan harus "rw" atau "ro".' });
        }
        if (pBody.password !== undefined && String(pBody.password).length < 6) {
          return jsonRes(400, { error: 'data-salah', message: 'Kata sandi harus minimal 6 karakter.' });
        }
        if (pBody.overrides !== undefined) {
          var pInvalid = validateOverrides(pBody.overrides);
          if (pInvalid) return jsonRes(400, { error: 'data-salah', message: pInvalid });
        }
        if (pBody.display !== undefined) target.display = String(pBody.display).trim() || target.display;
        if (pBody.defaultPerm !== undefined) target.defaultPerm = pBody.defaultPerm;
        if (pBody.overrides !== undefined) {
          var newOv = {};
          Object.keys(pBody.overrides).forEach(function (k) { newOv[k] = pBody.overrides[k]; });
          target.overrides = newOv;
        }
        if (pBody.password !== undefined) target.password = String(pBody.password);
        saveState();
        return jsonRes(200, { ok: true, user: publicAdminUser(target) });
      }

      return jsonRes(404, { error: 'tidak-ada', message: 'Permintaan ini tidak dikenal.' });
    }

    /* Kelola link kirim (wajib login) */
    if (route === '/api/file-requests' && method === 'POST') {
      var body = await readJsonBody(opts);
      var targetPath = String(body.path || '/');
      var expiresInHours = body.expiresInHours === undefined ? 168 : Number(body.expiresInHours);
      var maxSizeMB = body.maxSizeMB === undefined ? 50 : Number(body.maxSizeMB);
      if (!Number.isFinite(expiresInHours) || expiresInHours < 0) return jsonRes(400, { error: 'data-salah', message: 'Masa berlaku tidak valid. Pilih masa berlaku, lalu coba lagi.' });
      if (!Number.isFinite(maxSizeMB) || maxSizeMB <= 0) return jsonRes(400, { error: 'data-salah', message: 'Batas ukuran harus lebih dari 0 MB.' });
      if (permFor(username, targetPath) !== 'rw') return READ_ONLY_RES();
      var destNode = findNode(targetPath);
      if (!destNode || destNode.type !== 'folder') return jsonRes(404, { error: 'tidak-ada', message: 'Folder tujuan tidak ditemukan. Muat ulang daftar file, lalu coba lagi.' });
      var newTok = newToken();
      var newRec = {
        token: newTok,
        targetPath: '/' + splitPath(targetPath).join('/'),
        createdBy: username,
        createdAt: Date.now(),
        expiresAt: Date.now() + Math.round(expiresInHours * 3600 * 1000),
        maxBytes: Math.round(maxSizeMB * 1024 * 1024),
        passwordHash: body.password ? await hashPassword(body.password) : null,
        revoked: false,
        uploadCount: 0,
      };
      if (newRec.targetPath === '') newRec.targetPath = '/';
      state.requests.push(newRec);
      saveState();
      return jsonRes(200, { token: newTok, url: requestUrl(newTok), expiresAt: newRec.expiresAt, maxBytes: newRec.maxBytes });
    }

    if (route === '/api/file-requests' && method === 'GET') {
      var mine = state.requests
        .filter(function (r) { return r.createdBy === username; })
        .sort(function (a, b) { return b.createdAt - a.createdAt; })
        .map(function (r) {
          return {
            token: r.token, url: requestUrl(r.token), targetPath: r.targetPath,
            createdAt: r.createdAt, expiresAt: r.expiresAt, maxBytes: r.maxBytes,
            hasPassword: !!r.passwordHash, revoked: r.revoked, uploadCount: r.uploadCount,
          };
        });
      return jsonRes(200, { links: mine });
    }

    if (route.indexOf('/api/file-requests/') === 0 && method === 'DELETE') {
      var delToken = decodeURIComponent(route.slice('/api/file-requests/'.length));
      var delRec = findRequest(delToken);
      if (!delRec) return jsonRes(404, { error: 'tidak-ada', message: 'Link ini tidak ditemukan.' });
      if (delRec.createdBy !== username) return jsonRes(403, { error: 'bukan-pemilik', message: 'Hanya pembuat link yang bisa mencabut link ini.' });
      delRec.revoked = true;
      saveState();
      return jsonRes(200, { ok: true, token: delToken });
    }

    if (route === '/api/me' && method === 'GET') {
      return jsonRes(200, { user: publicUser(username), mode: 'demo' });
    }

    if (route === '/api/list' && method === 'GET') {
      var p = searchParams.get('path') || '/';
      var node = findNode(p);
      if (!node || node.type !== 'folder') return jsonRes(404, { error: 'tidak-ada', message: 'Folder ini tidak ditemukan. Muat ulang halaman untuk melihat daftar terbaru.' });
      var entries = node.children.map(function (c) {
        return {
          name: c.name, type: c.type, size: c.type === 'file' ? c.size : undefined,
          modified: c.modified, perm: permFor(username, (p === '/' ? '' : p) + '/' + c.name),
        };
      }).sort(function (a, b) {
        return a.type === b.type ? a.name.localeCompare(b.name, 'id') : (a.type === 'folder' ? -1 : 1);
      });
      return jsonRes(200, { path: p, perm: permFor(username, p), entries: entries });
    }

    if (route === '/api/download' && method === 'GET') {
      var dp = searchParams.get('path') || '';
      var dNode = findNode(dp);
      if (!dNode || dNode.type !== 'file') return jsonRes(404, { error: 'tidak-ada', message: 'File ini tidak ditemukan.' });
      var isPdf = dNode.content.indexOf('%PDF-placeholder') === 0;
      var dlBody = isPdf ? dNode.content.replace('%PDF-placeholder', '') : dNode.content;
      return new Response(new Blob([dlBody], { type: isPdf ? 'application/pdf' : 'text/plain; charset=utf-8' }), {
        status: 200,
        headers: {
          'Content-Type': isPdf ? 'application/pdf' : 'text/plain; charset=utf-8',
          'Content-Disposition': 'attachment; filename="' + encodeURIComponent(dNode.name) + '"',
        },
      });
    }

    if (route === '/api/upload' && method === 'POST') {
      var dir = searchParams.get('path') || '/';
      var upName = (searchParams.get('name') || '').trim();
      if (!upName || upName.indexOf('/') > -1 || upName.indexOf('\\') > -1) {
        return jsonRes(400, { error: 'nama-salah', message: 'Nama file tidak valid. Ganti nama file, lalu coba lagi.' });
      }
      if (permFor(username, dir) !== 'rw') return READ_ONLY_RES();
      var upRaw = await readRawBody(opts);
      var parent = findNode(dir);
      if (!parent || parent.type !== 'folder') return jsonRes(404, { error: 'tidak-ada', message: 'Folder tujuan tidak ditemukan.' });
      var existing = null;
      parent.children.forEach(function (c) { if (c.name === upName) existing = c; });
      if (existing && existing.type === 'file') {
        existing.content = upRaw.text; existing.size = upRaw.size; existing.modified = Date.now();
      } else {
        parent.children.push({ name: upName, type: 'file', content: upRaw.text, size: upRaw.size, modified: Date.now() });
      }
      saveState();
      return jsonRes(200, { ok: true, name: upName });
    }

    if (route === '/api/folder' && method === 'POST') {
      var fBody = await readJsonBody(opts);
      var clean = String(fBody.name || '').trim();
      if (!clean || clean.indexOf('/') > -1) return jsonRes(400, { error: 'nama-salah', message: 'Isi nama folder tanpa tanda garis miring.' });
      if (permFor(username, fBody.path || '/') !== 'rw') return READ_ONLY_RES();
      var fParent = findNode(fBody.path || '/');
      if (!fParent || fParent.type !== 'folder') return jsonRes(404, { error: 'tidak-ada', message: 'Folder induk tidak ditemukan.' });
      if (fParent.children.some(function (c) { return c.name === clean; })) {
        return jsonRes(409, { error: 'sudah-ada', message: 'Sudah ada file atau folder dengan nama itu. Pakai nama lain.' });
      }
      fParent.children.push({ name: clean, type: 'folder', children: [], modified: Date.now() });
      saveState();
      return jsonRes(200, { ok: true, name: clean });
    }

    if (route === '/api/rename' && method === 'POST') {
      var rBody = await readJsonBody(opts);
      var rClean = String(rBody.newName || '').trim();
      if (!rBody.path || !rClean || rClean.indexOf('/') > -1) return jsonRes(400, { error: 'nama-salah', message: 'Isi nama baru tanpa tanda garis miring.' });
      if (permFor(username, rBody.path) !== 'rw') return READ_ONLY_RES();
      var rp = findParent(rBody.path);
      var rNode = null;
      if (rp.parent) rp.parent.children.forEach(function (c) { if (c.name === rp.name) rNode = c; });
      if (!rNode) return jsonRes(404, { error: 'tidak-ada', message: 'File ini tidak ditemukan. Muat ulang daftar file.' });
      if (rp.parent.children.some(function (c) { return c.name === rClean && c !== rNode; })) {
        return jsonRes(409, { error: 'sudah-ada', message: 'Sudah ada nama itu di folder ini. Pakai nama lain.' });
      }
      rNode.name = rClean; rNode.modified = Date.now();
      saveState();
      return jsonRes(200, { ok: true, name: rClean });
    }

    if (route === '/api/delete' && method === 'POST') {
      var dBody = await readJsonBody(opts);
      if (!dBody.path || dBody.path === '/') return jsonRes(400, { error: 'nama-salah', message: 'Pilih file atau folder yang akan dihapus.' });
      if (permFor(username, dBody.path) !== 'rw') return READ_ONLY_RES();
      var del = findParent(dBody.path);
      var idx = del.parent ? del.parent.children.findIndex(function (c) { return c.name === del.name; }) : -1;
      if (idx < 0) return jsonRes(404, { error: 'tidak-ada', message: 'File ini tidak ditemukan. Muat ulang daftar file.' });
      del.parent.children.splice(idx, 1);
      saveState();
      return jsonRes(200, { ok: true });
    }

    return jsonRes(404, { error: 'tidak-ada', message: 'Permintaan ini tidak dikenal.' });
  }

  /* ---------------- Pasang penimpa fetch ---------------- */
  window.fetch = function (input, opts) {
    opts = opts || {};
    var rawUrl = typeof input === 'string' ? input : (input && input.url) || '';
    var url;
    try { url = new URL(rawUrl, window.location.href); } catch (e) { return nativeFetch(input, opts); }
    var apiIdx = url.pathname.indexOf('/api/');
    if (apiIdx === -1) return nativeFetch(input, opts);
    var route = url.pathname.slice(apiIdx);
    // Bila input berupa Request dan opts kosong, ambil method/body dari Request.
    if (typeof input !== 'string' && input && !opts.method) {
      opts = { method: input.method, headers: input.headers };
    }
    return handleApi(route, url.searchParams, opts);
  };
})();
