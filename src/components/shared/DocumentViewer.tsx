import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, X } from 'lucide-react';
import { buttonClass } from '../ui/primitives';

export interface ViewableDocument {
  url: string;
  fileName: string;
  title?: string;
  mimeType?: string;
}

/**
 * Modal penampil dokumen (PDF / gambar) dengan tombol Keluar.
 * Dapat ditutup lewat tombol Keluar, tombol Esc, atau klik area gelap di luar dokumen.
 */
export function DocumentViewer({
  document: doc,
  onClose,
}: {
  document: ViewableDocument;
  onClose: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const isPdf = doc.mimeType === 'application/pdf' || /\.pdf$/i.test(doc.fileName);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    const previousOverflow = window.document.body.style.overflow;
    window.document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-brand-strong/70 p-2 backdrop-blur-sm animate-fade-in sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="document-viewer-title"
        className="flex max-h-[96vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-surface shadow-pop animate-scale-in"
      >
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 id="document-viewer-title" className="text-section-title">
              {doc.title || 'Pratinjau Dokumen'}
            </h2>
            <p className="truncate text-xs text-ink-muted">{doc.fileName}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <a
              href={doc.url}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClass('secondary', 'sm')}
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Buka di tab baru</span>
            </a>
            <button
              type="button"
              onClick={onClose}
              autoFocus
              aria-label="Tutup pratinjau dokumen"
              title="Tutup (Esc)"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-canvas hover:text-ink"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </header>
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-canvas p-3">
          {failed ? (
            <p className="p-6 text-center text-sm text-ink-soft">
              Dokumen tidak dapat ditampilkan. Pastikan Anda memiliki akses atau coba buka di tab baru.
            </p>
          ) : isPdf ? (
            <iframe src={doc.url} title={doc.fileName} className="h-[78vh] w-full rounded-lg bg-white" />
          ) : (
            <img
              src={doc.url}
              alt={doc.fileName}
              onError={() => setFailed(true)}
              className="max-h-[78vh] max-w-full rounded-lg object-contain"
            />
          )}
        </div>
      </section>
    </div>,
    window.document.body
  );
}

/** Hook kecil untuk mengelola dokumen yang sedang dibuka. */
export function useDocumentViewer() {
  const [openDocument, setOpenDocument] = useState<ViewableDocument | null>(null);
  const close = useCallback(() => setOpenDocument(null), []);
  const viewer = openDocument ? <DocumentViewer document={openDocument} onClose={close} /> : null;
  return { openDocument: setOpenDocument, viewer };
}
