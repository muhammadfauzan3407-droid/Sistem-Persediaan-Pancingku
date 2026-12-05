# ERD dan Alur Sistem Persediaan Gudang Pancingku

Dokumen ini menggambarkan batas sistem, pengguna, model data, alur stok, dan keluaran laporan persediaan. Sistem hanya mengelola kuantitas persediaan barang untuk usaha mikro; tidak mencatat transaksi keuangan, nilai pembelian/penjualan, pembayaran, produksi, atau harga pokok penjualan (HPP).

## 1. Batas sistem dan pengguna

### Termasuk

- Data barang, satuan, kategori, pemasok, saldo saat ini, dan batas minimum.
- Penerimaan barang dari pembelian dan pengeluaran barang untuk penjualan.
- Retur pembelian (barang keluar kembali ke pemasok) dan retur penjualan (barang masuk kembali dari pembeli).
- Stok opname, penyesuaian selisih, riwayat mutasi, dan kartu gudang per barang.
- Laporan stok semua barang yang menampilkan posisi akhir saat ini tanpa riwayat mutasi.

Pembelian, penjualan, dan retur di sini adalah **pencatatan pergerakan barang berdasarkan kuantitas**, bukan pencatatan transaksi dagang: tidak ada detail pembeli, faktur, harga, tagihan, pembayaran, maupun laporan keuangan.

### Pengguna

| Pengguna | Tanggung jawab dalam siklus persediaan |
| --- | --- |
| Pemilik/pengelola usaha | Mengelola data barang, kategori, pemasok, batas minimum, dan memantau saldo serta kartu gudang. |
| Petugas gudang | Mencatat penerimaan/pengeluaran dan retur barang, menghitung fisik saat opname, serta melihat atau mencetak kartu gudang. |

Aplikasi memakai autentikasi Supabase. Pengguna yang login mengakses satu ruang persediaan bersama. Hak peran ditentukan berdasarkan email: `user1@gmail.com` berperan sebagai `owner` dan dapat mengelola barang serta data master; akun lain berperan sebagai `staff` dan dapat mencatat aktivitas serta stok opname. Pencatat dan pemeriksa opname berasal dari akun login, sedangkan petugas penghitung dipilih sebagai profil pengguna.

## 2. ERD

```mermaid
erDiagram
  CATEGORIES o|--o{ PRODUCTS : mengelompokkan
  SUPPLIERS o|--o{ PRODUCTS : pemasok_utama
  SUPPLIERS o|--o{ GOODS_RECEIPTS : memasok
  PROFILES o|--o{ GOODS_RECEIPTS : mencatat
  PROFILES o|--o{ GOODS_ISSUES : mencatat
  PROFILES o|--o{ RETURNS : mencatat
  PROFILES o|--o{ STOCK_MOVEMENTS : mencatat
  PROFILES o|--o{ STOCK_OPNAMES : membuat
  PROFILES o|--o{ STOCK_OPNAMES : menghitung
  PROFILES o|--o{ STOCK_OPNAMES : mencatat
  PROFILES o|--o{ STOCK_OPNAMES : memeriksa
  PRODUCTS ||--o{ GOODS_RECEIPTS : diterima
  PRODUCTS ||--o{ GOODS_ISSUES : dikeluarkan
  PRODUCTS ||--o{ RETURNS : diretur
  PRODUCTS ||--o{ STOCK_MOVEMENTS : memiliki_riwayat
  PRODUCTS ||--o{ STOCK_OPNAMES : diperiksa
  GOODS_RECEIPTS o|--o{ RETURNS : sumber_retur_pembelian
  GOODS_ISSUES o|--o{ RETURNS : sumber_retur_penjualan
  GOODS_RECEIPTS o|--o| STOCK_MOVEMENTS : sumber_mutasi
  GOODS_ISSUES o|--o| STOCK_MOVEMENTS : sumber_mutasi
  RETURNS o|--o| STOCK_MOVEMENTS : sumber_mutasi
  STOCK_MOVEMENTS o|--o| STOCK_OPNAMES : penyesuaian_opname

  PROFILES {
    uuid id PK
    text full_name
    text role
    timestamptz created_at
  }
  CATEGORIES {
    uuid id PK
    text name UK
    timestamptz created_at
  }
  SUPPLIERS {
    uuid id PK
    text name UK
    text phone
    text email
    timestamptz created_at
  }
  GOODS_RECEIPTS {
    uuid id PK
    text doc_no UK
    date receipt_date
    uuid supplier_id FK
    uuid product_id FK
    integer quantity
    uuid created_by FK
    text note
    timestamptz created_at
  }
  GOODS_ISSUES {
    uuid id PK
    text doc_no UK
    date issue_date
    uuid product_id FK
    integer quantity
    uuid created_by FK
    text note
    timestamptz created_at
  }
  RETURNS {
    uuid id PK
    text doc_no UK
    date return_date
    text return_type
    text stock_disposition
    uuid receipt_id FK
    uuid issue_id FK
    uuid product_id FK
    integer quantity
    uuid created_by FK
    text note
    timestamptz created_at
  }
  PRODUCTS {
    uuid id PK
    text sku UK
    text name
    uuid category_id FK
    uuid supplier_id FK
    text unit
    integer current_stock
    integer min_stock
    timestamptz created_at
    timestamptz updated_at
  }
  STOCK_MOVEMENTS {
    uuid id PK
    uuid product_id FK
    text movement_type
    integer quantity
    integer stock_before
    integer stock_after
    text reference
    text note
    text recorded_by
    uuid created_by FK
    uuid receipt_id FK
    uuid issue_id FK
    uuid return_id FK
    timestamptz created_at
  }
  STOCK_OPNAMES {
    uuid id PK
    uuid product_id FK
    uuid movement_id FK nullable
    uuid counted_by FK
    uuid recorded_by FK
    uuid checked_by FK
    uuid created_by FK
    text status
    text doc_no UK
    integer system_stock
    integer physical_stock
    integer difference
    uuid created_by FK
    timestamptz checked_at
    timestamptz approved_at
    text approval_note
    text note
    timestamptz created_at
  }
```

