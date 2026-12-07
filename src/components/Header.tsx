import { BrandMark, VolumeIcon } from './Icons';
import { BingeWord } from './BingeWord';

interface HeaderProps {
  activeChapter: 'pond' | 'note' | 'tv' | 'ending';
  muted: boolean;
  onJump: (targetId: string) => void;
  onToggleMute: () => void;
  onOpenPassModal: () => void;
}

export function Header({
  activeChapter,
  muted,
  onJump,
  onToggleMute,
  onOpenPassModal,
}: HeaderProps) {
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <a
          href="#interaction"
          className="brand"
          onClick={(e) => {
            e.preventDefault();
            onJump('interaction');
          }}
        >
          <span className="brand-mark-box">
            <BrandMark size={24} />
          </span>
          <span className="brand-word-shell">
            <BingeWord>bingeIT</BingeWord>
          </span>
          <span className="brand-live-pill">
            <span className="brand-live-dot" aria-hidden="true" />
            <span>DEC 1–15 FREE</span>
          </span>
        </a>

        <nav className="site-nav" aria-label="Experience chapters">
          <button
            type="button"
            className={`nav-link${activeChapter === 'pond' ? ' is-active' : ''}`}
            onClick={() => onJump('interaction')}
          >
            The Lake
          </button>
          <button
            type="button"
            className={`nav-link${activeChapter === 'note' ? ' is-active' : ''}`}
            onClick={() => onJump('rich-text')}
          >
            About bingeIT
          </button>
          <button
            type="button"
            className={`nav-link${activeChapter === 'tv' ? ' is-active' : ''}`}
            onClick={() => onJump('surfaces')}
          >
            TV Wall
          </button>
          <button
            type="button"
            className={`nav-link${activeChapter === 'ending' ? ' is-active' : ''}`}
            onClick={() => onJump('pricing')}
          >
            Launch Pass
          </button>
        </nav>

        <div className="site-header-actions">
          <button
            type="button"
            className="btn-sound-toggle"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute ambient sound' : 'Mute ambient sound'}
            title={muted ? 'Enable pond & CRT audio' : 'Mute audio'}
          >
            <VolumeIcon muted={muted} size={15} />
            <span className="sound-label">{muted ? 'Muted' : 'Audio On'}</span>
          </button>

          <button type="button" className="btn-bronze btn-header-cta" onClick={onOpenPassModal}>
            <span>Claim Free Pass</span>
          </button>
        </div>
      </div>
    </header>
  );
}
