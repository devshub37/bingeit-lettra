import { useEffect, useRef, useState } from 'react';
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
  const [tappedId, setTappedId] = useState<ScreenId | null>(null);
  const tapTimerRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    };
  }, []);

  if (!visible) return null;

  const secondaryScreens = screenInfos.filter((s) => !s.isHero && s.visible);
  const activeId = hoveredId ?? tappedId;
  const activeInfo = secondaryScreens.find((s) => s.id === activeId && s.poster);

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
            width: `${Math.max(info.width, 28)}px`,
            height: `${Math.max(info.height, 28)}px`,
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
          onClick={() => {
            onCyclePoster(info.id);
            setTappedId(info.id);
            if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
            tapTimerRef.current = window.setTimeout(() => setTappedId(null), 2400);
          }}
        />
      ))}

      {activeInfo?.poster && (
        <div className="tv-control-dock">
          <div className="tv-poster-pill">
            <span className="tv-pill-badge">{activeInfo.poster.platform}</span>
            <strong>{activeInfo.poster.title}</strong>
            <span className="tv-pill-meta">
              {activeInfo.poster.year} · {activeInfo.poster.rating} · Tap CRT for next
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
