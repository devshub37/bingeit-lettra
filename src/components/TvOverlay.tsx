import { useRef, useState } from 'react';
import { ScreenId, ScreenScreenInfo } from '../gl/tvFinale';

interface TvOverlayProps {
  visible: boolean;
  screenInfos: ScreenScreenInfo[];
  terminalFocused: boolean;
  onFocusTerminal: (focused: boolean) => void;
  onTypeChar: (ch: string) => void;
  onBackspace: () => void;
  onSubmitCommand: () => void;
  onRunQuickCommand: (cmd: string) => void;
  onCyclePoster: (id: ScreenId) => void;
  onHoverScreen: (id: ScreenId | null) => void;
}

export function TvOverlay({
  visible,
  screenInfos,
  terminalFocused,
  onFocusTerminal,
  onTypeChar,
  onBackspace,
  onSubmitCommand,
  onRunQuickCommand,
  onCyclePoster,
  onHoverScreen,
}: TvOverlayProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [hoveredId, setHoveredId] = useState<ScreenId | null>(null);

  if (!visible) return null;

  const hoveredInfo = screenInfos.find((s) => s.id === hoveredId && !s.isHero && s.poster);

  function activateTerminalInput() {
    onFocusTerminal(true);
    inputRef.current?.focus();
  }

  return (
    <div className="tv-overlay">
      {/* Hidden input keeps mobile virtual keyboards & desktop typing wired directly into CRT */}
      <input
        ref={inputRef}
        type="text"
        className="tv-hidden-input"
        aria-label="Type on the bingeIT main CRT terminal"
        value=""
        onChange={(e) => {
          const val = e.target.value;
          for (const ch of val) {
            if (/^[\x20-\x7E]$/.test(ch)) onTypeChar(ch);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Backspace') {
            e.preventDefault();
            onBackspace();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            onSubmitCommand();
          }
        }}
        onBlur={() => onFocusTerminal(false)}
      />

      {/* Interactive screen hitzones anchored to projected 3D monitor corners */}
      {screenInfos.map((info) => {
        if (!info.visible) return null;
        return (
          <button
            key={info.id}
            type="button"
            className={`tv-screen-hitbox${info.isHero ? ' is-hero' : ''}`}
            style={{
              left: `${info.left}px`,
              top: `${info.top}px`,
              width: `${info.width}px`,
              height: `${info.height}px`,
            }}
            aria-label={
              info.isHero
                ? 'Focus bingeIT main CRT terminal to type'
                : `Cycle movie poster on monitor (${info.poster?.title ?? 'Now Playing'})`
            }
            onMouseEnter={() => {
              setHoveredId(info.id);
              onHoverScreen(info.id);
            }}
            onMouseLeave={() => {
              setHoveredId((cur) => (cur === info.id ? null : cur));
              onHoverScreen(null);
            }}
            onClick={() => {
              if (info.isHero) activateTerminalInput();
              else onCyclePoster(info.id);
            }}
          />
        );
      })}

      {/* Floating bottom CRT status & quick-command dock */}
      <div className="tv-control-dock">
        {hoveredInfo?.poster ? (
          <div className="tv-poster-pill">
            <span className="tv-pill-badge">{hoveredInfo.poster.platform}</span>
            <strong>{hoveredInfo.poster.title}</strong>
            <span className="tv-pill-meta">
              {hoveredInfo.poster.year} · {hoveredInfo.poster.rating} · Click CRT for next poster
            </span>
          </div>
        ) : (
          <div className="tv-dock-bar">
            <button
              type="button"
              className={`tv-cmd-chip is-primary${terminalFocused ? ' is-focused' : ''}`}
              onClick={activateTerminalInput}
            >
              <span>{terminalFocused ? 'Typing on Main CRT…' : 'Type on Main CRT'}</span>
            </button>
            <button type="button" className="tv-cmd-chip" onClick={() => onRunQuickCommand('platforms')}>
              platforms
            </button>
            <button type="button" className="tv-cmd-chip" onClick={() => onRunQuickCommand('pass')}>
              15-day pass
            </button>
            <button type="button" className="tv-cmd-chip" onClick={() => onRunQuickCommand('posters')}>
              next posters
            </button>
            <button type="button" className="tv-cmd-chip" onClick={() => onRunQuickCommand('degauss')}>
              degauss
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
