import type { RequestHandler, Router } from 'express';
import { raiseSecurityAlert } from '../security-alerts.ts';
import { makeId } from '../store.ts';
import { consumePublicRateLimit, getClientIp, requireAuth, requireRole } from '../security.ts';
import { storageAdapter } from '../storage.ts';
import { HttpError, auditFor, handle } from './http.ts';
import { insertAudit } from '../repositories/accounts.ts';
import { deleteRowsById, readWebsiteSettings, selectRows, writeRow } from '../neon-store.ts';
import { lockKey, runSqlRead, runSqlWrite } from './sql-runner.ts';
import {
  PLAIN_EMAIL_PATTERN,
  SOCIAL_URL_HOSTS,
  isAllowedSocialUrl,
  isSafeWebsiteImageReference,
  isUploadedPublicImageUrl,
  toSafeSlug,
} from './shared.ts';
import { isRoleLocked, sanitizePermissions } from '../../src/shared/permissions.ts';
import { createJobApplicationSchema } from '../../src/shared/validation.ts';
import { DEFAULT_HOME_CONTENT, DEFAULT_PROFILE_CONTENT, DEFAULT_PUBLIC_NAVIGATION } from '../../src/shared/public-content.ts';
import type { FaqItem, JobApplication, JobVacancy, NewsArticle, RoleName, WebsiteSetting } from '../../src/shared/types.ts';

/**
 * Tahap 5a migrasi SQL — konten website: berita, FAQ, lowongan & lamaran, unggah gambar, pengaturan website,
 * dan hak akses role. Kontrak API tidak berubah.
 */

export interface CmsRouteDeps {
  requireAdminPermission: (...permissions: string[]) => RequestHandler[];
}

/**
 * Audit navigasi F-2: URL & email pengaturan website tampil ke semua pengunjung, jadi divalidasi ketat:
 * - media sosial: kosong atau https:// ke domain resmi (bukan javascript:, //host, atau situs lain);
 * - email: alamat biasa (tanpa ?bcc=/&subject= yang ikut ke tautan mailto:);
 * - gambar (logo, hero, foto beranda/profil): kosong, hasil unggahan, atau aset bawaan aplikasi.
 * Hanya kolom yang DIKIRIM yang diperiksa; nilai tersimpan tidak diubah.
 */
function assertSafeWebsiteLinks(b: Record<string, unknown>): void {
  const str = (value: unknown) => (typeof value === 'string' ? value.trim() : value);
  for (const [field, hosts] of Object.entries(SOCIAL_URL_HOSTS)) {
    const value = str(b[field]);
    if (value === undefined) continue;
    if (typeof value !== 'string' || !isAllowedSocialUrl(value, hosts)) {
      throw new HttpError(400, `Tautan ${SOCIAL_LABELS[field as keyof typeof SOCIAL_URL_HOSTS]} harus diawali https:// dan mengarah ke ${hosts[0]} (atau dikosongkan).`);
    }
  }
  const email = str(b.email);
  if (email !== undefined && (typeof email !== 'string' || (email !== '' && (email.length > 254 || !PLAIN_EMAIL_PATTERN.test(email))))) {
    throw new HttpError(400, 'Email resmi tidak valid. Isi alamat email biasa, mis. info@perusahaan.co.id.');
  }
  const images: Array<[string, unknown]> = [
    ['Logo', b.logoUrl],
    ['Foto hero', b.heroImage],
    ['Foto fasilitas beranda', (b.homeContent as Record<string, unknown> | undefined)?.facilitiesImage],
    ['Foto halaman profil', (b.profileContent as Record<string, unknown> | undefined)?.imageUrl],
  ];
  for (const [label, raw] of images) {
    const value = str(raw);
    if (value === undefined) continue;
    if (typeof value !== 'string' || !isSafeWebsiteImageReference(value)) {
      throw new HttpError(400, `${label} harus diunggah melalui tombol unggah foto (tautan gambar dari situs lain tidak diizinkan).`);
    }
  }
}

