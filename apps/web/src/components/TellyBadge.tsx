import { CASINGS } from '../world/avatar';

/**
 * A flat little drawing of someone's avatar (hoodie colour, telly and casing)
 * with their initials on the screen. Cheap enough to show dozens at once,
 * unlike the 3D preview.
 */
export function TellyBadge({ name, color, look, size = 64 }: { name: string; color?: string | null; look?: { tv?: string; casing?: string; prop?: string } | null; size?: number }) {
  const casing = CASINGS.find((c) => c.id === look?.casing)?.color ?? '#f1e3c8';
  const flat = look?.tv === 'flat';
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  const hoodie = color ?? '#6b7280';
  return (
    <svg className="telly-badge" width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={`${name}'s avatar`}>
      <circle cx="32" cy="32" r="32" fill="var(--surface-2)" />
      {/* hoodie */}
      <path d="M12 64 C12 50 20 44 32 44 C44 44 52 50 52 64 Z" fill={hoodie} />
      <path d="M26 44 L32 52 L38 44" fill="none" stroke="rgb(0 0 0 / 0.18)" strokeWidth="2" />
      {flat ? (
        <>
          <rect x="11" y="15" width="42" height="27" rx="3" fill={casing} stroke="rgb(0 0 0 / 0.25)" />
          <rect x="14" y="18" width="36" height="21" rx="1.5" fill="#1d2330" />
        </>
      ) : (
        <>
          <line x1="26" y1="13" x2="20" y2="5" stroke="#555" strokeWidth="1.5" />
          <line x1="38" y1="13" x2="44" y2="5" stroke="#555" strokeWidth="1.5" />
          <rect x="12" y="12" width="40" height="32" rx="7" fill={casing} stroke="rgb(0 0 0 / 0.25)" />
          <rect x="16" y="16" width="27" height="23" rx="5" fill="#1d2330" />
          <circle cx="47.5" cy="21" r="1.8" fill="rgb(0 0 0 / 0.35)" />
          <circle cx="47.5" cy="27" r="1.8" fill="rgb(0 0 0 / 0.35)" />
        </>
      )}
      <text x={flat ? 32 : 29.5} y={flat ? 33 : 32} textAnchor="middle" fontSize="11" fontWeight="700" fill="#9ff3c9" fontFamily="ui-monospace, monospace">
        {initials || '?'}
      </text>
      {look?.prop === 'lanyard' && <path d="M24 46 L32 58 L40 46" fill="none" stroke="#d6006a" strokeWidth="2" />}
    </svg>
  );
}
