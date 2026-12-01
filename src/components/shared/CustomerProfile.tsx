import React, { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Camera, MessageCircle, Pencil, Save, UserCircle } from 'lucide-react';
import { LEAD_STATUS_LABELS, formatRupiah } from '../../shared/domain';
import { UPLOAD_ACCEPT_IMAGES, prepareUploadFile } from '../../lib/fileUpload';
import { Badge, Button, Card, DescriptionList, Field, Input, PageHeader, SectionHeader, Select, Textarea, buttonClass, cn, controlClass, NikInput, PhoneInput } from '../ui/primitives';
import type {
  Customer,
  CustomerEmploymentType,
  CustomerMaritalStatus,
  Employee,
  LeadStatus,
} from '../../shared/types';

type ProfileMode = 'admin' | 'marketing';

interface CustomerProfileProps {
  customer: Customer;
  username: string;
  accountActive: boolean;
  hasAccount: boolean;
  photoUrl?: string | null;
  employees: Employee[];
  mode: ProfileMode;
  /** true = halaman Edit Data sedang terbuka (dikendalikan induk agar panel lain bisa disembunyikan). */
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onBack: () => void;
  onReload: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

const EMPLOYMENT_LABELS: Record<CustomerEmploymentType, string> = {
  KARYAWAN_PNS: 'Karyawan / PNS',
  WIRASWASTA: 'Wiraswasta',
};

const MARITAL_LABELS: Record<CustomerMaritalStatus, string> = {
  MENIKAH: 'Menikah',
  BELUM_MENIKAH_CERAI: 'Belum menikah / cerai',
};

const LEAD_SOURCE_LABELS: Record<string, string> = {
  WEBSITE: 'Website',
  WHATSAPP: 'WhatsApp',
  MEDIA_SOSIAL: 'Media Sosial',
  REFERENSI: 'Referensi',
  WALK_IN: 'Datang Langsung',
  LAINNYA: 'Lainnya',
  SELF_REGISTRATION: 'Daftar Mandiri',
};

const formFromCustomer = (customer: Customer) => ({
  name: customer.name,
  nik: customer.nik,
  phone: customer.phone,
  email: customer.email,
  address: customer.address,
  occupation: customer.occupation,
  employmentType: (customer.employmentType || 'KARYAWAN_PNS') as CustomerEmploymentType,
  maritalStatus: (customer.maritalStatus || 'BELUM_MENIKAH_CERAI') as CustomerMaritalStatus,
  monthlyIncome: customer.monthlyIncome,
  familyInfo: customer.familyInfo,
  leadSource: customer.leadSource,
  leadStatus: customer.leadStatus,
  notes: customer.notes,
  employeeId: customer.employeeId,
});

type ProfileForm = ReturnType<typeof formFromCustomer>;

const whatsappLink = (phone: string) => `https://wa.me/${phone.replace(/\D/g, '').replace(/^0/, '62')}`;

export function CustomerProfile({
  customer,
  username,
  accountActive,
  hasAccount,
  photoUrl,
  employees,
  mode,
  editing,
  onEditingChange,
  onBack,
  onReload,
  onNotify,
}: CustomerProfileProps) {
  const [form, setForm] = useState<ProfileForm>(() => formFromCustomer(customer));
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [photoFailed, setPhotoFailed] = useState(false);
  useEffect(() => setPhotoFailed(false), [photoUrl]);

  // Data konsumen bisa diperbarui real-time; isian yang sedang diedit (berbeda dari data server
  // terakhir) tidak ditimpa.
  const appliedFormRef = useRef(JSON.stringify(form));
  const formRef = useRef(form);
  formRef.current = form;
  useEffect(() => {
    const next = formFromCustomer(customer);
    const userIsEditing = editing && JSON.stringify(formRef.current) !== appliedFormRef.current;
    if (userIsEditing) return;
    appliedFormRef.current = JSON.stringify(next);
    setForm(next);
  }, [customer, editing]);

  const update = <K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
  };

