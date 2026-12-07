import ERROR_CODES from "./errorCodes.js";

// How each error code is treated, read by reportError and by the Kesehatan error panel.
// level: "critical" when a customer or an admin is hit directly, otherwise "warning".
// store: true saves the event to error_events; false keeps it in the log only.
// note: handling advice shown to the admin (product text, Indonesian), one per code, not per event.
const ERROR_CATALOG = Object.freeze({
  // Critical, stored
  // A full disk also stops PostgreSQL, so running low is critical before it happens
  [ERROR_CODES.MEDIA_DISK_LOW]: {
    level: "critical",
    store: true,
    note: "Sisa ruang disk di folder media (MEDIA_DIR) di bawah batas MEDIA_MIN_FREE_MB, jadi bot berhenti menyimpan media baru. Hapus media lama lewat kartu Penyimpanan media, atau tambah ruang disk. Disk yang penuh ikut mematikan database.",
  },
  [ERROR_CODES.WA_SEND_FAILED]: {
    level: "critical",
    store: true,
    note: "Balasan bot tidak sampai ke pelanggan dan tidak dikirim ulang otomatis. Cek strip koneksi WA. Kalau pelanggan perlu dibalas, admin membalas langsung dari WA.",
  },
  [ERROR_CODES.BOT_REPLY_FAILED]: {
    level: "critical",
    store: true,
    note: "Bot gagal menyusun balasan dan mengirim pesan gangguan ke pelanggan. Cari waktunya di log bot untuk melihat penyebabnya, biasanya query database yang gagal.",
  },
  [ERROR_CODES.WA_LOGGED_OUT]: {
    level: "critical",
    store: true,
    note: "Nomor bot keluar dari perangkat tertaut, jadi bot berhenti membalas. Hapus folder auth_info/ di server, jalankan bot, lalu pasangkan ulang dengan kode pairing.",
  },
  [ERROR_CODES.WA_PAIRING_FAILED]: {
    level: "critical",
    store: true,
    note: "Permintaan kode pairing gagal. Pastikan WA_BOT_NUMBER benar dan nomornya aktif, lalu jalankan ulang bot.",
  },
  [ERROR_CODES.WA_RECONNECT_FAILED]: {
    level: "critical",
    store: true,
    note: "Bot gagal memulai koneksi baru setelah koneksi putus. Bot mencoba lagi sendiri paling lambat tiap 60 detik, tapi tidak membalas selama itu. Kalau terus berulang, cek log bot (biasanya folder auth_info), lalu restart proses bot.",
  },
  [ERROR_CODES.BOT_START_FAILED]: {
    level: "critical",
    store: true,
    note: "Proses bot berhenti saat mulai. Cek log bot untuk penyebabnya (biasanya isi .env atau database), perbaiki, lalu jalankan ulang.",
  },
  [ERROR_CODES.API_500]: {
    level: "critical",
    store: true,
    note: "Ada error yang tidak tertangani di API. Cari kode E-xxxx di log API untuk stack trace, lalu ulangi bugnya di laptop.",
  },
  // Raised only by a token Google really signed, or by a server that cannot reach Google,
  // so a stranger cannot fake them. Both lock every admin out.
  [ERROR_CODES.AUTH_CLOCK_SKEW]: {
    level: "critical",
    store: true,
    note: "Jam server tertinggal lebih dari 5 menit dari jam Google, jadi semua login Google ditolak. Sinkronkan jam server (NTP), lalu coba masuk lagi.",
  },
  [ERROR_CODES.AUTH_GOOGLE_UNREACHABLE]: {
    level: "critical",
    store: true,
    note: "Server tidak bisa mengambil kunci verifikasi dari Google, jadi semua login Google gagal. Cek koneksi internet dan DNS server ke www.googleapis.com.",
  },
  // New messages stop appearing on the dashboard, and an admin cannot tell that from a quiet day
  [ERROR_CODES.LIVE_LISTENER_DOWN]: {
    level: "critical",
    store: true,
    note: "API tidak tersambung ke kabar live chat dari database selama 1 menit atau lebih. Bot tetap membalas dan pesan tetap tersimpan, tetapi tidak muncul sendiri di Percakapan. API mencoba lagi sendiri. Kalau terus berulang, cek database dan log API.",
  },
  // Nobody misses a backup until the day it is needed
  [ERROR_CODES.BACKUP_FAILED]: {
    level: "critical",
    store: true,
    note: "Backup database gagal dibuat. Cek ruang disk, isi BACKUP_DIR, dan apakah pg_dump terpasang, lalu jalankan npm run db:backup sampai berhasil.",
  },

  // Warning, stored
  [ERROR_CODES.BOT_MESSAGE_SAVE_FAILED]: {
    level: "warning",
    store: true,
    note: "Pesan tidak tersimpan ke riwayat chat. Balasan bot tetap terkirim, tapi live chat bolong di titik ini.",
  },
  [ERROR_CODES.WA_DISCONNECTED]: {
    level: "warning",
    store: true,
    note: "Koneksi WA putus dan bot mencoba tersambung lagi sendiri. Perlu dicek hanya kalau sering berulang atau tidak tersambung lagi.",
  },
  [ERROR_CODES.SWEEPER_FAILED]: {
    level: "warning",
    store: true,
    note: "Satu putaran penyapu gagal. Sesi yang seharusnya tertutup akan muncul di tabel sesi beku. Cek log bot untuk penyebabnya.",
  },
  [ERROR_CODES.HEARTBEAT_FAILED]: {
    level: "warning",
    store: true,
    note: "Bot gagal memperbarui tanda hidupnya, jadi dashboard bisa menganggap bot offline padahal masih jalan. Biasanya database sedang tidak bisa dihubungi.",
  },
  [ERROR_CODES.DB_POOL_ERROR]: {
    level: "warning",
    store: true,
    note: "Koneksi database yang menganggur terputus, dan pool membuat koneksi baru sendiri. Perlu dicek kalau berulang.",
  },
  // A rejected stranger means the rule works, so login rejections stay warnings.
  // auth.invalid_token too: anyone can send junk or an old token from another site.
  [ERROR_CODES.AUTH_INVALID_TOKEN]: {
    level: "warning",
    store: true,
    note: "Token Google ditolak. Biasanya dari kiriman asal-asalan atau token lama, bukan gangguan sistem. Kalau admin asli tidak bisa masuk, lihat alasannya di log API: wrong_audience berarti GOOGLE_CLIENT_ID server beda dengan VITE_GOOGLE_CLIENT_ID dashboard.",
  },
  [ERROR_CODES.AUTH_EMAIL_UNVERIFIED]: {
    level: "warning",
    store: true,
    note: "Ada percobaan masuk dengan akun Google yang emailnya belum diverifikasi. Ini penolakan yang disengaja.",
  },
  [ERROR_CODES.AUTH_DOMAIN_NOT_ALLOWED]: {
    level: "warning",
    store: true,
    note: "Ada percobaan masuk dari domain yang tidak diizinkan. Kalau yang kena admin asli, cek ALLOWED_GOOGLE_DOMAIN.",
  },
  [ERROR_CODES.AUTH_NOT_REGISTERED]: {
    level: "warning",
    store: true,
    note: "Ada percobaan masuk dengan email yang belum terdaftar. Kalau itu admin baru, owner menambahkannya di Kelola admin.",
  },
  [ERROR_CODES.AUTH_ACCOUNT_MISMATCH]: {
    level: "warning",
    store: true,
    note: "Emailnya terdaftar, tetapi akun Google-nya berbeda dari yang pertama kali masuk. Tanyakan ke admin itu sebelum mengubah data.",
  },
  [ERROR_CODES.AUTH_ACCESS_REVOKED]: {
    level: "warning",
    store: true,
    note: "Admin yang aksesnya sudah dicabut mencoba masuk. Ini penolakan yang disengaja.",
  },

  // Log only: frequent and harmless, they would flood the table
  // One file the customer sent could not be fetched; the chat shows "gagal diunduh" for it
  [ERROR_CODES.MEDIA_DOWNLOAD_FAILED]: {
    level: "warning",
    store: false,
    note: null,
  },
  [ERROR_CODES.API_BAD_REQUEST]: { level: "warning", store: false, note: null },
  [ERROR_CODES.API_INVALID_JSON]: {
    level: "warning",
    store: false,
    note: null,
  },
  [ERROR_CODES.API_NOT_FOUND]: { level: "warning", store: false, note: null },
  [ERROR_CODES.API_RATE_LIMITED]: {
    level: "warning",
    store: false,
    note: null,
  },
  // Another admin saved first, or the key is taken: normal dashboard use, not a fault
  [ERROR_CODES.API_CONFLICT]: {
    level: "warning",
    store: false,
    note: null,
  },
  // An engineer opened an owner-only endpoint: the dashboard hides the menu, so this is a direct request
  [ERROR_CODES.API_FORBIDDEN]: {
    level: "warning",
    store: false,
    note: null,
  },
  [ERROR_CODES.API_ROUTE_NOT_FOUND]: {
    level: "warning",
    store: false,
    note: null,
  },
  [ERROR_CODES.AUTH_SESSION_REQUIRED]: {
    level: "warning",
    store: false,
    note: null,
  },
  // Storing this one would fail the same way it just did
  [ERROR_CODES.DB_ERROR_EVENT_WRITE_FAILED]: {
    level: "warning",
    store: false,
    note: null,
  },
});

// A code missing from the catalog is a mistake: treat it as critical and store it,
// so it shows up on the dashboard instead of disappearing.
const UNKNOWN_CODE_ENTRY = Object.freeze({
  level: "critical",
  store: true,
  note: null,
});

// Object.hasOwn, not ERROR_CATALOG[code] alone: a code such as "constructor"
// (possible from a URL later) would otherwise find a property of every object.
const catalogEntryFor = (code) =>
  Object.hasOwn(ERROR_CATALOG, code) ? ERROR_CATALOG[code] : UNKNOWN_CODE_ENTRY;

export { ERROR_CATALOG, catalogEntryFor };
