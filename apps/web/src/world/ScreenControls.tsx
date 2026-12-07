import { useEffect, useRef } from 'react';
import { type EventFile, formatBytes, type ScreenId, type ScreenView, stripExt } from './screens';

/**
 * The controls you get when you stand at a screen: the podium on stage, or a
 * pod's screen beside its whiteboard. A slim bar shows what's up with
 * previous/next; "Slides" opens the event's library to put a pre-loaded deck
 * (or a new upload) up, jump to any slide, or take it down. Big touch targets,
 * so it works on a phone too.
 */
export function ScreenControls(props: {
  screen: ScreenId;
  /** What to call it: "Big screen", "Pod A screen". */
  label: string;
  view: ScreenView | null;
  /** May we change this screen? (Presenters on stage, anyone in a pod.) */
  canControl: boolean;
  files: EventFile[];
  canUpload: boolean;
  busy: string | null;
  open: boolean;
  setOpen: (open: boolean) => void;
  accept: string;
  /** Solo demo: files stay on this computer. */
  solo?: boolean;
  debriefHref?: string;
  onShow: (file: EventFile) => void;
  onGo: (index: number) => void;
  onClear: () => void;
  onUpload: (file: File) => void;
}) {
  const { view, open, screen } = props;
  const inputRef = useRef<HTMLInputElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const label = props.label;
  const showing = view && !view.loading && view.count > 0 ? view : null;
  const showable = props.files.filter((f) => f.showable);
  const others = props.files.filter((f) => !f.showable);

  // Keep the current slide's chip in view in the jump strip.
  useEffect(() => {
    const el = stripRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    el?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [showing?.index, open]);

  const upload = () => inputRef.current?.click();

  return (
    <div className={`screen-controls ${open ? 'open' : ''}`} role="group" aria-label={`${label} controls`} onMouseDown={(e) => e.stopPropagation()}>
      {open && (
        <div className="screen-library">
          <div className="row spread">
            <strong>{label}</strong>
            <button className="btn btn-sm" onClick={() => props.setOpen(false)} aria-label="Close the slide library">✕</button>
          </div>
          {showing && showing.count > 1 && (
            <div className="slide-strip" ref={stripRef} aria-label="Jump to a slide">
              {Array.from({ length: showing.count }, (_, i) => (
                <button key={i} className={`slide-chip ${i === showing.index ? 'current' : ''}`} aria-current={i === showing.index} onClick={() => props.onGo(i)} disabled={!props.canControl}>
                  {i + 1}
                </button>
              ))}
            </div>
          )}
          <div className="screen-files">
            {showable.length === 0 && <p className="small muted" style={{ margin: 0 }}>{props.solo ? 'Open a PDF, PowerPoint or picture from this computer.' : 'No slides yet. Upload a deck here, or pre-load it from the event page before the doors open.'}</p>}
            {showable.map((f) => {
              const current = view?.fileId === f.id;
              return (
                <div key={f.id} className={`screen-file ${current ? 'current' : ''}`}>
                  <span className="screen-file-icon" aria-hidden>{f.kind === 'image' ? '🖼️' : f.kind === 'whiteboard' ? '🖊️' : '📑'}</span>
                  <div className="screen-file-name">
                    <strong title={f.name}>{stripExt(f.name)}</strong>
                    <span className="small muted">{f.uploaderName}{f.bytes ? ` · ${formatBytes(f.bytes)}` : ''}</span>
                  </div>
                  {current ? (
                    <span className="badge">On screen</span>
                  ) : (
                    <button className="btn btn-sm btn-primary" disabled={!props.canControl || Boolean(props.busy)} onClick={() => props.onShow(f)}>Show</button>
                  )}
                </div>
              );
            })}
            {others.length > 0 && <p className="small muted" style={{ margin: 0 }}>{others.length} other {others.length === 1 ? 'file' : 'files'} in the debrief pack can’t go on a screen.</p>}
          </div>
          <div className="row">
            {(props.canUpload || props.solo) && (
              <button className="btn btn-sm" onClick={upload} disabled={Boolean(props.busy)}>⬆️ {props.solo ? 'Open a file' : 'Upload slides or a file'}</button>
            )}
            {showing && props.canControl && <button className="btn btn-sm" onClick={props.onClear}>Take down</button>}
            <span style={{ flex: 1 }} />
            {props.debriefHref && <a className="small" href={props.debriefHref} target="_blank" rel="noreferrer">Debrief pack</a>}
          </div>
          {!props.solo && <p className="small muted" style={{ margin: 0 }}>Everything shared here stays with the event and goes in its debrief pack for delegates.</p>}
          <input ref={inputRef} type="file" accept={props.accept} hidden onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) props.onUpload(f);
          }} />
        </div>
      )}
      <div className="screen-bar">
        <span className="screen-bar-icon" aria-hidden>{screen === 'main' ? '🎤' : '📺'}</span>
        <div className="screen-bar-info">
          {props.busy ? (
            <span className="small">{props.busy}</span>
          ) : view?.loading ? (
            <span className="small">Loading slides…</span>
          ) : showing ? (
            <>
              <strong title={showing.name}>{showing.name}</strong>
              <span className="small">{showing.count > 1 ? `Slide ${showing.index + 1} of ${showing.count}` : 'On screen'}{showing.by ? ` · ${showing.by}` : ''}</span>
            </>
          ) : (
            <>
              <strong>{label}</strong>
              <span className="small">{props.canControl ? 'Nothing up yet' : screen === 'main' ? 'Only presenters can use the podium' : 'Nothing up yet'}</span>
            </>
          )}
        </div>
        {showing && showing.count > 1 && (
          <>
            {/* The keys work while you're looking around (mouse-look), so presenters never need to free the mouse. Most clickers send them too. */}
            <div className="screen-nav-wrap">
              <button className="btn screen-nav" onClick={() => props.onGo(showing.index - 1)} disabled={!props.canControl || showing.index === 0} title="Previous slide (Page Up)" aria-label="Previous slide">◀</button>
              <span className="key-hint" aria-hidden>Page Up</span>
            </div>
            <div className="screen-nav-wrap">
              <button className="btn btn-primary screen-nav" onClick={() => props.onGo(showing.index + 1)} disabled={!props.canControl || showing.index >= showing.count - 1} title="Next slide (Page Down)" aria-label="Next slide">▶</button>
              <span className="key-hint" aria-hidden>Page Down</span>
            </div>
          </>
        )}
        <button className={`btn ${open ? 'on' : ''}`} onClick={() => props.setOpen(!open)} title="Slide library (L)">📑 Slides</button>
      </div>
    </div>
  );
}
