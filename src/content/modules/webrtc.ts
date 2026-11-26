/**
 * WebRTC ICE Candidate Sanitization Module
 *
 * Complements background `webRTCIPHandlingPolicy = "default_public_interface_only"`
 * by stripping local/private IPv4, link-local, and mDNS `.local` addresses from
 * SDP offers/answers and RTCIceCandidate events.
 * In Strict mode, also randomizes candidate port numbers deterministically.
 */
import type { FarbleContext } from '../context';
import { hookMethod, hookGetter } from '../../shared/hooks';

const PRIVATE_IP_RE = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3}|[0-9a-fA-F-]+\.local)\b/g;

export function initWebRTC(ctx: FarbleContext, targetWin: any = globalThis): void {
  const PeerProto = targetWin.RTCPeerConnection?.prototype;
  if (!PeerProto) return;

  function sanitizeCandidateString(candidateStr: string): string {
    let out = candidateStr.replace(PRIVATE_IP_RE, '0.0.0.0');
    if (ctx.getLevel() === 'strict') {
      const prng = ctx.getPrng('webrtc');
      if (prng) {
        const fakePort = prng.subSeed('port').nextInt(10000, 60000);
        // Candidate format: candidate:<foundation> <component> <proto> <prio> <ip> <port> typ ...
        out = out.replace(
          /^(candidate:\S+\s+\d+\s+\S+\s+\d+\s+\S+\s+)(\d+)/,
          `$1${fakePort}`
        );
      }
    }
    return out;
  }

  function sanitizeSdp(sdp: string): string {
    return sdp
      .split('\r\n')
      .map((line) => {
        if (line.startsWith('a=candidate:') || line.startsWith('c=IN ') || line.startsWith('o=')) {
          return line.replace(PRIVATE_IP_RE, '0.0.0.0');
        }
        return line;
      })
      .join('\r\n');
  }

  function wrapIceEvent(event: RTCPeerConnectionIceEvent): RTCPeerConnectionIceEvent {
    if (!event?.candidate?.candidate) return event;
    const cleanedStr = sanitizeCandidateString(event.candidate.candidate);
    if (cleanedStr === event.candidate.candidate) return event;

    ctx.stats.increment('webrtc', 'icecandidate');
    const candidateProxy = new Proxy(event.candidate, {
      get(target, prop, receiver) {
        if (prop === 'candidate') return cleanedStr;
        if (prop === 'address') return '0.0.0.0';
        return Reflect.get(target, prop, receiver);
      },
    });
    return new Proxy(event, {
      get(target, prop, receiver) {
        if (prop === 'candidate') return candidateProxy;
        return Reflect.get(target, prop, receiver);
      },
    });
  }

  for (const method of ['createOffer', 'createAnswer'] as const) {
    if (typeof PeerProto[method] === 'function') {
      hookMethod(PeerProto, method, async (orig, thisArg, args) => {
        const desc: RTCSessionDescriptionInit = await orig.apply(thisArg, args);
        if (!ctx.isEnabled('webrtc') || !desc?.sdp) return desc;
        ctx.stats.increment('webrtc', method);
        return {
          ...desc,
          sdp: sanitizeSdp(desc.sdp),
        };
      });
    }
  }

  if (typeof PeerProto.addEventListener === 'function') {
    hookMethod(PeerProto, 'addEventListener', (orig, thisArg, args) => {
      const [type, listener, options] = args;
      if (type === 'icecandidate' && typeof listener === 'function') {
        const wrapped = function (this: any, event: RTCPeerConnectionIceEvent) {
          const ev = ctx.isEnabled('webrtc') ? wrapIceEvent(event) : event;
          return listener.call(this, ev);
        };
        return orig.call(thisArg, type, wrapped, options);
      }
      return orig.apply(thisArg, args);
    });
  }

  const onIceDesc = Object.getOwnPropertyDescriptor(PeerProto, 'onicecandidate');
  if (onIceDesc?.set) {
    const origSet = onIceDesc.set;
    Object.defineProperty(PeerProto, 'onicecandidate', {
      get: onIceDesc.get,
      set(this: any, handler: ((ev: RTCPeerConnectionIceEvent) => any) | null) {
        if (typeof handler !== 'function') {
          return origSet.call(this, handler);
        }
        return origSet.call(this, function (this: any, event: RTCPeerConnectionIceEvent) {
          const ev = ctx.isEnabled('webrtc') ? wrapIceEvent(event) : event;
          return handler.call(this, ev);
        });
      },
      configurable: true,
      enumerable: onIceDesc.enumerable ?? true,
    });
  }

  // Also sanitize localDescription getter
  hookGetter(PeerProto, 'localDescription', (orig, thisArg) => {
    const desc = orig ? orig.call(thisArg) : null;
    if (!desc || !ctx.isEnabled('webrtc') || !desc.sdp) return desc;
    const cleaned = sanitizeSdp(desc.sdp);
    return new Proxy(desc, {
      get(target, prop, receiver) {
        if (prop === 'sdp') return cleaned;
        return Reflect.get(target, prop, receiver);
      },
    });
  });
}
