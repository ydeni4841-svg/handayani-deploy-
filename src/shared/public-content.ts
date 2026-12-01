import type { HomePageContent, ProfilePageContent, PublicNavigationItem } from './types';

export const DEFAULT_PUBLIC_NAVIGATION: PublicNavigationItem[] = [
  { id: 'home', label: 'Home', href: '/', visible: true },
  { id: 'profile', label: 'Profile', href: '/profile', visible: true },
  { id: 'products', label: 'Produk', href: '/produk', visible: true },
  { id: 'location', label: 'Lokasi', href: '/lokasi', visible: true },
  { id: 'news', label: 'Berita', href: '/berita', visible: true },
  { id: 'faq', label: 'FAQ', href: '/faq', visible: true },
  { id: 'contact', label: 'Kontak', href: '/kontak', visible: true },
  { id: 'career', label: 'Karier', href: '/karier', visible: true },
  { id: 'progress', label: 'Cek Progres', href: '/cek-progres', visible: true },
];

export const DEFAULT_HOME_CONTENT: HomePageContent = {
  heroProductsLabel: 'Lihat Produk',
  heroContactLabel: 'Hubungi Marketing',
  aboutEyebrow: 'Tentang Perusahaan',
  aboutTitle: 'Komitmen Tata Kelola & Mutu Konstruksi',
  aboutProfileLabel: 'Pelajari Profil & Legalitas',
  featureCards: [
    {
      title: 'Kepastian Legalitas & Dokumen',
      description: 'Pendampingan verifikasi berkas KPR dan administrasi sertifikat secara transparan.',
    },
    {
      title: 'Arsitektur Fungsional Modern',
      description: 'Tata ruang efisien dengan pencahayaan alami dan sirkulasi udara tropis.',
    },
    {
      title: 'Lingkungan Kawasan Teratur',
      description: 'Sistem satu gerbang, drainase tertutup, taman warga, dan jalan lingkungan lebar.',
    },
    {
      title: 'Pantau Progres Real-Time',
      description: 'Konsumen memperoleh akses portal untuk memantau tahapan pengajuan dan chat marketing.',
    },
  ],
  projectsEyebrow: 'Proyek Perumahan Unggulan',
  allTypesLabel: 'Lihat Semua Tipe',
  projectDetailLabel: 'Detail Tipe & Unit',
  facilitiesImage: '/src/assets/images/facility_clubhouse_park_1795026223531.jpg',
  facilitiesEyebrow: 'Fasilitas & Lokasi Strategis',
  facilitiesTitle: 'Kenyamanan Kawasan untuk Aktivitas Keluarga',
  mapButtonLabel: 'Buka Peta & Akses Lokasi',
  testimonialsEyebrow: 'Testimoni Konsumen',
  testimonialsTitle: 'Pengalaman Pemohon & Penghuni',
  newsEyebrow: 'Kabar Terbaru',
  newsTitle: 'Berita & Progres Lapangan',
  allNewsLabel: 'Semua Berita',
  articleLinkLabel: 'Baca Selengkapnya',
  ctaTitle: 'Siap Menjadwalkan Survei atau Konsultasi KPR?',
  ctaDescription:
    'Tim marketing kami siap membantu perhitungan skema pembayaran, penjadwalan kunjungan lokasi, dan kelengkapan berkas.',
  consultationLabel: 'Formulir Konsultasi',
  whatsappLabel: 'Chat WhatsApp',
};

export const DEFAULT_PROFILE_CONTENT: ProfilePageContent = {
  eyebrow: 'Profil Perusahaan',
  imageUrl: '/src/assets/images/corporate_team_office_1795026223815.jpg',
  visionTitle: 'Visi',
  missionTitle: 'Misi',
  valuesTitle: 'Nilai Perusahaan',
  legalityTitle: 'Legalitas & Perizinan',
  organizationTitle: 'Struktur Organisasi',
  managementTitle: 'Tim Manajemen',
};

