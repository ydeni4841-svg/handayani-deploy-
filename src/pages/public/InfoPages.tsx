import React, { useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Briefcase, ChevronDown, FileText, HelpCircle, Lock, Mail, MapPin, MessageCircle, Navigation, Newspaper, Phone, Send, Upload, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { buildWhatsappFallbackUrl, getDefaultWhatsappNumber } from '../../shared/domain';
import { submitPublicLeadToFirestore } from '../../lib/firebase';
import { EmptyState, SafeImage } from '../../components/ui/SharedUI';
import { Badge, Button, Field, Input, Select, Textarea, buttonClass, cn, PhoneInput } from '../../components/ui/primitives';
import { PublicPageHeader } from '../../components/layout/PublicPageHeader';
import { UPLOAD_ACCEPT_DOCUMENTS, prepareUploadFile } from '../../lib/fileUpload';

function osmEmbed(lat: number, lng: number, span: number, marker = true) {
  return `https://www.openstreetmap.org/export/embed.html?bbox=${lng - span}%2C${lat - span}%2C${lng + span}%2C${lat + span}&layer=mapnik${marker ? `&marker=${lat}%2C${lng}` : ''}`;
}

// ================================================================= Lokasi

export function LocationPage() {
  const { publicData } = useApp();
  const project = publicData.projects[0];
  const lat = project?.latitude ?? -0.0263;
  const lng = project?.longitude ?? 109.3425;
  const gmapsUrl = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

  return (
    <div>
      <PublicPageHeader
        eyebrow="Lokasi proyek"
        title={project?.name || 'Lokasi perumahan'}
        description={project?.address}
        actions={
          <a href={gmapsUrl} target="_blank" rel="noopener noreferrer" className={buttonClass('primary', 'lg')}>
            <Navigation className="h-4 w-4" aria-hidden="true" />
            Buka di Google Maps
          </a>
        }
      />
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 lg:grid-cols-12 lg:px-8">
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card lg:col-span-8">
          <iframe title="Peta lokasi proyek" src={osmEmbed(lat, lng, 0.02)} className="h-[360px] w-full border-0 sm:h-[480px]" loading="lazy" />
        </div>
        <aside className="space-y-6 lg:col-span-4">
          <div className="rounded-2xl border border-line bg-surface p-6">
            <h2 className="flex items-center gap-2 font-display text-base font-semibold text-ink">
              <MapPin className="h-[18px] w-[18px] text-brand-fg" aria-hidden="true" /> Alamat
            </h2>
            <p className="mt-2 text-sm text-ink-soft">{project?.address || '—'}</p>
            <p className="mt-2 font-mono text-xs tabular-nums text-ink-muted">{lat}, {lng}</p>
          </div>
          {project?.accessDirections && (
            <div className="rounded-2xl border border-line bg-surface p-6">
              <h2 className="font-display text-base font-semibold text-ink">Petunjuk akses</h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-soft">{project.accessDirections}</p>
            </div>
          )}
          {(project?.nearbyFacilities || []).length > 0 && (
            <div className="rounded-2xl border border-line bg-surface p-6">
              <h2 className="font-display text-base font-semibold text-ink">Fasilitas sekitar</h2>
              <ul className="mt-3 space-y-2 text-sm text-ink-soft">
                {(project?.nearbyFacilities || []).map((facility) => (
                  <li key={facility} className="flex items-start gap-2">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                    {facility}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

// ================================================================= Berita

export function NewsPage() {
  const { slug } = useParams();
  const { publicData } = useApp();
  const [categoryFilter, setCategoryFilter] = useState('SEMUA');
  const articles = publicData.news;
  const categories = ['SEMUA', ...Array.from(new Set(articles.map((a) => a.category)))];

  if (slug) {
    const article = articles.find((a) => a.slug === slug);
    const related = articles.filter((a) => a.slug !== slug).slice(0, 2);
    if (!article) {
      return (
        <div className="mx-auto max-w-3xl px-4 py-20">
          <EmptyState icon={Newspaper} title="Artikel tidak ditemukan" description="Artikel mungkin sudah dihapus atau tautannya berubah." />
          <div className="mt-6 text-center">
            <Link to="/berita" className={buttonClass('secondary')}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Kembali ke berita
            </Link>
          </div>
        </div>
      );
    }
    return (
      <div className="px-4 py-10 sm:px-6 lg:py-14">
        <article className="mx-auto max-w-3xl">
          <Link to="/berita" className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-brand-fg">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Semua berita
          </Link>
          <p className="mt-6 text-sm text-ink-muted">{article.category} · <span className="tabular-nums">{article.publishedAt}</span></p>
          <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink [text-wrap:balance] sm:text-4xl">{article.title}</h1>
          <div className="mt-8 aspect-[16/9] overflow-hidden rounded-2xl bg-brand-soft">
            <SafeImage src={article.thumbnailUrl} alt={article.title} className="h-full w-full object-cover" />
          </div>
          <div className="mt-8 whitespace-pre-line text-base leading-[1.8] text-ink-soft [text-wrap:pretty]">{article.content}</div>
        </article>
        {related.length > 0 && (
          <div className="mx-auto mt-16 max-w-3xl border-t border-line pt-10">
            <h2 className="font-display text-lg font-semibold text-ink">Artikel lainnya</h2>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {related.map((item) => (
                <Link key={item.id} to={`/berita/${encodeURIComponent(item.slug)}`} className="group rounded-xl border border-line bg-surface p-5 transition-shadow hover:shadow-pop">
                  <p className="text-xs text-ink-muted">{item.category} · {item.publishedAt}</p>
                  <h3 className="mt-1.5 font-display text-base font-semibold text-ink group-hover:text-brand-fg">{item.title}</h3>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  const filtered = categoryFilter === 'SEMUA' ? articles : articles.filter((a) => a.category === categoryFilter);

  return (
    <div>
      <PublicPageHeader eyebrow="Publikasi resmi" title="Berita & informasi" description="Kabar terbaru seputar proyek, promo, dan informasi KPR.">
        {categories.length > 2 && (
          <div className="mt-8 flex gap-2 relative overflow-x-auto pb-1 [scrollbar-width:none]" role="tablist" aria-label="Kategori berita">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={categoryFilter === cat}
                onClick={() => setCategoryFilter(cat)}
                className={cn(
                  'shrink-0 rounded-full px-4 py-1.5 text-sm font-medium transition-colors',
                  categoryFilter === cat ? 'bg-brand text-white' : 'bg-canvas text-ink-soft ring-1 ring-inset ring-line hover:text-ink'
                )}
              >
                {cat === 'SEMUA' ? 'Semua' : cat}
              </button>
            ))}
          </div>
        )}
      </PublicPageHeader>
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        {filtered.length === 0 ? (
          <EmptyState icon={Newspaper} title="Belum ada berita" description="Publikasi terbaru akan tampil di sini." />
        ) : (
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {filtered.map((article) => (
              <Link key={article.id} to={`/berita/${encodeURIComponent(article.slug)}`} className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-surface transition-shadow hover:shadow-pop">
                <div className="aspect-[16/10] overflow-hidden bg-brand-soft">
                  <SafeImage src={article.thumbnailUrl} alt={article.title} className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]" />
                </div>
                <div className="flex flex-1 flex-col p-5">
                  <p className="text-xs text-ink-muted">{article.category} · <span className="tabular-nums">{article.publishedAt}</span></p>
                  <h2 className="mt-2 font-display text-lg font-semibold leading-snug text-ink group-hover:text-brand-fg">{article.title}</h2>
                  <p className="mt-2 line-clamp-3 flex-1 text-sm text-ink-soft">{article.excerpt}</p>
                  <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-fg">
                    Baca selengkapnya <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ================================================================= FAQ

export function FaqPage() {
  const { publicData } = useApp();
  const [openId, setOpenId] = useState<string | null>(publicData.faqs[0]?.id || null);

  return (
    <div>
      <PublicPageHeader eyebrow="Pusat bantuan" title="Pertanyaan umum" description="Jawaban singkat seputar pembelian rumah, KPR, dan layanan kami." />
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        {publicData.faqs.length === 0 ? (
          <EmptyState icon={HelpCircle} title="Belum ada pertanyaan" description="Hubungi kami bila ada pertanyaan yang belum terjawab." />
        ) : (
          <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
            {publicData.faqs.map((faq) => {
              const isOpen = openId === faq.id;
              return (
                <div key={faq.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={`faq-${faq.id}`}
                    onClick={() => setOpenId(isOpen ? null : faq.id)}
                    className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left font-display text-[15px] font-semibold text-ink hover:bg-canvas/60"
                  >
                    <span>{faq.question}</span>
                    <ChevronDown className={cn('h-5 w-5 shrink-0 text-ink-muted transition-transform', isOpen && 'rotate-180')} aria-hidden="true" />
                  </button>
                  {isOpen && (
                    <div id={`faq-${faq.id}`} className="px-6 pb-6 text-sm leading-relaxed text-ink-soft animate-fade-in">{faq.answer}</div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <div className="mt-8 flex flex-col items-start gap-3 rounded-2xl bg-brand-soft p-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-ink-soft"><span className="font-semibold text-ink">Masih ada pertanyaan?</span> Tim kami siap membantu.</p>
          <Link to="/kontak" className={buttonClass('primary')}>Hubungi kami</Link>
        </div>
      </div>
    </div>
  );
}

// ================================================================= Kontak

export function ContactPage() {
  const { publicData, addToast } = useApp();
  const s = publicData.websiteSettings;
  const project = publicData.projects[0];
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  const waUrl = buildWhatsappFallbackUrl(
    s?.whatsappNumber || getDefaultWhatsappNumber(),
    `Halo ${s?.companyName || 'PT Handayani Citra Khatulistiwa'}, saya ingin konsultasi properti.`
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const resp = await fetch('/api/public/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, phone, email, message, source: 'WEBSITE_KONTAK' }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        addToast('error', data.error || 'Gagal mengirim pesan.');
        return;
      }
      submitPublicLeadToFirestore({
        id: data.lead.id,
        name,
        phone,
        email: email || undefined,
        message: message || undefined,
        source: 'WEBSITE_KONTAK',
        createdAt: data.lead.createdAt,
      }).catch(() => {});
      addToast('success', 'Pesan konsultasi Anda tersimpan. Tim kami akan menghubungi Anda.');
      setName('');
      setPhone('');
      setEmail('');
      setMessage('');
    } catch {
      addToast('error', 'Terjadi kesalahan jaringan. Pesan Anda masih ada di formulir, silakan coba lagi.');
    } finally {
      setSaving(false);
    }
  };

  const contactItems = [
    { icon: MapPin, label: 'Kantor pemasaran', value: s?.officeAddress },
    { icon: Phone, label: 'WhatsApp resmi', value: s?.whatsappNumber ? `+${s.whatsappNumber}` : undefined },
    { icon: Mail, label: 'Email', value: s?.email },
  ].filter((item) => item.value);

  return (
    <div>
      <PublicPageHeader eyebrow="Hubungi kami" title="Kontak & konsultasi" description="Sampaikan kebutuhan Anda — setiap permintaan langsung diteruskan ke tim marketing." />
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 lg:grid-cols-12 lg:px-8">
        <aside className="space-y-6 lg:col-span-5">
          <div className="rounded-2xl border border-line bg-surface p-6">
            <ul className="space-y-5">
              {contactItems.map((item) => (
                <li key={item.label} className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand-fg">
                    <item.icon className="h-[18px] w-[18px]" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-ink-muted">{item.label}</p>
                    <p className="mt-0.5 break-words text-sm text-ink">{item.value}</p>
                  </div>
                </li>
              ))}
            </ul>
            <a href={waUrl} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary', 'lg', 'mt-6 w-full')}>
              <MessageCircle className="h-4 w-4 text-success" aria-hidden="true" /> Chat via WhatsApp
            </a>
          </div>
          <div className="overflow-hidden rounded-2xl border border-line bg-surface">
            <iframe title="Peta kantor" src={osmEmbed(project?.latitude ?? -0.0263, project?.longitude ?? 109.3425, 0.015, false)} className="h-60 w-full border-0" loading="lazy" />
          </div>
        </aside>

        <div className="rounded-2xl border border-line bg-surface p-6 shadow-card sm:p-8 lg:col-span-7">
          <h2 className="font-display text-xl font-bold text-ink">Formulir konsultasi</h2>
          <p className="mt-1 text-sm text-ink-muted">Kami membalas pada jam kerja, biasanya di hari yang sama.</p>
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <Field label="Nama lengkap" htmlFor="contact-name" required>
              <Input id="contact-name" required autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nomor WhatsApp / HP" htmlFor="contact-phone" required hint="Diawali 62 (awalan 0 otomatis menjadi 62), 12–14 angka.">
                <PhoneInput id="contact-phone" required autoComplete="tel" value={phone} onValueChange={setPhone} />
              </Field>
              <Field label="Email" htmlFor="contact-email">
                <Input id="contact-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
            </div>
            <Field label="Pesan atau kebutuhan" htmlFor="contact-msg" required hint="Mis. tipe unit yang diminati, skema KPR, atau jadwal survei.">
              <Textarea id="contact-msg" rows={5} required value={message} onChange={(e) => setMessage(e.target.value)} />
            </Field>
            <Button type="submit" size="lg" loading={saving} icon={Send}>{saving ? 'Mengirim…' : 'Kirim konsultasi'}</Button>
          </form>
        </div>
      </div>
    </div>
  );
}

// ================================================================= Karier

export function CareerPage() {
  const { publicData, addToast } = useApp();
  const vacancies = publicData.jobVacancies;
  const [selectedVacancyId, setSelectedVacancyId] = useState(vacancies[0]?.id || '');
  const [applicantName, setApplicantName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [coverLetter, setCoverLetter] = useState('');
  const [cvFile, setCvFile] = useState<{ name: string; type: string; base64: string } | null>(null);
  const [cvError, setCvError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    setCvError('');
    if (!file) return;
    try {
      const prepared = await prepareUploadFile(file, { maxBytes: 3 * 1024 * 1024, allowPdf: true, label: 'CV' });
      setCvFile({ name: prepared.originalName, type: prepared.mimeType, base64: prepared.dataUrl });
    } catch (error) {
      setCvError(error instanceof Error ? error.message : 'Berkas CV tidak dapat dibaca.');
      input.value = '';
    }
  };

  const clearFile = () => {
    setCvFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cvFile) {
      setCvError('Silakan unggah berkas CV (PDF/JPG/PNG).');
      return;
    }
    setSubmitting(true);
    try {
      const resp = await fetch('/api/public/karier/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vacancyId: selectedVacancyId || vacancies[0]?.id,
          applicantName,
          email,
          phone,
          coverLetter,
          cvFileName: cvFile.name,
          cvMimeType: cvFile.type,
          cvBase64: cvFile.base64,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        addToast('error', data.error || 'Gagal mengirim lamaran.');
        return;
      }
      addToast('success', 'Lamaran kerja Anda berhasil dikirim.');
      setApplicantName('');
      setEmail('');
      setPhone('');
      setCoverLetter('');
      clearFile();
    } catch {
      addToast('error', 'Terjadi kesalahan saat mengirim lamaran. Data Anda masih tersimpan di formulir.');
    } finally {
      setSubmitting(false);
    }
  };

  const chooseVacancy = (id: string) => {
    setSelectedVacancyId(id);
    document.getElementById('form-lamaran')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div>
      <PublicPageHeader eyebrow="Bergabung bersama kami" title="Karier & lowongan" description="Bangun karier di bidang properti bersama tim yang berkembang." />
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 lg:grid-cols-12 lg:px-8">
        <div className="space-y-4 lg:col-span-7">
          {vacancies.length === 0 ? (
            <EmptyState icon={Briefcase} title="Belum ada lowongan terbuka" description="Pantau halaman ini untuk lowongan berikutnya." />
          ) : (
            vacancies.map((job) => {
              const selected = selectedVacancyId === job.id;
              return (
                <article key={job.id} className={cn('rounded-2xl border bg-surface p-6 transition-colors', selected ? 'border-brand/40 ring-2 ring-brand/10' : 'border-line')}>
                  <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                    <span>{job.department}</span>
                    <span aria-hidden="true">·</span>
                    <span>{job.location}</span>
                    <Badge tone="accent" icon={false}>{job.employmentType}</Badge>
                  </div>
                  <h2 className="mt-2 font-display text-xl font-bold text-ink">{job.title}</h2>
                  {job.description && <p className="mt-2 text-sm leading-relaxed text-ink-soft">{job.description}</p>}
                  {job.requirements.length > 0 && (
                    <ul className="mt-4 space-y-1.5 text-sm text-ink-soft">
                      {job.requirements.map((requirement, index) => (
                        <li key={index} className="flex items-start gap-2">
                          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                          {requirement}
                        </li>
                      ))}
                    </ul>
                  )}
                  <Button variant={selected ? 'primary' : 'secondary'} className="mt-5" onClick={() => chooseVacancy(job.id)}>
                    {selected ? 'Posisi dipilih' : 'Lamar posisi ini'}
                  </Button>
                </article>
              );
            })
          )}
        </div>

        {vacancies.length > 0 && (
          <aside className="lg:col-span-5">
            <div id="form-lamaran" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-6 shadow-card lg:sticky lg:top-24">
              <h2 className="font-display text-lg font-bold text-ink">Formulir lamaran</h2>
              <form onSubmit={handleApply} className="mt-5 space-y-4">
                <Field label="Posisi dilamar" htmlFor="job-select" required>
                  <Select id="job-select" value={selectedVacancyId} onChange={(e) => setSelectedVacancyId(e.target.value)}>
                    {vacancies.map((vacancy) => (
                      <option key={vacancy.id} value={vacancy.id}>{vacancy.title}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Nama lengkap" htmlFor="job-name" required>
                  <Input id="job-name" required autoComplete="name" value={applicantName} onChange={(e) => setApplicantName(e.target.value)} />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                  <Field label="Email" htmlFor="job-email" required>
                    <Input id="job-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                  </Field>
                  <Field label="Nomor HP" htmlFor="job-phone" required hint="Diawali 62 (awalan 0 otomatis menjadi 62), 12–14 angka.">
                    <PhoneInput id="job-phone" required autoComplete="tel" value={phone} onValueChange={setPhone} />
                  </Field>
                </div>
                <Field label="CV" htmlFor="job-cv" required hint="PDF, JPG, atau PNG — maksimal 3 MB." error={cvError || null}>
                  {cvFile ? (
                    <div className="flex items-center gap-3 rounded-lg border border-line bg-canvas px-3 py-2.5">
                      <FileText className="h-4 w-4 shrink-0 text-brand-fg" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate text-sm text-ink">{cvFile.name}</span>
                      <button type="button" onClick={clearFile} aria-label="Hapus berkas CV" className="rounded p-1 text-ink-muted hover:bg-surface hover:text-ink">
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <label htmlFor="job-cv" className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong px-3 py-5 text-sm text-ink-soft transition-colors hover:border-brand/50 hover:bg-brand-soft/50">
                      <Upload className="h-4 w-4 text-brand-fg" aria-hidden="true" /> Pilih berkas CV
                    </label>
                  )}
                  <input ref={fileInputRef} id="job-cv" type="file" accept={UPLOAD_ACCEPT_DOCUMENTS} onChange={handleFileChange} className="sr-only" />
                </Field>
                <Field label="Ringkasan pengalaman" htmlFor="job-cover">
                  <Textarea id="job-cover" rows={3} value={coverLetter} onChange={(e) => setCoverLetter(e.target.value)} />
                </Field>
                <Button type="submit" size="lg" loading={submitting} className="w-full">{submitting ? 'Mengirim lamaran…' : 'Kirim lamaran'}</Button>
              </form>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

// ================================================================= Cek progres

export function CheckProgressPage() {
  const { authUser } = useApp();
  return (
    <div className="px-4 py-16 sm:px-6 lg:py-24">
      <div className="mx-auto max-w-xl text-center animate-rise-in">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-brand-soft text-brand-fg">
          <Lock className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="mt-6 font-display text-3xl font-bold tracking-tight text-ink">Cek progres pengajuan</h1>
        <p className="mt-4 leading-relaxed text-ink-soft">
          Demi kerahasiaan data pribadi (NIK, penghasilan, dan dokumen legalitas), progres pengajuan hanya dapat dilihat melalui akun konsumen yang terdaftar.
        </p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          {authUser?.role === 'KONSUMEN' ? (
            <Link to="/konsumen/dashboard" className={buttonClass('primary', 'lg')}>Buka progres saya</Link>
          ) : (
            <>
              <Link to="/login" className={buttonClass('primary', 'lg')}>Masuk untuk cek progres</Link>
              <Link to="/daftar-konsumen" className={buttonClass('secondary', 'lg')}>Daftar akun konsumen</Link>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
