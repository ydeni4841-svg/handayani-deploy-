import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BedDouble, Bath, Building2, FileCheck2, MapPin, MessageCircle, Ruler, ShieldCheck, Trees } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { buildWhatsappFallbackUrl, filterAvailableCatalog, formatCompactRupiah, formatRupiah, getDefaultWhatsappNumber } from '../../shared/domain';
import { DEFAULT_HOME_CONTENT } from '../../shared/public-content';
import { SafeImage } from '../../components/ui/SharedUI';
import { Badge, Skeleton, buttonClass } from '../../components/ui/primitives';

const FEATURE_ICONS = [ShieldCheck, Building2, Trees, FileCheck2];

function SectionHeading({ eyebrow, title, description, action }: { eyebrow?: string; title: React.ReactNode; description?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-2xl">
        {eyebrow && <p className="text-eyebrow mb-3">{eyebrow}</p>}
        <h2 className="font-display text-2xl font-bold text-ink [text-wrap:balance] sm:text-[2rem] sm:leading-tight">{title}</h2>
        {description && <p className="mt-3 text-base leading-relaxed text-ink-soft">{description}</p>}
      </div>
      {action}
    </div>
  );
}

function TextLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <Link to={to} className="group inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-brand-fg">
      {children}
      <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
    </Link>
  );
}

