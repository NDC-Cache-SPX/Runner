# Runner Checklist — Cache Order Task

Aplikasi pantau checklist runner: Google Sheets sebagai database, Apps Script sebagai backend, dan GitHub Pages (`index.html`) sebagai tampilan.

## Isi repo

- `Code.gs`: backend Apps Script (baca/filter data, checklist, impor CSV).
- `appsscript.json`: manifest Apps Script (timezone Asia/Jakarta, Web App dijalankan sebagai deployer).
- `index.html`: frontend GitHub Pages (CSS dan JavaScript inline).

## Tab spreadsheet

Tab yang dipakai aplikasi: `CacheOrders`, `ManualOrders`, `Checklist`, `ImportLog`.

Tab lama dari alur sebelumnya (`RunnerSlots`, `RunnerAssignments`, `RunnerChecklist`, `RunnerSessions`, `RunnerSettings`, `RunnerHistory`, `RunnerShiftSnapshot`) sudah diganti nama menjadi `Arsip_*` dan disembunyikan. Tab ini tidak dibaca oleh aplikasi.

`Checklist` punya 4 kolom: `Cache Order Task`, `Paket Tipis Checked`, `Updated At (WIB)`, `Diperiksa Oleh`. Kolom ke-4 ditambahkan otomatis oleh `Code.gs` saat pertama kali dijalankan, tanpa mengubah data lama.

## Perilaku penting

- Impor CSV membaca baris dengan `Binded Order Quantity` di atas 5.
- Duplikat `Cache Order Task` di dalam satu file CSV diabaikan. Baris pertama yang dipakai; jumlah duplikat dikembalikan ke frontend.
- Ukuran CSV maksimum 2 MB (backend dan frontend).
- Filter `Staging Area` di toolbar membatasi daftar ke satu staging area. Pilihan disimpan di browser sehingga runner tetap fokus saat membuka ulang halaman. Daftar area diambil dari data aktif, lengkap dengan jumlah task, dan bisa digabung dengan filter lain (checklist, kategori, status, Binded Qty, pencarian).
- Fokus area: kartu "Progres area" menampilkan selesai/total dan Binded terbuka area terpilih; chip area favorit (3 area yang paling sering dipilih) memberi tombol cepat; tombol "Salin tautan area" menyalin URL dengan parameter `?staging=NAMA` (area langsung aktif saat tautan dibuka); tombol "Ringkasan shift" menampilkan per area siapa mencentang berapa task dan sisa task terbuka; panel "Beban per staging area" menampilkan batang jumlah task terbuka per area dan bisa diklik untuk fokus.
- Alert task baru: saat refresh otomatis menemukan task baru pada tampilan yang sama, baris baru disorot dan task dengan Binded ≥ 30 memicu bunyi serta toast. Alert bisa dimatikan lewat tombol di baris fokus area.
- Tombol "Dicentang oleh saya" memfilter task Done yang dicentang dengan nama pengecek yang sedang diisi, untuk melihat kontribusi sendiri.
- Setiap centang menyimpan nama pengecek yang diisi di aplikasi (tersimpan di browser) di kolom `Diperiksa Oleh`. Jika nama kosong, backend memakai email pengguna Google yang sedang login; jika keduanya tidak tersedia, nilainya `Tidak diketahui`.
- Semua waktu ditulis sebagai teks `yyyy-MM-dd HH:mm:ss` WIB. Data lama dengan jam satu digit dinormalkan saat dibaca dan dirapikan di spreadsheet.
- Kategori dari `Task Remark`: `Reguler` (remark kosong), `Paket Tipis`, `Bulky`, `Liquid`, `MESIN`, `KACA`, `AL QUR'AN`. Huruf berulang dirapikan lebih dulu (`KAACCAA` → `KACA`). Toleransi salah ketik satu huruf hanya berlaku untuk kata target 5 huruf atau lebih, sehingga `KATA` tidak lagi dianggap `KACA`.

## Deploy

1. Buka project Apps Script, ganti isi `Code.gs` dengan file di repo ini, dan samakan `appsscript.json` (Project Settings → Show "appsscript.json" manifest file).
2. Simpan, lalu Deploy → Manage deployments → Edit → New version. URL `/exec` tetap sama.
3. `index.html` di branch `main` langsung menjadi halaman GitHub Pages setelah di-commit.
4. Buka ulang halaman dengan hard refresh.
