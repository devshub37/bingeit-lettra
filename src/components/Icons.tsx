import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

export const BrandMark: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg
    width={Math.round(size * 1.15)}
    height={size}
    viewBox="0 0 100 90"
    fill="none"
    aria-hidden="true"
    className={className}
  >
    <defs>
      <linearGradient id="bm-cream" x1="0" y1="0" x2="0" y2="90" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FAF0E0" />
        <stop offset="100%" stopColor="#EED6B8" />
      </linearGradient>
      <linearGradient id="bm-cap" x1="26" y1="0" x2="38" y2="15" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#8A6440" />
        <stop offset="50%" stopColor="#D9AE80" />
        <stop offset="100%" stopColor="#9A724C" />
      </linearGradient>
      <linearGradient id="bm-beam" x1="32" y1="6" x2="95" y2="56" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#C89B6C" stopOpacity="0.88" />
        <stop offset="55%" stopColor="#9E744C" stopOpacity="0.34" />
        <stop offset="100%" stopColor="#9E744C" stopOpacity="0" />
      </linearGradient>
    </defs>
    <path d="M28.6 14L37.4 0.8L100 42.5L80 74.5Z" fill="url(#bm-beam)" />
    <path
      d="M0.3 11L24.9 1.6L24.9 39L25 39L26.4 37L28.6 34.8L31.1 32.9L33.4 31.7L35.5 30.9L38.6 30L41 29.7L45.4 29.6L48.6 30L50.9 30.5L54.6 31.9L56.3 32.8L60.5 35.6L64.5 39.5L66.2 41.7L68.1 44.8L69.6 48L70.3 50L71.2 53.1L71.7 55.9L72 59L72 62.4L71.4 67.4L70 72.5L69 75L67.2 78.1L64.2 82.2L63.3 82.9L62.4 82.2L61.7 81.1L61.8 81L62.4 81L63.1 80.8L63.4 80.4L64.5 79.9L64.7 79.6L62.8 78.7L61.7 77.7L61.1 76.7L61.1 76.3L61.4 76.5L61.7 76.4L61.8 76.2L62.6 76.2L63 76L63 75.6L61.8 75.1L60.6 73.7L60.6 73.5L61.7 73.7L61.7 73.4L60.2 71.5L60.2 71.4L60.5 71.4L60.6 71L60 70L59.7 67.8L59.5 67.8L59.3 68.4L59 70.1L58.5 71L58.5 71.4L58.8 71.5L58.7 71.5L58.2 72.4L57.1 73.4L57.1 73.6L57.5 73.8L58.3 73.5L58.3 73.9L57.6 74.8L55.9 75.6L55.9 75.8L56.4 76L57.3 76.1L57.4 76.3L58 76.2L58 76.6L57.5 77.4L56.2 78.7L54.2 79.7L55.6 80.2L56.1 81L57 81L57.1 81.3L56.3 82.5L54.7 83.5L54.5 83L55.1 82.7L55.6 82.7L55.6 82.4L53.7 81.5L51.9 80.2L50.8 79.1L49.7 77.4L49.7 77.2L50.3 77.4L52 77.3L52.1 76.7L52.6 76.8L53.3 76.5L53.4 76.2L53.2 76.2L53.1 75.9L54.1 75.5L54.2 75.2L52.6 74.6L50.3 73.2L49.2 72.1L48.4 70.7L48.4 70.5L50.1 70.5L50.1 70L51.1 69.9L51.3 69.6L48.9 67.5L47.9 66L47.8 65.5L48.5 65.8L49.6 65.4L49.6 65.2L48.5 64.3L47.5 62.8L46.2 57.4L46 57.5L45.6 59.7L45.3 61.2L44.9 61.8L44.9 62.3L44.3 63.4L43.2 64.7L42.5 65.2L42.5 65.4L43.3 65.9L43.8 65.9L44.4 65.5L44.3 66.1L42.9 68.1L40.8 69.6L40.8 69.8L41.3 70L42.3 70.1L42.1 70.3L42.3 70.6L43.7 70.5L43.7 70.7L42.5 72.3L41.2 73.5L39.2 74.6L37.5 75.1L37.7 75.5L38.8 75.9L38.8 76.1L38.3 76.2L38.4 76.5L40.7 77.4L42.2 77.2L42.2 77.5L41.5 78.6L40.5 79.8L38 81.5L37.8 81L38.3 81.1L38.6 80.8L38.3 80.3L39.6 79.9L39.8 79.6L37.3 78.4L35.4 77L33.6 75.1L32.1 72.9L32.1 72.6L32.4 72.8L34.4 72.7L35 72.4L35.1 72L35.8 72L36.7 71.7L36.8 71.4L36.5 71.3L36.5 70.9L37.9 70.2L37.9 70L35.6 69.1L33.1 67.5L31.7 66.2L30 63.6L30 63.4L30.5 63.6L31.6 63.6L31.6 63L32 63.1L33.5 63L33.9 62.7L33.9 62.4L32.1 61.4L29.7 59L29.7 58.8L31.7 59L31.8 58.7L31.4 58.5L30.4 57.5L28.8 55.4L28.7 55L29.2 55L29.3 54.7L29 54.5L28.5 53.3L27.8 50.9L27.4 48.5L27.1 48.5L26.4 52.3L25.9 53.7L25.2 54.8L25.2 55.1L25.8 55L25.8 55.2L23.7 58L22.6 58.7L22.7 58.9L23.4 59.1L24.4 58.8L24.8 58.8L24.8 59L23.1 60.9L20.6 62.4L20.8 62.8L21.4 63L22.2 63.1L22.9 63L22.8 63.6L23.8 63.6L24.1 63.5L24.4 63.5L24.4 63.6L23.2 65.6L21.6 67.4L19.9 68.6L18.2 69.5L16.6 70L16.6 70.2L17.8 70.8L19 71.1L18.8 71.4L18.9 71.7L20.5 71.7L19.4 73.8L20.2 73.9L22 73.6L22 73.9L20.4 76L19 77.3L17.2 78.6L15.1 79.6L14.6 79.1L14.3 78.3L14.9 78.4L15.4 78.2L15.4 78L15.1 77.9L15 77.5L13.9 76.2L14.3 76.1L14.4 75.8L13.7 74.6L13.3 72.3L13 72.2L12.3 75L11.9 75.6L11.9 76L12.3 76L12.3 76.2L11.5 77.4L10.6 78L10.6 78.4L11 78.5L11 78.8L11.7 78.7L11.7 78.6L11.8 78.8L11 80.5L9.9 81.5L9.9 81.6L10.5 81.8L10.9 82.2L11.3 82.2L11.3 82.4L9.9 83.7L8.1 84.4L8.2 84.7L8.8 85L8.6 85.6L9.2 85.7L9.3 85.9L8.1 86.8L7.9 86.8L7.7 87L7.9 87.4L6.7 88.4L6.7 18L6.3 16L6 14.9L5.3 13.8L3.5 12.4L2 11.7L0.3 11.3Z"
      fill="url(#bm-cream)"
    />
    <path d="M26.2 1.9Q32.0 0.5 38.0 0.3C36.6 5.4 33.4 10.6 28.4 14.3L26.2 14.3Z" fill="url(#bm-cap)" />
  </svg>
);