export function HomePage() {
  const { publicData, loadingPublic } = useApp();
  const settings = publicData.websiteSettings;
  const content = settings?.homeContent ?? DEFAULT_HOME_CONTENT;
  const featuredProject = publicData.projects[0];
  // Hanya tipe yang masih punya blok TERSEDIA (server sudah menyaring; disaring ulang sebagai pengaman).
  const { houseTypes, houseUnits: units } = filterAvailableCatalog(publicData.houseTypes, publicData.houseUnits);
  const latestNews = publicData.news.slice(0, 3);
  const testimonials = settings?.testimonials || [];
  const companyName = settings?.companyName || 'PT Handayani Citra Khatulistiwa';

  const waUrl = buildWhatsappFallbackUrl(
    settings?.whatsappNumber || getDefaultWhatsappNumber(),
    `Halo Marketing ${companyName}, saya tertarik berkonsultasi mengenai perumahan.`
  );
  const availableUnits = units.filter((unit) => unit.status === 'TERSEDIA').length;
  const pricedTypes = houseTypes.filter((type) => type.price > 0);
  const startingPrice = pricedTypes.length ? Math.min(...pricedTypes.map((type) => type.price)) : 0;
  // encodeURIComponent: slug apa pun tetap berada di bawah /produk/ (pertahanan berlapis untuk audit F-1).
  const projectHref = `/produk/${encodeURIComponent(featuredProject?.slug || 'khatulistiwa-residence')}`;

  if (loadingPublic) {
    return (
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-2 lg:px-8" aria-busy="true">
        <div className="space-y-4">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-4/5" />
          <Skeleton className="h-20 w-full" />
        </div>
        <Skeleton className="h-80 w-full rounded-2xl" />
      </div>
    );
  }

  return (
    <div>
      {/* Hero */}
      <section className="relative overflow-hidden border-b border-line bg-surface">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-12 sm:px-6 lg:grid-cols-12 lg:gap-12 lg:px-8 lg:py-20">
          <div className="lg:col-span-6 animate-rise-in">
            <p className="text-eyebrow">{companyName}</p>
            <h1 className="mt-4 font-display font-bold leading-[1.08] tracking-tight text-ink [text-wrap:balance]" style={{ fontSize: 'clamp(2.25rem, 4.6vw, 3.6rem)' }}>
              {settings?.heroTitle || 'Hunian Modern Terencana untuk Masa Depan Keluarga Anda'}
            </h1>
            {settings?.heroSubtitle && <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-soft">{settings.heroSubtitle}</p>}
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link to="/produk" className={buttonClass('primary', 'lg')}>
                {content.heroProductsLabel}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <a href={waUrl} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary', 'lg')}>
                <MessageCircle className="h-4 w-4 text-success" aria-hidden="true" />
                {content.heroContactLabel}
              </a>
            </div>
            <dl className="mt-10 grid max-w-lg grid-cols-3 divide-x divide-line border-t border-line pt-6">
              <div className="pr-4">
                <dt className="text-xs text-ink-muted">Tipe rumah</dt>
                <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-ink">{houseTypes.length}</dd>
              </div>
              <div className="px-4">
                <dt className="text-xs text-ink-muted">Unit tersedia</dt>
                <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-ink">{availableUnits}</dd>
              </div>
              <div className="pl-4">
                <dt className="text-xs text-ink-muted">Harga mulai</dt>
                <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-ink">{startingPrice > 0 ? formatCompactRupiah(startingPrice) : '—'}</dd>
              </div>
            </dl>
          </div>

          <div className="relative lg:col-span-6">
            <div className="aspect-[4/3] overflow-hidden rounded-2xl bg-brand-soft shadow-pop ring-1 ring-line lg:aspect-[5/4]">
              <SafeImage
                src={settings?.heroImage || '/src/assets/images/hero_residence_estate_1795026222003.jpg'}
                alt={`Kawasan perumahan ${featuredProject?.name || companyName}`}
                className="h-full w-full object-cover"
              />
            </div>
            {featuredProject && (
              <div className="absolute -bottom-5 left-4 right-4 flex items-center gap-3 rounded-xl border border-line bg-surface/95 p-4 shadow-pop backdrop-blur sm:left-6 sm:right-auto sm:max-w-sm">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-strong">
                  <MapPin className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-ink">{featuredProject.name}</p>
                  <p className="truncate text-xs text-ink-muted">{featuredProject.address || featuredProject.city}</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Tentang & keunggulan */}
      <section className="py-16 lg:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-12 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <p className="text-eyebrow mb-3">{content.aboutEyebrow}</p>
              <h2 className="font-display text-2xl font-bold text-ink [text-wrap:balance] sm:text-[2rem] sm:leading-tight">{content.aboutTitle}</h2>
              {settings?.aboutSummary && <p className="mt-4 leading-relaxed text-ink-soft">{settings.aboutSummary}</p>}
              <div className="mt-6">
                <TextLink to="/profile">{content.aboutProfileLabel}</TextLink>
              </div>
            </div>
            <div className="grid gap-x-10 gap-y-10 sm:grid-cols-2 lg:col-span-8">
              {content.featureCards.map((item, index) => {
                const Icon = FEATURE_ICONS[index % FEATURE_ICONS.length];
                return (
                  <div key={`${index}-${item.title}`} className="border-t border-line pt-6">
                    <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-soft text-brand-fg">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <h3 className="mt-4 font-display text-base font-semibold text-ink">{item.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-ink-soft">{item.description}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Tipe rumah */}
      <section className="border-y border-line bg-surface py-16 lg:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <SectionHeading
            eyebrow={content.projectsEyebrow}
            title={featuredProject?.name || 'Khatulistiwa Residence'}
            description={featuredProject?.description}
            action={<TextLink to="/produk">{content.allTypesLabel}</TextLink>}
          />
          {houseTypes.length === 0 && (
            <div className="flex flex-col items-center rounded-2xl border border-dashed border-line-strong bg-canvas/50 px-6 py-12 text-center">
              <p className="font-display text-lg font-bold text-ink">Semua unit sedang habis</p>
              <p className="mt-2 max-w-md text-sm leading-relaxed text-ink-muted">
                Unit baru akan tampil di sini begitu tersedia. Daftarkan minat Anda atau hubungi marketing untuk info unit berikutnya.
              </p>
              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <Link to="/produk#ajukan-minat" className={buttonClass('primary', 'md')}>Daftarkan minat</Link>
                <a href={waUrl} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary', 'md')}>
                  <MessageCircle className="h-4 w-4 text-success" aria-hidden="true" />
                  Hubungi marketing
                </a>
              </div>
            </div>
          )}
          <div className="grid gap-6 md:grid-cols-2 lg:gap-8">
            {houseTypes.map((type) => {
              const availableCount = units.filter((unit) => unit.houseTypeId === type.id && unit.status === 'TERSEDIA').length;
              return (
                <article key={type.id} className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-surface transition-shadow hover:shadow-pop">
                  <div className="relative aspect-[16/10] overflow-hidden bg-brand-soft">
                    <SafeImage src={type.imageUrl} alt={`Tipe ${type.name}`} className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]" />
                    <div className="absolute left-4 top-4">
                      <Badge tone={availableCount > 0 ? 'success' : 'neutral'} className="bg-surface/95 backdrop-blur">
                        {availableCount > 0 ? `${availableCount} unit tersedia` : 'Unit habis'}
                      </Badge>
                    </div>
                  </div>
                  <div className="flex flex-1 flex-col p-6">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <h3 className="font-display text-xl font-bold text-ink">{type.name}</h3>
                        {type.typeLabel && <p className="mt-0.5 text-sm text-ink-muted">{type.typeLabel}</p>}
                      </div>
                      <p className="shrink-0 text-right font-display text-lg font-bold tabular-nums text-brand-fg">
                        {type.price > 0 ? formatRupiah(type.price) : type.priceNote || 'Hubungi kami'}
                      </p>
                    </div>
                    {type.description && <p className="mt-3 line-clamp-2 flex-1 text-sm leading-relaxed text-ink-soft">{type.description}</p>}
                    <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-4 text-sm text-ink-soft">
                      <li className="flex items-center gap-1.5"><Ruler className="h-4 w-4 text-ink-muted" aria-hidden="true" /><span className="tabular-nums">LT {type.landArea} · LB {type.buildingArea} m²</span></li>
                      <li className="flex items-center gap-1.5"><BedDouble className="h-4 w-4 text-ink-muted" aria-hidden="true" />{type.bedrooms} kamar tidur</li>
                      <li className="flex items-center gap-1.5"><Bath className="h-4 w-4 text-ink-muted" aria-hidden="true" />{type.bathrooms} kamar mandi</li>
                    </ul>
                    <Link to={projectHref} className={buttonClass('secondary', 'md', 'mt-5 w-full')}>
                      {content.projectDetailLabel}
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* Fasilitas & lokasi */}
      <section className="py-16 lg:py-24">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-2 lg:gap-16 lg:px-8">
          <div className="aspect-[4/3] overflow-hidden rounded-2xl bg-brand-soft ring-1 ring-line">
            <SafeImage src={content.facilitiesImage} alt="Fasilitas kawasan perumahan" className="h-full w-full object-cover" />
          </div>
          <div>
            <p className="text-eyebrow mb-3">{content.facilitiesEyebrow}</p>
            <h2 className="font-display text-2xl font-bold text-ink [text-wrap:balance] sm:text-[2rem] sm:leading-tight">{content.facilitiesTitle}</h2>
            {(featuredProject?.facilities || []).length > 0 && (
              <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                {(featuredProject?.facilities || []).map((facility) => (
                  <li key={facility} className="flex items-start gap-2.5 text-sm text-ink-soft">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent-strong" aria-hidden="true" />
                    <span>{facility}</span>
                  </li>
                ))}
              </ul>
            )}
            {featuredProject?.address && (
              <div className="mt-8 flex items-start gap-3 rounded-xl border border-line bg-surface p-4">
                <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-brand-fg" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">{featuredProject.address}</p>
                  {featuredProject.accessDirections && <p className="mt-1 text-sm text-ink-muted">{featuredProject.accessDirections}</p>}
                </div>
              </div>
            )}
            <Link to="/lokasi" className={buttonClass('secondary', 'md', 'mt-6')}>
              {content.mapButtonLabel}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      {/* Testimoni */}
      {testimonials.length > 0 && (
        <section className="border-y border-line bg-surface py-16 lg:py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <SectionHeading eyebrow={content.testimonialsEyebrow} title={content.testimonialsTitle} />
            <div className="grid gap-6 md:grid-cols-2">
              {testimonials.map((item) => (
                <figure key={item.id} className="rounded-2xl bg-canvas p-6 sm:p-8">
                  <blockquote className="text-base leading-relaxed text-ink [text-wrap:pretty]">“{item.quote}”</blockquote>
                  <figcaption className="mt-5 text-sm">
                    <span className="font-semibold text-ink">{item.name}</span>
                    {item.unit && <span className="text-ink-muted"> · {item.unit}</span>}
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Berita */}
      {latestNews.length > 0 && (
        <section className="py-16 lg:py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <SectionHeading eyebrow={content.newsEyebrow} title={content.newsTitle} action={<TextLink to="/berita">{content.allNewsLabel}</TextLink>} />
            <div className="grid gap-6 md:grid-cols-3">
              {latestNews.map((article) => (
                <Link key={article.id} to={`/berita/${encodeURIComponent(article.slug)}`} className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-surface transition-shadow hover:shadow-pop">
                  <div className="aspect-[16/10] overflow-hidden bg-brand-soft">
                    <SafeImage src={article.thumbnailUrl} alt={article.title} className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]" />
                  </div>
                  <div className="flex flex-1 flex-col p-5">
                    <p className="text-xs text-ink-muted">{article.category} · <span className="tabular-nums">{article.publishedAt}</span></p>
                    <h3 className="mt-2 font-display text-base font-semibold leading-snug text-ink group-hover:text-brand-fg">{article.title}</h3>
                    <p className="mt-2 line-clamp-2 flex-1 text-sm text-ink-soft">{article.excerpt}</p>
                    <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-fg">
                      {content.articleLinkLabel}
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* CTA penutup */}
      <section className="px-4 pb-16 sm:px-6 lg:px-8 lg:pb-24">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 rounded-2xl bg-brand px-6 dark:bg-brand-soft dark:ring-1 dark:ring-inset dark:ring-line py-10 text-white sm:px-10 md:flex-row md:items-center md:justify-between lg:px-14 lg:py-14">
          <div className="max-w-xl">
            <h2 className="font-display text-2xl font-bold [text-wrap:balance] sm:text-3xl">{content.ctaTitle}</h2>
            <p className="mt-3 text-sm leading-relaxed text-white/75 sm:text-base">{content.ctaDescription}</p>
          </div>
          <div className="flex shrink-0 flex-col gap-3 sm:flex-row">
            <Link to="/kontak" className={buttonClass('accent', 'lg')}>{content.consultationLabel}</Link>
            <a href={waUrl} target="_blank" rel="noopener noreferrer" className={buttonClass('inverse', 'lg')}>
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              {content.whatsappLabel}
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
