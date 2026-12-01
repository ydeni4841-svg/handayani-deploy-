/**
 * Sapaan dashboard berdasarkan jam:
 * 05:00–10:59 pagi, 11:00–14:59 siang, 15:00–17:59 sore, 18:00–04:59 malam.
 */
export type TimeGreeting = 'Selamat pagi' | 'Selamat siang' | 'Selamat sore' | 'Selamat malam';

export function greetingForHour(hour: number): TimeGreeting {
  if (hour >= 5 && hour < 11) return 'Selamat pagi';
  if (hour >= 11 && hour < 15) return 'Selamat siang';
  if (hour >= 15 && hour < 18) return 'Selamat sore';
  return 'Selamat malam';
}

/** Sapaan untuk waktu lokal perangkat pengguna. */
export function greetingFor(date: Date = new Date()): TimeGreeting {
  return greetingForHour(date.getHours());
}
