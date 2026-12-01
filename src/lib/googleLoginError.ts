/** Pesan error login Google (Firebase) yang dapat ditindaklanjuti pengguna. */
export function getGoogleLoginErrorMessage(error: unknown, hostname = ''): string {
  const code =
    error && typeof error === 'object' && 'code' in error && typeof (error as { code: unknown }).code === 'string'
      ? (error as { code: string }).code
      : '';
  switch (code) {
    case 'auth/unauthorized-domain':
      // Firebase mengizinkan "localhost" secara bawaan, tetapi tidak "127.0.0.1" atau IP LAN.
      if (hostname === '127.0.0.1') {
        return 'Login Google tidak tersedia di alamat 127.0.0.1. Buka aplikasi lewat http://localhost:3000, atau minta administrator menambahkan 127.0.0.1 di Firebase Console → Authentication → Settings → Authorized domains.';
      }
      return `Domain ${hostname || 'ini'} belum diizinkan untuk login Google. Masuk dengan username/email dan password, atau minta administrator menambahkannya di Firebase Console → Authentication → Settings → Authorized domains.`;
    case 'auth/operation-not-allowed':
      return 'Login Google belum diaktifkan pada Firebase Authentication. Minta administrator mengaktifkan penyedia Google di Firebase Console.';
    case 'auth/popup-blocked':
      return 'Popup login Google diblokir browser. Izinkan popup untuk situs ini lalu coba lagi.';
    case 'auth/popup-closed-by-user':
      return 'Jendela login Google ditutup sebelum proses selesai.';
    case 'auth/cancelled-popup-request':
      return 'Permintaan login Google sebelumnya masih berlangsung. Coba lagi sebentar.';
    case 'auth/network-request-failed':
      return 'Tidak dapat terhubung ke layanan Google. Periksa koneksi internet lalu coba lagi.';
    case 'auth/invalid-api-key':
      return 'Konfigurasi Firebase untuk login Google tidak valid. Hubungi administrator.';
    default:
      return 'Login Google gagal. Periksa konfigurasi Firebase dan pastikan akun Google Anda terdaftar di sistem.';
  }
}
