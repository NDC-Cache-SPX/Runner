# Runner Checklist — Cache Order Task

Aplikasi pantau checklist runner: Google Sheets sebagai database, Apps Script sebagai backend, dan GitHub Pages (`index.html`) sebagai tampilan.

## Isi repo

- `Code.gs`: backend Apps Script (baca/filter data, checklist, impor CSV).
- `appsscript.json`: manifest Apps Script (timezone Asia/Jakarta, Web App dijalankan sebagai deployer).
- `index.html`: frontend GitHub Pages (CSS dan JavaScript inline).

## Tab spreadsheet

Tab yang dipakai aplikasi: `CacheOrders`, `ManualOrders`, `Checklist`, `ImportLog`, `Petugas`, `Penugasan`, `RiwayatTugas`.

- `Petugas`: daftar runner. Kolom: `OPS ID`, `Nama`, `Staging Area`, `PIC` (pisahkan beberapa PIC dengan koma). Runner login dengan OPS ID + Nama yang cocok dengan tab ini; area staging diambil dari sini. Header lama `Operator` diganti otomatis menjadi `PIC` saat schema dibaca. Runner bisa ditambah, diubah, dan dihapus dari menu PIC tanpa membuka spreadsheet.
- `Penugasan`: tugas dari PIC per task. Kolom: `Cache Order Task`, `OPS ID`, `Ditugaskan Ke`, `Batas Waktu`, `Ditugaskan Oleh`, `Ditugaskan Pada (WIB)`.
- `RiwayatTugas`: catatan setiap pembagian tugas (waktu, PIC, staging, runner, jumlah, mode, batas waktu, daftar task).

Tab `Petugas`, `Penugasan`, dan `RiwayatTugas` dibuat otomatis oleh `setupBackend()` (header saja). Isi `Petugas` (atau tambah runner dari menu PIC) sebelum runner login.

## Peran dan login

- **Runner**: masuk dengan OPS ID + Nama yang cocok dengan tab `Petugas`. Hanya melihat task di area stagingnya (nama staging sama dengan atau berawalan area runner) ditambah tugas dari PIC untuk dirinya. Nama pengecek otomatis memakai nama runner. Tab `Tugas Saya` mengumpulkan tugas dari PIC, urut dari batas waktu terdekat. Runner tidak bisa mengunggah CSV atau membagikan tugas.
- **PIC**: masuk dengan password. Password disimpan di Script Properties Apps Script dengan nama `PIC_PASSWORD` (bukan di halaman). Jika belum ada, `setupBackend()` membuat password acak dan mengembalikannya di kolom `picPasswordCreated`; password bisa diganti lewat fungsi editor `setPicPassword('password-baru')`. PIC melihat semua area, mengunggah CSV, dan membagikan tugas.
- Sesi login disimpan di `sessionStorage` browser dan berlaku 6 jam. Jika backend menolak sesi, halaman kembali ke layar login.
- Semua aksi backend (baca data, centang, impor CSV, bagi tugas) wajib memakai sesi yang sah. Hanya PIC yang boleh mengimpor CSV dan membagikan tugas.

## Tugas PIC

Menu `Tugas PIC` (khusus PIC) tampil pertama setelah login:

- Klik huruf A, B, C, dan seterusnya untuk membuka checklist semua staging yang namanya diawali huruf itu. Tiap baris staging punya kotak centang. Di bawah checklist ada pilihan runner, `Batas waktu` (opsional), lalu tombol `Bagikan task staging tercentang` yang membagikan semua task terbuka di staging tercentang ke runner terpilih. Tombol `Centang semua` dan `Kosongkan` membantu memilih cepat.
- Pilihan `Semua` (tanpa huruf) dan kotak cari menampilkan staging yang cocok. Pada mode ini daftar staging dibatasi 5 per halaman dengan tombol halaman, jadi panel tidak panjang dan data task baru diminta saat staging dipilih. Tiap staging menampilkan jumlah task terbuka, nama runner yang sudah ditugaskan, dan petugas area tersebut dari tab `Petugas`.
- Bagian `Input runner` bisa menambah, mengubah, dan menghapus runner di tab `Petugas` (OPS ID, Nama, Staging Area, PIC). Hanya sesi PIC yang boleh memakai aksi `savePetugas` dan `deletePetugas`.
- Tombol `Bagi tugas` di baris staging membuka daftar task terbuka di staging itu (maksimum 500 task pertama) untuk memilih sebagian task. PIC bisa memilih runner, mengisi `Batas waktu` (opsional, format JJ:MM), lalu memakai `Bagikan semua`, `Bagi rata` (dibagi ke runner area ini mulai dari beban Binded terbuka paling ringan), `Bagi per operator` (tiap operator dikirim ke runner yang biasa menanganinya), atau `Beri tugas yang dicentang` untuk sebagian task.
- Tugas yang sudah dibagikan muncul di kolom `Ditugaskan ke` dan `Batas waktu` pada daftar task. Runner melihatnya sebagai badge `dari PIC`, juga di tab `Tugas Saya`.
- Tab `Riwayat tugas` (khusus PIC) menampilkan 30 catatan terbaru, terbaru di atas.
- Task yang sudah selesai (sudah dicentang) tidak bisa dibagikan. Pembagian ulang task yang sama akan memperbarui baris `Penugasan` yang ada.

