import React, { useRef, useState } from 'react';
import { ImageUp, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { SafeImage } from '../ui/SharedUI';
import { UPLOAD_ACCEPT_IMAGES, prepareUploadFile } from '../../lib/fileUpload';

export function ImageUploadField({
  id,
  label,
  value,
  onChange,
  successMessage = 'Gambar berhasil diunggah.',
}: {
  id: string;
  label: string;
  value: string;
  onChange: (imageUrl: string) => void;
  successMessage?: string;
}) {
  const { addToast } = useApp();
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const prepared = await prepareUploadFile(file, { maxBytes: 5 * 1024 * 1024, maxDimension: 2400, label: 'Gambar' });
      const response = await fetch('/api/admin/website-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ originalName: prepared.originalName, mimeType: prepared.mimeType, base64Data: prepared.base64Data }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        addToast('error', result.error || 'Gagal mengunggah gambar.');
        return;
      }
      onChange(result.imageUrl);
      addToast('success', successMessage);
    } catch (error) {
      addToast('error', error instanceof Error ? error.message : 'Terjadi kesalahan jaringan saat mengunggah gambar.');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold mb-1">{label}</label>
      <div className="flex flex-wrap items-center gap-3">
        {value && (
          <div className="relative">
            <SafeImage src={value} alt={label} className="h-16 w-24 rounded-lg border border-line object-cover" />
            <button
              type="button"
              onClick={() => onChange('')}
              aria-label={`Hapus ${label}`}
              className="absolute -right-2 -top-2 rounded-full bg-surface p-1 text-danger shadow border border-line"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
        <label
          htmlFor={id}
          className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line-strong px-3 py-2 text-xs font-semibold text-brand-fg hover:bg-canvas ${uploading ? 'pointer-events-none opacity-60' : ''}`}
        >
          <ImageUp className="h-4 w-4" />
          {uploading ? 'Mengunggah...' : value ? 'Ganti gambar' : 'Pilih gambar'}
        </label>
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept={UPLOAD_ACCEPT_IMAGES}
          onChange={handleSelect}
          disabled={uploading}
          className="sr-only"
        />
        <span className="text-[11px] text-ink-muted">JPG/PNG, maks. 5 MB</span>
      </div>
    </div>
  );
}
