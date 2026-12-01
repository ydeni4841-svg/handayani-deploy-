import type { RoleName } from './types';

export interface PermissionDefinition {
  key: string;
  label: string;
  description: string;
}

export interface PermissionGroup {
  title: string;
  description?: string;
  items: PermissionDefinition[];
}

const ADMIN_PERMISSIONS: PermissionDefinition[] = [
  { key: 'manage_users', label: 'Kelola Akun Pengguna', description: 'Membuat, mengubah, dan menonaktifkan akun login.' },
  { key: 'manage_employees', label: 'Kelola Pegawai', description: 'Data pegawai, target, dan absensi.' },
  { key: 'manage_customers', label: 'Kelola Konsumen', description: 'Seluruh data dan profil konsumen.' },
  { key: 'manage_products', label: 'Kelola Produk', description: 'Proyek, tipe rumah, dan unit.' },
  { key: 'manage_applications', label: 'Kelola Pengajuan', description: 'Alur pengajuan KPR dan verifikasi dokumen.' },
  { key: 'manage_sales', label: 'Kelola Penjualan', description: 'Data penjualan dan transaksi unit.' },
  { key: 'manage_commissions', label: 'Kelola Komisi', description: 'Perhitungan dan pembayaran komisi.' },
  { key: 'manage_finance', label: 'Kelola Keuangan', description: 'Pemasukan, pengeluaran, dan laporan keuangan.' },
  { key: 'manage_cms', label: 'Kelola Konten Website', description: 'Berita, FAQ, lowongan, dan halaman publik.' },
  { key: 'view_audit_log', label: 'Lihat Audit Log', description: 'Riwayat aktivitas sistem (read-only).' },
];

const PEGAWAI_PERMISSIONS: PermissionDefinition[] = [
  { key: 'view_own_customers', label: 'Lihat Konsumen Sendiri', description: 'Melihat konsumen yang menjadi tanggung jawabnya.' },
  { key: 'create_customer', label: 'Tambah Konsumen', description: 'Mendaftarkan konsumen baru.' },
  { key: 'manage_own_leads', label: 'Kelola Prospek', description: 'Mengelola prospek dan tindak lanjut.' },
  { key: 'view_own_sales', label: 'Lihat Penjualan Sendiri', description: 'Melihat penjualan yang ditanganinya.' },
  { key: 'view_own_commissions', label: 'Lihat Komisi Sendiri', description: 'Melihat komisi miliknya.' },
  { key: 'chat_assigned_customers', label: 'Chat dengan Konsumen', description: 'Berkomunikasi dengan konsumen binaannya.' },
  { key: 'submit_finance_request', label: 'Ajukan Keuangan', description: 'Mengajukan permohonan keuangan (pengeluaran / kredit) kepada bagian keuangan.' },
];

const KONSUMEN_PERMISSIONS: PermissionDefinition[] = [
  { key: 'view_own_profile', label: 'Lihat Profil Sendiri', description: 'Melihat dan memperbarui profil.' },
  { key: 'submit_application', label: 'Ajukan Pembelian', description: 'Membuat pengajuan KPR / pembelian.' },
  { key: 'upload_own_documents', label: 'Unggah Dokumen', description: 'Mengunggah dokumen persyaratan.' },
  { key: 'view_own_progress', label: 'Lihat Progres', description: 'Memantau progres pengajuan.' },
  { key: 'chat_assigned_marketing', label: 'Chat dengan Marketing', description: 'Berkomunikasi dengan Marketing PJ.' },
];

/**
 * Kelompok izin per role. Pegawai juga mendapat daftar izin Admin sebagai izin tambahan
 * yang secara default tidak dicentang dan dapat diberikan oleh admin.
 */
export const PERMISSION_GROUPS: Record<RoleName, PermissionGroup[]> = {
  ADMIN: [{ title: 'Izin Admin', items: ADMIN_PERMISSIONS }],
  PEGAWAI: [
    { title: 'Izin Pegawai', items: PEGAWAI_PERMISSIONS },
    { title: 'Izin Tambahan (Hak Akses Admin)', description: 'Default tidak dicentang. Centang untuk memberikan akses admin tertentu kepada pegawai.', items: ADMIN_PERMISSIONS },
  ],
  KONSUMEN: [{ title: 'Izin Konsumen', items: KONSUMEN_PERMISSIONS }],
};

/** Katalog izin datar yang dapat dipilih (checklist) untuk setiap role. */
export const PERMISSION_CATALOG: Record<RoleName, PermissionDefinition[]> = {
  ADMIN: ADMIN_PERMISSIONS,
  PEGAWAI: [...PEGAWAI_PERMISSIONS, ...ADMIN_PERMISSIONS],
  KONSUMEN: KONSUMEN_PERMISSIONS,
};

export const ADMIN_PERMISSION_KEYS = ADMIN_PERMISSIONS.map((item) => item.key);

/** Izin efektif: Admin selalu penuh; Pegawai memakai izin khusus bila ada, selain itu default role. */
export function resolveEffectivePermissions(role: RoleName, rolePermissions: string[], employeePermissions?: string[]): string[] {
  if (role === 'ADMIN') return [...ADMIN_PERMISSION_KEYS];
  if (role === 'PEGAWAI') return [...(employeePermissions ?? rolePermissions)];
  return KONSUMEN_PERMISSIONS.map((item) => item.key);
}

/** Pegawai dengan minimal satu izin Admin dapat membuka Menu Admin (terbatas). */
export const hasAnyAdminPermission = (permissions: string[]) => ADMIN_PERMISSION_KEYS.some((key) => permissions.includes(key));

/** Role yang hak aksesnya tetap dan tidak boleh diubah oleh admin. */
export const LOCKED_ROLES: RoleName[] = ['ADMIN', 'KONSUMEN'];

export const isRoleLocked = (role: RoleName) => LOCKED_ROLES.includes(role);

/** Menyaring daftar izin agar hanya berisi kunci yang dikenal untuk role tersebut (urut sesuai katalog, tanpa duplikat). */
export function sanitizePermissions(role: RoleName, permissions: unknown): string[] | null {
  if (!Array.isArray(permissions) || !permissions.every((entry) => typeof entry === 'string')) return null;
  const allowed = PERMISSION_CATALOG[role].map((item) => item.key);
  if (permissions.some((entry) => !allowed.includes(entry))) return null;
  return allowed.filter((key) => permissions.includes(key));
}
