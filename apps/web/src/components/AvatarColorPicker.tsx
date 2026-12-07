import { useState } from 'react';
import { normaliseLinkedIn } from '../linkedin';
import { AVATAR_COLORS, type AvatarLook, CASINGS, cleanLook, DEFAULT_LOOK, PROPS } from '../world/avatar';

const KEY = 'mingle.avatarColor';

export function savedAvatarColor(): string {
  try {
    const c = localStorage.getItem(KEY);
    if (c && AVATAR_COLORS.includes(c)) return c;
  } catch {
    /* storage can be blocked */
  }
  return AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)]!;
}

export function saveColor(c: string) {
  try {
    localStorage.setItem(KEY, c);
  } catch {
    /* ignore */
  }
}

/** True if this browser has a profile saved from before (to move onto an account). */
export function hasLocalProfile(): boolean {
  try {
    return localStorage.getItem(PROFILE_KEY) !== null || localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

/** Pick the colour of your avatar's hoodie. */
export function AvatarColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="color-picker" role="radiogroup" aria-label="Avatar colour">
      <span className="small muted">Hoodie colour</span>
      <div className="row" style={{ gap: '0.4rem' }}>
        {AVATAR_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c === value}
            aria-label={c}
            className={`swatch ${c === value ? 'selected' : ''}`}
            style={{ background: c }}
            onClick={() => {
              onChange(c);
              saveColor(c);
            }}
          />
        ))}
      </div>
    </div>
  );
}

const PROFILE_KEY = 'mingle.profile';

export interface ProfileInput {
  tag: string;
  contact: string;
  /** "Here to…": what you want out of the event. Drives matchmaking. */
  goal: string;
  /** Optional, shown on your card. */
  pronouns: string;
  /** Optional LinkedIn profile, as typed. Only shared on a card you hand over. */
  linkedin?: string;
  look: AvatarLook;
}

export function savedProfile(): ProfileInput {
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? '{}');
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    return { tag: str(p.tag), contact: str(p.contact), goal: str(p.goal), pronouns: str(p.pronouns), linkedin: str(p.linkedin), look: cleanLook(p.look) };
  } catch {
    return { tag: '', contact: '', goal: '', pronouns: '', linkedin: '', look: DEFAULT_LOOK };
  }
}

function persist(p: ProfileInput) {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

/** Your name tag ("Ask me about…" and "Here to…") and your business card. */
export function ProfileFields({ value, onChange }: { value: ProfileInput; onChange: (p: ProfileInput) => void }) {
  const set = (p: ProfileInput) => {
    onChange(p);
    saveProfile(p);
  };
  return (
    <>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <label style={{ flex: 1, minWidth: 180 }}>
          Ask me about… <span className="muted small">(on your name tag)</span>
          <input value={value.tag} maxLength={60} placeholder="e.g. climate tech, hiring, sourdough" onChange={(e) => set({ ...value, tag: e.target.value })} />
        </label>
        <label style={{ flex: 1, minWidth: 180 }}>
          Here to… <span className="muted small">(we'll suggest people to meet)</span>
          <input value={value.goal} maxLength={60} placeholder="e.g. find a designer, learn about funding" onChange={(e) => set({ ...value, goal: e.target.value })} />
        </label>
      </div>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <label style={{ flex: 3, minWidth: 200 }}>
          Business card <span className="muted small">(optional)</span>
          <input value={value.contact} maxLength={120} placeholder="Email, phone or website" onChange={(e) => set({ ...value, contact: e.target.value })} />
        </label>
        <label style={{ flex: 1, minWidth: 110 }}>
          Pronouns <span className="muted small">(optional)</span>
          <input value={value.pronouns ?? ''} maxLength={30} placeholder="e.g. she/her" onChange={(e) => set({ ...value, pronouns: e.target.value })} />
        </label>
      </div>
      <LinkedInField value={value.linkedin ?? ''} onChange={(linkedin) => set({ ...value, linkedin })} />
    </>
  );
}

/**
 * Optional LinkedIn profile. Checked as you go and tidied when you leave the
 * field, so a pasted share link with tracking junk becomes linkedin.com/in/you.
 */
function LinkedInField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  // A link saved earlier that no longer checks out is flagged straight away.
  const [touched, setTouched] = useState(() => value.trim() !== '');
  const url = normaliseLinkedIn(value);
  const bad = url === null && touched;
  return (
    <label className="linkedin-field">
      <span className="row" style={{ gap: '0.35rem' }}>
        <span className="li-mark" aria-hidden>in</span> LinkedIn <span className="muted small">(optional, only on cards you hand over)</span>
      </span>
      <input
        value={value}
        maxLength={300}
        inputMode="url"
        autoComplete="url"
        placeholder="linkedin.com/in/your-name"
        aria-invalid={bad || undefined}
        aria-describedby="linkedin-help"
        className={bad ? 'input-bad' : undefined}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => {
          setTouched(true);
          if (url && url !== value) onChange(url);
        }}
      />
      <span id="linkedin-help" className={`small ${bad ? 'field-error' : 'muted'}`}>
        {bad
          ? 'That isn’t a LinkedIn profile link. Open your profile on LinkedIn and copy the address, or type the part after linkedin.com/in/.'
          : 'People you give your card to get a one-tap “Connect on LinkedIn” button.'}
      </span>
    </label>
  );
}

/** Save a profile change (the pre-join screen calls this as you tweak your look). */
export function saveProfile(p: ProfileInput) {
  persist(p);
}

/** How your avatar looks: body, telly and a conversation-starter prop. */
export function LookFields({ value, onChange }: { value: AvatarLook; onChange: (look: AvatarLook) => void }) {
  const setLook = (look: Partial<AvatarLook>) => onChange({ ...value, ...look });
  return (
    <div className="avatar-style">
      <label className="small">
        Height
        <input type="range" min={0.9} max={1.1} step={0.02} value={value.height} onChange={(e) => setLook({ height: Number(e.target.value) })} />
      </label>
      <label className="small">
        Build
        <input type="range" min={0.8} max={1.2} step={0.02} value={value.build} onChange={(e) => setLook({ build: Number(e.target.value) })} />
      </label>
      <label className="small">
        Telly
        <select value={value.tv} onChange={(e) => setLook({ tv: e.target.value as AvatarLook['tv'] })}>
          <option value="crt">Retro CRT</option>
          <option value="flat">Slim flat screen</option>
        </select>
      </label>
      <label className="small">
        Casing
        <select value={value.casing} onChange={(e) => setLook({ casing: e.target.value as AvatarLook['casing'] })}>
          {CASINGS.map((c) => (
            <option key={c.id} value={c.id}>{c.label}</option>
          ))}
        </select>
      </label>
      <label className="small" style={{ gridColumn: '1 / -1' }}>
        Conversation starter
        <select value={value.prop} onChange={(e) => setLook({ prop: e.target.value as AvatarLook['prop'] })}>
          {PROPS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
      </label>
    </div>
  );
}