### Keterangan relasi

- Satu kategori dapat mengelompokkan banyak barang; kategori pada barang bersifat opsional.
- Satu pemasok dapat menjadi pemasok utama banyak barang; pemasok utama pada barang bersifat opsional.
- Setiap dokumen penerimaan, pengeluaran, dan retur mencatat satu barang dan kuantitas. Detail pelanggan, harga, faktur, dan pembayaran memang di luar lingkup.
- Retur pembelian menunjuk dokumen penerimaan asal; retur penjualan menunjuk dokumen pengeluaran asal. Barang harus sama dengan dokumen sumber dan akumulasi retur tidak boleh melebihi kuantitas asal.
- Satu dokumen penerimaan/pengeluaran/retur menghasilkan tepat satu mutasi. Mutasi menyimpan FK ke salah satu dokumen sumber yang sesuai dengan jenisnya.
- Satu barang memiliki banyak mutasi dan dapat memiliki banyak catatan opname.
- Opname baru dicatat dengan status `PENDING_APPROVAL`; saldo barang belum berubah dan belum ada mutasi penyesuaian.
- Saat disetujui pengguna selain pencatat, sistem membuat mutasi `ADJUSTMENT`, menyesuaikan saldo, dan mengisi `checked_by`. Sistem menolak persetujuan bila saldo sudah berubah sejak opname dicatat.
- Opname yang ditolak tidak mengubah saldo; alasan penolakan disimpan pada `approval_note`. FK `movement_id` hanya terisi setelah persetujuan, sedangkan data opname lama yang telah menyesuaikan stok dipertahankan sebagai `APPROVED`.
- `stock_movements` menjadi sumber riwayat kartu gudang; `products.current_stock` adalah saldo terkini yang diperbarui bersamaan dengan setiap mutasi.
- `stock_report` adalah view baca-saja untuk posisi saat ini seluruh barang, berisi `sku`, `name`, `unit`, `current_stock`, dan `min_stock`; view ini tidak memuat riwayat.
- `profiles.id` mengacu pada akun Supabase. Catatan aktivitas menyimpan `created_by` dan nama/email pencatat untuk kebutuhan audit.

## 3. Kamus data inti

### `products` — data barang

