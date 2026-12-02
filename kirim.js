'use strict';
/* Halaman publik kirim file. Token di alamat adalah satu-satunya kunci.
 * Halaman ini tidak memanggil endpoint berkredensial apa pun: tidak ada
 * daftar file, tidak ada unduhan, hanya info minimal + unggah. */

// PAGES PATCH: GitHub Pages tidak punya rute /kirim/<token>, jadi token juga
// diterima dari parameter ?token= (tautan yang dibuat demo-shim memakai itu).
const token = new URLSearchParams(window.location.search).get('token')
  || window.location.pathname.split('/').filter(Boolean).pop() || '';
const state = { info: null, password: '' };

const $ = (id) => document.getElementById(id);
function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { t.hidden = true; }, 3200);
}
function fmtSize(n) {
  if (n == null) return '—';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1).replace('.', ',') + ' KB';
  return (n / (1024 * 1024)).toFixed(1).replace('.', ',') + ' MB';
}
function showFatal(text) {
  $('kirimLoading').hidden = true;
  $('kirimMain').hidden = true;
  $('kirimErrorText').textContent = text;
  $('kirimError').hidden = false;
}

async function loadInfo() {
  let res;
  try { res = await fetch('/api/public/' + encodeURIComponent(token) + '/info'); }
  catch { showFatal('Halaman ini tidak bisa dimuat. Periksa koneksi internet kamu, lalu muat ulang halaman.'); return; }
  const data = await res.json().catch(() => ({}));
  if (res.status === 410) { showFatal('Link ini sudah tidak berlaku. Minta link baru ke pengirim permintaan.'); return; }
  if (!res.ok) { showFatal('Link ini tidak ditemukan. Periksa lagi alamat link yang kamu terima.'); return; }
  state.info = data;
  $('kirimLoading').hidden = true;
  $('kirimMain').hidden = false;
  $('kirimInfo').textContent = 'Batas ukuran per file: ' + fmtSize(data.maxBytes)
    + '. Link berlaku sampai ' + new Date(data.expiresAt).toLocaleString('id-ID') + '.';
  if (data.needsPassword) {
    $('passwordSection').hidden = false;
  } else {
    $('sendSection').hidden = false;
  }
}

$('openSendBtn').addEventListener('click', () => {
  const pw = $('linkPasswordInput').value;
  if (!pw) { toast('Isi kata sandi link dulu, lalu buka halaman kirim.'); return; }
  state.password = pw;
  $('passwordSection').hidden = true;
  $('sendSection').hidden = false;
});

/* ---------- Unggah berurutan (body mentah, sama seperti aplikasi utama) ---------- */
function addRow(name) {
  const li = document.createElement('li');
  li.className = 'send-item';
  const label = document.createElement('span');
  label.textContent = name;
  const status = document.createElement('span');
  status.className = 'send-status';
  status.textContent = 'Menunggu…';
  li.append(label, status);
  $('sendList').appendChild(li);
  return status;
}
function friendlyError(data, file) {
  if (data && data.error === 'password-salah') return 'Kata sandi link salah. Muat ulang halaman, isi kata sandi yang benar, lalu kirim lagi.';
  if (data && data.error === 'file-terlalu-besar') return 'File terlalu besar. Pilih file di bawah ' + fmtSize(state.info ? state.info.maxBytes : null) + '.';
  if (data && data.error === 'link-tidak-berlaku') return 'Link ini sudah tidak berlaku. Minta link baru ke pengirim permintaan.';
  return (data && data.message) || 'Pengiriman gagal. Periksa koneksi kamu, lalu coba lagi.';
}
async function sendFiles(files) {
  let anyOk = false;
  for (const f of files) {
    const status = addRow(f.name);
    status.textContent = 'Mengirim…';
    try {
      const headers = { 'Content-Type': 'application/octet-stream' };
      if (state.password) headers['x-link-password'] = state.password;
      const res = await fetch('/api/public/' + encodeURIComponent(token) + '/upload?name=' + encodeURIComponent(f.name), {
        method: 'POST', headers, body: f,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        status.textContent = 'Gagal — ' + friendlyError(data, f);
        status.classList.add('is-fail');
        if (data.error === 'password-salah') {
          // Tampilkan lagi kolom kata sandi supaya bisa diperbaiki.
          $('sendSection').hidden = true;
          $('passwordSection').hidden = false;
        }
        continue;
      }
      anyOk = true;
      status.textContent = data.storedAs && data.storedAs !== f.name
        ? 'Terkirim sebagai ' + data.storedAs
        : 'Terkirim';
      status.classList.add('is-ok');
    } catch {
      status.textContent = 'Gagal — periksa koneksi kamu, lalu coba lagi.';
      status.classList.add('is-fail');
    }
  }
  if (anyOk) {
    $('sendDone').hidden = false;
    toast('File terkirim');
  }
}
$('pickBtn').addEventListener('click', () => $('sendInput').click());
$('sendInput').addEventListener('change', (e) => { sendFiles([...e.target.files]); e.target.value = ''; });
const zone = $('sendZone');
['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('is-over'); }));
['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('is-over'); }));
zone.addEventListener('drop', (e) => sendFiles([...e.dataTransfer.files]));

loadInfo();
