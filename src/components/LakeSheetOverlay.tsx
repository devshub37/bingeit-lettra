import { useEffect, useState } from 'react';
import { BINGEIT_LAKE_NOTE, NoteBlock, NoteSpan } from '../gl/config';

interface LakeSheetOverlayProps {
  visible: boolean;
  anchor: { x: number; y: number; scale: number; visible: boolean };
  editing: boolean;
  blocks: NoteBlock[];
  onToggleEdit: (editing: boolean) => void;
  onUpdateBlocks: (blocks: NoteBlock[]) => void;
}

export function LakeSheetOverlay({
  visible,
  anchor,
  editing,
  blocks,
  onToggleEdit,
  onUpdateBlocks,
}: LakeSheetOverlayProps) {
  const [draftTitle, setDraftTitle] = useState(blocks[0]?.text ?? '');
  const [draftBody, setDraftBody] = useState(
    blocks
      .slice(1)
      .map((b) => b.text)
      .join('\n\n'),
  );
  const [boldLead, setBoldLead] = useState(true);
  const [italicTagline, setItalicTagline] = useState(true);

  useEffect(() => {
    setDraftTitle(blocks[0]?.text ?? '');
    setDraftBody(
      blocks
        .slice(1)
        .map((b) => b.text)
        .join('\n\n'),
    );
  }, [blocks]);

  function applyChanges(title: string, body: string, nextBold: boolean, nextItalic: boolean) {
    const cleanTitle = title.trim() || 'About bingeIT';
    const paragraphs = body
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    const nextBlocks: NoteBlock[] = [
      {
        kind: 'heading',
        level: 1,
        text: cleanTitle,
        spans: [{ start: 0, end: cleanTitle.length, weight: nextBold ? 500 : 400 }],
      },
      ...paragraphs.map((p, idx): NoteBlock => {
        const spans: NoteSpan[] = [];
        if (idx === 0 && nextItalic) {
          spans.push({ start: 0, end: p.length, italic: true });
        } else if (idx > 0 && nextBold) {
          const splitAt = Math.min(p.length, 32);
          spans.push({ start: 0, end: splitAt, weight: 500 });
        }
        return { kind: 'paragraph', text: p, spans };
      }),
    ];
    onUpdateBlocks(nextBlocks);
  }

  function handleReset() {
    onUpdateBlocks(BINGEIT_LAKE_NOTE);
    setBoldLead(true);
    setItalicTagline(true);
  }

  if (!visible) return null;

  const pillLeft = anchor.visible ? Math.min(Math.max(anchor.x, 80), window.innerWidth - 120) : window.innerWidth * 0.5;
  const pillTop = anchor.visible ? Math.max(anchor.y - 38, 86) : 112;

  return (
    <div className="lake-sheet-overlay">
      {!editing ? (
        <button
          type="button"
          className="sheet-edit-pill"
          style={{
            left: `${pillLeft}px`,
            top: `${pillTop}px`,
          }}
          onClick={() => onToggleEdit(true)}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
          </svg>
          <span>Edit note on beach</span>
        </button>
      ) : (
        <div className="sheet-editor-card" role="dialog" aria-label="Edit floating lake note">
          <div className="sheet-editor-bar">
            <span className="sheet-editor-kicker">LIVE MSDF SHEET · BINGEIT NOTE</span>
            <div className="sheet-editor-tools">
              <button
                type="button"
                className={`tool-chip${boldLead ? ' is-on' : ''}`}
                title="Toggle Bold Emphasis"
                onClick={() => {
                  const n = !boldLead;
                  setBoldLead(n);
                  applyChanges(draftTitle, draftBody, n, italicTagline);
                }}
              >
                <strong>B</strong>
              </button>
              <button
                type="button"
                className={`tool-chip${italicTagline ? ' is-on' : ''}`}
                title="Toggle Italic Subtitle"
                onClick={() => {
                  const n = !italicTagline;
                  setItalicTagline(n);
                  applyChanges(draftTitle, draftBody, boldLead, n);
                }}
              >
                <em>I</em>
              </button>
              <button type="button" className="tool-chip" onClick={handleReset}>
                Reset
              </button>
              <button type="button" className="tool-chip is-done" onClick={() => onToggleEdit(false)}>
                Done
              </button>
            </div>
          </div>

          <input
            type="text"
            className="sheet-editor-title"
            value={draftTitle}
            maxLength={42}
            onChange={(e) => {
              setDraftTitle(e.target.value);
              applyChanges(e.target.value, draftBody, boldLead, italicTagline);
            }}
            aria-label="Lake note heading"
          />

          <textarea
            className="sheet-editor-body"
            rows={5}
            value={draftBody}
            onChange={(e) => {
              setDraftBody(e.target.value);
              applyChanges(draftTitle, e.target.value, boldLead, italicTagline);
            }}
            aria-label="Lake note description"
          />
          <p className="sheet-editor-hint">
            Changes re-render live directly on the floating water-soaked paper shader.
          </p>
        </div>
      )}
    </div>
  );
}
