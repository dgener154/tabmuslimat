import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

export type PageSizeOption = 10 | 25 | 50 | 'ALL';

export const PAGE_SIZE_OPTIONS: Array<{ value: PageSizeOption; label: string }> = [
  { value: 10, label: '10' },
  { value: 25, label: '25' },
  { value: 50, label: '50' },
  { value: 'ALL', label: 'ALL' },
];

export function usePagination<T>(items: T[], defaultPageSize: PageSizeOption = 10) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState<PageSizeOption>(defaultPageSize);

  const total = items.length;
  const totalPages = pageSize === 'ALL' ? 1 : Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);

  useEffect(() => {
    if (page !== safePage) {
      setPage(safePage);
    }
  }, [page, safePage]);

  const pageItems = useMemo(() => {
    if (pageSize === 'ALL') return items;
    const start = (safePage - 1) * pageSize;
    return items.slice(start, start + pageSize);
  }, [items, safePage, pageSize]);

  const setPageSize = (next: PageSizeOption) => {
    setPageSizeState(next);
    setPage(1);
  };

  const resetPage = () => setPage(1);

  return {
    page: safePage,
    setPage,
    pageSize,
    setPageSize,
    total,
    totalPages,
    pageItems,
    resetPage,
  };
}

interface TablePaginationProps {
  page: number;
  totalPages: number;
  totalItems: number;
  shownCount: number;
  pageSize: PageSizeOption;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange: (nextSize: PageSizeOption) => void;
  itemLabel?: string;
  loading?: boolean;
  className?: string;
}

function buildPageNumbers(current: number, total: number): Array<number | '...'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | '...'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);

  if (start > 2) pages.push('...');
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < total - 1) pages.push('...');
  pages.push(total);
  return pages;
}

export function TablePagination({
  page,
  totalPages,
  totalItems,
  shownCount,
  pageSize,
  onPageChange,
  onPageSizeChange,
  itemLabel = 'data',
  loading = false,
  className = '',
}: TablePaginationProps) {
  const numericSize = pageSize === 'ALL' ? totalItems : pageSize;
  const startItem = totalItems === 0 ? 0 : pageSize === 'ALL' ? 1 : (page - 1) * numericSize + 1;
  const endItem =
    totalItems === 0
      ? 0
      : pageSize === 'ALL'
        ? totalItems
        : Math.min(totalItems, startItem + shownCount - 1);

  const pageNumbers = buildPageNumbers(page, totalPages);

  return (
    <div
      className={`px-4 py-3 border-t border-slate-200 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-1.5 text-slate-600">
          <span>Tampilkan</span>
          <select
            aria-label={`Jumlah baris ${itemLabel} per halaman`}
            value={String(pageSize)}
            onChange={(e) => {
              const raw = e.target.value;
              onPageSizeChange(raw === 'ALL' ? 'ALL' : (Number(raw) as 10 | 25 | 50));
            }}
            className="px-2 py-1 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1769E8]/30 focus:border-[#1769E8] cursor-pointer"
          >
            {PAGE_SIZE_OPTIONS.map((opt) => (
              <option key={String(opt.value)} value={String(opt.value)}>
                {opt.label}
              </option>
            ))}
          </select>
          <span>baris</span>
        </label>
        <span className="text-slate-500">
          {totalItems === 0
            ? `Tidak ada ${itemLabel}`
            : pageSize === 'ALL'
              ? `Menampilkan semua ${totalItems} ${itemLabel}`
              : `Menampilkan ${startItem}–${endItem} dari ${totalItems} ${itemLabel}`}
        </span>
      </div>

      {pageSize !== 'ALL' && totalItems > 0 && (
        <div className="flex items-center gap-1 flex-wrap">
          <button
            type="button"
            disabled={loading || page <= 1}
            onClick={() => onPageChange(1)}
            aria-label="Halaman pertama"
            className="p-1.5 border border-slate-300 bg-white rounded-md disabled:opacity-40 hover:bg-slate-50 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronsLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={loading || page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="Halaman sebelumnya"
            className="p-1.5 border border-slate-300 bg-white rounded-md disabled:opacity-40 hover:bg-slate-50 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          {pageNumbers.map((entry, idx) =>
            entry === '...' ? (
              <span key={`dots-${idx}`} className="px-1.5 text-slate-400 select-none">
                …
              </span>
            ) : (
              <button
                key={entry}
                type="button"
                disabled={loading}
                onClick={() => onPageChange(entry)}
                aria-current={entry === page ? 'page' : undefined}
                className={`min-w-[28px] px-2 py-1 rounded-md font-mono text-[11px] font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                  entry === page
                    ? 'bg-[#1769E8] text-white border border-[#1769E8] shadow-xs'
                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-blue-50 hover:text-[#123B75]'
                }`}
              >
                {entry}
              </button>
            )
          )}

          <button
            type="button"
            disabled={loading || page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="Halaman berikutnya"
            className="p-1.5 border border-slate-300 bg-white rounded-md disabled:opacity-40 hover:bg-slate-50 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={loading || page >= totalPages}
            onClick={() => onPageChange(totalPages)}
            aria-label="Halaman terakhir"
            className="p-1.5 border border-slate-300 bg-white rounded-md disabled:opacity-40 hover:bg-slate-50 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronsRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
