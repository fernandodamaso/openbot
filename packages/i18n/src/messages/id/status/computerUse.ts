import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/computerUse";

export const messages = {
  "status.computerUse.driverNotStarted": "Driver Kendali Komputer gagal dimulai. {reason}",
  "status.computerUse.driverStoppedBeforeAnswer": "Driver Kendali Komputer berhenti sebelum sempat merespons.",
  "status.computerUse.driverNoAnswer": "Driver Kendali Komputer tidak merespons. {reason}",
  "status.computerUse.driverStopped": "Driver Kendali Komputer berhenti.",
  "status.computerUse.unsupported": "Kendali Komputer tersedia di macOS, Windows, dan Linux.",
  "status.computerUse.driverMissing": "Versi OpenBot ini tidak menyertakan driver Kendali Komputer.",
  "status.computerUse.restartServer":
    "macOS memblokir klik dan pengetikan meskipun kedua izin sudah aktif. Di OpenBot pada Mac ini, klik kanan server ini lalu pilih “Mulai ulang server”. Jika terjadi lagi, hapus OpenBot dari “Aksesibilitas” (“Pengabaian Perlindungan Sistem & App” di macOS 27), tambahkan kembali, lalu mulai ulang server.",
  "status.computerUse.restartApp":
    "macOS memblokir klik dan pengetikan meskipun kedua izin sudah aktif. Di OpenBot pada Mac ini, buka Pengaturan > Kendali Komputer lalu pilih “Mulai ulang OpenBot”. Jika terjadi lagi, hapus OpenBot dari “Aksesibilitas” (“Pengabaian Perlindungan Sistem & App” di macOS 27), tambahkan kembali, lalu mulai ulang OpenBot.",
  "status.computerUse.inputRefused":
    "Di desktop ini, OpenBot tidak dapat mengetik atau mengeklik di aplikasi lain. Untuk tugas di situs web, minta agen menggunakan browser OpenBot.",
  "status.computerUse.progressActing": "Menggunakan aplikasi di komputer ini…",
  "status.computerUse.progressDeciding": "Menentukan langkah berikutnya di aplikasi…",
} as const satisfies PartialTranslation<typeof source>;
