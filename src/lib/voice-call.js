export const CALL_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export function supportsEncodedAudioE2EE() {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.crypto?.subtle) &&
    typeof RTCRtpSender !== 'undefined' &&
    typeof RTCRtpSender.prototype.createEncodedStreams === 'function' &&
    typeof RTCRtpReceiver !== 'undefined' &&
    typeof RTCRtpReceiver.prototype.createEncodedStreams === 'function'
  );
}

export async function generateCallE2eeKeyPair() {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  const pair = await window.crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey']
  );
  const publicJwk = await window.crypto.subtle.exportKey('jwk', pair.publicKey);
  return { privateKey: pair.privateKey, publicJwk };
}

export async function deriveCallAesKey(privateKey, peerPublicJwk) {
  if (!privateKey || !peerPublicJwk || !window.crypto?.subtle) return null;
  const peerKey = await window.crypto.subtle.importKey(
    'jwk',
    peerPublicJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  return window.crypto.subtle.deriveKey(
    { name: 'ECDH', public: peerKey },
    privateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

const FRAME_MAGIC = 0x53; // 'S' marker for encrypted frame

export function attachSenderE2EE(sender, getAesKey) {
  if (!sender || typeof sender.createEncodedStreams !== 'function') return;
  try {
    const { readable, writable } = sender.createEncodedStreams();
    const transform = new TransformStream({
      async transform(encodedFrame, controller) {
        const key = getAesKey();
        if (!key) {
          controller.enqueue(encodedFrame);
          return;
        }
        try {
          const iv = window.crypto.getRandomValues(new Uint8Array(12));
          const encrypted = await window.crypto.subtle.encrypt(
            { name: 'AES-GCM', iv },
            key,
            encodedFrame.data
          );
          const encBytes = new Uint8Array(encrypted);
          const out = new Uint8Array(1 + 12 + encBytes.byteLength);
          out[0] = FRAME_MAGIC;
          out.set(iv, 1);
          out.set(encBytes, 13);
          encodedFrame.data = out.buffer;
          controller.enqueue(encodedFrame);
        } catch {
          // Drop frame if encryption fails
        }
      },
    });
    readable.pipeThrough(transform).pipeTo(writable).catch(() => {});
  } catch {
    // Ignore if browser restricts encoded streams
  }
}

export function attachReceiverE2EE(receiver, getAesKey) {
  if (!receiver || typeof receiver.createEncodedStreams !== 'function') return;
  try {
    const { readable, writable } = receiver.createEncodedStreams();
    const transform = new TransformStream({
      async transform(encodedFrame, controller) {
        const key = getAesKey();
        const bytes = new Uint8Array(encodedFrame.data);
        if (!key || bytes.byteLength <= 13 || bytes[0] !== FRAME_MAGIC) {
          if (!key) controller.enqueue(encodedFrame);
          return;
        }
        try {
          const iv = bytes.slice(1, 13);
          const cipher = bytes.slice(13);
          const plain = await window.crypto.subtle.decrypt(
            { name: 'AES-GCM', iv },
            key,
            cipher
          );
          encodedFrame.data = plain;
          controller.enqueue(encodedFrame);
        } catch {
          // Drop tampered or undecryptable frame
        }
      },
    });
    readable.pipeThrough(transform).pipeTo(writable).catch(() => {});
  } catch {
    // Ignore if browser restricts encoded streams
  }
}

export function formatCallDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
