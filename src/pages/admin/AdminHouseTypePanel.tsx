import React, { useState } from 'react';
import { Pencil, Plus, X } from 'lucide-react';
import type { HouseType } from '../../shared/types';
import { formatRupiah } from '../../shared/domain';
import { ImageUploadField } from '../../components/shared/ImageUploadField';
import { SafeImage } from '../../components/ui/SharedUI';

interface HouseTypeForm {
  name: string;
  location: string;
  typeLabel: string;
  price: string;
  installment10: string;
  installment15: string;
  installment20: string;
  landArea: string;
  buildingArea: string;
  bedrooms: string;
  bathrooms: string;
  specifications: string;
  imageUrl: string;
  description: string;
}

const EMPTY_FORM: HouseTypeForm = {
  name: '',
  location: '',
  typeLabel: '',
  price: '',
  installment10: '',
  installment15: '',
  installment20: '',
  landArea: '',
  buildingArea: '',
  bedrooms: '',
  bathrooms: '',
  specifications: '',
  imageUrl: '',
  description: '',
};

function toForm(houseType: HouseType): HouseTypeForm {
  return {
    name: houseType.name,
    location: houseType.location || '',
    typeLabel: houseType.typeLabel || `${houseType.buildingArea}/${houseType.landArea}`,
    price: String(houseType.price || ''),
    installment10: houseType.installment10 ? String(houseType.installment10) : '',
    installment15: houseType.installment15 ? String(houseType.installment15) : '',
    installment20: houseType.installment20 ? String(houseType.installment20) : '',
    landArea: String(houseType.landArea ?? ''),
    buildingArea: String(houseType.buildingArea ?? ''),
    bedrooms: String(houseType.bedrooms ?? ''),
    bathrooms: String(houseType.bathrooms ?? ''),
    specifications: houseType.specifications.join('\n'),
    imageUrl: houseType.imageUrl || '',
    description: houseType.description || '',
  };
}

const inputClass = 'mt-1 w-full rounded-lg border border-line-strong px-3 py-2 text-sm font-normal';

