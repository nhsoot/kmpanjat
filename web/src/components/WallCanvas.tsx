import type { MouseEvent } from 'react';
import type { HoldRole } from '../types.ts';

export interface CanvasHoldItem {
  id: number;
  x: number;
  y: number;
  radius: number;
  status: 'active' | 'removed';
}

export interface CanvasHoldSelection {
  role: HoldRole;
  step_order?: number | null;
}

interface WallCanvasProps {
  imageUrl: string;
  width: number;
  height: number;
  holds: CanvasHoldItem[];
  selectedHolds?: Map<number, CanvasHoldSelection>;
  dimUnselected?: boolean;
  highlightHoldId?: number | null;
  onHoldClick?: (holdId: number) => void;
  onBackgroundClick?: (coords: { x: number; y: number }) => void;
}

const ROLE_COLORS: Record<HoldRole, string> = {
  start: '#22c55e',
  hand: '#38bdf8',
  foot: '#facc15',
  top: '#ec4899',
};

export function WallCanvas({
  imageUrl,
  width,
  height,
  holds,
  selectedHolds,
  dimUnselected = false,
  highlightHoldId = null,
  onHoldClick,
  onBackgroundClick,
}: WallCanvasProps) {
  const vw = 1000;
  const vh = width > 0 && height > 0 ? Math.round((1000 * height) / width) : 1000;

  function handleSvgClick(e: MouseEvent<SVGSVGElement>) {
    if (!onBackgroundClick) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    onBackgroundClick({ x, y });
  }

  return (
    <div className="wall-canvas-wrap">
      <img src={imageUrl} alt="Foto wall boulder" className="wall-canvas-img" draggable={false} />
      <svg
        viewBox={`0 0 ${vw} ${vh}`}
        className="wall-canvas-svg"
        onClick={handleSvgClick}
        style={{ cursor: onBackgroundClick ? 'crosshair' : 'default' }}
      >
        {holds.map((hold) => {
          const cx = hold.x * vw;
          const cy = hold.y * vh;
          const r = Math.max(hold.radius * vw, 10);
          const sel = selectedHolds?.get(hold.id);
          const isRemoved = hold.status === 'removed';
          const isHighlighted = highlightHoldId === hold.id;

          let stroke = 'rgba(226, 232, 240, 0.55)';
          let fill = 'rgba(15, 23, 42, 0.12)';
          let strokeWidth = 3;

          if (isRemoved) {
            stroke = '#ef4444';
            fill = 'rgba(239, 68, 68, 0.18)';
            strokeWidth = 4;
          } else if (sel) {
            stroke = ROLE_COLORS[sel.role];
            fill = `${ROLE_COLORS[sel.role]}33`;
            strokeWidth = 5;
          } else if (dimUnselected) {
            stroke = 'rgba(148, 163, 184, 0.25)';
            fill = 'transparent';
            strokeWidth = 2;
          }

          if (isHighlighted) {
            stroke = '#ffffff';
            strokeWidth = 6;
          }

          return (
            <g
              key={hold.id}
              onClick={(e) => {
                if (onHoldClick) {
                  e.stopPropagation();
                  onHoldClick(hold.id);
                }
              }}
              style={{ cursor: onHoldClick ? 'pointer' : 'inherit' }}
            >
              <circle cx={cx} cy={cy} r={Math.max(r * 1.4, 24)} fill="transparent" />
              <circle
                cx={cx}
                cy={cy}
                r={r}
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeDasharray={isRemoved ? '8 5' : undefined}
              />

              {isRemoved && (
                <>
                  <line
                    x1={cx - r * 0.45}
                    y1={cy - r * 0.45}
                    x2={cx + r * 0.45}
                    y2={cy + r * 0.45}
                    stroke="#ef4444"
                    strokeWidth={4}
                    strokeLinecap="round"
                  />
                  <line
                    x1={cx + r * 0.45}
                    y1={cy - r * 0.45}
                    x2={cx - r * 0.45}
                    y2={cy + r * 0.45}
                    stroke="#ef4444"
                    strokeWidth={4}
                    strokeLinecap="round"
                  />
                </>
              )}

              {sel && !isRemoved && sel.role === 'start' && !sel.step_order && (
                <text
                  x={cx}
                  y={cy - r - 6}
                  textAnchor="middle"
                  fill="#22c55e"
                  fontSize="18"
                  fontWeight="800"
                  stroke="#020617"
                  strokeWidth="4"
                  paintOrder="stroke"
                >
                  S
                </text>
              )}

              {sel && !isRemoved && sel.role === 'top' && !sel.step_order && (
                <text
                  x={cx}
                  y={cy - r - 6}
                  textAnchor="middle"
                  fill="#ec4899"
                  fontSize="18"
                  fontWeight="800"
                  stroke="#020617"
                  strokeWidth="4"
                  paintOrder="stroke"
                >
                  TOP
                </text>
              )}

              {sel?.step_order && (
                <g>
                  <circle
                    cx={cx + r * 0.65}
                    cy={cy - r * 0.65}
                    r={14}
                    fill="#0f172a"
                    stroke={ROLE_COLORS[sel.role]}
                    strokeWidth={3}
                  />
                  <text
                    x={cx + r * 0.65}
                    y={cy - r * 0.65 + 5}
                    textAnchor="middle"
                    fill="#f8fafc"
                    fontSize="15"
                    fontWeight="800"
                  >
                    {sel.step_order}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
