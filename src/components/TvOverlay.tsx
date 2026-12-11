import { useState } from 'react';
import { ScreenId, ScreenScreenInfo } from '../gl/tvFinale';

interface TvOverlayProps {
  visible: boolean;
  screenInfos: ScreenScreenInfo[];
  onCyclePoster: (id: ScreenId) => void;
  onHoverScreen: (id: ScreenId | null) => void;
}

export function TvOverlay({
  visible,
  screenInfos,
  onCyclePoster,
  onHoverScreen,
}: TvOverlayProps) {
  const [hoveredId, setHoveredId] = useState<ScreenId | null>(null);

  if (!visible) return null;

  const secondaryScreens = screenInfos.filter((s) => !s.isHero && s.visible);
  const hoveredInfo = secondaryScreens.find((s) => s.id === hoveredId && s.poster);

  return (
    <div className="tv-overlay">
      {secondaryScreens.map((info) => (
        <button
          key={info.id}
          type="button"
          className="tv-screen-hitbox"
          style={{
            left: `${info.left}px`,
            top: `${info.top}px`,
            width: `${info.width}px`,
            height: `${info.height}px`,
          }}
          aria-label={`Cycle movie poster on monitor (${info.poster?.title ?? 'Now Playing'})`}
          onMouseEnter={() => {
            setHoveredId(info.id);
            onHoverScreen(info.id);
          }}
          onMouseLeave={() => {
            setHoveredId((cur) => (cur === info.id ? null : cur));
            onHoverScreen(null);
          }}
          onClick={() => onCyclePoster(info.id)}
        />
      ))}

      {hoveredInfo?.poster && (
        <div className="tv-control-dock">
          <div className="tv-poster-pill">
            <span className="tv-pill-badge">{hoveredInfo.poster.platform}</span>
            <strong>{hoveredInfo.poster.title}</strong>
            <span className="tv-pill-meta">
              {hoveredInfo.poster.year} · {hoveredInfo.poster.rating} · Click CRT for next poster
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