export const CheckIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

export const ShieldIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
  </svg>
);

export const DownloadIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);

export const CloseIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

export const GiftIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="20 12 20 22 4 22 4 12" />
    <rect x="2" y="7" width="20" height="5" />
    <line x1="12" y1="22" x2="12" y2="7" />
    <path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z" />
    <path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z" />
  </svg>
);

export const UsersIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </svg>
);

export const PlayIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polygon points="6 4 20 12 6 20 6 4" />
  </svg>
);

export const ArrowRightIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="5" y1="12" x2="19" y2="12" />
    <polyline points="12 5 19 12 12 19" />
  </svg>
);

export const CopyIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

export const VolumeIcon: React.FC<{ muted: boolean; size?: number }> = ({ muted, size = 15 }) =>
  muted ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <line x1="23" y1="9" x2="17" y2="15" />
      <line x1="17" y1="9" x2="23" y2="15" />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </svg>
  );

export const PlatformIcon: React.FC<{ platform: string }> = ({ platform }) => {
  const key = platform.toLowerCase();
  if (key.includes('mac')) {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <line x1="2" y1="20" x2="22" y2="20" />
      </svg>
    );
  }
  if (key.includes('win')) {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="8" height="8" rx="1" />
        <rect x="13" y="3" width="8" height="8" rx="1" />
        <rect x="3" y="13" width="8" height="8" rx="1" />
        <rect x="13" y="13" width="8" height="8" rx="1" />
      </svg>
    );
  }
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="6" y="2" width="12" height="20" rx="2" />
      <line x1="12" y1="18" x2="12.01" y2="18" />
    </svg>
  );
};
