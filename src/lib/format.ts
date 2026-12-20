export const TIMEZONE = 'Asia/Jakarta';

export function formatRupiah(amount: number): string {
  const num = Math.round(Number(amount || 0));
  const abs = Math.abs(num);
  const formatted = new Intl.NumberFormat('id-ID').format(abs);
  return num < 0 ? `-Rp ${formatted}` : `Rp ${formatted}`;
}

export function formatRupiahCompact(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}Rp ${(abs / 1_000_000_000).toFixed(1)}M`;
  if (abs >= 1_000_000) return `${sign}Rp ${(abs / 1_000_000).toFixed(1)}jt`;
  if (abs >= 1_000) return `${sign}Rp ${Math.round(abs / 1_000)}rb`;
  return formatRupiah(amount);
}

export function formatDDMMYYYY(input?: string | Date): string {
  if (!input) return '-';
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const [y, m, d] = input.split('-');
    return `${d}/${m}/${y}`;
  }
  const date = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return String(input);
  const parts = new Intl.DateTimeFormat('id-ID', {
    timeZone: TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  return `${d}/${m}/${y}`;
}

export function formatDateTimeWIB(input?: string | Date): string {
  if (!input) return '-';
  const date = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return String(input);
  const tgl = formatDDMMYYYY(date);
  const jam = new Intl.DateTimeFormat('id-ID', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
    .format(date)
    .replace(/\./g, ':');
  return `${tgl} ${jam} WIB`;
}

export function getTodayDateKey(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function getIndonesianMonthName(month1To12: number): string {
  return (
    [
      'Januari',
      'Februari',
      'Maret',
      'April',
      'Mei',
      'Juni',
      'Juli',
      'Agustus',
      'September',
      'Oktober',
      'November',
      'Desember',
    ][month1To12 - 1] ?? ''
  );
}

export function labelWithdrawalStatus(status: string): string {
  if (status === 'MENUNGGU_PERSETUJUAN') return 'Menunggu Persetujuan';
  if (status === 'DISETUJUI') return 'Disetujui';
  if (status === 'DITOLAK') return 'Ditolak';
  return status;
}

export function labelRole(role: string): string {
  if (role === 'ADMIN') return 'Admin';
  if (role === 'BENDAHARA') return 'Bendahara';
  if (role === 'SISWA') return 'Siswa / Orang Tua';
  return role;
}

export function formatLongIndonesianDate(input?: string | Date): string {
  if (!input) {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: TIMEZONE,
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date());
  }
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const [y, m, d] = input.split('-').map(Number);
    const monthName = getIndonesianMonthName(m);
    if (monthName) return `${d} ${monthName} ${y}`;
  }
  const date = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return String(input);
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: TIMEZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

export function resolvePrintSignatureDate(schoolInfo: {
  tempatCetak?: string;
  kota?: string;
  modeTanggalCetak?: 'OTOMATIS' | 'MANUAL';
  tanggalCetakManual?: string;
}): { place: string; dateText: string; combined: string } {
  const place = (schoolInfo.tempatCetak || schoolInfo.kota || '').trim();
  const isManual =
    schoolInfo.modeTanggalCetak === 'MANUAL' &&
    Boolean(schoolInfo.tanggalCetakManual && /^\d{4}-\d{2}-\d{2}$/.test(schoolInfo.tanggalCetakManual));
  const dateText = isManual
    ? formatLongIndonesianDate(schoolInfo.tanggalCetakManual)
    : formatLongIndonesianDate(new Date());
  return {
    place,
    dateText,
    combined: place ? `${place}, ${dateText}` : dateText,
  };
}