  const isDirty = JSON.stringify(form) !== JSON.stringify(formFromCustomer(customer));
  const marketing = employees.find((employee) => employee.id === customer.employeeId);
  const registeredAt = new Date(customer.createdAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });
  const employmentLabel = customer.employmentType ? EMPLOYMENT_LABELS[customer.employmentType] : '-';
  const maritalLabel = customer.maritalStatus ? MARITAL_LABELS[customer.maritalStatus] : '-';
  const leadSourceLabel = LEAD_SOURCE_LABELS[customer.leadSource] || customer.leadSource || '-';

  const openEdit = () => {
    setForm(formFromCustomer(customer));
    onEditingChange(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const cancelEdit = () => {
    if (isDirty && !window.confirm('Perubahan belum disimpan. Buang perubahan dan kembali ke profil?')) return;
    setForm(formFromCustomer(customer));
    onEditingChange(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const loginEmailLocked = mode !== 'admin' && hasAccount;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const { employeeId, email, ...rest } = form;
      const response = await fetch(`/api/pegawai/customers/${customer.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          ...rest,
          // Email login konsumen berakun hanya boleh diubah Admin (audit SEC-003).
          ...(loginEmailLocked ? {} : { email }),
          ...(mode === 'admin' ? { employeeId } : {}),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Data konsumen gagal disimpan.');
      onNotify('success', result.emailChangePending
        ? `Data konsumen diperbarui. Email login baru menunggu konfirmasi konsumen (kode dikirim ke ${result.emailHint}).`
        : 'Data konsumen berhasil diperbarui.');
      await onReload();
      onEditingChange(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Gagal menyimpan data konsumen.');
    } finally {
      setSaving(false);
    }
  };

  const handlePhotoSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const prepared = await prepareUploadFile(file, { maxBytes: 3 * 1024 * 1024, maxDimension: 1024, label: 'Foto profil' });
      const response = await fetch(`/api/pegawai/customers/${customer.id}/photo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ originalName: prepared.originalName, mimeType: prepared.mimeType, base64Data: prepared.base64Data }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Gagal mengunggah foto profil.');
      onNotify('success', 'Foto profil konsumen diperbarui.');
      await onReload();
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Gagal mengunggah foto profil.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const accountBadge = !hasAccount
    ? <Badge tone="neutral">Belum ada akun</Badge>
    : accountActive ? <Badge tone="success">Akun aktif</Badge> : <Badge tone="danger">Akun nonaktif</Badge>;

  const header = (
    <PageHeader
      className="mb-0"
      breadcrumbs={[{ label: 'Konsumen', onClick: editing ? cancelEdit : onBack }, { label: customer.name }, ...(editing ? [{ label: 'Edit data' }] : [])]}
      title={editing ? 'Edit data konsumen' : customer.name}
      description={editing ? 'Perubahan baru tersimpan setelah Anda menekan Simpan.' : (
        <span className="inline-flex flex-wrap items-center gap-2">
          {accountBadge}
          <Badge tone="info" icon={false}>{LEAD_STATUS_LABELS[customer.leadStatus] || customer.leadStatus}</Badge>
          <span>Terdaftar {registeredAt}</span>
        </span>
      )}
      actions={editing ? (
        <>
          <Button variant="secondary" disabled={saving} onClick={cancelEdit}>Batal</Button>
          <Button type="submit" form="customer-profile-edit-form" icon={Save} loading={saving} disabled={!isDirty}>Simpan perubahan</Button>
        </>
      ) : (
        <>
          <Button variant="secondary" icon={ArrowLeft} onClick={onBack}>Kembali</Button>
          {customer.phone && (
            <a href={whatsappLink(customer.phone)} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary', 'md')}>
              <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
            </a>
          )}
          <Button icon={Pencil} onClick={openEdit}>Edit data</Button>
        </>
      )}
    />
  );

  const photoCard = (
    <Card className="h-fit">
      <div className="mx-auto aspect-square w-full max-w-[128px] overflow-hidden rounded-xl bg-canvas lg:max-w-[200px]">
        {photoUrl && !photoFailed ? (
          <img src={photoUrl} alt={`Foto profil ${customer.name}`} referrerPolicy="no-referrer" onError={() => setPhotoFailed(true)} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-ink-muted">
            <UserCircle className="h-14 w-14 lg:h-20 lg:w-20" strokeWidth={1.25} aria-hidden="true" />
            <span className="text-xs">Belum ada foto</span>
          </div>
        )}
      </div>
      <p className="mt-4 text-center font-display text-lg font-bold text-ink">{editing ? form.name || '-' : customer.name}</p>
      <p className="text-center text-sm text-ink-muted">{username ? `@${username}` : 'Belum ada akun login'}</p>
      {hasAccount && (
        <>
          <input ref={photoInputRef} type="file" accept={UPLOAD_ACCEPT_IMAGES} className="hidden" onChange={handlePhotoSelected} aria-label="Pilih foto profil konsumen" />
          <Button variant="secondary" size="sm" icon={Camera} loading={uploadingPhoto} onClick={() => photoInputRef.current?.click()} className="mt-4 w-full">
            Ubah foto
          </Button>
          <p className="text-caption mt-1.5 text-center">JPG / PNG, maks. 3 MB</p>
        </>
      )}
    </Card>
  );

  if (!editing) {
    return (
      <div className="space-y-6">
        {header}
        <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
          {photoCard}
          <div className="space-y-6">
            <Card>
              <SectionHeader title="Data diri" />
              <div className="mt-5">
                <DescriptionList
                  columns={3}
                  items={[
                    { label: 'NIK', value: <span className="tabular-nums">{customer.nik || '-'}</span> },
                    { label: 'Email', value: <span className="break-all">{customer.email || '-'}</span> },
                    {
                      label: 'No. WhatsApp',
                      value: customer.phone
                        ? <a href={whatsappLink(customer.phone)} target="_blank" rel="noopener noreferrer" className="tabular-nums text-brand-fg hover:underline">{customer.phone}</a>
                        : '-',
                    },
                    { label: 'Status pernikahan', value: maritalLabel },
                    { label: 'Pekerjaan', value: customer.occupation || '-' },
                    { label: 'Jenis pekerjaan', value: employmentLabel },
                    { label: 'Penghasilan bulanan', value: <span className="tabular-nums">{customer.monthlyIncome > 0 ? formatRupiah(customer.monthlyIncome) : '-'}</span> },
                    { label: 'Marketing PJ', value: marketing?.name || '-' },
                    { label: 'Sumber informasi', value: leadSourceLabel },
                  ]}
                />
              </div>
            </Card>
            <div className="grid gap-6 md:grid-cols-3">
              {[
                { title: 'Alamat', value: customer.address, empty: 'Alamat belum diisi.' },
                { title: 'Informasi keluarga', value: customer.familyInfo, empty: 'Belum diisi.' },
                { title: 'Keterangan', value: customer.notes, empty: 'Belum ada keterangan.' },
              ].map((block) => (
                <Card key={block.title}>
                  <h3 className="text-sm font-semibold text-ink">{block.title}</h3>
                  <p className={cn('mt-2 whitespace-pre-line text-sm', block.value ? 'text-ink-soft' : 'text-ink-muted')}>{block.value || block.empty}</p>
                </Card>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ===== Halaman Edit Data =====
  const readOnly = controlClass(false, 'h-10');
  return (
    <div className="space-y-6">
      {header}
      <form id="customer-profile-edit-form" onSubmit={submit} className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        {photoCard}
        <div className="space-y-6">
          <Card>
            <SectionHeader title="Data diri" />
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <Field label="Nama lengkap" htmlFor="cp-name" required className="sm:col-span-2">
                <Input id="cp-name" required minLength={2} maxLength={120} value={form.name} onChange={(e) => update('name', e.target.value)} />
              </Field>
              <Field label="Username" htmlFor="cp-username" hint="Tidak dapat diubah dari halaman ini.">
                <input id="cp-username" readOnly value={username || 'Belum ada akun'} className={readOnly} />
              </Field>
              <Field label="NIK" htmlFor="cp-nik" hint="16 angka sesuai KTP.">
                <NikInput id="cp-nik" value={form.nik} onValueChange={(value) => update('nik', value)} />
              </Field>
              <Field label="Email" htmlFor="cp-email" required hint={loginEmailLocked ? 'Email login konsumen hanya dapat diubah oleh konsumen (Profil Saya) atau Admin.' : undefined}>
                <Input id="cp-email" type="email" required maxLength={180} value={form.email} readOnly={loginEmailLocked} aria-readonly={loginEmailLocked || undefined} onChange={(e) => update('email', e.target.value)} />
              </Field>
              <Field label="No. WhatsApp" htmlFor="cp-phone" required hint="Diawali 62 (awalan 0 otomatis menjadi 62), 12–14 angka.">
                <PhoneInput id="cp-phone" required value={form.phone} onValueChange={(value) => update('phone', value)} />
              </Field>
              <Field label="Status pernikahan" htmlFor="cp-marital">
                <Select id="cp-marital" value={form.maritalStatus} onChange={(e) => update('maritalStatus', e.target.value as CustomerMaritalStatus)}>
                  <option value="MENIKAH">Menikah</option>
                  <option value="BELUM_MENIKAH_CERAI">Belum menikah / cerai</option>
                </Select>
              </Field>
              <Field label="Pekerjaan" htmlFor="cp-occupation">
                <Input id="cp-occupation" maxLength={120} placeholder="cth: Karyawan BUMN" value={form.occupation} onChange={(e) => update('occupation', e.target.value)} />
              </Field>
              <Field label="Jenis pekerjaan" htmlFor="cp-employment">
                <Select id="cp-employment" value={form.employmentType} onChange={(e) => update('employmentType', e.target.value as CustomerEmploymentType)}>
                  <option value="KARYAWAN_PNS">Karyawan / PNS</option>
                  <option value="WIRASWASTA">Wiraswasta</option>
                </Select>
              </Field>
              <Field label="Penghasilan bulanan" htmlFor="cp-income">
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-ink-muted">Rp</span>
                  <Input
                    id="cp-income"
                    inputMode="numeric"
                    value={form.monthlyIncome ? form.monthlyIncome.toLocaleString('id-ID') : ''}
                    placeholder="0"
                    onChange={(e) => update('monthlyIncome', Number(e.target.value.replace(/\D/g, '').slice(0, 13)) || 0)}
                    className="pl-10 tabular-nums"
                  />
                </div>
              </Field>
            </div>
          </Card>

          <Card>
            <SectionHeader title="Penanganan" />
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <Field label="Marketing PJ" htmlFor="cp-marketing" hint={mode === 'admin' ? undefined : 'Hanya dapat diubah oleh Admin.'}>
                {mode === 'admin' ? (
                  <Select id="cp-marketing" value={form.employeeId} onChange={(e) => update('employeeId', e.target.value)}>
                    {employees
                      .filter((employee) => employee.isActive || employee.id === form.employeeId)
                      .map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                  </Select>
                ) : (
                  <input id="cp-marketing" readOnly value={marketing?.name || '-'} className={readOnly} />
                )}
              </Field>
              <Field label="Tanggal terdaftar" htmlFor="cp-registered" hint="Dicatat otomatis oleh sistem.">
                <input id="cp-registered" readOnly value={registeredAt} className={cn(readOnly, 'tabular-nums')} />
              </Field>
              <Field label="Sumber informasi" htmlFor="cp-source">
                <Select id="cp-source" value={form.leadSource} onChange={(e) => update('leadSource', e.target.value)}>
                  {!LEAD_SOURCE_LABELS[form.leadSource] && form.leadSource && <option value={form.leadSource}>{form.leadSource}</option>}
                  {Object.entries(LEAD_SOURCE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </Field>
              <Field label="Status konsumen" htmlFor="cp-status">
                <Select id="cp-status" value={form.leadStatus} onChange={(e) => update('leadStatus', e.target.value as LeadStatus)}>
                  {Object.entries(LEAD_STATUS_LABELS).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
                </Select>
              </Field>
            </div>
          </Card>

          <Card>
            <SectionHeader title="Alamat & catatan" />
            <div className="mt-5 grid gap-4 md:grid-cols-3">
              <Field label="Alamat" htmlFor="cp-address">
                <Textarea id="cp-address" rows={3} maxLength={300} placeholder="cth: Jl. Ahmad Yani No. 14, Pontianak" value={form.address} onChange={(e) => update('address', e.target.value)} />
              </Field>
              <Field label="Informasi keluarga" htmlFor="cp-family">
                <Textarea id="cp-family" rows={3} maxLength={500} placeholder="cth: Menikah, 1 anak" value={form.familyInfo} onChange={(e) => update('familyInfo', e.target.value)} />
              </Field>
              <Field label="Keterangan" htmlFor="cp-notes">
                <Textarea id="cp-notes" rows={3} maxLength={1000} placeholder="Catatan tambahan (opsional)" value={form.notes} onChange={(e) => update('notes', e.target.value)} />
              </Field>
            </div>
          </Card>

          <div className="flex flex-wrap items-center justify-end gap-3">
            {!isDirty && <p className="mr-auto text-xs text-ink-muted">Belum ada perubahan.</p>}
            <Button variant="secondary" disabled={saving} onClick={cancelEdit}>Batal</Button>
            <Button type="submit" loading={saving} disabled={!isDirty}>Simpan perubahan</Button>
          </div>
        </div>
      </form>
    </div>
  );
}
