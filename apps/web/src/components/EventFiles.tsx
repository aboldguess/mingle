import { useEffect, useRef, useState } from 'react';
import { type EventFile, EventFilesApi, type FileList, formatBytes } from '../world/screens';

/**
 * On an event's page: the event team pre-loads slides before the doors open,
 * and afterwards delegates (people who attended or registered) download the
 * debrief pack: every deck, file and saved whiteboard shared at the event.
 * Hidden entirely for anyone who can't see it.
 */
export function EventFiles(props: { code: string; status: string; signedIn: boolean }) {
  const api = useRef(new EventFilesApi(props.code)).current;
  const [list, setList] = useState<FileList | null>(null);
  const [denied, setDenied] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = () =>
    api
      .list()
      .then((l) => {
        setList(l);
        setDenied(null);
      })
      .catch((e) => setDenied((e as Error).message));

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.code, props.signedIn]);

  // Arriving from the venue's "Debrief pack" link.
  useEffect(() => {
    if (list && window.location.hash === '#debrief') document.getElementById('debrief')?.scrollIntoView({ behavior: 'smooth' });
  }, [list]);

  if (!list) {
    // Only nudge people who might have access once they sign in, and only after the event.
    if (denied && props.status === 'ended' && !props.signedIn) {
      return (
        <section className="card stack event-files" id="debrief">
          <h2 style={{ margin: 0 }}>Debrief pack</h2>
          <p className="muted small" style={{ margin: 0 }}>Registered for this event? Sign in with the email you registered with to download the slides and files shared on the day.</p>
        </section>
      );
    }
    return null;
  }

  const upload = async (files: globalThis.FileList | null) => {
    if (!files || files.length === 0) return;
    setMessage(null);
    for (const f of Array.from(files)) {
      setBusy(`Uploading ${f.name}…`);
      try {
        const r = await api.upload(f, f.name);
        setMessage(r.warning ? { text: r.warning, error: true } : { text: `${r.file.name} is ready for the screens and in the debrief pack.` });
      } catch (e) {
        setMessage({ text: `${f.name}: ${(e as Error).message}`, error: true });
      }
    }
    setBusy(null);
    await load();
  };

  const toggle = async (f: EventFile) => {
    try {
      await api.update(f.id, { inDebrief: !f.inDebrief });
      await load();
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    }
  };

  const remove = async (f: EventFile) => {
    if (!window.confirm(`Delete ${f.name}? It comes off any screen and out of the debrief pack.`)) return;
    try {
      await api.remove(f.id);
      await load();
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    }
  };

  const { files, canUpload, canManage, debrief, usage } = list;
  const inPack = files.filter((f) => f.inDebrief);
  const visible = canManage || canUpload ? files : inPack;

  return (
    <section className="card stack event-files" id="debrief">
      <div className="row spread" style={{ alignItems: 'baseline' }}>
        <h2 style={{ margin: 0 }}>{canUpload && props.status !== 'ended' ? 'Slides and files' : 'Debrief pack'}</h2>
        {debrief.canDownload && debrief.count > 0 && (
          <a className="btn btn-sm btn-primary" href={debrief.zipUrl} download>
            Download all ({debrief.count})
          </a>
        )}
      </div>
      {canUpload && (
        <p className="muted small" style={{ margin: 0 }}>
          Pre-load your deck here before the doors open: at the podium (or in a pod) it’s one click to put it on the screen, and slides stay up until someone changes them. Everything shared also goes in the debrief pack that delegates can download afterwards.
        </p>
      )}
      {!canUpload && <p className="muted small" style={{ margin: 0 }}>Slides, files and whiteboards shared at this event.</p>}
      {canManage && !debrief.enabled && (
        <p className="small muted locked-tool" style={{ margin: 0 }}>
          🔒 Delegates can’t download these afterwards on the Free plan. The debrief pack comes with Host and Pro, or as a one-off £9 unlock for this event from its event unlocks.
        </p>
      )}
      {message && <div className={message.error ? 'error' : 'notice'}>{message.text}</div>}
      {visible.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>Nothing shared yet.</p>
      ) : (
        <ul className="file-list">
          {visible.map((f) => (
            <li key={f.id} className={f.inDebrief ? '' : 'file-hidden'}>
              <span aria-hidden>{f.kind === 'image' ? '🖼️' : f.kind === 'whiteboard' ? '🖊️' : f.kind === 'slides' ? '📑' : '📄'}</span>
              <div className="file-name">
                <a href={f.downloadUrl} download>{f.name}</a>
                <span className="small muted">
                  {formatBytes(f.bytes)} · {f.uploaderName}
                  {!f.showable && f.kind === 'slides' ? ' · can’t go on a screen (export as PDF)' : ''}
                  {!f.inDebrief ? ' · hidden from the debrief pack' : ''}
                </span>
              </div>
              {canManage && (
                <button className="btn btn-sm" onClick={() => void toggle(f)} title={f.inDebrief ? 'Hide from the debrief pack' : 'Put back in the debrief pack'}>
                  {f.inDebrief ? 'Hide' : 'Show'}
                </button>
              )}
              {f.canDelete && <button className="btn btn-sm" onClick={() => void remove(f)} aria-label={`Delete ${f.name}`}>Delete</button>}
            </li>
          ))}
        </ul>
      )}
      {canUpload && (
        <div className="row">
          <button className="btn btn-sm" onClick={() => inputRef.current?.click()} disabled={Boolean(busy)}>{busy ?? '⬆️ Upload slides or files'}</button>
          <span className="small muted">
            PDF, PowerPoint, Word, Excel, images · up to {formatBytes(list.maxFileBytes)} each · {formatBytes(usage.bytes)} of {formatBytes(usage.maxBytes)} used
          </span>
          <input ref={inputRef} type="file" multiple accept={list.accept} hidden onChange={(e) => {
            const fl = e.target.files;
            void upload(fl).then(() => (e.target.value = ''));
          }} />
        </div>
      )}
    </section>
  );
}