const SOCIAL_LABELS: Record<keyof typeof SOCIAL_URL_HOSTS, string> = {
  instagramUrl: 'Instagram',
  facebookUrl: 'Facebook',
  linkedinUrl: 'LinkedIn',
};

/**
 * Validasi + gabungkan perubahan pengaturan website terhadap nilai saat ini (logika dipindah apa adanya
 * dari handler memori). Melempar HttpError 400 bila masukan tidak valid.
 */
export function buildNextWebsiteSettings(current: WebsiteSetting, b: Record<string, unknown>): WebsiteSetting {
  assertSafeWebsiteLinks(b);
  if (
    (b.primaryColor !== undefined && (typeof b.primaryColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(b.primaryColor)))
    || (b.accentColor !== undefined && (typeof b.accentColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(b.accentColor)))
  ) {
    throw new HttpError(400, 'Warna utama dan aksen harus berupa kode HEX enam digit.');
  }
  const allowedNavigationPaths = new Set(DEFAULT_PUBLIC_NAVIGATION.map((item) => item.href));
  const currentNavigation = current.publicNavigation || DEFAULT_PUBLIC_NAVIGATION;
  const currentHomeContent = current.homeContent || DEFAULT_HOME_CONTENT;
  const currentProfileContent = current.profileContent || DEFAULT_PROFILE_CONTENT;

  let publicNavigation = currentNavigation;
  if (b.publicNavigation !== undefined) {
    if (!Array.isArray(b.publicNavigation) || b.publicNavigation.length > 20) throw new HttpError(400, 'Daftar navigasi website tidak valid.');
    const navigation = b.publicNavigation as unknown[];
    if (navigation.some((item) => {
      if (!item || typeof item !== 'object') return true;
      const navItem = item as Record<string, unknown>;
      return (
        typeof navItem.id !== 'string' || navItem.id.length > 64
        || typeof navItem.label !== 'string' || !navItem.label.trim() || navItem.label.length > 40
        || typeof navItem.href !== 'string' || !allowedNavigationPaths.has(navItem.href)
        || typeof navItem.visible !== 'boolean'
      );
    })) {
      throw new HttpError(400, 'Tautan atau label navigasi website tidak valid.');
    }
    if (new Set(navigation.map((item) => (item as Record<string, unknown>).id)).size !== navigation.length) {
      throw new HttpError(400, 'Setiap menu navigasi harus memiliki identitas yang berbeda.');
    }
    publicNavigation = navigation as typeof currentNavigation;
  }

  let homeContent = currentHomeContent;
  if (b.homeContent !== undefined) {
    if (!b.homeContent || typeof b.homeContent !== 'object' || Array.isArray(b.homeContent)) throw new HttpError(400, 'Konten beranda tidak valid.');
    const submitted = b.homeContent as Record<string, unknown>;
    const textKeys = Object.keys(DEFAULT_HOME_CONTENT).filter((key) => key !== 'featureCards');
    if (textKeys.some((key) => submitted[key] !== undefined && (typeof submitted[key] !== 'string' || (submitted[key] as string).length > 1000))) {
      throw new HttpError(400, 'Teks konten beranda tidak valid.');
    }
    let featureCards = currentHomeContent.featureCards;
    if (submitted.featureCards !== undefined) {
      if (!Array.isArray(submitted.featureCards) || submitted.featureCards.length > 8) throw new HttpError(400, 'Daftar keunggulan beranda tidak valid.');
      if (submitted.featureCards.some((item) => {
        if (!item || typeof item !== 'object') return true;
        const card = item as Record<string, unknown>;
        return typeof card.title !== 'string' || card.title.length > 160 || typeof card.description !== 'string' || card.description.length > 600;
      })) {
        throw new HttpError(400, 'Teks keunggulan beranda tidak valid.');
      }
      featureCards = submitted.featureCards as typeof featureCards;
    }
    homeContent = {
      ...currentHomeContent,
      ...Object.fromEntries(textKeys.filter((key) => typeof submitted[key] === 'string').map((key) => [key, (submitted[key] as string).trim()])),
      featureCards,
    };
  }

  let profileContent = currentProfileContent;
  if (b.profileContent !== undefined) {
    if (!b.profileContent || typeof b.profileContent !== 'object' || Array.isArray(b.profileContent)) throw new HttpError(400, 'Konten profil website tidak valid.');
    const submitted = b.profileContent as Record<string, unknown>;
    const keys = Object.keys(DEFAULT_PROFILE_CONTENT);
    if (keys.some((key) => submitted[key] !== undefined && (typeof submitted[key] !== 'string' || (submitted[key] as string).length > 1000))) {
      throw new HttpError(400, 'Teks atau gambar profil website tidak valid.');
    }
    profileContent = {
      ...currentProfileContent,
      ...Object.fromEntries(keys.filter((key) => typeof submitted[key] === 'string').map((key) => [key, (submitted[key] as string).trim()])),
    };
  }

  const logoMode: WebsiteSetting['logoMode'] = b.logoMode === 'CUSTOM_URL' ? 'CUSTOM_URL' : b.logoMode === 'ICON_TEXT' ? 'ICON_TEXT' : current.logoMode;
  const text = (key: string) => (typeof b[key] === 'string' ? { [key]: (b[key] as string).trim() } : {});
  return {
    ...current,
    ...text('companyName'),
    ...text('slogan'),
    logoMode,
    ...text('logoUrl'),
    ...text('primaryColor'),
    ...text('accentColor'),
    ...text('heroTitle'),
    ...text('heroSubtitle'),
    ...text('heroImage'),
    ...text('aboutSummary'),
    ...text('companyHistory'),
    ...text('vision'),
    ...(Array.isArray(b.mission) && { mission: b.mission.map(String).filter(Boolean) }),
    ...(Array.isArray(b.corporateValues) && { corporateValues: b.corporateValues.map(String).filter(Boolean) }),
    ...text('legalitySummary'),
    ...text('orgStructureNote'),
    ...(b.managementTeam !== undefined && { managementTeam: parseManagementTeam(b.managementTeam) }),
    ...(b.testimonials !== undefined && { testimonials: parseTestimonials(b.testimonials) }),
    ...text('officeAddress'),
    ...text('whatsappNumber'),
    ...text('email'),
    ...text('instagramUrl'),
    ...text('facebookUrl'),
    ...text('linkedinUrl'),
    ...text('footerNote'),
    ...text('dashboardButtonLabel'),
    ...text('loginButtonLabel'),
    ...text('footerNavigationTitle'),
    ...text('footerServicesTitle'),
    ...text('footerWhatsappLabel'),
    publicNavigation,
    homeContent,
    profileContent,
    id: 'default',
    updatedAt: new Date().toISOString(),
  } as WebsiteSetting;
}

