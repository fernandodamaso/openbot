import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/marketplace";

export const messages = {
  "marketplace.category.coding": "Pemrograman",
  "marketplace.category.design": "Desain",
  "marketplace.category.dataAnalytics": "Data & Analitik",
  "marketplace.category.documents": "Dokumen",
  "marketplace.category.productivity": "Produktivitas",
  "marketplace.category.research": "Riset",
  "marketplace.category.automation": "Otomatisasi",
  "marketplace.category.other": "Lainnya",
  "marketplace.loadFailed": "Gagal memuat Marketplace.",
  "marketplace.loading.skills": "Memuat keahlian",
  "marketplace.loading.agents": "Memuat agen",
  "marketplace.noMatch.skills": "Tidak ada keahlian yang cocok dengan pencarian ini.",
  "marketplace.noMatch.agents": "Tidak ada agen yang cocok dengan pencarian ini.",
  "marketplace.loadMore": "Muat lagi",
  "marketplace.version": "Versi {version}",
  "marketplace.title": "Marketplace",
  "marketplace.kinds": "Jenis konten Marketplace",
  "marketplace.tab.agents": "Agen",
  "marketplace.tab.skills": "Keahlian",
  "marketplace.description.apps": "Hubungkan alat dan layanan yang digunakan agen Anda.",
  "marketplace.description.agents": "Agen siap pakai dengan instruksi dan keahlian sendiri.",
  "marketplace.description.skills": "Instruksi yang mengajarkan agen cara mengerjakan tugas atau menggunakan alat.",
  "marketplace.plugins.missing": "Plugin ini tidak ada di katalog OpenBot.",
  "marketplace.agents.loadingDetail": "Memuat detail agen…",
  "marketplace.agents.skills": "Keahlian",
  "marketplace.agents.routines": "Rutinitas",
  "marketplace.agents.routineInactive": "Tidak aktif",
  "marketplace.agents.by": "oleh {name}",
  "marketplace.agents.routineCount": { other: "{count} rutinitas" },
  "marketplace.agents.yours": "Agen Anda",
  "marketplace.agents.all": "Semua agen",
  "marketplace.agents.missing": "Agen ini tidak ada di Marketplace.",
  "marketplace.agents.trust.reviewed":
    "Dibuat oleh pengguna OpenBot lain. OpenBot telah meninjaunya sebelum diterbitkan.",
  "marketplace.agents.trust.reviewedBeforeAdd":
    "Dibuat oleh pengguna OpenBot lain. OpenBot telah meninjaunya sebelum diterbitkan. Setelah ditambahkan, agen ini dapat bertindak atas nama Anda.",
  "marketplace.agents.trust.pending": "Dibagikan oleh pembuatnya sebelum ditinjau OpenBot.",
  "marketplace.agents.trust.pendingBeforeAdd":
    "Dibagikan oleh pembuatnya sebelum ditinjau OpenBot. Setelah ditambahkan, agen ini dapat bertindak atas nama Anda.",
  "marketplace.agents.source.pending": "Belum ditinjau",
  "marketplace.skill.loading": "Memuat keahlian",
  "marketplace.try.readFailed": "OpenBot tidak dapat membaca keahlian agen ini. Coba lagi.",
  "marketplace.try.enable": "Aktifkan keahlian ini di pengaturan agen untuk mencobanya.",
  "marketplace.try.repair": "Perbaiki keahlian ini di pengaturan agen untuk mencobanya.",
  "marketplace.try.update": "Perbarui keahlian ini untuk mencoba versi ini.",
  "marketplace.try.composerUnavailable": "Kotak pesan agen tidak tersedia.",
  "marketplace.open": "Buka {name}",
  "marketplace.tab.apps": "Aplikasi",
  "marketplace.crumbs.label": "Lokasi",
  "marketplace.search.label": "Cari di Marketplace",
  "marketplace.search.placeholder": "Cari",
  "marketplace.installs": { other: "{installs} instalasi" },
  "marketplace.filter.clear": "Hapus filter",
  "marketplace.noMatch.apps": "Tidak ada aplikasi yang cocok dengan pencarian ini.",
  "marketplace.noMatch.filters": "Tidak ada yang sesuai dengan filter.",
  "marketplace.noMatch.showAgents": { other: "Tampilkan {count} agen" },
  "marketplace.noMatch.showApps": { other: "Tampilkan {count} aplikasi" },
  "marketplace.noMatch.showSkills": { other: "Tampilkan {count} keahlian" },
  "marketplace.empty.agents": "Belum ada agen di Marketplace.",
  "marketplace.empty.apps": "Belum ada aplikasi di Marketplace.",
  "marketplace.empty.skills": "Belum ada keahlian di Marketplace.",
  "marketplace.properties.creator": "Pembuat",
  "marketplace.properties.category": "Kategori",
  "marketplace.properties.version": "Versi",
  "marketplace.properties.updated": "Diperbarui",
  "marketplace.properties.installs": "Instalasi",
  "marketplace.agent.add": "Tambah",
  "marketplace.agent.addNamed": "Tambah {name}",
  "marketplace.agent.addAgent": "Tambah agen",
  "marketplace.agent.added": "Ditambahkan",
  "marketplace.agent.updateAvailable": "Pembaruan tersedia",
  "marketplace.agent.update": "Perbarui",
  "marketplace.agent.openChat": "Buka obrolan",
  "marketplace.agentUpdate.title": "Perbarui {name}?",
  "marketplace.agentUpdate.body": {
    other: "{count} keahlian memiliki perubahan lokal. Perubahan tetap tersimpan kecuali Anda memilih Ganti.",
  },
  "marketplace.agentUpdate.listLabel": "Keahlian dengan perubahan lokal",
  "marketplace.agentUpdate.keep": "Perubahan Anda dipertahankan",
  "marketplace.agentUpdate.lost": "Perubahan Anda akan hilang",
  "marketplace.agentUpdate.choiceLabel": "Pertahankan atau ganti {name}",
  "marketplace.agentUpdate.keepOption": "Pertahankan",
  "marketplace.agentUpdate.replace": "Ganti",
  "marketplace.agentUpdate.others": { other: "{count} keahlian lain juga diperbarui." },
  "marketplace.agentUpdate.confirm": "Perbarui agen",
  "marketplace.app.connect": "Hubungkan",
  "marketplace.app.reconnect": "Hubungkan kembali",
  "marketplace.app.connectNamed": "Hubungkan {name}",
  "marketplace.app.reconnectNamed": "Hubungkan kembali {name}",
  "marketplace.app.addAgent": "Tambah agen",
  "marketplace.app.addAgentNamed": "Tambah agen untuk {name}",
  "marketplace.app.connected": "Terhubung",
  "marketplace.app.attention": "Perlu perhatian",
  "marketplace.app.partialTitle": "{name} belum lengkap",
  "marketplace.app.partialDescription":
    "Beberapa aplikasi atau keahliannya belum diinstal. Hubungkan kembali untuk menginstalnya.",
  "marketplace.app.pausedTitle": "{name} dinonaktifkan",
  "marketplace.app.pausedDescription": "Agen tidak mendapat alat dari {name}. Hubungkan kembali untuk mengaktifkannya.",
  "marketplace.app.notConnected": "Tidak terhubung",
  "marketplace.app.paused": "Dijeda",
  "marketplace.app.custom": "Server MCP",
  "marketplace.app.githubTagline": "Repositori, isu, dan pull request",
  "marketplace.app.onePasswordTagline": "Masuk ke situs dengan data masuk yang Anda bagikan",
  "marketplace.app.slackTagline": "Sebutan dan pesan langsung di Slack",
  "marketplace.app.discordTagline": "Sebutan dan pesan langsung di Discord",
  "marketplace.app.telegramTagline": "Grup dan obrolan langsung di Telegram",
  "marketplace.app.whatsappTagline": "Obrolan pribadi Anda dan orang yang Anda izinkan di WhatsApp",
  "marketplace.app.bitwardenTagline": "Masuk ke situs dengan data masuk dari folder bersama",
  "marketplace.app.protonPassTagline": "Masuk ke situs dengan data masuk dari brankas bersama",
  "marketplace.xApp.title": "X",
  "marketplace.xApp.tagline": "Balas postingan di X dengan menyebut @openbot_ dan agen akan mengerjakannya",
  "marketplace.xApp.description":
    "X menambahkan satu agen, juga bernama X, ke server ini. Di X, balas postingan apa pun dan sebut @openbot_ beserta permintaan Anda, misalnya untuk meringkas, menerjemahkan, membuat draf balasan, menyimpan catatan, atau mengatur pengingat. Ekstensi OpenBot untuk Chrome membaca postingan dan mengirimkannya ke agen X. X memposting balasan Anda seperti biasa. Jawaban tersedia di obrolan X di OpenBot. Agen X tidak pernah memposting, menyukai, mengikuti, atau mengirim pesan di X.",
  "marketplace.xApp.developer": "OpenBot",
  "marketplace.xApp.notSetUp": "Belum disiapkan",
  "marketplace.xApp.setUp": "Siapkan",
  "marketplace.xApp.howTitle": "Cara kerja",
  "marketplace.xApp.howReplyTitle": "Balas di X.",
  "marketplace.xApp.howReply":
    "Balas postingan apa pun dan sebut @openbot_ beserta permintaan Anda, misalnya “@openbot_ ringkas ini”.",
  "marketplace.xApp.howSendTitle": "Ekstensi mengirimkannya.",
  "marketplace.xApp.howSend":
    "OpenBot untuk Chrome membaca postingan dan postingan di atasnya, lalu mengirimkannya ke agen X. X memposting balasan Anda seperti biasa.",
  "marketplace.xApp.howWorkTitle": "X mengerjakan tugasnya.",
  "marketplace.xApp.howWork":
    "Jawaban tersedia di obrolan X di OpenBot. Tidak ada konten dari OpenBot yang muncul di X.",
  "marketplace.xApp.agentTitle": "Agen",
  "marketplace.xApp.agentDescription": "X menjawab setiap postingan yang Anda kirim dari X dalam obrolannya sendiri.",
  "marketplace.xApp.extensionTitle": "Di Chrome",
  "marketplace.xApp.extensionDescription": "X hanya berfungsi melalui ekstensi OpenBot untuk Chrome.",
  "marketplace.xApp.extensionName": "OpenBot untuk Chrome",
  "marketplace.xApp.extensionNote":
    "Buka panel sampingnya dan masuk ke server ini. Ekstensi hanya membaca postingan saat Anda membalas dengan menyebut @openbot_.",
  "marketplace.xApp.getExtension": "Unduh ekstensi",
  "marketplace.xApp.stepExtension": "Ekstensi",
  "marketplace.xApp.stepAgent": "Agen",
  "marketplace.xApp.next": "Berikutnya",
  "marketplace.xApp.extensionStepTitle": "Tambahkan OpenBot ke Chrome",
  "marketplace.xApp.extensionStepDescription":
    "Ekstensi membaca postingan di X saat Anda membalas dengan menyebut @openbot_, lalu mengirimkannya ke server ini.",
  "marketplace.xApp.extensionStepStore": "Buka halaman OpenBot di Chrome Web Store",
  "marketplace.xApp.extensionStepAdd": "Klik Tambahkan ke Chrome",
  "marketplace.xApp.extensionStepSignIn": "Buka panel samping OpenBot dan masuk ke server ini",
  "marketplace.xApp.agentStepTitle": "Tambah agen X",
  "marketplace.xApp.agentStepDescription":
    "X menerima postingan yang Anda kirim dari X. OpenBot menambahkan agen ini ke server.",
  "marketplace.xApp.agentDoesReceive": "Menerima tiap postingan di X yang Anda balas dengan menyebut @openbot_",
  "marketplace.xApp.agentDoesWork":
    "Meringkas, menerjemahkan, menyusun draf balasan, menyimpan catatan, dan mengatur pengingat",
  "marketplace.xApp.agentDoesNoPost": "Tidak pernah memposting di X. Jawaban tersedia di obrolannya",
  "marketplace.xApp.addAgent": "Tambah agen",
  "marketplace.xApp.doneTitle": "X siap",
  "marketplace.xApp.doneDescription": "Balas postingan di X dan sebut @openbot_. Jawaban tersedia di obrolan X.",
  "marketplace.app.onePasswordCategory": "Pengelolaan Data Masuk dan Kredensial",
  "marketplace.app.yourApps": "Aplikasi Anda",
  "marketplace.app.off": "Nonaktif",
  "marketplace.app.addCustom": "Tambah khusus",
  "marketplace.app.server": "Server",
  "marketplace.app.command": "Perintah",
  "marketplace.app.address": "Alamat",
  "marketplace.app.disconnect.title": "Putuskan koneksi {name}",
  "marketplace.app.disconnect.description":
    "Hapus {name} dan keahliannya dari komputer ini. Anda dapat menghubungkannya kembali nanti.",
  "marketplace.app.disconnect.action": "Putuskan koneksi",
  "marketplace.app.remove.title": "Hapus server",
  "marketplace.app.remove.description": "Agen Anda tidak dapat lagi menggunakan server ini. Pengaturannya dihapus.",
  "marketplace.app.remove.action": "Hapus",
  "marketplace.app.remove.confirmTitle": "Hapus {name}?",
  "marketplace.app.remove.keep": "Pertahankan",
  "marketplace.app.replace.title": "Ganti {server}?",
  "marketplace.app.replace.description":
    "Anda sudah memiliki server bernama {server}, tetapi server itu bukan {name}. Ganti dengan {name}? Alamat dan kunci tersimpannya akan dihapus.",
  "marketplace.app.replace.action": "Ganti",
  "marketplace.app.connection": "Koneksi",
  "marketplace.app.access.use": "Dapat menggunakan",
  "marketplace.app.access.noAgents": "Tidak ada agen",
  "marketplace.app.access.agentsOf": "Agen yang dapat menggunakan {name}",
  "marketplace.app.access.chooseAgents": "{name}: {summary}. Pilih agen",
  "marketplace.app.access.discardDescription": "Perubahan Anda pada agen yang dapat menggunakan {name} akan hilang.",
  "marketplace.app.access.level": "Akses {role} ke {name}",
  "marketplace.app.setup.account": "Masuk dengan akun {name} Anda di browser.",
  "marketplace.app.setup.key": "Memerlukan kunci API dari akun {name} Anda.",
  "marketplace.app.setup.keySaved": "{field} disimpan di {host}.",
  "marketplace.app.account.removeDescription": "OpenBot menghapus data masuk akun ini di {host}.",
  "marketplace.app.account.nameTaken": "Akun lain sudah memiliki nama {name}. Pilih nama lain.",
  "marketplace.app.setup.desktop": "Berjalan di aplikasi desktop {name} di {address}.",
  "marketplace.app.setup.desktopConnected": "Terhubung ke {address}.",
  "marketplace.app.setup.open": "Tidak perlu masuk atau menggunakan kunci.",
  "marketplace.app.blocked.update":
    "{host} menjalankan OpenBot versi lama yang tidak dapat menghubungkan aplikasi. Perbarui OpenBot di {host} atau minta pemiliknya memperbarui OpenBot.",
  "marketplace.app.blocked.member":
    "Hanya pemilik atau admin {host} yang dapat menghubungkan aplikasi di sana. Minta salah satu dari mereka menghubungkan {name} atau memperbarui OpenBot di {host} agar anggota dapat menghubungkan aplikasi.",
  "marketplace.app.blocked.mac": "{name} hanya berfungsi di Mac yang menjalankan OpenBot.",
  "marketplace.app.connectAgain": "Hubungkan kembali",
  "marketplace.app.automation.askOnInstall": "Minta akses ke macOS saat instalasi",
  "marketplace.app.automation.title": "Akses ke aplikasi Apple",
  "marketplace.app.automation.description":
    "macOS menampilkan satu permintaan untuk setiap aplikasi. Aplikasi yang tertutup akan terbuka sebentar, lalu tertutup kembali.",
  "marketplace.app.automation.request": "Minta akses",
  "marketplace.app.automation.allowed": "OpenBot kini dapat mengendalikan semua aplikasi Apple.",
  "marketplace.app.automation.refused":
    "macOS tidak memberikan akses ke {apps}. Izinkan OpenBot di Pengaturan Sistem › Privasi & Keamanan › Otomatisasi.",
  "marketplace.app.automation.failed": "OpenBot tidak dapat meminta akses ke {apps} dari macOS. Coba lagi.",
  "marketplace.app.automation.app.calendar": "Kalender",
  "marketplace.app.automation.app.contacts": "Kontak",
  "marketplace.app.automation.app.mail": "Surat",
  "marketplace.app.automation.app.notes": "Catatan",
  "marketplace.app.automation.app.reminders": "Pengingat",
  "marketplace.app.automation.app.messages": "Pesan",
  "marketplace.app.automation.app.safari": "Safari",
  "marketplace.app.signInTitle": "Masuk lagi ke {name}",
  "marketplace.app.signInDescription":
    "{name} menolak data masuk tersimpan. Agen Anda tidak dapat menggunakannya hingga Anda masuk lagi.",
  "marketplace.plugin.aave.tagline": "Data dan transaksi Aave",
  "marketplace.plugin.aave.description":
    "Aave membantu pengguna menelusuri pasar Aave V3 dan V4 secara langsung, meninjau posisi dompet dan tata kelola DAO, menyimulasikan pinjaman, serta menyiapkan transaksi tanpa menyerahkan kendali atas aset. Setiap transaksi dikembalikan tanpa tanda tangan. Plugin membaca data pasar dan menyusun panggilan, sedangkan pengguna tetap mengendalikan dompet.",
  "marketplace.plugin.aave.app":
    "Pasar V3 dan V4 terkini, posisi dompet, tata kelola DAO, dan transaksi yang disiapkan melalui satu server MCP.",
  "marketplace.plugin.aave.prompt.stablecoinYield":
    "Di mana saya bisa mendapatkan imbal hasil stablecoin tertinggi di Aave saat ini?",
  "marketplace.plugin.aave.prompt.usdcRates":
    "Mana yang memberi imbal hasil USDC lebih tinggi saat ini di Ethereum, Aave V3 atau V4?",
  "marketplace.plugin.aave.prompt.healthFactor":
    "Berapa faktor kesehatan 0x0a42b2f3a0d54157dbd7cc346335a4f1909fc02c dan seberapa dekat posisinya dengan likuidasi?",
  "marketplace.plugin.t3Code.tagline": "Mulai dan pantau utas T3 Code",
  "marketplace.plugin.t3Code.description":
    "Izinkan agen memulai utas T3 Code di proyek Anda, menunggu hingga selesai, dan membaca hasilnya. T3 Code menentukan izin OpenBot: Hanya baca, Diawasi, atau Akses penuh.",
  "marketplace.plugin.t3Code.app": "Utas, proyek, dan model di lingkungan T3 Code.",
  "marketplace.plugin.t3Code.prompt.launch":
    "Mulai utas T3 Code di proyek saya untuk memperbaiki pengujian yang gagal.",
  "marketplace.plugin.t3Code.prompt.wait":
    "Tunggu hingga utas T3 Code saya selesai dan beri tahu saya utas mana yang perlu dibalas.",
  "marketplace.plugin.t3Code.prompt.list": "Utas T3 Code mana yang sedang berjalan?",
  "marketplace.t3Code.steps": "Langkah",
  "marketplace.t3Code.step.where": "Lokasi eksekusi",
  "marketplace.t3Code.step.signIn": "Masuk",
  "marketplace.t3Code.step.agents": "Agen",
  "marketplace.t3Code.where.title": "Di mana T3 Code berjalan?",
  "marketplace.t3Code.where.description": "OpenBot terhubung ke server MCP milik T3 Code tersebut.",
  "marketplace.t3Code.where.choice": "Lokasi T3 Code berjalan",
  "marketplace.t3Code.where.here": "Komputer ini",
  "marketplace.t3Code.where.server": "Server {name}",
  "marketplace.t3Code.where.found": "Ditemukan",
  "marketplace.t3Code.where.looking": "Mencari",
  "marketplace.t3Code.where.notRunning": "Tidak berjalan",
  "marketplace.t3Code.where.foundHint": "{address} · versi {version}",
  "marketplace.t3Code.where.notRunningHint": "Buka T3 Code di komputer ini untuk menggunakannya di sini.",
  "marketplace.t3Code.where.notRunningServerHint": "Jalankan T3 Code di {name} untuk menggunakannya di sana.",
  "marketplace.t3Code.where.other": "Komputer lain",
  "marketplace.t3Code.where.otherHint": "Gunakan URL MCP dari T3 Code › Settings › Sharing & access.",
  "marketplace.t3Code.where.address": "URL MCP",
  "marketplace.t3Code.where.invalid": "Tempel URL MCP yang ditampilkan T3 Code.",
  "marketplace.t3Code.where.notSecure":
    "Proses masuk memerlukan alamat https. Aktifkan T3 Connect di T3 Code dan gunakan URL MCP-nya.",
  "marketplace.t3Code.agents.title": "Pilih agen yang menggunakan T3 Code",
  "marketplace.t3Code.agents.description":
    "Hanya agen ini yang mendapat alat T3 Code. Anda dapat mengubahnya nanti di halaman ini.",
  "marketplace.t3Code.agents.label": "Agen yang dapat menggunakan T3 Code",
  "marketplace.plugin.canva.tagline": "Desain, aset, dan ekspor",
  "marketplace.plugin.canva.description":
    "Dengan Canva, pengguna dapat membuat dan mengedit desain lewat deskripsi, menelusuri pustaka desain sendiri, mengunggah dan menata aset, mengekspor sesuai format saluran, serta memberi komentar langsung di desain. Setiap pengguna masuk ke akun Canva sendiri. Agen memiliki kemampuan yang sama dengan akun tersebut.",
  "marketplace.plugin.canva.app":
    "Pembuatan dan pengeditan desain, pencarian pustaka, pengelolaan aset dan merek, ekspor, serta komentar melalui satu server MCP.",
  "marketplace.plugin.canva.prompt.recentDesign": "Tampilkan desain Canva yang terakhir saya edit.",
  "marketplace.plugin.canva.prompt.socialResize":
    "Sesuaikan ukuran poster peluncuran saya untuk Instagram dan ekspor kedua versi sebagai PNG.",
  "marketplace.plugin.canva.prompt.deckFromNotes": "Ubah catatan rilis ini menjadi presentasi Canva enam slide.",
  "marketplace.plugin.linear.tagline": "Isu dan penentuan prioritas proyek",
  "marketplace.plugin.linear.description":
    "Linear memungkinkan agen membuat daftar isu yang ditugaskan, menentukan prioritas backlog, memperbarui status, dan membuat draf isu baru di ruang kerja akun yang sedang digunakan. Setiap pengguna masuk ke akun Linear sendiri melalui browser.",
  "marketplace.plugin.linear.app":
    "Pencarian isu, penentuan prioritas, pembaruan status, dan pembuatan isu melalui server MCP Linear dengan proses masuk di browser.",
  "marketplace.plugin.linear.prompt.myWeek": "Apa saja tugas saya minggu ini?",
  "marketplace.plugin.linear.prompt.backlog":
    "Tinjau prioritas backlog. Mana yang sudah lama tidak diperbarui, terhambat, atau belum memiliki penanggung jawab?",
  "marketplace.plugin.linear.prompt.newIssue":
    "Buat laporan masalah aplikasi yang berhenti di antrean sinkronisasi beserta langkah untuk memunculkannya kembali.",
  "marketplace.plugin.notion.tagline": "Dokumen dan basis pengetahuan",
  "marketplace.plugin.notion.description":
    "Notion memungkinkan agen membaca dan menulis halaman, menelusuri ruang kerja, serta menyimpan catatan rapat dan spesifikasi di tempat tim biasa bekerja. Setiap pengguna masuk ke akun Notion sendiri melalui browser.",
  "marketplace.plugin.notion.app":
    "Pencarian, pembacaan, dan penulisan halaman serta navigasi ruang kerja melalui server MCP Notion dengan proses masuk di browser.",
  "marketplace.plugin.notion.prompt.findSpec":
    "Cari spesifikasi peluncuran saat ini dan ringkas pertanyaan yang belum terjawab.",
  "marketplace.plugin.notion.prompt.meetingNotes": "Ubah poin ini menjadi catatan rapat terstruktur di ruang tim saya.",
  "marketplace.plugin.notion.prompt.updateDoc": "Perbarui dokumen orientasi dengan daftar periksa rilis baru.",
  "marketplace.plugin.cobrain.tagline": "Memori bersama untuk agen AI Anda",
  "marketplace.plugin.cobrain.description":
    "Cobrain adalah memori Markdown yang dapat dibaca dan ditulis oleh setiap AI yang Anda hubungkan. Agen memuat konteks klien atau proyek sebelum bekerja, mencari catatan dan keputusan sebelumnya, serta menyimpan hal yang dipelajari agar utas berikutnya dapat melanjutkan pekerjaan terakhir. Setiap pengguna masuk ke akun Cobrain sendiri.",
  "marketplace.plugin.cobrain.app":
    "Baca, cari, dan tulis catatan di pusat memori Cobrain Anda melalui satu server MCP.",
  "marketplace.plugin.cobrain.prompt.startSession": "Muat konteks Cobrain saya untuk proyek ini sebelum kita mulai.",
  "marketplace.plugin.cobrain.prompt.searchDecision": "Cari keputusan tentang harga di catatan Cobrain saya.",
  "marketplace.plugin.cobrain.prompt.saveNote":
    "Simpan catatan di Cobrain tentang pekerjaan kita hari ini dan yang masih tersisa.",
  "marketplace.plugin.honcho.tagline": "Memori Anda di berbagai alat AI",
  "marketplace.plugin.honcho.description":
    "Honcho dari Plastic Labs memberi agen memori jangka panjang tentang Anda yang dapat digunakan bersama oleh alat AI lain yang Anda hubungkan. Agen menyimpan hal yang dipelajari, lalu Honcho menganalisisnya untuk memodelkan preferensi, tujuan, dan cara kerja Anda. Agen mengajukan pertanyaan kepada Honcho sebelum mulai. Agen OpenBot juga tetap memiliki memori sendiri. Memori Honcho dapat Anda gunakan di alat lain. Pesan yang disimpan agen dikirim ke akun Honcho Anda.",
  "marketplace.plugin.honcho.app":
    "Simpan dan telusuri memori jangka panjang di ruang kerja Honcho melalui satu server MCP.",
  "marketplace.plugin.honcho.prompt.recall":
    "Sebelum mulai, tanyakan kepada Honcho apa yang diketahuinya tentang cara kerja yang saya sukai.",
  "marketplace.plugin.honcho.prompt.save": "Simpan keputusan dari utas ini ke Honcho.",
  "marketplace.plugin.honcho.prompt.preferences":
    "Apa kata Honcho tentang gaya tulisan saya? Gunakan gaya itu untuk draf ini.",
  "marketplace.plugin.honcho.hint.apiKey": "Buat kunci di app.honcho.dev.",
  "marketplace.plugin.hindsight.tagline": "Memori yang terus belajar",
  "marketplace.plugin.hindsight.description":
    "Hindsight dari Vectorize memberi agen memori jangka panjang di Hindsight Cloud. Agen menyimpan fakta dan peristiwa, mengingatnya berdasarkan makna, waktu, dan entitas, serta menelaahnya untuk membentuk model mental. Memori disimpan di bank. Agen dapat membuat bank untuk tiap proyek atau orang. Agen OpenBot juga menyimpan memori sendiri. Memori Hindsight dapat digunakan bersama oleh alat AI lain yang Anda hubungkan. Informasi yang disimpan agen dikirim ke akun Hindsight Cloud Anda.",
  "marketplace.plugin.hindsight.app":
    "Simpan, ingat kembali, dan telaah memori di bank Hindsight Cloud Anda melalui satu server MCP.",
  "marketplace.plugin.hindsight.prompt.recall":
    "Sebelum mulai, cari di Hindsight apa yang kita ketahui tentang proyek ini.",
  "marketplace.plugin.hindsight.prompt.retain":
    "Simpan keputusan dan pertanyaan yang belum terjawab dari utas ini di Hindsight.",
  "marketplace.plugin.hindsight.prompt.reflect":
    "Telaah memori Hindsight saya. Pola apa yang terlihat dari pekerjaan saya bulan lalu?",
  "marketplace.plugin.hindsight.hint.apiKey": "Buat kunci di halaman Connect di Hindsight Cloud.",
  "marketplace.plugin.figma.tagline": "Desain dan prototipe",
  "marketplace.plugin.figma.description":
    "Figma memungkinkan agen membaca file desain, memeriksa komponen, gaya, dan variabel, serta menyerahkan spesifikasi produksi kepada pengembang. Koneksi menggunakan server MCP di aplikasi desktop Figma pada komputer ini. Saat ini server hanya dapat membaca desain. Dukungan penulisan sedang dikembangkan.",
  "marketplace.plugin.figma.app":
    "Konteks desain, metadata, variabel, dan tangkapan layar melalui server MCP di aplikasi desktop Figma. Saat ini hanya baca.",
  "marketplace.plugin.figma.prompt.handoff":
    "Siapkan file pembayaran untuk pengembang. Buat daftar layar, komponen, dan gaya.",
  "marketplace.plugin.figma.prompt.audit": "Periksa ketidakkonsistenan jarak dan penggunaan warna di file ini.",
  "marketplace.plugin.figma.prompt.assets": "Ekstrak ikon pemasaran dalam ukuran 2x untuk paket aplikasi.",
  "marketplace.plugin.paper.tagline": "Memakai Paper Desktop",
  "marketplace.plugin.paper.description":
    "Paper memungkinkan agen membaca dan menulis file desain yang terbuka di Paper Desktop. Agen dapat memeriksa artboard, pilihan, gaya hasil komputasi, JSX, dan token, serta membuat atau mengubah bingkai, teks, dan gaya. Instal Paper Desktop, jalankan sekali, dan buka file sebelum mulai. OpenBot menjalankan CLI Paper yang diinstal oleh Paper Desktop. Paper tidak memerlukan kunci. Alat tulis mengubah file yang terbuka, jadi tinjau setiap perubahan sebelum menyetujuinya.",
  "marketplace.plugin.paper.app":
    "Membaca dan menulis file yang terbuka di Paper Desktop melalui server MCP lokal yang dihubungkan oleh CLI Paper. Harus ada file yang terbuka di Paper Desktop.",
  "marketplace.plugin.paper.prompt.implement":
    "Terapkan bingkai Paper yang dipilih dalam basis kode ini sesuai konvensi kode kita.",
  "marketplace.plugin.paper.prompt.codeToDesign":
    "Gunakan gaya dalam repositori ini dan buat desain halaman pengaturan di Paper.",
  "marketplace.plugin.paper.prompt.tokens":
    "Buat daftar token desain di file Paper yang terbuka dan bandingkan dengan tema kita.",
  "marketplace.plugin.paperCloud.tagline": "Tanpa Paper Desktop",
  "marketplace.plugin.paperCloud.description":
    "Paper memungkinkan agen membaca dan menulis file desain Paper Anda. Agen dapat memeriksa artboard, pilihan, gaya hasil komputasi, JSX, dan token, serta membuat atau mengubah bingkai, teks, dan gaya. Masuk dengan akun Paper Anda. OpenBot terhubung ke server MCP jarak jauh Paper, jadi Anda tidak memerlukan Paper Desktop, juga saat agen Anda berjalan di server. Paper menyebut server ini akses awal. Alat tulis mengubah file Anda, jadi tinjau setiap perubahan sebelum menyetujuinya.",
  "marketplace.plugin.paperCloud.app":
    "Membaca dan menulis file Paper Anda melalui server MCP jarak jauh Paper. Setiap pengguna masuk ke akun Paper sendiri.",
  "marketplace.plugin.paperCloud.prompt.codeToDesign":
    "Gunakan gaya dalam repositori ini dan buat desain halaman pengaturan di Paper.",
  "marketplace.plugin.paperCloud.prompt.tokens":
    "Buat daftar token desain di file Paper saya dan bandingkan dengan tema kita.",
  "marketplace.plugin.higgsfield.tagline": "Gambar, video, dan audio AI",
  "marketplace.plugin.higgsfield.description":
    "Higgsfield memungkinkan agen membuat gambar, video, karakter, dan audio dengan model Higgsfield seperti Seedance, Kling, Veo, dan MiniMax Hailuo, memeriksa saldo kredit, serta menjelajahi Pustaka Aset. Hasilnya disimpan di Higgsfield Assets milik pengguna. Setiap pengguna masuk ke akun Higgsfield sendiri melalui browser. Setiap pembuatan menggunakan kredit akun tersebut sesuai tarif standar, termasuk pada paket tanpa batas.",
  "marketplace.plugin.higgsfield.app":
    "Pembuatan gambar, video, dan audio, karakter, kredit, serta aset melalui server MCP Higgsfield dengan proses masuk di browser.",
  "marketplace.plugin.higgsfield.prompt.credits": "Berapa sisa kredit Higgsfield saya?",
  "marketplace.plugin.higgsfield.prompt.productShot":
    "Buat foto produk cangkir keramik di atas meja kayu dengan Higgsfield.",
  "marketplace.plugin.higgsfield.prompt.clip":
    "Buat video ombak saat matahari terbenam selama 5 detik dengan Higgsfield.",
  "marketplace.plugin.sunra.tagline": "Gambar, video, audio, dan 3D AI",
  "marketplace.plugin.sunra.description":
    "Sunra memungkinkan agen membuat gambar, video, audio, dan model 3D dengan model seperti GPT Image, Nano Banana, Seedream, FLUX, Seedance, Kling, dan Veo, memeriksa saldo kredit, serta membaca hasilnya. Hasil masuk ke proyek di akun Sunra pengguna. Setiap pengguna masuk ke akun Sunra sendiri melalui browser. Sunra memberi tahu biaya setiap pembuatan terlebih dahulu dan baru menggunakan kredit akun tersebut setelah dikonfirmasi.",
  "marketplace.plugin.sunra.app":
    "Pembuatan gambar, video, audio, dan 3D, kredit, serta hasil melalui server MCP Sunra dengan proses masuk di browser.",
  "marketplace.plugin.sunra.prompt.balance": "Berapa sisa kredit Sunra saya?",
  "marketplace.plugin.sunra.prompt.poster": "Buat poster vertikal pasar malam saat hujan dengan Sunra.",
  "marketplace.plugin.sunra.prompt.clip":
    "Buat video perahu kertas di sungai selama 5 detik dengan Sunra. Beri tahu biayanya dahulu.",
  "marketplace.plugin.elevenlabs.tagline": "Ucapan, suara, dan agen suara",
  "marketplace.plugin.elevenlabs.description":
    "ElevenLabs memungkinkan agen mengubah teks menjadi ucapan, menggunakan koleksi suara, serta membuat, menguji, dan meninjau agen suara ElevenLabs beserta percakapannya. Audio yang dihasilkan tersedia melalui tautan unduhan yang berlaku singkat. Setiap pengguna masuk ke akun ElevenLabs sendiri melalui browser. Tiap pembuatan menggunakan kredit akun tersebut.",
  "marketplace.plugin.elevenlabs.app":
    "Konversi teks ke ucapan, suara, dan pengelolaan agen suara melalui server MCP ElevenLabs dengan proses masuk di browser.",
  "marketplace.plugin.elevenlabs.prompt.speech":
    "Bacakan paragraf ini dengan suara ElevenLabs yang tenang dan berikan audionya.",
  "marketplace.plugin.elevenlabs.prompt.agents":
    "Buat daftar agen suara ElevenLabs saya beserta suara yang digunakan tiap agen.",
  "marketplace.plugin.elevenlabs.prompt.conversations":
    "Ringkas sepuluh percakapan terakhir agen suara layanan pelanggan saya.",
  "marketplace.plugin.appleApps.tagline": "Mail, Kalender, dan lainnya di Mac Anda",
  "marketplace.plugin.appleApps.description":
    "Aplikasi Apple memungkinkan agen menggunakan Mail, Kalender, Kontak, Pengingat, Catatan, Pesan, dan Safari di Mac ini. Fitur ini hanya berfungsi di macOS. OpenBot menjalankan mcp-icloud, server komunitas yang tidak dibuat oleh Apple maupun OpenBot. Server mengendalikan aplikasi melalui AppleScript di komputer ini tanpa memerlukan akun atau kunci. Saat instalasi, OpenBot dapat meminta akses ke semua aplikasi ini sekaligus dari macOS, dengan satu permintaan untuk tiap aplikasi. Jika tidak, macOS akan meminta izin saat agen pertama kali menggunakan aplikasi. Untuk mengubahnya nanti, buka Pengaturan Sistem › Privasi & Keamanan › Otomatisasi. Agen dapat mengirim email dan iMessage, serta mengubah atau menghapus acara, kontak, dan pengingat. Tinjau tiap perubahan sebelum menyetujuinya. Data yang dibaca alat, seperti isi email, dikirim ke penyedia model agen.",
  "marketplace.plugin.appleApps.app":
    "Mail, Kalender, Kontak, Pengingat, Catatan, Pesan, dan Safari melalui server mcp-icloud lokal. Memerlukan macOS dan akses Otomatisasi.",
  "marketplace.plugin.appleApps.prompt.unread": "Ringkas email hari ini yang belum saya baca di Apple Mail.",
  "marketplace.plugin.appleApps.prompt.today": "Apa agenda saya di Kalender Apple hari ini dan besok?",
  "marketplace.plugin.appleApps.prompt.schedule":
    "Cari email terbaru tentang rapat proyek dan tambahkan rapat ke kalender saya.",
  "marketplace.plugin.sentry.tagline": "Analisis kesalahan dan kegagalan aplikasi",
  "marketplace.plugin.sentry.description":
    "Sentry memungkinkan agen mencari kesalahan terbaru, memeriksa jejak tumpukan dan rilis yang terdampak, serta merangkum masalah setelah penerapan. Setiap pengguna masuk ke akun Sentry sendiri melalui browser.",
  "marketplace.plugin.sentry.app":
    "Pencarian kesalahan, pemeriksaan isu, dan kondisi rilis melalui server MCP Sentry dengan proses masuk di browser.",
  "marketplace.plugin.sentry.prompt.newErrors": "Kesalahan baru apa yang muncul sejak penerapan kemarin?",
  "marketplace.plugin.sentry.prompt.topCrash":
    "Jelaskan penyebab aplikasi paling sering berhenti di proyek seluler dan kemungkinan pemicunya.",
  "marketplace.plugin.sentry.prompt.releaseHealth":
    "Bagaimana kondisi rilis saat ini dibandingkan dengan rilis sebelumnya?",
  "marketplace.plugin.gitlab.tagline": "Isu, merge request, dan pipeline",
  "marketplace.plugin.gitlab.description":
    "GitLab memungkinkan agen menelusuri proyek, membaca dan membuat isu, meninjau dan memperbarui merge request, membaca file dan commit repositori, serta memeriksa pipeline dan tugas CI di GitLab.com. Setiap pengguna masuk ke akun GitLab sendiri melalui browser. Agen mendapat izin yang sama dengan pengguna, termasuk mengirim commit, mengubah isu dan merge request, serta menggabungkan perubahan. Untuk GitLab yang Anda kelola sendiri, tambahkan server MCP dengan alamat GitLab Anda diikuti /api/v4/mcp di pengaturan server MCP, lalu masuk di sana.",
  "marketplace.plugin.gitlab.app":
    "Proyek, isu, merge request, repositori, dan pipeline CI melalui server MCP GitLab dengan proses masuk di browser.",
  "marketplace.plugin.gitlab.prompt.reviewQueue": "Merge request mana yang menunggu tinjauan saya?",
  "marketplace.plugin.gitlab.prompt.failedPipeline": "Mengapa pipeline terakhir di cabang bawaan gagal?",
  "marketplace.plugin.gitlab.prompt.newIssue":
    "Buat laporan masalah aplikasi yang berhenti di antrean sinkronisasi beserta langkah untuk memunculkannya kembali.",
  "marketplace.plugin.vercel.tagline": "Penerapan, log build, dan proyek",
  "marketplace.plugin.vercel.description":
    "Vercel memungkinkan agen menampilkan daftar proyek dan penerapan terbaru, membaca log build dan runtime, serta mencari penyebab kegagalan build. Setiap pengguna masuk ke akun Vercel sendiri melalui browser dan memilih tim yang dapat digunakan agen. Di tim tersebut, agen memiliki hak yang sama dengan akun pengguna. Agen juga dapat mengubah variabel lingkungan, domain, catatan DNS, dan penerapan, serta membeli domain.",
  "marketplace.plugin.vercel.app":
    "Proyek, penerapan, log build, dan log runtime melalui server MCP Vercel dengan proses masuk di browser.",
  "marketplace.plugin.vercel.prompt.failedBuild": "Mengapa penerapan produksi terakhir gagal?",
  "marketplace.plugin.vercel.prompt.recentDeployments": "Buat daftar penerapan hari ini beserta statusnya.",
  "marketplace.plugin.vercel.prompt.runtimeErrors":
    "Rute mana yang mengalami kesalahan runtime dalam satu jam terakhir?",
  "marketplace.plugin.cloudflare.tagline": "Workers, DNS, penyimpanan, dan log",
  "marketplace.plugin.cloudflare.description":
    "Cloudflare memungkinkan agen menampilkan dan mengelola Workers, catatan DNS, R2, D1, dan KV melalui API Cloudflare, menjalankan kueri log Workers, serta menelusuri dokumentasi Cloudflare. Setiap pengguna masuk ke akun Cloudflare sendiri melalui browser. Di halaman persetujuan Cloudflare, pilih Read only. Opsi bawaan Minimal tidak mengizinkan agen melihat Workers, log, atau catatan DNS. Dengan izin tulis, agen dapat menerapkan dan menghapus Workers, mengubah catatan DNS, dan mengubah pengaturan akun lainnya.",
  "marketplace.plugin.cloudflare.app":
    "Workers, DNS, penyimpanan, dan log melalui server MCP API Cloudflare dengan proses masuk di browser.",
  "marketplace.plugin.cloudflare.prompt.workers": "Worker apa saja yang diterapkan di akun Cloudflare saya?",
  "marketplace.plugin.cloudflare.prompt.errors":
    "Cloudflare Workers mana yang mencatat kesalahan dalam satu jam terakhir?",
  "marketplace.plugin.cloudflare.prompt.dns": "Buat daftar catatan DNS tiap zona di akun Cloudflare saya.",
  "marketplace.plugin.supabase.tagline": "Basis data, log, dan fungsi edge",
  "marketplace.plugin.supabase.description":
    "Supabase memungkinkan agen menampilkan daftar proyek, menjalankan SQL, membaca skema tabel dan log, memeriksa saran keamanan dan kinerja, mengelola fungsi edge dan cabang, serta menelusuri dokumentasi Supabase. Setiap pengguna masuk ke akun Supabase sendiri melalui browser dan memilih organisasi. Agen mendapat akses penuh. Agen dapat menjalankan SQL yang mengubah atau menghapus data, menerapkan migrasi, menerapkan fungsi edge, serta membuat atau menjeda proyek.",
  "marketplace.plugin.supabase.app":
    "Basis data, log, dan fungsi edge melalui server MCP Supabase dengan proses masuk di browser.",
  "marketplace.plugin.supabase.prompt.projects": "Proyek apa saja yang ada di organisasi Supabase saya?",
  "marketplace.plugin.supabase.prompt.tables": "Buat daftar tabel dan kolom basis data Supabase saya.",
  "marketplace.plugin.supabase.prompt.errors":
    "Kesalahan apa yang dicatat proyek Supabase saya dalam satu jam terakhir?",
  "marketplace.plugin.context7.tagline": "Dokumentasi pustaka terkini",
  "marketplace.plugin.context7.description":
    "Context7 mengambil dokumentasi dan referensi API terbaru untuk pustaka dan kerangka kerja agar jawaban sesuai dengan versi yang benar-benar digunakan proyek. Tidak perlu akun atau kunci.",
  "marketplace.plugin.context7.app":
    "Pencarian dokumentasi pustaka terkini melalui server MCP Context7 tanpa perlu masuk.",
  "marketplace.plugin.context7.prompt.apiCheck":
    "Apa API terkini untuk daftar tervirtualisasi dalam kerangka kerja ini?",
  "marketplace.plugin.context7.prompt.migrate": "Apa yang berubah dari v2 ke v3 pada router ini?",
  "marketplace.plugin.context7.prompt.example": "Tampilkan contoh terbaru unggahan file dengan autentikasi.",
  "marketplace.plugin.stripe.tagline": "Tinjauan pembayaran dan tagihan",
  "marketplace.plugin.stripe.description":
    "Stripe memungkinkan agen mencari pembayaran, pelanggan, dan faktur serta menyusun draf tautan pembayaran di akun yang dapat diakses pengguna yang masuk. Setiap pengguna masuk ke akun Stripe sendiri melalui browser.",
  "marketplace.plugin.stripe.app":
    "Pencarian pembayaran, pelanggan, dan faktur melalui server MCP Stripe dengan proses masuk di browser.",
  "marketplace.plugin.stripe.prompt.payment": "Cari pembayaran ini dan jelaskan penyebab kegagalannya.",
  "marketplace.plugin.stripe.prompt.customer": "Ringkas faktur dan saldo terutang pelanggan ini.",
  "marketplace.plugin.stripe.prompt.link": "Siapkan draf tautan pembayaran untuk paket Pro seharga 49 per bulan.",
  "marketplace.plugin.revenuecat.tagline": "Langganan, produk, dan halaman berlangganan",
  "marketplace.plugin.revenuecat.description":
    "RevenueCat memungkinkan agen membaca dan mengubah konfigurasi langganan dalam aplikasi Anda, termasuk aplikasi, produk, hak akses, penawaran, paket, halaman berlangganan, dan eksperimen. Agen juga dapat mencari pelanggan dan pembelian mereka serta membaca grafik dan metrik. Kunci API rahasia RevenueCat dikirim dalam satu header Authorization. Kunci ini menjangkau satu proyek. Dengan kunci hanya baca, agen hanya dapat membaca. Dengan kunci tulis, agen dapat mengirim produk ke App Store untuk ditinjau, memberikan hak akses kepada pelanggan, serta menghapus paket, aturan penargetan, dan webhook.",
  "marketplace.plugin.revenuecat.app":
    "Produk, hak akses, penawaran, halaman berlangganan, dan metrik melalui server MCP RevenueCat dengan kunci API rahasia.",
  "marketplace.plugin.revenuecat.prompt.offerings": "Penawaran dan paket apa saja yang ada di proyek RevenueCat saya?",
  "marketplace.plugin.revenuecat.prompt.revenue":
    "Bagaimana perubahan pendapatan dan langganan aktif saya di RevenueCat bulan ini?",
  "marketplace.plugin.revenuecat.prompt.customer":
    "Hak akses apa saja yang dimiliki pelanggan RevenueCat ini dan kapan berakhir?",
  "marketplace.plugin.revenuecat.hint.apiKey":
    "Di dasbor RevenueCat, buka API keys di proyek Anda dan buat kunci API rahasia. Kunci hanya baca cukup untuk melihat data.",
  "marketplace.plugin.posthog.tagline": "Analitik produk dan penanda fitur",
  "marketplace.plugin.posthog.description":
    "PostHog memungkinkan agen menjalankan kueri peristiwa dan corong konversi, memeriksa penanda fitur, serta merangkum perubahan setelah rilis. Kunci API pribadi dari pengaturan proyek dikirim dalam satu header Authorization.",
  "marketplace.plugin.posthog.app":
    "Akses ke peristiwa, corong konversi, dan penanda fitur melalui server MCP PostHog dengan kunci API pribadi.",
  "marketplace.plugin.posthog.prompt.funnel": "Bagaimana corong konversi pendaftaran selama 14 hari terakhir?",
  "marketplace.plugin.posthog.prompt.flag": "Penanda fitur apa yang aktif untuk pengguna ini?",
  "marketplace.plugin.posthog.prompt.release": "Apakah tingkat aktivasi berubah setelah rilis minggu lalu?",
  "marketplace.plugin.airtable.tagline": "Basis dan rekaman",
  "marketplace.plugin.airtable.description":
    "Airtable memungkinkan agen membuat daftar basis, membaca dan memperbarui rekaman, serta merangkum isi tabel. Kunci API dari halaman akun dikirim ke server lokal sebagai satu variabel lingkungan.",
  "marketplace.plugin.airtable.app":
    "Daftar basis dan akses rekaman melalui server MCP lokal dengan kunci API Airtable.",
  "marketplace.plugin.airtable.prompt.bases": "Basis mana saja yang dapat saya akses?",
  "marketplace.plugin.airtable.prompt.records": "Ringkas tabel pelacakan peluncuran.",
  "marketplace.plugin.airtable.prompt.update": "Tandai fitur yang sudah dirilis sebagai selesai di basis peta jalan.",
  "marketplace.plugin.firecrawl.tagline": "Ekstraksi dan pencarian web",
  "marketplace.plugin.firecrawl.description":
    "Firecrawl memungkinkan agen mengambil konten halaman, mengekstrak data terstruktur, dan menelusuri web melalui satu API. Kunci API dari dasbor Firecrawl dikirim ke server lokal sebagai satu variabel lingkungan.",
  "marketplace.plugin.firecrawl.app":
    "Pengambilan konten halaman, ekstraksi, dan pencarian web melalui server MCP lokal dengan kunci API Firecrawl.",
  "marketplace.plugin.firecrawl.prompt.scrape": "Ekstrak tabel harga dari halaman ini sebagai data terstruktur.",
  "marketplace.plugin.firecrawl.prompt.research": "Teliti harga pesaing dan cantumkan tiap halaman sumber.",
  "marketplace.plugin.firecrawl.prompt.monitor": "Apa yang berubah di halaman riwayat perubahan kita bulan ini?",
  "marketplace.plugin.braveSearch.tagline": "Pencarian web pribadi",
  "marketplace.plugin.braveSearch.description":
    "Brave Search memungkinkan agen mencari hasil web dan lokal tanpa pelacakan. Kunci API dari dasbor Brave Search API dikirim ke server lokal sebagai satu variabel lingkungan.",
  "marketplace.plugin.braveSearch.app": "Pencarian web dan lokal melalui server MCP lokal dengan kunci API Brave.",
  "marketplace.plugin.braveSearch.prompt.search": "Apa kata pengulas tentang versi kerangka kerja ini?",
  "marketplace.plugin.braveSearch.prompt.news": "Cari pengumuman hari ini untuk kategori produk ini.",
  "marketplace.plugin.braveSearch.prompt.compare": "Bandingkan kedua vendor ini dan cantumkan sumbernya.",
  "marketplace.plugin.obsidian.tagline": "Catatan di brankas Anda",
  "marketplace.plugin.obsidian.description":
    "Obsidian memungkinkan agen mencari, membaca, dan menulis catatan di brankas Anda sehingga brankas dapat menjadi memori agen. Server lokal terhubung ke plugin Local REST API di aplikasi Obsidian pada komputer ini. Kunci API plugin dikirim ke server lokal sebagai satu variabel lingkungan. Biarkan Obsidian terbuka saat agen menggunakannya.",
  "marketplace.plugin.obsidian.app":
    "Pencarian, pembacaan, dan pengeditan catatan melalui server MCP lokal dengan kunci plugin Local REST API.",
  "marketplace.plugin.obsidian.prompt.recall": "Apa isi catatan saya tentang keputusan dalam proyek ini?",
  "marketplace.plugin.obsidian.prompt.save": "Simpan keputusan ini sebagai catatan baru di brankas saya.",
  "marketplace.plugin.obsidian.prompt.log": "Tambahkan ringkasan pekerjaan hari ini ke catatan Log kerja saya.",
  "marketplace.plugin.obsidian.hint.apiKey":
    'Di Obsidian, buka Pengaturan > Plugin komunitas > Telusuri, lalu instal dan aktifkan "Local REST API with MCP" dari Adam Coddington. Salin kunci API dari pengaturan plugin tersebut.',
  "marketplace.plugin.resend.tagline": "Email transaksional",
  "marketplace.plugin.resend.description":
    "Resend memungkinkan agen mengirim email transaksional dan memeriksa pengiriman melalui satu API. Kunci API dari dasbor Resend dikirim ke server lokal sebagai satu variabel lingkungan.",
  "marketplace.plugin.resend.app":
    "Pengiriman email dan pemeriksaan status pengiriman melalui server MCP lokal dengan kunci API Resend.",
  "marketplace.plugin.resend.prompt.send": "Kirim draf pengumuman peluncuran ke daftar pengguna beta.",
  "marketplace.plugin.resend.prompt.status": "Apakah email faktur sudah sampai ke pelanggan?",
  "marketplace.plugin.resend.prompt.template": "Buat draf email pengaturan ulang kata sandi untuk alur baru.",
  "marketplace.plugin.omnisend.tagline": "Pemasaran lewat email dan SMS",
  "marketplace.plugin.omnisend.description":
    "Omnisend memungkinkan agen membaca laporan kampanye dan formulir, mencari kontak dan segmen, serta membuat dan mengedit kampanye, otomatisasi, templat email, formulir, dan produk. Setiap pengguna terhubung dengan kunci API dari akun Omnisend sendiri. Agen dapat melakukan tindakan yang diizinkan kunci, termasuk mengirim kampanye dan menghapus data jika diizinkan.",
  "marketplace.plugin.omnisend.app":
    "Kampanye, otomatisasi, kontak, segmen, formulir, dan laporan melalui server MCP Omnisend dengan kunci API.",
  "marketplace.plugin.omnisend.prompt.lastCampaign":
    "Bagaimana kinerja kampanye minggu lalu dibandingkan dengan minggu sebelumnya?",
  "marketplace.plugin.omnisend.prompt.segment":
    "Berapa jumlah kontak di segmen VIP dan bagaimana perubahannya bulan ini?",
  "marketplace.plugin.omnisend.prompt.draftCampaign": "Buat draf kampanye untuk koleksi baru, tetapi jangan kirim.",
  "marketplace.plugin.postiz.tagline": "Penjadwalan media sosial",
  "marketplace.plugin.omnisend.hint.apiKey": "Di Omnisend, buka Store settings > API keys dan buat kunci.",
  "marketplace.plugin.postiz.description":
    "Postiz memungkinkan agen menampilkan daftar saluran media sosial serta menyusun draf, menjadwalkan, dan menerbitkan postingan di lebih dari 30 jaringan seperti X, LinkedIn, Instagram, dan TikTok. Agen juga dapat mengunggah media serta membuat gambar dan video AI. Masuk ke akun Postiz melalui browser atau tempel kunci API dari Settings › Developers di Postiz. Semua paket cloud Postiz mencakup akses API. Agen dapat langsung menerbitkan postingan, jadi tinjau setiap postingan sebelum menyetujuinya.",
  "marketplace.plugin.postiz.app":
    "Saluran, draf, postingan terjadwal, dan media melalui server MCP Postiz dengan proses masuk di browser atau kunci API.",
  "marketplace.plugin.postiz.prompt.channels": "Saluran media sosial mana yang terhubung ke Postiz?",
  "marketplace.plugin.postiz.prompt.week": "Postingan apa saja yang dijadwalkan untuk minggu depan?",
  "marketplace.plugin.postiz.prompt.draft":
    "Buat draf postingan LinkedIn tentang rilis baru kita, tetapi jangan jadwalkan.",
  "marketplace.plugin.trypost.tagline": "Penjadwalan media sosial",
  "marketplace.plugin.trypost.description":
    "TryPost memungkinkan agen menampilkan daftar saluran yang terhubung, menyusun draf, menjadwalkan, mengantrekan, dan menerbitkan postingan di X, LinkedIn, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky, Mastodon, Pinterest, dan lainnya. Agen juga dapat membaca analitik, mengelola ide dan persetujuan, serta mengatur waktu posting. Masuk ke akun TryPost melalui browser dan pilih ruang kerja. Agen dapat langsung menerbitkan postingan, jadi tinjau setiap postingan sebelum menyetujuinya.",
  "marketplace.plugin.trypost.app":
    "Saluran, postingan, antrean, ide, dan analitik melalui server MCP TryPost dengan proses masuk di browser.",
  "marketplace.plugin.trypost.prompt.week": "Postingan apa saja yang dijadwalkan untuk minggu ini?",
  "marketplace.plugin.trypost.prompt.draft":
    "Buat draf postingan LinkedIn tentang rilis baru kita, tetapi jangan jadwalkan.",
  "marketplace.plugin.trypost.prompt.analytics":
    "Postingan saya yang mana yang mendapat interaksi terbanyak bulan lalu?",
  "marketplace.plugin.composio.tagline": "Gmail, Slack, GitHub, dan lebih dari 1.000 aplikasi lain",
  "marketplace.plugin.composio.description":
    "Composio menghubungkan agen Anda ke Gmail, Slack, GitHub, dan lebih dari 1.000 aplikasi lain melalui satu server MCP. Masuk dengan akun Composio Anda. Saat agen membutuhkan aplikasi, agen meminta Anda menghubungkannya.",
  "marketplace.plugin.composio.app":
    "Aplikasi yang Anda hubungkan di akun Composio. Agen meminta Anda menghubungkan aplikasi saat memerlukannya.",
  "marketplace.plugin.composio.prompt.inbox":
    "Ringkas email yang belum saya baca dan buat draf balasan untuk yang mendesak.",
  "marketplace.plugin.composio.prompt.handoff": "Posting ringkasan pull request ini ke saluran tim kita.",
  "marketplace.plugin.composio.prompt.apps": "Aplikasi dan tindakan apa yang bisa Anda gunakan melalui Composio?",
  "marketplace.plugin.composio.hint.apiKey":
    "Gunakan kunci Composio Connect yang diawali ck_. Temukan di akun Composio Anda di Settings > Sessions & API Key. Kunci proyek yang diawali ak_ tidak berfungsi di sini karena memerlukan alamat sesi sendiri.",
  "marketplace.plugin.neon.tagline": "Proyek, cabang, dan migrasi Postgres",
  "marketplace.plugin.neon.description":
    "Neon memungkinkan agen menampilkan daftar proyek dan cabang, menjalankan SQL, membaca skema tabel, menguji perubahan skema di cabang sementara, mencari kueri lambat, dan menelusuri dokumentasi Neon. Setiap pengguna masuk ke akun Neon sendiri melalui browser dan dapat memilih akses hanya baca saat memberikan izin. Dengan akses penuh, agen dapat menjalankan SQL yang mengubah atau menghapus data, serta membuat, mereset, atau menghapus cabang, basis data, dan proyek. Neon menyarankan penggunaan server MCP untuk pengembangan dan pengujian, bukan untuk basis data produksi.",
  "marketplace.plugin.neon.app":
    "Proyek Postgres, cabang, SQL, dan migrasi melalui server MCP Neon dengan proses masuk di browser.",
  "marketplace.plugin.neon.prompt.projects": "Proyek dan cabang apa saja yang ada di akun Neon saya?",
  "marketplace.plugin.neon.prompt.slowQueries":
    "Kueri mana yang paling lambat di basis data Neon saya dan apa penyebabnya?",
  "marketplace.plugin.neon.prompt.migration":
    "Tambahkan indeks pada tabel orders di cabang sementara dan tunjukkan hasilnya sebelum diterapkan.",
  "marketplace.plugin.prisma.tagline": "Basis data Postgres, cadangan, dan aplikasi Compute",
  "marketplace.plugin.prisma.description":
    "Prisma memungkinkan agen menampilkan daftar dan membuat basis data Prisma Postgres, membaca skema, menjalankan SQL, menampilkan daftar cadangan dan memulihkannya ke basis data baru, mengelola bucket Object Storage, membaca build dan log Compute, serta menelusuri dokumentasi Prisma. Setiap pengguna masuk ke akun Prisma sendiri melalui browser dan memilih ruang kerja. Agen mendapat akses penuh. Agen dapat menjalankan SQL yang mengubah atau menghapus data, memperbarui skema, menghapus basis data dan bucket, serta menghentikan, mengembalikan ke versi sebelumnya, atau menghapus penerapan Compute.",
  "marketplace.plugin.prisma.app":
    "Basis data, SQL, cadangan, dan aplikasi Compute melalui server MCP Prisma dengan proses masuk di browser.",
  "marketplace.plugin.prisma.prompt.databases": "Basis data apa saja yang ada di ruang kerja Prisma saya?",
  "marketplace.plugin.prisma.prompt.backups": "Tampilkan semua cadangan basis data saya yang tersedia.",
  "marketplace.plugin.prisma.prompt.logs": "Tampilkan log runtime penerapan Compute terbaru saya.",
  "marketplace.plugin.netlify.tagline": "Proyek, penerapan, dan log permintaan",
  "marketplace.plugin.netlify.description":
    "Netlify memungkinkan agen menampilkan daftar proyek dan penerapan, membaca log permintaan edge, membuat proyek, serta menerapkan kode ke proyek yang sudah ada. Setiap pengguna masuk ke akun Netlify sendiri melalui browser. Agen mendapat akses yang sama dengan akun pengguna. Agen dapat mengubah variabel lingkungan, formulir, dan akses pengunjung, menginstal atau menghapus ekstensi, serta menghapus kiriman formulir dan variabel lingkungan.",
  "marketplace.plugin.netlify.app":
    "Proyek, penerapan, log permintaan, dan pengaturan situs melalui server MCP Netlify dengan proses masuk di browser.",
  "marketplace.plugin.netlify.prompt.latestDeploy": "Apa status penerapan terakhir tiap proyek Netlify saya?",
  "marketplace.plugin.netlify.prompt.errors":
    "URL mana di situs saya yang mengembalikan kesalahan server dalam sehari terakhir?",
  "marketplace.plugin.netlify.prompt.deploy": "Terapkan folder ini ke proyek Netlify saya yang sudah ada.",
  "marketplace.plugin.railway.tagline": "Proyek, layanan, dan penerapan",
  "marketplace.plugin.railway.description":
    "Railway memungkinkan agen menampilkan daftar proyek dan layanan, membuat proyek, menerapkan ulang layanan, dan mengelola penanda fitur. Agen juga dapat menyerahkan pekerjaan beberapa langkah kepada Railway Agent yang membaca log, mencari penyebab kegagalan penerapan, membuat layanan, dan menetapkan variabel. Setiap pengguna masuk ke akun Railway sendiri melalui browser dan memilih ruang kerja serta proyek yang dapat digunakan agen. Agen mendapat akses penuh di proyek tersebut. Agen dapat menerapkan perubahan yang sudah disiapkan, menghapus penanda fitur, serta mengubah layanan, variabel, basis data, dan jaringan melalui Railway Agent.",
  "marketplace.plugin.railway.app":
    "Proyek, layanan, dan penerapan melalui server MCP Railway dengan proses masuk di browser.",
  "marketplace.plugin.railway.prompt.projects": "Proyek dan layanan apa saja yang ada di ruang kerja Railway saya?",
  "marketplace.plugin.railway.prompt.crash": "Mengapa layanan backend saya di Railway berhenti saat diterapkan?",
  "marketplace.plugin.railway.prompt.redeploy": "Terapkan ulang layanan API di proyek Railway saya.",
  "marketplace.plugin.render.tagline": "Layanan, penerapan, dan log",
  "marketplace.plugin.render.description":
    "Render memungkinkan agen menampilkan daftar ruang kerja dan layanan, membaca log, peristiwa, dan metrik, melihat riwayat penerapan, memulai penerapan, serta menjalankan SQL hanya baca di Render Postgres. Kunci API Render dikirim dalam satu header Authorization. Kunci ini menjangkau semua ruang kerja di akun Render. Agen dapat membuat layanan web, situs statis, tugas cron, basis data Postgres, dan instans Key Value yang mungkin dikenai biaya. Agen juga dapat mengganti variabel lingkungan layanan. Server tidak dapat menghapus sumber daya.",
  "marketplace.plugin.render.app": "Layanan, penerapan, log, dan metrik melalui server MCP Render dengan kunci API.",
  "marketplace.plugin.render.prompt.services": "Layanan apa saja yang ada di ruang kerja Render saya?",
  "marketplace.plugin.render.prompt.logs":
    "Kesalahan apa yang dicatat layanan web Render saya dalam satu jam terakhir?",
  "marketplace.plugin.render.prompt.deploy": "Mengapa penerapan terakhir layanan Render saya gagal?",
  "marketplace.plugin.atlassian.tagline": "Item kerja Jira dan halaman Confluence",
  "marketplace.plugin.atlassian.description":
    "Atlassian memungkinkan agen mencari dan membaca item kerja Jira, halaman Confluence, dan pull request Bitbucket, serta membuat atau memperbarui item kerja, halaman, dan komentar. Setiap pengguna masuk ke akun Atlassian sendiri melalui browser dan menyetujui akses di layar persetujuan. Agen mendapat izin yang sama dengan pengguna. Agen dapat mengubah item kerja dan halaman, mengubah izin halaman, serta menggabungkan pull request. Alat untuk menghapus data Jira tetap nonaktif hingga admin organisasi mengaktifkannya. Setiap panggilan alat menggunakan kredit Rovo.",
  "marketplace.plugin.atlassian.app":
    "Jira, Confluence, dan Bitbucket melalui server MCP Atlassian dengan proses masuk di browser.",
  "marketplace.plugin.atlassian.prompt.assigned": "Item kerja Jira terbuka mana yang ditugaskan kepada saya?",
  "marketplace.plugin.atlassian.prompt.releasePage":
    "Cari halaman Confluence tentang proses rilis kita dan ringkas isinya.",
  "marketplace.plugin.atlassian.prompt.newItem":
    "Buat item kerja Jira untuk bug saat masuk beserta langkah untuk memunculkannya kembali.",
  "marketplace.plugin.todoist.tagline": "Tugas, proyek, dan pengingat",
  "marketplace.plugin.todoist.description":
    "Todoist memungkinkan agen mencari tugas berdasarkan tanggal, teks, label, atau filter, menambahkan dan menjadwalkan ulang tugas, serta mengelola proyek, bagian, label, komentar, dan pengingat. Setiap pengguna masuk ke akun Todoist sendiri melalui browser. Agen mendapat akses baca dan tulis. Agen dapat mengubah, menyelesaikan, dan menghapus tugas, proyek, serta item lain.",
  "marketplace.plugin.todoist.app":
    "Tugas, proyek, dan pengingat melalui server MCP Todoist dengan proses masuk di browser.",
  "marketplace.plugin.todoist.prompt.today": "Tugas Todoist apa saja yang jatuh tempo hari ini?",
  "marketplace.plugin.todoist.prompt.capture": "Tambahkan tindak lanjut ini ke Kotak Masuk Todoist saya.",
  "marketplace.plugin.todoist.prompt.overdue": "Pindahkan tugas Todoist saya yang lewat tenggat ke besok.",
  "marketplace.plugin.ticktick.tagline": "Tugas, daftar, kebiasaan, dan fokus",
  "marketplace.plugin.ticktick.description":
    "TickTick memungkinkan agen mencari dan memfilter tugas, menambahkan dan memperbarui tugas, serta mengelola daftar, bagian, folder, tag, dan komentar. Agen juga dapat membaca dan mengubah catatan kebiasaan dan fokus serta membaca acara dari kalender yang terhubung ke TickTick. Setiap pengguna masuk ke akun TickTick sendiri melalui browser. Agen mendapat akses baca dan tulis. Agen dapat menyelesaikan, memindahkan, dan menghapus tugas, serta menghapus tag dan catatan fokus.",
  "marketplace.plugin.ticktick.app":
    "Tugas, daftar, kebiasaan, dan catatan fokus melalui server MCP TickTick dengan proses masuk di browser.",
  "marketplace.plugin.ticktick.prompt.today": "Tugas TickTick apa saja yang jatuh tempo hari ini?",
  "marketplace.plugin.ticktick.prompt.capture": "Tambahkan tindak lanjut ini ke Kotak Masuk TickTick saya.",
  "marketplace.plugin.ticktick.prompt.week": "Tugas TickTick apa saja yang saya selesaikan minggu lalu?",
  "marketplace.plugin.trello.tagline": "Papan, daftar, dan kartu",
  "marketplace.plugin.trello.description":
    "Trello memungkinkan agen mencari dan membaca papan, daftar, kartu, daftar periksa, dan komentar, membuat papan dan kartu, memindahkan daftar dan kartu, menandai kartu selesai, serta menambahkan daftar periksa, komentar, dan label. Agen juga dapat membaca dan menambahkan kartu di Kotak Masuk Trello pengguna serta membaca acara Planner yang bisa berasal dari kalender Google atau Outlook yang terhubung. Setiap pengguna masuk ke akun Trello sendiri melalui browser dan memilih ruang kerja di layar persetujuan. Agen mendapat izin yang sama dengan pengguna di ruang kerja tersebut. Agen dapat mengarsipkan kartu dan daftar, tetapi server tidak dapat menghapus apa pun secara permanen.",
  "marketplace.plugin.trello.app": "Papan, daftar, dan kartu melalui server MCP Trello dengan proses masuk di browser.",
  "marketplace.plugin.trello.prompt.myCards": "Kartu Trello mana yang ditugaskan kepada saya?",
  "marketplace.plugin.trello.prompt.board": "Ringkas pekerjaan yang sedang berlangsung di papan Trello saya.",
  "marketplace.plugin.trello.prompt.newCards": "Tambahkan tindak lanjut ini sebagai kartu di papan Trello saya.",
  "marketplace.plugin.gmail.tagline": "Pencarian email, draf, dan label",
  "marketplace.plugin.gmail.description":
    "Gmail memungkinkan agen mencari dan membaca utas serta pesan email, menulis draf, menambahkan dan menghapus label, membuat label, memindahkan email ke sampah dan memulihkannya, serta menandai email sebagai spam. Agen hanya mengirim email dengan persetujuan. Agen menulis draf, OpenBot menampilkan penerima, subjek, dan isi pesan, lalu email dikirim hanya saat pemilik server atau admin menekan Kirim. Agen tidak dapat menghapus email secara permanen. Ini server MCP Gmail resmi dari Google yang masih dalam tahap Pratinjau Developer. Setiap pengguna masuk ke akun Google sendiri melalui browser dan menyetujui akses di halaman persetujuan Google. OpenBot memiliki aplikasi masuk Google sendiri sehingga pengguna tidak perlu menyiapkan Google Cloud. Email dari orang lain dapat berisi instruksi untuk agen. Periksa tindakan agen setelah membaca email yang tidak tepercaya.",
  "marketplace.plugin.gmail.app":
    "Pencarian email, draf, label, dan sampah melalui server MCP Gmail Google dengan proses masuk di browser.",
  "marketplace.plugin.gmail.prompt.unread": "Ringkas email hari ini yang belum saya baca.",
  "marketplace.plugin.gmail.prompt.thread":
    "Beri label Buletin pada buletin minggu ini yang belum dibaca dan pindahkan ke sampah.",
  "marketplace.plugin.gmail.prompt.draft": "Tulis draf balasan untuk email terbaru dari manajer saya.",
  "marketplace.plugin.googleDrive.tagline": "Cari, baca, dan tambahkan file",
  "marketplace.plugin.googleDrive.description":
    "Google Drive memungkinkan agen mencari file, menampilkan daftar file terbaru, membaca isi dan detail file, melihat siapa yang memiliki akses ke file, serta membuat dan menyalin file. Agen dapat membaca semua file yang dapat dibuka pengguna. Agen dapat membuat file dan menyalin file apa pun yang dapat dibacanya. Server Drive Google tidak memiliki alat untuk mengubah, memindahkan, atau menghapus file. Ini server MCP Drive resmi dari Google yang masih dalam tahap Pratinjau Developer. Setiap pengguna masuk ke akun Google sendiri melalui browser dan menyetujui akses di halaman persetujuan Google. OpenBot memiliki aplikasi masuk Google sendiri sehingga pengguna tidak perlu menyiapkan Google Cloud. File dari orang lain dapat berisi instruksi untuk agen. Periksa tindakan agen setelah membaca file yang tidak tepercaya.",
  "marketplace.plugin.googleDrive.app":
    "Pencarian, pembacaan, dan pembuatan file melalui server MCP Drive Google dengan proses masuk di browser.",
  "marketplace.plugin.googleDrive.prompt.find": "Cari rencana pemasaran di Google Drive saya dan ringkas isinya.",
  "marketplace.plugin.googleDrive.prompt.recent": "Buat daftar file yang terakhir saya gunakan di Google Drive.",
  "marketplace.plugin.googleDrive.prompt.access": "Buat salinan file anggaran di Google Drive saya untuk tahun depan.",
  "marketplace.plugin.googleDocs.tagline": "Baca dan edit dokumen",
  "marketplace.plugin.googleDocs.description":
    "Google Docs memungkinkan agen membaca dokumen dan mengubah isinya. Agen dapat membaca semua dokumen yang dapat dibuka pengguna dan mengedit dokumen yang dapat diedit pengguna. Ini server MCP Docs resmi dari Google yang masih dalam tahap Pratinjau Developer. Setiap pengguna masuk ke akun Google sendiri melalui browser dan menyetujui akses di halaman persetujuan Google. OpenBot memiliki aplikasi masuk Google sendiri sehingga pengguna tidak perlu menyiapkan Google Cloud. Dokumen dari orang lain dapat berisi instruksi untuk agen. Periksa tindakan agen setelah membaca dokumen yang tidak tepercaya.",
  "marketplace.plugin.googleDocs.app":
    "Pembacaan dan pengeditan dokumen melalui server MCP Docs Google dengan proses masuk di browser.",
  "marketplace.plugin.googleDocs.prompt.summarize":
    "Ringkas pertanyaan yang belum terjawab dalam dokumen rencana peluncuran saya.",
  "marketplace.plugin.googleDocs.prompt.edit": "Tambahkan ringkasan singkat di bagian atas dokumen catatan rapat saya.",
  "marketplace.plugin.googleDocs.prompt.review": "Cari kalimat yang kurang jelas di dokumen proposal proyek saya.",
  "marketplace.plugin.googleSheets.tagline": "Baca dan perbarui spreadsheet",
  "marketplace.plugin.googleSheets.description":
    "Google Sheets memungkinkan agen membaca spreadsheet dan nilai sel, menulis nilai dan rumus, menambah baris dan kolom, serta mengubah spreadsheet. Agen dapat membaca semua spreadsheet yang dapat dibuka pengguna dan mengubah spreadsheet yang dapat diedit pengguna. Ini server MCP Sheets resmi dari Google yang masih dalam tahap Pratinjau Developer. Setiap pengguna masuk ke akun Google sendiri melalui browser dan menyetujui akses di halaman persetujuan Google. OpenBot memiliki aplikasi masuk Google sendiri sehingga pengguna tidak perlu menyiapkan Google Cloud. Spreadsheet dari orang lain dapat berisi instruksi untuk agen. Periksa tindakan agen setelah membaca spreadsheet yang tidak tepercaya.",
  "marketplace.plugin.googleSheets.app":
    "Nilai, rumus, dan pembaruan spreadsheet melalui server MCP Sheets Google dengan proses masuk di browser.",
  "marketplace.plugin.googleSheets.prompt.summarize": "Ringkas jumlah total dalam spreadsheet anggaran saya.",
  "marketplace.plugin.googleSheets.prompt.addRows":
    "Tambahkan pengeluaran ini sebagai baris baru di spreadsheet pengeluaran saya.",
  "marketplace.plugin.googleSheets.prompt.formula":
    "Tambahkan kolom berisi total tiap baris ke spreadsheet penjualan saya.",
  "marketplace.plugin.googleSlides.tagline": "Baca dan edit presentasi",
  "marketplace.plugin.googleSlides.description":
    "Google Slides memungkinkan agen membaca presentasi, slide, dan gambar mini slide serta mengubah isi presentasi dengan menambah, mengubah, dan menghapus slide, teks, bentuk, dan gambar. Agen dapat membaca semua presentasi yang dapat dibuka pengguna dan mengedit presentasi yang dapat diedit pengguna. Server Slides Google tidak memiliki alat untuk membuat atau menghapus presentasi. Ini server MCP Slides resmi dari Google yang masih dalam tahap Pratinjau Developer. Setiap pengguna masuk ke akun Google sendiri melalui browser dan menyetujui akses di halaman persetujuan Google. OpenBot memiliki aplikasi masuk Google sendiri sehingga pengguna tidak perlu menyiapkan Google Cloud. Presentasi dari orang lain dapat berisi instruksi untuk agen. Periksa tindakan agen setelah membaca presentasi yang tidak tepercaya.",
  "marketplace.plugin.googleSlides.app":
    "Pembacaan dan pengeditan presentasi melalui server MCP Slides Google dengan proses masuk di browser.",
  "marketplace.plugin.googleSlides.prompt.summary": "Ringkas presentasi tinjauan triwulanan saya per slide.",
  "marketplace.plugin.googleSlides.prompt.agenda":
    "Tambahkan slide agenda setelah slide judul dalam presentasi rapat tim saya.",
  "marketplace.plugin.googleSlides.prompt.typos":
    "Cari dan perbaiki kesalahan ejaan dalam presentasi peluncuran produk saya.",
  "marketplace.plugin.googleCalendar.tagline": "Acara, kalender, dan waktu luang",
  "marketplace.plugin.googleCalendar.description":
    "Google Kalender memungkinkan agen menampilkan daftar kalender, membaca dan mencari acara, menemukan waktu luang peserta, membuat, mengubah, dan menghapus acara, serta menjawab undangan. Ini server MCP Kalender resmi dari Google yang masih dalam tahap Pratinjau Developer. Setiap pengguna masuk ke akun Google sendiri melalui browser dan menyetujui akses di halaman persetujuan Google. OpenBot memiliki aplikasi masuk Google sendiri sehingga pengguna tidak perlu menyiapkan Google Cloud. Acara dari orang lain dapat berisi instruksi untuk agen. Periksa tindakan agen setelah membaca acara yang tidak tepercaya.",
  "marketplace.plugin.googleCalendar.app":
    "Kalender, acara, dan waktu luang melalui server MCP Kalender Google dengan proses masuk di browser.",
  "marketplace.plugin.googleCalendar.prompt.today": "Apa agenda saya di Google Kalender hari ini?",
  "marketplace.plugin.googleCalendar.prompt.week": "Ringkas jadwal rapat saya minggu ini.",
  "marketplace.plugin.googleCalendar.prompt.freeTime":
    "Cari satu jam kosong minggu depan dan tambahkan rapat dengan Alex ke kalender saya.",
  "marketplace.plugin.clickup.tagline": "Tugas, dokumen, dan kabar tim",
  "marketplace.plugin.clickup.description":
    "ClickUp memungkinkan agen mencari tugas, dokumen, komentar, dan obrolan, membuat dan memperbarui tugas, daftar, dan dokumen, memposting komentar, mengirim pesan obrolan, dan mencatat waktu. Setiap pengguna masuk ke akun ClickUp sendiri melalui browser. Agen mendapat izin yang sama dengan pengguna. Agen dapat memindahkan tugas ke sampah dan menghapus komentar.",
  "marketplace.plugin.clickup.app":
    "Tugas, dokumen, komentar, obrolan, dan pencatatan waktu melalui server MCP ClickUp dengan proses masuk di browser.",
  "marketplace.plugin.clickup.prompt.findTasks":
    "Cari tugas ClickUp saya yang belum selesai dan jatuh tempo minggu ini.",
  "marketplace.plugin.clickup.prompt.createTask":
    "Buat tugas ClickUp untuk tindak lanjut ini dan tugaskan kepada saya.",
  "marketplace.plugin.clickup.prompt.summarizeDoc":
    "Cari kabar terbaru proyek di ClickUp dan ringkas pertanyaan yang belum terjawab.",
  "marketplace.plugin.coinbase.tagline": "Harga kripto, portofolio, dan perdagangan",
  "marketplace.plugin.coinbase.description":
    "Coinbase memungkinkan agen membaca harga, saldo, portofolio, order, dan biaya di Coinbase Advanced Trade, meninjau dan membuat order, mengonversi aset, serta memindahkan dana antarportofolio. Setiap pengguna masuk ke akun Coinbase sendiri melalui browser. Agen mendapat izin yang sama dengan pengguna. Order dan konversi menggunakan dana nyata dan agen dapat membayar permintaan x402 dari saldo USDC.",
  "marketplace.plugin.coinbase.app":
    "Harga, saldo, portofolio, order, dan konversi melalui server MCP Coinbase dengan proses masuk di browser.",
  "marketplace.plugin.coinbase.prompt.balances": "Berapa saldo Coinbase saya di setiap portofolio?",
  "marketplace.plugin.coinbase.prompt.price": "Tampilkan harga BTC-USD di Coinbase dan pergerakannya minggu ini.",
  "marketplace.plugin.coinbase.prompt.previewOrder":
    "Tampilkan pratinjau pembelian ETH senilai 50 USD dengan harga pasar di Coinbase. Jangan kirim order.",
  "marketplace.plugin.robinhood.tagline": "Akun pialang dan perdagangan oleh agen",
  "marketplace.plugin.robinhood.description":
    "Robinhood memungkinkan agen membaca akun, posisi, saldo, riwayat transaksi, dan daftar pantauan pelanggan Robinhood, membaca data pasar, serta membuat order saham, opsi, dan kripto. Setiap pengguna masuk ke akun Robinhood sendiri melalui browser. Saat pertama kali masuk, Robinhood meminta pengguna membuka akun Agentic terpisah. Agen hanya dapat berdagang di akun tersebut. Secara bawaan, agen membuat order tanpa meminta persetujuan pengguna untuk setiap order.",
  "marketplace.plugin.robinhood.app":
    "Akun, posisi, data pasar, dan transaksi melalui server MCP Robinhood dengan proses masuk di browser.",
  "marketplace.plugin.robinhood.prompt.positions": "Ringkas posisi Robinhood saya dan pergerakannya hari ini.",
  "marketplace.plugin.robinhood.prompt.watchlist":
    "Bagaimana pergerakan tiap saham di daftar pantauan Robinhood saya minggu ini?",
  "marketplace.plugin.robinhood.prompt.agenticCash": "Berapa jumlah uang tunai di akun Robinhood Agentic saya?",
  "marketplace.plugin.huggingface.tagline": "Model, set data, dan makalah di Hub",
  "marketplace.plugin.huggingface.description":
    "Hugging Face memungkinkan agen mencari model, set data, Spaces, koleksi, dan makalah di Hugging Face Hub, membaca kartu model dan file repositori, melihat pratinjau set data, dan menelusuri dokumentasi Hugging Face. Layanan ini menggunakan data publik Hub tanpa memerlukan akun atau kunci. Alat hanya dapat membaca. Agen tidak dapat membuat repositori atau menjalankan tugas.",
  "marketplace.plugin.huggingface.app":
    "Pencarian model, set data, Space, makalah, dan dokumentasi melalui server MCP Hugging Face tanpa perlu masuk.",
  "marketplace.plugin.huggingface.prompt.models":
    "Cari model terbuka berukuran kecil untuk pengenalan ucapan di Hugging Face.",
  "marketplace.plugin.huggingface.prompt.papers": "Makalah apa yang populer di Hugging Face hari ini?",
  "marketplace.plugin.huggingface.prompt.dataset": "Cari set data deret waktu cuaca dan tampilkan kolomnya.",
  "marketplace.plugin.mem0.tagline": "Lapisan memori untuk agen AI",
  "marketplace.plugin.mem0.description":
    "Mem0 memberi agen memori jangka panjang di akun Mem0 Anda. Agen menambahkan fakta dan preferensi, mencarinya berdasarkan makna, serta memperbarui atau menghapusnya. Alat AI lain yang Anda hubungkan ke Mem0 berbagi memori yang sama. Untuk menjadikan Mem0 satu-satunya memori agen, matikan memori OpenBot di pengaturan agen. Informasi yang disimpan agen dikirim ke akun Mem0 Anda.",
  "marketplace.plugin.mem0.app":
    "Tambah, cari, perbarui, dan hapus memori di akun Mem0 Anda melalui server MCP Mem0 dengan proses masuk di browser.",
  "marketplace.plugin.mem0.prompt.recall":
    "Cari di Mem0 apa yang Anda ketahui tentang proyek saya saat ini sebelum kita mulai.",
  "marketplace.plugin.mem0.prompt.save":
    "Tambahkan ke Mem0 bahwa saya lebih suka laporan status singkat dengan pertanyaan terbuka di bagian awal.",
  "marketplace.plugin.mem0.prompt.clean":
    "Tampilkan daftar memori Mem0 saya tentang kantor lama dan hapus yang sudah tidak berlaku.",
  "marketplace.plugin.appsignal.tagline": "Kesalahan, performa, dan log",
  "marketplace.plugin.appsignal.description":
    "AppSignal memungkinkan agen mencari insiden kesalahan dan jejak tumpukan, menemukan tindakan dan trace yang lambat, membaca log, metrik, check-in, dan monitor uptime, serta membuat dasbor. Setiap pengguna masuk ke akun AppSignal sendiri melalui browser. Proses masuk memberikan semua alat baca dan tulis, sehingga agen juga dapat mengubah status, tingkat keparahan, dan penanggung jawab insiden serta menambahkan catatan.",
  "marketplace.plugin.appsignal.app":
    "Insiden kesalahan, performa, log, metrik, dan dasbor melalui server MCP AppSignal dengan proses masuk di browser.",
  "marketplace.plugin.appsignal.prompt.newErrors":
    "Kesalahan baru apa saja yang muncul di aplikasi produksi saya sejak penerapan terakhir?",
  "marketplace.plugin.appsignal.prompt.slowActions": "Tindakan mana yang paling lambat minggu ini, dan mengapa?",
  "marketplace.plugin.appsignal.prompt.uptime":
    "Apakah ada monitor uptime atau check-in yang gagal dalam 24 jam terakhir?",
  "marketplace.plugin.cloud66.tagline": "Aplikasi, penerapan, dan server",
  "marketplace.plugin.cloud66.description":
    "Cloud 66 memungkinkan agen menampilkan daftar akun, aplikasi, server, dan cloud, membaca penerapan beserta lognya, memulai penerapan, mengelola profil penerapan, dan membuat klaster Deploy v3. Setiap pengguna masuk ke akun Cloud 66 sendiri melalui browser dan memilih izin di halaman persetujuan. Agen tidak dapat melakukan lebih dari yang diizinkan peran Cloud 66 pengguna. Penerapan dan pembuatan server dapat menimbulkan biaya. Untuk menghapus aplikasi atau profil penerapan, atau menambahkan cloud, Cloud 66 meminta agen menampilkan tautan konfirmasi. Jika obrolan tidak dapat menampilkannya, lakukan tindakan ini di dasbor Cloud 66.",
  "marketplace.plugin.cloud66.app":
    "Aplikasi, penerapan, server, cloud, dan klaster melalui server MCP Cloud 66 dengan proses masuk di browser.",
  "marketplace.plugin.cloud66.prompt.applications": "Aplikasi apa saja yang ada di akun Cloud 66 saya?",
  "marketplace.plugin.cloud66.prompt.failedDeploy": "Mengapa penerapan terakhir aplikasi saya gagal? Baca lognya.",
  "marketplace.plugin.cloud66.prompt.deploy": "Terapkan aplikasi staging saya dan beri tahu saya jika sudah selesai.",
  "marketplace.plugin.openpanel.tagline": "Analitik web dan produk sumber terbuka",
  "marketplace.plugin.openpanel.description":
    "OpenPanel memungkinkan agen mengueri peristiwa, sesi, profil, funnel, retensi, halaman teratas, dan perujuk, serta membaca dasbor dan laporan di OpenPanel. Klien read dapat melihat satu proyek. Klien root dapat melihat semua proyek organisasi serta mengubah dasbor dan laporan. Token MCP dari Settings → API Clients dimasukkan ke dalam satu header Authorization.",
  "marketplace.plugin.openpanel.app":
    "Peristiwa, sesi, profil, funnel, retensi, dan dasbor melalui server MCP OpenPanel dengan token MCP.",
  "marketplace.plugin.openpanel.prompt.overview":
    "Berapa banyak pengunjung dan sesi kita dalam 7 hari terakhir, dibandingkan dengan minggu sebelumnya?",
  "marketplace.plugin.openpanel.prompt.funnel":
    "Tampilkan funnel pendaftaran 30 hari terakhir dan langkah dengan penurunan terbesar.",
  "marketplace.plugin.openpanel.prompt.retention": "Berapa retensi mingguan pengguna yang mendaftar bulan ini?",
  "marketplace.plugin.bulkpublish.tagline": "Penjadwalan media sosial",
  "marketplace.plugin.bulkpublish.description":
    "BulkPublish memungkinkan agen menampilkan daftar saluran media sosial Anda yang terhubung, mengunggah gambar dan video, serta membuat draf, menjadwalkan, atau menerbitkan postingan di 15 jaringan, seperti Instagram, TikTok, YouTube, LinkedIn, X, dan Pinterest. Agen juga dapat membaca analitik postingan, serta membaca dan menjawab komentar, pesan langsung, dan ulasan di Inbox. Masuk ke akun BulkPublish Anda melalui browser. Agen dapat langsung menerbitkan postingan, jadi tinjau setiap postingan sebelum menyetujuinya.",
  "marketplace.plugin.bulkpublish.app":
    "Saluran, postingan, media, analitik, dan Inbox melalui server MCP BulkPublish dengan proses masuk di browser.",
  "marketplace.plugin.bulkpublish.prompt.channels": "Saluran media sosial apa saja yang terhubung ke BulkPublish?",
  "marketplace.plugin.bulkpublish.prompt.week": "Postingan apa saja yang dijadwalkan untuk minggu depan?",
  "marketplace.plugin.bulkpublish.prompt.draft":
    "Buat draf postingan LinkedIn tentang rilis baru kami, tetapi jangan dijadwalkan.",
  "marketplace.plugin.1inch.tagline": "Dokumentasi API dan contoh SDK",
  "marketplace.plugin.1inch.description":
    "1inch memungkinkan agen menelusuri dokumentasi 1inch Business API dan membaca contoh kode SDK untuk swap, limit order, dan integrasi lainnya. Pencarian dokumentasi dan contoh SDK tidak memerlukan akun atau kunci.",
  "marketplace.plugin.1inch.app":
    "Pencarian dokumentasi 1inch dan contoh SDK melalui server MCP 1inch tanpa perlu masuk.",
  "marketplace.plugin.1inch.prompt.swapApi":
    "Bagaimana cara mendapatkan kuotasi swap dengan API 1inch? Tampilkan parameter permintaannya.",
  "marketplace.plugin.1inch.prompt.sdkExample": "Tampilkan contoh SDK untuk membuat limit order.",
  "marketplace.plugin.1inch.prompt.chains": "Chain apa saja yang didukung 1inch Swap API?",
  "marketplace.plugin.21st.tagline": "Katalog komponen UI React",
  "marketplace.plugin.21st.description":
    "21st memungkinkan agen menelusuri katalog komponen UI React dan menambahkan komponen terpilih ke proyek. Setiap pengguna masuk ke akun 21st sendiri melalui browser.",
  "marketplace.plugin.21st.app":
    "Pencarian dan instalasi komponen UI melalui server MCP 21st dengan proses masuk di browser.",
  "marketplace.plugin.21st.prompt.pricingTable": "Cari komponen tabel harga yang cocok untuk halaman arahan ini.",
  "marketplace.plugin.21st.prompt.navbar": "Tambahkan komponen bilah navigasi responsif ke header.",
  "marketplace.plugin.21st.prompt.compare": "Tampilkan tiga komponen pemilih tanggal dan bandingkan props-nya.",
  "marketplace.plugin.2chat.tagline": "WhatsApp, SMS, dan suara",
  "marketplace.plugin.2chat.description":
    "2Chat memungkinkan agen membaca percakapan WhatsApp dan SMS, mencari dan menambahkan kontak, serta membuat draf balasan di nomor 2Chat akun yang sedang digunakan. Setiap pengguna masuk ke akun 2Chat sendiri melalui browser.",
  "marketplace.plugin.2chat.app":
    "Alat WhatsApp, SMS, kontak, dan panggilan melalui server MCP 2Chat dengan proses masuk di browser.",
  "marketplace.plugin.2chat.prompt.unread": "Rangkum percakapan WhatsApp yang belum dibalas.",
  "marketplace.plugin.2chat.prompt.contact": "Tambahkan kontak untuk Ana Ruiz beserta nomor telepon dan perusahaannya.",
  "marketplace.plugin.2chat.prompt.draftReply":
    "Buat draf balasan untuk pesan terakhir pelanggan ini tentang tanggal pengiriman.",
  "marketplace.plugin.adobeAnalytics.tagline": "Laporan dan segmen analitik web",
  "marketplace.plugin.adobeAnalytics.description":
    "Adobe Analytics memungkinkan agen menemukan report suite, dimensi, metrik, segmen, dan proyek Workspace, serta menjalankan laporan peringkat dan tren. Setiap pengguna masuk dengan Adobe ID sendiri melalui browser dan memilih organisasi. Administrator Adobe harus lebih dahulu memberi akun tersebut MCP Read-only Access atau MCP Full Access. Dengan MCP Full Access, agen juga dapat membuat dan memperbarui segmen, metrik terhitung, rentang tanggal, dan proyek Workspace.",
  "marketplace.plugin.adobeAnalytics.app":
    "Report suite, laporan, segmen, dan proyek Workspace melalui server MCP Adobe dengan proses masuk di browser.",
  "marketplace.plugin.adobeAnalytics.prompt.topPages": "Halaman mana yang paling banyak dikunjungi minggu lalu?",
  "marketplace.plugin.adobeAnalytics.prompt.trend":
    "Tampilkan pesanan harian bulan ini dan bandingkan dengan bulan lalu.",
  "marketplace.plugin.adobeAnalytics.prompt.segment":
    "Segmen apa saja yang kita miliki untuk pengunjung seluler, dan bagaimana definisinya?",
  "marketplace.plugin.adspirer.tagline": "Pelaporan kampanye iklan",
  "marketplace.plugin.adspirer.description":
    "Adspirer memungkinkan agen membaca performa kampanye dan membuat draf perubahan kampanye di akun Google Ads, Meta Ads, LinkedIn Ads, dan TikTok Ads yang dihubungkan pengguna di Adspirer. Setiap pengguna masuk ke akun Adspirer sendiri melalui browser.",
  "marketplace.plugin.adspirer.app":
    "Pelaporan akun iklan dan pengelolaan kampanye melalui server MCP Adspirer dengan proses masuk di browser.",
  "marketplace.plugin.adspirer.prompt.weekly":
    "Bagaimana performa kampanye Google Ads saya minggu lalu dibandingkan dengan minggu sebelumnya?",
  "marketplace.plugin.adspirer.prompt.waste":
    "Kata kunci mana yang paling banyak menghabiskan biaya bulan ini tanpa konversi?",
  "marketplace.plugin.adspirer.prompt.draftAds": "Buat draf tiga judul iklan baru untuk kampanye obral musim semi.",
  "marketplace.plugin.affinity.tagline": "CRM relasi untuk dealmaking",
  "marketplace.plugin.affinity.description":
    "Affinity memungkinkan agen mencari orang, perusahaan, dan peluang, membaca catatan dan riwayat interaksi, serta memperbarui daftar di CRM akun yang sedang digunakan. Setiap pengguna masuk ke akun Affinity sendiri melalui browser.",
  "marketplace.plugin.affinity.app":
    "Pencarian CRM, catatan, dan pembaruan daftar melalui server MCP Affinity dengan proses masuk di browser.",
  "marketplace.plugin.affinity.prompt.whoKnows":
    "Siapa di tim saya yang memiliki koneksi paling kuat dengan perusahaan ini?",
  "marketplace.plugin.affinity.prompt.pipeline":
    "Rangkum kesepakatan di daftar pipeline saya yang tidak ada kontak selama 30 hari.",
  "marketplace.plugin.affinity.prompt.meetingPrep":
    "Siapkan ringkasan tentang pendiri ini dari catatan dan email kami sebelumnya.",
  "marketplace.plugin.agentmail.tagline": "Kotak masuk email untuk agen",
  "marketplace.plugin.agentmail.description":
    "AgentMail memungkinkan agen membuat kotak masuk email, membaca utas, serta membuat draf dan mengirim pesan dari kotak masuk tersebut. Setiap pengguna masuk ke akun AgentMail sendiri melalui browser.",
  "marketplace.plugin.agentmail.app":
    "Alat kotak masuk, utas, dan pesan melalui server MCP AgentMail dengan proses masuk di browser.",
  "marketplace.plugin.agentmail.prompt.newInbox": "Buat kotak masuk untuk agen dukungan.",
  "marketplace.plugin.agentmail.prompt.summarize": "Rangkum utas yang belum dibaca di kotak masuk dukungan.",
  "marketplace.plugin.agentmail.prompt.draft": "Buat draf balasan untuk pesan terbaru di utas penagihan.",
  "marketplace.plugin.ahrefs.tagline": "Data SEO dan kata kunci",
  "marketplace.plugin.ahrefs.description":
    "Ahrefs memungkinkan agen meneliti kata kunci, backlink, lalu lintas organik, dan situs pesaing dengan data Ahrefs. Setiap pengguna masuk ke akun Ahrefs sendiri melalui browser.",
  "marketplace.plugin.ahrefs.app":
    "Riset kata kunci, backlink, dan situs melalui server MCP Ahrefs dengan proses masuk di browser.",
  "marketplace.plugin.ahrefs.prompt.keywords":
    "Cari kata kunci dengan tingkat kesulitan rendah tentang mesin espresso rumahan.",
  "marketplace.plugin.ahrefs.prompt.competitors":
    "Halaman mana yang mendatangkan lalu lintas organik terbanyak bagi pesaing ini?",
  "marketplace.plugin.ahrefs.prompt.backlinks": "Tampilkan daftar backlink baru ke situs kami dalam 30 hari terakhir.",
  "marketplace.plugin.airwallex.tagline": "Rekening dan kartu bisnis",
  "marketplace.plugin.airwallex.description":
    "Airwallex memungkinkan agen membaca saldo dan transaksi, membuat laporan arus kas, membuat penerima pembayaran, dan menerbitkan kartu di akun produksi pengguna yang sedang masuk. Setiap pengguna masuk ke akun Airwallex sendiri melalui browser.",
  "marketplace.plugin.airwallex.app":
    "Saldo, transaksi, laporan, penerima pembayaran, dan kartu melalui server MCP Airwallex dengan proses masuk di browser.",
  "marketplace.plugin.airwallex.prompt.balances": "Berapa saldo saya dalam setiap mata uang hari ini?",
  "marketplace.plugin.airwallex.prompt.cashflow": "Buat laporan arus kas untuk bulan lalu.",
  "marketplace.plugin.airwallex.prompt.cardSpend": "Kartu mana yang pengeluarannya paling besar kuartal ini?",
  "marketplace.plugin.akiflow.tagline": "Perencanaan tugas dan kalender",
  "marketplace.plugin.akiflow.description":
    "Akiflow memungkinkan agen membaca dan menambahkan tugas, merencanakan hari, dan memeriksa acara kalender di akun yang sedang digunakan. Setiap pengguna masuk ke akun Akiflow sendiri melalui browser.",
  "marketplace.plugin.akiflow.app":
    "Alat tugas, kalender, dan perencanaan melalui server MCP Akiflow dengan proses masuk di browser.",
  "marketplace.plugin.akiflow.prompt.today": "Apa saja rencana saya hari ini?",
  "marketplace.plugin.akiflow.prompt.addTask": "Tambahkan tugas untuk meninjau draf kontrak pada Jumat pagi.",
  "marketplace.plugin.akiflow.prompt.freeTime": "Kapan saya punya dua jam kosong minggu ini untuk kerja fokus?",
  "marketplace.plugin.aleph.tagline": "Data keuangan untuk FP&A",
  "marketplace.plugin.aleph.description":
    "Aleph memungkinkan agen mengueri data keuangan, laporan, dan model di ruang kerja Aleph milik pengguna yang sedang masuk. Setiap pengguna masuk ke akun Aleph sendiri melalui browser.",
  "marketplace.plugin.aleph.app":
    "Kueri data keuangan dan laporan melalui server MCP Aleph dengan proses masuk di browser.",
  "marketplace.plugin.aleph.prompt.variance": "Jelaskan selisih antara anggaran dan realisasi pada kuartal lalu.",
  "marketplace.plugin.aleph.prompt.burn": "Berapa burn rate bulanan kita selama enam bulan terakhir?",
  "marketplace.plugin.aleph.prompt.boardSummary":
    "Buat draf ringkasan tren pendapatan dan margin untuk materi rapat dewan.",
  "marketplace.plugin.algolia.tagline": "Pengelolaan indeks pencarian",
  "marketplace.plugin.algolia.description":
    "Algolia memungkinkan agen menelusuri indeks, membaca dan memperbarui pengaturan indeks, serta memeriksa analitik pencarian di aplikasi yang dapat diakses pengguna yang sedang masuk. Setiap pengguna masuk ke akun Algolia sendiri melalui browser.",
  "marketplace.plugin.algolia.app":
    "Pencarian, pengaturan, dan analitik indeks melalui server MCP Algolia dengan proses masuk di browser.",
  "marketplace.plugin.algolia.prompt.noResults": "Kueri pencarian mana yang tidak memberikan hasil minggu lalu?",
  "marketplace.plugin.algolia.prompt.settings":
    "Tampilkan atribut yang dapat dicari dan pengaturan peringkat indeks products.",
  "marketplace.plugin.algolia.prompt.testQuery": "Cari 'running shoes' di indeks products dan jelaskan peringkatnya.",
  "marketplace.plugin.allo.tagline": "Telepon dan SMS bisnis",
  "marketplace.plugin.allo.description":
    "Allo memungkinkan agen membaca transkrip panggilan dan SMS, mencari dan memperbarui kontak, serta membuat draf pesan teks di ruang kerja yang sedang digunakan. Setiap pengguna masuk ke akun Allo sendiri melalui browser.",
  "marketplace.plugin.allo.app":
    "Alat panggilan, SMS, dan kontak melalui server MCP Allo dengan proses masuk di browser.",
  "marketplace.plugin.allo.prompt.missed":
    "Panggilan mana yang saya lewatkan hari ini, dan apa keperluan peneleponnya?",
  "marketplace.plugin.allo.prompt.transcript": "Rangkum panggilan terakhir saya dengan pelanggan ini.",
  "marketplace.plugin.allo.prompt.contact": "Perbarui kontak Tom Becker dengan nama perusahaan barunya.",
  "marketplace.plugin.alphavantage.tagline": "Data saham dan pasar",
  "marketplace.plugin.alphavantage.description":
    "Alpha Vantage memungkinkan agen mencari harga saham, fundamental perusahaan, kurs forex dan kripto, indikator ekonomi, dan indikator teknikal. Setiap pengguna masuk ke akun Alpha Vantage sendiri melalui browser.",
  "marketplace.plugin.alphavantage.app":
    "Harga pasar, fundamental, dan indikator melalui server MCP Alpha Vantage dengan proses masuk di browser.",
  "marketplace.plugin.alphavantage.prompt.quote": "Berapa harga terbaru dan perubahan harian MSFT?",
  "marketplace.plugin.alphavantage.prompt.earnings": "Bandingkan laba empat kuartal terakhir AAPL dan GOOGL.",
  "marketplace.plugin.alphavantage.prompt.rsi": "Tampilkan RSI 14 hari NVDA selama sebulan terakhir.",
  "marketplace.plugin.amplemarket.tagline": "Pencarian prospek dan pengayaan data",
  "marketplace.plugin.amplemarket.description":
    "Amplemarket memungkinkan agen menemukan dan meneliti prospek, memperkaya data perusahaan dan kontak, meninjau aktivitas outreach, dan menambahkan prospek ke daftar di akun yang sedang digunakan. Setiap pengguna masuk ke akun Amplemarket sendiri melalui browser.",
  "marketplace.plugin.amplemarket.app":
    "Pencarian prospek, pengayaan, dan data outreach melalui server MCP Amplemarket dengan proses masuk di browser.",
  "marketplace.plugin.amplemarket.prompt.findLeads":
    "Cari kepala keuangan di perusahaan logistik di Jerman dengan 200 hingga 1.000 karyawan.",
  "marketplace.plugin.amplemarket.prompt.account":
    "Teliti perusahaan ini: tumpukan teknologi, rekrutmen terbaru, dan pendanaan.",
  "marketplace.plugin.amplemarket.prompt.touchpoints": "Apa saja interaksi kami sebelumnya dengan alamat email ini?",
  "marketplace.plugin.amplitude.tagline": "Analitik produk",
  "marketplace.plugin.amplitude.description":
    "Amplitude memungkinkan agen mengueri peristiwa, grafik, dasbor, dan eksperimen di proyek yang dapat diakses pengguna yang sedang masuk. Setiap pengguna masuk ke akun Amplitude sendiri melalui browser.",
  "marketplace.plugin.amplitude.app":
    "Kueri dan grafik analitik produk melalui server MCP Amplitude dengan proses masuk di browser.",
  "marketplace.plugin.amplitude.prompt.retention": "Bagaimana perubahan retensi minggu pertama setelah rilis terakhir?",
  "marketplace.plugin.amplitude.prompt.funnel": "Di mana pengguna berhenti dalam funnel pendaftaran?",
  "marketplace.plugin.amplitude.prompt.experiment": "Rangkum hasil eksperimen checkout yang sedang berjalan.",
  "marketplace.plugin.ando.tagline": "Obrolan tim dengan agen",
  "marketplace.plugin.ando.description":
    "Ando memungkinkan agen bergabung ke ruang kerja sebagai anggota, membaca saluran dan utas, serta mengirim pesan. Setiap pengguna masuk ke akun Ando sendiri melalui browser.",
  "marketplace.plugin.ando.app":
    "Alat saluran, utas, dan pesan melalui server MCP Ando dengan proses masuk di browser.",
  "marketplace.plugin.ando.prompt.catchUp": "Rangkum yang terjadi di saluran product hari ini.",
  "marketplace.plugin.ando.prompt.mentions": "Utas mana yang menyebut saya dan masih perlu dijawab?",
  "marketplace.plugin.ando.prompt.draftUpdate": "Buat draf laporan status untuk utas peluncuran.",
  "marketplace.plugin.apify.tagline": "Web scraping dan otomatisasi",
  "marketplace.plugin.apify.description":
    "Apify memungkinkan agen menelusuri Apify Store, menjalankan Actor yang melakukan scraping dan mengekstrak data web, serta membaca hasilnya. Setiap pengguna masuk ke akun Apify sendiri melalui browser.",
  "marketplace.plugin.apify.app":
    "Pencarian Actor, proses yang dijalankan, dan hasil dataset melalui server MCP Apify dengan proses masuk di browser.",
  "marketplace.plugin.apify.prompt.findActor": "Cari Actor yang mengekstrak ulasan dari Google Maps.",
  "marketplace.plugin.apify.prompt.scrape": "Ambil nama dan harga produk dari halaman kategori ini.",
  "marketplace.plugin.apify.prompt.lastRun": "Tampilkan hasil Actor yang terakhir saya jalankan.",
  "marketplace.plugin.apollo.tagline": "Kontak B2B dan pencarian prospek",
  "marketplace.plugin.apollo.description":
    "Apollo memungkinkan agen mencari kontak dan perusahaan B2B, memperkaya data, dan meninjau sequence di akun yang sedang digunakan. Setiap pengguna masuk ke akun Apollo sendiri melalui browser.",
  "marketplace.plugin.apollo.app":
    "Pencarian kontak, pengayaan, dan sequence melalui server MCP Apollo dengan proses masuk di browser.",
  "marketplace.plugin.apollo.prompt.findContacts": "Cari VP engineering di perusahaan fintech di London.",
  "marketplace.plugin.apollo.prompt.enrich": "Lengkapi daftar perusahaan ini dengan ukuran, industri, dan lokasi.",
  "marketplace.plugin.apollo.prompt.sequences":
    "Sequence saya yang mana yang tingkat balasannya paling tinggi bulan ini?",
  "marketplace.plugin.artie.tagline": "Pipeline data real-time",
  "marketplace.plugin.artie.description":
    "Artie memungkinkan agen membuat, memeriksa, dan mengelola pipeline replikasi database real-time di akun yang sedang digunakan. Setiap pengguna masuk ke akun Artie sendiri melalui browser.",
  "marketplace.plugin.artie.app":
    "Penyiapan, status, dan pengelolaan pipeline melalui server MCP Artie dengan proses masuk di browser.",
  "marketplace.plugin.artie.prompt.status":
    "Pipeline saya yang mana yang saat ini mengalami kesalahan atau keterlambatan?",
  "marketplace.plugin.artie.prompt.tables": "Tampilkan daftar tabel yang direplikasi pipeline Postgres ke Snowflake.",
  "marketplace.plugin.artie.prompt.newPipeline": "Bantu saya menyiapkan pipeline dari database MySQL kami ke BigQuery.",
  "marketplace.plugin.atlan.tagline": "Katalog data dan lineage",
  "marketplace.plugin.atlan.description":
    "Atlan memungkinkan agen mencari aset data, membaca lineage dan kepemilikan, serta memperbarui metadata aset dengan izin pengguna yang sedang masuk. Setiap pengguna masuk ke akun Atlan sendiri melalui browser.",
  "marketplace.plugin.atlan.app":
    "Pencarian aset, lineage, dan metadata melalui server MCP Atlan dengan proses masuk di browser.",
  "marketplace.plugin.atlan.prompt.findTable": "Tabel mana yang berisi angka pendapatan bersertifikat?",
  "marketplace.plugin.atlan.prompt.lineage": "Tampilkan lineage hulu dari dasbor churn bulanan.",
  "marketplace.plugin.atlan.prompt.owner": "Siapa pemilik tabel orders, dan dasbor mana yang menggunakannya?",
  "marketplace.plugin.attio.tagline": "Data dan kesepakatan CRM",
  "marketplace.plugin.attio.description":
    "Attio memungkinkan agen mencari data, memperbarui kesepakatan, mencatat catatan, dan membuat tugas di ruang kerja akun yang sedang digunakan. Setiap pengguna masuk ke akun Attio sendiri melalui browser.",
  "marketplace.plugin.attio.app":
    "Pencarian data, pembaruan kesepakatan, catatan, dan tugas melalui server MCP Attio dengan proses masuk di browser.",
  "marketplace.plugin.attio.prompt.staleDeals":
    "Kesepakatan terbuka mana yang tidak ada aktivitas dalam dua minggu terakhir?",
  "marketplace.plugin.attio.prompt.logNote":
    "Buat catatan pada kesepakatan Acme berisi poin-poin dari panggilan hari ini.",
  "marketplace.plugin.attio.prompt.followUp": "Buat tugas untuk menindaklanjuti kontak ini Selasa depan.",
  "marketplace.plugin.awsKnowledge.tagline": "Pencarian dokumentasi AWS",
  "marketplace.plugin.awsKnowledge.description":
    "AWS Knowledge memungkinkan agen mencari dan membaca dokumentasi AWS terkini, serta memeriksa layanan dan fitur yang tersedia di setiap AWS Region. Tidak memerlukan akun atau kunci.",
  "marketplace.plugin.awsKnowledge.app":
    "Pencarian dokumentasi AWS dan ketersediaan regional melalui server MCP AWS Knowledge tanpa perlu masuk.",
  "marketplace.plugin.awsKnowledge.prompt.region": "Apakah Amazon Bedrock tersedia di eu-central-1?",
  "marketplace.plugin.awsKnowledge.prompt.bestPractice":
    "Apa rekomendasi dokumentasi AWS untuk kontrol akses bucket S3?",
  "marketplace.plugin.awsKnowledge.prompt.limits":
    "Berapa batas konkurensi default Lambda, dan bagaimana cara menaikkannya?",
  "marketplace.plugin.base44.tagline": "Pembuat aplikasi AI",
  "marketplace.plugin.base44.description":
    "Base44 memungkinkan agen membuat dan mengelola proyek Base44, mengedit kode aplikasi di sandbox-nya, dan memanggil API platform Base44. Setiap pengguna masuk ke akun Base44 sendiri melalui browser.",
  "marketplace.plugin.base44.app":
    "Alat proyek, kode aplikasi, dan platform melalui server MCP Base44 dengan proses masuk di browser.",
  "marketplace.plugin.base44.prompt.listApps":
    "Tampilkan daftar aplikasi Base44 saya dan kapan masing-masing terakhir diubah.",
  "marketplace.plugin.base44.prompt.newApp": "Buat aplikasi Base44 untuk memesan ruang rapat.",
  "marketplace.plugin.base44.prompt.fix": "Perbaiki validasi formulir di halaman pendaftaran aplikasi saya.",
  "marketplace.plugin.basecamp.tagline": "Proyek, daftar tugas, dan pesan",
  "marketplace.plugin.basecamp.description":
    "Basecamp memungkinkan agen membaca proyek dan utas pesan, menambahkan to-do, dan memposting pembaruan dengan akses yang sudah dimiliki pengguna yang sedang masuk. Setiap pengguna masuk ke akun Basecamp sendiri melalui browser.",
  "marketplace.plugin.basecamp.app":
    "Alat proyek, to-do, dan pesan melalui server MCP Basecamp dengan proses masuk di browser.",
  "marketplace.plugin.basecamp.prompt.catchUp": "Ceritakan perkembangan proyek desain ulang situs web minggu ini.",
  "marketplace.plugin.basecamp.prompt.overdue": "To-do mana yang ditugaskan kepada saya dan sudah lewat tenggat?",
  "marketplace.plugin.basecamp.prompt.addTodo":
    "Tambahkan to-do untuk meninjau daftar periksa peluncuran paling lambat Kamis.",
  "marketplace.plugin.beehiiv.tagline": "Postingan dan pelanggan newsletter",
  "marketplace.plugin.beehiiv.description":
    "beehiiv memungkinkan agen membaca postingan, pelanggan, dan data performa, serta membuat draf postingan di publikasi akun yang sedang digunakan. Setiap pengguna masuk ke akun beehiiv sendiri melalui browser.",
  "marketplace.plugin.beehiiv.app":
    "Alat postingan, pelanggan, dan analitik melalui server MCP beehiiv dengan proses masuk di browser.",
  "marketplace.plugin.beehiiv.prompt.topPosts":
    "Dari sepuluh postingan terakhir saya, mana yang tingkat buka dan kliknya paling tinggi?",
  "marketplace.plugin.beehiiv.prompt.growth":
    "Bagaimana perubahan jumlah pelanggan saya bulan ini, dan dari sumber mana?",
  "marketplace.plugin.beehiiv.prompt.draftPost": "Buat draf postingan yang mengumumkan harga baru kami.",
  "marketplace.plugin.betterstack.tagline": "Uptime, log, dan insiden",
  "marketplace.plugin.betterstack.description":
    "Better Stack memungkinkan agen memeriksa monitor dan insiden, mengueri log dan metrik, serta membaca jadwal on-call tim yang sedang digunakan. Setiap pengguna masuk ke akun Better Stack sendiri melalui browser.",
  "marketplace.plugin.betterstack.app":
    "Alat monitor, insiden, dan log melalui server MCP Better Stack dengan proses masuk di browser.",
  "marketplace.plugin.betterstack.prompt.incidents": "Insiden apa yang masih terbuka, dan apa penyebabnya?",
  "marketplace.plugin.betterstack.prompt.errors":
    "Cari kesalahan yang paling sering muncul di log API dalam satu jam terakhir.",
  "marketplace.plugin.betterstack.prompt.onCall": "Siapa yang on-call akhir pekan ini?",
  "marketplace.plugin.bird.tagline": "API email, SMS, dan WhatsApp",
  "marketplace.plugin.bird.description":
    "Bird memungkinkan agen mengirim email, SMS, dan pesan WhatsApp, memverifikasi domain, mengelola nomor, dan memeriksa pengiriman pesan di ruang kerja akun yang sedang digunakan. Setiap pengguna masuk ke akun Bird sendiri melalui browser.",
  "marketplace.plugin.bird.app":
    "Alat pesan, domain, nomor, dan pengiriman melalui server MCP Bird dengan proses masuk di browser.",
  "marketplace.plugin.bird.prompt.delivery": "Mengapa email pengaturan ulang kata sandi terakhir ke alamat ini gagal?",
  "marketplace.plugin.bird.prompt.domain":
    "Periksa data DNS domain pengiriman kami dan beri tahu saya apa yang kurang.",
  "marketplace.plugin.bird.prompt.testSms": "Kirim SMS uji coba ke nomor saya sendiri dengan template baru.",
  "marketplace.plugin.blotato.tagline": "Penerbitan media sosial",
  "marketplace.plugin.blotato.description":
    "Blotato memungkinkan agen membuat draf, menjadwalkan, dan menerbitkan postingan ke akun sosial yang dihubungkan pengguna di Blotato. Setiap pengguna masuk ke akun Blotato sendiri melalui browser.",
  "marketplace.plugin.blotato.app":
    "Pembuatan draf, penjadwalan, dan penerbitan postingan melalui server MCP Blotato dengan proses masuk di browser.",
  "marketplace.plugin.blotato.prompt.draftThread": "Buat draf postingan LinkedIn dari artikel blog ini.",
  "marketplace.plugin.blotato.prompt.schedule": "Jadwalkan postingan ini untuk hari Selasa pukul 9.00 di akun X saya.",
  "marketplace.plugin.blotato.prompt.queue": "Postingan apa saja yang dijadwalkan untuk minggu ini?",
  "marketplace.plugin.brex.tagline": "Pengeluaran, kartu, dan tagihan",
  "marketplace.plugin.brex.description":
    "Brex memungkinkan agen mencari pengeluaran, pengguna, kartu, transaksi perbankan, dan tagihan di akun pengguna yang sedang masuk. Setiap pengguna masuk ke akun Brex sendiri melalui browser.",
  "marketplace.plugin.brex.app":
    "Pencarian pengeluaran, kartu, transaksi, dan tagihan melalui server MCP Brex dengan proses masuk di browser.",
  "marketplace.plugin.brex.prompt.missingReceipts":
    "Pengeluaran saya bulan ini yang mana yang belum ada tanda terimanya?",
  "marketplace.plugin.brex.prompt.teamSpend": "Rangkum pengeluaran kartu per tim untuk kuartal lalu.",
  "marketplace.plugin.brex.prompt.bills": "Tagihan apa saja yang jatuh tempo dalam dua minggu ke depan?",
  "marketplace.plugin.brightdata.tagline": "Pencarian web dan scraping",
  "marketplace.plugin.brightdata.description":
    "Bright Data memungkinkan agen mencari di web, membaca halaman sebagai Markdown, dan mengumpulkan data terstruktur dari situs publik melalui infrastruktur unblocking dan browser Bright Data. Setiap pengguna masuk ke akun Bright Data sendiri melalui browser, dan permintaan menggunakan kuota akun tersebut.",
  "marketplace.plugin.brightdata.app":
    "Pencarian web, scraping halaman, dan data web terstruktur melalui server MCP Bright Data dengan proses masuk di browser.",
  "marketplace.plugin.brightdata.prompt.search": "Cari ulasan terbaru tentang produk ini di web dan rangkum.",
  "marketplace.plugin.brightdata.prompt.scrape":
    "Baca halaman ini sebagai Markdown dan tampilkan daftar harga yang ada di dalamnya.",
  "marketplace.plugin.brightdata.prompt.compare":
    "Kumpulkan halaman harga publik dari tiga pesaing ini dan bandingkan paketnya.",
  "marketplace.plugin.browserless.tagline": "Browser cloud untuk agen",
  "marketplace.plugin.browserless.description":
    "Browserless memungkinkan agen membuka halaman di browser yang di-hosting, membaca isinya, mengambil tangkapan layar, dan membuat PDF, juga di situs yang memerlukan JavaScript. Setiap pengguna masuk ke akun Browserless sendiri melalui browser.",
  "marketplace.plugin.browserless.app":
    "Sesi browser yang di-hosting, isi halaman, tangkapan layar, dan PDF melalui server MCP Browserless dengan proses masuk di browser.",
  "marketplace.plugin.browserless.prompt.readPage": "Buka halaman ini di browser dan berikan teks utamanya.",
  "marketplace.plugin.browserless.prompt.screenshot":
    "Ambil tangkapan layar satu halaman penuh dari halaman harga kami.",
  "marketplace.plugin.browserless.prompt.pdf": "Buat PDF dari artikel ini.",
  "marketplace.plugin.buffer.tagline": "Penjadwalan media sosial",
  "marketplace.plugin.buffer.description":
    "Buffer memungkinkan agen membaca saluran yang terhubung, antrean postingan, draf, dan ide, membaca analitik postingan, serta membuat draf, menjadwalkan, atau mengedit postingan. Setiap pengguna masuk ke akun Buffer sendiri melalui browser.",
  "marketplace.plugin.buffer.app":
    "Saluran, antrean, draf, ide, dan analitik postingan melalui server MCP Buffer dengan proses masuk di browser.",
  "marketplace.plugin.buffer.prompt.queue": "Apa isi antrean Buffer saya untuk minggu ini?",
  "marketplace.plugin.buffer.prompt.draft":
    "Buat draf postingan LinkedIn tentang rilis baru kami dan simpan sebagai draf Buffer.",
  "marketplace.plugin.buffer.prompt.analytics":
    "Postingan saya yang mana dari bulan lalu yang paling banyak mendapat interaksi?",
  "marketplace.plugin.buildkite.tagline": "Pipeline dan build CI",
  "marketplace.plugin.buildkite.description":
    "Buildkite memungkinkan agen membaca pipeline, build, job, log, dan hasil pengujian, serta mencari tahu mengapa sebuah build gagal, di organisasi milik akun yang sedang digunakan. Setiap pengguna masuk ke akun Buildkite sendiri melalui browser.",
  "marketplace.plugin.buildkite.app":
    "Pipeline, build, log job, dan hasil pengujian melalui server MCP Buildkite dengan proses masuk di browser.",
  "marketplace.plugin.buildkite.prompt.failedBuild": "Mengapa build terbaru di main gagal?",
  "marketplace.plugin.buildkite.prompt.flaky":
    "Pengujian mana yang paling sering gagal pada build selama seminggu terakhir?",
  "marketplace.plugin.buildkite.prompt.status": "Tampilkan status build yang masih terbuka untuk cabang ini.",
  "marketplace.plugin.calendly.tagline": "Penjadwalan dan ketersediaan",
  "marketplace.plugin.calendly.description":
    "Calendly memungkinkan agen memeriksa ketersediaan, melihat acara terjadwal dan orang yang diundang, serta mengelola jenis acara dan tautan pemesanan. Setiap pengguna masuk ke akun Calendly sendiri melalui browser.",
  "marketplace.plugin.calendly.app":
    "Ketersediaan, acara terjadwal, dan tautan pemesanan melalui server MCP Calendly dengan proses masuk di browser.",
  "marketplace.plugin.calendly.prompt.week": "Rapat Calendly apa saja yang saya punya minggu ini?",
  "marketplace.plugin.calendly.prompt.availability":
    "Kapan saya punya waktu luang untuk rapat 30 menit pada hari Kamis?",
  "marketplace.plugin.calendly.prompt.link": "Berikan tautan pemesanan untuk jenis acara panggilan perkenalan saya.",
  "marketplace.plugin.cartesia.tagline": "Ucapan dan suara",
  "marketplace.plugin.cartesia.description":
    "Cartesia memungkinkan agen mengubah teks menjadi ucapan, mentranskripsi audio, serta melihat daftar, mengkloning, dan melokalkan suara. Setiap pengguna masuk ke akun Cartesia sendiri melalui browser, dan setiap pembuatan menggunakan kredit akun tersebut.",
  "marketplace.plugin.cartesia.app":
    "Teks ke ucapan, transkripsi, dan pengelolaan suara melalui server MCP Cartesia dengan proses masuk di browser.",
  "marketplace.plugin.cartesia.prompt.speech":
    "Bacakan paragraf ini dengan suara Cartesia yang hangat dan berikan audionya.",
  "marketplace.plugin.cartesia.prompt.voices": "Tampilkan daftar suara Cartesia yang berbicara bahasa Jerman.",
  "marketplace.plugin.cartesia.prompt.transcribe": "Transkripsikan file audio ini.",
  "marketplace.plugin.circleback.tagline": "Catatan dan transkrip rapat",
  "marketplace.plugin.circleback.description":
    "Circleback memungkinkan agen mencari rapat, membaca catatan, transkrip, dan tindak lanjut, serta melihat informasi orang dan perusahaan di dalamnya. Setiap pengguna masuk ke akun Circleback sendiri melalui browser.",
  "marketplace.plugin.circleback.app":
    "Rapat, catatan, transkrip, dan tindak lanjut melalui server MCP Circleback dengan proses masuk di browser.",
  "marketplace.plugin.circleback.prompt.lastMeeting":
    "Ringkas rapat terakhir saya dengan Acme beserta tindak lanjutnya.",
  "marketplace.plugin.circleback.prompt.mentions": "Cari bagian yang membahas harga di transkrip rapat bulan ini.",
  "marketplace.plugin.circleback.prompt.openItems": "Tindak lanjut mana yang ditugaskan kepada saya dan belum selesai?",
  "marketplace.plugin.clarify.tagline": "Data dan sinyal industri",
  "marketplace.plugin.clarify.description":
    "Clarify memungkinkan agen membaca sinyal, deret waktu, dan peristiwa dari data industri organisasi Clarify yang sedang digunakan. Setiap pengguna masuk ke akun Clarify sendiri melalui browser.",
  "marketplace.plugin.clarify.app":
    "Sinyal industri, deret waktu, dan peristiwa melalui server MCP Clarify dengan proses masuk di browser.",
  "marketplace.plugin.clarify.prompt.trend": "Bagaimana perubahan sinyal suhu di lokasi ini selama 24 jam terakhir?",
  "marketplace.plugin.clarify.prompt.anomalies": "Sinyal mana yang keluar dari rentang normalnya minggu ini?",
  "marketplace.plugin.clarify.prompt.find": "Cari sinyal yang mengukur tekanan pompa.",
  "marketplace.plugin.clerk.tagline": "Autentikasi dan pengguna",
  "marketplace.plugin.clerk.description":
    "Clerk memungkinkan agen membuat dan mengatur aplikasi Clerk, melihat pengaturan autentikasi, mengelola pengguna, serta memeriksa catatan DNS instans produksi. Setiap pengguna masuk ke akun Clerk sendiri melalui browser.",
  "marketplace.plugin.clerk.app":
    "Aplikasi, pengaturan autentikasi, dan pengguna melalui server MCP Clerk dengan proses masuk di browser.",
  "marketplace.plugin.clerk.prompt.apps": "Tampilkan daftar aplikasi Clerk saya beserta instansnya.",
  "marketplace.plugin.clerk.prompt.signups": "Siapa saja yang mendaftar ke instans pengembangan saya minggu ini?",
  "marketplace.plugin.clerk.prompt.dns": "Catatan DNS apa saja yang masih dibutuhkan instans produksi saya?",
  "marketplace.plugin.clickhouse.tagline": "Kueri ClickHouse Cloud hanya baca",
  "marketplace.plugin.clickhouse.description":
    "ClickHouse Cloud memungkinkan agen menampilkan daftar layanan, basis data, dan tabel, menjalankan kueri SELECT yang hanya membaca, serta membaca cadangan, ClickPipes, dan biaya. Setiap pengguna masuk ke akun ClickHouse Cloud sendiri melalui browser, dan server MCP jarak jauh harus diaktifkan untuk setiap layanan.",
  "marketplace.plugin.clickhouse.app":
    "Layanan, skema, kueri hanya baca, dan biaya melalui server MCP ClickHouse Cloud dengan proses masuk di browser.",
  "marketplace.plugin.clickhouse.prompt.tables":
    "Tabel apa saja yang ada di basis data analytics pada layanan produksi saya?",
  "marketplace.plugin.clickhouse.prompt.query": "Berapa banyak peristiwa per hari yang kita simpan minggu lalu?",
  "marketplace.plugin.clickhouse.prompt.cost": "Berapa biaya organisasi ClickHouse Cloud saya bulan lalu?",
  "marketplace.plugin.close.tagline": "CRM penjualan",
  "marketplace.plugin.close.description":
    "Close memungkinkan agen mencari prospek, kontak, dan peluang, membaca riwayat aktivitas, serta mencatat catatan dan tugas. Setiap pengguna masuk ke akun Close sendiri melalui browser, dan pengguna memilih cakupan akses saat masuk.",
  "marketplace.plugin.close.app":
    "Prospek, kontak, peluang, dan aktivitas melalui server MCP Close dengan proses masuk di browser.",
  "marketplace.plugin.close.prompt.stale": "Peluang terbuka mana yang tidak ada aktivitas selama dua minggu terakhir?",
  "marketplace.plugin.close.prompt.lead": "Ringkas riwayat prospek Acme.",
  "marketplace.plugin.close.prompt.note": "Tambahkan catatan pada prospek ini berisi poin dari panggilan hari ini.",
  "marketplace.plugin.cloudinary.tagline": "Aset gambar dan video",
  "marketplace.plugin.cloudinary.description":
    "Cloudinary memungkinkan agen mencari, mengunggah, memberi tag, dan menata gambar, video, dan file, serta membuat URL transformasi. Setiap pengguna masuk ke akun Cloudinary sendiri melalui browser.",
  "marketplace.plugin.cloudinary.app":
    "Pencarian, pengunggahan, pemberian tag, dan folder aset melalui server MCP Cloudinary dengan proses masuk di browser.",
  "marketplace.plugin.cloudinary.prompt.find": "Cari gambar produk dengan tag summer di akun Cloudinary saya.",
  "marketplace.plugin.cloudinary.prompt.upload": "Unggah gambar ini ke folder marketing.",
  "marketplace.plugin.cloudinary.prompt.resize":
    "Berikan URL gambar ini yang diubah ukurannya menjadi lebar 800 piksel.",
  "marketplace.plugin.coda.tagline": "Dokumen, halaman, dan tabel",
  "marketplace.plugin.coda.description":
    "Coda memungkinkan agen membaca dan menulis dokumen, halaman, dan tabel di ruang kerja akun yang sedang digunakan. Setiap pengguna masuk ke akun Coda sendiri melalui browser.",
  "marketplace.plugin.coda.app": "Dokumen, halaman, dan tabel melalui server MCP Coda dengan proses masuk di browser.",
  "marketplace.plugin.coda.prompt.summary": "Ringkas dokumen rencana proyek di Coda.",
  "marketplace.plugin.coda.prompt.table": "Baris mana di tabel pelacak peluncuran yang masih terbuka?",
  "marketplace.plugin.coda.prompt.page": "Buat draf halaman baru di dokumen ini berisi catatan dari rapat hari ini.",
  "marketplace.plugin.coingecko.tagline": "Data pasar kripto",
  "marketplace.plugin.coingecko.description":
    "CoinGecko memungkinkan agen membaca harga kripto terkini dan historis, kapitalisasi pasar, volume perdagangan, dan data token dari CoinGecko API. Server publik ini tidak memerlukan akun atau kunci.",
  "marketplace.plugin.coingecko.app": "Harga kripto dan data pasar melalui server MCP CoinGecko tanpa perlu masuk.",
  "marketplace.plugin.coingecko.prompt.price": "Berapa harga Bitcoin dan Ethereum saat ini dalam EUR?",
  "marketplace.plugin.coingecko.prompt.topMovers":
    "Dari 100 koin teratas, mana yang harganya paling banyak bergerak dalam 24 jam terakhir?",
  "marketplace.plugin.coingecko.prompt.history": "Tampilkan harga penutupan harian Solana selama 30 hari terakhir.",
  "marketplace.plugin.coinmarketcap.tagline": "Data dan berita pasar kripto",
  "marketplace.plugin.coinmarketcap.description":
    "CoinMarketCap memungkinkan agen membaca harga kripto, data pasar, indikator teknikal, metrik on-chain, sentimen pasar, dan berita kripto dari CoinMarketCap. Setiap pengguna masuk ke akun CoinMarketCap sendiri melalui browser, atau terhubung dengan kunci API. Akun gratis sudah termasuk kredit bulanan. Alat hanya membaca data: alat tidak dapat berdagang atau memindahkan dana.",
  "marketplace.plugin.coinmarketcap.app":
    "Harga kripto, data pasar, indikator, dan berita melalui server MCP CoinMarketCap dengan proses masuk di browser atau kunci API.",
  "marketplace.plugin.coinmarketcap.prompt.price":
    "Berapa harga Bitcoin dan Ethereum saat ini, dan bagaimana perubahannya dalam 7 hari terakhir?",
  "marketplace.plugin.coinmarketcap.prompt.market":
    "Berikan gambaran umum pasar: total kapitalisasi pasar, dominasi Bitcoin, dan indeks Fear and Greed.",
  "marketplace.plugin.coinmarketcap.prompt.rsi":
    "Tampilkan RSI 14 hari dan MACD untuk Solana, lalu jelaskan apa artinya.",
  "marketplace.plugin.convex.tagline": "Panduan penyiapan aplikasi Convex",
  "marketplace.plugin.convex.description":
    "Convex memberi agen panduan langkah demi langkah Convex untuk memulai aplikasi baru atau menambahkan Convex ke proyek yang sudah ada, serta panduan tentang indeks, paginasi, dan penskalaan. Alat panduan ini tidak memerlukan akun atau kunci.",
  "marketplace.plugin.convex.app":
    "Panduan penyiapan dan penskalaan aplikasi Convex melalui server MCP Convex tanpa perlu masuk.",
  "marketplace.plugin.convex.prompt.newApp":
    "Mulai aplikasi Convex baru untuk daftar tugas bersama dengan fitur masuk akun.",
  "marketplace.plugin.convex.prompt.addConvex": "Tambahkan Convex sebagai backend proyek React yang sudah ada ini.",
  "marketplace.plugin.convex.prompt.scaling":
    "Bagaimana sebaiknya saya mengindeks dan membagi halaman tabel pesan yang tumbuh hingga jutaan baris?",
  "marketplace.plugin.craft.tagline": "Catatan, dokumen, dan tugas",
  "marketplace.plugin.craft.description":
    "Craft memungkinkan agen membaca, mencari, dan memperbarui dokumen dan tugas di space Craft yang disetujui pengguna. Setiap pengguna masuk ke akun Craft sendiri melalui browser.",
  "marketplace.plugin.craft.app":
    "Dokumen, pencarian, dan tugas melalui server MCP Craft dengan proses masuk di browser.",
  "marketplace.plugin.craft.prompt.search": "Cari catatan Craft saya tentang peta jalan Q3.",
  "marketplace.plugin.craft.prompt.summary": "Ringkas catatan harian minggu ini.",
  "marketplace.plugin.craft.prompt.tasks": "Tambahkan tindak lanjut ini sebagai tugas di Craft.",
  "marketplace.plugin.crustdata.tagline": "Data perusahaan dan orang",
  "marketplace.plugin.crustdata.description":
    "Crustdata memungkinkan agen mencari dan melengkapi data perusahaan dan orang, mencari lowongan kerja, serta memantau postingan sosial. Setiap pengguna masuk ke akun Crustdata sendiri melalui browser, dan setiap permintaan menggunakan kredit akun tersebut.",
  "marketplace.plugin.crustdata.app":
    "Pencarian perusahaan dan orang, pelengkapan data, lowongan, dan postingan melalui server MCP Crustdata dengan proses masuk di browser.",
  "marketplace.plugin.crustdata.prompt.companies":
    "Cari perusahaan fintech Seri A di Berlin dengan 50 hingga 200 karyawan.",
  "marketplace.plugin.crustdata.prompt.profile":
    "Berikan profil perusahaan ini: jumlah karyawan, pendanaan, dan rekrutan terbaru.",
  "marketplace.plugin.crustdata.prompt.jobs": "Posisi teknik apa saja yang sedang dibuka perusahaan ini?",
  "marketplace.plugin.customerio.tagline": "Data pesan pelanggan",
  "marketplace.plugin.customerio.description":
    "Customer.io memungkinkan agen membaca data orang, segmen, kampanye, siaran, dan metrik pesan di ruang kerja yang dipilih pengguna. Setiap pengguna masuk ke akun Customer.io sendiri melalui browser, dan admin harus mengaktifkan MCP untuk akun tersebut terlebih dahulu. Untuk akun di wilayah UE, gunakan aplikasi Customer.io EU.",
  "marketplace.plugin.customerio.app":
    "Orang, segmen, kampanye, dan metrik pesan melalui server MCP Customer.io dengan proses masuk di browser.",
  "marketplace.plugin.customerio.prompt.campaigns": "Bagaimana kinerja kampanye Customer.io aktif saya bulan lalu?",
  "marketplace.plugin.customerio.prompt.segment": "Berapa banyak orang di segmen pengguna uji coba?",
  "marketplace.plugin.customerio.prompt.person": "Tampilkan profil dan pesan terbaru pelanggan ini.",
  "marketplace.plugin.dart.tagline": "Tugas dan dokumen proyek",
  "marketplace.plugin.dart.description":
    "Dart memungkinkan agen membaca, membuat, dan memperbarui tugas, proyek, dan dokumen di ruang kerja akun yang sedang digunakan. Setiap pengguna masuk ke akun Dart sendiri melalui browser.",
  "marketplace.plugin.dart.app": "Tugas, proyek, dan dokumen melalui server MCP Dart dengan proses masuk di browser.",
  "marketplace.plugin.dart.prompt.mine": "Tugas Dart mana yang ditugaskan kepada saya minggu ini?",
  "marketplace.plugin.dart.prompt.create": "Buat tugas Dart untuk setiap langkah rencana ini.",
  "marketplace.plugin.dart.prompt.doc": "Ringkas dokumen ringkasan proyek di Dart.",
  "marketplace.plugin.datadog.tagline": "Pemantauan, log, dan trace",
  "marketplace.plugin.datadog.description":
    "Datadog memungkinkan agen mencari log, metrik, trace, monitor, dasbor, dan insiden di organisasi akun yang sedang digunakan. Setiap pengguna masuk ke akun Datadog sendiri di situs US1 melalui browser.",
  "marketplace.plugin.datadog.app":
    "Log, metrik, trace, monitor, dan insiden melalui server MCP Datadog dengan proses masuk di browser.",
  "marketplace.plugin.datadog.prompt.errors":
    "Layanan mana yang paling banyak mengalami error dalam satu jam terakhir?",
  "marketplace.plugin.datadog.prompt.monitor": "Mengapa monitor latensi checkout memunculkan peringatan?",
  "marketplace.plugin.datadog.prompt.incident": "Ringkas insiden yang masih terbuka beserta statusnya.",
  "marketplace.plugin.datadogEu.tagline": "Pemantauan, log, dan trace",
  "marketplace.plugin.datadogEu.description":
    "Datadog EU memungkinkan agen mencari log, metrik, trace, monitor, dasbor, dan insiden di organisasi akun yang sedang digunakan. Setiap pengguna masuk ke akun Datadog sendiri di situs EU (datadoghq.eu) melalui browser.",
  "marketplace.plugin.datadogEu.app":
    "Log, metrik, trace, monitor, dan insiden melalui server MCP Datadog EU dengan proses masuk di browser.",
  "marketplace.plugin.datadogEu.prompt.errors":
    "Layanan mana yang paling banyak mengalami error dalam satu jam terakhir?",
  "marketplace.plugin.datadogEu.prompt.monitor": "Mengapa monitor latensi checkout memunculkan peringatan?",
  "marketplace.plugin.datadogEu.prompt.incident": "Ringkas insiden yang masih terbuka beserta statusnya.",
  "marketplace.plugin.dataforseo.tagline": "Data SEO dan pencarian",
  "marketplace.plugin.dataforseo.description":
    "DataForSEO memungkinkan agen membaca hasil pencarian, volume kata kunci, backlink, peringkat, dan data on-page. Setiap pengguna masuk ke akun DataForSEO sendiri melalui browser, dan setiap permintaan dibayar dari saldo akun tersebut.",
  "marketplace.plugin.dataforseo.app":
    "Hasil pencarian, kata kunci, backlink, dan peringkat melalui server MCP DataForSEO dengan proses masuk di browser.",
  "marketplace.plugin.dataforseo.prompt.keywords": "Berapa volume pencarian bulanan untuk kata kunci ini di AS?",
  "marketplace.plugin.dataforseo.prompt.serp": "Siapa yang masuk sepuluh besar di Google untuk kueri ini?",
  "marketplace.plugin.dataforseo.prompt.backlinks": "Ringkas profil backlink domain ini.",
  "marketplace.plugin.dealroom.tagline": "Data startup dan investor",
  "marketplace.plugin.dealroom.description":
    "Dealroom memungkinkan agen mencari perusahaan, investor, putaran pendanaan, dan pendiri, serta menganalisis investor dan rekan investor. Setiap pengguna masuk ke akun Dealroom sendiri melalui browser, dan akses MCP memerlukan kursi Dealroom Premium.",
  "marketplace.plugin.dealroom.app":
    "Perusahaan, investor, putaran pendanaan, dan pendiri melalui server MCP Dealroom dengan proses masuk di browser.",
  "marketplace.plugin.dealroom.prompt.rounds":
    "Startup teknologi iklim mana di Eropa yang mendapat pendanaan Seri A kuartal ini?",
  "marketplace.plugin.dealroom.prompt.investor":
    "Perusahaan apa saja yang didanai investor ini dalam dua tahun terakhir?",
  "marketplace.plugin.dealroom.prompt.company": "Berikan profil startup ini: pendanaan, investor, dan jumlah karyawan.",
  "marketplace.plugin.deepledger.tagline": "Pembukuan untuk QuickBooks dan Xero",
  "marketplace.plugin.deepledger.description":
    "DeepLedger memungkinkan agen membaca dan mencatat transaksi, laporan, piutang, dan utang di QuickBooks Online, Xero, dan Bill.com, serta membantu rekonsiliasi dan tutup buku akhir bulan. Setiap pengguna masuk ke akun DeepLedger sendiri melalui browser.",
  "marketplace.plugin.deepledger.app":
    "Pembukuan, laporan, dan tutup buku akhir bulan melalui server MCP DeepLedger dengan proses masuk di browser.",
  "marketplace.plugin.deepledger.prompt.pnl": "Tampilkan laporan laba rugi bulan lalu.",
  "marketplace.plugin.deepledger.prompt.uncategorized": "Transaksi bank mana yang belum dikategorikan?",
  "marketplace.plugin.deepledger.prompt.receivables": "Faktur mana yang sudah lewat jatuh tempo lebih dari 30 hari?",
  "marketplace.plugin.deepwiki.tagline": "Dokumentasi repo GitHub publik",
  "marketplace.plugin.deepwiki.description":
    "DeepWiki memungkinkan agen membaca dokumentasi buatan otomatis untuk repositori GitHub publik dan mengajukan pertanyaan tentang kodenya. Layanan ini tidak memerlukan akun atau kunci.",
  "marketplace.plugin.deepwiki.app":
    "Dokumentasi repositori dan pertanyaan tentang kode melalui server MCP DeepWiki tanpa perlu masuk.",
  "marketplace.plugin.deepwiki.prompt.architecture": "Jelaskan arsitektur repositori facebook/react.",
  "marketplace.plugin.deepwiki.prompt.whereDefined": "Di vercel/next.js, di mana cache router diimplementasikan?",
  "marketplace.plugin.deepwiki.prompt.topics": "Tampilkan daftar topik dokumentasi untuk repositori tokio-rs/tokio.",
  "marketplace.plugin.dida365.tagline": "Tugas dan daftar",
  "marketplace.plugin.dida365.description":
    "DIDA (滴答清单) memungkinkan agen membaca, menambahkan, dan memperbarui tugas dan daftar. Setiap pengguna masuk ke akun DIDA sendiri melalui browser.",
  "marketplace.plugin.dida365.app": "Tugas dan daftar melalui server MCP DIDA dengan proses masuk di browser.",
  "marketplace.plugin.dida365.prompt.today": "Tugas DIDA mana yang jatuh tempo hari ini?",
  "marketplace.plugin.dida365.prompt.capture": "Tambahkan tindak lanjut ini ke Inbox DIDA saya.",
  "marketplace.plugin.dida365.prompt.week": "Tugas DIDA apa saja yang saya selesaikan minggu lalu?",
  "marketplace.plugin.digitalocean.tagline": "Sumber daya dan aplikasi cloud",
  "marketplace.plugin.digitalocean.description":
    "DigitalOcean memungkinkan agen menemukan dan menjalankan alat untuk App Platform, Droplets, basis data, Kubernetes, Spaces, dan jaringan melalui satu alamat router. Setiap pengguna masuk ke akun DigitalOcean sendiri melalui browser.",
  "marketplace.plugin.digitalocean.app":
    "Aplikasi, Droplets, basis data, dan sumber daya cloud lain melalui server MCP DigitalOcean dengan proses masuk di browser.",
  "marketplace.plugin.digitalocean.prompt.droplets": "Tampilkan daftar Droplets saya beserta wilayah dan ukurannya.",
  "marketplace.plugin.digitalocean.prompt.deploy": "Mengapa deployment terakhir aplikasi App Platform saya gagal?",
  "marketplace.plugin.digitalocean.prompt.databases":
    "Basis data terkelola apa saja yang saya miliki, dan paket apa yang dipakai masing-masing?",
  "marketplace.plugin.dropbox.tagline": "File dan folder",
  "marketplace.plugin.dropbox.description":
    "Dropbox memungkinkan agen menampilkan daftar, mencari, membaca, dan mengunggah file dan folder, serta membuat tautan berbagi. Setiap pengguna masuk ke akun Dropbox sendiri melalui browser.",
  "marketplace.plugin.dropbox.app":
    "Pencarian, pembacaan, pengunggahan, dan berbagi file melalui server MCP Dropbox dengan proses masuk di browser.",
  "marketplace.plugin.dropbox.prompt.find": "Cari versi terbaru laporan Q3 di Dropbox saya.",
  "marketplace.plugin.dropbox.prompt.summary": "Ringkas file PDF di folder Contracts saya.",
  "marketplace.plugin.dropbox.prompt.save": "Simpan draf ini ke folder Drafts di Dropbox saya.",
  "marketplace.plugin.eden.tagline": "Konten dan postingan kreator",
  "marketplace.plugin.eden.description":
    "Eden memungkinkan agen meriset postingan sosial, membaca analitik lintas platform, serta membuat draf dan menjadwalkan postingan, yang menunggu persetujuan pengguna. Setiap pengguna masuk ke akun Eden sendiri melalui browser.",
  "marketplace.plugin.eden.app":
    "Riset postingan, analitik, draf, dan penjadwalan melalui server MCP Eden dengan proses masuk di browser.",
  "marketplace.plugin.eden.prompt.trends": "Postingan mana di niche saya yang kinerjanya paling baik minggu ini?",
  "marketplace.plugin.eden.prompt.analytics": "Bagaimana kinerja postingan saya di berbagai platform bulan lalu?",
  "marketplace.plugin.eden.prompt.draft": "Buat draf tiga ide postingan dari artikel ini dan simpan di Eden.",
  "marketplace.plugin.era.tagline": "Keuangan pribadi",
  "marketplace.plugin.era.description":
    "Era memungkinkan agen membaca akun, transaksi, dan wawasan dari rekening bank yang dihubungkan pengguna ke Era. Setiap pengguna masuk ke akun Era sendiri melalui browser.",
  "marketplace.plugin.era.app": "Akun, transaksi, dan wawasan melalui server MCP Era dengan proses masuk di browser.",
  "marketplace.plugin.era.prompt.spending": "Berapa pengeluaran saya untuk restoran bulan lalu?",
  "marketplace.plugin.era.prompt.subscriptions": "Langganan berulang apa saja yang sedang saya bayar?",
  "marketplace.plugin.era.prompt.balances": "Ringkas saldo akun saya.",
  "marketplace.plugin.etoro.tagline": "Portofolio dan data pasar",
  "marketplace.plugin.etoro.description":
    "eToro memungkinkan agen membaca portofolio, posisi, dan data pasar pengguna melalui eToro Public API, serta melihat rute API tersebut. Setiap pengguna masuk ke akun eToro sendiri melalui browser, dan server juga dapat memanggil rute API yang mengubah akun, seperti order.",
  "marketplace.plugin.etoro.app":
    "Portofolio, posisi, dan rute Public API melalui server MCP eToro dengan proses masuk di browser.",
  "marketplace.plugin.etoro.prompt.portfolio": "Ringkas portofolio eToro saya dan pergerakannya hari ini.",
  "marketplace.plugin.etoro.prompt.copied": "Trader mana yang saya salin, dan bagaimana kinerja mereka?",
  "marketplace.plugin.etoro.prompt.routes": "Rute eToro Public API mana yang memberikan data pasar?",
  "marketplace.plugin.evernote.tagline": "Catatan dan buku catatan",
  "marketplace.plugin.evernote.description":
    "Evernote memungkinkan agen membaca, mencari, dan membuat catatan. Setiap pengguna masuk ke akun Evernote sendiri melalui browser.",
  "marketplace.plugin.evernote.app":
    "Pencarian, pembacaan, dan pembuatan catatan melalui server MCP Evernote dengan proses masuk di browser.",
  "marketplace.plugin.evernote.prompt.search": "Cari catatan Evernote saya tentang renovasi dapur.",
  "marketplace.plugin.evernote.prompt.summary": "Ringkas catatan yang saya simpan minggu lalu.",
  "marketplace.plugin.evernote.prompt.create": "Buat catatan Evernote berisi catatan rapat ini.",
  "marketplace.plugin.exa.tagline": "Pencarian web untuk agen",
  "marketplace.plugin.exa.description":
    "Exa memungkinkan agen mencari di web dan membaca halaman sebagai teks bersih. Layanan ini tidak memerlukan akun atau kunci.",
  "marketplace.plugin.exa.app": "Pencarian web dan pembacaan halaman melalui server MCP Exa tanpa perlu masuk.",
  "marketplace.plugin.exa.prompt.findPapers": "Cari makalah terbaru tentang evaluasi retrieval-augmented generation.",
  "marketplace.plugin.exa.prompt.companyResearch": "Cari halaman dokumentasi resmi Stripe Billing API.",
  "marketplace.plugin.exa.prompt.readPage": "Baca postingan blog ini dan buat daftar poin utamanya.",
  "marketplace.plugin.extend.tagline": "Kartu virtual dan pengeluaran",
  "marketplace.plugin.extend.description":
    "Extend memungkinkan agen melihat kartu virtual, transaksi kartu, dan struk di akun Extend yang sedang digunakan. Setiap pengguna masuk ke akun Extend sendiri melalui browser.",
  "marketplace.plugin.extend.app":
    "Pencarian kartu virtual, transaksi, dan struk melalui server MCP Extend dengan proses masuk di browser.",
  "marketplace.plugin.extend.prompt.cardSpend": "Kartu virtual mana yang paling banyak pengeluarannya bulan ini?",
  "marketplace.plugin.extend.prompt.missingReceipts":
    "Tampilkan daftar transaksi minggu lalu yang tidak memiliki struk.",
  "marketplace.plugin.extend.prompt.cardSummary": "Ringkas batas dan sisa saldo kartu virtual saya yang aktif.",
  "marketplace.plugin.fal.tagline": "Model media generatif",
  "marketplace.plugin.fal.description":
    "fal memungkinkan agen mencari model pembuat gambar, video, dan audio serta menjalankannya dengan akun fal yang sedang digunakan. Setiap pengguna masuk ke akun fal sendiri melalui browser.",
  "marketplace.plugin.fal.app":
    "Pencarian model serta pembuatan gambar, video, dan audio melalui server MCP fal dengan proses masuk di browser.",
  "marketplace.plugin.fal.prompt.findModel": "Model fal mana yang bisa mengubah foto produk menjadi video pendek?",
  "marketplace.plugin.fal.prompt.generateImage":
    "Buat gambar persegi mercusuar saat fajar dengan gaya ilustrasi datar.",
  "marketplace.plugin.fal.prompt.modelInputs": "Input dan opsi apa saja yang diterima model gambar FLUX di fal?",
  "marketplace.plugin.fanvue.tagline": "Wawasan akun kreator",
  "marketplace.plugin.fanvue.description":
    "Fanvue memungkinkan agen membaca penghasilan, pelanggan, pesan, dan postingan di akun kreator Fanvue yang sedang digunakan. Setiap pengguna masuk ke akun Fanvue sendiri melalui browser.",
  "marketplace.plugin.fanvue.app":
    "Akses penghasilan, pelanggan, pesan, dan postingan melalui server MCP Fanvue dengan proses masuk di browser.",
  "marketplace.plugin.fanvue.prompt.earnings": "Bagaimana penghasilan saya bulan ini dibandingkan bulan lalu?",
  "marketplace.plugin.fanvue.prompt.unread": "Pesan pelanggan mana yang masih menunggu balasan?",
  "marketplace.plugin.fanvue.prompt.draftPost":
    "Buat draf keterangan untuk postingan yang mengumumkan jadwal mingguan baru saya.",
  "marketplace.plugin.fastmail.tagline": "Email, kalender, dan kontak",
  "marketplace.plugin.fastmail.description":
    "Fastmail memungkinkan agen mencari dan membaca email, memeriksa kalender, dan melihat kontak di akun Fastmail yang sedang digunakan. Setiap pengguna masuk melalui browser dan memilih akses yang akan diberikan, termasuk pengiriman.",
  "marketplace.plugin.fastmail.app":
    "Akses email, kalender, dan kontak melalui server MCP Fastmail dengan proses masuk di browser.",
  "marketplace.plugin.fastmail.prompt.inboxSummary": "Ringkas email hari ini yang belum dibaca di kotak masuk saya.",
  "marketplace.plugin.fastmail.prompt.calendar": "Apa saja acara di kalender saya besok?",
  "marketplace.plugin.fastmail.prompt.draftReply":
    "Buat draf balasan untuk email terbaru dari pemilik rumah sewa saya.",
  "marketplace.plugin.fathom.tagline": "Catatan dan transkrip rapat",
  "marketplace.plugin.fathom.description":
    "Fathom memungkinkan agen menelusuri rapat yang direkam serta membaca ringkasan, transkrip, dan butir tindakannya di akun Fathom yang sedang digunakan. Setiap pengguna masuk ke akun Fathom sendiri melalui browser.",
  "marketplace.plugin.fathom.app":
    "Pencarian rapat, ringkasan, transkrip, dan butir tindakan melalui server MCP Fathom dengan proses masuk di browser.",
  "marketplace.plugin.fathom.prompt.lastCall":
    "Rangkum panggilan pelanggan terakhir saya dan buat daftar butir tindakannya.",
  "marketplace.plugin.fathom.prompt.searchMeetings": "Cari rapat bulan ini yang membahas soal harga.",
  "marketplace.plugin.fathom.prompt.followUp": "Buat draf email tindak lanjut dari rapat kemarin dengan tim desain.",
  "marketplace.plugin.feishu.tagline": "Dokumen, pesan, dan grup",
  "marketplace.plugin.feishu.description":
    "Feishu memungkinkan agen membaca dan mengedit dokumen cloud serta membaca pesan dan grup di akun Feishu yang sedang digunakan. Setiap pengguna masuk ke akun Feishu sendiri melalui browser.",
  "marketplace.plugin.feishu.app":
    "Akses dokumen cloud, pesan, dan grup melalui server MCP Feishu dengan proses masuk di browser.",
  "marketplace.plugin.feishu.prompt.docSummary": "Rangkum dokumen Feishu tentang rencana peluncuran Q3.",
  "marketplace.plugin.feishu.prompt.groupCatchup": "Apa yang dibahas grup proyek hari ini?",
  "marketplace.plugin.feishu.prompt.draftDoc": "Buat draf dokumen Feishu berisi agenda rapat tim minggu depan.",
  "marketplace.plugin.fellow.tagline": "Catatan rapat dan tindakan",
  "marketplace.plugin.fellow.description":
    "Fellow memungkinkan agen menelusuri rapat serta membaca ringkasan, transkrip, dan butir tindakannya di ruang kerja Fellow yang sedang digunakan. Admin ruang kerja harus mengaktifkan server MCP, dan setiap pengguna masuk melalui browser.",
  "marketplace.plugin.fellow.app":
    "Ringkasan rapat, transkrip, dan butir tindakan melalui server MCP Fellow dengan proses masuk di browser.",
  "marketplace.plugin.fellow.prompt.openActions": "Butir tindakan mana dari rapat saya minggu ini yang belum selesai?",
  "marketplace.plugin.fellow.prompt.meetingSummary": "Rangkum rapat tinjauan produk terakhir.",
  "marketplace.plugin.fellow.prompt.prep":
    "Siapkan poin pembicaraan untuk rapat empat mata saya berikutnya berdasarkan rapat-rapat sebelumnya.",
  "marketplace.plugin.fireflies.tagline": "Transkrip dan pencarian rapat",
  "marketplace.plugin.fireflies.description":
    "Fireflies.ai memungkinkan agen menelusuri transkrip rapat serta membaca ringkasan dan butir tindakan di akun Fireflies yang sedang digunakan. Setiap pengguna masuk ke akun Fireflies sendiri melalui browser.",
  "marketplace.plugin.fireflies.app":
    "Pencarian transkrip, ringkasan, dan butir tindakan melalui server MCP Fireflies.ai dengan proses masuk di browser.",
  "marketplace.plugin.fireflies.prompt.recentMeetings":
    "Buat daftar rapat saya minggu ini dengan ringkasan satu baris untuk masing-masing.",
  "marketplace.plugin.fireflies.prompt.searchTopic":
    "Cari apa yang dikatakan tentang tanggal perpanjangan dalam panggilan saya dengan Acme.",
  "marketplace.plugin.fireflies.prompt.actionItems":
    "Kumpulkan butir tindakan yang ditugaskan kepada saya dalam rapat kemarin.",
  "marketplace.plugin.floot.tagline": "Membuat dan mengedit aplikasi web",
  "marketplace.plugin.floot.description":
    "Floot memungkinkan agen membuat, mengedit, menjalankan, dan memublikasikan aplikasi Floot di akun Floot yang sedang digunakan. Setiap pengguna masuk ke akun Floot sendiri melalui browser.",
  "marketplace.plugin.floot.app":
    "Pembuatan, pengeditan, eksekusi, dan penerbitan aplikasi melalui server MCP Floot dengan proses masuk di browser.",
  "marketplace.plugin.floot.prompt.newApp": "Buat aplikasi Floot yang melacak target mingguan tim saya.",
  "marketplace.plugin.floot.prompt.listApps":
    "Buat daftar aplikasi Floot saya beserta kapan masing-masing terakhir diubah.",
  "marketplace.plugin.floot.prompt.editApp": "Tambahkan tombol mode gelap ke aplikasi pelacak kebiasaan saya.",
  "marketplace.plugin.folk.tagline": "CRM hubungan",
  "marketplace.plugin.folk.description":
    "folk memungkinkan agen menelusuri dan memperbarui orang, perusahaan, catatan, dan kesepakatan di ruang kerja folk yang sedang digunakan. Setiap pengguna masuk ke akun folk sendiri melalui browser.",
  "marketplace.plugin.folk.app":
    "Akses orang, perusahaan, catatan, dan kesepakatan melalui server MCP folk dengan proses masuk di browser.",
  "marketplace.plugin.folk.prompt.findContact":
    "Cari orang-orang di Acme di ruang kerja folk saya dan kapan terakhir kali saya berbicara dengan mereka.",
  "marketplace.plugin.folk.prompt.addNote":
    "Tambahkan catatan tentang panggilan perkenalan hari ini ke profil folk Jane Doe.",
  "marketplace.plugin.folk.prompt.staleDeals": "Kesepakatan mana yang tidak ada aktivitas selama lebih dari 30 hari?",
  "marketplace.plugin.freee.tagline": "Akuntansi, SDM, dan faktur",
  "marketplace.plugin.freee.description":
    "freee memungkinkan agen membaca dan memperbarui data akuntansi, faktur, SDM dan penggajian, serta pencatatan waktu di akun freee yang sedang digunakan. Setiap pengguna masuk ke akun freee sendiri melalui browser.",
  "marketplace.plugin.freee.app":
    "Akses akuntansi, faktur, SDM, dan pencatatan waktu melalui server MCP freee dengan proses masuk di browser.",
  "marketplace.plugin.freee.prompt.monthlyPl": "Rangkum pemasukan dan pengeluaran bulan ini di akuntansi freee.",
  "marketplace.plugin.freee.prompt.unpaidInvoices": "Buat daftar faktur yang sudah lewat jatuh tempo.",
  "marketplace.plugin.freee.prompt.draftInvoice": "Buat draf faktur untuk 10 jam konsultasi kepada Example Co.",
  "marketplace.plugin.futu.tagline": "Data pasar dan portofolio",
  "marketplace.plugin.futu.description":
    "Futu memungkinkan agen membaca kuotasi saham, data pasar, dan posisi portofolio di akun Futu yang sedang digunakan. Setiap pengguna masuk ke akun Futu sendiri melalui browser.",
  "marketplace.plugin.futu.app":
    "Akses kuotasi, data pasar, dan portofolio melalui server MCP Futu dengan proses masuk di browser.",
  "marketplace.plugin.futu.prompt.quote": "Berapa harga terbaru dan rentang harian Tencent (00700)?",
  "marketplace.plugin.futu.prompt.positions": "Rangkum posisi saya saat ini beserta untung dan ruginya.",
  "marketplace.plugin.futu.prompt.watchlist": "Bandingkan kinerja 30 hari saham-saham di daftar pantauan saya.",
  "marketplace.plugin.gitbook.tagline": "Ruang dokumentasi",
  "marketplace.plugin.gitbook.description":
    "GitBook memungkinkan agen menelusuri dan membaca halaman di ruang dokumentasi organisasi GitBook yang sedang digunakan. Setiap pengguna masuk ke akun GitBook sendiri melalui browser.",
  "marketplace.plugin.gitbook.app":
    "Pencarian dokumentasi dan akses halaman melalui server MCP GitBook dengan proses masuk di browser.",
  "marketplace.plugin.gitbook.prompt.searchDocs": "Cari di dokumentasi GitBook kami cara merotasi kunci API.",
  "marketplace.plugin.gitbook.prompt.outdated": "Halaman mana di ruang referensi API yang menyebut endpoint v1 lama?",
  "marketplace.plugin.gitbook.prompt.draftPage":
    "Buat draf halaman panduan memulai berdasarkan dokumentasi instalasi yang ada.",
  "marketplace.plugin.godaddy.tagline": "Pencarian nama domain",
  "marketplace.plugin.godaddy.description":
    "GoDaddy memungkinkan agen memeriksa ketersediaan nama domain dan menyarankan nama dari kata kunci atau deskripsi bisnis. Tidak memerlukan akun dan kunci. Aplikasi ini tidak dapat membuka domain, kotak surat, atau toko GoDaddy milik Anda: GoDaddy hanya mengizinkan beberapa aplikasi untuk masuk, dan OpenBot belum termasuk di antaranya.",
  "marketplace.plugin.godaddy.app":
    "Pemeriksaan ketersediaan domain dan saran nama, tanpa proses masuk. Aplikasi ini tidak dapat membuka akun GoDaddy Anda.",
  "marketplace.plugin.godaddy.prompt.availability":
    "Apakah northwind-bakery.com tersedia? Periksa juga nama .com, .co, dan .shop.",
  "marketplace.plugin.godaddy.prompt.suggest":
    "Sarankan sepuluh nama domain pendek untuk usaha perawatan anjing keliling.",
  "marketplace.plugin.godaddy.prompt.compare":
    "Mana dari lima nama ini yang masih tersedia: brightdesk, deskly, workbay, tasknest, plannr?",
  "marketplace.plugin.gojiberry.tagline": "Sinyal prospek B2B",
  "marketplace.plugin.gojiberry.description":
    "Gojiberry memungkinkan agen membaca sinyal prospek B2B, data prospek yang diperkaya, dan hasil kampanye di akun Gojiberry yang sedang digunakan. Setiap pengguna masuk ke akun Gojiberry sendiri melalui browser.",
  "marketplace.plugin.gojiberry.app":
    "Akses sinyal prospek, pengayaan data, dan kampanye melalui server MCP Gojiberry dengan proses masuk di browser.",
  "marketplace.plugin.gojiberry.prompt.newLeads": "Prospek mana yang menunjukkan sinyal pembelian minggu ini?",
  "marketplace.plugin.gojiberry.prompt.leadProfile": "Rangkum apa yang diketahui Gojiberry tentang prospek dari Acme.",
  "marketplace.plugin.gojiberry.prompt.campaignResults": "Bagaimana hasil balasan kampanye aktif saya?",
  "marketplace.plugin.grafana.tagline": "Dasbor, metrik, dan log",
  "marketplace.plugin.grafana.description":
    "Grafana Cloud memungkinkan agen menelusuri dasbor, membuat kueri metrik dan log, serta membaca peringatan dan insiden di stack Grafana Cloud yang sedang digunakan. Pengguna memerlukan peran Cloud MCP User dan masuk melalui browser.",
  "marketplace.plugin.grafana.app":
    "Akses dasbor, metrik, log, dan peringatan melalui server MCP Grafana Labs dengan proses masuk di browser.",
  "marketplace.plugin.grafana.prompt.firingAlerts": "Peringatan mana yang sedang aktif sekarang dan sejak kapan?",
  "marketplace.plugin.grafana.prompt.errorLogs": "Tampilkan log kesalahan layanan checkout dari satu jam terakhir.",
  "marketplace.plugin.grafana.prompt.findDashboard": "Cari dasbor latensi API dan rangkum 24 jam terakhir.",
  "marketplace.plugin.granola.tagline": "Pencarian catatan rapat",
  "marketplace.plugin.granola.description":
    "Granola memungkinkan agen menelusuri dan membaca catatan serta transkrip rapat di akun Granola yang sedang digunakan. Setiap pengguna masuk ke akun Granola sendiri melalui browser.",
  "marketplace.plugin.granola.app":
    "Pencarian catatan dan transkrip rapat melalui server MCP Granola dengan proses masuk di browser.",
  "marketplace.plugin.granola.prompt.weekRecap": "Rekap rapat saya minggu ini dan keputusan yang kami ambil.",
  "marketplace.plugin.granola.prompt.findNote":
    "Cari catatan saya dari panggilan saat kami membahas rencana perekrutan.",
  "marketplace.plugin.granola.prompt.followUp": "Buat draf email tindak lanjut dari catatan rapat terakhir saya.",
  "marketplace.plugin.greenhouse.tagline": "Rekrutmen dan kandidat",
  "marketplace.plugin.greenhouse.description":
    "Greenhouse memungkinkan agen membaca lowongan, kandidat, lamaran, dan umpan balik wawancara di akun Greenhouse yang sedang digunakan. Setiap pengguna masuk ke akun Greenhouse sendiri melalui browser.",
  "marketplace.plugin.greenhouse.app":
    "Akses lowongan, kandidat, lamaran, dan umpan balik melalui server MCP Greenhouse dengan proses masuk di browser.",
  "marketplace.plugin.greenhouse.prompt.openJobs":
    "Buat daftar lowongan saya yang terbuka dan jumlah kandidat aktif di masing-masing.",
  "marketplace.plugin.greenhouse.prompt.candidateSummary":
    "Rangkum umpan balik wawancara untuk kandidat backend engineer terbaru.",
  "marketplace.plugin.greenhouse.prompt.stuck":
    "Lamaran mana yang sudah berada di tahap yang sama selama lebih dari dua minggu?",
  "marketplace.plugin.guru.tagline": "Pencarian pengetahuan perusahaan",
  "marketplace.plugin.guru.description":
    "Guru memungkinkan agen menelusuri pengetahuan perusahaan yang terverifikasi, menjawab pertanyaan berdasarkan pengetahuan itu, dan membuat draf kartu baru di ruang kerja Guru yang sedang digunakan. Setiap pengguna masuk ke akun Guru sendiri melalui browser.",
  "marketplace.plugin.guru.app":
    "Pencarian pengetahuan, jawaban, dan draf kartu melalui server MCP Guru dengan proses masuk di browser.",
  "marketplace.plugin.guru.prompt.policy": "Apa kebijakan biaya perjalanan kita menurut Guru?",
  "marketplace.plugin.guru.prompt.onboarding":
    "Cari kartu Guru yang harus dibaca pertama kali oleh agen dukungan baru.",
  "marketplace.plugin.guru.prompt.draftCard":
    "Buat draf kartu Guru yang menjelaskan cara mengatur ulang kata sandi pelanggan.",
  "marketplace.plugin.harmonic.tagline": "Data perusahaan dan investor",
  "marketplace.plugin.harmonic.description":
    "Harmonic memungkinkan agen menelusuri perusahaan, orang, dan investor serta membaca data pendanaan dan jumlah karyawannya dengan akun Harmonic yang sedang digunakan. Setiap pengguna masuk ke akun Harmonic sendiri melalui browser.",
  "marketplace.plugin.harmonic.app":
    "Pencarian perusahaan, orang, dan investor melalui server MCP Harmonic dengan proses masuk di browser.",
  "marketplace.plugin.harmonic.prompt.findStartups":
    "Cari startup iklim tahap seed di Eropa yang mendapat pendanaan dalam enam bulan terakhir.",
  "marketplace.plugin.harmonic.prompt.companyProfile":
    "Rangkum riwayat pendanaan dan pertumbuhan jumlah karyawan Acme Robotics.",
  "marketplace.plugin.harmonic.prompt.founders": "Siapa pendiri Acme Robotics dan di mana mereka bekerja sebelumnya?",
  "marketplace.plugin.helium10.tagline": "Riset penjual Amazon",
  "marketplace.plugin.helium10.description":
    "Helium 10 memungkinkan agen meriset produk dan kata kunci Amazon serta membaca data penjual dengan akun Helium 10 yang sedang digunakan. Setiap pengguna masuk ke akun Helium 10 sendiri melalui browser.",
  "marketplace.plugin.helium10.app":
    "Akses data produk, kata kunci, dan penjual melalui server MCP Helium 10 dengan proses masuk di browser.",
  "marketplace.plugin.helium10.prompt.keywords":
    "Cari kata kunci bervolume tinggi untuk botol air baja tahan karat di Amazon US.",
  "marketplace.plugin.helium10.prompt.productResearch":
    "Bandingkan 10 listing teratas untuk matras yoga berdasarkan penjualan dan ulasan.",
  "marketplace.plugin.helium10.prompt.listingDraft":
    "Buat draf judul produk dan lima poin utama untuk talenan bambu saya.",
  "marketplace.plugin.helpscout.tagline": "Percakapan dukungan dan laporan",
  "marketplace.plugin.helpscout.description":
    "Help Scout memungkinkan agen menelusuri percakapan dukungan, mengambil laporan, dan mencari artikel Docs di akun Help Scout yang sedang digunakan. Aksesnya hanya baca, dan setiap pengguna masuk melalui browser.",
  "marketplace.plugin.helpscout.app":
    "Pencarian percakapan, laporan, dan pencarian Docs melalui server MCP Help Scout dengan proses masuk di browser.",
  "marketplace.plugin.helpscout.prompt.topIssues": "Apa masalah pelanggan yang paling sering muncul minggu ini?",
  "marketplace.plugin.helpscout.prompt.report": "Ambil laporan waktu respons bulan lalu.",
  "marketplace.plugin.helpscout.prompt.findConversation":
    "Cari percakapan saat pelanggan menanyakan pengembalian dana untuk paket tahunan.",
  "marketplace.plugin.hevy.tagline": "Log latihan",
  "marketplace.plugin.hevy.description":
    "Hevy memungkinkan agen membaca latihan, rutinitas, riwayat gerakan, dan ukuran tubuh Anda. Agen juga dapat mencatat atau mengubah latihan, rutinitas, dan ukuran, serta menambahkan gerakan khusus dan folder rutinitas. Server MCP komunitas berjalan di komputer yang menjalankan OpenBot, dengan kunci API akun Hevy Anda. Kunci API memerlukan Hevy Pro. Agen tidak dapat menghapus data di Hevy.",
  "marketplace.plugin.hevy.app":
    "Latihan, rutinitas, riwayat gerakan, dan ukuran tubuh melalui server MCP lokal dengan kunci API Hevy Anda.",
  "marketplace.plugin.hevy.prompt.week": "Rangkum latihan saya selama seminggu terakhir.",
  "marketplace.plugin.hevy.prompt.progress": "Bagaimana perubahan bench press saya selama tiga bulan terakhir?",
  "marketplace.plugin.hevy.prompt.routine": "Buat rutinitas push, pull, dan kaki tiga hari di Hevy.",
  "marketplace.plugin.hex.tagline": "Proyek data dan analisis",
  "marketplace.plugin.hex.description":
    "Hex memungkinkan agen menelusuri proyek, membaca hasilnya, dan mengajukan pertanyaan data di ruang kerja Hex yang sedang digunakan. Hex memerlukan paket Team atau Enterprise, dan setiap pengguna masuk melalui browser.",
  "marketplace.plugin.hex.app":
    "Pencarian proyek, hasil, dan pertanyaan data melalui server MCP Hex dengan proses masuk di browser.",
  "marketplace.plugin.hex.prompt.findProject": "Cari proyek Hex yang melacak pengguna aktif mingguan.",
  "marketplace.plugin.hex.prompt.question": "Bagaimana perubahan pendapatan per wilayah pada kuartal lalu?",
  "marketplace.plugin.hex.prompt.explain":
    "Jelaskan apa yang dihitung proyek analisis churn dan tabel apa saja yang dipakainya.",
  "marketplace.plugin.highlevel.tagline": "Ruang kerja CRM dan pemasaran",
  "marketplace.plugin.highlevel.description":
    "HighLevel memungkinkan agen membaca dan memperbarui kontak, percakapan, peluang, dan kalender di satu sub-akun HighLevel. Setiap pengguna terhubung dengan token Private Integration dan location ID sub-akun mereka sendiri.",
  "marketplace.plugin.highlevel.app":
    "Akses kontak, percakapan, peluang, dan kalender melalui server MCP HighLevel dengan token Private Integration.",
  "marketplace.plugin.highlevel.prompt.newLeads": "Buat daftar kontak yang ditambahkan minggu ini.",
  "marketplace.plugin.highlevel.prompt.pipeline": "Rangkum peluang di pipeline penjualan saya per tahap.",
  "marketplace.plugin.highlevel.prompt.appointments": "Janji temu apa saja yang ada di kalender saya besok?",
  "marketplace.plugin.hospitable.tagline": "Operasional sewa jangka pendek",
  "marketplace.plugin.hospitable.description":
    "Hospitable memungkinkan agen membaca properti, reservasi, kalender, dan transaksi, serta membuat draf balasan pesan tamu di akun tuan rumah yang sedang digunakan. Setiap pengguna masuk ke akun Hospitable sendiri melalui browser.",
  "marketplace.plugin.hospitable.app":
    "Properti, reservasi, kalender, dan pesan tamu melalui server MCP Hospitable dengan proses masuk di browser.",
  "marketplace.plugin.hospitable.prompt.checkIns": "Tamu mana yang check-in minggu ini, dan di properti mana?",
  "marketplace.plugin.hospitable.prompt.guestInbox": "Rangkum pesan tamu yang masih perlu dibalas.",
  "marketplace.plugin.hospitable.prompt.draftReply": "Buat draf balasan untuk pertanyaan tamu terbaru tentang parkir.",
  "marketplace.plugin.hostinger.tagline": "Hosting, domain, dan DNS",
  "marketplace.plugin.hostinger.description":
    "Hostinger memungkinkan agen membaca dan mengelola situs web, domain, catatan DNS, dan instans VPS di akun Hostinger yang sedang digunakan. Setiap pengguna masuk ke akun Hostinger sendiri melalui browser.",
  "marketplace.plugin.hostinger.app":
    "Pengelolaan hosting, domain, DNS, dan VPS melalui server MCP Hostinger dengan proses masuk di browser.",
  "marketplace.plugin.hostinger.prompt.domains":
    "Buat daftar domain saya dan tunjukkan mana yang kedaluwarsa dalam 60 hari ke depan.",
  "marketplace.plugin.hostinger.prompt.dns": "Tampilkan catatan DNS domain utama saya.",
  "marketplace.plugin.hostinger.prompt.vps": "Apa status dan paket setiap instans VPS saya?",
  "marketplace.plugin.hubspot.tagline": "Data CRM, kesepakatan, dan catatan",
  "marketplace.plugin.hubspot.description":
    "HubSpot memungkinkan agen menelusuri dan membaca kontak, perusahaan, kesepakatan, dan tiket, serta membuat atau memperbarui data, asosiasi, catatan, dan tugas. Server lokal milik HubSpot berjalan dengan service key dari akun HubSpot Anda. Cakupan kunci menentukan apa yang dapat dibaca dan diubah agen. Server ini tidak memiliki alat hapus.",
  "marketplace.plugin.hubspot.app":
    "Pencarian CRM, pembaruan data dan asosiasi, catatan, serta tugas melalui server MCP lokal HubSpot dengan service key.",
  "marketplace.plugin.hubspot.prompt.deals": "Rangkum kesepakatan saya yang terbuka per tahap dan nilai.",
  "marketplace.plugin.hubspot.prompt.contact": "Apa yang kita ketahui tentang kontak di perusahaan ini?",
  "marketplace.plugin.hubspot.prompt.note": "Tambahkan catatan tentang panggilan hari ini ke kontak ini di HubSpot.",
  "marketplace.plugin.ibkr.tagline": "Data akun pialang",
  "marketplace.plugin.ibkr.description":
    "IBKR memungkinkan agen membaca posisi, saldo, order, dan data pasar untuk akun Interactive Brokers yang sedang digunakan. Setiap pengguna masuk ke akun Interactive Brokers sendiri melalui browser.",
  "marketplace.plugin.ibkr.app":
    "Posisi, saldo, order, dan data pasar melalui server MCP Interactive Brokers dengan proses masuk di browser.",
  "marketplace.plugin.ibkr.prompt.positions":
    "Rangkum posisi saya saat ini beserta untung dan rugi yang belum direalisasi.",
  "marketplace.plugin.ibkr.prompt.balances": "Berapa saldo kas dan daya beli saya?",
  "marketplace.plugin.ibkr.prompt.quote": "Tampilkan harga terbaru dan rentang harian AAPL.",
  "marketplace.plugin.ifttt.tagline": "Hubungkan aplikasi dan perangkat",
  "marketplace.plugin.ifttt.description":
    "IFTTT memungkinkan agen menjalankan tindakan di layanan dan perangkat yang terhubung ke akun IFTTT yang sedang digunakan, seperti pesan Slack atau lampu pintar, serta membuat applet. Setiap pengguna masuk ke akun IFTTT sendiri melalui browser.",
  "marketplace.plugin.ifttt.app":
    "Tindakan di layanan terhubung dan pembuatan applet melalui server MCP IFTTT dengan proses masuk di browser.",
  "marketplace.plugin.ifttt.prompt.services": "Layanan terhubung saya yang mana yang dapat Anda gunakan melalui IFTTT?",
  "marketplace.plugin.ifttt.prompt.ideas": "Sarankan applet yang menyimpan lampiran email baru ke penyimpanan cloud.",
  "marketplace.plugin.ifttt.prompt.draftApplet":
    "Siapkan applet yang menyalakan lampu teras saya saat matahari terbenam.",
  "marketplace.plugin.incidentio.tagline": "Insiden dan on-call",
  "marketplace.plugin.incidentio.description":
    "incident.io memungkinkan agen membaca insiden, peringatan, jadwal on-call, dan entri katalog, serta memperbarui insiden di organisasi yang sedang digunakan. Admin harus mengaktifkan server MCP di Settings, dan setiap pengguna masuk melalui browser.",
  "marketplace.plugin.incidentio.app":
    "Insiden, peringatan, jadwal on-call, dan katalog melalui server MCP incident.io dengan proses masuk di browser.",
  "marketplace.plugin.incidentio.prompt.openIncidents":
    "Buat daftar insiden yang masih terbuka beserta tingkat keparahannya.",
  "marketplace.plugin.incidentio.prompt.onCall": "Siapa yang sedang on-call untuk tim platform sekarang?",
  "marketplace.plugin.incidentio.prompt.incidentSummary":
    "Buat draf ringkasan insiden database kemarin untuk postmortem.",
  "marketplace.plugin.instantly.tagline": "Kampanye email dingin",
  "marketplace.plugin.instantly.description":
    "Instantly memungkinkan agen membaca kampanye, prospek, dan analitik, serta membuat draf kampanye dan daftar prospek di ruang kerja yang sedang digunakan. Setiap pengguna masuk ke akun Instantly sendiri melalui browser.",
  "marketplace.plugin.instantly.app":
    "Kampanye, prospek, dan analitik melalui server MCP Instantly dengan proses masuk di browser.",
  "marketplace.plugin.instantly.prompt.campaignStats": "Bandingkan tingkat buka dan balasan kampanye aktif saya.",
  "marketplace.plugin.instantly.prompt.leads": "Prospek mana yang membalas minggu ini, dan untuk kampanye apa?",
  "marketplace.plugin.instantly.prompt.draftSequence":
    "Buat draf urutan tindak lanjut tiga langkah untuk daftar prospek SaaS baru, tetapi jangan luncurkan.",
  "marketplace.plugin.intercom.tagline": "Percakapan dukungan pelanggan",
  "marketplace.plugin.intercom.description":
    "Intercom memungkinkan agen menelusuri dan membaca percakapan, tiket, dan kontak di ruang kerja yang sedang digunakan. Setiap pengguna masuk ke akun Intercom sendiri melalui browser; alamat ini untuk ruang kerja yang dihosting di AS.",
  "marketplace.plugin.intercom.app":
    "Pencarian percakapan, tiket, dan kontak melalui server MCP Intercom dengan proses masuk di browser.",
  "marketplace.plugin.intercom.prompt.openConversations": "Rangkum percakapan yang masih terbuka dari 24 jam terakhir.",
  "marketplace.plugin.intercom.prompt.customer": "Tampilkan percakapan dan tiket terbaru untuk email pelanggan ini.",
  "marketplace.plugin.intercom.prompt.themes":
    "Apa topik yang paling sering muncul dalam percakapan dukungan minggu ini?",
  "marketplace.plugin.invideo.tagline": "Pembuatan video AI",
  "marketplace.plugin.invideo.description":
    "invideo memungkinkan agen membuat video dari naskah atau prompt di akun invideo yang sedang digunakan. Setiap pengguna masuk ke akun invideo sendiri melalui browser.",
  "marketplace.plugin.invideo.app":
    "Pembuatan video dari naskah dan prompt melalui server MCP invideo dengan proses masuk di browser.",
  "marketplace.plugin.invideo.prompt.explainer":
    "Buat video penjelasan berdurasi 60 detik tentang cara aplikasi kami menyinkronkan file.",
  "marketplace.plugin.invideo.prompt.script": "Ubah artikel blog ini menjadi video pendek dengan sulih suara.",
  "marketplace.plugin.invideo.prompt.social": "Buat video vertikal 30 detik yang mengumumkan obral musim semi kami.",
  "marketplace.plugin.jobtread.tagline": "Pengelolaan proyek konstruksi",
  "marketplace.plugin.jobtread.description":
    "JobTread memungkinkan agen membaca dan memperbarui proyek, anggaran, log harian, tugas, dan dokumen di organisasi JobTread yang sedang digunakan. Setiap pengguna masuk ke akun JobTread sendiri melalui browser.",
  "marketplace.plugin.jobtread.app":
    "Proyek, anggaran, log harian, dan tugas melalui server MCP JobTread dengan proses masuk di browser.",
  "marketplace.plugin.jobtread.prompt.activeJobs": "Buat daftar proyek aktif saya beserta statusnya saat ini.",
  "marketplace.plugin.jobtread.prompt.budget": "Bandingkan anggaran dan biaya aktual renovasi dapur Smith.",
  "marketplace.plugin.jobtread.prompt.dailyLog":
    "Buat draf log harian hari ini untuk proyek Main Street dari catatan ini.",
  "marketplace.plugin.kajabi.tagline": "Kursus dan bisnis kreator",
  "marketplace.plugin.kajabi.description":
    "Kajabi memungkinkan agen membaca dan mengelola produk, kursus, kontak, dan penawaran di situs Kajabi yang sedang digunakan. Kajabi tidak dapat menerima pembayaran atau mengirim siaran email.",
  "marketplace.plugin.kajabi.app":
    "Produk, kursus, kontak, dan penawaran melalui server MCP Kajabi dengan proses masuk di browser.",
  "marketplace.plugin.kajabi.prompt.products":
    "Buat daftar produk dan kursus saya beserta jumlah anggota masing-masing.",
  "marketplace.plugin.kajabi.prompt.contacts": "Kontak mana yang bergabung dalam 30 hari terakhir?",
  "marketplace.plugin.kajabi.prompt.courseOutline": "Buat draf kerangka modul kursus baru tentang penetapan harga.",
  "marketplace.plugin.kensho.tagline": "Data keuangan S&P Global",
  "marketplace.plugin.kensho.description":
    "Kensho memungkinkan agen membaca laporan keuangan perusahaan, transkrip earnings call, dan data pasar dari S&P Global melalui Kensho LLM-ready API. Kensho memerlukan langganan S&P Global atau Kensho, dan setiap pengguna masuk melalui browser.",
  "marketplace.plugin.kensho.app":
    "Keuangan perusahaan, transkrip, dan data pasar melalui server MCP Kensho dengan proses masuk di browser.",
  "marketplace.plugin.kensho.prompt.financials":
    "Tampilkan pendapatan dan margin operasi Microsoft selama lima tahun terakhir.",
  "marketplace.plugin.kensho.prompt.transcript": "Rangkum earnings call terbaru Nvidia.",
  "marketplace.plugin.kensho.prompt.compare": "Bandingkan utang bersih tiga maskapai terbesar di AS.",
  "marketplace.plugin.kit.tagline": "Buletin email untuk kreator",
  "marketplace.plugin.kit.description":
    "Kit memungkinkan agen membaca pelanggan, tag, segmen, rangkaian email, dan siaran, mengelola pelanggan, serta membuat draf siaran di akun Kit yang sedang digunakan. Kit tidak pernah mengirim siaran, dan memerlukan paket Kit berbayar.",
  "marketplace.plugin.kit.app":
    "Pelanggan, tag, rangkaian email, dan draf siaran melalui server MCP Kit dengan proses masuk di browser.",
  "marketplace.plugin.kit.prompt.growth": "Berapa pelanggan yang saya dapatkan bulan ini, dan dari formulir mana?",
  "marketplace.plugin.kit.prompt.broadcastStats": "Bandingkan tingkat buka dan klik lima siaran terakhir saya.",
  "marketplace.plugin.kit.prompt.draftBroadcast": "Buat draf siaran yang mengumumkan lokakarya baru saya.",
  "marketplace.plugin.klaviyo.tagline": "Pemasaran email dan SMS",
  "marketplace.plugin.klaviyo.description":
    "Klaviyo memungkinkan agen membaca kampanye, flow, daftar, segmen, profil, dan laporan kinerja, serta membuat draf kampanye di akun Klaviyo yang sedang digunakan. Setiap pengguna masuk melalui browser dengan peran Owner, Admin, atau Manager.",
  "marketplace.plugin.klaviyo.app":
    "Kampanye, flow, segmen, dan laporan melalui server MCP Klaviyo dengan proses masuk di browser.",
  "marketplace.plugin.klaviyo.prompt.campaignReport":
    "Kampanye email mana yang menghasilkan pendapatan tertinggi bulan lalu?",
  "marketplace.plugin.klaviyo.prompt.flows":
    "Rangkum kinerja flow sambutan dan flow keranjang yang ditinggalkan di akun saya.",
  "marketplace.plugin.klaviyo.prompt.draftCampaign":
    "Buat draf kampanye email untuk koleksi musim panas baru, tetapi jangan jadwalkan.",
  "marketplace.plugin.knowify.tagline": "Pengelolaan proyek kontraktor",
  "marketplace.plugin.knowify.description":
    "Knowify memungkinkan agen membaca proyek, klien, estimasi, faktur, dan entri waktu di akun Knowify yang sedang digunakan. Setiap pengguna masuk ke akun Knowify sendiri melalui browser.",
  "marketplace.plugin.knowify.app":
    "Proyek, klien, estimasi, dan faktur melalui server MCP Knowify dengan proses masuk di browser.",
  "marketplace.plugin.knowify.prompt.activeJobs":
    "Buat daftar proyek aktif saya dan berapa banyak anggaran masing-masing yang sudah terpakai.",
  "marketplace.plugin.knowify.prompt.unpaid": "Faktur mana yang sudah lewat jatuh tempo, dan untuk klien mana?",
  "marketplace.plugin.knowify.prompt.estimate": "Buat draf estimasi renovasi kamar mandi dari catatan ini.",
  "marketplace.plugin.krisp.tagline": "Catatan dan transkrip rapat",
  "marketplace.plugin.krisp.description":
    "Krisp memungkinkan agen menelusuri dan membaca transkrip rapat, ringkasan, butir tindakan, dan rapat mendatang di akun Krisp yang sedang digunakan. Setiap pengguna masuk ke akun Krisp sendiri melalui browser.",
  "marketplace.plugin.krisp.app":
    "Transkrip rapat, ringkasan, dan butir tindakan melalui server MCP Krisp dengan proses masuk di browser.",
  "marketplace.plugin.krisp.prompt.actionItems": "Buat daftar tindak lanjut dari rapat saya minggu ini.",
  "marketplace.plugin.krisp.prompt.meetingSummary": "Ringkas panggilan kemarin dengan tim desain.",
  "marketplace.plugin.krisp.prompt.upcoming":
    "Rapat apa saja yang saya punya besok, dan apa yang terakhir kita bahas dengan tiap kelompok?",
  "marketplace.plugin.lark.tagline": "Dokumen dan pesan tim",
  "marketplace.plugin.lark.description":
    "Lark memungkinkan agen mencari, membaca, membuat, dan mengomentari dokumen, membaca obrolan grup dan pesan, serta menemukan pengguna di ruang kerja Lark yang sedang digunakan. Setiap pengguna masuk ke akun Lark sendiri melalui browser.",
  "marketplace.plugin.lark.app":
    "Dokumen, obrolan grup, dan pencarian pengguna melalui server MCP Lark dengan proses masuk di browser.",
  "marketplace.plugin.lark.prompt.findDoc": "Cari dokumen peta jalan produk terbaru dan ringkas isinya.",
  "marketplace.plugin.lark.prompt.chatSummary": "Ringkas pesan hari ini di obrolan grup proyek.",
  "marketplace.plugin.lark.prompt.draftDoc": "Buat dokumen berisi catatan rapat dari poin-poin ini.",
  "marketplace.plugin.launchdarkly.tagline": "Feature flag dan eksperimen",
  "marketplace.plugin.launchdarkly.description":
    "LaunchDarkly memungkinkan agen membaca, membuat, dan memperbarui feature flag, segmen, dan konfigurasi AI di akun LaunchDarkly yang sedang digunakan. Setiap pengguna masuk melalui browser; instans EU dan Federal tidak didukung.",
  "marketplace.plugin.launchdarkly.app":
    "Feature flag, segmen, dan konfigurasi AI melalui server MCP LaunchDarkly dengan proses masuk di browser.",
  "marketplace.plugin.launchdarkly.prompt.staleFlags":
    "Feature flag mana yang tidak berubah selama 90 hari dan aman untuk dibersihkan?",
  "marketplace.plugin.launchdarkly.prompt.flagStatus": "Tampilkan aturan penargetan flag new-checkout di produksi.",
  "marketplace.plugin.launchdarkly.prompt.newFlag":
    "Buat flag boolean untuk peluncuran mode gelap, dalam keadaan nonaktif di semua lingkungan.",
  "marketplace.plugin.lemlist.tagline": "Kampanye penjangkauan penjualan",
  "marketplace.plugin.lemlist.description":
    "lemlist memungkinkan agen membaca kampanye, prospek, dan statistik kampanye, serta membuat draf rangkaian pesan dan daftar prospek di tim yang sedang digunakan. Setiap pengguna masuk ke akun lemlist sendiri melalui browser.",
  "marketplace.plugin.lemlist.app":
    "Kampanye, prospek, dan statistik melalui server MCP lemlist dengan proses masuk di browser.",
  "marketplace.plugin.lemlist.prompt.campaignStats": "Bandingkan tingkat balasan kampanye saya yang aktif.",
  "marketplace.plugin.lemlist.prompt.interested": "Prospek mana yang ditandai tertarik minggu ini?",
  "marketplace.plugin.lemlist.prompt.draftSequence":
    "Buat draf rangkaian empat langkah untuk pendiri agensi, tetapi jangan diluncurkan.",
  "marketplace.plugin.littlebird.tagline": "Memori kerja pribadi",
  "marketplace.plugin.littlebird.description":
    "Littlebird memungkinkan agen menelusuri memori Littlebird milik pengguna yang sedang masuk, berisi rapat, keputusan, dan pekerjaan sebelumnya. Diperlukan paket Littlebird Power atau yang lebih tinggi, dan setiap pengguna masuk melalui browser.",
  "marketplace.plugin.littlebird.app":
    "Pencarian rapat, keputusan, dan pekerjaan sebelumnya melalui server MCP Littlebird dengan proses masuk di browser.",
  "marketplace.plugin.littlebird.prompt.decisions": "Apa yang kita putuskan tentang perubahan harga minggu lalu?",
  "marketplace.plugin.littlebird.prompt.recap": "Ringkas apa yang saya kerjakan kemarin.",
  "marketplace.plugin.littlebird.prompt.context": "Cari apa yang saya bahas dengan Anna tentang rencana peluncuran.",
  "marketplace.plugin.localmcp.tagline": "Aplikasi di komputer Anda",
  "marketplace.plugin.localmcp.description":
    "LMCP memungkinkan agen menggunakan email, kalender, file, dan aplikasi lain di komputer Mac atau Windows milik pengguna melalui relay LMCP. Pengguna harus memasang aplikasi LMCP dan mengaktifkan Cloud Data Forwarding, lalu masuk melalui browser.",
  "marketplace.plugin.localmcp.app":
    "Email, kalender, dan file di komputer pengguna melalui server MCP Colibird dengan proses masuk di browser.",
  "marketplace.plugin.localmcp.prompt.calendar": "Apa saja yang ada di kalender saya besok?",
  "marketplace.plugin.localmcp.prompt.unreadMail": "Ringkas email saya yang belum dibaca hari ini.",
  "marketplace.plugin.localmcp.prompt.draftMail":
    "Buat draf balasan untuk email terakhir dari manajer saya, tetapi jangan dikirim.",
  "marketplace.plugin.longbridge.tagline": "Data pialang dan pasar",
  "marketplace.plugin.longbridge.description":
    "Longbridge memungkinkan agen membaca kuotasi, data pasar, posisi, dan saldo akun untuk akun Longbridge yang sedang digunakan. Setiap pengguna masuk ke akun Longbridge sendiri melalui browser.",
  "marketplace.plugin.longbridge.app":
    "Kuotasi, data pasar, posisi, dan saldo melalui server MCP Longbridge dengan proses masuk di browser.",
  "marketplace.plugin.longbridge.prompt.positions": "Ringkas posisi saya beserta untung dan ruginya hari ini.",
  "marketplace.plugin.longbridge.prompt.quote": "Tampilkan kuotasi terbaru dan volume perdagangan TSLA.",
  "marketplace.plugin.longbridge.prompt.watch": "Bandingkan perubahan harga bulan ini untuk AAPL, MSFT, dan NVDA.",
  "marketplace.plugin.lovable.tagline": "Buat aplikasi dari prompt",
  "marketplace.plugin.lovable.description":
    "Lovable memungkinkan agen membuat proyek, mengirim permintaan pembuatan, membaca analitik proyek, dan memublikasikan proyek di ruang kerja Lovable yang sedang digunakan. Setiap pengguna masuk ke akun Lovable sendiri melalui browser.",
  "marketplace.plugin.lovable.app":
    "Pembuatan proyek, permintaan pembuatan, dan analitik melalui server MCP Lovable dengan proses masuk di browser.",
  "marketplace.plugin.lovable.prompt.projects":
    "Buat daftar proyek Lovable saya dan kapan masing-masing terakhir diubah.",
  "marketplace.plugin.lovable.prompt.newApp":
    "Mulai proyek baru untuk pelacak kebiasaan sederhana dengan halaman login.",
  "marketplace.plugin.lovable.prompt.change":
    "Di proyek halaman arahan saya, tambahkan bagian harga dengan tiga paket.",
  "marketplace.plugin.lusha.tagline": "Data kontak dan perusahaan B2B",
  "marketplace.plugin.lusha.description":
    "Lusha memungkinkan agen mencari dan melengkapi kontak dan perusahaan dengan data B2B dari akun Lusha yang sedang digunakan. Pelengkapan data menggunakan kredit Lusha akun tersebut.",
  "marketplace.plugin.lusha.app":
    "Pencarian dan pelengkapan data kontak dan perusahaan melalui server MCP Lusha dengan proses masuk di browser.",
  "marketplace.plugin.lusha.prompt.company": "Cari ukuran, industri, dan lokasi perusahaan Acme Robotics.",
  "marketplace.plugin.lusha.prompt.prospects":
    "Cari kepala pemasaran di perusahaan perangkat lunak di Berlin dengan 50 sampai 200 karyawan.",
  "marketplace.plugin.lusha.prompt.enrich": "Lengkapi daftar lima kontak ini dengan jabatan dan perusahaan.",
  "marketplace.plugin.magicpatterns.tagline": "Prototipe UI dengan AI",
  "marketplace.plugin.magicpatterns.description":
    "Magic Patterns memungkinkan agen membuat dan membaca desain UI dan prototipe di akun Magic Patterns yang sedang digunakan. Setiap pengguna masuk ke akun Magic Patterns sendiri melalui browser.",
  "marketplace.plugin.magicpatterns.app":
    "Pembuatan desain UI dan prototipe melalui server MCP Magic Patterns dengan proses masuk di browser.",
  "marketplace.plugin.magicpatterns.prompt.dashboard": "Desain halaman pengaturan untuk aplikasi manajemen proyek.",
  "marketplace.plugin.magicpatterns.prompt.iterate":
    "Buat desain orientasi lebih sederhana dan dengan lebih sedikit langkah.",
  "marketplace.plugin.magicpatterns.prompt.code":
    "Ambil kode desain terbaru saya agar saya bisa menambahkannya ke aplikasi.",
  "marketplace.plugin.magnific.tagline": "Alat gambar dan video AI",
  "marketplace.plugin.magnific.description":
    "Magnific memungkinkan agen membuat, meningkatkan resolusi, dan mengedit gambar dan video dengan akun Magnific yang sedang digunakan. Diperlukan paket Magnific berbayar dan kredit akun tersebut akan terpakai.",
  "marketplace.plugin.magnific.app":
    "Pembuatan dan peningkatan resolusi gambar dan video melalui server MCP Magnific dengan proses masuk di browser.",
  "marketplace.plugin.magnific.prompt.heroImage":
    "Buat gambar utama berisi ruang kerja yang tenang saat matahari terbit.",
  "marketplace.plugin.magnific.prompt.upscale": "Tingkatkan resolusi foto produk ini ke 4K.",
  "marketplace.plugin.magnific.prompt.variations": "Buat tiga variasi gaya dari sketsa logo ini.",
  "marketplace.plugin.mailerlite.tagline": "Pemasaran email",
  "marketplace.plugin.mailerlite.description":
    "MailerLite memungkinkan agen membaca pelanggan, grup, kampanye, dan otomatisasi, serta membuat draf kampanye di akun MailerLite yang sedang digunakan. Setiap pengguna masuk ke akun MailerLite sendiri melalui browser.",
  "marketplace.plugin.mailerlite.app":
    "Pelanggan, grup, kampanye, dan otomatisasi melalui server MCP MailerLite dengan proses masuk di browser.",
  "marketplace.plugin.mailerlite.prompt.campaignStats": "Bandingkan tingkat buka dan klik lima kampanye terakhir saya.",
  "marketplace.plugin.mailerlite.prompt.groups": "Berapa banyak pelanggan aktif di setiap grup?",
  "marketplace.plugin.mailerlite.prompt.draftCampaign":
    "Buat draf buletin tentang fitur baru kita, tetapi jangan dikirim.",
  "marketplace.plugin.make.tagline": "Otomatisasi alur kerja visual",
  "marketplace.plugin.make.description":
    "Make memungkinkan agen menampilkan daftar, membaca, dan menjalankan skenario di organisasi Make yang sedang digunakan. Setiap pengguna masuk ke akun Make sendiri melalui browser.",
  "marketplace.plugin.make.app":
    "Pencarian dan eksekusi skenario melalui server MCP Make dengan proses masuk di browser.",
  "marketplace.plugin.make.prompt.scenarios": "Buat daftar skenario saya yang aktif dan mana yang gagal minggu ini.",
  "marketplace.plugin.make.prompt.explain":
    "Jelaskan langkah demi langkah apa yang dilakukan skenario penerimaan prospek saya.",
  "marketplace.plugin.make.prompt.inputs": "Input apa saja yang dibutuhkan skenario laporan mingguan saya?",
  "marketplace.plugin.massive.tagline": "Data pasar saham dan kripto",
  "marketplace.plugin.massive.description":
    "Massive memungkinkan agen membaca data pasar saham, opsi, valas, dan kripto, seperti harga, data agregat, dan detail perusahaan, dengan akun Massive yang sedang digunakan. Setiap pengguna masuk ke akun Massive sendiri melalui browser.",
  "marketplace.plugin.massive.app":
    "Data pasar saham, opsi, valas, dan kripto melalui server MCP Massive dengan proses masuk di browser.",
  "marketplace.plugin.massive.prompt.dailyBars": "Tampilkan harga penutupan harian AAPL selama sebulan terakhir.",
  "marketplace.plugin.massive.prompt.compare": "Bandingkan imbal hasil SPY, QQQ, dan IWM sejak awal tahun.",
  "marketplace.plugin.massive.prompt.crypto": "Berapa harga Bitcoin saat ini dan volumenya dalam 24 jam?",
  "marketplace.plugin.mem.tagline": "Catatan dan koleksi",
  "marketplace.plugin.mem.description":
    "Mem memungkinkan agen mencari, membaca, dan membuat catatan serta menatanya dalam koleksi. Setiap pengguna masuk ke akun Mem sendiri melalui browser.",
  "marketplace.plugin.mem.app":
    "Pencarian, pembacaan, dan pembuatan catatan serta koleksi melalui server MCP Mem dengan proses masuk di browser.",
  "marketplace.plugin.mem.prompt.findNotes": "Cari catatan saya tentang rapat perencanaan Q3 dan ringkas isinya.",
  "marketplace.plugin.mem.prompt.newNote": "Buat catatan berisi tindak lanjut dari percakapan ini.",
  "marketplace.plugin.mem.prompt.collection": "Buat daftar catatan di koleksi Research saya dari sebulan terakhir.",
  "marketplace.plugin.mercury.tagline": "Rekening bank dan transaksi bisnis",
  "marketplace.plugin.mercury.description":
    "Mercury memungkinkan agen membaca saldo rekening, transaksi, kartu, dan penerima, serta membuat draf permintaan pembayaran yang memerlukan persetujuan di Mercury. Setiap pengguna masuk ke akun Mercury sendiri melalui browser.",
  "marketplace.plugin.mercury.app":
    "Saldo, transaksi, kartu, dan permintaan pembayaran melalui server MCP Mercury dengan proses masuk di browser.",
  "marketplace.plugin.mercury.prompt.balances": "Berapa saldo rekening Mercury saya saat ini?",
  "marketplace.plugin.mercury.prompt.spend": "Ringkas pengeluaran kartu bulan lalu per kategori.",
  "marketplace.plugin.mercury.prompt.receipts": "Transaksi mana bulan ini yang belum ada struk atau catatannya?",
  "marketplace.plugin.metaAds.tagline": "Kampanye iklan Facebook dan Instagram",
  "marketplace.plugin.metaAds.description":
    "Agen dapat membaca hasil kampanye, set iklan, dan iklan serta membuat draf perubahan kampanye di akun iklan yang Anda kelola.",
  "marketplace.plugin.metaAds.app":
    "Pelaporan dan pengelolaan kampanye melalui server MCP Meta dengan proses masuk di browser.",
  "marketplace.plugin.metaAds.prompt.performance":
    "Bagaimana performa kampanye saya minggu lalu? Tampilkan pengeluaran, hasil, dan biaya per hasil.",
  "marketplace.plugin.metaAds.prompt.underperform": "Set iklan mana yang biaya per hasilnya paling tinggi bulan ini?",
  "marketplace.plugin.metaAds.prompt.draftAd":
    "Buat draf tiga pilihan judul dan teks utama untuk iklan obral musim semi yang baru.",
  "marketplace.plugin.metricool.tagline": "Analitik dan perencanaan media sosial",
  "marketplace.plugin.metricool.description":
    "Metricool memungkinkan agen membaca analitik media sosial dan iklan untuk merek yang terhubung serta merencanakan postingan di kalender konten. Setiap pengguna masuk ke akun Metricool sendiri melalui browser.",
  "marketplace.plugin.metricool.app":
    "Analitik sosial dan perencanaan postingan melalui server MCP Metricool dengan proses masuk di browser.",
  "marketplace.plugin.metricool.prompt.bestPosts":
    "Postingan Instagram saya mana yang paling banyak interaksinya bulan lalu?",
  "marketplace.plugin.metricool.prompt.bestTime": "Kapan waktu terbaik untuk memposting di LinkedIn untuk merek saya?",
  "marketplace.plugin.metricool.prompt.draftPost":
    "Buat draf postingan untuk Selasa depan tentang pembaruan produk kita, tetapi jangan dijadwalkan.",
  "marketplace.plugin.miro.tagline": "Papan, diagram, dan dokumen",
  "marketplace.plugin.miro.description":
    "Miro memungkinkan agen membaca isi papan serta membuat diagram, dokumen, dan tabel di papan yang dapat diakses pengguna. Setiap pengguna masuk ke akun Miro sendiri melalui browser.",
  "marketplace.plugin.miro.app":
    "Pembacaan papan dan pembuatan diagram melalui server MCP Miro dengan proses masuk di browser.",
  "marketplace.plugin.miro.prompt.summarizeBoard": "Ringkas catatan tempel di papan retrospektif saya.",
  "marketplace.plugin.miro.prompt.flowchart": "Buat diagram alur proses pendaftaran pengguna di papan baru.",
  "marketplace.plugin.miro.prompt.boardToSpec": "Ubah ide di papan ini menjadi spesifikasi produk singkat.",
  "marketplace.plugin.mixpanel.tagline": "Analitik dan laporan produk",
  "marketplace.plugin.mixpanel.description":
    "Mixpanel memungkinkan agen melakukan kueri peristiwa, corong, retensi, dan laporan tersimpan di proyek yang dapat diakses pengguna. Setiap pengguna masuk ke akun Mixpanel sendiri melalui browser.",
  "marketplace.plugin.mixpanel.app":
    "Kueri peristiwa, corong, dan retensi melalui server MCP Mixpanel dengan proses masuk di browser.",
  "marketplace.plugin.mixpanel.prompt.signups":
    "Berapa banyak pendaftaran yang kita dapat tiap minggu pada kuartal ini?",
  "marketplace.plugin.mixpanel.prompt.funnel": "Di tahap mana pengguna berhenti dalam corong orientasi?",
  "marketplace.plugin.mixpanel.prompt.retention": "Bandingkan retensi 30 hari untuk pengguna dari dua rilis terakhir.",
  "marketplace.plugin.mobbin.tagline": "Referensi UI aplikasi nyata",
  "marketplace.plugin.mobbin.description":
    "Mobbin memungkinkan agen mencari layar, alur, dan elemen UI dari aplikasi seluler dan web nyata sebagai referensi desain. Setiap pengguna masuk ke akun Mobbin sendiri melalui browser.",
  "marketplace.plugin.mobbin.app":
    "Pencarian layar, alur, dan elemen UI melalui server MCP Mobbin dengan proses masuk di browser.",
  "marketplace.plugin.mobbin.prompt.onboarding": "Tampilkan alur orientasi dari aplikasi keuangan populer.",
  "marketplace.plugin.mobbin.prompt.paywall": "Cari contoh layar paywall di iOS.",
  "marketplace.plugin.mobbin.prompt.compare":
    "Bandingkan bagaimana tiga aplikasi perjalanan mendesain layar pencariannya.",
  "marketplace.plugin.monarch.tagline": "Keuangan pribadi dan anggaran",
  "marketplace.plugin.monarch.description":
    "Monarch memungkinkan agen membaca akun, transaksi, anggaran, dan arus kas di akun Monarch pengguna. Setiap pengguna masuk ke akun Monarch sendiri melalui browser.",
  "marketplace.plugin.monarch.app":
    "Akun, transaksi, anggaran, dan arus kas melalui server MCP Monarch dengan proses masuk di browser.",
  "marketplace.plugin.monarch.prompt.spending": "Berapa pengeluaran saya untuk makan di luar bulan lalu?",
  "marketplace.plugin.monarch.prompt.budget": "Kategori anggaran mana yang saya lampaui bulan ini?",
  "marketplace.plugin.monarch.prompt.cashFlow": "Ringkas pemasukan dan pengeluaran saya selama tiga bulan terakhir.",
  "marketplace.plugin.monday.tagline": "Papan, item, dan pembaruan",
  "marketplace.plugin.monday.description":
    "monday.com memungkinkan agen membaca papan dan item, membuat dan memperbarui item, serta memposting pembaruan di ruang kerja yang dapat diakses pengguna. Admin akun mungkin perlu memasang aplikasi monday MCP terlebih dahulu.",
  "marketplace.plugin.monday.app":
    "Pembacaan papan dan item, pembuatan item, dan pembaruan melalui server MCP monday.com dengan proses masuk di browser.",
  "marketplace.plugin.monday.prompt.myItems": "Item apa saja yang ditugaskan kepada saya dan jatuh tempo minggu ini?",
  "marketplace.plugin.monday.prompt.stuck": "Item mana di papan peta jalan produk yang terhambat?",
  "marketplace.plugin.monday.prompt.newItem":
    "Buat item di papan pemasaran untuk peluncuran buletin dengan tenggat hari Jumat.",
  "marketplace.plugin.moomoo.tagline": "Kuotasi pasar dan akun pialang",
  "marketplace.plugin.moomoo.description":
    "moomoo memungkinkan agen membaca kuotasi pasar, posisi, dan order, serta memasang order di akun pialang yang sedang digunakan. Order menggunakan dana asli.",
  "marketplace.plugin.moomoo.app":
    "Data pasar, posisi, dan order melalui server MCP moomoo dengan proses masuk di browser.",
  "marketplace.plugin.moomoo.prompt.quote": "Berapa kuotasi terbaru AAPL dan bagaimana pergerakannya hari ini?",
  "marketplace.plugin.moomoo.prompt.positions":
    "Ringkas posisi saya saat ini beserta untung dan rugi yang belum direalisasikan.",
  "marketplace.plugin.moomoo.prompt.orders": "Buat daftar order saya yang masih terbuka dan yang baru tereksekusi.",
  "marketplace.plugin.mural.tagline": "Kanvas, catatan tempel, dan diagram",
  "marketplace.plugin.mural.description":
    "Mural memungkinkan agen membaca mural serta menambahkan catatan tempel, teks, dan diagram ke dalamnya di ruang kerja yang dapat diakses pengguna. Setiap pengguna masuk ke akun Mural sendiri melalui browser.",
  "marketplace.plugin.mural.app":
    "Pembacaan mural dan pengeditan kanvas melalui server MCP Mural dengan proses masuk di browser.",
  "marketplace.plugin.mural.prompt.summarize": "Ringkas ide di mural curah gagasan saya.",
  "marketplace.plugin.mural.prompt.cluster": "Kelompokkan catatan tempel di mural ini menurut tema.",
  "marketplace.plugin.mural.prompt.journey": "Buat peta perjalanan pelanggan untuk proses checkout kita di mural baru.",
  "marketplace.plugin.navan.tagline": "Data perjalanan dan pengeluaran",
  "marketplace.plugin.navan.description":
    "Navan memungkinkan agen membaca data perjalanan dan pengeluaran seperti ringkasan belanja, transaksi, dan detail kebijakan. Setiap pengguna masuk ke akun Navan sendiri melalui browser.",
  "marketplace.plugin.navan.app":
    "Pelaporan perjalanan dan pengeluaran melalui server MCP Navan dengan proses masuk di browser.",
  "marketplace.plugin.navan.prompt.travelSpend": "Berapa pengeluaran tim kita untuk perjalanan pada kuartal lalu?",
  "marketplace.plugin.navan.prompt.outOfPolicy": "Buat daftar pengeluaran bulan lalu yang tidak sesuai kebijakan.",
  "marketplace.plugin.navan.prompt.topVendors":
    "Hotel dan maskapai mana yang paling banyak menyerap pengeluaran kita tahun ini?",
  "marketplace.plugin.northbeam.tagline": "Data atribusi pemasaran",
  "marketplace.plugin.northbeam.description":
    "Northbeam memungkinkan agen membaca pendapatan teratribusi, pengeluaran, dan return on ad spend di berbagai saluran dan kampanye pemasaran. Setiap pengguna masuk ke akun Northbeam sendiri melalui browser.",
  "marketplace.plugin.northbeam.app":
    "Pelaporan atribusi dan performa saluran melalui server MCP Northbeam dengan proses masuk di browser.",
  "marketplace.plugin.northbeam.prompt.roas": "Berapa ROAS per saluran selama 30 hari terakhir?",
  "marketplace.plugin.northbeam.prompt.campaigns":
    "Kampanye Meta mana yang menghasilkan pendapatan teratribusi terbanyak minggu lalu?",
  "marketplace.plugin.northbeam.prompt.spendTrend":
    "Bandingkan pengeluaran dan pendapatan bulan ini dengan bulan lalu.",
  "marketplace.plugin.omneky.tagline": "Pembuatan materi iklan AI",
  "marketplace.plugin.omneky.description":
    "Omneky memungkinkan agen membaca data merek serta membuat materi iklan gambar dan video. Pembuatan menggunakan kredit Omneky.",
  "marketplace.plugin.omneky.app":
    "Data merek dan pembuatan materi iklan melalui server MCP Omneky dengan proses masuk di browser.",
  "marketplace.plugin.omneky.prompt.brand": "Ringkas panduan merek yang tersimpan di akun Omneky saya.",
  "marketplace.plugin.omneky.prompt.imageAds": "Buat tiga pilihan iklan gambar untuk obral musim panas kita.",
  "marketplace.plugin.omneky.prompt.adCopy": "Buat draf judul untuk iklan video tentang produk baru kita.",
  "marketplace.plugin.openart.tagline": "Gambar dan video AI",
  "marketplace.plugin.openart.description":
    "OpenArt memungkinkan agen membuat dan mengedit gambar dan video dengan model AI. Pembuatan menggunakan kredit OpenArt.",
  "marketplace.plugin.openart.app":
    "Pembuatan gambar dan video melalui server MCP OpenArt dengan proses masuk di browser.",
  "marketplace.plugin.openart.prompt.image": "Buat ilustrasi cat air mercusuar saat matahari terbenam.",
  "marketplace.plugin.openart.prompt.video": "Buat video pendek dari foto produk ini yang berputar pelan.",
  "marketplace.plugin.openart.prompt.variations": "Buat tiga variasi gaya dari gambar terakhir saya.",
  "marketplace.plugin.opusclip.tagline": "Klip pendek dari video panjang",
  "marketplace.plugin.opusclip.description":
    "OpusClip memungkinkan agen mengubah video panjang menjadi klip pendek serta membaca klip dan proyek di akun pengguna. Setiap pengguna masuk ke akun OpusClip sendiri melalui browser.",
  "marketplace.plugin.opusclip.app":
    "Pembuatan klip dan akses proyek melalui server MCP OpusClip dengan proses masuk di browser.",
  "marketplace.plugin.opusclip.prompt.clip": "Buat klip pendek dari tautan episode podcast ini.",
  "marketplace.plugin.opusclip.prompt.projects": "Buat daftar proyek terbaru saya beserta statusnya.",
  "marketplace.plugin.opusclip.prompt.bestClips":
    "Klip mana dari proyek terakhir saya yang skor viralitasnya paling tinggi?",
  "marketplace.plugin.otter.tagline": "Transkrip dan catatan rapat",
  "marketplace.plugin.otter.description":
    "Otter.ai memungkinkan agen mencari dan membaca transkrip serta ringkasan rapat di akun Otter pengguna. Aksesnya hanya baca.",
  "marketplace.plugin.otter.app":
    "Pencarian rapat dan pembacaan transkrip melalui server MCP Otter.ai dengan proses masuk di browser.",
  "marketplace.plugin.otter.prompt.lastMeeting": "Ringkas rapat terakhir saya dan buat daftar tindak lanjutnya.",
  "marketplace.plugin.otter.prompt.search": "Cari rapat bulan ini yang membahas harga.",
  "marketplace.plugin.otter.prompt.followUp": "Buat draf email tindak lanjut dari panggilan dengan pelanggan kemarin.",
  "marketplace.plugin.pandadoc.tagline": "Dokumen, proposal, dan tanda tangan elektronik",
  "marketplace.plugin.pandadoc.description":
    "PandaDoc memungkinkan agen menampilkan daftar dokumen dan templat, memeriksa status dokumen, dan membuat dokumen dari templat. Setiap pengguna masuk ke akun PandaDoc sendiri melalui browser.",
  "marketplace.plugin.pandadoc.app":
    "Akses dokumen dan templat serta pembuatan dokumen melalui server MCP PandaDoc dengan proses masuk di browser.",
  "marketplace.plugin.pandadoc.prompt.status": "Dokumen saya mana yang sedang menunggu tanda tangan?",
  "marketplace.plugin.pandadoc.prompt.templates": "Buat daftar templat proposal saya.",
  "marketplace.plugin.pandadoc.prompt.draft": "Buat draf proposal untuk Acme Corp dari templat standar saya.",
  "marketplace.plugin.parallel.tagline": "Pencarian dan ekstraksi web",
  "marketplace.plugin.parallel.description":
    "Parallel memungkinkan agen mencari di web, mengekstrak konten dari halaman, dan menjawab pertanyaan berdasarkan bukti terkini dari web. Pencarian dan ekstraksi halaman tidak memerlukan akun atau kunci.",
  "marketplace.plugin.parallel.app":
    "Pencarian web, ekstraksi halaman, dan jawaban berbasis web melalui server MCP Parallel tanpa proses masuk.",
  "marketplace.plugin.parallel.prompt.search": "Cari catatan rilis terbaru PostgreSQL dan ringkas fitur barunya.",
  "marketplace.plugin.parallel.prompt.extract": "Ekstrak tabel harga dari halaman ini.",
  "marketplace.plugin.parallel.prompt.question":
    "Negara Eropa mana saja yang sejauh ini sudah mengadopsi dompet digital eIDAS 2.0? Cantumkan sumbernya.",
  "marketplace.plugin.pennylane.tagline": "Akuntansi dan faktur",
  "marketplace.plugin.pennylane.description":
    "Pennylane memungkinkan agen membaca data akuntansi seperti faktur, transaksi, dan entri buku besar. Aksesnya hanya baca.",
  "marketplace.plugin.pennylane.app":
    "Pembacaan faktur, transaksi, dan buku besar melalui server MCP Pennylane dengan proses masuk di browser.",
  "marketplace.plugin.pennylane.prompt.unpaid": "Buat daftar faktur pelanggan yang sudah lewat jatuh tempo.",
  "marketplace.plugin.pennylane.prompt.expenses": "Ringkas pengeluaran pemasok per kategori untuk kuartal lalu.",
  "marketplace.plugin.pennylane.prompt.revenue":
    "Bagaimana pendapatan bulan ini dibandingkan bulan yang sama tahun lalu?",
  "marketplace.plugin.picsart.tagline": "Alat gambar, video, dan audio AI",
  "marketplace.plugin.picsart.description":
    "Picsart memungkinkan agen membuat dan mengedit gambar, video, dan audio dengan alat AI seperti penghapusan latar belakang dan peningkatan resolusi. Sebagian alat menggunakan kredit Picsart.",
  "marketplace.plugin.picsart.app":
    "Pembuatan dan pengeditan gambar, video, dan audio melalui server MCP Picsart dengan proses masuk di browser.",
  "marketplace.plugin.picsart.prompt.removeBg": "Hapus latar belakang dari foto produk ini.",
  "marketplace.plugin.picsart.prompt.upscale": "Perbesar resolusi gambar ini menjadi dua kali ukurannya.",
  "marketplace.plugin.picsart.prompt.generate": "Buat gambar spanduk untuk pembukaan kedai kopi.",
  "marketplace.plugin.pipedrive.tagline": "Deal dan kontak CRM penjualan",
  "marketplace.plugin.pipedrive.description":
    "Pipedrive memungkinkan agen mencari dan membaca deal, kontak, dan aktivitas, serta membuat dan memperbarui data di CRM pengguna. Setiap pengguna masuk ke akun Pipedrive sendiri melalui browser.",
  "marketplace.plugin.pipedrive.app":
    "Pengelolaan deal, kontak, dan aktivitas melalui server MCP Pipedrive dengan proses masuk di browser.",
  "marketplace.plugin.pipedrive.prompt.pipeline": "Ringkas deal saya yang masih terbuka menurut tahap dan nilai.",
  "marketplace.plugin.pipedrive.prompt.stale": "Deal mana yang tidak ada aktivitas selama dua minggu terakhir?",
  "marketplace.plugin.pipedrive.prompt.activity":
    "Tambahkan aktivitas panggilan tindak lanjut untuk deal Acme pada Senin depan.",
  "marketplace.plugin.planetscale.tagline": "Basis data, cabang, dan wawasan kueri",
  "marketplace.plugin.planetscale.description":
    "PlanetScale memungkinkan agen menampilkan daftar basis data dan cabang, membaca skema dan wawasan kueri, serta menjalankan kueri sesuai izin admin organisasi. Setiap pengguna masuk ke akun PlanetScale sendiri melalui browser.",
  "marketplace.plugin.planetscale.app":
    "Akses basis data, cabang, skema, dan wawasan kueri melalui server MCP PlanetScale dengan proses masuk di browser.",
  "marketplace.plugin.planetscale.prompt.databases": "Buat daftar basis data saya beserta cabangnya.",
  "marketplace.plugin.planetscale.prompt.slowQueries": "Kueri mana yang paling lambat di cabang main minggu ini?",
  "marketplace.plugin.planetscale.prompt.schema": "Tampilkan skema tabel users di cabang main.",
  "marketplace.plugin.planningcenter.tagline": "Jemaat, ibadah, dan kelompok gereja",
  "marketplace.plugin.planningcenter.description":
    "Planning Center memungkinkan agen membaca data orang, rencana ibadah, kelompok, pendaftaran, check-in, kalender, dan persembahan di organisasi pengguna. Setiap pengguna masuk ke akun Planning Center sendiri melalui browser.",
  "marketplace.plugin.planningcenter.app":
    "Data orang, ibadah, kelompok, dan persembahan melalui server MCP Planning Center dengan proses masuk di browser.",
  "marketplace.plugin.planningcenter.prompt.sunday":
    "Siapa yang dijadwalkan melayani hari Minggu ini, dan siapa yang belum konfirmasi?",
  "marketplace.plugin.planningcenter.prompt.checkins":
    "Bagaimana perubahan kehadiran check-in selama dua bulan terakhir?",
  "marketplace.plugin.planningcenter.prompt.groups": "Tampilkan kelompok yang bertemu pada malam hari kerja.",
  "marketplace.plugin.plaud.tagline": "Rekaman, transkrip, dan ringkasan",
  "marketplace.plugin.plaud.description":
    "Plaud memungkinkan agen mencari rekaman serta membaca transkrip dan ringkasan AI dari akun Plaud pengguna. Setiap pengguna masuk ke akun Plaud sendiri melalui browser.",
  "marketplace.plugin.plaud.app":
    "Pencarian rekaman, transkrip, dan ringkasan melalui server MCP Plaud dengan proses masuk di browser.",
  "marketplace.plugin.plaud.prompt.latest": "Ringkas rekaman terbaru saya.",
  "marketplace.plugin.plaud.prompt.search": "Cari rekaman dari minggu ini yang menyebut anggaran.",
  "marketplace.plugin.plaud.prompt.notes":
    "Buat draf catatan rapat dari rekaman kemarin, lengkap dengan keputusan dan tindak lanjut.",
  "marketplace.plugin.postman.tagline": "Koleksi API dan ruang kerja",
  "marketplace.plugin.postman.description":
    "Postman memungkinkan agen membaca dan memperbarui ruang kerja, koleksi, lingkungan, dan spesifikasi API di akun Postman pengguna. Setiap pengguna masuk ke akun Postman sendiri melalui browser.",
  "marketplace.plugin.postman.app":
    "Akses ruang kerja, koleksi, lingkungan, dan spesifikasi melalui server MCP Postman dengan proses masuk di browser.",
  "marketplace.plugin.postman.prompt.collections": "Tampilkan koleksi di ruang kerja tim saya.",
  "marketplace.plugin.postman.prompt.document": "Tulis dokumentasi untuk permintaan di koleksi Payments API saya.",
  "marketplace.plugin.profound.tagline": "Analitik visibilitas di pencarian AI",
  "marketplace.plugin.profound.description":
    "Profound memungkinkan agen membaca bagaimana sebuah merek muncul di mesin jawaban AI, termasuk data visibilitas, kutipan, dan prompt. Setiap pengguna masuk ke akun Profound sendiri melalui browser.",
  "marketplace.plugin.profound.app":
    "Laporan visibilitas, kutipan, dan prompt melalui server MCP Profound dengan proses masuk di browser.",
  "marketplace.plugin.profound.prompt.visibility":
    "Bagaimana perubahan visibilitas merek kita dalam jawaban AI bulan ini?",
  "marketplace.plugin.profound.prompt.citations":
    "Domain mana yang paling sering dikutip dalam jawaban tentang kategori kita?",
  "marketplace.plugin.profound.prompt.competitors": "Bandingkan visibilitas kita dengan tiga pesaing teratas.",
  "marketplace.plugin.public.tagline": "Akun sekuritas dan perdagangan",
  "marketplace.plugin.public.description":
    "Public memungkinkan agen membaca akun, portofolio, riwayat order, dan kuotasi pasar milik pelanggan Public, serta meninjau dan membuat order. Setiap pengguna masuk ke akun Public sendiri melalui browser, dan order yang dibuat melaluinya adalah order sungguhan dengan uang sungguhan.",
  "marketplace.plugin.public.app":
    "Akun, portofolio, data pasar, dan order melalui server MCP Public dengan proses masuk di browser.",
  "marketplace.plugin.public.prompt.portfolio": "Ringkas portofolio Public saya dan pergerakannya hari ini.",
  "marketplace.plugin.public.prompt.quotes": "Berapa kuotasi terbaru untuk AAPL dan MSFT?",
  "marketplace.plugin.public.prompt.orders": "Order saya mana yang terisi minggu ini?",
  "marketplace.plugin.pylon.tagline": "Masalah dukungan pelanggan",
  "marketplace.plugin.pylon.description":
    "Pylon memungkinkan agen mencari dan memperbarui masalah dukungan, akun, dan kontak di ruang kerja Pylon milik pengguna yang masuk. Admin Pylon harus mengaktifkan akses MCP untuk ruang kerja tersebut terlebih dahulu.",
  "marketplace.plugin.pylon.app":
    "Masalah dukungan, akun, dan kontak melalui server MCP Pylon dengan proses masuk di browser.",
  "marketplace.plugin.pylon.prompt.waiting": "Masalah prioritas tinggi mana yang masih menunggu balasan kita?",
  "marketplace.plugin.pylon.prompt.accountIssues": "Ringkas masalah yang masih terbuka untuk akun Acme.",
  "marketplace.plugin.pylon.prompt.draftReply": "Buat draf balasan untuk masalah terbaru tentang kesalahan saat login.",
  "marketplace.plugin.qonto.tagline": "Perbankan dan kartu bisnis",
  "marketplace.plugin.qonto.description":
    "Qonto memungkinkan agen membaca rekening bisnis, saldo, kartu, dan transaksi, serta bertindak pada data Qonto sesuai izin pengguna yang masuk. Setiap pengguna masuk ke akun Qonto sendiri melalui browser.",
  "marketplace.plugin.qonto.app":
    "Rekening, kartu, dan transaksi melalui server MCP Qonto dengan proses masuk di browser.",
  "marketplace.plugin.qonto.prompt.balances": "Berapa saldo setiap rekening Qonto saya?",
  "marketplace.plugin.qonto.prompt.missingReceipts": "Tampilkan transaksi kartu bulan lalu yang tidak memiliki struk.",
  "marketplace.plugin.qonto.prompt.spendCategories": "Ringkas pengeluaran kita per kategori pada kuartal ini.",
  "marketplace.plugin.quo.tagline": "Panggilan dan SMS bisnis",
  "marketplace.plugin.quo.description":
    "Quo (sebelumnya OpenPhone) memungkinkan agen membaca panggilan, SMS, transkrip panggilan, dan kontak di ruang kerja Quo milik pengguna yang masuk, serta mengirim pesan. Setiap pengguna masuk ke akun Quo sendiri melalui browser.",
  "marketplace.plugin.quo.app":
    "Panggilan, pesan, transkrip, dan kontak melalui server MCP Quo dengan proses masuk di browser.",
  "marketplace.plugin.quo.prompt.missedCalls": "Ringkas panggilan yang saya lewatkan kemarin.",
  "marketplace.plugin.quo.prompt.lastCall": "Apa yang dikatakan pelanggan dalam panggilan terakhir saya dengan Jordan?",
  "marketplace.plugin.quo.prompt.draftText": "Buat draf balasan SMS untuk pesan terbaru yang belum dibaca.",
  "marketplace.plugin.raindrop.tagline": "Bookmark dan sorotan",
  "marketplace.plugin.raindrop.description":
    "Raindrop.io memungkinkan agen mencari, menyimpan, dan menata bookmark, koleksi, tag, dan sorotan milik pengguna yang masuk. Server MCP ini masih dalam tahap beta dan memerlukan paket Raindrop.io Pro.",
  "marketplace.plugin.raindrop.app":
    "Bookmark, koleksi, tag, dan sorotan melalui server MCP Raindrop.io dengan proses masuk di browser.",
  "marketplace.plugin.raindrop.prompt.findSaved": "Cari artikel tersimpan saya tentang performa TypeScript.",
  "marketplace.plugin.raindrop.prompt.untagged": "Bookmark mana di koleksi Unsorted saya yang tidak memiliki tag?",
  "marketplace.plugin.raindrop.prompt.highlights": "Ringkas sorotan yang saya simpan bulan ini.",
  "marketplace.plugin.ramp.tagline": "Pengeluaran, kartu, dan tagihan",
  "marketplace.plugin.ramp.description":
    "Ramp memungkinkan agen bekerja dengan data pengeluaran seperti transaksi, kartu, dan tagihan atas nama pengguna yang masuk, sesuai izin pengguna tersebut. Saat masuk, pengguna memilih akses penuh atau hanya baca.",
  "marketplace.plugin.ramp.app":
    "Transaksi, kartu, dan tagihan melalui server MCP Ramp dengan proses masuk di browser.",
  "marketplace.plugin.ramp.prompt.missingReceipts": "Transaksi kartu saya bulan ini yang mana yang belum ada struknya?",
  "marketplace.plugin.ramp.prompt.departmentSpend":
    "Ringkas pengeluaran kartu perusahaan per departemen untuk kuartal lalu.",
  "marketplace.plugin.ramp.prompt.bills": "Tagihan mana yang jatuh tempo dalam dua minggu ke depan?",
  "marketplace.plugin.readai.tagline": "Laporan dan transkrip rapat",
  "marketplace.plugin.readai.description":
    "Read AI memungkinkan agen mencari dan membaca laporan rapat, ringkasan, transkrip, dan tindak lanjut milik pengguna yang masuk. Setiap pengguna masuk ke akun Read AI sendiri melalui browser.",
  "marketplace.plugin.readai.app":
    "Laporan rapat, transkrip, dan tindak lanjut melalui server MCP Read AI dengan proses masuk di browser.",
  "marketplace.plugin.readai.prompt.yesterday": "Ringkas rapat saya kemarin.",
  "marketplace.plugin.readai.prompt.actionItems": "Tindak lanjut apa saja yang ditugaskan kepada saya minggu ini?",
  "marketplace.plugin.readai.prompt.decision":
    "Apa keputusan kita tentang tanggal peluncuran dalam rapat sinkronisasi produk terakhir?",
  "marketplace.plugin.readwise.tagline": "Sorotan dan bacaan tersimpan",
  "marketplace.plugin.readwise.description":
    "Readwise memungkinkan agen mencari sorotan milik pengguna yang masuk dan membaca dokumen yang disimpan di Readwise Reader. Setiap pengguna masuk ke akun Readwise sendiri melalui browser.",
  "marketplace.plugin.readwise.app":
    "Sorotan dan dokumen Reader melalui server MCP Readwise dengan proses masuk di browser.",
  "marketplace.plugin.readwise.prompt.topicHighlights": "Cari sorotan saya tentang pembentukan kebiasaan.",
  "marketplace.plugin.readwise.prompt.unread": "Apa yang saya simpan ke Reader minggu ini tetapi belum saya baca?",
  "marketplace.plugin.readwise.prompt.bookSummary": "Ringkas sorotan dari buku terakhir yang selesai saya baca.",
  "marketplace.plugin.refero.tagline": "Referensi desain UI",
  "marketplace.plugin.refero.description":
    "Refero memungkinkan agen mencari di pustaka layar, alur, dan gaya dari aplikasi dan situs web nyata sebagai referensi desain. Diperlukan langganan Refero Pro.",
  "marketplace.plugin.refero.app":
    "Pencarian referensi desain melalui server MCP Refero dengan proses masuk di browser.",
  "marketplace.plugin.refero.prompt.onboarding": "Cari layar orientasi pengguna baru dari aplikasi fintech.",
  "marketplace.plugin.refero.prompt.pricing": "Tunjukkan halaman harga yang memiliki pilihan bulanan dan tahunan.",
  "marketplace.plugin.refero.prompt.emptyStates": "Cari desain tampilan kosong untuk aplikasi pengelola tugas.",
  "marketplace.plugin.restream.tagline": "Siaran langsung dan rekaman",
  "marketplace.plugin.restream.description":
    "Restream memungkinkan agen membaca dan mengelola acara siaran, tujuan, rekaman, klip, dan analitik siaran di akun pengguna yang masuk. Setiap pengguna masuk ke akun Restream sendiri melalui browser.",
  "marketplace.plugin.restream.app":
    "Acara, tujuan, rekaman, dan analitik melalui server MCP Restream dengan proses masuk di browser.",
  "marketplace.plugin.restream.prompt.upcoming": "Tampilkan siaran terjadwal saya yang akan datang.",
  "marketplace.plugin.restream.prompt.viewers":
    "Tujuan saya mana yang paling banyak ditonton pada siaran terakhir saya?",
  "marketplace.plugin.restream.prompt.recordings": "Cari rekaman siaran saya dari minggu lalu.",
  "marketplace.plugin.riverside.tagline": "Rekaman, klip, dan transkrip",
  "marketplace.plugin.riverside.description":
    "Riverside memungkinkan agen mencari transkrip rekaman, membuat klip, dan mengedit rekaman di studio milik pengguna yang masuk. Diperlukan paket Riverside Grow atau yang lebih tinggi.",
  "marketplace.plugin.riverside.app":
    "Rekaman, klip, dan transkrip melalui server MCP Riverside dengan proses masuk di browser.",
  "marketplace.plugin.riverside.prompt.findTopic": "Cari bagian saat tamu saya membahas harga di episode minggu lalu.",
  "marketplace.plugin.riverside.prompt.clipIdeas": "Sarankan tiga klip pendek dari rekaman terbaru saya.",
  "marketplace.plugin.riverside.prompt.transcriptSummary": "Ringkas transkrip rekaman terbaru saya.",
  "marketplace.plugin.roam.tagline": "Catatan graf dan halaman",
  "marketplace.plugin.roam.description":
    "Roam Research memungkinkan agen mencari, membaca, dan menambahkan blok serta halaman di graf Roam milik pengguna yang masuk. Setiap pengguna masuk ke akun Roam sendiri melalui browser.",
  "marketplace.plugin.roam.app":
    "Pencarian graf, halaman, dan blok melalui server MCP Roam Research dengan proses masuk di browser.",
  "marketplace.plugin.roam.prompt.dailyNotes": "Apa yang saya tulis di catatan harian saya minggu ini?",
  "marketplace.plugin.roam.prompt.backlinks": "Cari semua blok yang menautkan ke [[Project Atlas]].",
  "marketplace.plugin.roam.prompt.addNotes": "Tambahkan blok berisi catatan rapat hari ini ke halaman harian saya.",
  "marketplace.plugin.runpod.tagline": "Pod GPU dan serverless",
  "marketplace.plugin.runpod.description":
    "Runpod memungkinkan agen menampilkan daftar dan mengelola pod, endpoint serverless, templat, dan volume jaringan di akun pengguna yang masuk. Pod dan endpoint yang dibuat agen menggunakan kredit akun.",
  "marketplace.plugin.runpod.app":
    "Pod, endpoint serverless, templat, dan volume melalui server MCP Runpod dengan proses masuk di browser.",
  "marketplace.plugin.runpod.prompt.runningPods": "Tampilkan pod saya yang sedang berjalan beserta jenis GPU-nya.",
  "marketplace.plugin.runpod.prompt.volumes": "Volume jaringan apa saja yang saya punya, dan di pusat data mana?",
  "marketplace.plugin.runpod.prompt.templates": "Tunjukkan templat yang sudah saya buat.",
  "marketplace.plugin.runway.tagline": "Pembuatan gambar dan video AI",
  "marketplace.plugin.runway.description":
    "Runway memungkinkan agen membuat gambar dan video dengan model Runway di akun pengguna yang masuk. Setiap pembuatan menggunakan kredit akun.",
  "marketplace.plugin.runway.app":
    "Pembuatan gambar dan video melalui server MCP Runway dengan proses masuk di browser.",
  "marketplace.plugin.runway.prompt.productImage": "Buat gambar produk persegi berupa mug keramik di atas meja kayu.",
  "marketplace.plugin.runway.prompt.shortVideo": "Buat video 5 detik tentang perahu kertas di tengah hujan.",
  "marketplace.plugin.runway.prompt.imageToVideo":
    "Ubah gambar ini menjadi video pendek dengan gerakan geser kamera yang lambat.",
  "marketplace.plugin.ryze.tagline": "Analitik kampanye iklan",
  "marketplace.plugin.ryze.description":
    "Ryze AI memungkinkan agen membaca dan menganalisis kinerja kampanye Google Ads dan Meta Ads di akun iklan yang dihubungkan pengguna yang masuk ke Ryze AI.",
  "marketplace.plugin.ryze.app":
    "Analitik Google Ads dan Meta Ads melalui server MCP Ryze AI dengan proses masuk di browser.",
  "marketplace.plugin.ryze.prompt.costPerConversion":
    "Kampanye Google Ads mana yang memiliki biaya per konversi tertinggi minggu lalu?",
  "marketplace.plugin.ryze.prompt.metaRoas": "Bandingkan pengeluaran dan ROAS Meta Ads selama 30 hari terakhir.",
  "marketplace.plugin.ryze.prompt.lowPerformers":
    "Set iklan mana yang kinerjanya cukup buruk sehingga perlu saya tinjau?",
  "marketplace.plugin.salesloft.tagline": "Pipeline penjualan dan cadence",
  "marketplace.plugin.salesloft.description":
    "Salesloft memungkinkan agen membaca data orang, akun, cadence, panggilan, dan deal di ruang kerja Salesloft milik pengguna yang masuk. Setiap pengguna masuk ke akun Salesloft sendiri melalui browser.",
  "marketplace.plugin.salesloft.app":
    "Data orang, akun, cadence, panggilan, dan deal melalui server MCP Salesloft dengan proses masuk di browser.",
  "marketplace.plugin.salesloft.prompt.staleDeals": "Deal saya mana yang tidak ada aktivitas selama dua minggu?",
  "marketplace.plugin.salesloft.prompt.callSummary": "Ringkas panggilan terakhir saya dengan akun Acme.",
  "marketplace.plugin.salesloft.prompt.replies": "Siapa saja di cadence saya yang membalas minggu ini?",
  "marketplace.plugin.sanity.tagline": "Kueri konten dan dokumen",
  "marketplace.plugin.sanity.description":
    "Sanity memungkinkan agen menjalankan kueri GROQ, membaca dan mengedit dokumen, serta mencari di dokumentasi Sanity dalam proyek milik pengguna yang masuk. Setiap pengguna masuk ke akun Sanity sendiri melalui browser.",
  "marketplace.plugin.sanity.app":
    "Kueri GROQ, dokumen, dan pencarian dokumentasi melalui server MCP Sanity dengan proses masuk di browser.",
  "marketplace.plugin.sanity.prompt.recentPosts":
    "Tampilkan postingan blog yang terbit bulan ini di dataset produksi saya.",
  "marketplace.plugin.sanity.prompt.groq": "Tulis kueri GROQ untuk semua produk yang tidak memiliki gambar.",
  "marketplace.plugin.sanity.prompt.draftDoc": 'Buat draf dokumen artikel baru berjudul "Spring release notes".',
  "marketplace.plugin.scrapecreators.tagline": "Data publik media sosial",
  "marketplace.plugin.scrapecreators.description":
    "Scrape Creators memungkinkan agen membaca profil, postingan, dan komentar publik dari platform sosial seperti TikTok, Instagram, dan YouTube. Saat masuk, pengguna memasukkan kunci API Scrape Creators di browser, dan setiap permintaan menggunakan kredit akun.",
  "marketplace.plugin.scrapecreators.app":
    "Profil dan postingan publik media sosial melalui server MCP Scrape Creators dengan proses masuk di browser.",
  "marketplace.plugin.scrapecreators.prompt.latestPosts": "Ambil 10 postingan terbaru dari akun Instagram @nasa.",
  "marketplace.plugin.scrapecreators.prompt.followers": "Bandingkan jumlah pengikut TikTok @nike dan @adidas.",
  "marketplace.plugin.scrapecreators.prompt.channelVideos": "Ringkas video terbaru di kanal YouTube MKBHD.",
  "marketplace.plugin.searchatlas.tagline": "Data SEO, konten, dan iklan",
  "marketplace.plugin.searchatlas.description":
    "Search Atlas memungkinkan agen membaca data SEO, audit situs, konten, dan PPC di akun Search Atlas milik pengguna yang masuk.",
  "marketplace.plugin.searchatlas.app":
    "Data SEO, audit situs, konten, dan PPC melalui server MCP Search Atlas dengan proses masuk di browser.",
  "marketplace.plugin.searchatlas.prompt.lostRank":
    "Kata kunci mana untuk situs saya yang peringkatnya turun minggu ini?",
  "marketplace.plugin.searchatlas.prompt.audit": "Ringkas masalah utama dari audit situs terbaru saya.",
  "marketplace.plugin.searchatlas.prompt.outline": "Buat draf kerangka untuk postingan blog tentang SEO lokal.",
  "marketplace.plugin.semrush.tagline": "Data SEO dan lalu lintas",
  "marketplace.plugin.semrush.description":
    "Semrush memungkinkan agen membaca data kata kunci, domain, backlink, dan lalu lintas dengan akun Semrush milik pengguna yang masuk. Permintaan menggunakan unit API akun tersebut.",
  "marketplace.plugin.semrush.app":
    "Data kata kunci, domain, backlink, dan lalu lintas melalui server MCP Semrush dengan proses masuk di browser.",
  "marketplace.plugin.semrush.prompt.competitors": "Domain mana yang bersaing dengan notion.so di pencarian organik?",
  "marketplace.plugin.semrush.prompt.longTail":
    "Cari kata kunci long-tail tentang sepatu lari yang tingkat kesulitannya rendah.",
  "marketplace.plugin.semrush.prompt.backlinks": "Bandingkan profil backlink asana.com dan monday.com.",
  "marketplace.plugin.seranking.tagline": "Data SEO dan audit situs",
  "marketplace.plugin.seranking.description":
    "SE Ranking memungkinkan agen membaca data kata kunci, backlink, pesaing, dan audit situs dengan akun SE Ranking milik pengguna yang masuk.",
  "marketplace.plugin.seranking.app":
    "Data kata kunci, backlink, pesaing, dan audit melalui server MCP SE Ranking dengan proses masuk di browser.",
  "marketplace.plugin.seranking.prompt.rankings": "Bagaimana pergerakan kata kunci yang saya pantau minggu ini?",
  "marketplace.plugin.seranking.prompt.competitorKeywords":
    "Untuk kata kunci apa saja pesaing utama saya mendapat peringkat, sedangkan saya tidak?",
  "marketplace.plugin.seranking.prompt.auditErrors": "Tampilkan kesalahan paling serius dari audit situs terbaru saya.",
  "marketplace.plugin.servicem8.tagline": "Pekerjaan layanan lapangan",
  "marketplace.plugin.servicem8.description":
    "ServiceM8 memungkinkan agen mencari dan memperbarui pekerjaan, klien, penawaran harga, dan jadwal di akun ServiceM8 milik pengguna yang masuk.",
  "marketplace.plugin.servicem8.app":
    "Pekerjaan, klien, penawaran harga, dan penjadwalan melalui server MCP ServiceM8 dengan proses masuk di browser.",
  "marketplace.plugin.servicem8.prompt.tomorrow": "Pekerjaan apa saja yang dijadwalkan besok?",
  "marketplace.plugin.servicem8.prompt.openQuotes":
    "Tampilkan penawaran harga yang dikirim bulan ini dan belum disetujui.",
  "marketplace.plugin.servicem8.prompt.jobNote": "Buat draf catatan pekerjaan untuk perbaikan pipa di 12 King Street.",
  "marketplace.plugin.smartlead.tagline": "Kampanye cold email",
  "marketplace.plugin.smartlead.description":
    "Smartlead memungkinkan agen membaca dan mengelola kampanye email, prospek, dan akun pengirim, serta memeriksa statistik kampanye dan keterkiriman di akun Smartlead milik pengguna yang masuk.",
  "marketplace.plugin.smartlead.app":
    "Kampanye, prospek, dan keterkiriman melalui server MCP Smartlead dengan proses masuk di browser.",
  "marketplace.plugin.smartlead.prompt.replyRates":
    "Kampanye mana yang memiliki tingkat balasan tertinggi minggu lalu?",
  "marketplace.plugin.smartlead.prompt.warmup": "Akun email saya mana yang bermasalah dengan warmup?",
  "marketplace.plugin.smartlead.prompt.draftSequence":
    "Buat draf rangkaian tindak lanjut tiga langkah untuk kampanye baru, tetapi jangan jalankan.",
  "marketplace.plugin.snaptrade.tagline": "Data portofolio sekuritas",
  "marketplace.plugin.snaptrade.description":
    "SnapTrade memungkinkan agen membaca saldo, posisi, order, dan aktivitas akun dari akun sekuritas yang dihubungkan pengguna yang masuk ke SnapTrade. Server ini hanya bisa membaca dan tidak dapat melakukan transaksi.",
  "marketplace.plugin.snaptrade.app":
    "Saldo, posisi, order, dan aktivitas melalui server MCP SnapTrade dengan proses masuk di browser.",
  "marketplace.plugin.snaptrade.prompt.positions": "Ringkas posisi saya di semua akun sekuritas yang terhubung.",
  "marketplace.plugin.snaptrade.prompt.balances": "Berapa uang tunai di setiap akun sekuritas saya?",
  "marketplace.plugin.snaptrade.prompt.activity": "Dividen apa saja yang saya terima bulan lalu?",
  "marketplace.plugin.sonarqube.tagline": "Masalah kualitas dan keamanan kode",
  "marketplace.plugin.sonarqube.description":
    "SonarQube Cloud memungkinkan agen membaca isu, security hotspot, status quality gate, dan metrik untuk proyek di organisasi milik pengguna yang masuk. Alamat ini untuk wilayah EU SonarQube Cloud.",
  "marketplace.plugin.sonarqube.app":
    "Isu, security hotspot, dan quality gate melalui server MCP SonarQube Cloud dengan proses masuk di browser.",
  "marketplace.plugin.sonarqube.prompt.qualityGate": "Apakah quality gate lolos di branch utama proyek saya?",
  "marketplace.plugin.sonarqube.prompt.criticalIssues": "Tampilkan isu kritis di proyek saya yang masih terbuka.",
  "marketplace.plugin.sonarqube.prompt.hotspot":
    "Jelaskan security hotspot terbaru di proyek saya dan sarankan perbaikannya.",
  "marketplace.plugin.spacefast.tagline": "Terbitkan halaman sebagai Spaces",
  "marketplace.plugin.spacefast.description":
    "Spacefast memungkinkan agen menerbitkan situs web, laporan, dan dasbor sebagai Spaces, serta menampilkan daftar dan memperbarui Spaces milik pengguna yang masuk.",
  "marketplace.plugin.spacefast.app":
    "Penerbitan dan pembaruan Space melalui server MCP Spacefast dengan proses masuk di browser.",
  "marketplace.plugin.spacefast.prompt.publishReport": "Terbitkan laporan ini sebagai Space.",
  "marketplace.plugin.spacefast.prompt.listSpaces":
    "Tampilkan Spaces saya dan kapan masing-masing terakhir diperbarui.",
  "marketplace.plugin.spacefast.prompt.bakerySite":
    "Buat situs web satu halaman untuk toko roti saya dan terbitkan sebagai Space.",
  "marketplace.plugin.speko.tagline": "Agen AI suara",
  "marketplace.plugin.speko.description":
    "Speko memungkinkan agen membuat dan mengelola agen AI suara, serta membaca panggilan, sesi, basis pengetahuan, dan evaluasinya di akun Speko milik pengguna yang masuk.",
  "marketplace.plugin.speko.app":
    "Agen suara, panggilan, dan basis pengetahuan melalui server MCP Speko dengan proses masuk di browser.",
  "marketplace.plugin.speko.prompt.listAgents": "Tampilkan agen suara saya beserta nomor teleponnya.",
  "marketplace.plugin.speko.prompt.todayCalls": "Ringkas panggilan yang ditangani agen dukungan saya hari ini.",
  "marketplace.plugin.speko.prompt.draftPrompt":
    "Buat draf system prompt untuk agen suara yang memesan janji temu dokter gigi.",
  "marketplace.plugin.square.tagline": "Pembayaran, pesanan, dan katalog",
  "marketplace.plugin.square.description":
    "Square memungkinkan agen membaca dan mengelola pembayaran, pesanan, item katalog, pelanggan, dan inventaris di akun Square milik penjual yang masuk.",
  "marketplace.plugin.square.app":
    "Pembayaran, pesanan, katalog, dan pelanggan melalui server MCP Square dengan proses masuk di browser.",
  "marketplace.plugin.square.prompt.sales": "Berapa total penjualan saya kemarin?",
  "marketplace.plugin.square.prompt.lowStock": "Item katalog mana yang stoknya menipis?",
  "marketplace.plugin.square.prompt.regulars": "Pelanggan mana yang berkunjung lebih dari lima kali bulan ini?",
  "marketplace.plugin.statsig.tagline": "Feature gate dan eksperimen",
  "marketplace.plugin.statsig.description":
    "Statsig memungkinkan agen mencari feature gate, dynamic config, eksperimen, dan metrik di proyek Statsig, serta menyusun draf perubahan yang tetap tunduk pada aturan peninjauan proyek. Setiap pengguna masuk ke akun Statsig sendiri melalui browser.",
  "marketplace.plugin.statsig.app":
    "Pencarian dan pengeditan feature gate, eksperimen, dan metrik melalui server MCP Statsig dengan proses masuk di browser.",
  "marketplace.plugin.statsig.prompt.staleGates":
    "Feature gate mana yang sudah dirilis penuh lebih dari sebulan dan bisa dibersihkan?",
  "marketplace.plugin.statsig.prompt.experimentResults": "Ringkas hasil eksperimen checkout sejauh ini.",
  "marketplace.plugin.statsig.prompt.gateDraft":
    "Buat draf feature gate baru untuk halaman pencarian beta yang hanya menargetkan pengguna internal.",
  "marketplace.plugin.sunsama.tagline": "Perencanaan harian dan tugas",
  "marketplace.plugin.sunsama.description":
    "Sunsama memungkinkan agen membaca rencana harian, membuat dan memperbarui tugas dan subtugas, serta menatanya ke dalam saluran. Setiap pengguna masuk ke akun Sunsama sendiri melalui browser.",
  "marketplace.plugin.sunsama.app":
    "Pengelolaan rencana harian, tugas, dan subtugas melalui server MCP Sunsama dengan proses masuk di browser.",
  "marketplace.plugin.sunsama.prompt.today": "Apa saja rencana saya hari ini, dan berapa lama waktu yang direncanakan?",
  "marketplace.plugin.sunsama.prompt.backlog": "Tugas mana di backlog saya yang belum ada perkiraan waktunya?",
  "marketplace.plugin.sunsama.prompt.addTask":
    "Tambahkan tugas untuk besok, yaitu meninjau anggaran kuartalan, dengan perkiraan waktu 30 menit.",
  "marketplace.plugin.superhuman.tagline": "Email dan kalender",
  "marketplace.plugin.superhuman.description":
    "Superhuman Mail memungkinkan agen mencari di kotak masuk, membaca utas, membuat draf balasan, dan mencari acara kalender di akun Superhuman yang sedang masuk. Draf muncul di Superhuman Mail untuk ditinjau pengguna.",
  "marketplace.plugin.superhuman.app":
    "Pencarian kotak masuk, pembacaan utas, draf balasan, dan pencarian kalender melalui server MCP Superhuman dengan proses masuk di browser.",
  "marketplace.plugin.superhuman.prompt.inboxSummary": "Ringkas email belum dibaca dari pagi ini yang perlu dibalas.",
  "marketplace.plugin.superhuman.prompt.findThread":
    "Cari utas terbaru dengan agensi desain tentang tanggal peluncuran.",
  "marketplace.plugin.superhuman.prompt.draftReply":
    "Buat draf balasan untuk Anna yang mengusulkan rapat pada Kamis sore.",
  "marketplace.plugin.superme.tagline": "Saran dari orang berpengalaman",
  "marketplace.plugin.superme.description":
    "SuperMe memungkinkan agen mengajukan pertanyaan kepada profil AI yang dilatih para profesional dengan tulisan dan karya mereka sendiri, serta mendapatkan jawaban berdasarkan pengalaman mereka. Setiap pengguna masuk ke akun SuperMe sendiri melalui browser.",
  "marketplace.plugin.superme.app":
    "Pertanyaan ke profil AI para ahli melalui server MCP SuperMe dengan proses masuk di browser.",
  "marketplace.plugin.superme.prompt.pricingAdvice":
    "Tanyakan kepada orang yang pernah menjalankan startup B2B bagaimana mereka menetapkan harga pertama.",
  "marketplace.plugin.superme.prompt.hiring":
    "Apa kata manajer engineering berpengalaman tentang merekrut platform engineer pertama?",
  "marketplace.plugin.superme.prompt.fundraise":
    "Cari orang yang pernah mengumpulkan pendanaan seed dan ringkas saran mereka tentang laporan berkala kepada investor.",
  "marketplace.plugin.supermemory.tagline": "Memori lintas percakapan",
  "marketplace.plugin.supermemory.description":
    "Supermemory memungkinkan agen menyimpan fakta dan preferensi, lalu mengingatnya kembali nanti di percakapan dan alat lain. Setiap pengguna masuk ke akun Supermemory sendiri melalui browser.",
  "marketplace.plugin.supermemory.app":
    "Penyimpanan dan pengingatan memori melalui server MCP Supermemory dengan proses masuk di browser.",
  "marketplace.plugin.supermemory.prompt.recall": "Apa yang Anda ingat tentang preferensi saya untuk tinjauan kode?",
  "marketplace.plugin.supermemory.prompt.save":
    "Ingat bahwa basis data staging akan pindah ke region baru minggu depan.",
  "marketplace.plugin.supermemory.prompt.project": "Apa yang kita putuskan tentang proyek onboarding bulan lalu?",
  "marketplace.plugin.svelte.tagline": "Dokumentasi Svelte dan SvelteKit",
  "marketplace.plugin.svelte.description":
    "Svelte memberi agen dokumentasi terbaru Svelte 5 dan SvelteKit, memeriksa masalah pada komponen Svelte, dan membuat tautan Playground. Tidak perlu akun maupun kunci.",
  "marketplace.plugin.svelte.app":
    "Dokumentasi Svelte, pemeriksaan komponen, dan tautan Playground melalui server MCP Svelte tanpa proses masuk.",
  "marketplace.plugin.svelte.prompt.runes": "Bagaimana cara memigrasikan komponen ini dari store ke runes?",
  "marketplace.plugin.svelte.prompt.autofix": "Periksa masalah pada komponen Svelte ini dan sarankan perbaikannya.",
  "marketplace.plugin.svelte.prompt.load": "Bagaimana cara memuat data di server pada halaman SvelteKit?",
  "marketplace.plugin.syncro.tagline": "Tiket dan aset MSP",
  "marketplace.plugin.syncro.description":
    "Syncro memungkinkan agen membaca dan memperbarui tiket, pelanggan, aset, dan faktur di akun Syncro PSA dan RMM. Setiap pengguna masuk ke akun Syncro sendiri melalui browser.",
  "marketplace.plugin.syncro.app":
    "Akses tiket, pelanggan, aset, dan faktur melalui server MCP Syncro dengan proses masuk di browser.",
  "marketplace.plugin.syncro.prompt.openTickets": "Tiket terbuka mana yang belum diperbarui selama tiga hari?",
  "marketplace.plugin.syncro.prompt.customerAssets":
    "Tampilkan daftar aset pelanggan Acme Dental beserta waktu check-in terakhirnya.",
  "marketplace.plugin.syncro.prompt.ticketNote":
    "Buat draf catatan pada tiket printer yang merangkum langkah yang sudah dilakukan sejauh ini.",
  "marketplace.plugin.tableau.tagline": "Analitik Tableau Cloud",
  "marketplace.plugin.tableau.description":
    "Tableau memungkinkan agen menemukan sumber data yang dipublikasikan, mengueri sumber tersebut, serta membaca workbook, view, dan metrik Pulse di Tableau Cloud dengan izin pengguna yang sedang masuk. Setiap pengguna masuk ke situs Tableau Cloud sendiri melalui browser.",
  "marketplace.plugin.tableau.app":
    "Kueri sumber data, pencarian workbook dan view, serta metrik Pulse melalui server MCP Tableau dengan proses masuk di browser.",
  "marketplace.plugin.tableau.prompt.salesRegion":
    "Wilayah mana yang penjualannya paling tinggi pada kuartal lalu di sumber data Superstore?",
  "marketplace.plugin.tableau.prompt.findDashboard":
    "Temukan dasbor tentang churn pelanggan dan beri tahu saya siapa pemiliknya.",
  "marketplace.plugin.tableau.prompt.metricTrend":
    "Bagaimana perubahan metrik pengguna aktif mingguan selama sebulan terakhir?",
  "marketplace.plugin.tavily.tagline": "Pencarian web untuk agen",
  "marketplace.plugin.tavily.description":
    "Tavily memungkinkan agen mencari di web, mengekstrak isi halaman, serta merayapi atau memetakan situs. Setiap pengguna masuk ke akun Tavily sendiri melalui browser, dan pencarian menggunakan kredit akun tersebut.",
  "marketplace.plugin.tavily.app":
    "Pencarian web, ekstraksi halaman, dan perayapan situs melalui server MCP Tavily dengan proses masuk di browser.",
  "marketplace.plugin.tavily.prompt.news":
    "Cari berita minggu ini tentang regulasi AI Uni Eropa dan rangkum beserta sumbernya.",
  "marketplace.plugin.tavily.prompt.extract": "Ekstrak tabel harga dari halaman harga vendor.",
  "marketplace.plugin.tavily.prompt.siteMap":
    "Petakan situs dokumentasi dan tampilkan daftar halaman tentang autentikasi.",
  "marketplace.plugin.tessie.tagline": "Data kendaraan Tesla",
  "marketplace.plugin.tessie.description":
    "Tessie memungkinkan agen membaca kondisi kendaraan Tesla pengguna, seperti baterai, pengisian daya, lokasi, dan riwayat perjalanan, serta mengirim perintah kendaraan yang diizinkan akun tersebut. Setiap pengguna terhubung dengan token akses dari akun Tessie sendiri. Token tersebut dapat mengendalikan kendaraan, jadi berikan hanya kepada agen yang Anda percayai.",
  "marketplace.plugin.tessie.app":
    "Kondisi kendaraan, riwayat perjalanan, dan perintah kendaraan melalui server MCP Tessie dengan token akses.",
  "marketplace.plugin.tessie.prompt.battery": "Berapa level baterai dan sisa jarak tempuh mobil saya saat ini?",
  "marketplace.plugin.tessie.prompt.drives":
    "Rangkum perjalanan saya minggu lalu, beserta jarak dan energi yang terpakai.",
  "marketplace.plugin.tessie.prompt.charging": "Berapa banyak saya mengisi daya di rumah bulan ini?",
  "marketplace.plugin.tinyfish.tagline": "Pencarian dan penjelajahan web",
  "marketplace.plugin.tinyfish.description":
    "TinyFish memungkinkan agen mencari di web, mengambil halaman, dan menjalankan agen browser yang menjelajahi situs serta mengekstrak data. Setiap pengguna masuk ke akun TinyFish sendiri melalui browser, dan penggunaan browser serta agen memakai kredit akun tersebut.",
  "marketplace.plugin.tinyfish.app":
    "Pencarian web, pengambilan halaman, dan agen browser melalui server MCP TinyFish dengan proses masuk di browser.",
  "marketplace.plugin.tinyfish.prompt.comparePrices":
    "Bandingkan harga yang tercantum untuk model laptop ini di tiga situs ritel.",
  "marketplace.plugin.tinyfish.prompt.extractList":
    "Kumpulkan nama dan tanggal acara mendatang dari situs konferensi ini.",
  "marketplace.plugin.tinyfish.prompt.search": "Cari ulasan terbaru tentang meja berdiri dan rangkum.",
  "marketplace.plugin.tradingview.tagline": "Data dan analitik pasar",
  "marketplace.plugin.tradingview.description":
    "TradingView memungkinkan agen membaca data dan analitik pasar untuk simbol, seperti harga dan indikator teknikal, dengan akun TradingView yang sedang masuk. Plugin ini tidak melakukan transaksi perdagangan.",
  "marketplace.plugin.tradingview.app":
    "Data pasar dan analisis teknikal melalui server MCP TradingView dengan proses masuk di browser.",
  "marketplace.plugin.tradingview.prompt.symbolOverview":
    "Beri saya gambaran pergerakan harga AAPL selama sebulan terakhir.",
  "marketplace.plugin.tradingview.prompt.indicators":
    "Apa yang ditunjukkan RSI dan moving average untuk BTCUSD pada grafik harian?",
  "marketplace.plugin.tradingview.prompt.compare": "Bandingkan kinerja S&P 500 dan Nasdaq 100 sejak awal tahun.",
  "marketplace.plugin.transcriptapi.tagline": "Transkrip YouTube",
  "marketplace.plugin.transcriptapi.description":
    "TranscriptAPI memungkinkan agen mengambil transkrip video YouTube serta mencari video dan channel YouTube. Setiap pengguna masuk ke akun TranscriptAPI sendiri melalui browser, dan permintaan menggunakan kredit akun tersebut.",
  "marketplace.plugin.transcriptapi.app":
    "Transkrip YouTube dan pencarian video melalui server MCP TranscriptAPI dengan proses masuk di browser.",
  "marketplace.plugin.transcriptapi.prompt.summarizeVideo":
    "Ambil transkrip video YouTube ini dan rangkum poin utamanya.",
  "marketplace.plugin.transcriptapi.prompt.quotes":
    "Temukan apa yang dikatakan pembicara tentang harga dalam ceramah ini, beserta stempel waktunya.",
  "marketplace.plugin.transcriptapi.prompt.channelVideos":
    "Tampilkan daftar video terbaru dari channel ini beserta topiknya.",
  "marketplace.plugin.truthifi.tagline": "Wawasan akun investasi",
  "marketplace.plugin.truthifi.description":
    "Truthifi memungkinkan agen membaca akun investasi pengguna yang sudah ditautkan, beserta kepemilikan aset, biaya, dan kinerjanya. Aksesnya hanya baca, dan setiap pengguna masuk ke akun Truthifi sendiri melalui browser.",
  "marketplace.plugin.truthifi.app":
    "Data akun investasi dengan akses hanya baca melalui server MCP Truthifi dengan proses masuk di browser.",
  "marketplace.plugin.truthifi.prompt.allocation": "Bagaimana alokasi aset saya saat ini di semua akun?",
  "marketplace.plugin.truthifi.prompt.fees": "Reksa dana saya yang mana yang biayanya paling tinggi?",
  "marketplace.plugin.truthifi.prompt.performance":
    "Bagaimana kinerja portofolio saya tahun ini dibandingkan tahun lalu?",
  "marketplace.plugin.turso.tagline": "Basis data Turso Cloud",
  "marketplace.plugin.turso.description":
    "Turso memungkinkan agen melihat daftar dan mengelola basis data di akun Turso Cloud serta menjalankan SQL padanya. Setiap pengguna masuk ke akun Turso sendiri melalui browser.",
  "marketplace.plugin.turso.app":
    "Pengelolaan basis data dan kueri SQL melalui server MCP Turso dengan proses masuk di browser.",
  "marketplace.plugin.turso.prompt.listDbs":
    "Tampilkan daftar basis data Turso saya beserta region tempatnya berjalan.",
  "marketplace.plugin.turso.prompt.schema": "Tampilkan skema tabel di basis data aplikasi.",
  "marketplace.plugin.turso.prompt.query":
    "Berapa pengguna yang mendaftar dalam tujuh hari terakhir, berdasarkan tabel users?",
  "marketplace.plugin.twilioDocs.tagline": "Dokumentasi API Twilio",
  "marketplace.plugin.twilioDocs.description":
    "Twilio Docs memungkinkan agen menelusuri dokumentasi Twilio dan membaca skema parameter lengkap untuk operasi API Twilio, seperti Messaging, Voice, dan Verify. Tidak perlu akun maupun kunci.",
  "marketplace.plugin.twilioDocs.app":
    "Dokumentasi Twilio dan pencarian skema API melalui server MCP Twilio tanpa proses masuk.",
  "marketplace.plugin.twilioDocs.prompt.sendSms":
    "Parameter apa yang dibutuhkan API Twilio untuk mengirim SMS dengan status callback?",
  "marketplace.plugin.twilioDocs.prompt.verify":
    "Bagaimana cara memulai dan memeriksa verifikasi telepon dengan Twilio Verify?",
  "marketplace.plugin.twilioDocs.prompt.a2p": "Apa yang perlu saya daftarkan untuk pengiriman pesan A2P 10DLC di AS?",
  "marketplace.plugin.typeform.tagline": "Formulir dan respons",
  "marketplace.plugin.typeform.description":
    "Typeform memungkinkan agen membuat dan mengedit formulir, serta membaca dan menganalisis respons formulir di akun yang sedang masuk. Setiap pengguna masuk ke akun Typeform sendiri melalui browser.",
  "marketplace.plugin.typeform.app":
    "Pembuatan formulir dan analisis respons melalui server MCP Typeform dengan proses masuk di browser.",
  "marketplace.plugin.typeform.prompt.summarizeResponses": "Rangkum respons formulir masukan pelanggan bulan ini.",
  "marketplace.plugin.typeform.prompt.draftForm": "Buat draf formulir pendaftaran acara berisi lima pertanyaan.",
  "marketplace.plugin.typeform.prompt.lowScores": "Responden mana yang memberi skor di bawah 6, dan apa kata mereka?",
  "marketplace.plugin.typefully.tagline": "Draf postingan media sosial",
  "marketplace.plugin.typefully.description":
    "Typefully memungkinkan agen menulis dan mengedit draf, mengelola antrean posting, serta menjadwalkan postingan untuk akun media sosial pengguna yang sedang masuk. Setiap pengguna masuk ke akun Typefully sendiri melalui browser.",
  "marketplace.plugin.typefully.app":
    "Penulisan draf, pengelolaan antrean, dan penjadwalan melalui server MCP Typefully dengan proses masuk di browser.",
  "marketplace.plugin.typefully.prompt.threadDraft":
    "Buat draf utas tentang apa yang kami rilis minggu ini dari catatan rilis ini.",
  "marketplace.plugin.typefully.prompt.queue": "Postingan apa saja yang ada di antrean saya untuk tujuh hari ke depan?",
  "marketplace.plugin.typefully.prompt.rewrite": "Tulis ulang draf terbaru saya agar lebih pendek dan jelas.",
  "marketplace.plugin.ubersuggest.tagline": "Riset kata kunci SEO",
  "marketplace.plugin.ubersuggest.description":
    "Ubersuggest memungkinkan agen membaca ide kata kunci, volume pencarian, trafik domain, backlink, dan data audit situs. Aksesnya hanya baca, dan setiap pengguna masuk ke akun Ubersuggest sendiri melalui browser.",
  "marketplace.plugin.ubersuggest.app":
    "Data kata kunci, trafik, backlink, dan audit situs melalui server MCP NP Digital dengan proses masuk di browser.",
  "marketplace.plugin.ubersuggest.prompt.keywords":
    "Cari ide kata kunci untuk perangkat lunak manajemen proyek beserta volume pencariannya.",
  "marketplace.plugin.ubersuggest.prompt.competitor":
    "Apa saja halaman teratas domain pesaing berdasarkan perkiraan trafik?",
  "marketplace.plugin.ubersuggest.prompt.backlinks": "Rangkum backlink situs saya dan domain perujuk terkuatnya.",
  "marketplace.plugin.upwork.tagline": "Pekerjaan dan talenta lepas",
  "marketplace.plugin.upwork.description":
    "Upwork memungkinkan agen mencari pekerjaan dan pekerja lepas, membuat draf lowongan, serta meninjau proposal dan kontrak di akun Upwork yang sedang masuk. Setiap pengguna masuk ke akun Upwork sendiri melalui browser.",
  "marketplace.plugin.upwork.app":
    "Pencarian pekerjaan dan talenta, draf lowongan, serta peninjauan proposal melalui server MCP Upwork dengan proses masuk di browser.",
  "marketplace.plugin.upwork.prompt.findTalent":
    "Cari developer React lepas dengan ulasan bagus dan tarif di bawah $80 per jam.",
  "marketplace.plugin.upwork.prompt.draftJob": "Buat draf lowongan untuk proyek desain logo selama dua minggu.",
  "marketplace.plugin.upwork.prompt.proposals":
    "Rangkum proposal untuk pekerjaan entri data saya dan buat peringkatnya.",
  "marketplace.plugin.videogen.tagline": "Pembuatan video AI",
  "marketplace.plugin.videogen.description":
    "VideoGen memungkinkan agen membuat video, gambar, sulih suara, dan musik dari naskah atau prompt di akun VideoGen yang sedang masuk. Setiap pengguna masuk ke akun VideoGen sendiri melalui browser.",
  "marketplace.plugin.videogen.app":
    "Pembuatan video, gambar, dan sulih suara melalui server MCP VideoGen dengan proses masuk di browser.",
  "marketplace.plugin.videogen.prompt.explainer": "Buat video penjelasan berdurasi 60 detik dari deskripsi produk ini.",
  "marketplace.plugin.videogen.prompt.voiceover":
    "Buat sulih suara untuk naskah ini dengan suara yang tenang dan jelas.",
  "marketplace.plugin.videogen.prompt.socialClip":
    "Ubah postingan blog ini menjadi video vertikal pendek untuk media sosial.",
  "marketplace.plugin.vidiq.tagline": "Riset dan analitik YouTube",
  "marketplace.plugin.vidiq.description":
    "vidIQ memungkinkan agen membaca statistik channel dan video YouTube, data kata kunci, dan tren. Aksesnya hanya baca, dan setiap pengguna masuk ke akun vidIQ sendiri melalui browser.",
  "marketplace.plugin.vidiq.app":
    "Analitik channel YouTube dan riset kata kunci melalui server MCP vidIQ dengan proses masuk di browser.",
  "marketplace.plugin.vidiq.prompt.topVideos":
    "Video saya yang mana yang paling banyak ditonton dalam 90 hari terakhir?",
  "marketplace.plugin.vidiq.prompt.keywords":
    "Cari ide kata kunci untuk video tentang espresso rumahan beserta tingkat persaingannya.",
  "marketplace.plugin.vidiq.prompt.competitors": "Bandingkan pertumbuhan channel saya dengan dua channel serupa.",
  "marketplace.plugin.webflow.tagline": "Situs dan konten CMS",
  "marketplace.plugin.webflow.description":
    "Webflow memungkinkan agen membaca dan memperbarui situs, halaman, dan koleksi CMS di ruang kerja Webflow yang diizinkan oleh pengguna yang sedang masuk. Setiap pengguna masuk ke akun Webflow sendiri melalui browser.",
  "marketplace.plugin.webflow.app":
    "Pengelolaan situs, halaman, dan CMS melalui server MCP Webflow dengan proses masuk di browser.",
  "marketplace.plugin.webflow.prompt.cmsItems": "Tampilkan daftar item draf di koleksi blog dan kapan terakhir diedit.",
  "marketplace.plugin.webflow.prompt.seoCheck": "Halaman mana di situs saya yang tidak memiliki meta description?",
  "marketplace.plugin.webflow.prompt.draftPost": "Buat draf postingan blog di CMS dari catatan ini.",
  "marketplace.plugin.wellnessproject.tagline": "Data kebugaran dan kesehatan",
  "marketplace.plugin.wellnessproject.description":
    "Wellness Project memungkinkan agen membaca dan mencatat latihan, nutrisi, tidur, metrik tubuh, dan data perangkat wearable di akun yang sedang masuk. Setiap pengguna masuk ke akun Wellness Project sendiri melalui browser.",
  "marketplace.plugin.wellnessproject.app":
    "Data latihan, nutrisi, tidur, dan wearable melalui server MCP Wellness Project dengan proses masuk di browser.",
  "marketplace.plugin.wellnessproject.prompt.trainingWeek":
    "Rangkum volume latihan saya minggu ini dibandingkan minggu lalu.",
  "marketplace.plugin.wellnessproject.prompt.sleepTrend": "Bagaimana perubahan tidur saya selama sebulan terakhir?",
  "marketplace.plugin.wellnessproject.prompt.logWorkout":
    "Catat latihan hari ini: 5 set berisi 5 squat dengan beban 100 kg.",
  "marketplace.plugin.whop.tagline": "Produk digital dan keanggotaan",
  "marketplace.plugin.whop.description":
    "Whop memungkinkan agen membaca dan mengubah data langsung di akun Whop yang sedang masuk, seperti produk, keanggotaan, dan pembayaran, serta menelusuri dokumentasi developer Whop. Setiap pengguna masuk ke akun Whop sendiri melalui browser.",
  "marketplace.plugin.whop.app":
    "Data Whop langsung dan pencarian dokumentasi melalui server MCP Whop dengan proses masuk di browser.",
  "marketplace.plugin.whop.prompt.members": "Berapa keanggotaan aktif yang dimiliki setiap produk saya?",
  "marketplace.plugin.whop.prompt.revenue": "Rangkum pembayaran dari 30 hari terakhir berdasarkan produk.",
  "marketplace.plugin.whop.prompt.apiDocs":
    "Bagaimana cara memverifikasi webhook Whop di aplikasi saya? Periksa dokumentasinya.",
  "marketplace.plugin.windsor.tagline": "Data pemasaran dari banyak sumber",
  "marketplace.plugin.windsor.description":
    "Windsor.ai memungkinkan agen mengueri data pemasaran dan analitik dari sumber yang terhubung ke akun Windsor.ai pengguna, seperti Google Ads, Meta Ads, GA4, dan HubSpot. Setiap pengguna masuk ke akun Windsor.ai sendiri melalui browser.",
  "marketplace.plugin.windsor.app":
    "Kueri data pemasaran dan analitik melalui server MCP Windsor.ai dengan proses masuk di browser.",
  "marketplace.plugin.windsor.prompt.adSpend":
    "Bandingkan belanja iklan dan konversi di Google Ads dan Meta Ads bulan lalu.",
  "marketplace.plugin.windsor.prompt.campaigns":
    "Kampanye mana yang biaya per akuisisinya paling tinggi pada kuartal ini?",
  "marketplace.plugin.windsor.prompt.traffic": "Rangkum sesi GA4 per channel selama 30 hari terakhir.",
  "marketplace.plugin.withings.tagline": "Pengukuran kesehatan",
  "marketplace.plugin.withings.description":
    "Withings memungkinkan agen membaca data berat badan, komposisi tubuh, tekanan darah, tidur, dan aktivitas pengguna, serta mencatat pengukuran setelah pengguna menyetujuinya. Diperlukan keanggotaan Withings+ yang aktif, dan setiap pengguna masuk ke akun Withings sendiri melalui browser.",
  "marketplace.plugin.withings.app":
    "Data berat badan, tekanan darah, tidur, dan aktivitas melalui server MCP Withings dengan proses masuk di browser.",
  "marketplace.plugin.withings.prompt.weightTrend": "Bagaimana perubahan berat badan saya selama tiga bulan terakhir?",
  "marketplace.plugin.withings.prompt.bloodPressure":
    "Rangkum hasil pengukuran tekanan darah saya selama sebulan terakhir untuk dokter saya.",
  "marketplace.plugin.withings.prompt.sleepSteps":
    "Apakah tidur saya lebih nyenyak pada hari ketika saya berjalan lebih dari 8.000 langkah?",
  "marketplace.plugin.wix.tagline": "Situs Wix dan dokumentasi developer",
  "marketplace.plugin.wix.description":
    "Wix memungkinkan agen menelusuri dokumentasi developer Wix, menampilkan daftar situs di akun yang sedang masuk, dan memanggil API Wix pada situs yang dipilih. Setiap pengguna masuk ke akun Wix sendiri melalui browser.",
  "marketplace.plugin.wix.app":
    "Pencarian dokumentasi Wix, pencarian situs, dan panggilan API situs melalui server MCP Wix dengan proses masuk di browser.",
  "marketplace.plugin.wix.prompt.listSites":
    "Tampilkan daftar situs di akun Wix saya dan kapan masing-masing terakhir dipublikasikan.",
  "marketplace.plugin.wix.prompt.apiDocs":
    "Bagaimana cara mengueri produk toko dengan Wix REST API? Tunjukkan contoh permintaannya.",
  "marketplace.plugin.wix.prompt.bookings":
    "Layanan Bookings apa saja yang ditawarkan situs saya, dan berapa biaya masing-masing?",
  "marketplace.plugin.wordpress.tagline": "Situs dan postingan WordPress.com",
  "marketplace.plugin.wordpress.description":
    "WordPress.com memungkinkan agen membaca postingan, halaman, komentar, dan pengaturan situs, serta membuat draf konten di situs milik akun yang sedang masuk. Setiap pengguna masuk ke akun WordPress.com sendiri melalui browser dan memilih akses penuh atau hanya baca.",
  "marketplace.plugin.wordpress.app":
    "Akses situs, postingan, dan komentar melalui server MCP WordPress.com dengan proses masuk di browser.",
  "marketplace.plugin.wordpress.prompt.recentPosts":
    "Tampilkan daftar sepuluh postingan terbaru saya beserta status publikasinya.",
  "marketplace.plugin.wordpress.prompt.comments": "Komentar mana di situs saya yang menunggu moderasi?",
  "marketplace.plugin.wordpress.prompt.draftPost":
    "Buat draf postingan tentang jam buka kami selama musim semi, tetapi jangan publikasikan.",
  "marketplace.plugin.workable.tagline": "Alur rekrutmen dan HR",
  "marketplace.plugin.workable.description":
    "Workable memungkinkan agen mencari lowongan, kandidat, dan tahapan rekrutmen, serta membaca data karyawan dan cuti di akun yang sedang masuk. Izin Workable milik pengguna yang sedang masuk membatasi apa yang dapat dilihat dan dilakukan agen.",
  "marketplace.plugin.workable.app":
    "Akses data lowongan, kandidat, dan HR melalui server MCP Workable dengan proses masuk di browser.",
  "marketplace.plugin.workable.prompt.openJobs":
    "Tampilkan daftar lowongan yang sedang dibuka dan jumlah kandidat di setiap tahap.",
  "marketplace.plugin.workable.prompt.candidateSummary":
    "Rangkum kandidat di tahap wawancara untuk lowongan backend engineer.",
  "marketplace.plugin.workable.prompt.timeOff": "Siapa di tim yang cuti minggu depan?",
  "marketplace.plugin.workos.tagline": "Administrasi autentikasi dan SSO",
  "marketplace.plugin.workos.description":
    "WorkOS memungkinkan agen mengelola organisasi, pengguna, koneksi SSO, dan direktori, serta meninjau aktivitas masuk terbaru di ruang kerja WorkOS yang sedang masuk. Agen bertindak dengan peran dasbor milik pengguna dan menggunakan lingkungan sandbox secara default.",
  "marketplace.plugin.workos.app":
    "Pengelolaan organisasi, pengguna, SSO, dan direktori melalui server MCP WorkOS dengan proses masuk di browser.",
  "marketplace.plugin.workos.prompt.draftSso": "Koneksi SSO mana yang masih berupa draf, dan untuk organisasi mana?",
  "marketplace.plugin.workos.prompt.directorySync": "Direktori mana yang belum disinkronkan dalam seminggu terakhir?",
  "marketplace.plugin.workos.prompt.signInActivity":
    "Tampilkan percobaan masuk yang mencurigakan dalam 24 jam terakhir.",
  "marketplace.plugin.wpvibe.tagline": "Pengelolaan WordPress self-hosted",
  "marketplace.plugin.wpvibe.description":
    "WPVibe memungkinkan agen membaca dan mengedit postingan, media, kolom SEO, data WooCommerce, dan file tema di situs WordPress self-hosted yang menjalankan plugin WPVibe. Setiap pengguna masuk ke akun WPVibe sendiri melalui browser dan memberi otorisasi untuk situsnya.",
  "marketplace.plugin.wpvibe.app":
    "Akses konten, media, dan toko WordPress melalui server MCP WPVibe dengan proses masuk di browser.",
  "marketplace.plugin.wpvibe.prompt.seoAudit": "Postingan terbit mana yang tidak memiliki meta description?",
  "marketplace.plugin.wpvibe.prompt.draftPage":
    "Buat draf halaman Tentang Kami dari catatan ini dan simpan sebagai draf.",
  "marketplace.plugin.wpvibe.prompt.lowStock": "Tampilkan daftar produk WooCommerce yang stoknya kurang dari lima.",
  "marketplace.plugin.ynab.tagline": "Tinjauan anggaran dan pengeluaran",
  "marketplace.plugin.ynab.description":
    "YNAB memungkinkan agen membaca anggaran, kategori, rekening, dan transaksi di akun yang sedang masuk, sehingga agen dapat menjawab pertanyaan tentang pengeluaran dan rencana. Setiap pengguna masuk ke akun YNAB sendiri melalui browser.",
  "marketplace.plugin.ynab.app":
    "Pencarian anggaran, kategori, dan transaksi melalui server MCP YNAB dengan proses masuk di browser.",
  "marketplace.plugin.ynab.prompt.overspent": "Kategori mana yang pengeluarannya melebihi anggaran bulan ini?",
  "marketplace.plugin.ynab.prompt.dining":
    "Berapa pengeluaran saya untuk makan di luar pada masing-masing dari tiga bulan terakhir?",
  "marketplace.plugin.ynab.prompt.uncategorized":
    "Tampilkan daftar transaksi dari dua minggu terakhir yang belum memiliki kategori.",
  "marketplace.plugin.you.tagline": "Pencarian dan riset web",
  "marketplace.plugin.you.description":
    "You.com memungkinkan agen mencari di web, membaca isi halaman, dan menjalankan riset multilangkah dengan sumber yang dikutip. Setiap pengguna masuk ke akun You.com sendiri melalui browser.",
  "marketplace.plugin.you.app":
    "Pencarian web, isi halaman, dan riset melalui server MCP You.com dengan proses masuk di browser.",
  "marketplace.plugin.you.prompt.news": "Apa yang berubah dalam regulasi AI Uni Eropa bulan ini? Cantumkan sumbernya.",
  "marketplace.plugin.you.prompt.compare": "Bandingkan harga terkini tiga penyedia Postgres terkelola terbesar.",
  "marketplace.plugin.you.prompt.readPage": "Baca artikel ini dan rangkum klaim utamanya.",
  "marketplace.plugin.zapier.tagline": "Tindakan di aplikasi terhubung",
  "marketplace.plugin.zapier.description":
    "Zapier memungkinkan agen menjalankan tindakan di aplikasi yang dihubungkan pengguna yang sedang masuk di Zapier, seperti mencari baris spreadsheet atau membuat draf email. Setiap pengguna masuk ke akun Zapier sendiri melalui browser dan memilih tindakan yang dapat digunakan agen.",
  "marketplace.plugin.zapier.app":
    "Tindakan di aplikasi terhubung melalui server MCP Zapier dengan proses masuk di browser.",
  "marketplace.plugin.zapier.prompt.listActions":
    "Tindakan Zapier apa saja yang bisa Anda gunakan untuk saya saat ini?",
  "marketplace.plugin.zapier.prompt.findRow": "Cari baris untuk pesanan 1042 di spreadsheet pesanan saya.",
  "marketplace.plugin.zapier.prompt.draftEmail":
    "Buat draf balasan Gmail untuk pesan terbaru dari tim desain, tetapi jangan kirim.",
  "marketplace.plugin.zoominfo.tagline": "Data perusahaan dan kontak B2B",
  "marketplace.plugin.zoominfo.description":
    "ZoomInfo memungkinkan agen mencari perusahaan dan kontak, memperkaya data akun, dan menemukan sinyal pembelian di data ZoomInfo. Setiap pengguna masuk ke akun ZoomInfo sendiri melalui browser, dan paket serta hak akses akun tersebut membatasi datanya.",
  "marketplace.plugin.zoominfo.app":
    "Pencarian dan pengayaan data perusahaan dan kontak melalui server MCP ZoomInfo dengan proses masuk di browser.",
  "marketplace.plugin.zoominfo.prompt.companyProfile":
    "Beri saya profil Acme Robotics: ukuran, industri, dan pendanaan terbaru.",
  "marketplace.plugin.zoominfo.prompt.findContacts":
    "Cari kepala TI di perusahaan logistik di Polandia dengan lebih dari 500 karyawan.",
  "marketplace.plugin.zoominfo.prompt.intent": "Akun mana di daftar saya yang menunjukkan minat pada alat gudang data?",
  "marketplace.plugin.figma.auth.desktopApp": "Aplikasi desktop Figma",
  "marketplace.plugin.openpanel.hint.mcpToken":
    "OpenPanel Settings → API Clients: buat klien read atau root, lalu salin token MCP-nya.",
  "marketplace.plugin.coinmarketcap.hint.apiKey":
    "Di CoinMarketCap, buka API > Dashboard > API Keys, lalu salin kunci Anda.",
  "marketplace.plugin.hevy.hint.apiKey":
    "Di hevy.com, buka Settings > Developer, lalu buat kunci API. Diperlukan Hevy Pro.",
  "marketplace.plugin.highlevel.hint.token":
    "Di sub-akun HighLevel Anda, buka Settings > Private Integrations, lalu buat token.",
  "marketplace.plugin.highlevel.hint.locationId":
    "Di sub-akun HighLevel Anda, buka Settings > Business Profile, lalu salin Location ID.",
  "marketplace.plugin.hubspot.hint.serviceKey":
    "Di HubSpot, buka Development > Keys > Service keys, buat kunci dengan cakupan CRM yang Anda perlukan, lalu salin. Token akses aplikasi privat juga bisa digunakan.",
  "marketplace.plugin.tessie.hint.accessToken": "Di Tessie, buka Settings > Developer, lalu buat token akses.",
  "marketplace.plugin.outer.tagline": "Aplikasi ter-hosting dengan basis data, login, dan email",
  "marketplace.plugin.outer.description":
    "Outer menjadi host aplikasi yang dibuat agen Anda, lengkap dengan basis data, proses masuk, dan email, di tautan yang dapat Anda bagikan. Agen membuat aplikasi, menulis dan men-deploy kodenya, memeriksa log dan error, serta membatalkan perubahan yang bermasalah. Setiap pengguna masuk ke akun Outer sendiri, dan agen hanya bekerja pada aplikasi di akun tersebut. Di aplikasi tersebut, agen mendapat hak yang sama dengan akun pengguna. Agen juga dapat menghapus aplikasi, memulihkan basis data dari cadangan, menetapkan secret aplikasi dan domain kustom, serta menambahkan kolaborator lewat email.",
  "marketplace.plugin.outer.app":
    "Pembuatan aplikasi, perubahan kode, deploy, log, data, dan rollback melalui server MCP Outer dengan proses masuk di browser.",
  "marketplace.plugin.outer.prompt.rsvpApp":
    "Buat halaman RSVP untuk makan malam ulang tahun saya di Outer, lalu kirimkan tautannya kepada saya.",
  "marketplace.plugin.outer.prompt.appErrors":
    "Periksa error di aplikasi Outer saya dalam sehari terakhir dan perbaiki yang Anda temukan.",
  "marketplace.plugin.outer.prompt.addSignIn":
    "Tambahkan proses masuk ke aplikasi Outer saya agar hanya tim saya yang bisa melihat dasbor.",
  "marketplace.plugin.plugent.tagline": "Analitik, iklan, toko, dan e-faktur Polandia",
  "marketplace.plugin.plugent.description":
    "Plugent menghubungkan agen Anda ke Google Analytics, Search Console, Google Ads, WooCommerce, Allegro, Shopify, BaseLinker, KSeF, dan aplikasi bisnis lainnya melalui satu server MCP. Masuk dengan akun Plugent Anda dan hubungkan setiap aplikasi di sana. Alat yang mengubah data nonaktif sampai Anda mengaktifkannya di Plugent. Plugent menyimpan kunci akses aplikasi yang Anda hubungkan, dan data yang diminta agen Anda melewati servernya.",
  "marketplace.plugin.plugent.app": "Aplikasi bisnis yang Anda hubungkan di akun Plugent Anda.",
  "marketplace.plugin.plugent.prompt.traffic":
    "Bandingkan trafik situs web kami per channel untuk minggu ini dan minggu lalu.",
  "marketplace.plugin.plugent.prompt.orders": "Tampilkan daftar pesanan toko yang sudah dibayar tetapi belum dikirim.",
  "marketplace.plugin.plugent.prompt.invoices": "Rangkum faktur pembelian bulan lalu dari KSeF berdasarkan penjual.",
  "marketplace.plugin.customerioEu.tagline": "Data pesan pelanggan",
  "marketplace.plugin.customerioEu.description":
    "Customer.io EU memungkinkan agen membaca data orang, segmen, kampanye, siaran, dan metrik pesan di ruang kerja yang dipilih pengguna. Setiap pengguna masuk ke akun Customer.io sendiri di wilayah UE melalui browser, dan admin harus mengaktifkan MCP untuk akun tersebut terlebih dahulu. Untuk akun di wilayah AS, gunakan aplikasi Customer.io.",
  "marketplace.plugin.customerioEu.app":
    "Orang, segmen, kampanye, dan metrik pesan melalui server MCP UE Customer.io dengan proses masuk di browser.",
  "marketplace.plugin.customerioEu.prompt.campaigns": "Bagaimana kinerja kampanye Customer.io aktif saya bulan lalu?",
  "marketplace.plugin.customerioEu.prompt.segment": "Berapa banyak orang di segmen pengguna uji coba?",
  "marketplace.plugin.customerioEu.prompt.person": "Tampilkan profil dan pesan terbaru pelanggan ini.",
  "marketplace.plugin.monid.tagline": "Alat data berbayar untuk web, media sosial, dan perusahaan",
  "marketplace.plugin.monid.description":
    "Monid memberi agen Anda satu tempat untuk menemukan dan menjalankan alat data dari banyak penyedia, seperti pencarian web, postingan media sosial, dan data perusahaan. Masuk dengan akun Monid Anda. Pencarian dan pengecekan harga gratis. Setiap alat berbayar yang dijalankan agen memakai saldo Monid Anda, jadi tanyakan harganya kepada agen terlebih dahulu. Permintaan Anda diteruskan melalui Monid ke penyedia alat tersebut.",
  "marketplace.plugin.monid.app":
    "Pencarian, pengecekan harga, dan penggunaan berbayar alat data melalui server MCP Monid dengan proses masuk di browser.",
  "marketplace.plugin.monid.prompt.price":
    "Gunakan Monid untuk menemukan alat yang membaca postingan X dan beri tahu saya harganya. Jangan jalankan.",
  "marketplace.plugin.monid.prompt.posts":
    "Temukan postingan X terbaru tentang agen AI dengan Monid dan rangkum. Beri tahu saya harganya terlebih dahulu.",
  "marketplace.plugin.monid.prompt.tools":
    "Alat data perusahaan apa saja yang ada di Monid, dan berapa harga masing-masing?",
  "marketplace.auth.apiKey": "Kunci API",
  "marketplace.auth.personalApiKey": "Kunci API pribadi",
  "marketplace.auth.createKey": "Buat kunci",
  "marketplace.auth.mcpToken": "Token MCP",
  "marketplace.auth.getToken": "Dapatkan token",
  "marketplace.auth.privateIntegrationToken": "Token Private Integration",
  "marketplace.auth.createToken": "Buat token",
  "marketplace.auth.locationId": "Location ID",
  "marketplace.auth.serviceKey": "Kunci layanan",
  "marketplace.auth.accessToken": "Token akses",
  "marketplace.skill.doc": "SKILL.md",
  "marketplace.try.in": "Coba di {name}",
  "marketplace.skills.yours": "Keahlian Anda",
  "marketplace.skills.seeAll": "Lihat semua",
  "marketplace.skills.seeAllName": "Lihat semua: {name}",
  "marketplace.skills.none": "Belum ada agen yang memiliki keahlian.",
  "marketplace.skills.noneHint":
    "Keahlian mengajarkan satu tugas kepada agen. Tambahkan keahlian di bawah atau buat sendiri.",
  "marketplace.skills.sourceLabel": "Sumber",
  "marketplace.skills.source.all": "Semua",
  "marketplace.skills.source.verified": "Terverifikasi",
  "marketplace.skills.source.public": "Publik",
  "marketplace.skills.source.verifiedLong": "Diverifikasi oleh OpenBot",
  "marketplace.skills.source.publicLong": "Ditinjau oleh OpenBot",
  "marketplace.skills.sortLabel": "Urutkan",
  "marketplace.skills.sortName": "Urutkan: {name}",
  "marketplace.skills.sort.installs": "Paling sering digunakan",
  "marketplace.skills.sort.updated": "Baru diperbarui",
  "marketplace.skills.sort.name": "Nama",
  "marketplace.skills.featured": "Unggulan",
  "marketplace.skills.all": "Semua keahlian",
  "marketplace.skills.count": { other: "{count} keahlian" },
  "marketplace.skills.searchIn": "Cari {name}",
  "marketplace.skills.missing": "Keahlian ini tidak ada di Marketplace.",
  "marketplace.skills.state.off": "Nonaktif",
  "marketplace.skills.state.repair": "Perlu diperbaiki",
  "marketplace.skills.state.update": "Pembaruan tersedia",
  "marketplace.skills.state.modified": "Anda ubah",
  "marketplace.skills.stateOn": "{state} pada {agents}",
  "marketplace.skills.version": "Versi {version}",
  "marketplace.skills.origin.local": "Dibuat di komputer ini",
  "marketplace.skills.origin.workspace": "Di folder agen ini",
  "marketplace.skills.origin.marketplace": "Dari Marketplace · versi {version}",
  "marketplace.skills.origin.github": "Dari GitHub · {repository}",
  "marketplace.skills.github.search": "Cari atau tempel tautan GitHub",
  "marketplace.skills.github.reading": "Mencari keahlian di repositori",
  "marketplace.skills.github.trust":
    "OpenBot belum meninjau keahlian dari GitHub. Baca keahlian sebelum menambahkannya.",
  "marketplace.skills.github.source": "GitHub · {repository} pada {commit}",
  "marketplace.skills.github.open": "GitHub",
  "marketplace.skills.github.openName": "Buka {repository} di GitHub",
  "marketplace.skills.status.notAdded": "Belum ditambahkan",
  "marketplace.skills.status.on": "Pada {agents}",
  "marketplace.skills.status.newAgents": "Pada agen baru",
  "marketplace.skills.agentCount": { other: "{count} agen" },
  "marketplace.skills.allAgents": "semua agen",
  "marketplace.skills.agentsTitle": "Agen · {total}",
  "marketplace.skills.agents.search": "Cari agen",
  "marketplace.skills.agents.searchName": "Cari agen yang memiliki {name}",
  "marketplace.skills.agents.noMatch": "Tidak ada agen yang cocok dengan “{query}”.",
  "marketplace.skills.agents.removeAll": "Hapus semua",
  "marketplace.skills.agents.removeAllName": { other: "Hapus {name} dari semua agen ({count})" },
  "marketplace.skills.agent.toggle": "{name} untuk {agent}",
  "marketplace.skills.agent.remove": "Hapus",
  "marketplace.skills.agent.removeName": "Hapus {name} dari {agent}",
  "marketplace.skills.add": "Tambah",
  "marketplace.skills.addName": "Tambahkan {name} ke agen",
  "marketplace.skills.addToAgents": "Tambahkan ke agen",
  "marketplace.skills.onOf": "Pada {have} dari {total}",
  "marketplace.skills.chooseAgents": "{name} ada pada {agents}. Pilih agen",
  "marketplace.skills.newAgents.choice": "Tambahkan juga ke agen baru",
  "marketplace.skills.newAgents.title": "Agen baru",
  "marketplace.skills.newAgents.description": "Agen yang dibuat nanti mendapat keahlian ini",
  "marketplace.skills.newAgents.inline": "agen baru",
  "marketplace.skills.newAgents.removeName": "Hapus {name} dari agen baru",
  "marketplace.skills.dialog.list": "Agen yang memiliki {name}",
  "marketplace.skills.dialog.search": { other: "Cari di antara {count} agen" },
  "marketplace.skills.dialog.all": { other: "Semua {count} agen" },
  "marketplace.skills.dialog.allMatches": { other: "Semua hasil ({count})" },
  "marketplace.skills.dialog.checked": "{checked} dari {total}",
  "marketplace.skills.dialog.save": "Simpan",
  "marketplace.skills.dialog.saveBoth": "Simpan: tambahkan {added}, hapus {removed}",
  "marketplace.skills.dialog.addTo": "Tambahkan ke {agents}",
  "marketplace.skills.dialog.removeFrom": "Hapus dari {agents}",
  "marketplace.skills.dialog.full": "Batas keahlian tercapai",
  "marketplace.skills.dialog.unread": "Keahlian belum dibaca",
  "marketplace.skills.local.gone": "Saat ini tidak ada agen yang memiliki keahlian ini.",
  "marketplace.skills.library.deleteTitle": "Hapus dari pustaka",
  "marketplace.skills.library.deleteDescription":
    "Menghapus keahlian ini dari pustaka keahlian dan dari semua agen yang memilikinya.",
  "marketplace.skills.library.confirmTitle": "Hapus “{name}”?",
  "marketplace.skills.library.confirmDescription":
    "Keahlian ini akan dihapus dari pustaka keahlian. Jika obrolan alur kerja memilikinya, obrolan itu juga kehilangan keahlian ini. Tindakan ini tidak dapat diurungkan.",
  "marketplace.skills.library.confirm": "Hapus keahlian",
  "marketplace.skills.library.removedFrom": { other: "Dihapus dari {count} agen" },
  "marketplace.skills.library.unused": "Tidak ada pada agen mana pun",
  "marketplace.skills.library.selectAll": "Pilih semua",
  "marketplace.skills.library.deleteCount": { other: "Hapus {count}" },
  "marketplace.skills.library.select": "Pilih {name}",
  "marketplace.skills.library.toDelete": "Keahlian yang akan dihapus",
  "marketplace.skills.library.confirmManyTitle": { other: "Hapus {count} keahlian?" },
  "marketplace.skills.library.confirmManyDescription":
    "Tindakan ini menghapus keahlian ini dari pustaka keahlian. Jika obrolan alur kerja memiliki salah satunya, obrolan itu juga kehilangan keahlian tersebut. Tindakan ini tidak dapat diurungkan.",
  "marketplace.skills.library.confirmMany": { other: "Hapus {count} keahlian" },
  "marketplace.notice.agentAdded": "{name} ditambahkan.",
  "marketplace.notice.agentUpdated": "{name} diperbarui.",
  "marketplace.notice.appConnected": "{name} terhubung.",
  "marketplace.notice.appDisconnected": "Koneksi {name} diputus.",
  "marketplace.notice.serverRemoved": "{name} dihapus.",
  "marketplace.notice.skillInstalled": { other: "{name} dipasang pada {count} agen." },
  "marketplace.notice.skillRemoved": { other: "{name} dihapus dari {count} agen." },
  "marketplace.notice.newAgentsOn": "{name} ditambahkan ke setiap agen baru.",
  "marketplace.notice.newAgentsOff": "{name} tidak lagi ditambahkan ke agen baru.",
  "marketplace.error.skillPartial": "{name} tidak berubah pada agen berikut: {agents}. {reason}",
  "marketplace.error.openLink": "Gagal membuka tautan.",
  "marketplace.error.copyLink": "Gagal menyalin tautan.",
  "marketplace.error.connectNoServer": "Pilih server lokal untuk menghubungkan aplikasi ini.",
  "marketplace.error.installNoServer": "Pilih server lokal untuk memasang plugin.",
  "marketplace.error.installNoAgent": "Pilih agen untuk memasang keahlian plugin ini.",
  "marketplace.error.installLocalOnHost":
    "Pasang {name} di komputer yang menjalankan agen ini. Aplikasinya menjalankan server di komputer tersebut.",
  "marketplace.error.installOnHost":
    "Pasang {name} di komputer yang menjalankan agen ini. Anda perlu masuk ke aplikasi melalui browser.",
  "marketplace.error.appInvalid": "{name} tidak dapat ditambahkan: {reason}",
  "marketplace.error.appNotConnected": "Gagal menghubungkan {name}: {reason}",
  "marketplace.error.uninstallNoServer": "Pilih server lokal untuk menghapus instalasi plugin.",
  "marketplace.error.uninstallPartial": "Sebagian dari {name} gagal dihapus. {failures}",
  "marketplace.error.actionFailed": "Gagal menyelesaikan tindakan di Marketplace. Coba lagi.",
  "marketplace.thisAgent": "agen ini",
  "marketplace.plugin.outlookMail.tagline": "Pencarian email, draf, dan folder",
  "marketplace.plugin.outlookMail.description":
    "Dengan Outlook Mail, agen dapat mencari dan membaca pesan serta percakapan email, menulis dan mengedit draf, mengatur folder, serta menandai pesan sebagai sudah dibaca atau memberinya bendera. Agen hanya dapat mengirim email dengan persetujuan. Agen menulis draf, lalu OpenBot menampilkan penerima, subjek, dan isi email. Email hanya dikirim saat pemilik server atau admin menekan Kirim. Agen tidak dapat menghapus email biasa secara permanen. Mendukung akun pribadi Outlook.com serta akun kerja atau sekolah Microsoft 365 melalui Microsoft Graph langsung dari server ini. Email dari orang lain dapat berisi instruksi untuk agen. Periksa tindakan agen setelah membaca email dari sumber yang tidak tepercaya.",
  "marketplace.plugin.outlookMail.app":
    "Cari dan baca email, buat draf, dan atur folder untuk akun pribadi Outlook.com dan akun Microsoft 365.",
  "marketplace.plugin.outlookMail.prompt.unread": "Ringkas email Outlook hari ini yang belum saya baca.",
  "marketplace.plugin.outlookMail.prompt.search":
    "Cari email terbaru tentang tinjauan triwulanan dan buat daftar tindakan yang masih perlu dilakukan.",
  "marketplace.plugin.outlookMail.prompt.draft": "Tulis draf balasan untuk email terbaru dari manajer saya.",
  "marketplace.plugin.outlookCalendar.tagline": "Jadwal, acara, dan undangan",
  "marketplace.plugin.outlookCalendar.description":
    "Dengan Kalender Outlook, agen dapat melihat daftar kalender, membaca acara mendatang, memeriksa jadwal, membuat, memperbarui, dan membatalkan acara, serta menerima atau menolak undangan. Mendukung akun pribadi Outlook.com serta akun kerja atau sekolah Microsoft 365 melalui Microsoft Graph langsung dari server ini. Undangan acara dari orang lain dapat berisi instruksi untuk agen. Periksa perubahan pada acara bersama.",
  "marketplace.plugin.outlookCalendar.app":
    "Acara kalender, penjadwalan, dan balasan undangan untuk akun pribadi Outlook.com dan akun Microsoft 365.",
  "marketplace.plugin.outlookCalendar.prompt.today": "Apa saja jadwal saya di kalender Outlook hari ini dan besok?",
  "marketplace.plugin.outlookCalendar.prompt.schedule":
    "Jadwalkan rapat koordinasi proyek selama 30 menit besok sore di kalender Outlook saya.",
  "marketplace.plugin.outlookCalendar.prompt.invites": "Tampilkan undangan kalender yang belum saya jawab.",
  "marketplace.plugin.googleSearchConsole.tagline": "Performa penelusuran dan pengindeksan",
  "marketplace.plugin.googleSearchConsole.description":
    "Google Search Console memungkinkan agen membaca performa situs web Anda di Google Penelusuran. Agen dapat menampilkan daftar situs di akun Anda, membaca klik, tayangan, rasio klik, dan posisi rata-rata menurut penelusuran, halaman, negara, perangkat, atau tanggal, serta memeriksa apakah Google telah mengindeks sebuah halaman. Agen hanya dapat membaca: agen tidak dapat mengubah pengaturan, mengirim peta situs, atau meminta Google mengindeks halaman. Setiap pengguna masuk ke akun Google sendiri melalui browser dan menyetujui akses di halaman persetujuan Google. OpenBot memiliki aplikasi masuk Google sendiri sehingga pengguna tidak perlu menyiapkan Google Cloud. Penelusuran dalam laporan ini ditulis oleh orang lain dan dapat berisi instruksi untuk agen. Periksa tindakan agen setelah membacanya.",
  "marketplace.plugin.googleSearchConsole.app":
    "Performa penelusuran dan status indeks halaman situs Anda, hanya baca, dengan login melalui browser.",
  "marketplace.plugin.googleSearchConsole.prompt.searches":
    "Penelusuran apa yang membawa pengunjung terbanyak ke situs saya dalam 28 hari terakhir?",
  "marketplace.plugin.googleSearchConsole.prompt.pages":
    "Halaman mana di situs saya yang kehilangan klik Google paling banyak dibandingkan bulan lalu?",
  "marketplace.plugin.googleSearchConsole.prompt.index":
    "Periksa apakah Google telah mengindeks halaman harga saya, dan jelaskan masalah yang ada.",
  "marketplace.notion.sectionTitle": "Gunakan OpenBot di Notion",
  "marketplace.notion.sectionDescription":
    "Hubungi agen OpenBot langsung dari Notion AI, komentar halaman, dan basis data tugas.",
  "marketplace.notion.ai.title": "Notion AI dan Custom Agents",
  "marketplace.notion.ai.description":
    "Chat dari Notion AI, sebut dengan @ di komentar, dan tugaskan tugas lewat Notion Custom Agent.",
  "marketplace.notion.ai.connectedSummary": {
    other: "{name} · {count} agen",
  },
  "marketplace.notion.ai.connect": "Hubungkan",
  "marketplace.notion.ai.creating": "Membuat…",
  "marketplace.notion.ai.stepsLabel": "Langkah Notion AI",
  "marketplace.notion.ai.stepAgents": "Pilih agen",
  "marketplace.notion.ai.stepAdd": "Tambahkan di Notion",
  "marketplace.notion.ai.chooseTitle": "Pilih agen untuk Notion",
  "marketplace.notion.ai.chooseDescription":
    "Pilih agen yang bisa dihubungi Notion. OpenBot membuat koneksi MCP cloud dengan aplikasi terhubungnya.",
  "marketplace.notion.ai.agentsLabel": "Agen untuk Notion",
  "marketplace.notion.ai.permissionsNote":
    "Mengaktifkan balasan tugas, alat agen bernama, dan aplikasi terhubung. Computer Use dan tautan peer tetap mati.",
  "marketplace.notion.ai.publishTitle": "Publikasikan server ini dulu",
  "marketplace.notion.ai.publishDescription":
    "Notion berjalan di cloud. Aktifkan Publikasikan server ini di Pengaturan server › Anggota.",
  "marketplace.notion.ai.pickAgent": "Pilih minimal satu agen.",
  "marketplace.notion.ai.createFailed": "Tidak dapat membuat koneksi Notion.",
  "marketplace.notion.ai.addTitle": "Tambahkan OpenBot di Notion",
  "marketplace.notion.ai.addDescription": "Tempel URL server dan kunci API ke Notion Custom Agent.",
  "marketplace.notion.ai.serverUrl": "URL server",
  "marketplace.notion.ai.copyUrl": "Salin URL",
  "marketplace.notion.ai.apiKey": "Kunci API",
  "marketplace.notion.ai.copyKey": "Salin kunci",
  "marketplace.notion.ai.apiKeyNote": "Salin sekarang. Gunakan sebagai token Bearer di Notion.",
  "marketplace.notion.ai.step1": "Di Notion, buka Agents › New Agent (atau Custom Agent yang ada).",
  "marketplace.notion.ai.step2":
    "Buka Tools & Access › Add Custom MCP server, tempel URL, lalu tambahkan kunci sebagai Bearer.",
  "marketplace.notion.ai.step3": "Chat di Notion AI, sebut di komentar, atau tugaskan tugas.",
  "marketplace.notion.ai.openNotion": "Buka Notion",
  "marketplace.notion.ai.disconnectTitle": "Putuskan Notion AI?",
  "marketplace.notion.ai.disconnectDescription":
    "Mencabut kunci MCP ini segera. Custom Agents tidak bisa lagi menghubungi OpenBot.",
  "marketplace.notion.ai.disconnectFailed": "Tidak dapat memutuskan Notion AI.",
  "marketplace.notion.webhook.title": "Komentar dan tugas (Webhook)",
  "marketplace.notion.webhook.description": "Balas komentar dan tugas di paket Notion mana saja, tanpa Custom Agents.",
  "marketplace.notion.webhook.connectedSummary": "{agent} · {routine}",
  "marketplace.notion.webhook.setup": "Siapkan",
  "marketplace.notion.webhook.verifyAgain": "Verifikasi lagi",
  "marketplace.notion.webhook.stepsLabel": "Langkah webhook Notion",
  "marketplace.notion.webhook.stepEvents": "Agen dan peristiwa",
  "marketplace.notion.webhook.stepVerify": "Verifikasi di Notion",
  "marketplace.notion.webhook.chooseTitle": "Hubungkan webhook Notion",
  "marketplace.notion.webhook.chooseDescription":
    "Pilih agen dan peristiwa Notion. OpenBot menyaring balasan bot untuk mencegah loop.",
  "marketplace.notion.webhook.agentLabel": "Agen",
  "marketplace.notion.webhook.eventsLabel": "Peristiwa",
  "marketplace.notion.webhook.commentsLabel": "Komentar",
  "marketplace.notion.webhook.commentsHint": "comment.created · melewati balasan bot secara otomatis",
  "marketplace.notion.webhook.tasksLabel": "Pembaruan tugas dan halaman",
  "marketplace.notion.webhook.tasksHint": "page.properties_updated · aktif saat properti atau penerima tugas berubah",
  "marketplace.notion.webhook.pickAgent": "Pilih satu agen.",
  "marketplace.notion.webhook.createFailed": "Tidak dapat membuat rutinitas webhook Notion.",
  "marketplace.notion.webhook.verifyTitle": "Verifikasi di Notion",
  "marketplace.notion.webhook.verifyDescription":
    "Tempel URL webhook di Notion. OpenBot menangkap token verifikasi secara otomatis.",
  "marketplace.notion.webhook.urlLabel": "URL webhook",
  "marketplace.notion.webhook.step1": "Buka Notion Integrations lalu tab Webhooks integrasi Anda.",
  "marketplace.notion.webhook.step2": "Buat langganan dengan URL di atas dan pilih peristiwanya.",
  "marketplace.notion.webhook.step3": "Tunggu token muncul di bawah, lalu tempel di Notion.",
  "marketplace.notion.webhook.waiting": "Menunggu token verifikasi dari Notion…",
  "marketplace.notion.webhook.readyTitle": "Token diterima dan disimpan",
  "marketplace.notion.webhook.openIntegrations": "Buka Notion Integrations",
  "marketplace.notion.webhook.removeTitle": "Hapus webhook Notion?",
  "marketplace.notion.webhook.removeDescription": "Menghapus rutinitas webhook ini dan menghentikan peristiwa Notion.",
  "marketplace.notion.webhook.removeFailed": "Tidak dapat menghapus webhook Notion.",
  "marketplace.notion.webhook.routineCommentsName": "Komentar Notion",
  "marketplace.notion.webhook.routineTasksName": "Tugas Notion",
  "marketplace.notion.webhook.routineInstruction":
    "Peristiwa webhook Notion diterima. Gunakan alat Notion untuk mengambil halaman atau utas komentar terkait, periksa apakah ada permintaan bantuan atau tugas, lalu balas atau perbarui halaman. Jika tidak perlu tindakan, jawab [[no-update]].",
} as const satisfies PartialTranslation<typeof source>;
