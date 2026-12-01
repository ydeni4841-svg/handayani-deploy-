import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Building2,
  Eye,
  EyeOff,
  Home,
  Info,
  LayoutList,
  Palette,
  Phone,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Users,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { HomePageContent, ProfilePageContent, WebsiteSetting } from '../../shared/types';
import { DEFAULT_HOME_CONTENT, DEFAULT_PROFILE_CONTENT, DEFAULT_PUBLIC_NAVIGATION } from '../../shared/public-content';
import { ImageUploadField } from '../../components/shared/ImageUploadField';
import { DEFAULT_ACCENT, DEFAULT_BRAND, computeBrandTheme, computeDarkBrandTheme } from '../../lib/theme';
import { Alert, Button, Card, Field, IconButton, Input, SectionHeader, Select, Textarea, cn } from '../../components/ui/primitives';

/**
 * Pengaturan Website (Admin).
 * Kontrak API tidak berubah: PUT /api/admin/settings dengan objek WebsiteSetting lengkap
 * (mission & corporateValues dikirim sebagai array dari teks per baris).
 */

type SectionId = 'merek' | 'kontak' | 'navigasi' | 'beranda' | 'profil' | 'tim';

const SECTIONS: Array<{ id: SectionId; label: string; description: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'merek', label: 'Identitas & merek', description: 'Nama, slogan, logo, dan warna merek yang dipakai di seluruh website & dashboard.', icon: Palette },
  { id: 'kontak', label: 'Kontak & media sosial', description: 'Nomor WhatsApp, email, alamat kantor, dan tautan media sosial.', icon: Phone },
  { id: 'navigasi', label: 'Navigasi & footer', description: 'Menu website publik, teks tombol, dan isi footer.', icon: LayoutList },
  { id: 'beranda', label: 'Halaman beranda', description: 'Hero, keunggulan, fasilitas, berita, dan ajakan konsultasi.', icon: Home },
  { id: 'profil', label: 'Profil perusahaan', description: 'Sejarah, visi, misi, nilai, legalitas, dan struktur organisasi.', icon: Building2 },
  { id: 'tim', label: 'Tim & testimoni', description: 'Tim manajemen di halaman profil dan testimoni konsumen di beranda.', icon: Users },
];

const HEX = /^#[0-9a-f]{6}$/i;

function buildForm(settings: WebsiteSetting): WebsiteSetting {
  return {
    ...settings,
    primaryColor: HEX.test(settings.primaryColor || '') ? settings.primaryColor : DEFAULT_BRAND,
    accentColor: HEX.test(settings.accentColor || '') ? settings.accentColor : DEFAULT_ACCENT,
    publicNavigation: settings.publicNavigation ?? DEFAULT_PUBLIC_NAVIGATION.map((item) => ({ ...item })),
    homeContent: {
      ...DEFAULT_HOME_CONTENT,
      ...settings.homeContent,
      featureCards: settings.homeContent?.featureCards ?? DEFAULT_HOME_CONTENT.featureCards,
    },
    profileContent: { ...DEFAULT_PROFILE_CONTENT, ...settings.profileContent },
  };
}

interface Draft {
  form: WebsiteSetting;
  missionText: string;
  valuesText: string;
}

const draftFrom = (settings: WebsiteSetting): Draft => ({
  form: buildForm(settings),
  missionText: settings.mission.join('\n'),
  valuesText: settings.corporateValues.join('\n'),
});

/** Grup field dengan judul kecil di dalam satu kartu. */
function FieldGroup({ title, description, children, className = '' }: { title: string; description?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('space-y-4 border-t border-line pt-5 first:border-t-0 first:pt-0', className)}>
      <div>
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {description && <p className="mt-0.5 text-xs text-ink-muted">{description}</p>}
      </div>
      {children}
    </div>
  );
}

/** Input warna: pemilih warna native + kode hex yang bisa diketik. */
function ColorField({ id, label, value, onChange, hint }: { id: string; label: string; value: string; onChange: (value: string) => void; hint?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const invalid = !HEX.test(text);
  return (
    <Field label={label} htmlFor={id} hint={invalid ? undefined : hint} error={invalid ? 'Gunakan format hex 6 digit, mis. #142C4E.' : null}>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} (pemilih warna)`}
          value={HEX.test(text) ? text : value}
          onChange={(event) => { setText(event.target.value.toUpperCase()); onChange(event.target.value.toUpperCase()); }}
          className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-line-strong bg-surface p-1"
        />
        <Input
          id={id}
          value={text}
          maxLength={7}
          invalid={invalid}
          spellCheck={false}
          onChange={(event) => {
            const next = event.target.value.startsWith('#') ? event.target.value : `#${event.target.value}`;
            setText(next.toUpperCase());
            if (HEX.test(next)) onChange(next.toUpperCase());
          }}
          className="font-mono uppercase"
        />
      </div>
    </Field>
  );
}

