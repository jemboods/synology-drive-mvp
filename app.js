'use strict';
/* Arsip Kantor — frontend vanilla. Izin tulis ditentukan server;
 * di sini kontrol tulis disembunyikan untuk akun hanya-lihat, dan
 * server tetap menolak bila ada permintaan tulis yang lolos. */

const state = {
  user: null,
  mode: 'demo',
  view: 'mine', // mine | shared | recent
  layout: 'list', // list | grid
  path: '/',
  entries: [],
  perm: 'ro',
  search: '',
  previewPath: null,
};

const $ = (id) => document.getElementById(id);
const loginView = $('loginView'), appView = $('appView');

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { t.hidden = true; }, 3200);
}
async function api(urlPath, opts = {}) {
  const res = await fetch(urlPath, { headers: { 'Content-Type': 'application/json' }, ...opts });
  let data = {};
  try { data = await res.json(); } catch { /* respons kosong */ }
  if (!res.ok) throw new Error(data.message || 'Permintaan gagal. Coba lagi sebentar lagi.');
  return data;
}
function joinPath(base, name) { return (base === '/' ? '' : base) + '/' + name; }
function parentPath(p) { const s = p.split('/').filter(Boolean); s.pop(); return '/' + s.join('/'); }
function fmtSize(n) {
  if (n == null) return '—';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1).replace('.', ',') + ' KB';
  return (n / (1024 * 1024)).toFixed(1).replace('.', ',') + ' MB';
}
function fmtDate(ms) {
  if (!ms) return '—';
  return new Date(ms).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}
function kindLabel(entry) {
  if (entry.type === 'folder') return 'Folder';
  const ext = (entry.name.split('.').pop() || '').toLowerCase();
  return ({ txt: 'Teks', pdf: 'PDF', doc: 'Word', docx: 'Word', xls: 'Excel', xlsx: 'Excel', jpg: 'Foto', jpeg: 'Foto', png: 'Foto' })[ext] || 'File';
}
function writableHere() { return state.perm === 'rw'; }

/* ---------- Masuk / keluar ---------- */
$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('loginError');
  err.hidden = true;
  try {
    const data = await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({ username: $('username').value.trim(), password: $('password').value }),
    });
    state.user = data.user; state.mode = data.mode;
    showApp();
    await loadPath('/');
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});
$('logoutBtn').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  state.user = null;
  appView.hidden = true;
  loginView.hidden = false;
});

function showApp() {
  loginView.hidden = true;
  appView.hidden = false;
  $('userName').textContent = state.user.display || state.user.username;
  $('userPerm').textContent = state.user.defaultPerm === 'ro'
    ? 'Akun hanya lihat & download'
    : 'Akun bisa mengubah file';
  // Kelola pengguna hanya untuk admin; API tetap menolak non-admin.
  $('manageUsersBtn').hidden = !(state.user && state.user.role === 'admin');
}

/* ---------- Memuat folder ---------- */
async function loadPath(p) {
  state.path = p;
  const data = await api('/api/list?path=' + encodeURIComponent(p));
  state.entries = data.entries;
  state.perm = data.perm;
  render();
}
async function loadRecent() {
  // Terbaru: kumpulkan file dari semua folder tingkat atas, urut waktu.
  const root = await api('/api/list?path=/');
  const all = [];
  for (const e of root.entries) {
    if (e.type === 'folder') {
      try {
        const sub = await api('/api/list?path=' + encodeURIComponent('/' + e.name));
        sub.entries.filter((x) => x.type === 'file').forEach((x) => all.push({ ...x, path: '/' + e.name + '/' + x.name }));
      } catch { /* folder tak terbaca, lewati */ }
    }
  }
  state.entries = all.sort((a, b) => (b.modified || 0) - (a.modified || 0));
  state.perm = root.perm;
  render();
}
function visibleEntries() {
  let list = state.entries;
  if (state.view === 'shared') list = list.filter((e) => e.perm === 'ro' || state.user.defaultPerm === 'ro');
  if (state.search) list = list.filter((e) => e.name.toLowerCase().includes(state.search.toLowerCase()));
  return list;
}

