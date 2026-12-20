export const COPYRIGHT_TEXT = 'Hak Cipta © 2026 DiengMediaSby | Developed by masbro15h4k';

interface CopyrightFooterProps {
  variant?: 'app' | 'auth' | 'print' | 'thermal';
  className?: string;
}

export function CopyrightFooter({ variant = 'app', className = '' }: CopyrightFooterProps) {
  if (variant === 'auth') {
    return (
      <div
        className={`w-full border-t border-white/10 pt-2 mt-2 text-center text-[11px] text-blue-100/85 tracking-[0.01em] ${className}`}
      >
        {COPYRIGHT_TEXT}
      </div>
    );
  }

  if (variant === 'thermal') {
    return (
      <p className={`mt-2 pt-2 border-t border-slate-200 text-center text-[9.5px] text-slate-500 leading-snug ${className}`}>
        {COPYRIGHT_TEXT}
      </p>
    );
  }

  if (variant === 'print') {
    return (
      <div
        className={`mt-2 pt-1.5 border-t border-slate-200 text-center text-[9.5px] text-slate-500 tracking-[0.01em] ${className}`}
      >
        {COPYRIGHT_TEXT}
      </div>
    );
  }

  return (
    <footer
      className={`no-print mt-auto w-full border-t border-slate-200/90 bg-white/80 backdrop-blur-xs px-4 py-3.5 text-center ${className}`}
    >
      <p className="text-[11px] sm:text-xs text-slate-500 font-medium tracking-[0.01em] leading-relaxed">
        {COPYRIGHT_TEXT}
      </p>
    </footer>
  );
}
