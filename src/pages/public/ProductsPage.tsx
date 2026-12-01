import React, { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { BedDouble, Bath, Building2, Car, CheckCircle2, ChevronDown, Expand, Home, Images, Layers, MapPin, MessageCircle, Ruler, Send } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { submitPublicLeadToFirestore } from '../../lib/firebase';
import { buildWhatsappFallbackUrl, filterAvailableCatalog, formatRupiah, formatBlockLabel, getDefaultWhatsappNumber, sortUnitsByAvailability } from '../../shared/domain';
import type { HouseType } from '../../shared/types';
import { EmptyState, SafeImage } from '../../components/ui/SharedUI';
import { ImageLightbox, type LightboxImage } from '../../components/ui/ImageLightbox';
import { Badge, Button, Field, Input, Select, Skeleton, Textarea, buttonClass, cn, PhoneInput } from '../../components/ui/primitives';

const PROJECT_STATUS_LABELS: Record<string, string> = {
  AKTIF: 'Pemasaran dibuka',
  SEGERA_HADIR: 'Segera hadir',
  SELESAI: 'Pemasaran selesai',
};

/** Galeri yang sedang dibuka di lightbox: daftar foto + judul + posisi aktif. */
interface LightboxState {
  title: string;
  images: LightboxImage[];
  index: number;
}

// Tanpa h-full: di kartu tipe rumah rasio 4:3 harus menang atas tinggi kolom (h-full membuatnya meregang).
const TILE_CLASS = 'group relative block w-full overflow-hidden bg-brand-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';
const ZOOM_IMG_CLASS = 'h-full w-full object-cover transition-transform duration-500 ease-out motion-safe:group-hover:scale-[1.03]';

/**
 * Galeri bento dengan rasio tetap: foto utama ±1,6:1 + maksimal dua foto samping (≈ rasio sama),
 * sehingga foto landscape 4:3 maupun 16:9 hanya sedikit terpotong. Tinggi dibatasi agar muat di layar laptop.
 * Semua foto dapat dibuka utuh lewat lightbox.
 */
function ProjectGallery({ images, projectName, onOpen }: { images: string[]; projectName: string; onOpen: (index: number) => void }) {
  const count = images.length;
  const side = images.slice(1, 3);
  const hiddenCount = Math.max(0, count - 3);
  return (
    <div
      className={cn(
        'relative mt-8 grid gap-2 sm:gap-3 sm:max-h-[min(560px,70vh)]',
        count === 1 && 'sm:aspect-[21/9]',
        count === 2 && 'sm:aspect-[8/3] sm:grid-cols-2',
        count >= 3 && 'sm:aspect-[12/5] sm:grid-cols-3 sm:grid-rows-2'
      )}
    >
      <button
        type="button"
        onClick={() => onOpen(0)}
        aria-label={`Buka foto utama ${projectName}${count > 1 ? ` (1 dari ${count})` : ''}`}
        className={cn(TILE_CLASS, 'aspect-[16/10] rounded-2xl sm:aspect-auto sm:h-full', count >= 3 && 'sm:col-span-2 sm:row-span-2')}
      >
        <SafeImage src={images[0]} alt={`${projectName} — foto utama`} loading="eager" className={ZOOM_IMG_CLASS} />
      </button>
      {side.map((image, i) => {
        const index = i + 1;
        const showMore = hiddenCount > 0 && index === side.length;
        return (
          <button
            key={`${image}-${index}`}
            type="button"
            onClick={() => onOpen(index)}
            aria-label={showMore ? `Lihat ${hiddenCount} foto lainnya` : `Buka foto ${index + 1} dari ${count}`}
            className={cn(TILE_CLASS, 'hidden h-full rounded-2xl sm:block')}
          >
            <SafeImage src={image} alt={`${projectName} galeri ${index + 1}`} className={ZOOM_IMG_CLASS} />
          </button>
        );
      })}
      {count > 1 && (
        <button
          type="button"
          onClick={() => onOpen(0)}
          className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-lg bg-surface/95 px-3 py-2 text-sm font-medium text-ink shadow-card ring-1 ring-line backdrop-blur transition-colors hover:bg-surface"
        >
          <Images className="h-4 w-4" aria-hidden="true" />
          Lihat semua foto ({count})
        </button>
      )}
    </div>
  );
}

function houseTypeImages(ht: HouseType): LightboxImage[] {
  const images: LightboxImage[] = [];
  if (ht.imageUrl) images.push({ src: ht.imageUrl, alt: `Foto ${ht.name}`, caption: 'Tampak rumah' });
  // Denah hanya ditampilkan bila berbeda dari foto utama (hindari foto ganda).
  if (ht.floorPlanImage && ht.floorPlanImage !== ht.imageUrl) images.push({ src: ht.floorPlanImage, alt: `Denah ${ht.name}`, caption: 'Denah' });
  return images;
}

export function ProductsPage() {
  const { slug } = useParams();
  const { publicData, loadingPublic, addToast } = useApp();
  const projects = publicData.projects;
  const project = slug ? projects.find((p) => p.slug === slug) || projects[0] : projects[0];
  // Server sudah menyaring katalog; disaring ulang di sini sebagai pengaman (hanya blok TERSEDIA dan
  // tipe yang masih punya blok tersedia).
  const catalog = filterAvailableCatalog(
    publicData.houseTypes.filter((h) => !project || h.projectId === project.id),
    publicData.houseUnits.filter((u) => !project || u.projectId === project.id),
  );
  const houseTypes = catalog.houseTypes;
  const units = catalog.houseUnits;
  const settings = publicData.websiteSettings;

  const [selectedTypeId, setSelectedTypeId] = useState<string>('');
  const [openDetailId, setOpenDetailId] = useState<string>('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const location = useLocation();
  const hasProject = Boolean(project);

  // Tautan "/produk#ajukan-minat" (mis. dari Beranda): gulir ke formulir setelah data proyek tampil.
  useEffect(() => {
    if (location.hash !== '#ajukan-minat' || !hasProject) return;
    const timer = window.setTimeout(() => document.getElementById('ajukan-minat')?.scrollIntoView({ block: 'start' }), 50);
    return () => window.clearTimeout(timer);
  }, [location.hash, hasProject]);

  const waHref = buildWhatsappFallbackUrl(
    settings?.whatsappNumber || getDefaultWhatsappNumber(),
    `Halo Marketing, saya ingin menanyakan ketersediaan unit di ${project?.name || 'Khatulistiwa Residence'}.`
  );

  const handleLeadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const resp = await fetch('/api/public/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          phone,
          email,
          message,
          source: 'WEBSITE_PRODUK',
          projectId: project?.id,
          houseTypeId: selectedTypeId || houseTypes[0]?.id,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        addToast('error', data.error || 'Gagal mengirim pengajuan minat.');
        return;
      }
      // Best-effort sync ke Firestore (intake prospek publik).
      submitPublicLeadToFirestore({
        id: data.lead.id,
        name,
        phone,
        email: email || undefined,
        message: message || undefined,
        source: 'WEBSITE_PRODUK',
        createdAt: data.lead.createdAt,
      }).catch(() => {});

      addToast('success', 'Pengajuan minat Anda berhasil dikirim. Marketing kami akan segera menghubungi Anda.');
      setName('');
      setPhone('');
      setEmail('');
      setMessage('');
    } catch {
      addToast('error', 'Terjadi gangguan jaringan. Data Anda tetap tersimpan di formulir, silakan coba lagi.');
    } finally {
      setSubmitting(false);
    }
  };

  const focusLeadForm = () => {
    document.getElementById('ajukan-minat')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => document.getElementById('lead-name')?.focus({ preventScroll: true }), 400);
  };

  const handleApplyUnit = (houseTypeId: string, houseTypeName: string, blockCode: string) => {
    setSelectedTypeId(houseTypeId);
    setMessage(`Saya ingin mengajukan rumah ${houseTypeName} ${formatBlockLabel(blockCode)}.`);
    focusLeadForm();
  };

  const handleAskType = (houseTypeId: string) => {
    setSelectedTypeId(houseTypeId);
    focusLeadForm();
  };

  if (loadingPublic && !project) {
    return (
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-12 sm:px-6 lg:px-8" aria-busy="true">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="aspect-[16/10] w-full rounded-2xl sm:aspect-[12/5]" />
        <Skeleton className="h-56 w-full rounded-2xl" />
      </div>
    );
  }

  if (!project) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-20">
        <EmptyState icon={Home} title="Belum ada proyek perumahan" description="Proyek yang diterbitkan Admin akan tampil di halaman ini." />
      </div>
    );
  }

  // Foto proyek tanpa duplikat; jatuh ke foto hero bila galeri kosong.
  const galleryImages = Array.from(new Set((project.galleryImages.length ? project.galleryImages : [project.heroImage]).filter(Boolean)));
  if (galleryImages.length === 0) galleryImages.push(project.heroImage);
  const openProjectGallery = (index: number) => setLightbox({
    title: project.name,
    images: galleryImages.map((src, i) => ({ src, alt: `${project.name} foto ${i + 1}` })),
    index,
  });

  // Ringkasan dari data nyata.
  const pricedTypes = houseTypes.filter((ht) => ht.price > 0);
  const startingPrice = pricedTypes.length ? Math.min(...pricedTypes.map((ht) => ht.price)) : 0;
  const soldOut = houseTypes.length === 0;
  const summary = [
    startingPrice > 0 && { label: 'Harga mulai', value: formatRupiah(startingPrice) },
    { label: 'Pilihan tipe', value: `${houseTypes.length} tipe rumah` },
    { label: 'Unit tersedia', value: `${units.length} unit` },
  ].filter(Boolean) as Array<{ label: string; value: string }>;

  return (
    <div>
      {/* Header proyek */}
      <section className="border-b border-line bg-surface">
        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-3xl animate-rise-in">
              <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                <MapPin className="h-4 w-4 text-accent-strong" aria-hidden="true" />
                <span>{project.city}</span>
                <Badge tone={project.status === 'AKTIF' ? 'success' : project.status === 'SEGERA_HADIR' ? 'accent' : 'neutral'}>{PROJECT_STATUS_LABELS[project.status] || project.status}</Badge>
              </div>
              <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">{project.name}</h1>
              {project.tagline && <p className="mt-2 text-lg text-ink-soft">{project.tagline}</p>}
              {project.description && <p className="mt-3 max-w-2xl leading-relaxed text-ink-soft">{project.description}</p>}
            </div>
            <div className="flex flex-col gap-3 sm:flex-row lg:shrink-0">
              <a href="#ajukan-minat" className={buttonClass('primary', 'lg')}>Ajukan minat</a>
              <a href={waHref} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary', 'lg')}>
                <MessageCircle className="h-4 w-4 text-success" aria-hidden="true" />
                Hubungi marketing
              </a>
              <Link to="/lokasi" className={buttonClass('ghost', 'lg')}>
                <MapPin className="h-4 w-4" aria-hidden="true" />
                Lokasi
              </Link>
            </div>
          </div>

          <ProjectGallery images={galleryImages} projectName={project.name} onOpen={openProjectGallery} />

          {/* Ringkasan cepat (hanya bila masih ada unit tersedia) */}
          {!soldOut && (
            <dl className={cn('mt-6 grid grid-cols-1 divide-y divide-line rounded-2xl border border-line bg-canvas/60 sm:divide-x sm:divide-y-0', summary.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
              {summary.map((item) => (
                <div key={item.label} className="px-5 py-4">
                  <dt className="text-xs font-medium uppercase tracking-wide text-ink-muted">{item.label}</dt>
                  <dd className="mt-1 font-display text-lg font-bold tabular-nums text-ink">{item.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </section>

      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-12 lg:px-8 lg:py-16">
        {/* Tipe rumah */}
        <div className="space-y-8 lg:col-span-8">
          <div>
            <p className="text-eyebrow">Pilihan hunian</p>
            <h2 className="mt-2 font-display text-2xl font-bold text-ink">Tipe rumah & spesifikasi</h2>
          </div>

          {soldOut && (
            <div className="flex flex-col items-center rounded-2xl border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-soft text-brand-fg">
                <Home className="h-6 w-6" aria-hidden="true" />
              </span>
              <h3 className="mt-4 font-display text-lg font-bold text-ink">Semua unit sedang habis</h3>
              <p className="mt-2 max-w-md text-sm leading-relaxed text-ink-muted">
                Unit baru atau unit yang kembali tersedia akan langsung tampil di halaman ini. Daftarkan minat Anda
                agar tim marketing menghubungi Anda lebih dulu saat unit tersedia.
              </p>
              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <Button onClick={focusLeadForm} icon={Send}>Daftarkan minat</Button>
                <a href={waHref} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary', 'md')}>
                  <MessageCircle className="h-4 w-4 text-success" aria-hidden="true" />
                  Tanya marketing
                </a>
              </div>
            </div>
          )}

          {houseTypes.map((ht) => {
            const typeUnits = sortUnitsByAvailability(units.filter((u) => u.houseTypeId === ht.id));
            const availableCount = typeUnits.filter((u) => u.status === 'TERSEDIA').length;
            const detailOpen = openDetailId === ht.id;
            const photos = houseTypeImages(ht);
            const installments = [
              { label: '10 tahun', value: ht.installment10 },
              { label: '15 tahun', value: ht.installment15 },
              { label: '20 tahun', value: ht.installment20 },
            ].filter((item) => (item.value || 0) > 0);
            const specs = [
              { icon: Ruler, label: 'Luas tanah', value: `${ht.landArea} m²` },
              { icon: Home, label: 'Luas bangunan', value: `${ht.buildingArea} m²` },
              { icon: BedDouble, label: 'Kamar tidur', value: ht.bedrooms },
              { icon: Bath, label: 'Kamar mandi', value: ht.bathrooms },
              ...(ht.carport > 0 ? [{ icon: Car, label: 'Carport', value: ht.carport }] : []),
              ...(ht.floors > 0 ? [{ icon: Layers, label: 'Lantai', value: ht.floors }] : []),
            ];
            const openPhotos = (index: number) => photos.length && setLightbox({ title: ht.name, images: photos, index });
            return (
              <article key={ht.id} className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
                <div className="grid gap-0 md:grid-cols-12">
                  {/* Foto: rasio 4:3 tetap, tidak meregang mengikuti tinggi teks */}
                  <div className="p-3 md:col-span-5 md:p-4 md:pr-0">
                    <button
                      type="button"
                      onClick={() => openPhotos(0)}
                      disabled={photos.length === 0}
                      aria-label={`Perbesar foto ${ht.name}`}
                      className={cn(TILE_CLASS, 'aspect-[4/3] rounded-xl disabled:cursor-default')}
                    >
                      <SafeImage src={ht.imageUrl} alt={`Tipe ${ht.name}`} className={ZOOM_IMG_CLASS} />
                      <span className="absolute left-3 top-3">
                        <Badge tone="success" className="shadow-card">{availableCount} blok tersedia</Badge>
                      </span>
                      {photos.length > 0 && (
                        <span className="absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-md bg-black/55 px-2 py-1 text-xs font-medium text-white opacity-90 transition-opacity group-hover:opacity-100">
                          <Expand className="h-3.5 w-3.5" aria-hidden="true" />
                          {photos.length > 1 ? `${photos.length} foto` : 'Perbesar'}
                        </span>
                      )}
                    </button>
                    {photos.some((photo) => photo.caption === 'Denah') && (
                      <button type="button" onClick={() => openPhotos(photos.length - 1)} className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-brand-fg hover:underline">
                        <Building2 className="h-4 w-4" aria-hidden="true" />
                        Lihat denah
                      </button>
                    )}
                  </div>

                  <div className="flex flex-col gap-4 p-5 md:col-span-7 md:p-6">
                    <div className="min-w-0">
                      <h3 className="font-display text-xl font-bold text-ink">{ht.name}</h3>
                      {(ht.typeLabel || ht.location) && (
                        <div className="mt-1 space-y-1 text-sm text-ink-muted">
                          {ht.typeLabel && <p>Tipe {ht.typeLabel}</p>}
                          {ht.location && (
                            <p className="flex items-start gap-1.5">
                              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>{ht.location}</span>
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    <div>
                      <p className="text-xs font-medium text-ink-muted">Harga</p>
                      <p className="font-display text-2xl font-bold tabular-nums text-brand-fg">{ht.price > 0 ? formatRupiah(ht.price) : ht.priceNote || 'Hubungi marketing'}</p>
                    </div>

                    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-3">
                      {specs.map((spec) => (
                        <div key={spec.label} className="bg-surface px-3 py-2.5">
                          <dt className="flex items-center gap-1.5 text-xs text-ink-muted"><spec.icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{spec.label}</dt>
                          <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">{spec.value}</dd>
                        </div>
                      ))}
                    </dl>

                    {installments.length > 0 && (
                      <div>
                        <p className="text-xs font-medium text-ink-muted">Estimasi cicilan per bulan</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {installments.map((item) => (
                            <span key={item.label} className="rounded-lg bg-accent-soft px-3 py-1.5 text-sm">
                              <span className="text-ink-muted">{item.label} · </span>
                              <strong className="tabular-nums text-ink">{formatRupiah(item.value || 0)}</strong>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Detail melebar penuh di bawah foto + ringkasan */}
                {(ht.description || ht.specifications.length > 0) && (
                  <div className="space-y-4 border-t border-line px-5 py-5 md:px-6">
                    {ht.description && <p className="text-sm leading-relaxed text-ink-soft">{ht.description}</p>}
                    {ht.specifications.length > 0 && (
                      <ul className="grid gap-x-6 gap-y-2 text-sm text-ink-soft sm:grid-cols-2">
                        {ht.specifications.map((spec, index) => (
                          <li key={index} className="flex items-start gap-2">
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent-strong" aria-hidden="true" />
                            <span>{spec}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 border-t border-line bg-canvas/40 px-5 py-4 md:px-6">
                  <Button
                    variant="secondary"
                    aria-expanded={detailOpen}
                    aria-controls={`unit-detail-${ht.id}`}
                    onClick={() => setOpenDetailId(detailOpen ? '' : ht.id)}
                  >
                    {detailOpen ? 'Sembunyikan blok' : `Lihat ${typeUnits.length} blok tersedia`}
                    <ChevronDown className={cn('h-4 w-4 transition-transform', detailOpen && 'rotate-180')} aria-hidden="true" />
                  </Button>
                  <Button variant="ghost" onClick={() => handleAskType(ht.id)}>Tanya tipe ini</Button>
                </div>

                {detailOpen && (
                  <div id={`unit-detail-${ht.id}`} className="border-t border-line bg-canvas/60 p-5 animate-fade-in md:p-6">
                    <p className="text-sm text-ink-muted">
                      <span className="font-semibold text-ink">{availableCount}</span> blok tersedia · blok yang sudah dipesan atau terjual tidak ditampilkan
                    </p>
                    <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                      {typeUnits.map((unit) => (
                        <li key={unit.id} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-ink">{formatBlockLabel(unit.blockCode)}</p>
                            <Badge tone="success" className="mt-1">Tersedia</Badge>
                          </div>
                          <Button size="sm" onClick={() => handleApplyUnit(ht.id, ht.name, unit.blockCode)}>Ajukan rumah</Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            );
          })}
        </div>

        {/* Formulir minat (menempel di desktop) */}
        <aside className="lg:col-span-4">
          <div id="ajukan-minat" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-6 shadow-card lg:sticky lg:top-24">
            <h2 className="font-display text-lg font-bold text-ink">Ajukan minat unit</h2>
            <p className="mt-1 text-sm text-ink-muted">Tim marketing akan mengirimkan harga resmi, brosur, dan jadwal survei.</p>
            <form onSubmit={handleLeadSubmit} className="mt-5 space-y-4">
              <Field label="Nama lengkap" htmlFor="lead-name" required>
                <Input id="lead-name" required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </Field>
              <Field label="Nomor WhatsApp / HP" htmlFor="lead-phone" required hint="Contoh: 6281234567890 (awalan 0 otomatis menjadi 62).">
                <PhoneInput id="lead-phone" required autoComplete="tel" value={phone} onValueChange={setPhone} />
              </Field>
              <Field label="Email" htmlFor="lead-email">
                <Input id="lead-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              {!soldOut && (
                <Field label="Tipe yang diminati" htmlFor="lead-type">
                  <Select id="lead-type" value={selectedTypeId} onChange={(e) => setSelectedTypeId(e.target.value)}>
                    <option value="">Pilih tipe rumah</option>
                    {houseTypes.map((ht) => (
                      <option key={ht.id} value={ht.id}>{ht.name}</option>
                    ))}
                  </Select>
                </Field>
              )}
              <Field label="Catatan atau rencana survei" htmlFor="lead-msg">
                <Textarea id="lead-msg" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
              </Field>
              <Button type="submit" loading={submitting} icon={Send} className="w-full" size="lg">
                {submitting ? 'Mengirim…' : 'Kirim pengajuan minat'}
              </Button>
            </form>
          </div>
        </aside>
      </div>

      <ImageLightbox
        images={lightbox?.images || []}
        index={lightbox ? lightbox.index : null}
        title={lightbox?.title || ''}
        onClose={() => setLightbox(null)}
        onIndexChange={(index) => setLightbox((prev) => (prev ? { ...prev, index } : prev))}
      />
    </div>
  );
}
