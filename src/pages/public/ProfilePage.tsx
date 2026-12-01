import React from 'react';
import { Compass, FileBadge2, Network, Target, Users } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { DEFAULT_PROFILE_CONTENT } from '../../shared/public-content';
import { SafeImage } from '../../components/ui/SharedUI';
import { Skeleton } from '../../components/ui/primitives';

function Block({ icon: Icon, title, children }: { icon: React.ComponentType<{ className?: string }>; title: string; children: React.ReactNode }) {
  return (
    <div className="border-t border-line pt-6">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-soft text-brand-fg">
          <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
        </span>
        <h2 className="font-display text-lg font-semibold text-ink">{title}</h2>
      </div>
      <div className="mt-4 text-sm leading-relaxed text-ink-soft">{children}</div>
    </div>
  );
}

export function ProfilePage() {
  const { publicData, loadingPublic } = useApp();
  const s = publicData.websiteSettings;
  const content = s?.profileContent ?? DEFAULT_PROFILE_CONTENT;
  const companyName = s?.companyName || 'PT Handayani Citra Khatulistiwa';

  if (loadingPublic && !s) {
    return (
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-2 lg:px-8" aria-busy="true">
        <div className="space-y-4">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-12 w-4/5" />
          <Skeleton className="h-28 w-full" />
        </div>
        <Skeleton className="h-72 w-full rounded-2xl" />
      </div>
    );
  }

  return (
    <div>
      <section className="border-b border-line bg-surface">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-12 sm:px-6 lg:grid-cols-2 lg:gap-16 lg:px-8 lg:py-20">
          <div className="animate-rise-in">
            <p className="text-eyebrow">{content.eyebrow}</p>
            <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-ink [text-wrap:balance] sm:text-4xl">{companyName}</h1>
            {s?.aboutSummary && <p className="mt-5 text-lg leading-relaxed text-ink-soft">{s.aboutSummary}</p>}
            {s?.companyHistory && <p className="mt-4 leading-relaxed text-ink-soft">{s.companyHistory}</p>}
          </div>
          <div className="aspect-[4/3] overflow-hidden rounded-2xl bg-brand-soft ring-1 ring-line">
            <SafeImage src={content.imageUrl} alt={`Kantor ${companyName}`} className="h-full w-full object-cover" />
          </div>
        </div>
      </section>

      <section className="py-16 lg:py-20">
        <div className="mx-auto grid max-w-7xl gap-x-12 gap-y-10 px-4 sm:px-6 md:grid-cols-3 lg:px-8">
          <Block icon={Compass} title={content.visionTitle}>
            <p className="text-base text-ink">{s?.vision}</p>
          </Block>
          <Block icon={Target} title={content.missionTitle}>
            <ol className="space-y-3">
              {(s?.mission || []).map((item, index) => (
                <li key={index} className="flex gap-3">
                  <span className="font-display text-sm font-semibold tabular-nums text-accent-strong">{String(index + 1).padStart(2, '0')}</span>
                  <span>{item}</span>
                </li>
              ))}
            </ol>
          </Block>
          <Block icon={FileBadge2} title={content.valuesTitle}>
            <ul className="flex flex-wrap gap-2">
              {(s?.corporateValues || []).map((value) => (
                <li key={value} className="rounded-full bg-accent-soft px-3 py-1 text-sm font-medium text-ink">{value}</li>
              ))}
            </ul>
          </Block>
        </div>
      </section>

      <section className="border-y border-line bg-surface py-16 lg:py-20">
        <div className="mx-auto grid max-w-7xl gap-x-12 gap-y-10 px-4 sm:px-6 md:grid-cols-2 lg:px-8">
          <Block icon={FileBadge2} title={content.legalityTitle}><p>{s?.legalitySummary}</p></Block>
          <Block icon={Network} title={content.organizationTitle}><p>{s?.orgStructureNote}</p></Block>
        </div>
      </section>

      {(s?.managementTeam || []).length > 0 && (
        <section className="py-16 lg:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mb-10 flex items-center gap-3">
              <Users className="h-5 w-5 text-brand-fg" aria-hidden="true" />
              <h2 className="font-display text-2xl font-bold text-ink">{content.managementTitle}</h2>
            </div>
            <div className="grid gap-6 md:grid-cols-3">
              {(s?.managementTeam || []).map((member, index) => (
                <div key={index} className="rounded-2xl border border-line bg-surface p-6">
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-soft font-display text-sm font-semibold text-brand-fg">
                    {member.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}
                  </span>
                  <h3 className="mt-4 font-display text-base font-semibold text-ink">{member.name}</h3>
                  <p className="text-sm font-medium text-accent-strong">{member.role}</p>
                  {member.bio && <p className="mt-3 text-sm leading-relaxed text-ink-soft">{member.bio}</p>}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
