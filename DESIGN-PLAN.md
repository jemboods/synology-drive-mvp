# Design plan — Arsip Kantor (Synology Drive MVP)

Subjek: ruang arsip kantor untuk staf non-teknis. Bukan “Google Drive versi
lokal”, tapi lemari arsip digital: map, label laci, dan register file.
Tugas utamanya satu: staf menemukan, melihat, mengunduh, dan — bila diizinkan
DSM — mengunggah file tanpa harus belajar DSM.

## Pass 1 — Rancangan awal

### Warna (draf)
- Kertas krem `#F4F1EA` — latar seperti kertas arsip lama
- Terakota `#D97757` — aksen tombol utama
- Map manila `#E3C878` — ikon folder
- Tinta `#222222` — teks
- Garis `#DDD6C8` — pembatas

### Tipografi (draf)
- Judul: serif kontras tinggi untuk kesan dokumen resmi
- Isi: Inter, karena aman dan terbaca

### Layout (draf)
Sidebar kiri + area file berupa kartu-kartu rounded dengan bayangan lembut,
grid seragam, label kecil huruf kapital di atas setiap judul bagian.

```
┌────────────┬─────────────────────────────────┐
│ Sidebar    │  Kartu  Kartu  Kartu            │
│            │  Kartu  Kartu  Kartu            │
└────────────┴─────────────────────────────────┘
```

### Prinsip (draf)
Ramah, familiar, mirip Drive supaya staf tidak perlu belajar lagi.

## Pass 2 — Revisi setelah ditinjau terhadap brief

Rancangan awal ditolak sebagian karena persis jebakan default generik:

1. **Krem + terakota dibuang.** Kombinasi `#F4F1EA` + `#D97757` adalah
   default AI paling mudah ditebak dan tidak punya hubungan khusus dengan
   ruang arsip kantor ini.
   → Diganti latar kertas dingin kehijauan dan aksen dari benda arsip nyata:
   hijau lemari baja dan kuning map manila, dipakai hemat.
2. **Kartu SaaS seragam dibuang.** File bukan produk untuk dijual; di ruang
   arsip file dicatat dalam register dan disimpan dalam map.
   → Tampilan daftar menjadi baris register dengan garis tipis. Tampilan
   grid menjadi map dengan tab label di sisi atas, tanpa bayangan lembut
   seragam dan tanpa radius sama di semua elemen.
3. **Serif judul + Inter dibuang.** Serif kontras tinggi terasa seperti
   brosur/broadsheet, Inter adalah pilihan netral untuk semua dashboard.
   → Diganti Libre Franklin untuk judul dan label map (grotesque padat
   seperti huruf cetak pada label laci arsip, khas dan tegas) dan Archivo
   untuk isi dan kontrol (proporsi lebih lebar, angka tanggal dan ukuran
   file tetap jelas pada ukuran kecil). Dua keluarga ini jelas berbeda peran.
4. **Label huruf kapital ber-spasi lebar dibuang.** Tidak ada eyebrow
   ALL-CAPS, tidak ada panah `→` pada tautan, tidak ada string meta
   bertitik tengah. Semua copy kalimat biasa, aktif, bahasa Indonesia.
5. **Satu elemen berani saja.** Elemen itu adalah **stempel “Hanya lihat &
   download”** untuk pengguna read-only: lencana miring bergaya stempel
   tinta di pojok area file, langsung menjawab pertanyaan staf “kenapa saya
   tidak bisa mengunggah?”. Sisanya diam dan disiplin. Sebelumnya ada niat
   menambah strip statistik penyimpanan dan kartu sambutan — keduanya
   dipotong (aturan Chanel: lepas satu aksesori sebelum keluar).

### Token final (yang dibangun)

- Lemari baja `#2E3D38` — sidebar, hijau-abu lemari arsip besi
- Lemari gelap `#22302B` — dasar sidebar / teks judul di atas terang
- Kertas register `#EFF1ED` — latar area file, kertas dingin, bukan krem
- Permukaan `#FFFFFF` — baris register dan map
- Map manila `#DFAF4B` — hanya tab folder dan ikon folder
- Tinta arsip `#1E2A26` — teks utama
- Stempel `#A63A2A` — hanya stempel read-only dan tindakan hapus
- Garis laci `#D5DAD3` — pembatas register

### Layout final

Semua rata kiri. Sidebar = lemari: daftar tampilan sebagai label laci.
Area utama = meja register: breadcrumb seperti jalur map, lalu baris file
atau map bertab. Di ponsel sidebar menjadi baris label di atas area file.

```
┌──────────────┬──────────────────────────────────────┐
│ Arsip Kantor │  Cari file…            nama · keluar │
│              ├──────────────────────────────────────┤
│ Folder saya  │  Beranda / Dokumen Kantor            │
│ Dibagikan    │  [stempel: Hanya lihat & download]   │
│ Terbaru      │  ─ baris file ────────────────────── │
│              │  ─ baris file ────────────────────── │
└──────────────┴──────────────────────────────────────┘
```

### Prinsip final

- Nama tindakan tetap sama dari tombol sampai toast: tombol “Unggah file”
  menghasilkan toast “File terunggah”.
- Kosong dan gagal memberi arah, bukan suasana hati: folder kosong mengajak
  mengunggah (bila boleh), galat login menyuruh memeriksa nama pengguna.
- Izin terlihat: read-only bukan keadaan misterius, tapi stempel yang jelas.
