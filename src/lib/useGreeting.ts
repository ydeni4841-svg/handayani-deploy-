import { useEffect, useState } from 'react';
import { greetingFor, type TimeGreeting } from '../shared/greeting';

/** Sapaan sesuai jam; diperiksa tiap menit sehingga berganti sendiri saat halaman tetap terbuka. */
export function useGreeting(): TimeGreeting {
  const [greeting, setGreeting] = useState<TimeGreeting>(() => greetingFor());
  useEffect(() => {
    const timer = window.setInterval(() => setGreeting(greetingFor()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return greeting;
}
