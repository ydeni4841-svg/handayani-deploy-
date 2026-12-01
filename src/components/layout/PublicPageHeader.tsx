import React from 'react';

/** Header standar halaman publik: eyebrow, judul, deskripsi, dan aksi opsional. */
export function PublicPageHeader({ eyebrow, title, description, actions, children }: { eyebrow?: string; title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section className="border-b border-line bg-surface">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl animate-rise-in">
            {eyebrow && <p className="text-eyebrow">{eyebrow}</p>}
            <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink [text-wrap:balance] sm:text-4xl">{title}</h1>
            {description && <p className="mt-3 text-lg leading-relaxed text-ink-soft">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap gap-3">{actions}</div>}
        </div>
        {children}
      </div>
    </section>
  );
}