| Kolom | Aturan | Keterangan |
| --- | --- | --- |
| `id` | Primary key UUID | Identitas barang. |
| `sku` | Wajib, unik | Kode barang, dinormalisasi menjadi huruf besar. |
| `name` | Wajib | Nama barang. |
| `category_id` | FK opsional | Kategori; menjadi kosong bila kategori dihapus. |
| `supplier_id` | FK opsional | Pemasok utama; menjadi kosong bila pemasok dihapus. |
| `unit` | Wajib, default `pcs` | Satuan seperti pcs, set, atau roll. |
| `current_stock` | Bilangan bulat, minimal 0 | Saldo persediaan terkini. |
| `min_stock` | Bilangan bulat, minimal 0 | Batas peringatan stok minimum. |
| `created_at`, `updated_at` | Waktu otomatis | Waktu pembuatan dan perubahan data/saldo. |

Barang baru mulai dengan saldo nol. Saldo berubah melalui pencatatan barang masuk/keluar atau stok opname.

### `stock_movements` — kartu mutasi barang

| Kolom | Aturan | Keterangan |
| --- | --- | --- |
| `id` | Primary key UUID | Identitas mutasi. |
| `product_id` | FK wajib ke `products.id` | Barang yang berubah. Barang dengan riwayat tidak dapat dihapus. |
| `movement_type` | Salah satu jenis yang tertera di bawah | Jenis pergerakan persediaan. |
| `quantity` | Bilangan bulat, minimal 0 | Banyak unit yang berubah; untuk penyesuaian berisi besar selisih absolut. |
| `stock_before`, `stock_after` | Bilangan bulat, minimal 0 | Saldo tepat sebelum dan sesudah mutasi. |
| `reference` | Opsional | Nomor bukti penerimaan, pengeluaran, atau retur. |
| `note` | Opsional | Catatan singkat aktivitas. |
| `recorded_by` | Diisi dari akun login | Email pengguna yang menyimpan pencatatan. |
| `created_by` | FK opsional ke profil | ID akun yang menyimpan pencatatan. |
| `receipt_id`, `issue_id`, `return_id` | FK unik, paling banyak satu terisi | Dokumen sumber mutasi sesuai jenis aktivitas. |
| `created_at` | Waktu otomatis | Waktu pencatatan di sistem. |

Jenis mutasi:

| `movement_type` | Dampak terhadap stok |
| --- | --- |
| `OPENING` | Saldo awal hasil migrasi data lama; tidak tersedia sebagai aktivitas rutin baru. |
| `PURCHASE` | Penerimaan pembelian: stok bertambah. |
| `SALE` | Pengeluaran penjualan: stok berkurang. |
| `PURCHASE_RETURN` | Retur pembelian ke pemasok: stok berkurang. |
| `SALES_RETURN` | Retur penjualan: stok bertambah hanya jika `stock_disposition = RESTOCK`; barang karantina tidak menambah stok tersedia. |
| `ADJUSTMENT` | Penyesuaian hasil stok opname ke jumlah fisik. |

### `goods_receipts`, `goods_issues`, dan `returns` — dokumen pergerakan

| Tabel | Kolom penting | Keterangan |
| --- | --- | --- |
| `goods_receipts` | `doc_no`, `receipt_date`, `supplier_id`, `product_id`, `quantity`, `created_by` | Bukti kuantitas barang yang diterima dari pemasok. |
| `goods_issues` | `doc_no`, `issue_date`, `product_id`, `quantity`, `created_by` | Bukti kuantitas barang yang dikeluarkan untuk penjualan. |
| `returns` | `doc_no`, `return_date`, `return_type`, `stock_disposition`, `receipt_id` atau `issue_id`, `product_id`, `quantity`, `created_by` | Bukti retur dengan jenis yang jelas, hubungan ke dokumen asal, serta perlakuan kondisi barang. |

`return_type` membedakan `PURCHASE_RETURN` dan `SALES_RETURN`. Retur pembelian selalu mengurangi stok. Untuk retur penjualan, `stock_disposition` wajib `RESTOCK` (barang layak, menambah stok tersedia) atau `QUARANTINE` (barang rusak/tidak layak, tidak menambah stok tersedia). Barang karantina tetap tercatat dalam dokumen dan aktivitas retur dengan saldo sebelum/sesudah yang sama. Data retur penjualan lama saat migrasi dianggap layak masuk stok karena sebelumnya sudah menambah saldo.

