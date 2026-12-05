# Sistem Persediaan Gudang Pancingku

Aplikasi pencatatan persediaan untuk usaha mikro. Fokusnya hanya pada data barang dan kuantitas stok di gudang: penerimaan pembelian, pengeluaran penjualan, retur pembelian, retur penjualan, stok opname, dan kartu gudang. Aplikasi ini tidak mencatat faktur, pembayaran, nilai pembelian/penjualan, produksi, atau HPP.

## Fitur dan alur

1. Pemilik/pengelola mendaftarkan barang, satuan, kategori, pemasok, dan batas minimum stok.
2. Petugas gudang mencatat kuantitas barang masuk atau keluar untuk pembelian, penjualan, dan masing-masing retur. Sistem menyimpan saldo sebelum/sesudah dan akun pencatat.
3. Retur pembelian dan penjualan ditautkan ke dokumen asal dan jumlah retur divalidasi. Retur penjualan wajib ditandai layak masuk stok atau rusak/karantina; barang karantina tidak menambah saldo tersedia.
4. Petugas melakukan stok opname dengan memilih barang, melihat saldo menurut sistem, memilih profil penghitung, dan memasukkan jumlah fisik. Hasil menunggu persetujuan; saldo hanya berubah setelah pengguna lain menyetujuinya. Persetujuan mencatat pemeriksa dan membuat mutasi penyesuaian secara atomik, sedangkan penolakan memerlukan alasan.
5. Kartu gudang menampilkan urutan mutasi, kuantitas masuk/keluar, saldo berjalan, referensi, dan pencatat. Kartu dapat dicetak.

Setiap dokumen penerimaan, pengeluaran, atau retur mencatat satu barang dan kuantitas. Sistem ini tidak menyimpan harga, pembeli, faktur, pembayaran, produksi, ataupun HPP.

## Struktur

```text
frontend/
  index.html
  styles.css
  app.js
backend/
  app.js
  schema.sql
docs/
  skema-sistem-persediaan.md
```

## Menjalankan aplikasi

1. Buka Supabase **SQL Editor**, lalu jalankan seluruh `backend/schema.sql`. Skrip ini membuat profil pengguna, master barang, dokumen penerimaan/pengeluaran/retur, mutasi kartu gudang, opname, dan fungsi transaksional. Skrip memigrasikan jenis mutasi versi sebelumnya serta menghapus kolom harga modal dan harga jual yang tidak dipakai sistem persediaan.
2. Di Supabase **Authentication > Users**, buat atau undang akun pemilik/pengelola dan petugas gudang. Pastikan email sudah dikonfirmasi.
3. Pilih salah satu cara membuka aplikasi:

   - **Langsung:** buka `frontend/index.html`, atau sajikan folder `frontend` dengan ekstensi Live Server di VS Code. Untuk alamat lokal seperti `localhost:5500` atau `127.0.0.1:3100`, aplikasi memakai Supabase secara langsung dari browser; backend Node.js tidak diperlukan.
   - **Dengan backend (disarankan):** jalankan server menggunakan Node.js 18 atau lebih baru:

   ```powershell
   node backend/app.js
   ```

   Lalu buka `http://localhost:3000`.

URL dan publishable key Supabase bawaan tersedia di konfigurasi frontend/backend. Jika login menampilkan `Invalid API key`, buka **Pengaturan koneksi Supabase** pada halaman login dan masukkan URL serta publishable/anon public key dari project yang sama. Pengaturan disimpan hanya di browser tersebut; backend menerima public key browser untuk permintaan data yang tetap dilindungi access token pengguna dan RLS. Untuk konfigurasi backend lain, atur variabel lingkungan `SUPABASE_URL` dan `SUPABASE_PUBLISHABLE_KEY`. Jangan gunakan atau menaruh `service_role` key di aplikasi.

## Pengguna

- **Pemilik/pengelola usaha:** mengelola data barang, kategori, pemasok, dan memantau persediaan.
- **Petugas gudang:** mencatat pergerakan barang, melakukan stok opname, serta melihat atau mencetak kartu gudang.

Semua pengguna yang login memakai ruang persediaan bersama. Penghitung dipilih dari profil, pencatat diambil dari akun yang mengirim hasil, dan pemeriksa diambil dari akun lain yang menyetujui atau menolak opname. Pencatat tidak dapat menyetujui hasil yang dicatatnya sendiri.

Peran dibatasi di tingkat database: `user1@gmail.com` adalah `owner` dan mengelola barang, kategori, serta pemasok. Akun lain menjadi `staff` dan dapat mencatat aktivitas gudang serta membuat atau memeriksa stok opname.

Untuk ERD, kamus data, definisi selisih stok, dan rincian endpoint, lihat [docs/skema-sistem-persediaan.md](docs/skema-sistem-persediaan.md).