/* ---------- Render ---------- */
function render() {
  const canWrite = writableHere();
  $('readOnlyStamp').hidden = canWrite;
  $('writeActions').style.display = canWrite ? '' : 'none';
  $('dropHint').style.display = canWrite ? '' : 'none';
  renderBreadcrumb();
  const list = visibleEntries();
  const empty = $('emptyState');
  if (!list.length) {
    empty.hidden = false;
    empty.textContent = state.search
      ? 'Tidak ada file yang cocok dengan pencarian itu. Coba kata lain, atau kosongkan kolom cari.'
      : (canWrite
        ? 'Folder ini masih kosong. Unggah file pertama dengan tombol Unggah file.'
        : 'Folder ini masih kosong. File akan muncul di sini setelah ditambahkan oleh staf yang berwenang.');
  } else empty.hidden = true;
  const area = $('fileArea');
  area.innerHTML = '';
  area.appendChild(state.layout === 'grid' ? renderGrid(list) : renderList(list));
}
function renderBreadcrumb() {
  const nav = $('breadcrumb');
  nav.innerHTML = '';
  if (state.view === 'recent') { nav.textContent = 'Terbaru'; return; }
  const segs = state.path.split('/').filter(Boolean);
  const home = document.createElement('button');
  home.type = 'button'; home.textContent = 'Beranda';
  home.addEventListener('click', () => loadPath('/'));
  nav.appendChild(home);
  let acc = '';
  segs.forEach((seg) => {
    acc += '/' + seg;
    const sep = document.createElement('span'); sep.className = 'sep'; sep.textContent = '/';
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = seg;
    const target = acc;
    b.addEventListener('click', () => loadPath(target));
    nav.appendChild(sep); nav.appendChild(b);
  });
}
function entryPath(entry) { return entry.path || joinPath(state.path, entry.name); }
function actionButtons(entry) {
  const wrap = document.createElement('div');
  wrap.className = 'row-actions';
  const dl = document.createElement('button');
  dl.type = 'button'; dl.className = 'btn-small'; dl.textContent = 'Download';
  dl.addEventListener('click', (e) => { e.stopPropagation(); download(entry); });
  wrap.appendChild(dl);
  if (writableHere()) {
    const rn = document.createElement('button');
    rn.type = 'button'; rn.className = 'btn-small'; rn.textContent = 'Ganti nama';
    rn.addEventListener('click', (e) => { e.stopPropagation(); renameEntry(entry); });
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'btn-small danger'; del.textContent = 'Hapus';
    del.addEventListener('click', (e) => { e.stopPropagation(); deleteEntry(entry); });
    wrap.appendChild(rn); wrap.appendChild(del);
  }
  return wrap;
}
function openEntry(entry) {
  if (entry.type === 'folder') { state.view = state.view === 'recent' ? 'mine' : state.view; loadPath(entryPath(entry)); }
  else openPreview(entry);
}
function renderList(list) {
  const table = document.createElement('table');
  table.className = 'register';
  table.innerHTML = '<thead><tr><th>Nama</th><th>Jenis</th><th>Diubah</th><th>Ukuran</th><th></th></tr></thead>';
  const tbody = document.createElement('tbody');
  list.forEach((entry) => {
    const tr = document.createElement('tr'); tr.className = 'file-row';
    const tdName = document.createElement('td');
    const nameBtn = document.createElement('button');
    nameBtn.type = 'button'; nameBtn.className = 'file-name'; nameBtn.textContent = entry.name;
    nameBtn.addEventListener('click', () => openEntry(entry));
    tdName.appendChild(nameBtn);
    const tdKind = document.createElement('td');
    const kind = document.createElement('span'); kind.className = 'kind' + (entry.type === 'folder' ? ' folder' : ''); kind.textContent = kindLabel(entry);
    tdKind.appendChild(kind);
    const tdDate = document.createElement('td'); tdDate.textContent = fmtDate(entry.modified);
    const tdSize = document.createElement('td'); tdSize.textContent = entry.type === 'folder' ? '—' : fmtSize(entry.size);
    const tdAct = document.createElement('td');
    if (entry.type === 'file') tdAct.appendChild(actionButtons(entry));
    else {
      const open = document.createElement('button');
      open.type = 'button'; open.className = 'btn-small'; open.textContent = 'Buka';
      open.addEventListener('click', () => openEntry(entry));
      const wrap = document.createElement('div'); wrap.className = 'row-actions'; wrap.appendChild(open);
      if (writableHere()) {
        const rn = document.createElement('button');
        rn.type = 'button'; rn.className = 'btn-small'; rn.textContent = 'Ganti nama';
        rn.addEventListener('click', () => renameEntry(entry));
        const del = document.createElement('button');
        del.type = 'button'; del.className = 'btn-small danger'; del.textContent = 'Hapus';
        del.addEventListener('click', () => deleteEntry(entry));
        wrap.appendChild(rn); wrap.appendChild(del);
      }
      tdAct.appendChild(wrap);
    }
    tr.append(tdName, tdKind, tdDate, tdSize, tdAct);
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  return table;
}
function renderGrid(list) {
  const grid = document.createElement('div'); grid.className = 'grid';
  list.forEach((entry) => {
    const item = document.createElement('div');
    item.className = 'map-item' + (entry.type === 'folder' ? ' is-folder' : '');
    const tab = document.createElement('div'); tab.className = 'map-tab';
    const nameBtn = document.createElement('button');
    nameBtn.type = 'button'; nameBtn.className = 'file-name'; nameBtn.textContent = entry.name;
    nameBtn.addEventListener('click', () => openEntry(entry));
    const meta = document.createElement('p'); meta.className = 'meta';
    meta.textContent = kindLabel(entry) + ' · ' + fmtDate(entry.modified) + (entry.type === 'file' ? ' · ' + fmtSize(entry.size) : '');
    item.append(tab, nameBtn, meta);
    if (entry.type === 'file') item.appendChild(actionButtons(entry));
    grid.appendChild(item);
  });
  return grid;
}

/* ---------- Tindakan file ---------- */
/* PAGES PATCH: navigasi langsung ke /api/download tidak bisa dicegat shim fetch
   di GitHub Pages, jadi unduhan dilakukan lewat fetch -> blob -> klik <a download>. */
async function downloadPath(p, name) {
  try {
    const res = await fetch('/api/download?path=' + encodeURIComponent(p));
    if (!res.ok) throw new Error('unduhan gagal');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name || p.split('/').pop() || 'file';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast('File diunduh');
  } catch { toast('File tidak bisa diunduh. Coba lagi.'); }
}
function download(entry) { downloadPath(entryPath(entry), entry.name); }
async function renameEntry(entry) {
  const newName = window.prompt('Nama baru untuk "' + entry.name + '":', entry.name);
  if (!newName || newName.trim() === entry.name) return;
  try {
    await api('/api/rename', { method: 'POST', body: JSON.stringify({ path: entryPath(entry), newName: newName.trim() }) });
    toast('Nama diganti');
    refresh();
  } catch (ex) { toast(ex.message); }
}
async function deleteEntry(entry) {
  if (!window.confirm('Hapus "' + entry.name + '"? File yang dihapus tidak bisa dikembalikan dari halaman ini.')) return;
  try {
    await api('/api/delete', { method: 'POST', body: JSON.stringify({ path: entryPath(entry) }) });
    toast('File dihapus');
    refresh();
  } catch (ex) { toast(ex.message); }
}
async function refresh() {
  if (state.view === 'recent') await loadRecent(); else await loadPath(state.path);
}
$('newFolderBtn').addEventListener('click', async () => {
  const name = window.prompt('Nama folder baru:');
  if (!name || !name.trim()) return;
  try {
    await api('/api/folder', { method: 'POST', body: JSON.stringify({ path: state.path, name: name.trim() }) });
    toast('Folder dibuat');
    refresh();
  } catch (ex) { toast(ex.message); }
});

/* ---------- Unggah (body mentah + nama di query, sesuai kontrak server) ---------- */
async function uploadFiles(files) {
  if (!writableHere()) { toast('Akun ini hanya bisa melihat dan mengunduh file di folder ini.'); return; }
  for (const f of files) {
    try {
      const res = await fetch('/api/upload?path=' + encodeURIComponent(state.path) + '&name=' + encodeURIComponent(f.name), {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Unggahan gagal.');
      toast('File terunggah');
    } catch (ex) { toast(ex.message); }
  }
  refresh();
}
$('uploadBtn').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', (e) => { uploadFiles([...e.target.files]); e.target.value = ''; });
const dz = $('dropZone');
['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('is-over'); }));
['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('is-over'); }));
dz.addEventListener('drop', (e) => uploadFiles([...e.dataTransfer.files]));

/* ---------- Pratinjau ---------- */
async function openPreview(entry) {
  const p = entryPath(entry);
  state.previewPath = p;
  $('previewTitle').textContent = entry.name;
  const body = $('previewBody');
  body.textContent = 'Memuat pratinjau…';
  $('previewModal').hidden = false;
  const ext = (entry.name.split('.').pop() || '').toLowerCase();
  if (['jpg', 'jpeg', 'png', 'gif'].includes(ext) && state.mode === 'dsm') {
    body.innerHTML = '';
    const img = document.createElement('img');
    img.alt = entry.name;
    img.src = '/api/download?path=' + encodeURIComponent(p);
    body.appendChild(img);
    return;
  }
  try {
    const res = await fetch('/api/download?path=' + encodeURIComponent(p));
    const text = await res.text();
    body.textContent = ext === 'pdf'
      ? 'Pratinjau PDF belum tersedia di MVP ini. Pakai tombol Download untuk membuka file PDF.\n\n' + text.slice(0, 400)
      : text.slice(0, 5000);
  } catch { body.textContent = 'Pratinjau tidak bisa dimuat. Pakai tombol Download untuk membuka file ini.'; }
}
$('previewClose').addEventListener('click', () => { $('previewModal').hidden = true; });
$('previewDownload').addEventListener('click', () => {
  /* PAGES PATCH: pakai jalur fetch->blob yang sama dengan tombol Download. */
  if (state.previewPath) downloadPath(state.previewPath);
});

/* ---------- Navigasi & tampilan ---------- */
document.querySelectorAll('.drawer').forEach((btn) => {
  btn.addEventListener('click', async () => {
    document.querySelectorAll('.drawer').forEach((b) => b.classList.remove('is-active'));
    btn.classList.add('is-active');
    state.view = btn.dataset.view;
    if (state.view === 'recent') await loadRecent();
    else await loadPath(state.view === 'shared' ? state.path : '/');
  });
});
$('gridBtn').addEventListener('click', () => { state.layout = 'grid'; $('gridBtn').classList.add('is-active'); $('listBtn').classList.remove('is-active'); render(); });
$('listBtn').addEventListener('click', () => { state.layout = 'list'; $('listBtn').classList.add('is-active'); $('gridBtn').classList.remove('is-active'); render(); });
$('searchInput').addEventListener('input', (e) => { state.search = e.target.value; render(); });

/* ---------- Link upload (upload anonim) ---------- */
let lastCreatedLink = '';
$('createLinkBtn').addEventListener('click', () => {
  $('linkTarget').textContent = state.path === '/' ? 'Beranda' : state.path;
  $('linkError').hidden = true;
  $('linkResult').hidden = true;
  $('linkPassword').value = '';
  $('linkModal').hidden = false;
});
$('linkClose').addEventListener('click', () => { $('linkModal').hidden = true; });
$('createLinkSubmit').addEventListener('click', async () => {
  const err = $('linkError');
  err.hidden = true;
  try {
    const data = await api('/api/file-requests', {
      method: 'POST',
      body: JSON.stringify({
        path: state.path,
        expiresInHours: Number($('linkExpiry').value),
        maxSizeMB: Number($('linkMaxSize').value) || 50,
        password: $('linkPassword').value || undefined,
      }),
    });
    // PAGES PATCH: data.url dari demo-shim bersifat relatif
    // ("kirim.html?token=..."), jadi resolve terhadap alamat halaman ini
    // agar tautan bekerja di subpath proyek GitHub Pages.
    lastCreatedLink = new URL(data.url, window.location.href).href;
    $('linkUrl').value = lastCreatedLink;
    $('linkResult').hidden = false;
    toast('Link dibuat');
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});
$('copyLinkBtn').addEventListener('click', async () => {
  const text = $('linkUrl').value;
  try { await navigator.clipboard.writeText(text); }
  catch { $('linkUrl').select(); document.execCommand('copy'); }
  toast('Link disalin');
});

function linkStatus(r) {
  if (r.revoked) return 'Sudah dicabut';
  if (r.expiresAt <= Date.now()) return 'Kedaluwarsa';
  return 'Aktif';
}
$('myLinksBtn').addEventListener('click', async () => {
  $('myLinksModal').hidden = false;
  await renderMyLinks();
});
$('myLinksClose').addEventListener('click', () => { $('myLinksModal').hidden = true; });
async function renderMyLinks() {
  const box = $('myLinksList');
  box.textContent = 'Memuat link…';
  try {
    const data = await api('/api/file-requests');
    box.innerHTML = '';
    if (!data.links.length) {
      box.textContent = 'Belum ada link upload. Buka folder yang bisa kamu ubah, lalu pakai tombol Buat link upload.';
      return;
    }
    data.links.forEach((r) => {
      const item = document.createElement('div');
      item.className = 'link-item';
      const title = document.createElement('p');
      title.className = 'link-item-title';
      title.textContent = r.targetPath;
      const meta = document.createElement('p');
      meta.className = 'meta';
      meta.textContent = 'Status: ' + linkStatus(r)
        + ' · Berlaku sampai ' + new Date(r.expiresAt).toLocaleString('id-ID')
        + ' · Batas ' + fmtSize(r.maxBytes)
        + (r.hasPassword ? ' · Pakai kata sandi' : '')
        + ' · Sudah dipakai mengunggah ' + r.uploadCount + ' file';
      const urlRow = document.createElement('div');
      urlRow.className = 'link-url-row';
      const inp = document.createElement('input');
      inp.type = 'text'; inp.readOnly = true;
      // PAGES PATCH: sama seperti di atas — r.url relatif, resolve ke halaman ini.
      inp.value = new URL(r.url, window.location.href).href;
      const copy = document.createElement('button');
      copy.type = 'button'; copy.className = 'btn-small'; copy.textContent = 'Salin link';
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(inp.value); } catch { inp.select(); document.execCommand('copy'); }
        toast('Link disalin');
      });
      urlRow.append(inp, copy);
      item.append(title, meta, urlRow);
      if (linkStatus(r) === 'Aktif') {
        const revoke = document.createElement('button');
        revoke.type = 'button'; revoke.className = 'btn-small danger'; revoke.textContent = 'Cabut link';
        revoke.addEventListener('click', async () => {
          if (!window.confirm('Cabut link ini? Setelah dicabut, link tidak bisa dipakai mengunggah lagi.')) return;
          try {
            await api('/api/file-requests/' + encodeURIComponent(r.token), { method: 'DELETE' });
            toast('Link dicabut');
            renderMyLinks();
          } catch (ex) { toast(ex.message); }
        });
        item.appendChild(revoke);
      }
      box.appendChild(item);
    });
  } catch (ex) { box.textContent = ex.message; }
}

/* ---------- Kelola pengguna (khusus admin) ---------- */
function permLabel(perm) { return perm === 'rw' ? 'Bisa mengubah' : 'Hanya lihat & download'; }
function originLabel(origin) {
  return ({ contoh: 'Pengguna contoh', impor: 'Hasil impor', manual: 'Ditambah manual' })[origin] || origin;
}
let rootFolderNames = [];
async function loadRootFolders() {
  try {
    const data = await api('/api/list?path=/');
    rootFolderNames = data.entries.filter((e) => e.type === 'folder').map((e) => e.name);
  } catch { rootFolderNames = []; }
}

$('manageUsersBtn').addEventListener('click', async () => {
  $('usersModal').hidden = false;
  $('importResult').hidden = true;
  $('importError').hidden = true;
  $('addUserError').hidden = true;
  await loadRootFolders();
  await renderUsers();
});
$('usersClose').addEventListener('click', () => { $('usersModal').hidden = true; });

async function renderUsers() {
  const box = $('usersList');
  box.textContent = 'Memuat pengguna…';
  try {
    const data = await api('/api/admin/users');
    box.innerHTML = '';
    data.users.forEach((u) => box.appendChild(userCard(u)));
  } catch (ex) { box.textContent = ex.message; }
}

function userCard(u) {
  const card = document.createElement('div');
  card.className = 'user-item';
  const isSelf = state.user && u.username === state.user.username;

  const title = document.createElement('p');
  title.className = 'link-item-title';
  title.textContent = u.display + ' (' + u.username + ')';
  const meta = document.createElement('p');
  meta.className = 'meta';
  meta.textContent = (u.role === 'admin' ? 'Peran: pengelola' : 'Peran: pengguna')
    + ' · Asal: ' + originLabel(u.origin);
  card.append(title, meta);

  // Izin bawaan: select, langsung tersimpan lewat PATCH.
  const permRow = document.createElement('div');
  permRow.className = 'user-perm-row';
  const permLabelEl = document.createElement('label');
  permLabelEl.textContent = 'Izin bawaan';
  const permSel = document.createElement('select');
  [['ro', 'Hanya lihat & download'], ['rw', 'Bisa mengubah']].forEach(([v, t]) => {
    const o = document.createElement('option');
    o.value = v; o.textContent = t;
    permSel.appendChild(o);
  });
  permSel.value = u.defaultPerm;
  if (isSelf) permSel.disabled = true; // admin tidak bisa menurunkan izinnya sendiri
  permSel.addEventListener('change', async () => {
    try {
      await api('/api/admin/users/' + encodeURIComponent(u.username), {
        method: 'PATCH', body: JSON.stringify({ defaultPerm: permSel.value }),
      });
      toast('Izin pengguna diubah');
      renderUsers();
    } catch (ex) { toast(ex.message); permSel.value = u.defaultPerm; }
  });
  permRow.append(permLabelEl, permSel);
  card.appendChild(permRow);

  // Izin folder khusus yang sudah ada, masing-masing bisa dihapus.
  const ovPaths = Object.keys(u.overrides || {});
  if (ovPaths.length) {
    const ovTitle = document.createElement('p');
    ovTitle.className = 'meta';
    ovTitle.textContent = 'Izin folder khusus:';
    card.appendChild(ovTitle);
    ovPaths.forEach((p) => {
      const row = document.createElement('div');
      row.className = 'user-perm-row';
      const name = document.createElement('span');
      name.textContent = p.replace(/^\//, '') + ': ' + permLabel(u.overrides[p]);
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'btn-small danger'; del.textContent = 'Hapus';
      del.addEventListener('click', async () => {
        const next = { ...u.overrides };
        delete next[p];
        try {
          await api('/api/admin/users/' + encodeURIComponent(u.username), {
            method: 'PATCH', body: JSON.stringify({ overrides: next }),
          });
          toast('Izin pengguna diubah');
          renderUsers();
        } catch (ex) { toast(ex.message); }
      });
      row.append(name, del);
      card.appendChild(row);
    });
  }

  // Tambah izin folder khusus.
  const addRow = document.createElement('div');
  addRow.className = 'user-perm-row';
  const folderSel = document.createElement('select');
  rootFolderNames.forEach((name) => {
    const o = document.createElement('option');
    o.value = '/' + name; o.textContent = name;
    folderSel.appendChild(o);
  });
  const ovPermSel = document.createElement('select');
  [['rw', 'Bisa mengubah'], ['ro', 'Hanya lihat & download']].forEach(([v, t]) => {
    const o = document.createElement('option');
    o.value = v; o.textContent = t;
    ovPermSel.appendChild(o);
  });
  const addBtn = document.createElement('button');
  addBtn.type = 'button'; addBtn.className = 'btn-small'; addBtn.textContent = 'Tambah izin folder';
  addBtn.addEventListener('click', async () => {
    if (!folderSel.value) { toast('Belum ada folder yang bisa dipilih.'); return; }
    const next = { ...(u.overrides || {}), [folderSel.value]: ovPermSel.value };
    try {
      await api('/api/admin/users/' + encodeURIComponent(u.username), {
        method: 'PATCH', body: JSON.stringify({ overrides: next }),
      });
      toast('Izin pengguna diubah');
      renderUsers();
    } catch (ex) { toast(ex.message); }
  });
  addRow.append(folderSel, ovPermSel, addBtn);
  card.appendChild(addRow);

  // Hapus pengguna: hanya hasil impor / tambah manual.
  if (u.origin === 'impor' || u.origin === 'manual') {
    const delBtn = document.createElement('button');
    delBtn.type = 'button'; delBtn.className = 'btn-small danger'; delBtn.textContent = 'Hapus pengguna';
    delBtn.addEventListener('click', async () => {
      if (!window.confirm('Hapus pengguna "' + u.username + '"? Akun ini tidak bisa masuk lagi setelah dihapus.')) return;
      try {
        await api('/api/admin/users/' + encodeURIComponent(u.username), { method: 'DELETE' });
        toast('Pengguna dihapus');
        renderUsers();
      } catch (ex) { toast(ex.message); }
    });
    card.appendChild(delBtn);
  }
  return card;
}

$('addUserBtn').addEventListener('click', async () => {
  const err = $('addUserError');
  err.hidden = true;
  try {
    await api('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        username: $('newUsername').value.trim(),
        password: $('newUserPassword').value,
        display: $('newUserDisplay').value.trim(),
        defaultPerm: $('newUserPerm').value,
        overrides: {},
      }),
    });
    $('newUsername').value = ''; $('newUserPassword').value = ''; $('newUserDisplay').value = '';
    toast('Pengguna ditambah');
    renderUsers();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

/* Impor CSV */
$('importFile').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try { $('importText').value = await f.text(); }
  catch { toast('File CSV tidak bisa dibaca. Tempel isinya secara manual.'); }
});
$('downloadTemplateBtn').addEventListener('click', () => {
  const csv = 'nama_pengguna,kata_sandi,nama,izin_bawaan,folder_khusus,izin_folder_khusus\n'
    + 'budi,budi12345,Budi Santoso,rw,,\n'
    + 'sari,sari12345,Sari Wulandari,ro,,\n'
    + 'rina,rina12345,Rina Amelia,ro,Keuangan 2026,rw\n';
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv; charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'contoh-import.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast('Contoh CSV diunduh');
});
$('importBtn').addEventListener('click', async () => {
  const err = $('importError');
  err.hidden = true;
  const result = $('importResult');
  result.hidden = true;
  try {
    const data = await api('/api/admin/import', {
      method: 'POST',
      body: JSON.stringify({ csv: $('importText').value }),
    });
    result.innerHTML = '';
    const lines = [];
    lines.push('Impor selesai: ' + data.added.length + ' dari ' + data.total + ' baris ditambahkan.');
    if (data.added.length) lines.push('Ditambahkan: ' + data.added.join(', '));
    data.skipped.forEach((s) => lines.push('Baris ' + s.line + ' dilewati (' + s.username + '): ' + s.reason));
    data.errors.forEach((e2) => lines.push('Baris ' + e2.line + ' gagal: ' + e2.reason));
    lines.forEach((t) => {
      const p = document.createElement('p');
      p.textContent = t;
      result.appendChild(p);
    });
    result.hidden = false;
    toast('Impor pengguna selesai');
    renderUsers();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

/* Pulihkan sesi bila cookie masih ada */
(async () => {
  try {
    const data = await api('/api/me');
    state.user = data.user; state.mode = data.mode;
    showApp();
    await loadPath('/');
  } catch { /* belum masuk, tampilkan layar masuk */ }
})();
