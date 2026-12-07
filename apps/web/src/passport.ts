import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { normaliseLinkedIn } from './linkedin';
import { hasLocalProfile, type ProfileInput, saveColor, saveProfile, savedAvatarColor, savedProfile } from './components/AvatarColorPicker';
import { useSession } from './session';
import { AVATAR_COLORS, cleanLook } from './world/avatar';

export interface ServerPassport {
  color: string | null;
  look: Record<string, unknown> | null;
  tag: string;
  goal: string;
  contact: string;
  pronouns: string;
  linkedin?: string;
}

const toServer = (color: string, p: ProfileInput) => {
  // A half-typed or wrong LinkedIn link stays in this browser until it checks out; the server keeps the last good one.
  const linkedin = normaliseLinkedIn(p.linkedin ?? '');
  return { color, look: p.look, tag: p.tag, goal: p.goal, contact: p.contact, pronouns: p.pronouns ?? '', ...(linkedin === null ? {} : { linkedin }) };
};

/**
 * Your Mingle Passport: avatar colour and look, name tag and card. Kept in this
 * browser for guests; for signed-in people it lives on the account, so you
 * look the same on every computer. The first time you sign in, whatever this
 * browser had is moved up to the account.
 */
export function usePassport() {
  const { me } = useSession();
  const [color, setColorState] = useState(savedAvatarColor);
  const [profile, setProfileState] = useState(savedProfile);
  const [status, setStatus] = useState<'local' | 'loading' | 'synced' | 'saving' | 'error'>('local');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef({ color, profile });
  latest.current = { color, profile };
  const userId = me?.user.id;

  useEffect(() => {
    if (!userId) {
      setStatus('local');
      return;
    }
    let live = true;
    setStatus('loading');
    api<{ passport: ServerPassport | null }>('/passport')
      .then(async ({ passport }) => {
        if (!live) return;
        if (!passport) {
          // First sign-in on this account: bring this browser's look along.
          if (hasLocalProfile()) await api('/passport', { method: 'PUT', body: toServer(latest.current.color, latest.current.profile) });
          if (live) setStatus('synced');
          return;
        }
        const p: ProfileInput = { tag: passport.tag, goal: passport.goal, contact: passport.contact, pronouns: passport.pronouns, linkedin: passport.linkedin ?? '', look: cleanLook(passport.look ?? undefined) };
        const c = passport.color && AVATAR_COLORS.includes(passport.color) ? passport.color : latest.current.color;
        setProfileState(p);
        setColorState(c);
        saveProfile(p);
        saveColor(c);
        setStatus('synced');
      })
      .catch(() => live && setStatus('error'));
    return () => {
      live = false;
    };
  }, [userId]);

  const push = useCallback(() => {
    if (!userId) return;
    clearTimeout(timer.current);
    setStatus('saving');
    timer.current = setTimeout(() => {
      api('/passport', { method: 'PUT', body: toServer(latest.current.color, latest.current.profile) })
        .then(() => setStatus('synced'))
        .catch(() => setStatus('error'));
    }, 700);
  }, [userId]);

  const setProfile = useCallback(
    (p: ProfileInput) => {
      setProfileState(p);
      latest.current.profile = p;
      saveProfile(p);
      push();
    },
    [push],
  );
  const setColor = useCallback(
    (c: string) => {
      setColorState(c);
      latest.current.color = c;
      saveColor(c);
      push();
    },
    [push],
  );
  return { color, setColor, profile, setProfile, status, signedIn: Boolean(userId) };
}