Setiap dokumen mewakili **satu jenis barang**; bila ada beberapa barang, catat satu dokumen per barang. `doc_no` menjadi referensi yang tampil pada kartu gudang. Sistem tidak menyimpan pihak pembeli atau nilai uang.

### `stock_opnames` — hasil pemeriksaan fisik

| Kolom | Aturan | Keterangan |
| --- | --- | --- |
| `id` | Primary key UUID | Identitas opname. |
| `product_id` | FK wajib ke barang | Barang yang diperiksa. |
| `movement_id` | FK unik ke mutasi; nullable hingga disetujui dan untuk data lama | Mutasi penyesuaian yang dibuat saat opname disetujui. |
| `doc_no` | Nomor dokumen unik | Referensi hasil stok opname. |
| `system_stock` | Bilangan bulat, minimal 0 | Saldo sistem yang dikunci dan dibaca saat opname disimpan. |
| `physical_stock` | Bilangan bulat, minimal 0 | Jumlah hasil hitung fisik. |
| `difference` | Kolom terhitung: `physical_stock - system_stock` | Selisih positif berarti fisik lebih banyak; negatif berarti fisik kurang. |
| `counted_by` | FK ke `profiles.id`; nullable hanya untuk catatan lama yang tak dapat dipetakan | Akun petugas yang melakukan penghitungan fisik. |
| `recorded_by` | FK ke `profiles.id`; nullable hanya untuk catatan lama yang tak dapat dipetakan | Akun yang memasukkan dan mengirim hasil opname. |
| `checked_by` | FK ke `profiles.id`, nullable hingga diperiksa | Akun yang menyetujui atau menolak hasil. |
| `status` | Status alur: `DRAFT`, `IN_PROGRESS`, `PENDING_APPROVAL`, `APPROVED`, atau `REJECTED`; aplikasi saat ini mengirim opname langsung ke `PENDING_APPROVAL` | Hanya status `APPROVED` mengubah saldo dan menghasilkan mutasi penyesuaian. |
| `approval_note`, `checked_at`, `approved_at` | Opsional/waktu otomatis | Alasan penolakan dan waktu pemeriksaan/persetujuan. |
| `note`, `created_at` | Catatan opsional dan waktu otomatis | Keterangan dan waktu pencatatan. |

## 4. Alur satu siklus persediaan

1. **Siapkan data barang.** Pemilik/pengelola mengisi kode, nama, satuan, kategori/pemasok opsional, dan batas minimum. Saldo awal adalah nol.
2. **Catat penerimaan atau pengeluaran barang.** Petugas memilih jenis aktivitas, barang, kuantitas positif, pemasok untuk penerimaan, dan referensi bila ada. Sistem membuat dokumen penerimaan/pengeluaran dan mutasi kartu gudang dalam satu transaksi database.
3. **Catat retur sesuai arah dan kondisi barang.** Petugas memilih dokumen penerimaan asal untuk retur pembelian atau dokumen pengeluaran asal untuk retur penjualan. Retur pembelian mengurangi stok. Untuk retur penjualan, petugas wajib menandai barang layak (`RESTOCK`) atau rusak/tidak layak (`QUARANTINE`); hanya barang layak yang menambah stok tersedia. Sistem memeriksa barang dan sisa kuantitas yang boleh diretur, serta menolak pengeluaran yang melebihi saldo.
4. **Lakukan stok opname.** Petugas memilih barang, melihat saldo sistem saat itu, memilih profil penghitung, dan memasukkan jumlah fisik. Sistem menyimpan saldo sistem, hitung fisik, selisih, serta UUID penghitung dan pencatat dengan status `PENDING_APPROVAL`; saldo belum berubah.
5. **Periksa hasil.** Pengguna lain dapat menyetujui atau menolak hasil. Penyetujuan mengunci barang, memastikan saldo belum berubah sejak hitung, lalu menyimpan `checked_by`, membuat mutasi `ADJUSTMENT`, dan memperbarui saldo secara atomik. Penolakan wajib disertai alasan dan tidak mengubah saldo. Jika saldo sudah bergerak, opname harus ditolak dan dihitung ulang.
6. **Telusuri kartu gudang.** Pilih satu barang untuk melihat mutasi kronologis dengan barang masuk/keluar, saldo sesudah, referensi/catatan, dan akun pencatat. Kartu dapat dicetak.

