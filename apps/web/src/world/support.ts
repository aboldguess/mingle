/**
 * Can this browser run the venue? WebGL draws it, WebRTC carries the video and
 * Web Audio places voices around you. Anything missing gets a friendly page
 * instead of a blank screen (and the server hears about it).
 */
export interface Support {
  ok: boolean;
  missing: string[];
  /** Things that work but less well, e.g. no camera access outside HTTPS. */
  warnings: string[];
}

export function checkSupport(win: Window = window): Support {
  const missing: string[] = [];
  const warnings: string[] = [];
  if (!probeWebGL(win)) missing.push('3D graphics (WebGL) are turned off or not supported');
  if (typeof (win as unknown as { RTCPeerConnection?: unknown }).RTCPeerConnection !== 'function') missing.push('Video calling (WebRTC) is not available');
  const w = win as unknown as { AudioContext?: unknown; webkitAudioContext?: unknown };
  if (typeof w.AudioContext !== 'function' && typeof w.webkitAudioContext !== 'function') missing.push('Web Audio is not available');
  if (!win.isSecureContext || !win.navigator.mediaDevices?.getUserMedia) warnings.push('Your camera and microphone can only be used over https:// (or on localhost).');
  return { ok: missing.length === 0, missing, warnings };
}

function probeWebGL(win: Window): boolean {
  try {
    const canvas = win.document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return false;
    // Hand the context straight back: browsers cap how many can be open.
    (gl.getExtension('WEBGL_lose_context') as { loseContext?: () => void } | null)?.loseContext?.();
    return true;
  } catch {
    return false;
  }
}