// Audit SEC-016: array pengaturan website divalidasi bentuk, panjang teks, dan jumlah itemnya.
const textField = (value: unknown, max: number, label: string, required = true): string => {
  if (typeof value !== 'string') throw new HttpError(400, `${label} harus berupa teks.`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new HttpError(400, `${label} wajib diisi.`);
  if (trimmed.length > max) throw new HttpError(400, `${label} maksimal ${max} karakter.`);
  return trimmed;
};

function parseManagementTeam(value: unknown): WebsiteSetting['managementTeam'] {
  if (!Array.isArray(value) || value.length > 30) throw new HttpError(400, 'Daftar tim manajemen tidak valid (maksimal 30 orang).');
  return value.map((item) => {
    if (!item || typeof item !== 'object') throw new HttpError(400, 'Data tim manajemen tidak valid.');
    const entry = item as Record<string, unknown>;
    return {
      name: textField(entry.name, 120, 'Nama anggota tim'),
      role: textField(entry.role, 120, 'Jabatan anggota tim'),
      bio: textField(entry.bio ?? '', 1000, 'Profil anggota tim', false),
    };
  });
}

function parseTestimonials(value: unknown): WebsiteSetting['testimonials'] {
  if (!Array.isArray(value) || value.length > 50) throw new HttpError(400, 'Daftar testimoni tidak valid (maksimal 50).');
  return value.map((item, index) => {
    if (!item || typeof item !== 'object') throw new HttpError(400, 'Data testimoni tidak valid.');
    const entry = item as Record<string, unknown>;
    const id = typeof entry.id === 'string' && /^[\w-]{1,64}$/.test(entry.id) ? entry.id : `testi-${index + 1}`;
    return {
      id,
      name: textField(entry.name, 120, 'Nama pemberi testimoni'),
      unit: textField(entry.unit ?? '', 120, 'Unit testimoni', false),
      quote: textField(entry.quote, 1000, 'Isi testimoni'),
    };
  });
}

export function registerCmsRoutes(router: Router, deps: CmsRouteDeps): void {
  const cms = [requireAuth, ...deps.requireAdminPermission('manage_cms')];

  // ---------------------------------------------------------------- Lamaran kerja (publik)
  router.post('/public/karier/apply', handle(async (req, res) => {
    const applyRate = await consumePublicRateLimit(`career-apply:${getClientIp(req)}`, 5, 60 * 60_000);
    if (!applyRate.allowed) {
      res.setHeader('Retry-After', String(applyRate.retryAfterSec || 3600));
      throw new HttpError(429, 'Terlalu banyak lamaran dari jaringan ini. Silakan coba lagi nanti.');
    }
    const parsed = createJobApplicationSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Data lamaran tidak valid');
    const { cvFileName, cvMimeType, cvBase64 } = req.body as { cvFileName?: unknown; cvMimeType?: unknown; cvBase64?: unknown };
    if (typeof cvFileName !== 'string' || typeof cvMimeType !== 'string' || typeof cvBase64 !== 'string' || !cvFileName || !cvMimeType || !cvBase64) {
      throw new HttpError(400, 'Berkas CV (PDF/JPG/PNG) wajib dilampirkan.');
    }
    const openVacancy = (db: Parameters<Parameters<typeof runSqlRead>[0]>[0]) =>
      selectRows(db, 'hck_job_vacancies', { where: 'id = $1 AND is_open', params: [parsed.data.vacancyId] }).then((rows) => rows[0]);
    if (!await runSqlRead(openVacancy)) throw new HttpError(404, 'Lowongan tidak ditemukan atau sudah ditutup.');

    let saved: Awaited<ReturnType<typeof storageAdapter.savePrivateFile>>;
    try {
      saved = await storageAdapter.savePrivateFile({ folder: 'cv', originalName: cvFileName, mimeType: cvMimeType, base64Data: cvBase64, maxBytes: 3 * 1024 * 1024 });
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : 'Gagal mengunggah CV.');
    }
    const result = await runSqlWrite(async (tx) => {
      const vacancy = await openVacancy(tx);
      if (!vacancy) throw new HttpError(404, 'Lowongan tidak ditemukan atau sudah ditutup.');
      const application: JobApplication = {
        id: makeId('jobapp'),
        vacancyId: vacancy.id,
        vacancyTitle: vacancy.title,
        applicantName: parsed.data.applicantName,
        email: parsed.data.email,
        phone: parsed.data.phone,
        coverLetter: parsed.data.coverLetter,
        cvOriginalName: cvFileName.slice(0, 200),
        cvStorageKey: saved.storageKey,
        status: 'BARU',
        createdAt: new Date().toISOString(),
      };
      await writeRow(tx, 'hck_job_applications', application);
      return { id: application.id };
    });
    res.status(201).json({ applicationId: result.id, message: 'Lamaran Anda berhasil dikirim.' });
  }));

  // ---------------------------------------------------------------- Berita
  router.post('/admin/news', ...cms, handle(async (req, res) => {
    const { title, category, excerpt, content, thumbnailUrl, published } = (req.body || {}) as {
      title?: string; category?: string; excerpt?: string; content?: string; thumbnailUrl?: string; published?: boolean;
    };
    if (typeof title !== 'string' || typeof content !== 'string' || !title.trim() || !content.trim()) throw new HttpError(400, 'Judul dan isi berita wajib diisi.');
    if (typeof thumbnailUrl !== 'string' || !isUploadedPublicImageUrl(thumbnailUrl)) throw new HttpError(400, 'Foto berita wajib diunggah melalui menu tambah foto.');
    const now = new Date().toISOString();
    const article: NewsArticle = {
      id: makeId('news'),
      // Tanpa tanda hubung di awal/akhir (judul "<a …>" dulu menghasilkan "-a-href-…--1234").
      slug: `${toSafeSlug(title, 'berita')}-${Date.now().toString().slice(-4)}`,
      title: title.trim().slice(0, 200),
      category: String(category || 'Informasi Perusahaan'),
      excerpt: String(excerpt || content.slice(0, 140)),
      content,
      thumbnailUrl: thumbnailUrl.trim(),
      published: Boolean(published ?? true),
      publishedAt: now.slice(0, 10),
      createdAt: now,
      updatedAt: now,
    };
    await runSqlWrite(async (tx) => {
      await writeRow(tx, 'hck_news', article);
      return { };
    });
    res.status(201).json({ article });
  }, 'Slug berita sudah digunakan, coba lagi.'));

  router.delete('/admin/news/:id', ...cms, handle(async (req, res) => {
    await runSqlWrite(async (tx) => {
      await deleteRowsById(tx, 'hck_news', [req.params.id]);
      return { };
    });
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------- FAQ
  router.post('/admin/faqs', ...cms, handle(async (req, res) => {
    const { question, answer, category } = (req.body || {}) as Record<string, unknown>;
    if (!question || !answer) throw new HttpError(400, 'Pertanyaan dan jawaban wajib diisi.');
    const result = await runSqlWrite(async (tx) => {
      // Urutan FAQ = jumlah + 1; diserialkan agar dua FAQ baru tidak mendapat urutan sama.
      await lockKey(tx, 'hck_faqs:order');
      const { rows } = await tx.query<{ total: string }>('SELECT COUNT(*)::text AS total FROM hck_faqs');
      const faq: FaqItem = {
        id: makeId('faq'),
        question: String(question),
        answer: String(answer),
        category: String(category || 'Umum'),
        order: Number(rows[0]?.total || 0) + 1,
      };
      await writeRow(tx, 'hck_faqs', faq);
      return { faq };
    });
    res.status(201).json({ faq: result.faq });
  }));

  router.delete('/admin/faqs/:id', ...cms, handle(async (req, res) => {
    await runSqlWrite(async (tx) => {
      await deleteRowsById(tx, 'hck_faqs', [req.params.id]);
      return { };
    });
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------- Lowongan
  router.post('/admin/vacancies', ...cms, handle(async (req, res) => {
    const { title, department, location, employmentType, description, requirements } = (req.body || {}) as Record<string, unknown>;
    if (!title || !department) throw new HttpError(400, 'Judul lowongan dan divisi wajib diisi.');
    const vacancy: JobVacancy = {
      id: makeId('job'),
      title: String(title),
      department: String(department),
      location: String(location || 'Pontianak'),
      employmentType: String(employmentType || 'Penuh Waktu'),
      description: String(description || ''),
      requirements: Array.isArray(requirements) ? requirements.map(String) : [],
      isOpen: true,
      createdAt: new Date().toISOString(),
    };
    await runSqlWrite(async (tx) => {
      await writeRow(tx, 'hck_job_vacancies', vacancy);
      return { };
    });
    res.status(201).json({ vacancy });
  }));

  // ---------------------------------------------------------------- Gambar website (berkas publik + audit)
  router.post('/admin/website-images', ...cms, handle(async (req, res) => {
    const { originalName, mimeType, base64Data } = (req.body || {}) as Record<string, unknown>;
    if (typeof originalName !== 'string' || typeof mimeType !== 'string' || typeof base64Data !== 'string') {
      throw new HttpError(400, 'Pilih file gambar JPG atau PNG terlebih dahulu.');
    }
    let saved: Awaited<ReturnType<typeof storageAdapter.savePublicImage>>;
    try {
      saved = await storageAdapter.savePublicImage({ folder: 'website-images', originalName, mimeType, base64Data, maxBytes: 5 * 1024 * 1024 });
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : 'Gagal mengunggah gambar website.');
    }
    await runSqlWrite(async (tx) => ({
      audit: await insertAudit(tx, auditFor(req, {
        action: 'UPLOAD_WEBSITE_IMAGE',
        entity: 'WebsiteImage',
        entityId: saved.publicUrl,
        afterData: { mimeType: saved.mimeType, sizeBytes: saved.sizeBytes },
      })),
    }));
    res.status(201).json({ imageUrl: saved.publicUrl });
  }));

  // ---------------------------------------------------------------- Pengaturan website
  router.put('/admin/settings', ...cms, handle(async (req, res) => {
    const result = await runSqlWrite(async (tx) => {
      // Kunci baris pengaturan: dua Admin yang menyimpan bersamaan tidak saling menimpa diam-diam.
      await tx.query('SELECT id FROM hck_website_settings WHERE id = $1 FOR UPDATE', ['default']);
      const current = await readWebsiteSettings(tx);
      if (!current) throw new HttpError(500, 'Pengaturan website belum tersedia.');
      const next = buildNextWebsiteSettings(current, (req.body || {}) as Record<string, unknown>);
      await writeRow(tx, 'hck_website_settings', { id: 'default', payload: next });
      const audit = await insertAudit(tx, auditFor(req, {
        action: 'UPDATE_WEBSITE_SETTINGS',
        entity: 'WebsiteSetting',
        entityId: 'default',
        beforeData: { companyName: current.companyName, heroTitle: current.heroTitle },
        afterData: { companyName: next.companyName, heroTitle: next.heroTitle },
      }));
      return { websiteSettings: next, audit };
    });
    res.json({ websiteSettings: result.websiteSettings });
  }));

  // ---------------------------------------------------------------- Hak akses role
  router.put('/admin/roles', requireAuth, requireRole(['ADMIN']), handle(async (req, res) => {
    const roleId = (req.body || {}).roleId as RoleName;
    const result = await runSqlWrite(async (tx) => {
      const [role] = typeof roleId === 'string' ? await selectRows(tx, 'hck_roles', { where: 'id = $1', params: [roleId], forUpdate: true }) : [];
      if (role && isRoleLocked(role.id)) {
        throw new HttpError(403, `Hak akses akun ${role.id === 'ADMIN' ? 'admin' : 'konsumen'} bersifat tetap dan tidak dapat diubah.`);
      }
      const permissions = role ? sanitizePermissions(role.id, req.body?.permissions) : null;
      if (!role || !permissions) throw new HttpError(400, 'Role atau daftar hak akses tidak valid.');
      await writeRow(tx, 'hck_roles', { ...role, permissions });
      const audit = await insertAudit(tx, auditFor(req, {
        action: 'UPDATE_ROLE_PERMISSIONS',
        entity: 'RolePermission',
        entityId: roleId,
        beforeData: { permissions: role.permissions },
        afterData: { permissions },
      }));
      return { roles: await selectRows(tx, 'hck_roles'), audit };
    });
    raiseSecurityAlert({
      kind: 'PERMISSIONS_CHANGED',
      title: 'Hak akses role diubah',
      message: `${req.session!.name} mengubah daftar hak akses role (berlaku untuk semua pengguna role tersebut).`,
      excludeUserId: req.session!.userId,
    });
    res.json({ roles: result.roles });
  }));
}
