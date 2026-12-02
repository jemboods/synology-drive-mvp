# Arsip Kantor — MVP lokal file Synology ala Drive

**Demo langsung (GitHub Pages): https://jemboods.github.io/synology-drive-mvp/**
Demo Pages ini statis: tampilan dan aturan izinnya sama persis, tapi data
contohnya berjalan di browser (localStorage), tidak terhubung ke Synology.
Akun demo: `editor`/`editor123` (baca/tulis), `viewer`/`viewer123` (hanya
lihat & download), `keuangan`/`keuangan123` (tulis khusus folder Keuangan 2026).
File di root repo ini adalah versi demo Pages; versi Node aslinya ada di
`server.js` + folder `public/`.

Web untuk mengakses folder Synology tanpa membuka DSM. Pengguna masuk
dengan akun DSM yang sama, tampilannya ala Google Drive untuk staf kantor
non-teknis, dan izinnya mengikuti DSM: pengguna yang di DSM hanya mendapat
**Read only** di halaman ini hanya bisa melihat dan mengunduh — tombol
unggah/ubah disembunyikan, dan server juga menolak permintaan tulisnya
(mode demo ditegakkan di `server.js`; mode DSM asli ditegakkan oleh DSM
sendiri).

## Cara menjalankan lokal (mode demo)

Syarat: Node.js terpasang. Tidak perlu `npm install` — proyek ini tidak
memakai dependensi apa pun.

```bash
cd ~/workspace/synology-drive-mvp
node server.js
```

Buka http://localhost:8787

Log saat start mencetak mode aktif. Tanpa `DSM_URL`, server selalu mulai
dalam **mode demo** (data contoh di memori, Synology tidak dihubungi).

## Akun demo

| Nama pengguna | Kata sandi | Izin |
|---|---|---|
| `editor` | `editor123` | Baca/tulis di semua folder |
| `viewer` | `viewer123` | Hanya lihat & download di semua folder |
| `keuangan` | `keuangan123` | Hanya lihat & download, kecuali folder **Keuangan 2026** yang bisa diubah |

Folder contoh: Dokumen Kantor, Keuangan 2026, Arsip Bersama.

## Beralih ke DSM asli

```bash
DSM_URL=https://192.168.111.29:5001 node server.js
```

Ganti alamat dengan alamat DSM kantor. Selama `DSM_URL` terisi dan
`DEMO` tidak bernilai `1`, server memakai mode DSM asli:

- Masuk diteruskan ke API DSM (`SYNO.API.Auth`), kata sandi tidak disimpan
  di server ini; yang disimpan hanya SID DSM di memori server, dikunci
  cookie sesi `sid_local` (httpOnly) milik halaman ini.
- Daftar file, unduh, buat folder, ganti nama, dan hapus memakai
  File Station API (`SYNO.FileStation.*`).

Syarat di DSM:

1. Akun pengguna harus punya izin aplikasi **File Station**
   (Control Panel → User → Edit → Applications).
2. Izin folder diatur di DSM, bukan di halaman ini:
   Control Panel → Shared Folder → pilih folder → Edit → Permissions.
   Pilih **Read only** untuk pengguna/grup yang hanya boleh mengunduh,
   **Read/Write** untuk yang boleh mengunggah dan mengubah. Mengatur lewat
   grup DSM lebih mudah daripada per orang.
3. Halaman ini hanya menampilkan folder yang memang bisa diakses akun itu.

## Upload anonim (link kirim)

Fitur seperti *file request*: staf yang sudah masuk membuat link, lalu
siapa pun yang memegang link itu bisa mengunggah file **tanpa akun dan
tanpa masuk**. Cocok untuk meminta file dari orang luar kantor.

### Cara membuat link

1. Masuk sebagai pengguna yang **bisa mengubah** folder tujuan
   (pengguna hanya-lihat tidak bisa membuat link — server menolaknya).
2. Buka folder tujuan, klik **Buat link upload**.
3. Atur masa berlaku (1 / 7 / 30 hari, bawaan 7 hari), batas ukuran per
   file (bawaan 50 MB), dan kata sandi link (boleh dikosongkan, tapi
   disarankan diisi). Klik **Buat link**.
4. Klik **Salin link**, lalu bagikan link berbentuk
   `…/kirim/<token>` itu ke orang yang diminta mengirim file.

### Cara kerja bagi pengunggah

- Membuka link menampilkan halaman **Kirim file**: tarik file ke area
  kirim atau klik **Pilih file**. Bila link memakai kata sandi, kata sandi
  diisi dulu lewat tombol **Buka halaman kirim**.
