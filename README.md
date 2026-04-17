# Simulasi Chat Encrypted

Proyek ini memisahkan **backend** (API Express) dan **frontend** (Next.js). Untuk menjalankan aplikasi secara lokal, keduanya harus berjalan bersamaan.

## Persiapan sebelum menjalankan

1. **Node.js** (disarankan versi **LTS**), unduh dari [https://nodejs.org/](https://nodejs.org/).  
   Instalasi Node.js biasanya sudah menyertakan **npm**.

2. **Koneksi internet** (hanya diperlukan saat pertama kali atau setelah dependensi dihapus), karena skrip akan menjalankan `npm install` jika folder `node_modules` belum ada di `backend/` dan `frontend/`.

3. **Port bebas** di komputer Anda:
   - **3000** — frontend (Next.js, `next start`)
   - **3001** — backend (API)

   Pastikan tidak ada aplikasi lain yang memakai port tersebut saat menjalankan proyek ini.

## Menjalankan dengan satu langkah (disarankan) — mode produksi

Skrip **`run.sh`** dan **`run.bat`** menjalankan aplikasi dalam **mode produksi**, bukan server pengembangan (`next dev` / `tsx watch`):

1. Memasang dependensi jika `node_modules` belum ada.
2. **`npm run build`** di `backend/` (kompilasi TypeScript ke `dist/`) dan di `frontend/` (`next build`).
3. **`npm start`** di keduanya: backend menjalankan `node dist/index.js`, frontend menjalankan `next start`.

Setiap kali Anda menjalankan skrip, **build dijalankan ulang** agar artefak mengikuti kode terbaru (proses ini lebih lama daripada sekadar dev server, terutama pada build frontend).

### Windows — `run.bat`

- Double-click **`run.bat`**, atau jalankan dari Command Prompt/PowerShell setelah `cd` ke folder proyek.

**Ringkasan:**

- Memeriksa `node` dan `npm`.
- Install `node_modules` jika perlu.
- Build backend lalu build frontend.
- Membuka **jendela CMD baru** untuk backend (`npm start` di `backend`, dengan `NODE_ENV=production`).
- Menjalankan **frontend** di jendela yang sama (`npm start` di `frontend`).

**Catatan:** Setelah Anda menutup jendela frontend, **jendela backend tetap terbuka** sampai Anda menutupnya secara manual.

### Linux, macOS, atau WSL — `run.sh`

- Dari terminal:

  ```bash
  chmod +x run.sh   # hanya sekali, jika file belum bisa dieksekusi
  ./run.sh
  ```

**Ringkasan:**

- Memeriksa **Node.js** dan **npm**.
- Install `node_modules` jika perlu, lalu build backend dan frontend.
- Menjalankan **backend** di latar belakang, **frontend** di foreground (`NODE_ENV=production`).
- **Ctrl+C** menghentikan frontend dan mencoba menghentikan proses backend.

## Setelah berjalan

| Layanan   | URL                         |
|----------|-----------------------------|
| Frontend | http://localhost:3000       |
| Backend  | http://localhost:3001       |

Buka **http://localhost:3000** di peramban untuk menggunakan antarmuka aplikasi.

## Menjalankan secara manual — produksi

**Terminal 1 — backend**

```bash
cd backend
npm install          # jika belum pernah
npm run build
NODE_ENV=production npm start
```

**Terminal 2 — frontend**

```bash
cd frontend
npm install          # jika belum pernah
npm run build
NODE_ENV=production npm start
```

## Mode pengembangan (tanpa skrip `run.*`)

Untuk hot reload saat mengubah kode, jalankan dari dua terminal:

```bash
# backend
cd backend && npm run dev

# frontend
cd frontend && npm run dev
```

## Konfigurasi opsional (lanjutan)

- **URL API di frontend** — secara bawaan frontend memanggil API di `http://127.0.0.1:3001`. Anda bisa mengubahnya dengan **`NEXT_PUBLIC_API_BASE_URL`** (misalnya di `.env.local` pada folder `frontend`). Nilai ini dibaca saat **`next build`**, jadi setelah mengubahnya jalankan build frontend lagi.
- **Port backend** — variabel **`PORT`** saat menjalankan backend; bawaan **3001**.
- **Port frontend** — `next start` memakai **3000** secara bawaan; ubah dengan `npx next start -p <port>` jika perlu.

## Masalah yang sering muncul

- **“Permission denied” saat `./run.sh`** — jalankan `chmod +x run.sh` sekali.
- **Port sudah dipakai** — tutup aplikasi lain di port 3000 atau 3001, atau sesuaikan port seperti di atas.
- **`npm install` / build gagal** — periksa koneksi internet dan versi Node.js (gunakan rilis LTS).
- **Build lambat** — wajar pada `next build`; untuk iterasi cepat gunakan mode pengembangan (`npm run dev`).
