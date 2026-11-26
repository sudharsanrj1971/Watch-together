import { useState } from 'react';

/**
 * Locked StudySync brand logo asset.
 * Reuse <BrandLogo /> across lobby, room header, and upcoming auth/identity views
 * so the visual mark remains consistent.
 */
export const LOCKED_BRAND_LOGO_SRC = '/assets/aistudio/Global_Sync_Watch_Party_b925b7ec.png' as const;

type LogoSize = 'sm' | 'md' | 'lg';

interface BrandLogoProps {
  size?: LogoSize;
  alt?: string;
  className?: string;
}

const SIZE_CLASSES: Record<LogoSize, string> = {
  sm: 'w-9 h-9 rounded-[11px]',
  md: 'w-11 h-11 rounded-[13px]',
  lg: 'w-16 h-16 rounded-2xl',
};

export function BrandLogo({ size = 'md', alt = 'Watch Together logo', className = '' }: BrandLogoProps) {
  const [failed, setFailed] = useState(false);

  return (
    <span
      className={`${SIZE_CLASSES[size]} bg-white border border-black/10 shadow-sm overflow-hidden shrink-0 inline-flex items-center justify-center select-none ${className}`.trim()}
    >
      {failed ? (
        <svg
          viewBox="0 0 32 32"
          className="w-2/3 h-2/3 text-violet-600"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="16" cy="16" r="11" stroke="currentColor" strokeWidth="2.2" />
          <path d="M13 11.5L21 16L13 20.5V11.5Z" fill="currentColor" />
        </svg>
      ) : (
        <img
          src={LOCKED_BRAND_LOGO_SRC}
          alt={alt}
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailed(true)}
          className="w-full h-full object-contain block"
        />
      )}
    </span>
  );
}