- File terkirim masuk ke subfolder **Upload anonim** di dalam folder
  tujuan link, dan tidak pernah menimpa file yang sudah ada — nama yang
  sama otomatis disimpan sebagai `nama (2).txt`, `nama (3).txt`, dst.
- Pengunggah **tidak bisa melihat apa pun**: tidak ada daftar file, tidak
  ada unduhan, tidak ada nama folder tujuan. Yang ia lihat hanya status
  kirimannya sendiri.

### Mengelola dan mencabut link

Menu **Link upload saya** (di sidebar) menampilkan semua link milikmu:
folder tujuan, masa berlaku, status, jumlah file yang sudah masuk, dan
tombol **Salin link**. Tombol **Cabut link** mematikan link saat itu juga;
setelah dicabut (atau setelah masa berlakunya habis) link menjawab
“tidak berlaku” dan tidak bisa dipakai mengunggah lagi.

### Batasan keamanan — baca sebelum membagikan link

- **Token pada link adalah kuncinya.** Siapa pun yang memegang link bisa
  mengunggah sampai link dicabut / kedaluwarsa. Bagikan hanya ke orang
  yang memang diminta mengirim file, dan cabut setelah selesai.
- **Kata sandi link disarankan selalu diisi**, terutama bila halaman ini
  bisa diakses dari internet.
- Batas ukuran per file ditegakkan server (bawaan 50 MB); file yang lebih
  besar ditolak. Tetap awasi isi folder **Upload anonim** — link publik
  selalu bisa disalahgunakan untuk mengirim file sampah, jadi periksa
  dan bersihkan isinya secara berkala, dan jangan membuka file kiriman
  yang tidak dikenal tanpa pemeriksaan keamanan.
- Link dan datanya disimpan **di memori server**: semua link hilang saat
  server restart dan harus dibuat ulang.

### Batasan mode DSM untuk link kirim

Membuat, melihat daftar, dan mencabut link bekerja sama di mode demo dan
mode DSM. Bedanya di sisi unggahan publik pada **mode DSM**: unggahan
diteruskan ke DSM memakai sesi DSM milik **pembuat link**, jadi
unggahan anonim hanya jalan selama sesi pembuat link itu masih hidup di
server (belum keluar / server belum restart). Bila sesi itu sudah
berakhir, pengunggah menerima pesan bahwa sesi pembuat link sudah
berakhir dan perlu dibuatkan link baru setelah pembuatnya masuk lagi.
Mode demo tidak punya batasan ini dan merupakan jalur yang sudah diuji
penuh.

## Checklist port

| Port | Dipakai untuk | Dibuka ke |
|---|---|---|
| 8787 TCP | Halaman web MVP ini (lokal) | Komputer yang menjalankan server / LAN |
| 5000 TCP atau 5001 TCP | DSM (HTTP/HTTPS) yang dituju `DSM_URL` | Hanya dari server ini ke Synology, jangan dibuka ke internet |

Untuk pemakaian kantor nanti, taruh halaman ini di belakang reverse proxy
DSM dengan HTTPS (mis. sub-domain `arsip.…` → `localhost:8787`), jangan
membuka port DSM langsung ke internet.

## Batasan MVP

- **2FA DSM belum didukung.** Akun DSM dengan verifikasi dua langkah akan
  gagal masuk lewat halaman ini.
- **Unggah pada mode DSM bersifat best-effort.** Multipart File Station
  dibangun manual di `server.js` (`dsmUpload`); sudah mengikuti format API,
  tapi belum diuji ke perangkat DSM asli. Unduh, daftar file, buat folder,
  ganti nama, dan hapus memakai jalur API standar.
- **Sesi hilang saat server restart.** Sesi dan seluruh data demo disimpan
  di memori; file yang diunggah pada mode demo ikut hilang saat restart.
- Pratinjau PDF hanya placeholder di MVP ini; tombol Download tetap jalan.
- Belum ada keranjang sampah atau riwayat versi. Berbagi tautan unduh
  belum ada; yang sudah ada adalah link kirim untuk **unggah** anonim
  (lihat bagian “Upload anonim (link kirim)” di atas), dengan batasan
  sesi pembuat pada mode DSM.

## Struktur file

```
synology-drive-mvp/
├── DESIGN-PLAN.md   Rancangan desain dua pass (pass 1 + revisi pass 2)
├── README.md        Dokumen ini
├── server.js        Server Node tanpa dependensi: API demo + proxy DSM
└── public/
    ├── index.html   Layar masuk dan kerangka aplikasi
    ├── styles.css   Token desain final dari DESIGN-PLAN.md
    ├── app.js       Logika tampilan (vanilla, tanpa framework)
    ├── kirim.html   Halaman publik “Kirim file” untuk link upload anonim
    └── kirim.js     Logika halaman kirim (tanpa login, hanya unggah)
```
