# Website sistem irigasi BRMP

Frontend React/TypeScript dan backend Node.js/Express untuk pemantauan sensor serta kontrol penyiraman melalui MQTT. Database menggunakan MySQL.

## Main Controller 2.6.2-uji (dua katup)

Di `Backend/.env`, atur `MQTT_PROFILE=controller-v2` dan `MQTT_URL=mqtts://<alamat-broker>:8883`. Isi `MQTT_USERNAME` dan `MQTT_PASSWORD` dengan akun yang memiliki akses baca. Jika broker menggunakan CA privat, simpan sertifikat sebagai `Backend/mqtt-ca.local.pem` dan atur `MQTT_CA_FILE=mqtt-ca.local.pem`. Komputer yang menjalankan backend harus dapat menjangkau broker. Gunakan `VITE_API_MODE=http` di `Frontend/.env.local`, lalu mulai ulang aplikasi setelah konfigurasi berubah.

| Topik MQTT | Informasi di website |
| --- | --- |
| `irigasi/brmp01/sensor` | Kelembapan tanah, suhu tanah, suhu udara, dan kelembapan udara. Firmware mengirim paket setiap 60 detik. |
| `irigasi/brmp01/status` | Mode, katup aktif V01 atau V02, sisa durasi, antrean, tegangan baterai panel utama, dan kondisi sambungan LoRa. Firmware mengirim status setiap 30 detik dan saat katup berubah. |
| `irigasi/brmp01/lwt` | Status koneksi Main Controller ke broker. Dashboard menunggu pesan langsung sebelum menampilkan Online. |

Beranda dan halaman Kontrol selalu menampilkan V01–V13. Atur `CONTROLLER_VALVE_COUNT` sesuai `NUM_VALVE` pada ESP (2 untuk firmware uji). Dalam mode Manual pada panel, petugas dapat memilih satu jalur dari website atau menjalankan Semua Jalur. Semua Jalur menyiram katup yang terpasang secara berurutan. Jalur tambahan dapat masuk antrean selama penyiraman berlangsung. Hentikan Semua menghentikan katup dan membatalkan antrean.

Untuk kontrol web, akun MQTT backend juga memerlukan akses tulis ke `irigasi/brmp01/cmd` dan akses baca ke `irigasi/brmp01/ack`. Backend menunggu konfirmasi dari ESP untuk perintah penyiraman. Pembacaan sensor dan antrean menggunakan tabel yang sudah ada.

## Kontrol penyiraman dengan profil `legacy`

Gunakan `MQTT_PROFILE=legacy` untuk firmware dengan protokol kontrol 13 jalur yang dijelaskan di bagian ini.

- Pilih satu jalur V01–V13 atau Semua Jalur untuk penyiraman berurutan.
- Saat penyiraman berjalan, satu jalur lain dapat ditambahkan ke antrean. Semua Jalur dimulai saat tidak ada siklus aktif atau perintah yang masih menunggu.
- Preset durasi: 30 detik, 1 menit, 2 menit, dan 3 menit. Custom menerima 30–300 detik.
- Hentikan Semua menghentikan jalur aktif dan membatalkan antrean. Penghentian fisik mengikuti respons controller.
- Kontrol manual dapat diminta saat mode AUTO; tidak perlu mengganti mode di halaman Kontrol.
- Akun viewer hanya memantau. Pengiriman perintah dibatasi untuk admin dan perangkat yang online serta tidak berstatus ERROR.

Home menampilkan SISTEM ONLINE/OFFLINE dan warna hijau/merah sesuai status koneksi. Data sensor yang belum diperbarui diberi label Menunggu data terbaru. Halaman Jadwal dan informasi Jadwal Berikutnya sudah dihilangkan dari tampilan; kontrak/API jadwal tetap tersedia untuk kompatibilitas perangkat.

## Menjalankan lokal

Gunakan Node.js minimal 24 sesuai package.json. Jalankan layanan MySQL dan broker MQTT yang dikonfigurasi pada backend.

### Backend

1. Salin Backend/.env.example menjadi Backend/.env, lalu isi koneksi database, JWT_SECRET, dan kredensial MQTT bila digunakan.
2. Untuk database baru, gunakan Backend/sql/01_schema.sql lalu 02_seed.sql. Jika database sudah ada, pertahankan data dan skemanya; jangan menjalankan ulang pembuatan tabel.
3. Dari folder Backend:

```powershell
npm.cmd ci
npm.cmd run dev
```

Contoh konfigurasi menggunakan port 3001. Pemeriksaan server: http://127.0.0.1:3001/api/health.

Akun aplikasi dibuat melalui skrip buat-user dengan username, kata sandi, nama, dan peran milik pengguna. Contoh bentuk perintah:

```text
npm run buat-user -- <username> <password> "<nama>" <admin|viewer>
```

### Frontend

1. Salin Frontend/.env.example menjadi Frontend/.env.local. Nilai VITE_API_MODE=http menghubungkan aplikasi ke backend; mock menjalankan simulasi di memori.
2. Dari folder Frontend:

```powershell
npm.cmd ci
npm.cmd run dev -- --host 127.0.0.1 --port 5188 --strictPort
```

Buka http://127.0.0.1:5188/. Proxy /api dan /socket.io mengarah ke backend http://127.0.0.1:3001. Jika alamat/port diubah, sesuaikan CORS_ORIGIN dan variabel proses VITE_BACKEND_URL.

## Durasi dan database untuk profil `legacy`

POST /api/watering menerima durationMin serta zone opsional:

```json
{ "zone": 12, "durationMin": 0.5 }
```

Permintaan tersebut memilih V12 selama 30 detik. Tanpa zone, seluruh V01–V13 masuk antrean. Endpoint kontrol memerlukan token admin.

Durasi perintah baru disimpan sebagai detik bulat pada control_commands.payload.durationSec. Data lama tetap dibaca melalui duration_min. Karena payload sudah tersedia pada skema awal, migrasi 03_manual_duration.sql bersifat opsional; migrasi tersebut hanya memperluas kolom duration_min menjadi DECIMAL(10,6).

## Kontrak perangkat untuk profil `legacy`

Antrean backend menunggu laporan valve aktif dan penutupan dari controller. Firmware perlu melaporkan system/active_valve dengan nomor jalur aktif dan nilai 0 setelah valve menutup. Durasi pada topik control/command/duration menggunakan menit dan dapat berupa pecahan, misalnya 0.5 untuk 30 detik. Firmware harus membacanya sebagai angka pecahan.

Pembaruan folder website tidak mengubah firmware. Keberhasilan pengujian aplikasi tidak menggantikan pengujian katup fisik. Sistem dirancang untuk 13 jalur; pemasangan dua solenoid hanya mengalirkan air pada dua jalur yang terpasang.

## Validasi

Dari folder Backend:

```powershell
npm.cmd run build
node --experimental-test-module-mocks --test tests/*.test.mjs
```

Dari folder Frontend:

```powershell
npx.cmd tsc --noEmit
npm.cmd run build
```
