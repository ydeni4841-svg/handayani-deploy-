import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, MessageSquare, Send } from 'lucide-react';
import { useRealtimeRefresh } from '../../lib/realtime';
import { useApp } from '../../context/AppContext';
import type { ChatConversation, ChatMessage } from '../../shared/types';
import { EmptyState, UserAvatar } from '../ui/SharedUI';
import { Button, IconButton, Skeleton, cn } from '../ui/primitives';

const formatTime = (value: string) => {
  const date = new Date(value);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

/** Chat internal konsumen ⇄ Marketing PJ. Pesan masuk tampil real-time (cadangan: cek tiap 10 detik). */
export function ChatPanel({ rolePerspective }: { rolePerspective: 'KONSUMEN' | 'PEGAWAI' }) {
  const { authUser, addToast } = useApp();
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [activeId, setActiveId] = useState<string>('');
  const [showThreadOnMobile, setShowThreadOnMobile] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadConversations = useCallback(async () => {
    try {
      const resp = await fetch('/api/chat/conversations', { credentials: 'include' });
      if (resp.ok) {
        const data = await resp.json();
        setConversations(data.conversations || []);
        if (!activeId && data.conversations?.length > 0) setActiveId(data.conversations[0].id);
      }
    } finally {
      setLoadingConversations(false);
    }
  }, [activeId]);

  const loadMessages = useCallback(async (convId: string) => {
    if (!convId) return;
    try {
      const resp = await fetch(`/api/chat/conversations/${convId}/messages`, { credentials: 'include' });
      if (resp.ok) {
        const data = await resp.json();
        setMessages(data.messages || []);
      }
    } catch {
      // polling berikutnya akan mencoba lagi
    }
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (!activeId) return;
    loadMessages(activeId);
    const timer = setInterval(() => loadMessages(activeId), 10000);
    return () => clearInterval(timer);
  }, [activeId, loadMessages]);

  // Real-time: pesan baru dari lawan bicara langsung tampil.
  useRealtimeRefresh(async () => {
    await loadConversations();
    if (activeId) await loadMessages(activeId);
  });

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages.length, activeId]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || !activeId) return;
    setSending(true);
    try {
      const resp = await fetch(`/api/chat/conversations/${activeId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ message: draft }),
      });
      if (resp.ok) {
        setDraft('');
        await loadMessages(activeId);
        await loadConversations();
      } else {
        const d = await resp.json();
        addToast('error', d.error || 'Gagal mengirim pesan.');
      }
    } catch {
      addToast('error', 'Pesan belum terkirim. Periksa koneksi lalu coba lagi.');
    } finally {
      setSending(false);
    }
  };

  if (loadingConversations) return <Skeleton className="h-[480px] w-full rounded-xl" />;
  if (conversations.length === 0) {
    return <EmptyState icon={MessageSquare} title="Belum ada percakapan" description="Percakapan antara konsumen dan marketing akan muncul di sini." />;
  }

  const activeConv = conversations.find((c) => c.id === activeId) || conversations[0];
  const counterpartName = (conv?: ChatConversation) => (rolePerspective === 'KONSUMEN' ? conv?.employeeName || 'Marketing' : conv?.customerName || 'Konsumen');
  const counterpartPhoto = (conv?: ChatConversation) => (rolePerspective === 'KONSUMEN' ? conv?.employeePhotoUrl : conv?.customerPhotoUrl);
  const showList = conversations.length > 1;

  return (
    <div className={cn('grid h-[min(640px,calc(100vh-12rem))] min-h-[420px] overflow-hidden rounded-xl border border-line bg-surface shadow-card', showList && 'md:grid-cols-[18rem_1fr]')}>
      {showList && (
        <aside className={cn('flex min-h-0 flex-col border-line md:border-r', showThreadOnMobile && 'hidden md:flex')} aria-label="Daftar percakapan">
          <p className="border-b border-line px-4 py-3 text-sm font-semibold text-ink">Percakapan</p>
          <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
            {conversations.map((conv) => (
              <li key={conv.id}>
                <button
                  type="button"
                  onClick={() => { setActiveId(conv.id); setShowThreadOnMobile(true); }}
                  aria-current={conv.id === activeConv?.id ? 'true' : undefined}
                  className={cn('flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-canvas', conv.id === activeConv?.id && 'bg-brand-soft/60')}
                >
                  <UserAvatar src={counterpartPhoto(conv)} name={counterpartName(conv)} className="h-10 w-10 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-semibold text-ink">{counterpartName(conv)}</p>
                      {conv.lastMessageAt && <span className="shrink-0 text-[11px] text-ink-muted">{formatTime(conv.lastMessageAt)}</span>}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-ink-muted">{conv.lastMessagePreview}</p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      )}

      <section className={cn('flex min-h-0 flex-col', showList && !showThreadOnMobile && 'hidden md:flex')} aria-label="Isi percakapan">
        <header className="flex items-center gap-3 border-b border-line px-4 py-3">
          {showList && <IconButton label="Kembali ke daftar percakapan" icon={ArrowLeft} onClick={() => setShowThreadOnMobile(false)} className="-ml-2 md:hidden" />}
          <UserAvatar src={counterpartPhoto(activeConv)} name={counterpartName(activeConv)} className="h-9 w-9" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-ink">{counterpartName(activeConv)}</p>
            <p className="text-xs text-ink-muted">{rolePerspective === 'KONSUMEN' ? 'Marketing PJ Anda' : 'Konsumen binaan'}</p>
          </div>
        </header>

        <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-canvas/40 px-4 py-5">
          {messages.length === 0 && <p className="py-10 text-center text-sm text-ink-muted">Belum ada pesan. Mulai percakapan di bawah.</p>}
          {messages.map((m) => {
            const isMine = m.senderUserId === authUser?.id;
            return (
              <div key={m.id} className={cn('flex items-end gap-2', isMine && 'flex-row-reverse')}>
                {!isMine && <UserAvatar src={m.senderPhotoUrl} name={m.senderName} className="h-7 w-7 shrink-0" />}
                <div className={cn('max-w-[78%] space-y-1', isMine && 'text-right')}>
                  <div className={cn('inline-block whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-left text-sm', isMine ? 'rounded-br-md bg-brand text-white' : 'rounded-bl-md bg-surface text-ink ring-1 ring-line')}>
                    {m.message}
                  </div>
                  <p className="px-1 text-[11px] tabular-nums text-ink-muted">
                    {!isMine && `${m.senderName} · `}
                    {formatTime(m.createdAt)}
                    {isMine && (m.isRead ? ' · Dibaca' : ' · Terkirim')}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        <form onSubmit={handleSend} className="flex items-end gap-2 border-t border-line p-3">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            rows={1}
            maxLength={1500}
            placeholder="Tulis pesan… (Enter untuk kirim)"
            aria-label="Tulis pesan chat"
            className="max-h-32 min-h-10 flex-1 resize-none rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/10"
          />
          <Button type="submit" icon={Send} loading={sending} disabled={!draft.trim()} aria-label="Kirim pesan">
            <span className="hidden sm:inline">Kirim</span>
          </Button>
        </form>
      </section>
    </div>
  );
}