/** Pratinjau komponen nyata dengan token merek yang dihitung (siang & malam), tanpa mengubah tema halaman. */
function BrandPreview({ primary, accent }: { primary: string; accent: string }) {
  const light = computeBrandTheme(primary, accent);
  const dark = computeDarkBrandTheme(primary, accent);
  const vars = (theme: typeof light, surface: string, ink: string, muted: string, line: string) => ({
    '--brand': theme.brand,
    '--brand-strong': theme.brandStrong,
    '--brand-soft': theme.brandSoft,
    '--brand-text': theme.brandText,
    '--accent': theme.accent,
    '--accent-strong': theme.accentStrong,
    '--accent-soft': theme.accentSoft,
    '--on-accent': theme.onAccent,
    '--surface': surface,
    '--ink': ink,
    '--ink-muted': muted,
    '--line': line,
  }) as React.CSSProperties;
  const samples = [
    { label: 'Mode siang', style: vars(light, '#FFFFFF', '#101828', '#667085', '#E4E7EC') },
    { label: 'Mode malam', style: vars(dark, '#111A29', '#EEF2F7', '#8794A8', '#1F2A3C') },
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {samples.map((sample) => (
        <div key={sample.label} style={sample.style} className="rounded-xl border border-line bg-surface p-4">
          <p className="text-eyebrow">{sample.label}</p>
          <p className="mt-2 font-display text-base font-bold text-ink">Hunian modern untuk keluarga</p>
          <p className="mt-1 text-xs text-ink-muted">Contoh teks pendukung dengan <span className="font-semibold text-brand-fg">tautan merek</span>.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <span className="inline-flex h-8 items-center rounded-lg bg-brand px-3 text-xs font-semibold text-white">Tombol utama</span>
            <span className="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-xs font-semibold text-on-accent">Aksen</span>
            <span className="inline-flex h-6 items-center rounded-full bg-brand-soft px-2 text-[11px] font-medium text-brand-fg">Badge</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export function AdminSettingsPanel({ settings, onReload }: { settings: WebsiteSetting; onReload: () => Promise<void> }) {
  const { addToast, refreshPublicData } = useApp();
  const [savedDraft, setSavedDraft] = useState<Draft>(() => draftFrom(settings));
  const [form, setForm] = useState<WebsiteSetting>(savedDraft.form);
  const [missionText, setMissionText] = useState(savedDraft.missionText);
  const [valuesText, setValuesText] = useState(savedDraft.valuesText);
  const [active, setActive] = useState<SectionId>('merek');
  const [newMember, setNewMember] = useState({ name: '', role: '', bio: '' });
  const [newTesti, setNewTesti] = useState({ name: '', unit: '', quote: '' });
  const [saving, setSaving] = useState(false);

  const navigationItems = form.publicNavigation ?? DEFAULT_PUBLIC_NAVIGATION;
  const homeContent = form.homeContent ?? DEFAULT_HOME_CONTENT;
  const profileContent = form.profileContent ?? DEFAULT_PROFILE_CONTENT;
  const dirty = useMemo(
    () => JSON.stringify({ form, missionText, valuesText }) !== JSON.stringify(savedDraft),
    [form, missionText, valuesText, savedDraft]
  );
  const colorsValid = HEX.test(form.primaryColor) && HEX.test(form.accentColor);
  const brandAdjusted = computeBrandTheme(form.primaryColor, form.accentColor).brand.toLowerCase() !== form.primaryColor.toLowerCase();

  // Peringatan bawaan browser bila meninggalkan halaman dengan perubahan belum disimpan.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const set = <K extends keyof WebsiteSetting>(key: K, value: WebsiteSetting[K]) => setForm((current) => ({ ...current, [key]: value }));
  const updateHomeContent = <K extends keyof HomePageContent>(key: K, value: HomePageContent[K]) =>
    setForm((current) => ({ ...current, homeContent: { ...DEFAULT_HOME_CONTENT, ...current.homeContent, [key]: value } }));
  const updateProfileContent = <K extends keyof ProfilePageContent>(key: K, value: ProfilePageContent[K]) =>
    setForm((current) => ({ ...current, profileContent: { ...DEFAULT_PROFILE_CONTENT, ...current.profileContent, [key]: value } }));

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!colorsValid) {
      setActive('merek');
      addToast('error', 'Periksa kembali kode warna merek.');
      return;
    }
    const payload: WebsiteSetting = {
      ...form,
      mission: missionText.split('\n').map((line) => line.trim()).filter(Boolean),
      corporateValues: valuesText.split('\n').map((line) => line.trim()).filter(Boolean),
    };
    setSaving(true);
    try {
      const resp = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      if (resp.ok) {
        setSavedDraft({ form, missionText, valuesText });
        addToast('success', 'Pengaturan dan konten website berhasil disimpan.');
        await Promise.all([onReload(), refreshPublicData()]);
      } else {
        const result = await resp.json().catch(() => null);
        addToast('error', result?.error || 'Gagal menyimpan pengaturan website.');
      }
    } catch {
      addToast('error', 'Terjadi kesalahan jaringan saat menyimpan pengaturan website.');
    } finally {
      setSaving(false);
    }
  };

  const discardChanges = () => {
    if (!window.confirm('Buang semua perubahan yang belum disimpan?')) return;
    setForm(savedDraft.form);
    setMissionText(savedDraft.missionText);
    setValuesText(savedDraft.valuesText);
  };

  const addTeamMember = () => {
    if (!newMember.name.trim() || !newMember.role.trim()) return;
    set('managementTeam', [...form.managementTeam, { name: newMember.name.trim(), role: newMember.role.trim(), bio: newMember.bio.trim() }]);
    setNewMember({ name: '', role: '', bio: '' });
  };
  const addTestimonial = () => {
    if (!newTesti.name.trim() || !newTesti.quote.trim()) return;
    set('testimonials', [...form.testimonials, { id: `testi-${Date.now()}`, name: newTesti.name.trim(), unit: newTesti.unit.trim(), quote: newTesti.quote.trim() }]);
    setNewTesti({ name: '', unit: '', quote: '' });
  };

  const updateNavigationItem = (index: number, patch: Partial<(typeof navigationItems)[number]>) =>
    setForm((current) => ({
      ...current,
      publicNavigation: (current.publicNavigation ?? DEFAULT_PUBLIC_NAVIGATION).map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  const moveNavigationItem = (index: number, direction: -1 | 1) => {
    const items = [...navigationItems];
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    [items[index], items[target]] = [items[target], items[index]];
    set('publicNavigation', items);
  };
  const addNavigationItem = () => {
    const available = DEFAULT_PUBLIC_NAVIGATION.find((item) => !navigationItems.some((existing) => existing.href === item.href));
    if (!available) {
      addToast('info', 'Semua halaman publik sudah ada di navigasi.');
      return;
    }
    set('publicNavigation', [...navigationItems, { ...available, id: `nav-${Date.now()}` }]);
  };

  const current = SECTIONS.find((section) => section.id === active)!;
  const textField = (id: string, label: string, value: string, onChange: (value: string) => void, props: { hint?: string; maxLength?: number; placeholder?: string; className?: string; type?: string } = {}) => (
    <Field label={label} htmlFor={id} hint={props.hint} className={props.className}>
      <Input id={id} type={props.type} value={value} maxLength={props.maxLength} placeholder={props.placeholder} onChange={(event) => onChange(event.target.value)} />
    </Field>
  );
  const areaField = (id: string, label: string, value: string, onChange: (value: string) => void, rows = 3, hint?: string, className?: string) => (
    <Field label={label} htmlFor={id} hint={hint} className={className}>
      <Textarea id={id} rows={rows} value={value} onChange={(event) => onChange(event.target.value)} />
    </Field>
  );

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        {/* Navigasi bagian: daftar vertikal di desktop, tab geser di ponsel */}
        <nav aria-label="Bagian pengaturan" className="min-w-0 lg:sticky lg:top-20 lg:self-start">
          <ul className="-mx-1 flex gap-1 relative overflow-x-auto px-1 pb-1 [scrollbar-width:none] lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0">
            {SECTIONS.map((section) => {
              const Icon = section.icon;
              const isActive = section.id === active;
              return (
                <li key={section.id} className="shrink-0">
                  <button
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => { setActive(section.id); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                    className={cn(
                      'flex w-full items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm transition-colors',
                      isActive ? 'bg-brand-soft font-medium text-brand-fg' : 'text-ink-soft hover:bg-surface hover:text-ink'
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {section.label}
                    {section.id === 'merek' && !colorsValid && <span className="ml-auto h-2 w-2 rounded-full bg-danger" aria-label="ada isian tidak valid" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <Card key={active} className="animate-fade-in">
          <SectionHeader title={current.label} description={current.description} />
          <div className="mt-6 space-y-6">
            {/* ------------------------------------------------ Identitas & merek */}
            {active === 'merek' && (
              <>
                <FieldGroup title="Identitas">
                  <div className="grid gap-4 sm:grid-cols-2">
                    {textField('ws-name', 'Nama resmi perusahaan', form.companyName, (value) => set('companyName', value))}
                    {textField('ws-slogan', 'Tagline / slogan', form.slogan, (value) => set('slogan', value))}
                  </div>
                </FieldGroup>
                <FieldGroup title="Logo" description="Logo tampil di header website, footer, dan sidebar dashboard.">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Jenis logo" htmlFor="ws-logo-mode">
                      <Select id="ws-logo-mode" value={form.logoMode} onChange={(event) => set('logoMode', event.target.value as WebsiteSetting['logoMode'])}>
                        <option value="ICON_TEXT">Ikon bangunan + nama perusahaan</option>
                        <option value="CUSTOM_URL">File logo kustom (JPG/PNG)</option>
                      </Select>
                    </Field>
                    {form.logoMode === 'CUSTOM_URL' ? (
                      <ImageUploadField
                        id="ws-logo-url"
                        label="File logo"
                        value={form.logoUrl || ''}
                        onChange={(logoUrl) => set('logoUrl', logoUrl)}
                        successMessage="Logo berhasil diunggah. Simpan perubahan untuk menerapkannya."
                      />
                    ) : (
                      <p className="self-end pb-2 text-xs text-ink-muted">Pilih "File logo kustom" untuk mengunggah logo sendiri.</p>
                    )}
                  </div>
                </FieldGroup>
                <FieldGroup title="Warna merek" description="Dipakai di seluruh website dan dashboard. Kontras teks dihitung otomatis untuk mode siang dan malam.">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <ColorField id="ws-primary-color" label="Warna utama" value={form.primaryColor} onChange={(value) => set('primaryColor', value)} hint="Tombol, menu aktif, tautan." />
                    <ColorField id="ws-accent-color" label="Warna aksen" value={form.accentColor} onChange={(value) => set('accentColor', value)} hint="Sorotan, label kecil, dekorasi." />
                  </div>
                  {colorsValid && brandAdjusted && (
                    <Alert tone="info">Warna utama terlalu terang untuk teks putih, jadi otomatis digelapkan sedikit agar tetap terbaca (standar WCAG AA).</Alert>
                  )}
                  {colorsValid && <BrandPreview primary={form.primaryColor} accent={form.accentColor} />}
                  {(form.primaryColor.toUpperCase() !== DEFAULT_BRAND || form.accentColor.toUpperCase() !== DEFAULT_ACCENT) && (
                    <Button variant="ghost" size="sm" icon={RotateCcw} onClick={() => setForm((value) => ({ ...value, primaryColor: DEFAULT_BRAND, accentColor: DEFAULT_ACCENT }))}>
                      Kembalikan ke Navy + Emas
                    </Button>
                  )}
                </FieldGroup>
              </>
            )}

            {/* ------------------------------------------------ Kontak */}
            {active === 'kontak' && (
              <>
                <FieldGroup title="Kontak resmi">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Nomor WhatsApp" htmlFor="ws-wa" hint="Format internasional tanpa +, mis. 6281234567890.">
                      <Input id="ws-wa" inputMode="tel" value={form.whatsappNumber} onChange={(event) => set('whatsappNumber', event.target.value)} className="font-mono" />
                    </Field>
                    {textField('ws-email', 'Email resmi', form.email, (value) => set('email', value), { type: 'email' })}
                  </div>
                  {areaField('ws-addr', 'Alamat kantor pusat', form.officeAddress, (value) => set('officeAddress', value), 2)}
                </FieldGroup>
                <FieldGroup title="Media sosial" description="Kosongkan bila tidak digunakan.">
                  <div className="grid gap-4 sm:grid-cols-3">
                    {textField('ws-ig', 'Instagram', form.instagramUrl, (value) => set('instagramUrl', value), { placeholder: 'https://instagram.com/…' })}
                    {textField('ws-fb', 'Facebook', form.facebookUrl, (value) => set('facebookUrl', value), { placeholder: 'https://facebook.com/…' })}
                    {textField('ws-li', 'LinkedIn', form.linkedinUrl, (value) => set('linkedinUrl', value), { placeholder: 'https://linkedin.com/…' })}
                  </div>
                </FieldGroup>
              </>
            )}

            {/* ------------------------------------------------ Navigasi & footer */}
            {active === 'navigasi' && (
              <>
                <FieldGroup title="Menu website publik" description="Urutan dan visibilitas berlaku juga untuk menu ponsel dan footer.">
                  <ul className="divide-y divide-line rounded-xl border border-line">
                    {navigationItems.map((item, index) => (
                      <li key={item.id} className={cn('grid gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center', !item.visible && 'bg-canvas/60')}>
                        <Input aria-label={`Nama menu ${index + 1}`} value={item.label} maxLength={40} placeholder="Nama menu" onChange={(event) => updateNavigationItem(index, { label: event.target.value })} />
                        <Select
                          aria-label={`Halaman tujuan menu ${index + 1}`}
                          value={item.href}
                          onChange={(event) => {
                            const target = DEFAULT_PUBLIC_NAVIGATION.find((link) => link.href === event.target.value);
                            if (target) updateNavigationItem(index, { href: target.href });
                          }}
                        >
                          {DEFAULT_PUBLIC_NAVIGATION.map((link) => <option key={link.href} value={link.href}>{link.label} ({link.href})</option>)}
                        </Select>
                        <div className="flex items-center gap-1">
                          <IconButton
                            label={item.visible ? `Sembunyikan menu ${item.label}` : `Tampilkan menu ${item.label}`}
                            icon={item.visible ? Eye : EyeOff}
                            aria-pressed={item.visible}
                            onClick={() => updateNavigationItem(index, { visible: !item.visible })}
                            className={item.visible ? '' : 'opacity-60'}
                          />
                          <IconButton label="Geser ke atas" icon={ArrowUp} disabled={index === 0} onClick={() => moveNavigationItem(index, -1)} />
                          <IconButton label="Geser ke bawah" icon={ArrowDown} disabled={index === navigationItems.length - 1} onClick={() => moveNavigationItem(index, 1)} />
                          <IconButton label={`Hapus menu ${item.label}`} icon={Trash2} onClick={() => set('publicNavigation', navigationItems.filter((_, i) => i !== index))} />
                        </div>
                      </li>
                    ))}
                  </ul>
                  <Button variant="secondary" size="sm" icon={Plus} onClick={addNavigationItem}>Tambah menu</Button>
                </FieldGroup>
                <FieldGroup title="Tombol header">
                  <div className="grid gap-4 sm:grid-cols-2">
                    {textField('ws-login-label', 'Teks tombol masuk', form.loginButtonLabel ?? 'Login', (value) => set('loginButtonLabel', value), { hint: 'Untuk pengunjung yang belum masuk.' })}
                    {textField('ws-dashboard-label', 'Teks tombol dashboard', form.dashboardButtonLabel ?? 'Dashboard', (value) => set('dashboardButtonLabel', value), { hint: 'Untuk pengguna yang sudah masuk.' })}
                  </div>
                </FieldGroup>
                <FieldGroup title="Footer">
                  <div className="grid gap-4 sm:grid-cols-3">
                    {textField('ws-footer-nav-label', 'Judul kolom navigasi', form.footerNavigationTitle ?? 'Navigasi', (value) => set('footerNavigationTitle', value))}
                    {textField('ws-footer-services-label', 'Judul kolom layanan', form.footerServicesTitle ?? 'Layanan Konsumen', (value) => set('footerServicesTitle', value))}
                    {textField('ws-footer-whatsapp-label', 'Teks tautan WhatsApp', form.footerWhatsappLabel ?? 'WhatsApp Marketing', (value) => set('footerWhatsappLabel', value))}
                  </div>
                  {textField('ws-footer', 'Catatan hak cipta', form.footerNote, (value) => set('footerNote', value))}
                </FieldGroup>
              </>
            )}

            {/* ------------------------------------------------ Beranda */}
            {active === 'beranda' && (
              <>
                <FieldGroup title="Hero" description="Bagian pertama yang dilihat pengunjung.">
                  {textField('ws-hero', 'Judul utama', form.heroTitle, (value) => set('heroTitle', value))}
                  {areaField('ws-sub', 'Deskripsi singkat', form.heroSubtitle, (value) => set('heroSubtitle', value), 3)}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {textField('ws-hero-products-label', 'Teks tombol utama', homeContent.heroProductsLabel, (value) => updateHomeContent('heroProductsLabel', value))}
                    {textField('ws-hero-contact-label', 'Teks tombol kontak', homeContent.heroContactLabel, (value) => updateHomeContent('heroContactLabel', value))}
                  </div>
                  <ImageUploadField id="ws-hero-img" label="Foto hero" value={form.heroImage} onChange={(heroImage) => set('heroImage', heroImage)} successMessage="Foto berhasil diunggah. Simpan perubahan untuk menerapkannya." />
                </FieldGroup>
                <FieldGroup title="Tentang perusahaan">
                  {areaField('ws-about', 'Ringkasan', form.aboutSummary, (value) => set('aboutSummary', value), 3)}
                  <div className="grid gap-4 sm:grid-cols-3">
                    {textField('ws-about-eyebrow', 'Label kecil', homeContent.aboutEyebrow, (value) => updateHomeContent('aboutEyebrow', value))}
                    {textField('ws-about-title', 'Judul', homeContent.aboutTitle, (value) => updateHomeContent('aboutTitle', value))}
                    {textField('ws-about-link', 'Teks tautan ke profil', homeContent.aboutProfileLabel, (value) => updateHomeContent('aboutProfileLabel', value))}
                  </div>
                </FieldGroup>
                <FieldGroup title="Kartu keunggulan" description={`${homeContent.featureCards.length} dari 8 kartu.`}>
                  <ul className="space-y-3">
                    {homeContent.featureCards.map((card, index) => (
                      <li key={index} className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-start">
                        <Input aria-label={`Judul keunggulan ${index + 1}`} value={card.title} placeholder="Judul" onChange={(event) => updateHomeContent('featureCards', homeContent.featureCards.map((entry, i) => (i === index ? { ...entry, title: event.target.value } : entry)))} />
                        <Textarea aria-label={`Deskripsi keunggulan ${index + 1}`} rows={2} value={card.description} placeholder="Deskripsi" onChange={(event) => updateHomeContent('featureCards', homeContent.featureCards.map((entry, i) => (i === index ? { ...entry, description: event.target.value } : entry)))} />
                        <IconButton label={`Hapus keunggulan ${index + 1}`} icon={Trash2} onClick={() => updateHomeContent('featureCards', homeContent.featureCards.filter((_, i) => i !== index))} />
                      </li>
                    ))}
                  </ul>
                  <Button variant="secondary" size="sm" icon={Plus} disabled={homeContent.featureCards.length >= 8} onClick={() => updateHomeContent('featureCards', [...homeContent.featureCards, { title: '', description: '' }])}>
                    Tambah keunggulan
                  </Button>
                </FieldGroup>
                <FieldGroup title="Proyek">
                  <div className="grid gap-4 sm:grid-cols-3">
                    {textField('ws-project-eyebrow', 'Label kecil', homeContent.projectsEyebrow, (value) => updateHomeContent('projectsEyebrow', value))}
                    {textField('ws-all-types-label', 'Teks tombol semua tipe', homeContent.allTypesLabel, (value) => updateHomeContent('allTypesLabel', value))}
                    {textField('ws-project-detail-label', 'Teks tombol detail', homeContent.projectDetailLabel, (value) => updateHomeContent('projectDetailLabel', value))}
                  </div>
                </FieldGroup>
                <FieldGroup title="Fasilitas & lokasi">
                  <ImageUploadField id="ws-facilities-image" label="Foto fasilitas" value={homeContent.facilitiesImage} onChange={(imageUrl) => updateHomeContent('facilitiesImage', imageUrl)} successMessage="Foto berhasil diunggah. Simpan perubahan untuk menerapkannya." />
                  <div className="grid gap-4 sm:grid-cols-3">
                    {textField('ws-facilities-eyebrow', 'Label kecil', homeContent.facilitiesEyebrow, (value) => updateHomeContent('facilitiesEyebrow', value))}
                    {textField('ws-facilities-title', 'Judul', homeContent.facilitiesTitle, (value) => updateHomeContent('facilitiesTitle', value))}
                    {textField('ws-map-label', 'Teks tombol peta', homeContent.mapButtonLabel, (value) => updateHomeContent('mapButtonLabel', value))}
                  </div>
                </FieldGroup>
                <FieldGroup title="Testimoni & berita" description="Isi testimoni dikelola di bagian Tim & testimoni; artikel di menu Berita.">
                  <div className="grid gap-4 sm:grid-cols-2">
                    {textField('ws-testimonials-eyebrow', 'Label kecil testimoni', homeContent.testimonialsEyebrow, (value) => updateHomeContent('testimonialsEyebrow', value))}
                    {textField('ws-testimonials-title', 'Judul testimoni', homeContent.testimonialsTitle, (value) => updateHomeContent('testimonialsTitle', value))}
                    {textField('ws-news-eyebrow', 'Label kecil berita', homeContent.newsEyebrow, (value) => updateHomeContent('newsEyebrow', value))}
                    {textField('ws-news-title', 'Judul berita', homeContent.newsTitle, (value) => updateHomeContent('newsTitle', value))}
                    {textField('ws-news-all-label', 'Teks tautan semua berita', homeContent.allNewsLabel, (value) => updateHomeContent('allNewsLabel', value))}
                    {textField('ws-article-link-label', 'Teks tautan artikel', homeContent.articleLinkLabel, (value) => updateHomeContent('articleLinkLabel', value))}
                  </div>
                </FieldGroup>
                <FieldGroup title="Ajakan konsultasi" description="Banner di bagian bawah beranda.">
                  {textField('ws-cta-title', 'Judul', homeContent.ctaTitle, (value) => updateHomeContent('ctaTitle', value))}
                  {areaField('ws-cta-description', 'Deskripsi', homeContent.ctaDescription, (value) => updateHomeContent('ctaDescription', value), 2)}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {textField('ws-cta-consult-label', 'Teks tombol konsultasi', homeContent.consultationLabel, (value) => updateHomeContent('consultationLabel', value))}
                    {textField('ws-cta-whatsapp-label', 'Teks tombol WhatsApp', homeContent.whatsappLabel, (value) => updateHomeContent('whatsappLabel', value))}
                  </div>
                </FieldGroup>
              </>
            )}

            {/* ------------------------------------------------ Profil perusahaan */}
            {active === 'profil' && (
              <>
                <FieldGroup title="Pembuka halaman profil">
                  <div className="grid gap-4 sm:grid-cols-2">
                    {textField('ws-profile-eyebrow', 'Label kecil', profileContent.eyebrow, (value) => updateProfileContent('eyebrow', value))}
                    <ImageUploadField id="ws-profile-image" label="Foto profil perusahaan" value={profileContent.imageUrl} onChange={(imageUrl) => updateProfileContent('imageUrl', imageUrl)} successMessage="Foto berhasil diunggah. Simpan perubahan untuk menerapkannya." />
                  </div>
                  {areaField('ws-hist', 'Sejarah perusahaan', form.companyHistory, (value) => set('companyHistory', value), 4)}
                </FieldGroup>
                <FieldGroup title="Visi, misi & nilai">
                  {areaField('ws-vis', 'Visi', form.vision, (value) => set('vision', value), 2)}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {areaField('ws-mis', 'Misi', missionText, setMissionText, 5, 'Satu poin per baris.')}
                    {areaField('ws-val', 'Nilai perusahaan', valuesText, setValuesText, 5, 'Satu poin per baris.')}
                  </div>
                </FieldGroup>
                <FieldGroup title="Legalitas & organisasi">
                  {areaField('ws-legality', 'Legalitas resmi', form.legalitySummary, (value) => set('legalitySummary', value), 3, 'Akta, NIB, SK Kemenkumham, PBG/IMB.')}
                  {areaField('ws-org', 'Catatan struktur organisasi', form.orgStructureNote, (value) => set('orgStructureNote', value), 2)}
                </FieldGroup>
                <FieldGroup title="Judul bagian halaman profil">
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {([
                      ['visionTitle', 'Visi'],
                      ['missionTitle', 'Misi'],
                      ['valuesTitle', 'Nilai perusahaan'],
                      ['legalityTitle', 'Legalitas'],
                      ['organizationTitle', 'Struktur organisasi'],
                      ['managementTitle', 'Tim manajemen'],
                    ] as const).map(([key, label]) => (
                      <React.Fragment key={key}>
                        {textField(`ws-profile-${key}`, label, profileContent[key], (value) => updateProfileContent(key, value))}
                      </React.Fragment>
                    ))}
                  </div>
                </FieldGroup>
              </>
            )}

            {/* ------------------------------------------------ Tim & testimoni */}
            {active === 'tim' && (
              <>
                <FieldGroup title="Tim manajemen" description={`${form.managementTeam.length} orang tampil di halaman profil.`}>
                  {form.managementTeam.length > 0 && (
                    <ul className="divide-y divide-line rounded-xl border border-line">
                      {form.managementTeam.map((member, index) => (
                        <li key={`${member.name}-${index}`} className="flex items-start gap-3 p-3">
                          <div className="min-w-0 flex-1 text-sm">
                            <p className="font-medium text-ink">{member.name} <span className="font-normal text-accent-strong">· {member.role}</span></p>
                            {member.bio && <p className="mt-0.5 text-ink-soft">{member.bio}</p>}
                          </div>
                          <IconButton label={`Hapus ${member.name}`} icon={Trash2} onClick={() => set('managementTeam', form.managementTeam.filter((_, i) => i !== index))} />
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="grid gap-3 rounded-xl border border-dashed border-line-strong p-4 sm:grid-cols-2">
                    {textField('ws-new-member-name', 'Nama', newMember.name, (value) => setNewMember({ ...newMember, name: value }))}
                    {textField('ws-new-member-role', 'Jabatan', newMember.role, (value) => setNewMember({ ...newMember, role: value }))}
                    {textField('ws-new-member-bio', 'Deskripsi singkat', newMember.bio, (value) => setNewMember({ ...newMember, bio: value }), { className: 'sm:col-span-2' })}
                    <div className="sm:col-span-2">
                      <Button variant="secondary" size="sm" icon={Plus} disabled={!newMember.name.trim() || !newMember.role.trim()} onClick={addTeamMember}>Tambah ke tim</Button>
                    </div>
                  </div>
                </FieldGroup>
                <FieldGroup title="Testimoni konsumen" description={`${form.testimonials.length} testimoni tampil di beranda.`}>
                  {form.testimonials.length > 0 && (
                    <ul className="divide-y divide-line rounded-xl border border-line">
                      {form.testimonials.map((testimonial) => (
                        <li key={testimonial.id} className="flex items-start gap-3 p-3">
                          <div className="min-w-0 flex-1 text-sm">
                            <p className="text-ink-soft">“{testimonial.quote}”</p>
                            <p className="mt-1 text-xs font-medium text-ink">{testimonial.name}{testimonial.unit && <span className="font-normal text-ink-muted"> · {testimonial.unit}</span>}</p>
                          </div>
                          <IconButton label={`Hapus testimoni ${testimonial.name}`} icon={Trash2} onClick={() => set('testimonials', form.testimonials.filter((entry) => entry.id !== testimonial.id))} />
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="grid gap-3 rounded-xl border border-dashed border-line-strong p-4 sm:grid-cols-2">
                    {textField('ws-new-testi-name', 'Nama konsumen', newTesti.name, (value) => setNewTesti({ ...newTesti, name: value }))}
                    {textField('ws-new-testi-unit', 'Unit / tipe rumah', newTesti.unit, (value) => setNewTesti({ ...newTesti, unit: value }))}
                    {areaField('ws-new-testi-quote', 'Kutipan', newTesti.quote, (value) => setNewTesti({ ...newTesti, quote: value }), 2, undefined, 'sm:col-span-2')}
                    <div className="sm:col-span-2">
                      <Button variant="secondary" size="sm" icon={Plus} disabled={!newTesti.name.trim() || !newTesti.quote.trim()} onClick={addTestimonial}>Tambah testimoni</Button>
                    </div>
                  </div>
                </FieldGroup>
              </>
            )}
          </div>
        </Card>
      </div>

      {/* Bilah simpan menempel: status perubahan selalu terlihat */}
      <div className="sticky bottom-20 z-20 rounded-xl border border-line bg-surface/95 shadow-pop backdrop-blur lg:bottom-4 no-print">
        <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
          <p className={cn('flex items-center gap-2 text-sm', dirty ? 'text-warning' : 'text-ink-muted')} role="status">
            <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
            {dirty ? 'Ada perubahan yang belum disimpan.' : 'Semua perubahan sudah tersimpan.'}
          </p>
          <div className="flex shrink-0 gap-2">
            {dirty && <Button variant="secondary" disabled={saving} onClick={discardChanges} className="hidden sm:inline-flex">Batalkan</Button>}
            <Button type="submit" icon={Save} loading={saving} disabled={!dirty || !colorsValid}>Simpan</Button>
          </div>
        </div>
      </div>
    </form>
  );
}
