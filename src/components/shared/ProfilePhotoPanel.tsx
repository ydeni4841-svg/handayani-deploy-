import React, { useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { UserAvatar } from '../ui/SharedUI';
import { Button, Card, Field, FILE_INPUT_CLASS } from '../ui/primitives';
import { UPLOAD_ACCEPT_IMAGES, prepareUploadFile } from '../../lib/fileUpload';

interface SelectedPhoto {
  name: string;
  mimeType: string;
  base64Data: string;
  previewUrl: string;
}

export function ProfilePhotoPanel() {
  const { authUser, addToast, refreshAuth } = useApp();
  const [selectedPhoto, setSelectedPhoto] = useState<SelectedPhoto | null>(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const prepared = await prepareUploadFile(file, { maxBytes: 3 * 1024 * 1024, maxDimension: 1024, label: 'Foto profil' });
      setSelectedPhoto({ name: prepared.originalName, mimeType: prepared.mimeType, base64Data: prepared.base64Data, previewUrl: prepared.dataUrl });
    } catch (error) {
      addToast('error', error instanceof Error ? error.message : 'Gagal membaca file foto.');
      input.value = '';
    }
  };

  const handleUpload = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedPhoto) {
      addToast('error', 'Pilih foto profil terlebih dahulu.');
      return;
    }
    setSaving(true);
    try {
      const response = await fetch('/api/profile/photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          originalName: selectedPhoto.name,
          mimeType: selectedPhoto.mimeType,
          base64Data: selectedPhoto.base64Data,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        addToast('error', result.error || 'Gagal menyimpan foto profil.');
        return;
      }
      await refreshAuth();
      setSelectedPhoto(null);
      if (inputRef.current) inputRef.current.value = '';
      addToast('success', 'Foto profil berhasil diperbarui.');
    } catch {
      addToast('error', 'Terjadi kesalahan jaringan saat mengunggah foto profil.');
    } finally {
      setSaving(false);
    }
  };

  const preview = selectedPhoto?.previewUrl || authUser?.profilePhotoUrl;
  const displayName = authUser?.name || 'Pengguna';

  return (
    <Card className="max-w-2xl">
      <div className="flex items-center gap-4">
        <UserAvatar src={preview} name={displayName} className="h-20 w-20" />
        <div className="min-w-0">
          <h2 className="text-section-title">Foto profil</h2>
          <p className="mt-0.5 truncate text-sm text-ink-soft">{displayName}</p>
          <p className="text-caption mt-0.5">Foto dari kamera atau galeri; otomatis diperkecil sebelum diunggah.</p>
        </div>
      </div>

      <form onSubmit={handleUpload} className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-end">
        <Field label="Pilih file foto dari perangkat" htmlFor="account-profile-photo" hint={selectedPhoto ? `Terpilih: ${selectedPhoto.name}` : undefined} className="flex-1">
          <input
            ref={inputRef}
            id="account-profile-photo"
            type="file"
            accept={UPLOAD_ACCEPT_IMAGES}
            onChange={handleSelect}
            className={FILE_INPUT_CLASS}
          />
        </Field>
        <Button type="submit" icon={Camera} loading={saving} disabled={!selectedPhoto}>Simpan foto</Button>
      </form>
    </Card>
  );
}
