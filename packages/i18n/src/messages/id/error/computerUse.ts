import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "Versi OpenBot ini tidak memiliki aplikasi yang dapat diseret.",
  "error.computerUse.helpWindowChanged": "Jendela bantuan izin berubah sebelum penyeretan dimulai.",
  "error.computerUse.noAppToShow": "Versi OpenBot ini tidak memiliki aplikasi yang dapat ditampilkan.",
  "error.computerUse.screenModel":
    "Glide memerlukan model Codex, Claude, atau Gemini yang tersedia dan dapat membaca gambar.",
  "error.computerUse.assistantFailed": "Asisten tidak dapat menyelesaikan langkah ini. Coba lagi.",
  "error.computerUse.noAnswer": "Model tidak menjawab. Silakan ucapkan lagi.",
  "error.computerUse.signedOut": "Akun AI sudah keluar. Masuk lagi di OpenBot.",
  "error.computerUse.busy": "OpenBot sedang memproses permintaan lain. Coba lagi sebentar lagi.",
  "error.computerUse.overloaded": "Model sedang sibuk. Coba lagi sebentar lagi.",
  "error.computerUse.offline": "Model tidak dapat dihubungi. Periksa koneksi internet.",
  "error.computerUse.permissionRequest": "Tinjau permintaan izin sistem. OpenBot berhenti dan mengosongkan antrean.",
  "error.computerUse.queueFull": "Antrean penuh. Tunggu hingga satu permintaan selesai.",
  "error.computerUse.enable":
    "Aktifkan Kendali Komputer di OpenBot dan izinkan akses layar untuk mengendalikan aplikasi.",
  "error.computerUse.changed": "Jendela target berubah. Beri tahu saya langkah berikutnya.",
  "error.computerUse.promptInTheWay": "Pesan macOS menutupi tempat itu. Jawab pesan itu, lalu minta saya lagi.",
  "error.computerUse.backgroundDrag":
    "Saya tidak dapat menyeret di jendela ini tanpa menggerakkan penunjuk Anda. Saya berhenti.",
  "error.computerUse.protectedApp":
    "Saya tidak dapat mengontrol OpenBot, pengelola kata sandi, terminal, atau pengaturan dan alat sistem. Lakukan langkah ini sendiri.",
  "error.computerUse.limit": "Saya menjeda tugas ini. Minta saya untuk melanjutkan.",
  "error.computerUse.noDriver": "Komputer ini tidak memiliki driver Kendali Komputer.",
  "error.computerUse.socketPathTooLong":
    "Panjang jalur soket Kendali Komputer adalah {length} karakter, sedangkan sistem ini mengizinkan {limit} karakter.",
  "error.computerUse.socketDirectoryNotDirectory": "Direktori soket Kendali Komputer {path} bukan direktori.",
  "error.computerUse.socketDirectoryOtherOwner": "Direktori soket Kendali Komputer {path} milik pengguna lain.",
  "error.computerUse.socketDirectoryShared": "Direktori soket Kendali Komputer {path} dapat diakses pengguna lain.",
  "error.computerUse.socketNotReady": "Koneksi tidak diterima dalam {seconds} detik. {reason}",
  "error.computerUse.stoppedByUser":
    "Pengguna menghentikan Kendali Komputer untuk agen ini. Jangan gunakan Kendali Komputer lagi dalam giliran ini.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. Aplikasi tidak mengonfirmasi penekanan ini, jadi tindakannya mungkin sudah berjalan. Sebelum menekan lagi, baca jendela dan periksa hasilnya, misalnya antrean cetak.",
} as const satisfies PartialTranslation<typeof source>;