export function AdminHouseTypePanel({
  houseTypes,
  onSaved,
  onNotify,
}: {
  houseTypes: HouseType[];
  onSaved: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}) {
  const [form, setForm] = useState<HouseTypeForm>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = (key: keyof HouseTypeForm) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((previous) => ({ ...previous, [key]: event.target.value }));

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setShowForm(true);
  };

  const openEdit = (houseType: HouseType) => {
    setEditingId(houseType.id);
    setForm(toForm(houseType));
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const payload = {
        name: form.name,
        location: form.location,
        typeLabel: form.typeLabel,
        price: Number(form.price || 0),
        installment10: Number(form.installment10 || 0),
        installment15: Number(form.installment15 || 0),
        installment20: Number(form.installment20 || 0),
        landArea: Number(form.landArea || 0),
        buildingArea: Number(form.buildingArea || 0),
        bedrooms: Number(form.bedrooms || 0),
        bathrooms: Number(form.bathrooms || 0),
        specifications: form.specifications
          .split('\n')
          .map((line) => line.replace(/^[-•*\s]+/, '').trim())
          .filter(Boolean),
        imageUrl: form.imageUrl,
        description: form.description,
      };
      const response = await fetch(editingId ? `/api/admin/house-types/${editingId}` : '/api/admin/house-types', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        onNotify('error', result.error || 'Gagal menyimpan tipe rumah.');
        return;
      }
      onNotify('success', editingId ? 'Tipe rumah diperbarui.' : `Tipe rumah ${payload.name} ditambahkan dan tampil di halaman produk.`);
      closeForm();
      await onSaved();
    } catch {
      onNotify('error', 'Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-surface rounded-xl border border-line p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-ink">Tipe Rumah</h2>
          <p className="text-xs text-ink-muted">Tipe rumah yang disimpan langsung tampil di menu Produk pada website publik.</p>
        </div>
        {!showForm && (
          <button type="button" onClick={openCreate} className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white">
            <Plus className="h-4 w-4" /> Tambah Tipe Rumah
          </button>
        )}
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="space-y-5 rounded-xl border border-line bg-canvas p-5">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-ink">{editingId ? 'Edit Tipe Rumah' : 'Tambah Tipe Rumah'}</h3>
            <button type="button" onClick={closeForm} aria-label="Tutup formulir" className="rounded p-1 text-ink-muted hover:bg-line"><X className="h-4 w-4" /></button>
          </div>

          <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <legend className="mb-2 text-xs font-bold uppercase tracking-wide text-ink-muted">Informasi Rumah</legend>
            <label className="text-xs font-semibold">Nama rumah *<input id="ht-name" required minLength={2} maxLength={120} value={form.name} onChange={set('name')} className={inputClass} placeholder="Tipe Aurora" /></label>
            <label className="text-xs font-semibold">Lokasi *<input id="ht-location" required minLength={2} maxLength={200} value={form.location} onChange={set('location')} className={inputClass} placeholder="Jl. Arteri Supadio, Kubu Raya" /></label>
            <label className="text-xs font-semibold">Tipe *<input id="ht-type" required maxLength={40} value={form.typeLabel} onChange={set('typeLabel')} className={inputClass} placeholder="45/72" /></label>
            <label className="text-xs font-semibold">Harga (Rp) *<input id="ht-price" required type="number" min={0} step={1} value={form.price} onChange={set('price')} className={`${inputClass} tabular-nums`} /></label>
          </fieldset>

          <fieldset className="grid gap-3 sm:grid-cols-3">
            <legend className="mb-2 text-xs font-bold uppercase tracking-wide text-ink-muted">Cicilan per Bulan</legend>
            <label className="text-xs font-semibold">10 tahun (Rp) *<input id="ht-inst10" required type="number" min={0} step={1} value={form.installment10} onChange={set('installment10')} className={`${inputClass} tabular-nums`} /></label>
            <label className="text-xs font-semibold">15 tahun (Rp) *<input id="ht-inst15" required type="number" min={0} step={1} value={form.installment15} onChange={set('installment15')} className={`${inputClass} tabular-nums`} /></label>
            <label className="text-xs font-semibold">20 tahun (Rp) *<input id="ht-inst20" required type="number" min={0} step={1} value={form.installment20} onChange={set('installment20')} className={`${inputClass} tabular-nums`} /></label>
          </fieldset>

          <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <legend className="mb-2 text-xs font-bold uppercase tracking-wide text-ink-muted">Spesifikasi Bangunan</legend>
            <label className="text-xs font-semibold">Luas tanah (m²) *<input id="ht-land" required type="number" min={0} step={1} value={form.landArea} onChange={set('landArea')} className={`${inputClass} tabular-nums`} /></label>
            <label className="text-xs font-semibold">Luas bangunan (m²) *<input id="ht-building" required type="number" min={0} step={1} value={form.buildingArea} onChange={set('buildingArea')} className={`${inputClass} tabular-nums`} /></label>
            <label className="text-xs font-semibold">Kamar tidur *<input id="ht-bed" required type="number" min={0} max={50} step={1} value={form.bedrooms} onChange={set('bedrooms')} className={`${inputClass} tabular-nums`} /></label>
            <label className="text-xs font-semibold">Kamar mandi *<input id="ht-bath" required type="number" min={0} max={50} step={1} value={form.bathrooms} onChange={set('bathrooms')} className={`${inputClass} tabular-nums`} /></label>
            <label className="text-xs font-semibold sm:col-span-2 lg:col-span-4">
              Spesifikasi poin (satu poin per baris)
              <textarea id="ht-specs" rows={5} value={form.specifications} onChange={set('specifications')} className={inputClass} placeholder={'Pondasi batu kali & beton bertulang\nDinding bata ringan, plester aci\nRangka atap baja ringan'} />
            </label>
          </fieldset>

          <div className="grid gap-4 lg:grid-cols-2">
            <ImageUploadField id="ht-image" label="Gambar rumah" value={form.imageUrl} onChange={(imageUrl) => setForm((previous) => ({ ...previous, imageUrl }))} successMessage="Gambar rumah diunggah. Klik Simpan untuk menerapkan." />
            <label className="text-xs font-semibold">Deskripsi singkat (opsional)<textarea id="ht-desc" rows={4} maxLength={2000} value={form.description} onChange={set('description')} className={inputClass} /></label>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="rounded-lg bg-brand px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Simpan Tipe Rumah'}
            </button>
            <button type="button" onClick={closeForm} className="rounded-lg border border-line-strong px-5 py-2 text-sm font-semibold text-ink-soft">Batal</button>
          </div>
        </form>
      )}

      {houseTypes.length === 0 ? (
        <p className="text-sm text-ink-muted">Belum ada tipe rumah.</p>
      ) : (
        <ul className="divide-y divide-line">
          {houseTypes.map((houseType) => (
            <li key={houseType.id} className="flex flex-wrap items-center gap-4 py-3">
              <div className="h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-line">
                <SafeImage src={houseType.imageUrl} alt={houseType.name} className="h-full w-full object-cover" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-brand-fg">{houseType.name}{houseType.typeLabel ? ` · Tipe ${houseType.typeLabel}` : ''}</p>
                <p className="text-xs text-ink-muted">
                  {houseType.location ? `${houseType.location} · ` : ''}LT {houseType.landArea} m² / LB {houseType.buildingArea} m² · {houseType.bedrooms} KT · {houseType.bathrooms} KM
                </p>
                <p className="text-xs font-semibold text-accent-strong tabular-nums">
                  {houseType.price > 0 ? formatRupiah(houseType.price) : houseType.priceNote || 'Hubungi Marketing'}
                </p>
              </div>
              <button type="button" onClick={() => openEdit(houseType)} className="inline-flex items-center gap-1.5 rounded-lg border border-line-strong px-3 py-1.5 text-xs font-semibold text-brand-fg hover:bg-canvas">
                <Pencil className="h-3.5 w-3.5" /> Edit
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
