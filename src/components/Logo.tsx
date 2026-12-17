import { cn } from '../lib/format';

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" className={cn('h-7 w-7', className)} aria-hidden="true">
      <defs>
        <linearGradient id="postly-mark" x1="4" y1="2" x2="32" y2="34" gradientUnits="userSpaceOnUse">
          <stop stopColor="#7a9cff" />
          <stop offset="0.55" stopColor="#4f7cff" />
          <stop offset="1" stopColor="#8b5cf6" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="32" height="32" rx="10" fill="url(#postly-mark)" />
      <path
        d="M12.5 26V10h6.1c3.3 0 5.4 1.9 5.4 4.9 0 3-2.1 4.9-5.4 4.9h-2.8V26h-3.3Zm3.3-8.6h2.5c1.5 0 2.4-.7 2.4-2.1s-.9-2.1-2.4-2.1h-2.5v4.2Z"
        fill="white"
      />
      <circle cx="26.5" cy="9.5" r="2" fill="#fff" fillOpacity="0.9" />
    </svg>
  );
}

export function Logo({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark />
      {!compact && (
        <span className="font-display text-[17px] font-semibold tracking-[-0.02em] text-white">
          POSTLY <span className="text-brand-400">AI</span>
        </span>
      )}
    </span>
  );
}