## Hero tab

Bagian utama ditampilkan satu per satu lewat tab horizontal di bawah judul halaman, jadi halaman tidak perlu digulir jauh ke bawah.

- PIC: `Tugas PIC` (default), `Daftar task`, `Ringkasan area`, `Riwayat tugas`.
- Runner: `Area saya`, `Tugas Saya`, `Ringkasan area`.

Tab terakhir yang dipilih diingat di browser per peran. Panel `Beban per staging area` di `Ringkasan area` bisa dibuka/tutup, dan judulnya selalu menampilkan ringkasan jumlah area serta task terbuka.

Tab lama dari alur sebelumnya (`RunnerSlots`, `RunnerAssignments`, `RunnerChecklist`, `RunnerSessions`, `RunnerSettings`, `RunnerHistory`, `RunnerShiftSnapshot`) sudah diganti nama menjadi `Arsip_*` dan disembunyikan. Tab ini tidak dibaca oleh aplikasi.

`Checklist` punya 4 kolom: `Cache Order Task`, `Paket Tipis Checked`, `Updated At (WIB)`, `Diperiksa Oleh`. Kolom ke-4 ditambahkan otomatis oleh `Code.gs` saat pertama kali dijalankan, tanpa mengubah data lama.

## Perilaku penting

- Impor CSV membaca baris dengan `Binded Order Quantity` di atas 5.
- Duplikat `Cache Order Task` di dalam satu file CSV diabaikan. Baris pertama yang dipakai; jumlah duplikat dikembalikan ke frontend.
- Ukuran CSV maksimum 2 MB (backend dan frontend).
- Filter `Staging Area` di toolbar membatasi daftar ke satu staging area. Pilihan disimpan di browser sehingga runner tetap fokus saat membuka ulang halaman. Daftar area diambil dari data aktif, lengkap dengan jumlah task, dan bisa digabung dengan filter lain (checklist, kategori, status, Binded Qty, pencarian).
- Fokus area: kartu "Progres area" menampilkan selesai/total dan Binded terbuka area terpilih; chip area favorit (3 area yang paling sering dipilih) memberi tombol cepat; tombol "Salin tautan area" menyalin URL dengan parameter `?staging=NAMA` (area langsung aktif saat tautan dibuka); tombol "Ringkasan shift" menampilkan per area siapa mencentang berapa task dan sisa task terbuka; panel "Beban per staging area" menampilkan batang jumlah task terbuka per area, bisa dibuka/tutup, dan bisa diklik untuk fokus.
- Alert task baru: saat refresh otomatis menemukan task baru pada tampilan yang sama, baris baru disorot dan task dengan Binded ≥ 30 memicu bunyi serta toast. Alert bisa dimatikan lewat tombol di baris fokus area.
- Tombol "Dicentang oleh saya" memfilter task Done yang dicentang dengan nama pengecek yang sedang diisi, untuk melihat kontribusi sendiri.
- Setiap centang menyimpan nama pengecek yang diisi di aplikasi (tersimpan di browser) di kolom `Diperiksa Oleh`. Jika nama kosong, backend memakai email pengguna Google yang sedang login; jika keduanya tidak tersedia, nilainya `Tidak diketahui`.
- Semua waktu ditulis sebagai teks `yyyy-MM-dd HH:mm:ss` WIB. Data lama dengan jam satu digit dinormalkan saat dibaca dan dirapikan di spreadsheet.
- Kategori dari `Task Remark`: `Reguler` (remark kosong), `Paket Tipis`, `Bulky`, `Liquid`, `MESIN`, `KACA`, `AL QUR'AN`. Huruf berulang dirapikan lebih dulu (`KAACCAA` → `KACA`). Toleransi salah ketik satu huruf hanya berlaku untuk kata target 5 huruf atau lebih, sehingga `KATA` tidak lagi dianggap `KACA`.

## Deploy

1. Buka project Apps Script, ganti isi `Code.gs` dengan file di repo ini, dan samakan `appsscript.json` (Project Settings → Show "appsscript.json" manifest file).
2. Jalankan `setupBackend()` sekali dari editor. Fungsi ini membuat tab `Petugas`, `Penugasan`, `RiwayatTugas` (dan mengganti header `Operator` menjadi `PIC` di tab `Petugas`) serta, jika belum ada, password PIC acak (nilainya ada di hasil `picPasswordCreated`). Catat password itu, lalu isi tab `Petugas` atau tambah runner dari menu PIC.
3. Simpan, lalu Deploy → Manage deployments → Edit → New version. URL `/exec` tetap sama. Akses Web App tetap `Anyone`.
4. `index.html` di branch `main` langsung menjadi halaman GitHub Pages setelah di-commit.
5. Buka ulang halaman dengan hard refresh, lalu login sebagai Runner atau PIC.