## 5. Integritas data dan akses

- Saldo tidak boleh negatif; aktivitas yang mengeluarkan barang menolak jumlah di atas saldo.
- Produk hanya dapat dihapus bila belum memiliki mutasi atau opname. Kategori/pemasok boleh dihapus tanpa menghapus barang yang menggunakannya.
- Pencatatan mutasi dan opname hanya dilakukan melalui fungsi database transaksional; riwayat mutasi tidak diedit atau dihapus lewat aplikasi.
- RLS aktif di seluruh tabel persediaan. Akun `authenticated` melihat ruang data bersama; data tidak diisolasi per akun/toko.
- Hak peran dipaksa juga oleh fungsi database dan RLS: hanya profil `owner` yang dapat mengubah data barang, kategori, dan pemasok. Staf tetap dapat mencatat pergerakan serta membuat dan memeriksa stok opname sesuai aturan pencatat/pemeriksa.
- `service_role` tidak boleh ditempatkan di frontend.
- Skrip `backend/schema.sql` dapat diterapkan pada skema versi aplikasi sebelumnya. Skrip memetakan aktivitas lama `IN`/`OUT`/`ADJUST`, mempertahankan riwayat, menganggap catatan `Stok awal` sebagai saldo awal, dan menghapus kolom harga modal serta harga jual yang tak lagi digunakan.

## 6. Endpoint aplikasi

Semua endpoint data memerlukan access token Supabase pada header `Authorization: Bearer ...`.

| Method | Endpoint | Kegunaan |
| --- | --- | --- |
| `GET` | `/api/auth/config` | Konfigurasi login Supabase untuk frontend. |
| `GET` | `/api/dashboard` | Daftar barang dan ringkasan aktivitas terbaru. |
| `GET/POST` | `/api/products` | Membaca dan membuat data barang. |
| `PATCH/DELETE` | `/api/products/:id` | Mengubah atau menghapus barang yang belum memiliki riwayat. |
| `GET/POST` | `/api/movements` | Membaca atau mencatat pembelian, penjualan, dan retur. |
| `GET` | `/api/goods-receipts` | Membaca dokumen penerimaan sebagai sumber retur pembelian. |
| `GET` | `/api/goods-issues` | Membaca dokumen pengeluaran sebagai sumber retur penjualan. |
| `GET` | `/api/returns` | Membaca kuantitas retur untuk menghitung sisa kuantitas dokumen sumber. |
| `GET/POST` | `/api/opnames` | Membaca atau mengirim hasil opname untuk persetujuan. |
| `POST` | `/api/opnames/:id/approve` | Menyetujui opname, mencatat pemeriksa, dan menyesuaikan saldo secara atomik. |
| `POST` | `/api/opnames/:id/reject` | Menolak opname dengan alasan; saldo tetap. |
| `GET` | `/api/profiles` | Memuat daftar profil petugas untuk pencatatan/penghitungan opname. |
| `GET` | `/api/stock-card?product_id=...` | Membaca kartu gudang untuk satu barang. |
| `GET/POST` | `/api/categories` | Membaca atau menambah kategori. |
| `PATCH/DELETE` | `/api/categories/:id` | Mengubah atau menghapus kategori. |
| `GET/POST` | `/api/suppliers` | Membaca atau menambah pemasok. |
| `PATCH/DELETE` | `/api/suppliers/:id` | Mengubah atau menghapus pemasok. |

## 7. Penerapan

1. Jalankan seluruh isi `backend/schema.sql` di Supabase SQL Editor.
2. Buat akun untuk pemilik/pengelola dan petugas gudang melalui Supabase Authentication.
3. Jalankan `node backend/app.js` menggunakan Node.js 18+ dan buka `http://localhost:3000`.

Konfigurasi Supabase dapat diberikan melalui variabel lingkungan `SUPABASE_URL` dan `SUPABASE_PUBLISHABLE_KEY`.
