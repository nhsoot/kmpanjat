import type { HoldRole, ProblemPreview } from '../types.ts';

const ROLE_COLORS: Record<HoldRole, string> = {
  start: '#22c55e',
  hand: '#38bdf8',
  foot: '#facc15',
  top: '#ef4444',
};

interface ProblemThumbnailProps {
  preview?: ProblemPreview;
  variant?: 'list' | 'card';
  hidePanelBadge?: boolean;
}

export function ProblemThumbnail({
  preview,
  variant = 'list',
  hidePanelBadge = false,
}: ProblemThumbnailProps) {
  if (!preview) return null;

  const vw = 1000;
  const vh =
    preview.width > 0 && preview.height > 0
      ? Math.round((1000 * preview.height) / preview.width)
      : 1000;

  const isCard = variant === 'card';
  const minR = isCard ? 24 : 34;
  const minAxisR = isCard ? 22 : 32;

  return (
    <div
      className={isCard ? 'route-thumb route-thumb-card' : 'route-thumb'}
      aria-hidden="true"
    >
      <img
        src={preview.image_url}
        alt=""
        loading="lazy"
        decoding="async"
        className={isCard ? 'route-thumb-img route-thumb-img-card' : 'route-thumb-img'}
      />
      <svg
        viewBox={`0 0 ${vw} ${vh}`}
        preserveAspectRatio="xMidYMid slice"
        className="route-thumb-svg"
      >
        {preview.holds.map((h, i) => {
          const cx = h.x * vw;
          const cy = h.y * vh;
          const baseR = Math.max(h.radius * vw, minR);
          const rx = h.rx != null ? Math.max(h.rx * vw, minAxisR) : baseR;
          const ry = h.ry != null ? Math.max(h.ry * vh, minAxisR) : baseR;
          const color = ROLE_COLORS[h.role];
          const isKeyRole = h.role === 'start' || h.role === 'top';
          const strokeW = isCard ? (isKeyRole ? 18 : 14) : isKeyRole ? 26 : 20;
          const haloW = isCard ? strokeW + 12 : strokeW + 18;
          return (
            <g key={i}>
              <ellipse
                cx={cx}
                cy={cy}
                rx={rx}
                ry={ry}
                fill="none"
                stroke="rgba(3, 5, 3, 0.9)"
                strokeWidth={haloW}
              />
              <ellipse
                cx={cx}
                cy={cy}
                rx={rx}
                ry={ry}
                fill={color}
                fillOpacity={isCard ? 0.36 : 0.42}
                stroke={color}
                strokeWidth={strokeW}
              />
            </g>
          );
        })}
      </svg>
      {!hidePanelBadge && preview.panel_count > 1 && (
        <span className="route-thumb-badge">{preview.panel_count}P</span>
      )}
    </div>
  );
}
