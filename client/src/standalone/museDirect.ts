// Built-in Muse.ai direct mode (v0.8.9+, v0.9.0 native WS bridge) — no Muse
// space required. Since v0.9.0 the Noise WebSocket runs through the Android
// native OkHttp bridge (NativeWsBridge.kt) whenever available, so the real
// HTTP upgrade status/reason/body is reported instead of WebView's opaque
// "WebSocket 升级失败（无法取得 HTTP 状态）".
//
// When the user is logged in to muse.ai but cannot access a canvas space
// (`spaceAccess: false`, e.g. HTTP 403 on /s/<slug>/actions), the app still
// talks to the user's own Muse personal VM over the Hatch Noise gateway:
//
//   1. HTTPS bootstrap on muse.ai (cookies included via the native bridge
//      `museFetch` on Android / Electron so CORS never applies):
//        GET  /api/session                       (vm_id, when available)
//        POST /api/hatch/lease-vm  {vmType}      (fallback when no vm_id)
//        GET  /                                 (HTML scrape activeGatewayUrl)
//        POST /api/hatch/vm/wake   {vm_id, retry_count}
//        POST /api/auth/check                    (access_token, optional)
//        POST /api/hatch/token     {vmAddress, vmName} -> { token }
//        POST /api/hatch/noise-notary-token {vmName}   -> { notaryToken } (optional)
//   2. WebSocket to wss://hatch.metaaivm.com/v1/noise?vm_id=…&auth_token=…
//      &app_id=hatch-web&notary_token=…&request_id=…  (tokens live in the query
//      string, so the WebView / Electron renderer can open it natively)
//   3. Noise_XX_25519_AESGCM_SHA256 handshake (X25519 + AES-256-GCM + SHA-256
//      HKDF), then protobuf framing:
//        NoiseTransportFrame{1 chunk_id, 2 chunk_index, 3 total_chunks, 4 payload}
//          └─ ServiceResponse{1 payload: ServiceFrame}
//               ServiceFrame{1 stream_id, 2 request, 3 response, 4 body_chunk, 5 reset}
//               ApplicationRequest{1 verb, 2 path, 3 headers, 4 body, 5 end_body}
//               ApplicationResponse{1 status, 2 headers, 3 body, 4 end_body}
//               BodyChunk{1 data, 2 end_body}
//               ServiceRequest{1 service(0=daemon), 2 payload: ServiceFrame}
//   4. Chat over the tunnel: POST /api/nodes/register,
//      POST /client/register-capabilities, POST /chat/subscribe,
//      POST /chat/stream, GET /chat/history, POST /chat/cancel, and raw-path
//      GET /media/raw/workspace/<p> for files the agent generated.
//
// Protocol references (public open-source implementations, inspected for this
// release — no field numbers or handshake bytes were invented here):
//   - github.com/manishkumar1601/muse-ai-api  (src/bootstrap/session.ts,
//     src/noise/*.ts, src/hatch/{client,chat,transport,envelope}.ts,
//     src/proto/schemas/*.binpb)
//   - github.com/nikships/muse-cli            (docs/PROTOCOL.md,
//     src/muse_cli/{gateway,chat,bridge}.py)
//
// IMPORTANT honesty note: this sandbox has no live Muse.ai login session, so
// the bootstrap / handshake / chat code below is written against those two
// open-source specs and unit-checked locally (Noise XX + protobuf round trips),
// but NOT verified against a live Hatch VM. The 「测试直连通道」 button in the
// account modal runs every step live on the user's device and prints the exact
// HTTP / WS state so any server-side drift can be reported.

import { gcm } from "@noble/ciphers/aes";
import { x25519 } from "@noble/curves/ed25519";
import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha256";
import { ActionError } from "./errors";
import { formatAvPacingPrompt } from "./avSync";
import {
  hasNativeMuseBridge,
  museBridgeFetch,
  refreshMuseAuth,
  type BaseFetchResult,
} from "./museClient";
import {
  emitPoolNotice,
  ensureAccountPoolMigrated,
  getActiveAccount,
  markAccountStatus,
  onActiveAccountChanged,
  switchActiveAccount,
} from "./museAccountPool";
import { externalizeMediaUrl } from "./mediaStore";
import {
  bindingEntryFromRef,
  buildChatStreamItems,
  buildChatStreamRejectionDetail,
  buildReferenceBindingBlock,
  checkAttachmentsEcho,
  extractAttachmentsEcho,
  isAttachableImageReference,
  resolveDirectReferenceAttachments,
  verifyChatImageBudget,
  verifyChatStreamItemsForImages,
  type ReferenceBindingEntry,
  type ResolvedRefImage,
} from "./refImages";
import {
  apiOnlyDirectMessage,
  assertDirectModelRunnable,
  isLegacyMuseVideoClassic,
  normalizeModelForNodeType,
  officialModelPromptSpec,
  resolveMuseModelRoute,
} from "./modelRouting";
import {
  STUDIO_BLUEPRINT_RULE,
  STUDIO_FULLAUTO_MODEL_RULE,
  STUDIO_LATEST_MODELS,
} from "./studioAuto";
import { isMuseQuotaExhausted } from "./museQuota";
import {
  applyDirectCanvasOpToLocalDoc,
  buildBlueprintCanvasOp,
  enqueueDirectCanvasOp,
  initialDirectRunMeta,
  isAckOnlyReply,
  listPendingDirectCanvasOps,
  localCanvasNodes,
  makeDirectNodesOp,
  makeDirectUpdateOp,
  materializeDirectNode,
  nextMediaNodePosition,
  notifyDirectCanvasOps,
  parseMuseCanvasBlueprint,
  promisesLaterDelivery,
  stripMuseCanvasFence,
  type DirectCanvasNodeSpec,
  type DirectRunMeta,
  type MuseCanvasBlueprint,
} from "./directCanvas";

export const MUSE_DIRECT_WS_HOST = "hatch.metaaivm.com";
export const MUSE_DIRECT_WS_PATH = "/v1/noise";
export const MUSE_DIRECT_APP_ID = "hatch-web";
export const MUSE_DIRECT_NOISE_SUITE = "Noise_XX_25519_AESGCM_SHA256";
const MUSE_API_BASE = "https://muse.ai";

const DIRECT_AGENT_STORE_KEY = "muse-canvas-direct-agent-v1";
const DIRECT_JOBS_STORE_KEY = "muse-canvas-direct-jobs-v1";
const DIRECT_CLIENT_ID_KEY = "muse-canvas-direct-client-id";

const TEXT_ENCODER = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
const TEXT_DECODER = typeof TextDecoder !== "undefined" ? new TextDecoder() : null;

/** Safe UTF-8 encode with manual fallback (never throws at module load). */
function utf8Encode(text: string): Uint8Array {
  try {
    // v0.14.14 fix: this used to call utf8Encode(text) recursively, hit
    // RangeError: Maximum call stack size exceeded on EVERY frame, and only
    // then fall back to the manual loop below. Use the native encoder.
    if (TEXT_ENCODER) return TEXT_ENCODER.encode(text);
  } catch {
    /* fall through */
  }
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const c2 = text.charCodeAt((i += 1));
      const cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return new Uint8Array(out);
}

/** Safe UTF-8 decode with manual fallback. */
function utf8Decode(bytes: Uint8Array, opts?: { stream?: boolean }): string {
  try {
    if (TEXT_DECODER) return TEXT_DECODER.decode(bytes, opts);
  } catch {
    /* fall through */
  }
  let out = "";
  for (let i = 0; i < bytes.length; ) {
    const b1 = bytes[i++] ?? 0;
    if (b1 < 0x80) out += String.fromCharCode(b1);
    else if (b1 >= 0xc0 && b1 < 0xe0 && i < bytes.length) {
      const b2 = bytes[i++] ?? 0;
      out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
    } else if (b1 >= 0xe0 && b1 < 0xf0 && i + 1 < bytes.length) {
      const b2 = bytes[i++] ?? 0;
      const b3 = bytes[i++] ?? 0;
      out += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
    } else if (b1 >= 0xf0 && i + 2 < bytes.length) {
      const b2 = bytes[i++] ?? 0;
      const b3 = bytes[i++] ?? 0;
      const b4 = bytes[i++] ?? 0;
      const cp = ((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f);
      const off = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (off >> 10), 0xdc00 + (off & 0x3ff));
    }
  }
  return out;
}

function bytesToBase64Safe(bytes: Uint8Array): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i] ?? 0;
    const b2 = bytes[i + 1] ?? 0;
    const b3 = bytes[i + 2] ?? 0;
    out += chars[b1 >> 2] ?? "";
    out += chars[((b1 & 3) << 4) | (b2 >> 4)] ?? "";
    out += i + 1 < bytes.length ? chars[((b2 & 15) << 2) | (b3 >> 6)] ?? "" : "=";
    out += i + 2 < bytes.length ? chars[b3 & 63] ?? "" : "=";
  }
  return out;
}

const CHAT_CAPABILITIES = [
  "chat_cancel",
  "delta_stream",
  "custom_reactions",
  "custom_reactions_facebook_thumbs_up_v1",
];

// ---------------------------------------------------------------------------
// Byte helpers
// ---------------------------------------------------------------------------

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  try {
    globalThis.crypto.getRandomValues(out);
  } catch {
    for (let i = 0; i < length; i += 1) out[i] = Math.floor(Math.random() * 256);
  }
  return out;
}

function randomUuid(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === "function") {
      return globalThis.crypto.randomUUID();
    }
  } catch {
    /* fall through */
  }
  const b = randomBytes(16);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, i + chunk);
    let part = "";
    for (let j = 0; j < slice.length; j += 1) part += String.fromCharCode(slice[j] ?? 0);
    binary += part;
  }
  try {
    if (typeof btoa === "function") return btoa(binary);
  } catch {
    /* fall through */
  }
  return bytesToBase64Safe(bytes);
}

function safeStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Minimal protobuf wire codec (field numbers from noise_transport.proto /
// noise_envelope.proto descriptors in muse-ai-api/src/proto/schemas/*.binpb)
// ---------------------------------------------------------------------------

function encodeVarint(value: bigint | number): Uint8Array {
  let v = typeof value === "bigint" ? value : BigInt(Math.trunc(value));
  if (v < 0n) v = BigInt.asUintN(64, v);
  const out: number[] = [];
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return new Uint8Array(out);
}

function pbTag(field: number, wire: number): Uint8Array {
  return encodeVarint(BigInt((field << 3) | wire));
}

function pbBytesField(field: number, data: Uint8Array): Uint8Array {
  return concatBytes(pbTag(field, 2), encodeVarint(BigInt(data.length)), data);
}

function pbStringField(field: number, value: string): Uint8Array {
  return pbBytesField(field, utf8Encode(value));
}

function pbVarintField(field: number, value: number | bigint | boolean): Uint8Array {
  const v = typeof value === "boolean" ? (value ? 1 : 0) : value;
  return concatBytes(pbTag(field, 0), encodeVarint(v));
}

type PbField = { num: number; wire: number; uint: bigint; bytes: Uint8Array };

function decodePb(buf: Uint8Array): PbField[] {
  const fields: PbField[] = [];
  let pos = 0;
  while (pos < buf.length) {
    let shift = 0n;
    let key = 0n;
    while (pos < buf.length) {
      const b = buf[pos] ?? 0;
      pos += 1;
      key |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7n;
      if (shift > 63n) return fields;
    }
    const num = Number(key >> 3n);
    const wire = Number(key & 7n);
    if (num <= 0) break;
    if (wire === 0) {
      let v = 0n;
      let s = 0n;
      while (pos < buf.length) {
        const b = buf[pos] ?? 0;
        pos += 1;
        v |= BigInt(b & 0x7f) << s;
        if ((b & 0x80) === 0) break;
        s += 7n;
        if (s > 63n) break;
      }
      fields.push({ num, wire, uint: BigInt.asIntN(64, v), bytes: new Uint8Array() });
    } else if (wire === 2) {
      let len = 0n;
      let s = 0n;
      while (pos < buf.length) {
        const b = buf[pos] ?? 0;
        pos += 1;
        len |= BigInt(b & 0x7f) << s;
        if ((b & 0x80) === 0) break;
        s += 7n;
        if (s > 63n) break;
      }
      const n = Number(len);
      if (!Number.isFinite(n) || n < 0 || pos + n > buf.length) break;
      fields.push({ num, wire, uint: 0n, bytes: buf.slice(pos, pos + n) });
      pos += n;
    } else if (wire === 1) {
      pos += 8;
      fields.push({ num, wire, uint: 0n, bytes: new Uint8Array() });
    } else if (wire === 5) {
      pos += 4;
      fields.push({ num, wire, uint: 0n, bytes: new Uint8Array() });
    } else {
      break;
    }
  }
  return fields;
}

type PbHeader = { key: string; value: string };

function parseHeaderEntry(buf: Uint8Array): PbHeader | null {
  let key = "";
  let value = "";
  for (const hf of decodePb(buf)) {
    if (hf.num === 1 && hf.wire === 2) key = utf8Decode(hf.bytes);
    else if (hf.num === 2 && hf.wire === 2) value = utf8Decode(hf.bytes);
  }
  return key ? { key, value } : null;
}

type ApplicationRequestInit = {
  verb: string;
  path: string;
  headers?: Array<[string, string]>;
  body?: Uint8Array;
  /** v0.14.13: false = body follows in ServiceFrame.body_chunk frames. */
  endBody?: boolean;
};

function encodeApplicationRequest(req: ApplicationRequestInit): Uint8Array {
  const parts: Uint8Array[] = [
    pbStringField(1, req.verb),
    pbStringField(2, req.path),
  ];
  for (const [key, value] of req.headers ?? []) {
    parts.push(
      pbBytesField(3, concatBytes(pbStringField(1, key), pbStringField(2, value))),
    );
  }
  if (req.body && req.body.length > 0) parts.push(pbBytesField(4, req.body));
  parts.push(pbVarintField(5, req.endBody === false ? 0 : 1));
  return concatBytes(...parts);
}

/** ServiceFrame{stream_id=1, body_chunk=4: BodyChunk{data=1, end_body=2}} */
function encodeServiceFrameBodyChunk(streamId: number, data: Uint8Array, endBody: boolean): Uint8Array {
  const chunk = concatBytes(pbBytesField(1, data), pbVarintField(2, endBody ? 1 : 0));
  return concatBytes(pbVarintField(1, streamId), pbBytesField(4, chunk));
}

function encodeServiceFrameRequest(streamId: number, requestBytes: Uint8Array): Uint8Array {
  return concatBytes(
    pbVarintField(1, streamId),
    pbBytesField(2, requestBytes),
  );
}

function encodeServiceRequest(service: number, serviceFrameBytes: Uint8Array): Uint8Array {
  return concatBytes(pbVarintField(1, service), pbBytesField(2, serviceFrameBytes));
}

const MAX_TRANSPORT_CHUNK = 48 * 1024;
/** v0.14.13: request bodies above this use ServiceFrame body_chunk frames. */
const REQUEST_INLINE_BODY_MAX = 32 * 1024;
const REQUEST_BODY_CHUNK = 16 * 1024;

type NoiseTransportFrame = {
  chunkId: bigint;
  chunkIndex: number;
  totalChunks: number;
  payload: Uint8Array;
};

function encodeTransportFrames(chunkId: bigint, payload: Uint8Array): Uint8Array[] {
  const total = payload.length === 0 ? 1 : Math.ceil(payload.length / MAX_TRANSPORT_CHUNK);
  const frames: Uint8Array[] = [];
  for (let i = 0; i < total; i += 1) {
    const slice = payload.slice(i * MAX_TRANSPORT_CHUNK, (i + 1) * MAX_TRANSPORT_CHUNK);
    frames.push(
      concatBytes(
        pbVarintField(1, chunkId),
        pbVarintField(2, i),
        pbVarintField(3, total),
        pbBytesField(4, slice),
      ),
    );
  }
  return frames;
}

function decodeTransportFrame(buf: Uint8Array): NoiseTransportFrame {
  const frame: NoiseTransportFrame = {
    chunkId: 0n,
    chunkIndex: 0,
    totalChunks: 1,
    payload: new Uint8Array(),
  };
  for (const f of decodePb(buf)) {
    if (f.num === 1 && f.wire === 0) frame.chunkId = f.uint;
    else if (f.num === 2 && f.wire === 0) frame.chunkIndex = Number(f.uint);
    else if (f.num === 3 && f.wire === 0) frame.totalChunks = Number(f.uint) || 1;
    else if (f.num === 4 && f.wire === 2) frame.payload = f.bytes;
  }
  return frame;
}

type ApplicationResponse = {
  status: number;
  headers: PbHeader[];
  body: Uint8Array;
  endBody: boolean;
};

type BodyChunk = { data: Uint8Array; endBody: boolean };
type StreamReset = { code: number; reason: string };

type ServiceFrame = {
  streamId: number;
  response?: ApplicationResponse;
  bodyChunk?: BodyChunk;
  reset?: StreamReset;
};

function parseServiceResponsePayload(buf: Uint8Array): Uint8Array {
  for (const f of decodePb(buf)) {
    if (f.num === 1 && f.wire === 2) return f.bytes;
  }
  return new Uint8Array();
}

function parseApplicationResponse(buf: Uint8Array): ApplicationResponse {
  const out: ApplicationResponse = {
    status: 0,
    headers: [],
    body: new Uint8Array(),
    endBody: false,
  };
  for (const f of decodePb(buf)) {
    if (f.num === 1 && f.wire === 0) out.status = Number(f.uint);
    else if (f.num === 2 && f.wire === 2) {
      const h = parseHeaderEntry(f.bytes);
      if (h) out.headers.push(h);
    }
    else if (f.num === 3 && f.wire === 2) out.body = f.bytes;
    else if (f.num === 4 && f.wire === 0) out.endBody = f.uint !== 0n;
  }
  return out;
}

function parseBodyChunk(buf: Uint8Array): BodyChunk {
  const out: BodyChunk = { data: new Uint8Array(), endBody: false };
  for (const f of decodePb(buf)) {
    if (f.num === 1 && f.wire === 2) out.data = f.bytes;
    else if (f.num === 2 && f.wire === 0) out.endBody = f.uint !== 0n;
  }
  return out;
}

function parseReset(buf: Uint8Array): StreamReset {
  const out: StreamReset = { code: 0, reason: "" };
  for (const f of decodePb(buf)) {
    if (f.num === 1 && f.wire === 0) out.code = Number(f.uint);
    else if (f.num === 2 && f.wire === 2) out.reason = utf8Decode(f.bytes);
  }
  return out;
}

function parseServiceFrame(buf: Uint8Array): ServiceFrame {
  const out: ServiceFrame = { streamId: 0 };
  for (const f of decodePb(buf)) {
    if (f.num === 1 && f.wire === 0) out.streamId = Number(f.uint);
    else if (f.num === 3 && f.wire === 2) out.response = parseApplicationResponse(f.bytes);
    else if (f.num === 4 && f.wire === 2) out.bodyChunk = parseBodyChunk(f.bytes);
    else if (f.num === 5 && f.wire === 2) out.reset = parseReset(f.bytes);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Noise_XX_25519_AESGCM_SHA256 (port of muse-ai-api/src/noise/*)
// ---------------------------------------------------------------------------

type KeyPair = { priv: Uint8Array; pub: Uint8Array };

function generateKeyPair(): KeyPair {
  const priv = randomBytes(32);
  return { priv, pub: x25519.getPublicKey(priv) };
}

function dh(priv: Uint8Array, pub: Uint8Array): Uint8Array {
  return x25519.getSharedSecret(priv, pub);
}

function noiseNonce(n: bigint): Uint8Array {
  const out = new Uint8Array(12);
  const view = new DataView(out.buffer);
  view.setUint32(4, Number((n >> 32n) & 0xffffffffn), false);
  view.setUint32(8, Number(n & 0xffffffffn), false);
  return out;
}

export class CipherState {
  nonce = 0n;
  private readonly key: Uint8Array;

  constructor(key: Uint8Array) {
    if (key.length !== 32) throw new Error(`CipherState key must be 32 bytes, got ${key.length}`);
    this.key = key;
  }

  // Noise "EncryptWithAd(k, n, ad, plaintext)" — pass the current handshake
  // hash `h` as AAD during the handshake (muse-ai-api/noise passes `this.h`);
  // transport frames pass an empty AAD. v0.9.1 fixes this: v0.9.0 used an
  // empty AAD here, which made every real msg2 fail with
  // "aes/gcm: invalid ghash tag".
  encrypt(ad: Uint8Array, pt: Uint8Array): Uint8Array {
    const ct = gcm(this.key, noiseNonce(this.nonce), ad).encrypt(pt);
    this.nonce += 1n;
    return ct;
  }

  decrypt(ad: Uint8Array, ct: Uint8Array): Uint8Array {
    const pt = gcm(this.key, noiseNonce(this.nonce), ad).decrypt(ct);
    this.nonce += 1n;
    return pt;
  }
}

class NoiseHandshakeError extends Error {
  readonly stage: "length" | "enc_s" | "enc_payload";
  readonly hasKey: boolean;
  constructor(stage: "length" | "enc_s" | "enc_payload", hasKey: boolean, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.stage = stage;
    this.hasKey = hasKey;
  }
}

function hkdfPair(ck: Uint8Array, ikm: Uint8Array): [Uint8Array, Uint8Array] {
  const tempKey = hmac(sha256, ck, ikm);
  const o1 = hmac(sha256, tempKey, Uint8Array.of(1));
  const o2 = hmac(sha256, tempKey, concatBytes(o1, Uint8Array.of(2)));
  return [o1, o2];
}

class SymmetricState {
  h: Uint8Array;
  ck: Uint8Array;
  cipher: CipherState | null = null;

  constructor(protocolName: string) {
    const name = utf8Encode(protocolName);
    if (name.length <= 32) {
      this.h = new Uint8Array(32);
      this.h.set(name);
    } else {
      this.h = sha256(name);
    }
    this.ck = this.h.slice();
  }

  mixHash(data: Uint8Array): void {
    this.h = sha256(concatBytes(this.h, data));
  }

  mixKey(ikm: Uint8Array): void {
    const [ck, k] = hkdfPair(this.ck, ikm);
    this.ck = ck;
    this.cipher = new CipherState(k);
  }

  encryptAndHash(pt: Uint8Array): Uint8Array {
    const out = this.cipher ? this.cipher.encrypt(this.h, pt) : pt;
    this.mixHash(out);
    return out;
  }

  decryptAndHash(ct: Uint8Array): Uint8Array {
    const pt = this.cipher ? this.cipher.decrypt(this.h, ct) : ct;
    this.mixHash(ct);
    return pt;
  }

  split(): { c1: CipherState; c2: CipherState } {
    const [k1, k2] = hkdfPair(this.ck, new Uint8Array());
    return { c1: new CipherState(k1), c2: new CipherState(k2) };
  }
}

export class XxInitiator {
  private readonly ss: SymmetricState;
  private readonly s: KeyPair;
  private e: KeyPair | null = null;
  private re: Uint8Array | null = null;
  private rs: Uint8Array | null = null;
  private phase = 1;

  constructor(prologue: Uint8Array = new Uint8Array()) {
    this.ss = new SymmetricState(MUSE_DIRECT_NOISE_SUITE);
    this.ss.mixHash(prologue);
    this.s = generateKeyPair();
  }

  peekRemoteStatic(): Uint8Array | null {
    return this.rs;
  }

  writeMessage1(payload: Uint8Array): Uint8Array {
    if (this.phase !== 1) throw new Error("writeMessage1 called in wrong phase");
    this.e = generateKeyPair();
    this.ss.mixHash(this.e.pub);
    const encPayload = this.ss.encryptAndHash(payload);
    this.phase = 2;
    return concatBytes(this.e.pub, encPayload);
  }

  readMessage2(msg: Uint8Array): Uint8Array {
    if (this.phase !== 2) throw new Error("readMessage2 called in wrong phase");
    if (this.e === null) throw new Error("ephemeral key missing");
    if (msg.length < 96) {
      throw new NoiseHandshakeError("length", this.ss.cipher !== null, `Noise msg2 too short: ${msg.length} < 96`);
    }
    const re = msg.slice(0, 32);
    this.re = re;
    this.ss.mixHash(re);
    this.ss.mixKey(dh(this.e.priv, re));
    let rs: Uint8Array;
    try {
      rs = this.ss.decryptAndHash(msg.slice(32, 80)); // enc_s: 48 bytes → 32 plaintext
    } catch (e) {
      throw new NoiseHandshakeError("enc_s", this.ss.cipher !== null, e);
    }
    this.rs = rs;
    this.ss.mixKey(dh(this.e.priv, rs));
    let payload: Uint8Array;
    try {
      payload = this.ss.decryptAndHash(msg.slice(80));
    } catch (e) {
      throw new NoiseHandshakeError("enc_payload", this.ss.cipher !== null, e);
    }
    this.phase = 3;
    return payload;
  }

  writeMessage3(payload: Uint8Array): {
    bytes: Uint8Array;
    send: CipherState;
    recv: CipherState;
    remoteStatic: Uint8Array;
  } {
    if (this.phase !== 3) throw new Error("writeMessage3 called in wrong phase");
    if (this.re === null || this.rs === null) throw new Error("handshake state incomplete");
    const encS = this.ss.encryptAndHash(this.s.pub);
    this.ss.mixKey(dh(this.s.priv, this.re));
    const encPayload = this.ss.encryptAndHash(payload);
    const { c1, c2 } = this.ss.split();
    this.phase = 4;
    return { bytes: concatBytes(encS, encPayload), send: c1, recv: c2, remoteStatic: this.rs };
  }
}

// ---------------------------------------------------------------------------
// Bootstrap (muse.ai HTTPS through the native bridge)
// ---------------------------------------------------------------------------

export type MuseDirectStepId = "session" | "hatchToken" | "notary" | "noiseWs" | "appProbe";
export type MuseDirectStepStatus = "ok" | "warn" | "err";

export type MuseDirectStep = {
  id: MuseDirectStepId;
  index: number;
  label: string;
  status: MuseDirectStepStatus;
  detail: string;
  httpStatus?: number;
  ms?: number;
};

export type MuseDirectTestResult = {
  ok: boolean;
  testedAt: number;
  vmId?: string;
  steps: MuseDirectStep[];
  summary: string;
};

class DirectBootstrapError extends Error {
  step?: MuseDirectStep;
  constructor(message: string, step?: MuseDirectStep) {
    super(message);
    this.name = "DirectBootstrapError";
    this.step = step;
  }
}

type BootstrapResult = {
  vmId: string;
  gatewayUrl: string;
  wsUrl: string;
  /** Same URL without notary_token / request_id: one clean retry target. */
  wsUrlNoNotary: string;
  notary: boolean;
  accessToken: string;
};

function apiJsonHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    accept: "application/json, text/html;q=0.9, */*;q=0.8",
    "content-type": "application/json",
    // Recent muse.ai builds reject POSTs without browser fetch-metadata
    // headers (see muse-cli docs/PROTOCOL.md); the native bridge sets real
    // HTTP headers, so we send the same values a same-origin web fetch would.
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Dest": "empty",
    ...(extra ?? {}),
  };
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const v: unknown = JSON.parse(text);
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* not JSON */
  }
  return null;
}

function pickString(obj: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return "";
}

function excerpt(text: string, max = 120): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}

async function museApiRequest(
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
  headers?: Record<string, string>,
  timeoutMs = 15000,
): Promise<BaseFetchResult> {
  const bridge = hasNativeMuseBridge();
  const init = {
    method,
    headers: apiJsonHeaders(headers),
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
    timeoutMs,
  };
  if (bridge) return museBridgeFetch(`${MUSE_API_BASE}${path}`, init);
  // Plain web build: direct fetch only works when CORS allows it (muse.ai
  // itself or a browser extension). Usually CORS blocks; diagnostics say so.
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${MUSE_API_BASE}${path}`, {
      method,
      headers: init.headers,
      body: init.body,
      credentials: "include",
      signal: ctrl.signal,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, body: text };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      body: "",
      error: e instanceof Error ? e.message : String(e),
    };
  } finally {
    window.clearTimeout(timer);
  }
}

const ACTIVE_GATEWAY_RE = /activeGatewayUrl"\s*:\s*"(wss:\/\/([a-f0-9-]{36})\.metaaivm\.com\/?)"/i;

type StepReporter = (steps: MuseDirectStep[]) => void;

function stepLabel(index: number, id: MuseDirectStepId): string {
  switch (id) {
    case "session":
      return `${index}. session`;
    case "hatchToken":
      return `${index}. hatch token`;
    case "notary":
      return `${index}. notary`;
    case "noiseWs":
      return `${index}. Noise WS`;
    case "appProbe":
      return `${index}. 通道自检`;
  }
}

async function bootstrapDirectSession(
  report: (step: MuseDirectStep) => void,
): Promise<BootstrapResult> {
  const t0 = Date.now();
  // ---- 1. session / VM resolution ------------------------------------------
  const sessionRes = await museApiRequest("GET", "/api/session", undefined, undefined, 15000);
  const sessionJson = parseJsonObject(sessionRes.body);
  let vmId = sessionJson
    ? pickString(sessionJson, ["vm_id", "vmId", "vmName", "vm_name", "id"])
    : "";
  let vmAddress = sessionJson
    ? pickString(sessionJson, ["gatewayUrl", "gateway_url", "vmAddress", "vm_address", "vm_url"])
    : "";
  let detail = "";
  if (sessionRes.status === 401) {
    const step: MuseDirectStep = {
      id: "session",
      index: 1,
      label: stepLabel(1, "session"),
      status: "err",
      detail: "GET /api/session → HTTP 401：Muse.ai 登录已失效，请重新登录 Muse.ai",
      httpStatus: 401,
      ms: Date.now() - t0,
    };
    report(step);
    throw new DirectBootstrapError(step.detail, step);
  }
  if (sessionRes.ok && vmId) {
    detail = `GET /api/session → HTTP ${sessionRes.status} · vm_id=${vmId}`;
  } else if (sessionRes.ok && sessionJson) {
    const st = pickString(sessionJson, ["status"]) || "无 vm_id";
    // The VM may be restarting (`status: "unavailable"`): fall through to
    // lease-vm / HTML scrape, but remember what /api/session answered.
    detail = `GET /api/session → HTTP ${sessionRes.status}（${st}）`;
  } else if (sessionRes.status > 0) {
    detail = `GET /api/session → HTTP ${sessionRes.status}（${excerpt(sessionRes.body)}）`;
  } else {
    detail = `GET /api/session 连接失败：${sessionRes.error ?? "网络异常"}`;
  }

  if (!vmId) {
    // Fallback A: POST /api/hatch/lease-vm {vmType:"standard"}
    const lease = await museApiRequest("POST", "/api/hatch/lease-vm", { vmType: "standard" });
    const leaseJson = parseJsonObject(lease.body);
    if (lease.ok && leaseJson && leaseJson.status === "assigned") {
      const name = pickString(leaseJson, ["vmName", "vm_name", "vm_id", "vmId"]);
      const url = pickString(leaseJson, ["gatewayUrl", "gateway_url", "vmAddress"]);
      if (name) {
        vmId = name;
        vmAddress = url || vmAddress;
        detail += ` → lease-vm HTTP ${lease.status} · assigned vmName=${vmId}`;
      }
    } else {
      detail += ` → lease-vm HTTP ${lease.status || "网络失败"}`;
    }
    // Fallback B: scrape the logged-in home HTML for activeGatewayUrl.
    if (!vmId) {
      const html = await museApiRequest("GET", "/", undefined, {
        accept: "text/html,application/xhtml+xml",
      });
      const m = html.ok ? html.body.match(ACTIVE_GATEWAY_RE) : null;
      if (m && m[2]) {
        vmId = m[2];
        vmAddress = m[1] ?? `wss://${vmId}.metaaivm.com/`;
        detail += ` → 首页 HTML HTTP ${html.status} · activeGatewayUrl vm_id=${vmId}`;
      } else {
        detail += ` → 首页 HTML HTTP ${html.status || "网络失败"} 未找到 activeGatewayUrl`;
      }
    }
  }

  const sessionStep: MuseDirectStep = {
    id: "session",
    index: 1,
    label: stepLabel(1, "session"),
    status: vmId ? "ok" : "err",
    detail: vmId ? detail : `${detail}（无法确定你的 Muse 个人 VM）`,
    httpStatus: sessionRes.status,
    ms: Date.now() - t0,
  };
  report(sessionStep);
  if (!vmId) {
    throw new DirectBootstrapError(
      `无法获取 Muse 个人 VM：${detail}`,
      sessionStep,
    );
  }
  const gatewayUrl = vmAddress || `wss://${vmId}.metaaivm.com/`;

  // Wake the VM (best-effort; sleeping VMs answer HTTP 502 on WS upgrade).
  const wake = await museApiRequest("POST", "/api/hatch/vm/wake", {
    vm_id: vmId,
    retry_count: 0,
  });
  // Update step 1's detail with the wake status without changing ok state.
  sessionStep.detail = `${sessionStep.detail} · wake ${wake.status > 0 ? `HTTP ${wake.status}` : "网络失败"}`;
  sessionStep.ms = Date.now() - t0;
  report({ ...sessionStep });

  // ---- 2. hatch token ------------------------------------------------------
  const t1 = Date.now();
  let accessToken = "";
  let authNote = "";
  try {
    const auth = await museApiRequest("POST", "/api/auth/check", {});
    const aj = parseJsonObject(auth.body);
    const token = aj ? pickString(aj, ["access_token", "token"]) : "";
    if (auth.ok && token) {
      accessToken = token;
      authNote = " · /api/auth/check HTTP 200";
    } else {
      authNote = ` · /api/auth/check HTTP ${auth.status || "网络失败"}`;
    }
  } catch {
    authNote = " · /api/auth/check 失败";
  }
  const tokenRes = await museApiRequest(
    "POST",
    "/api/hatch/token",
    { vmAddress: gatewayUrl, vmName: vmId },
    accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
    20000,
  );
  const tokenJson = parseJsonObject(tokenRes.body);
  const hatchToken = tokenJson ? pickString(tokenJson, ["token", "auth_token", "authToken"]) : "";
  if (!tokenRes.ok || !hatchToken) {
    const step: MuseDirectStep = {
      id: "hatchToken",
      index: 2,
      label: stepLabel(2, "hatchToken"),
      status: "err",
      detail: tokenRes.ok
        ? `POST /api/hatch/token → HTTP ${tokenRes.status}，响应里没有 token（${excerpt(tokenRes.body)}）`
        : tokenRes.status > 0
          ? `POST /api/hatch/token → HTTP ${tokenRes.status}（${excerpt(tokenRes.body)}）${authNote}`
          : `POST /api/hatch/token 连接失败：${tokenRes.error ?? "网络异常"}`,
      httpStatus: tokenRes.status,
      ms: Date.now() - t1,
    };
    report(step);
    throw new DirectBootstrapError(step.detail, step);
  }
  const tokenStep: MuseDirectStep = {
    id: "hatchToken",
    index: 2,
    label: stepLabel(2, "hatchToken"),
    status: "ok",
    detail: `POST /api/hatch/token → HTTP ${tokenRes.status} · token 已获取${authNote}`,
    httpStatus: tokenRes.status,
    ms: Date.now() - t1,
  };
  report(tokenStep);

  // ---- 3. notary token (optional; newer protocol includes it) --------------
  const t2 = Date.now();
  let notaryToken = "";
  const notaryRes = await museApiRequest("POST", "/api/hatch/noise-notary-token", {
    vmName: vmId,
  });
  const notaryJson = parseJsonObject(notaryRes.body);
  notaryToken = notaryJson ? pickString(notaryJson, ["notaryToken", "notary_token", "token"]) : "";
  const notaryStep: MuseDirectStep =
    notaryRes.ok && notaryToken
      ? {
          id: "notary",
          index: 3,
          label: stepLabel(3, "notary"),
          status: "ok",
          detail: `POST /api/hatch/noise-notary-token → HTTP ${notaryRes.status} · notaryToken 已获取`,
          httpStatus: notaryRes.status,
          ms: Date.now() - t2,
        }
      : {
          id: "notary",
          index: 3,
          label: stepLabel(3, "notary"),
          status: "warn",
          detail:
            notaryRes.status > 0
              ? `POST /api/hatch/noise-notary-token → HTTP ${notaryRes.status}（${excerpt(notaryRes.body)}）· 将按不带 notary_token 的握手尝试`
              : `POST /api/hatch/noise-notary-token 连接失败：${notaryRes.error ?? "网络异常"} · 将按不带 notary_token 的握手尝试`,
          httpStatus: notaryRes.status,
          ms: Date.now() - t2,
        };
  report(notaryStep);

  // ---- WS URL --------------------------------------------------------------
  // Tokens live in the query string and are never printed in diagnostics.
  const baseParams = new URLSearchParams();
  baseParams.set("vm_id", vmId);
  baseParams.set("auth_token", hatchToken);
  baseParams.set("app_id", MUSE_DIRECT_APP_ID);
  const wsUrlNoNotary =
    `wss://${MUSE_DIRECT_WS_HOST}${MUSE_DIRECT_WS_PATH}?${baseParams.toString()}`;
  const params = new URLSearchParams(baseParams);
  if (notaryToken) {
    params.set("notary_token", notaryToken);
    params.set("request_id", randomUuid());
  }
  const wsUrl = `wss://${MUSE_DIRECT_WS_HOST}${MUSE_DIRECT_WS_PATH}?${params.toString()}`;
  return {
    vmId,
    gatewayUrl,
    wsUrl,
    wsUrlNoNotary,
    notary: Boolean(notaryToken),
    accessToken,
  };
}

// ---------------------------------------------------------------------------
// Hatch gateway: WebSocket + Noise transport + request/response + subscribe
// ---------------------------------------------------------------------------

type GatewayResponse = {
  status: number;
  headers: Record<string, string>;
  bodyText: string;
  bodyBytes: Uint8Array;
};

type StreamState = {
  id: number;
  mode: "unary" | "subscribe";
  status: number;
  headers: Record<string, string>;
  responded: boolean;
  ended: boolean;
  chunks: Uint8Array[];
  text: string;
  resolve?: (res: GatewayResponse) => void;
  reject?: (err: Error) => void;
  onEvent?: (obj: Record<string, unknown>) => void;
  onComplete?: (res: GatewayResponse) => void;
  respondedWaiters: Array<() => void>;
  timer?: ReturnType<typeof setTimeout>;
};

function sniffContentType(headers: Record<string, string>): string {
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === "content-type") return v;
  }
  return "";
}

class DirectGateway {
  readonly vmId: string;
  private readonly ws: MuseWsLike;
  private readonly sendCipher: CipherState;
  private readonly recvCipher: CipherState;
  private nextStreamId = 1;
  private chunkCounter = 0;
  private readonly assemblies = new Map<
    string,
    { chunks: Map<number, Uint8Array>; total: number }
  >();
  private readonly streams = new Map<number, StreamState>();
  private readonly chatListeners = new Set<(obj: Record<string, unknown>) => void>();
  private closed = false;
  private closeReason = "";
  private chatSubscribeId: number | null = null;
  private chatNodeRegistered = false;
  private clientId = "";
  private chatChain: Promise<unknown> = Promise.resolve();
  private onClosed?: () => void;

  constructor(
    vmId: string,
    ws: MuseWsLike,
    sendCipher: CipherState,
    recvCipher: CipherState,
    onClosed?: () => void,
  ) {
    this.vmId = vmId;
    this.ws = ws;
    this.sendCipher = sendCipher;
    this.recvCipher = recvCipher;
    this.onClosed = onClosed;
    this.ws.binaryType = "arraybuffer";
    this.ws.addEventListener("message", (ev: MessageEvent) => {
      try {
        const data = ev.data;
        const bytes =
          data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : ArrayBuffer.isView(data)
              ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
              : null;
        if (bytes) this.handleIncoming(bytes);
      } catch {
        this.triggerClosed("收到无法解密的消息（Noise nonce 可能不同步）");
      }
    });
    this.ws.addEventListener("close", (ev: CloseEvent) => {
      this.triggerClosed(
        `WebSocket 已关闭（code ${ev.code}${ev.reason ? ` · ${ev.reason}` : ""}）`,
      );
    });
    this.ws.addEventListener("error", (ev: { message?: string; status?: number }) => {
      const status = typeof ev?.status === "number" && ev.status > 0 ? `HTTP ${ev.status} · ` : "";
      const msg = typeof ev?.message === "string" && ev.message ? ev.message : "WebSocket 连接出错";
      this.triggerClosed(`${status}${msg}`);
    });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  get closeDetail(): string {
    return this.closeReason;
  }

  private triggerClosed(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.closeReason = reason;
    const err = new Error(`直连通道已断开：${reason}`);
    for (const st of this.streams.values()) {
      if (st.timer) clearTimeout(st.timer);
      st.reject?.(err);
      st.onComplete?.({
        status: 0,
        headers: {},
        bodyText: "",
        bodyBytes: new Uint8Array(),
      });
    }
    this.streams.clear();
    this.onClosed?.();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.closeReason = "主动关闭";
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }

  private sendRaw(bytes: Uint8Array): void {
    if (this.closed) throw new Error(`直连通道已断开：${this.closeReason}`);
    this.ws.send(bytes);
  }

  private sendRequestFrame(
    service: number,
    streamId: number,
    requestInit: ApplicationRequestInit,
  ): void {
    this.chunkCounter += 1;
    const chunkId = BigInt(Date.now()) * 1024n + BigInt(this.chunkCounter % 1024);
    const appReq = encodeApplicationRequest(requestInit);
    const sf = encodeServiceFrameRequest(streamId, appReq);
    const sr = encodeServiceRequest(service, sf);
    for (const frame of encodeTransportFrames(chunkId, sr)) {
      this.sendRaw(this.sendCipher.encrypt(new Uint8Array(), frame));
    }
  }

  /** v0.14.13: one ServiceFrame.body_chunk frame (for request bodies > 32 KiB,
   * e.g. /chat/stream carrying reference images). Mirrors the Muse web
   * client's chunked upload protocol. */
  private sendBodyChunkFrame(streamId: number, data: Uint8Array, endBody: boolean): void {
    this.chunkCounter += 1;
    const chunkId = BigInt(Date.now()) * 1024n + BigInt(this.chunkCounter % 1024);
    const sf = encodeServiceFrameBodyChunk(streamId, data, endBody);
    const sr = encodeServiceRequest(0, sf);
    for (const frame of encodeTransportFrames(chunkId, sr)) {
      this.sendRaw(this.sendCipher.encrypt(new Uint8Array(), frame));
    }
  }

  private handleIncoming(cipherBytes: Uint8Array): void {
    const plain = this.recvCipher.decrypt(new Uint8Array(), cipherBytes);
    const ntf = decodeTransportFrame(plain);
    const total = Math.max(1, ntf.totalChunks);
    const idx = ntf.chunkIndex;
    if (!Number.isInteger(total) || idx < 0 || idx >= total) return;
    let fullPayload: Uint8Array;
    if (total === 1) {
      fullPayload = ntf.payload;
    } else {
      const key = ntf.chunkId.toString();
      let asm = this.assemblies.get(key);
      if (!asm) {
        asm = { chunks: new Map(), total };
        this.assemblies.set(key, asm);
        if (this.assemblies.size > 64) {
          const firstKey = this.assemblies.keys().next().value;
          if (typeof firstKey === "string") this.assemblies.delete(firstKey);
        }
      }
      if (asm.total !== total) return;
      asm.chunks.set(idx, ntf.payload);
      if (asm.chunks.size < asm.total) return;
      const parts: Uint8Array[] = [];
      for (let i = 0; i < asm.total; i += 1) {
        const part = asm.chunks.get(i);
        if (!part) return;
        parts.push(part);
      }
      this.assemblies.delete(key);
      fullPayload = concatBytes(...parts);
    }
    const serviceFrameBytes = parseServiceResponsePayload(fullPayload);
    const sf = parseServiceFrame(serviceFrameBytes);
    this.handleServiceFrame(sf);
  }

  private handleServiceFrame(sf: ServiceFrame): void {
    const st = this.streams.get(sf.streamId);
    if (!st) return;
    if (sf.reset) {
      this.finishStream(st, {
        status: 0,
        headers: {},
        bodyText: `stream reset ${sf.reset.code}: ${sf.reset.reason}`,
        bodyBytes: new Uint8Array(),
      });
      return;
    }
    if (sf.response) {
      const r = sf.response;
      st.status = r.status;
      const headers: Record<string, string> = {};
      for (const h of r.headers) headers[h.key.toLowerCase()] = h.value;
      st.headers = headers;
      this.markResponded(st);
      if (r.body.length > 0) this.appendChunk(st, r.body);
      if (r.endBody) this.finishStream(st, this.collectResponse(st));
      return;
    }
    if (sf.bodyChunk) {
      this.markResponded(st);
      if (sf.bodyChunk.data.length > 0) this.appendChunk(st, sf.bodyChunk.data);
      if (sf.bodyChunk.endBody) this.finishStream(st, this.collectResponse(st));
    }
  }

  private markResponded(st: StreamState): void {
    if (st.responded) return;
    st.responded = true;
    const waiters = st.respondedWaiters.splice(0, st.respondedWaiters.length);
    for (const w of waiters) w();
  }

  private appendChunk(st: StreamState, data: Uint8Array): void {
    st.chunks.push(data);
    if (st.mode === "subscribe") {
      this.feedSubscriptionText(st, data);
    }
  }

  private feedSubscriptionText(st: StreamState, data: Uint8Array): void {
    st.text += utf8Decode(data, { stream: true });
    // Most captures deliver one complete JSON event per chunk.
    const trimmed = st.text.trim();
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const obj: unknown = JSON.parse(trimmed);
        if (obj && typeof obj === "object" && !Array.isArray(obj) && "event" in obj) {
          st.text = "";
          this.emitChatEvent(obj as Record<string, unknown>);
          return;
        }
      } catch {
        /* incomplete JSON: wait for more chunks */
      }
    }
    // NDJSON records (application/x-ndjson).
    let nl = st.text.indexOf("\n");
    while (nl >= 0) {
      const line = st.text.slice(0, nl).trim();
      st.text = st.text.slice(nl + 1);
      if (line) {
        try {
          const obj: unknown = JSON.parse(line);
          if (obj && typeof obj === "object" && !Array.isArray(obj) && "event" in obj) {
            this.emitChatEvent(obj as Record<string, unknown>);
          }
        } catch {
          /* skip bad line */
        }
      }
      nl = st.text.indexOf("\n");
    }
  }

  private emitChatEvent(obj: Record<string, unknown>): void {
    this.emitChatEventNow(obj);
  }

  private emitChatEventNow(obj: Record<string, unknown>): void {
    for (const listener of this.chatListeners) {
      try {
        listener(obj);
      } catch {
        /* listener errors never break the connection */
      }
    }
  }

  private collectResponse(st: StreamState): GatewayResponse {
    const bodyBytes = st.chunks.length ? concatBytes(...st.chunks) : new Uint8Array();
    return {
      status: st.status,
      headers: st.headers,
      bodyText: utf8Decode(bodyBytes),
      bodyBytes,
    };
  }

  private finishStream(st: StreamState, res: GatewayResponse): void {
    if (st.ended) return;
    st.ended = true;
    if (st.timer) clearTimeout(st.timer);
    this.streams.delete(st.id);
    if (st.mode === "unary") st.resolve?.(res);
    else st.onComplete?.(res);
  }

  request(
    verb: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
    timeoutMs = 30000,
  ): Promise<GatewayResponse> {
    return new Promise<GatewayResponse>((resolve, reject) => {
      const id = this.nextStreamId;
      this.nextStreamId += 1;
      const st: StreamState = {
        id,
        mode: "unary",
        status: 0,
        headers: {},
        responded: false,
        ended: false,
        chunks: [],
        text: "",
        resolve,
        reject,
        respondedWaiters: [],
      };
      this.streams.set(id, st);
      if (timeoutMs > 0) {
        st.timer = setTimeout(() => {
          if (st.ended) return;
          this.streams.delete(id);
          st.ended = true;
          reject(new Error(`直连请求超时（${verb} ${path}，${Math.round(timeoutMs / 1000)}s）`));
        }, timeoutMs);
      }
      const hdrs: Array<[string, string]> = [["x-request-id", randomUuid()]];
      let bodyBytes: Uint8Array | undefined;
      if (body !== undefined && body !== null) {
        bodyBytes = utf8Encode(JSON.stringify(body));
        hdrs.push(["content-type", "application/json"]);
      }
      if (headers) {
        for (const [k, v] of Object.entries(headers)) hdrs.push([k, v]);
      }
      try {
        if (bodyBytes && bodyBytes.length > REQUEST_INLINE_BODY_MAX) {
          // v0.14.13: chunked request body (reference-image chat messages).
          // The web client sends an empty-body request with end_body=false,
          // then BodyChunk frames of 16 KiB each on the same stream id.
          this.sendRequestFrame(0, id, { verb, path, headers: hdrs, endBody: false });
          for (let off = 0; off < bodyBytes.length; off += REQUEST_BODY_CHUNK) {
            const chunk = bodyBytes.subarray(off, off + REQUEST_BODY_CHUNK);
            this.sendBodyChunkFrame(id, chunk, off + chunk.length >= bodyBytes.length);
          }
        } else {
          this.sendRequestFrame(0, id, { verb, path, headers: hdrs, body: bodyBytes });
        }
      } catch (e) {
        if (st.timer) clearTimeout(st.timer);
        this.streams.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  async requestJson<T = Record<string, unknown>>(
    verb: string,
    path: string,
    body?: unknown,
    timeoutMs = 30000,
  ): Promise<{ status: number; data: T | null; text: string; bytes: Uint8Array }> {
    const res = await this.request(verb, path, body, undefined, timeoutMs);
    let data: T | null = null;
    try {
      if (res.bodyText) data = JSON.parse(res.bodyText) as T;
    } catch {
      data = null;
    }
    return { status: res.status, data, text: res.bodyText, bytes: res.bodyBytes };
  }

  openSubscription(
    verb: string,
    path: string,
    body: unknown,
    onEvent: (obj: Record<string, unknown>) => void,
    onComplete?: (res: GatewayResponse) => void,
  ): number {
    const id = this.nextStreamId;
    this.nextStreamId += 1;
    const st: StreamState = {
      id,
      mode: "subscribe",
      status: 0,
      headers: {},
      responded: false,
      ended: false,
      chunks: [],
      text: "",
      onEvent,
      onComplete,
      respondedWaiters: [],
    };
    this.streams.set(id, st);
    const hdrs: Array<[string, string]> = [
      ["x-request-id", randomUuid()],
      ["content-type", "application/json"],
    ];
    const bodyBytes = utf8Encode(JSON.stringify(body ?? {}));
    this.sendRequestFrame(0, id, { verb, path, headers: hdrs, body: bodyBytes });
    return id;
  }

  waitForResponded(streamId: number, timeoutMs = 15000): Promise<boolean> {
    const st = this.streams.get(streamId);
    if (!st) return Promise.resolve(false);
    if (st.responded) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        resolve(false);
      }, timeoutMs);
      st.respondedWaiters.push(() => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(true);
      });
    });
  }

  addChatListener(fn: (obj: Record<string, unknown>) => void): () => void {
    this.chatListeners.add(fn);
    return () => this.chatListeners.delete(fn);
  }

  getOrCreateClientId(): string {
    if (this.clientId) return this.clientId;
    const storage = safeStorage();
    let id = "";
    try {
      id = (storage?.getItem(DIRECT_CLIENT_ID_KEY) ?? "").trim();
    } catch {
      id = "";
    }
    if (!id) {
      id = `muse-canvas-${randomUuid()}`;
      try {
        storage?.setItem(DIRECT_CLIENT_ID_KEY, id);
      } catch {
        /* ignore */
      }
    }
    this.clientId = id;
    return id;
  }

  async ensureChatReady(): Promise<void> {
    if (this.chatNodeRegistered && this.chatSubscribeId !== null) {
      const existing = this.streams.get(this.chatSubscribeId);
      if (existing && !existing.ended) return;
    }
    const clientId = this.getOrCreateClientId();
    const platform = hasNativeMuseBridge() === "android" ? "android" : "web";
    if (!this.chatNodeRegistered) {
      await this.requestJson(
        "POST",
        "/api/nodes/register",
        {
          node_id: clientId,
          display_name: "Muse无限画布",
          platform,
          commands_v2: { ping: { description: "Connection liveness check" } },
        },
        20000,
      ).catch(() => null);
      await this.requestJson(
        "POST",
        "/client/register-capabilities",
        {
          client_id: clientId,
          platform: "web",
          display_name: "Muse无限画布",
          version: "0.14.14",
          capabilities: {
            data_sources: {},
            device_commands: {},
            hatch_app_commands: {},
            rendering: {
              supported_presentations: ["text_with_button", "generic_list"],
              supported_inline_presentations: ["option"],
              supported_text_entities: [],
            },
          },
        },
        20000,
      ).catch(() => null);
      this.chatNodeRegistered = true;
    }
    if (this.chatSubscribeId === null || !this.streams.has(this.chatSubscribeId)) {
      const subId = this.openSubscription(
        "POST",
        "/chat/subscribe",
        {
          after_stream_seq: 0,
          after_chat_event_seq: 0,
          capabilities: CHAT_CAPABILITIES,
        },
        (obj) => this.emitChatEventNow(obj),
      );
      this.chatSubscribeId = subId;
      const responded = await this.waitForResponded(subId, 15000);
      if (!responded) {
        throw new Error("chat.subscribe 没有响应（15s 超时）");
      }
    }
  }

  // Serialize chat turns so two askMuse calls never interleave deltas.
  runChatTurn<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chatChain.then(fn, fn);
    this.chatChain = next.catch(() => undefined);
    return next;
  }

  async chatCancel(): Promise<void> {
    try {
      await this.requestJson("POST", "/chat/cancel", {}, 10000);
    } catch {
      /* best-effort */
    }
  }
}

// ---------------------------------------------------------------------------
// Modular transport: connect + handshake + diagnostics
// ---------------------------------------------------------------------------

type ActiveConnection = {
  gateway: DirectGateway;
  steps: MuseDirectStep[];
  testedAt: number;
  vmId: string;
};

let activeConnection: ActiveConnection | null = null;
let connectInFlight: Promise<ActiveConnection> | null = null;
let lastSteps: MuseDirectStep[] = [];

export function getLastDirectSteps(): MuseDirectStep[] {
  return lastSteps.map((s) => ({ ...s }));
}

export function isDirectGatewayOpen(): boolean {
  return Boolean(activeConnection && !activeConnection.gateway.isClosed);
}

/**
 * v0.9.6: close the old Noise WS and drop the cached VM session so the next
 * request bootstraps with the newly active account's cookies (its own VM).
 */
export function resetDirectConnection(_reason = "账号切换"): void {
  try {
    if (activeConnection && !activeConnection.gateway.isClosed) {
      activeConnection.gateway.close();
    }
  } catch {
    /* best effort */
  }
  activeConnection = null;
  connectInFlight = null;
  lastSteps = [];
}

// Any account switch (manual, fresh login, pasted account, failover) resets
// the direct-mode connection so it reconnects as the new account.
onActiveAccountChanged(() => {
  resetDirectConnection();
});

// ---------------------------------------------------------------------------
// v0.9.6: quota / auth-error detection + automatic account-pool failover
// ---------------------------------------------------------------------------

const QUOTA_ERROR_PATTERNS: RegExp[] = [
  /quota/i,
  /allowance/i,
  /limit\s*reached/i,
  /out\s+of\s+credits/i,
  /no\s+credits/i,
  /insufficient/i,
  /rate\s*limit/i,
  /too\s+many\s+requests/i,
  /(?:^|[^0-9])429(?:[^0-9]|$)/,
  /exhausted/i,
  /weekly\s*limit/i,
  /daily\s*limit/i,
  /额度/,
  /次数已用完/,
  /配额/,
  /已达上限/,
  /上限/,
  /不足/,
  /用完/,
  /明天再试/,
  /下周再试/,
];

/** True when the error text looks like a real quota / allowance / rate-limit error. */
export function isQuotaExhaustedError(errText: string): boolean {
  const text = String(errText ?? "");
  if (!text) return false;
  return QUOTA_ERROR_PATTERNS.some((re) => re.test(text));
}

const AUTH_INVALID_PATTERNS: RegExp[] = [
  /(?:^|[^0-9])401(?:[^0-9]|$)/,
  /unauthorized/i,
  /not\s+logged\s+in/i,
  /登录已失效/,
  /session\s+expired/i,
];

/** True when the error text looks like an expired / invalid Muse.ai login. */
export function isAuthInvalidError(errText: string): boolean {
  const text = String(errText ?? "");
  if (!text) return false;
  return AUTH_INVALID_PATTERNS.some((re) => re.test(text));
}

// v0.9.7: Muse often acknowledges a generation request immediately with text
// (「已经开始生成了：9:16 竖屏…」) and delivers the actual .mp4 / image /
// audio later as an async follow-up. These phrases mean "accepted, working on
// it" — NOT an immediate failure.
const ASYNC_ACCEPTED_HINTS = [
  "已经开始生成",
  "已开始生成",
  "开始生成",
  "正在生成",
  "正在制作",
  "正在渲染",
  "生成中",
  "稍等",
  "稍后发你",
  "好了发你",
  "生成好后",
  "生成完成后",
  "我先去生成",
  "working on it",
  "started generating",
  "generating now",
  "is generating",
  "rendering",
  "i'll send",
  "i’ll send",
  "will send",
];

/** True when Muse's text reply is an "accepted — generating in background" acknowledgement. */
export function isAsyncAcceptedReply(text: string): boolean {
  const t = String(text ?? "").toLowerCase();
  if (!t.trim()) return false;
  return ASYNC_ACCEPTED_HINTS.some((hint) => t.includes(hint));
}

// Explicit refusals / errors — fail fast instead of waiting out the async window.
const EXPLICIT_REFUSAL_PATTERNS: RegExp[] = [
  /无法(?:生成|制作|渲染|创建|完成)/,
  /不能(?:生成|制作|渲染|创建)/,
  /生成失败/,
  /内容(?:违规|不符合|被拒)/,
  /违反(?:了)?(?:内容|安全|社区)/,
  /(?:can't|cannot|unable to|not able to|failed to)\s+(?:generate|create|produce|render|make)/i,
  /(?:generation|render(?:ing)?)\s+failed/i,
  /content\s+policy|violates?\s+(?:our\s+)?(?:policy|guidelines)|blocked by safety|safety\s+filter/i,
];

/** True when Muse's text reply is an explicit refusal / error (not an async ack). */
export function isExplicitGenerationRefusal(text: string): boolean {
  const t = String(text ?? "");
  if (!t.trim()) return false;
  return EXPLICIT_REFUSAL_PATTERNS.some((re) => re.test(t));
}

function failoverErrorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const body = (e as { museBody?: unknown } | null)?.museBody;
  return typeof body === "string" && body.trim() ? `${msg}\n${body}` : msg;
}

/**
 * Run one direct-mode request inside the account-pool failover loop.
 *
 * On a quota / auth error with `autoSwitchOnQuota` enabled:
 *   1. mark the active account `exhausted` / `invalid`,
 *   2. pick the next untried `standby` account,
 *   3. close the old Noise WS + cached VM session,
 *   4. switch the active account (cookies mirrored to Android),
 *   5. notify the user, and retry the request.
 * Each account is tried at most once (no infinite loops). If no healthy
 * account remains, fail honestly.
 */
async function runWithAccountFailover<T>(
  task: () => Promise<T>,
  opts?: { onBeforeRetry?: (nextLabel: string) => void; onNotice?: (message: string) => void },
): Promise<T> {
  let pool = ensureAccountPoolMigrated();
  const maxAttempts = Math.max(1, pool.accounts.length + 1);
  const tried = new Set<string>();
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    pool = ensureAccountPoolMigrated();
    const current = getActiveAccount(pool);
    if (current) tried.add(current.id);
    try {
      return await task();
    } catch (e) {
      const text = failoverErrorText(e);
      const quota = isQuotaExhaustedError(text);
      const invalid = !quota && isAuthInvalidError(text);
      if ((!quota && !invalid) || !pool.autoSwitchOnQuota || !current) throw e;

      // 1. mark the active account.
      markAccountStatus(current.id, quota ? "exhausted" : "invalid", text);

      // 2. next healthy standby account not tried yet (skip accounts whose
      //    live quota snapshot says the weekly quota is used up / session dead,
      //    and v0.13.7 accounts disabled via 禁用).
      const afterMark = ensureAccountPoolMigrated();
      const next = afterMark.accounts.find(
        (a) =>
          a.status === "standby" &&
          !a.disabled &&
          !tried.has(a.id) &&
          !isMuseQuotaExhausted(a.quota) &&
          a.quota?.sessionExpired !== true,
      );
      if (!next) {
        const total = afterMark.accounts.length;
        throw new ActionError(
          `账号池内 ${total} 个账号均已无可用额度或失效，请添加新账号或重置额度状态`,
          402,
          "MUSE_POOL_EXHAUSTED",
        );
      }

      // 3. close old Noise WS + cached VM session.
      resetDirectConnection("额度不足自动切换");
      // 4. switch active account (also mirrors cookies to Android CookieManager).
      switchActiveAccount(next.id);
      // Refresh cached auth status for the new account when a native bridge exists.
      if (hasNativeMuseBridge()) {
        void refreshMuseAuth().catch(() => undefined);
      }
      // 5. user-facing notice.
      const oldLabel = current.label || "当前账号";
      const message = quota
        ? `当前账号「${oldLabel}」额度不足，已自动切换到「${next.label}」并继续生成`
        : `当前账号「${oldLabel}」登录已失效，已自动切换到「${next.label}」并继续生成`;
      emitPoolNotice(message);
      try {
        opts?.onNotice?.(message);
      } catch {
        /* ignore */
      }
      try {
        opts?.onBeforeRetry?.(next.label);
      } catch {
        /* ignore */
      }
      // continue → retry the request on the new account.
    }
  }
  throw new Error("账号池切换次数已达上限（已停止，避免无限循环）");
}

// ---------------------------------------------------------------------------
// v0.9.0 Native OkHttp WebSocket bridge (Android WebView)
//
// WebView's JS `new WebSocket(...)` sends `Origin: file://`, a `; wv` UA and
// hides the HTTP upgrade status behind an opaque `onerror`. Inside the
// Android app we therefore route the Noise WS through `window.MuseAndroid`
// (`wsOpen` / `wsSendBinary` / `wsClose`; OkHttp 4.12 in NativeWsBridge.kt)
// and receive events through `window.__museWsEvent(...)`. Desktop, Electron
// and plain browsers keep the standard `new WebSocket(...)` fallback.
// ---------------------------------------------------------------------------

type WsListener = (ev: any) => void;
export type WsEventType = "open" | "message" | "close" | "error";

/** Minimal WebSocket surface shared by the browser WebSocket and NativeWsSocket. */
export interface MuseWsLike {
  binaryType: string;
  send(data: Uint8Array | ArrayBuffer | string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: WsEventType, listener: WsListener): void;
  removeEventListener(type: WsEventType, listener: WsListener): void;
}

type WsFailInfo = {
  status: number;
  message: string;
  bodySnippet: string;
  errorClass: string;
};

/** True when the Android activity exposes the native OkHttp WS bridge. */
export function hasNativeWsBridge(): boolean {
  try {
    if (typeof window === "undefined") return false;
    return typeof window.MuseAndroid?.wsOpen === "function";
  } catch {
    return false;
  }
}

const nativeWsSockets = new Map<string, NativeWsSocket>();
let nativeWsSeq = 0;

function bytesFromBase64(b64: string): ArrayBuffer {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  try {
    if (typeof atob === "function") {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
      return out.buffer as ArrayBuffer;
    }
  } catch {
    /* fall through to manual decoder */
  }
  const clean = b64.replace(/=+$/, "");
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    const idx = chars.indexOf(ch);
    if (idx < 0) throw new Error("invalid base64");
    buffer = (buffer << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(out).buffer as ArrayBuffer;
}

/** WebSocket-compatible wrapper over the Android OkHttp native bridge. */
class NativeWsSocket implements MuseWsLike {
  binaryType = "arraybuffer";
  private readonly connId: string;
  private readonly listeners: Record<WsEventType, Set<WsListener>> = {
    open: new Set(),
    message: new Set(),
    close: new Set(),
    error: new Set(),
  };
  private closedByClient = false;

  constructor(url: string, headers: Record<string, string>) {
    nativeWsSeq += 1;
    this.connId = `mws_${Date.now().toString(36)}_${nativeWsSeq}`;
    nativeWsSockets.set(this.connId, this);
    let host = "";
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      /* invalid URL: Kotlin side reports it as an error event */
    }
    const useCookie = host === MUSE_DIRECT_WS_HOST || host.endsWith(`.${MUSE_DIRECT_WS_HOST}`);
    try {
      window.MuseAndroid?.wsOpen?.(
        this.connId,
        url,
        JSON.stringify({ headers, useCookie }),
      );
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // Defer so listeners attached right after construction receive it.
      setTimeout(() => {
        this.dispatchError({ status: 0, message, bodySnippet: "", errorClass: "BridgeCallFailed" });
      }, 0);
    }
  }

  addEventListener(type: WsEventType, listener: WsListener): void {
    this.listeners[type].add(listener);
  }

  removeEventListener(type: WsEventType, listener: WsListener): void {
    this.listeners[type].delete(listener);
  }

  private fire(type: WsEventType, ev: unknown): void {
    for (const listener of Array.from(this.listeners[type])) {
      try {
        listener(ev);
      } catch {
        /* listener errors are ignored, like DOM event listeners */
      }
    }
  }

  private dispatchError(info: WsFailInfo): void {
    this.fire("error", { type: "error", ...info });
  }

  send(data: Uint8Array | ArrayBuffer | string): void {
    if (this.closedByClient) return;
    try {
      if (typeof data === "string") {
        window.MuseAndroid?.wsSendText?.(this.connId, data);
        return;
      }
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
      window.MuseAndroid?.wsSendBinary?.(this.connId, bytesToBase64(bytes));
    } catch (e) {
      this.dispatchError({
        status: 0,
        message: `发送失败：${e instanceof Error ? e.message : String(e)}`,
        bodySnippet: "",
        errorClass: "SendFailed",
      });
    }
  }

  close(code?: number, reason?: string): void {
    if (this.closedByClient) return;
    this.closedByClient = true;
    try {
      window.MuseAndroid?.wsClose?.(this.connId, code ?? 1000, reason ?? "");
    } catch {
      /* ignore */
    }
    // If the native close event never arrives (e.g. socket still connecting),
    // drop the registry entry after a short grace period.
    setTimeout(() => {
      if (nativeWsSockets.get(this.connId) === this) nativeWsSockets.delete(this.connId);
    }, 5000);
  }

  /** Called from window.__museWsEvent(connId, eventType, payloadJson). */
  handleNativeEvent(eventType: string, payloadJson: string): void {
    let payload: Record<string, unknown> = {};
    try {
      const parsed: unknown = payloadJson ? JSON.parse(payloadJson) : {};
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      /* keep empty payload */
    }
    if (eventType === "open") {
      this.fire("open", { type: "open" });
      return;
    }
    if (eventType === "binary") {
      const b64 = typeof payload.b64 === "string" ? payload.b64 : "";
      let data: ArrayBuffer = new ArrayBuffer(0);
      try {
        data = bytesFromBase64(b64);
      } catch {
        /* leave empty */
      }
      this.fire("message", { type: "message", data });
      return;
    }
    if (eventType === "text") {
      const text = typeof payload.text === "string" ? payload.text : "";
      this.fire("message", { type: "message", data: text });
      return;
    }
    if (eventType === "close") {
      nativeWsSockets.delete(this.connId);
      const code = typeof payload.code === "number" ? payload.code : 1006;
      const reason = typeof payload.reason === "string" ? payload.reason : "";
      this.fire("close", { type: "close", code, reason });
      return;
    }
    if (eventType === "error") {
      nativeWsSockets.delete(this.connId);
      const status = typeof payload.status === "number" ? payload.status : 0;
      const message = typeof payload.message === "string" ? payload.message : "";
      const bodySnippet = typeof payload.bodySnippet === "string" ? payload.bodySnippet : "";
      const errorClass = typeof payload.errorClass === "string" ? payload.errorClass : "";
      this.dispatchError({ status, message, bodySnippet, errorClass });
    }
  }
}

if (typeof window !== "undefined") {
  window.__museWsEvent = (connId: string, eventType: string, payloadJson: string) => {
    const sock = nativeWsSockets.get(connId);
    if (sock) sock.handleNativeEvent(eventType, payloadJson);
  };
}

function createNoiseSocket(url: string, headers: Record<string, string>): MuseWsLike {
  if (hasNativeWsBridge()) return new NativeWsSocket(url, headers);
  return new WebSocket(url) as unknown as MuseWsLike;
}

function normalizeWsError(ev: unknown): WsFailInfo {
  const o = (ev && typeof ev === "object" ? ev : {}) as Record<string, unknown>;
  const status = typeof o.status === "number" && Number.isFinite(o.status) ? o.status : 0;
  const message = typeof o.message === "string" ? o.message : "";
  const bodySnippet = typeof o.bodySnippet === "string" ? o.bodySnippet : "";
  const errorClass = typeof o.errorClass === "string" ? o.errorClass : "";
  if (status > 0) return { status, message, bodySnippet, errorClass };
  if (!message) {
    return {
      status: 0,
      message: hasNativeWsBridge()
        ? "WebSocket 连接出错"
        : "WebSocket 升级失败（WebView 未提供 HTTP 状态；常见为 VM 休眠网关 502、令牌过期或网络被拦）",
      bodySnippet,
      errorClass: errorClass || "WebSocketError",
    };
  }
  return { status, message, bodySnippet, errorClass };
}

/** Clean, secret-free diagnostic core: `HTTP <code> <message> (<bodySnippet>)`. */
function formatWsFailureCore(info: WsFailInfo, notaryAttached: boolean): string {
  const note = notaryAttached ? "已附 notary_token" : "未附 notary_token";
  const snippet = info.bodySnippet ? ` (${info.bodySnippet})` : "";
  if (info.status > 0) {
    const phrase = info.message ? ` ${info.message}` : "";
    return `HTTP ${info.status}${phrase}${snippet} · 本次握手${note}`;
  }
  const message = info.message || info.errorClass || "网络异常";
  const cls =
    info.errorClass && !message.includes(info.errorClass) ? ` [${info.errorClass}]` : "";
  return `${message}${cls}${snippet} · 本次握手${note}`;
}

function openNoiseWebSocket(
  wsUrl: string,
  opts: {
    /** Clean URL without notary_token, used on the single wake+retry. */
    fallbackUrl?: string;
    notaryAttached?: boolean;
    wake: () => Promise<void>;
    attempts?: number;
  },
): Promise<{ ws: MuseWsLike; send: CipherState; recv: CipherState; remoteStatic: Uint8Array }> {
  const attempts = Math.max(1, opts.attempts ?? 2);
  return new Promise((resolve, reject) => {
    let attempt = 0;
    let firstFailureCore = "";

    const tryOnce = (): void => {
      attempt += 1;
      const usingNotary = attempt === 1 && Boolean(opts.notaryAttached);
      const currentUrl = attempt === 1 ? wsUrl : (opts.fallbackUrl ?? wsUrl);
      let settled = false;
      let ws: MuseWsLike;
      try {
        // Keep Origin: https://muse.ai explicit for the native bridge (the
        // browser WebSocket cannot set headers; the bridge sets it as well).
        ws = createNoiseSocket(currentUrl, { Origin: "https://muse.ai" });
      } catch (e) {
        reject(new Error(`无法创建 WebSocket：${e instanceof Error ? e.message : String(e)}`));
        return;
      }
      ws.binaryType = "arraybuffer";

      const fail = (info: WsFailInfo): void => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        const core = formatWsFailureCore(info, usingNotary);
        if (attempt < attempts) {
          // A sleeping personal VM answers the upgrade with HTTP 502 until
          // /api/hatch/vm/wake is sent; 401/403/400 can mean the notary_token
          // was rejected. Wake the VM and retry once cleanly (without
          // notary_token when it had been attached).
          firstFailureCore = core;
          void opts
            .wake()
            .catch(() => undefined)
            .then(() => {
              setTimeout(tryOnce, 2000);
            });
          return;
        }
        const detail = firstFailureCore
          ? `WebSocket 升级失败：${core}（首次握手：${firstFailureCore}）`
          : `WebSocket 升级失败：${core}`;
        reject(new Error(detail));
      };

      const openTimer = setTimeout(
        () =>
          fail({
            status: 0,
            message: "WebSocket 连接超时（15s）",
            bodySnippet: "",
            errorClass: "Timeout",
          }),
        15000,
      );

      ws.addEventListener("error", (ev: unknown) => {
        clearTimeout(openTimer);
        fail(normalizeWsError(ev));
      });
      ws.addEventListener("close", (ev: { code?: number; reason?: string }) => {
        clearTimeout(openTimer);
        fail({
          status: 0,
          message: `WebSocket 在握手完成前被关闭（code ${ev.code ?? 1006}${ev.reason ? ` · ${ev.reason}` : ""}）`,
          bodySnippet: "",
          errorClass: "Closed",
        });
      });

      ws.addEventListener("open", () => {
        clearTimeout(openTimer);
        void (async () => {
          try {
            const result = await runNoiseHandshake(ws, usingNotary);
            if (settled) return;
            settled = true;
            resolve({ ws, ...result });
          } catch (e) {
            if (settled) return;
            settled = true;
            try {
              ws.close();
            } catch {
              /* ignore */
            }
            reject(e instanceof Error ? e : new Error(String(e)));
          }
        })();
      });
    };

    tryOnce();
  });
}

function runNoiseHandshake(
  ws: MuseWsLike,
  hasNotary = false,
): Promise<{
  send: CipherState;
  recv: CipherState;
  remoteStatic: Uint8Array;
}> {
  return new Promise((resolve, reject) => {
    const hs = new XxInitiator();
    const nonce = randomBytes(32);
    // msg1 payload: protobuf field-1 (bytes) wrap of a 32-byte client nonce:
    // tag 0x0a, length 0x20, then the nonce.
    const payload = concatBytes(Uint8Array.of(0x0a, 0x20), nonce);
    const msg1 = hs.writeMessage1(payload);

    const timer = setTimeout(() => {
      reject(new Error("Noise 握手等待服务端 msg2 超时（15s）"));
    }, 15000);

    let msg2Bytes: Uint8Array | null = null;
    const onMessage = (ev: MessageEvent): void => {
      try {
        const data = ev.data;
        const bytes =
          data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : ArrayBuffer.isView(data)
              ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
              : null;
        if (!bytes) return;
        msg2Bytes = bytes;
        clearTimeout(timer);
        ws.removeEventListener("message", onMessage);
        const msg2Payload = hs.readMessage2(bytes);
        void msg2Payload;
        const msg3 = hs.writeMessage3(new Uint8Array());
        ws.send(msg3.bytes);
        resolve({
          send: msg3.send,
          recv: msg3.recv,
          remoteStatic: msg3.remoteStatic,
        });
      } catch (e) {
        clearTimeout(timer);
        ws.removeEventListener("message", onMessage);
        const firstByte =
          msg2Bytes && msg2Bytes.length > 0
            ? `0x${msg2Bytes[0]!.toString(16).padStart(2, "0")}`
            : "none";
        const msg2Len = msg2Bytes?.length ?? 0;
        const stage = e instanceof NoiseHandshakeError ? e.stage : "frame";
        const hasKey = e instanceof NoiseHandshakeError ? String(e.hasKey) : "false";
        const core = e instanceof Error ? e.message : String(e);
        reject(
          new Error(
            `Noise msg2 解析失败：${core}（msg2Len=${msg2Len} firstByte=${firstByte} hasKey=${hasKey} stage=${stage} hasNotary=${hasNotary}）`,
          ),
        );
      }
    };
    ws.addEventListener("message", onMessage);
    ws.send(msg1);
  });
}

async function connectWithDiagnostics(
  onUpdate?: StepReporter,
): Promise<ActiveConnection> {
  const steps: MuseDirectStep[] = [];
  reportLast(steps, onUpdate);
  const push = (step: MuseDirectStep): void => {
    const idx = steps.findIndex((s) => s.id === step.id);
    if (idx >= 0) steps[idx] = step;
    else steps.push(step);
    steps.sort((a, b) => a.index - b.index);
    reportLast(steps, onUpdate);
  };

  const boot = await bootstrapDirectSession(push);

  // ---- 4. Noise WS ---------------------------------------------------------
  const t3 = Date.now();
  let sock: { ws: MuseWsLike; send: CipherState; recv: CipherState; remoteStatic: Uint8Array };
  try {
    sock = await openNoiseWebSocket(boot.wsUrl, {
      fallbackUrl: boot.wsUrlNoNotary,
      notaryAttached: boot.notary,
      wake: async () => {
        await museApiRequest("POST", "/api/hatch/vm/wake", {
          vm_id: boot.vmId,
          retry_count: 1,
        });
      },
    });
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    const step: MuseDirectStep = {
      id: "noiseWs",
      index: 4,
      label: stepLabel(4, "noiseWs"),
      status: "err",
      detail,
      ms: Date.now() - t3,
    };
    push(step);
    throw new DirectBootstrapError(`Noise WS：${step.detail}`, step);
  }
  const wsStep: MuseDirectStep = {
    id: "noiseWs",
    index: 4,
    label: stepLabel(4, "noiseWs"),
    status: "ok",
    detail: `WebSocket 已连接 · ${MUSE_DIRECT_NOISE_SUITE} 握手完成（远端静态公钥 ${bytesToBase64(sock.remoteStatic).slice(0, 12)}…）${boot.notary ? " · 已附 notary_token" : " · 未附 notary_token"}`,
    ms: Date.now() - t3,
  };
  push(wsStep);

  const gateway = new DirectGateway(boot.vmId, sock.ws, sock.send, sock.recv, () => {
    if (activeConnection?.gateway === gateway) activeConnection = null;
  });

  // ---- 5. application-level probe over the tunnel -------------------------
  const t4 = Date.now();
  try {
    const probe = await gateway.requestJson(
      "GET",
      "/chat/history?limit=1",
      undefined,
      20000,
    );
    if (probe.status >= 200 && probe.status < 300) {
      push({
        id: "appProbe",
        index: 5,
        label: stepLabel(5, "appProbe"),
        status: "ok",
        detail: `GET /chat/history?limit=1 → HTTP ${probe.status} · 收到 ${probe.bytes.length} 字节，通道可用`,
        httpStatus: probe.status,
        ms: Date.now() - t4,
      });
    } else {
      push({
        id: "appProbe",
        index: 5,
        label: stepLabel(5, "appProbe"),
        status: "warn",
        detail: `GET /chat/history?limit=1 → HTTP ${probe.status}${probe.text ? `（${excerpt(probe.text)}）` : ""}`,
        httpStatus: probe.status,
        ms: Date.now() - t4,
      });
    }
  } catch (e) {
    push({
      id: "appProbe",
      index: 5,
      label: stepLabel(5, "appProbe"),
      status: "warn",
      detail: `通道自检请求失败：${e instanceof Error ? e.message : String(e)}`,
      ms: Date.now() - t4,
    });
  }

  const conn: ActiveConnection = {
    gateway,
    steps,
    testedAt: Date.now(),
    vmId: boot.vmId,
  };
  activeConnection = conn;
  return conn;
}

function reportLast(steps: MuseDirectStep[], onUpdate?: StepReporter): void {
  lastSteps = steps.map((s) => ({ ...s }));
  if (onUpdate) {
    try {
      onUpdate(lastSteps.map((s) => ({ ...s })));
    } catch {
      /* listener errors ignored */
    }
  }
}

async function ensureDirectGateway(
  onUpdate?: StepReporter,
): Promise<DirectGateway> {
  if (activeConnection && !activeConnection.gateway.isClosed) {
    return activeConnection.gateway;
  }
  if (!connectInFlight) {
    connectInFlight = connectWithDiagnostics(onUpdate).finally(() => {
      connectInFlight = null;
    });
  } else if (onUpdate) {
    onUpdate(lastSteps.map((s) => ({ ...s })));
  }
  const conn = await connectInFlight;
  return conn.gateway;
}

/**
 * 「测试直连通道」: runs the full live bootstrap + Noise XX handshake +
 * channel probe on this device and returns step-by-step diagnostics.
 */
export async function testMuseDirectChannel(
  onUpdate?: StepReporter,
): Promise<MuseDirectTestResult> {
  const started = Date.now();
  try {
    connectInFlight = null;
    if (activeConnection && !activeConnection.gateway.isClosed) {
      // Re-run diagnostics fresh: close the old socket first.
      activeConnection.gateway.close();
      activeConnection = null;
    }
    const conn = await connectWithDiagnostics(onUpdate);
    const criticalOk = conn.steps
      .filter((s) => s.id !== "appProbe")
      .every((s) => s.status === "ok");
    const probe = conn.steps.find((s) => s.id === "appProbe");
    const ok = criticalOk && probe?.status === "ok";
    const summary = !criticalOk
      ? `直连通道未打通：${conn.steps.find((s) => s.status === "err")?.detail ?? "未知错误"}`
      : ok
        ? `直连通道可用（VM ${conn.vmId}，Noise XX 握手 + 通道自检均通过）`
        : `Noise XX 握手成功，但通道自检未通过：${probe?.detail ?? ""}`;
    return { ok, testedAt: started, vmId: conn.vmId, steps: conn.steps, summary };
  } catch (e) {
    const step = e instanceof DirectBootstrapError ? e.step : undefined;
    if (step && !lastSteps.some((s) => s.id === step.id)) {
      lastSteps = [...lastSteps, step];
    }
    const summary =
      e instanceof Error ? e.message : `直连通道测试失败：${String(e)}`;
    return {
      ok: false,
      testedAt: started,
      steps: lastSteps.map((s) => ({ ...s })),
      summary,
    };
  }
}

// ---------------------------------------------------------------------------
// Media extraction from chat events (generated images/videos/files)
// ---------------------------------------------------------------------------

export type DirectMediaRef = {
  rawPath: string;
  mime: string;
  kind: "image" | "video" | "audio" | "file";
  title?: string;
  /** v0.10.4: absolute external https URL (downloaded via fetch, not the VM). */
  remoteUrl?: string;
  /** v0.10.4: inline data: URL (already self-contained). */
  dataUrl?: string;
};

const MEDIA_EXT_PATTERN =
  "png|jpe?g|webp|gif|bmp|mp4|webm|mov|m4v|mp3|wav|m4a|ogg|aac";
const MEDIA_URL_END_RE = new RegExp(
  `\\.(?:${MEDIA_EXT_PATTERN})(?:[?#][^\\s"'<>]*)?$`,
  "i",
);
const MEDIA_URL_RE = /https?:\/\/[^\s"'<>]+/gi;

type MediaKind = DirectMediaRef["kind"];

function guessMimeFromPath(path: string): string {
  const lower = path.toLowerCase().split(/[?#]/, 1)[0] ?? path.toLowerCase();
  if (/\.(png)$/.test(lower)) return "image/png";
  if (/\.(jpg|jpeg)$/.test(lower)) return "image/jpeg";
  if (/\.(webp)$/.test(lower)) return "image/webp";
  if (/\.(gif)$/.test(lower)) return "image/gif";
  if (/\.(bmp)$/.test(lower)) return "image/bmp";
  if (/\.(mp4|m4v)$/.test(lower)) return "video/mp4";
  if (/\.(webm)$/.test(lower)) return "video/webm";
  if (/\.(mov)$/.test(lower)) return "video/quicktime";
  if (/\.(mp3)$/.test(lower)) return "audio/mpeg";
  if (/\.(wav)$/.test(lower)) return "audio/wav";
  if (/\.(m4a|aac)$/.test(lower)) return "audio/mp4";
  if (/\.(ogg)$/.test(lower)) return "audio/ogg";
  return "application/octet-stream";
}

function mediaKindFromMime(mime: string): MediaKind {
  const m = mime.toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "file";
}

function mediaKindFromHint(hint: string): MediaKind {
  const h = hint.toLowerCase();
  if (!h) return "file";
  if (h === "video" || h === "image" || h === "audio") return h;
  if (h.startsWith("video/") || /video/.test(h)) return "video";
  if (h.startsWith("image/") || /image|photo|picture|poster|thumb/.test(h)) return "image";
  if (h.startsWith("audio/") || /audio|voice|music|sound/.test(h)) return "audio";
  return "file";
}

function normalizeWorkspacePath(raw: string): string {
  let p = raw.trim();
  p = p.replace(/^sandbox:\/\//i, "");
  p = p.replace(/^\/?workspace\//i, "workspace/");
  p = p.replace(/^\/+/, "");
  return p;
}

function workspacePathFromUrl(url: string): string {
  const idx = url.indexOf("/media/raw/");
  if (idx >= 0) {
    const rest = url.slice(idx + "/media/raw/".length).split(/[?#]/, 1)[0] ?? "";
    try {
      return normalizeWorkspacePath(decodeURIComponent(rest));
    } catch {
      return normalizeWorkspacePath(rest);
    }
  }
  return "";
}

function safePathForRequest(path: string): string {
  return path
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function trimUrlPunctuation(raw: string): string {
  let url = raw.trim();
  while (/[.,;:!?)\]}>，。；：！？）】」』]$/.test(url)) {
    url = url.slice(0, -1);
  }
  return url;
}

function pushMediaRef(out: DirectMediaRef[], ref: DirectMediaRef): void {
  if (!ref.rawPath) return;
  if (ref.kind === "file") return;
  if (out.some((o) => o.rawPath === ref.rawPath)) return;
  out.push(ref);
}

/** Classify one candidate string (sandbox path, /media path, http URL or data URL). */
function pushMediaCandidate(
  out: DirectMediaRef[],
  raw: string,
  mimeHint: string,
  title: string | undefined,
  kindHint: MediaKind,
): void {
  const candidate = raw.trim();
  if (!candidate || candidate.length > 4_000_000) return;
  // Inline data URL (e.g. data:video/mp4;base64,… from a widget / tool result).
  if (/^data:(?:image|video|audio)\//i.test(candidate)) {
    const mime = candidate.slice(5, candidate.indexOf(";") >= 0 ? candidate.indexOf(";") : candidate.indexOf(","));
    const resolvedMime = mediaKindFromMime(mime) !== "file" ? mime : mimeHint || "application/octet-stream";
    pushMediaRef(out, {
      rawPath: candidate,
      mime: resolvedMime,
      kind: mediaKindFromMime(resolvedMime),
      dataUrl: candidate,
      ...(title ? { title } : {}),
    });
    return;
  }
  // sandbox://workspace/… path.
  if (/^sandbox:\/\//i.test(candidate)) {
    const wp = normalizeWorkspacePath(candidate);
    if (!/workspace\//i.test(wp)) return;
    const mime = mimeHint || guessMimeFromPath(wp);
    pushMediaRef(out, {
      rawPath: `/media/raw/${wp}`,
      mime,
      kind: mediaKindFromMime(mime),
      ...(title ? { title } : {}),
    });
    return;
  }
  // Absolute http(s) URL.
  if (/^https?:\/\//i.test(candidate)) {
    const url = trimUrlPunctuation(candidate);
    let pathname = url;
    let host = "";
    try {
      const parsed = new URL(url);
      host = parsed.hostname.toLowerCase();
      pathname = parsed.pathname + parsed.search;
    } catch {
      pathname = url;
    }
    const isVmMedia = /(?:^|\.)metaaivm\.com$/i.test(host) || /\/media\/raw\//i.test(url);
    if (isVmMedia && /\/media\/raw\//i.test(url)) {
      const wp = workspacePathFromUrl(url);
      if (wp) {
        const mime = mimeHint || guessMimeFromPath(wp);
        pushMediaRef(out, {
          rawPath: `/media/raw/${wp}`,
          mime,
          kind: mediaKindFromMime(mime),
          ...(title ? { title } : {}),
        });
        return;
      }
    }
    const extMime = guessMimeFromPath(pathname);
    const hasMediaExt = MEDIA_URL_END_RE.test(url);
    const hintKind = mediaKindFromMime(mimeHint) !== "file" ? mediaKindFromMime(mimeHint) : kindHint;
    if (!hasMediaExt && !mimeHint && kindHint === "file") return;
    const mime = mimeHint || (hasMediaExt ? extMime : "");
    const kind = mediaKindFromMime(mime) !== "file" ? mediaKindFromMime(mime) : hasMediaExt ? mediaKindFromMime(extMime) : hintKind;
    if (kind === "file") return;
    pushMediaRef(out, {
      rawPath: url,
      remoteUrl: url,
      mime: mime || extMime,
      kind,
      ...(title ? { title } : {}),
    });
    return;
  }
  // Gateway path `/media/…` (with or without `raw/`).
  if (/^\/media\//i.test(candidate)) {
    const clean = candidate.split(/[?#]/, 1)[0] ?? candidate;
    const mime = mimeHint || guessMimeFromPath(clean);
    pushMediaRef(out, {
      rawPath: clean,
      mime,
      kind: mediaKindFromMime(mime),
      ...(title ? { title } : {}),
    });
    return;
  }
  // Bare `workspace/…` relative path.
  if (/^workspace\//i.test(candidate)) {
    const wp = normalizeWorkspacePath(candidate);
    const mime = mimeHint || guessMimeFromPath(wp);
    pushMediaRef(out, {
      rawPath: `/media/raw/${wp}`,
      mime,
      kind: mediaKindFromMime(mime),
      ...(title ? { title } : {}),
    });
  }
}

function extractMediaRefs(value: unknown, out: DirectMediaRef[], depth = 0, contextHint = ""): void {
  if (depth > 10 || value == null) return;
  if (typeof value === "string") {
    // 1) Inline data: media URLs.
    const dataRe = /data:(?:image|video|audio)\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi;
    let m: RegExpExecArray | null;
    while ((m = dataRe.exec(value)) !== null) {
      pushMediaCandidate(out, m[0], "", undefined, "file");
    }
    // 2) sandbox:// / workspace/… paths.
    const re = new RegExp(
      `(?:sandbox:\\/\\/)?(?:workspace\\/[A-Za-z0-9._/~\\- ]+?\\.(?:${MEDIA_EXT_PATTERN}))`,
      "gi",
    );
    while ((m = re.exec(value)) !== null) {
      const norm = normalizeWorkspacePath(m[0]);
      const mime = guessMimeFromPath(norm);
      pushMediaRef(out, {
        rawPath: `/media/raw/${norm}`,
        mime,
        kind: mediaKindFromMime(mime),
      });
    }
    // 3) Absolute http(s) URLs (only when they end in a media extension, or
    //    point at a VM /media/raw/ path). Unrelated links are ignored.
    MEDIA_URL_RE.lastIndex = 0;
    const urls: string[] = [];
    while ((m = MEDIA_URL_RE.exec(value)) !== null) {
      const url = trimUrlPunctuation(m[0]);
      urls.push(url);
      pushMediaCandidate(out, url, "", undefined, "file");
    }
    // 4) Bare `/media/…` paths (strip http URLs first so CDN links do not
    //    also parse as a gateway path).
    const withoutUrls = urls.length ? value.replace(MEDIA_URL_RE, " ") : value;
    const mediaPathRe = new RegExp(
      `(\\/media\\/(?:raw\\/)?[A-Za-z0-9._~\\/%+-]+?\\.(?:${MEDIA_EXT_PATTERN}))(?=$|[\\s"'<>\\])},;?&#])`,
      "gi",
    );
    while ((m = mediaPathRe.exec(withoutUrls)) !== null) {
      pushMediaCandidate(out, m[1] ?? m[0], "", undefined, "file");
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) extractMediaRefs(item, out, depth + 1, contextHint);
    return;
  }
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    // Resource-like objects from the agent (`images[]`, `videos[]`, `file`).
    const variants = o.variants as Record<string, unknown> | undefined;
    const original =
      variants && typeof variants === "object"
        ? pickString(variants, ["original", "raw", "url", "src"])
        : "";
    const directPath = pickString(o, [
      "path",
      "sandbox_path",
      "sandboxPath",
      "workspace_path",
      "filename",
    ]);
    const urlField = pickString(o, [
      "video_url",
      "videoUrl",
      "download_url",
      "downloadUrl",
      "media_url",
      "mediaUrl",
      "original_url",
      "originalUrl",
      "url",
      "src",
      "href",
    ]);
    const mime = pickString(o, ["mime", "mime_type", "mimeType", "content_type", "contentType"]);
    const title = pickString(o, ["title", "name", "filename", "display_name", "label"]);
    let fieldKind: MediaKind = "file";
    if (typeof o.video_url === "string" || typeof o.videoUrl === "string") fieldKind = "video";
    else if (typeof o.image_url === "string" || typeof o.imageUrl === "string") fieldKind = "image";
    else if (typeof o.audio_url === "string" || typeof o.audioUrl === "string") fieldKind = "audio";
    const objKindHint: MediaKind =
      mediaKindFromMime(mime) !== "file"
        ? mediaKindFromMime(mime)
        : fieldKind !== "file"
          ? fieldKind
          : mediaKindFromHint(contextHint);
    const candidate = original || urlField || directPath;
    if (candidate) {
      pushMediaCandidate(out, candidate, mime, title || undefined, objKindHint);
    }
    // Keep the `path`/`sandbox_path` route even when a direct URL field also
    // exists but was an unrelated link.
    if (directPath && directPath !== candidate) {
      pushMediaCandidate(out, directPath, mime, title || undefined, objKindHint);
    }
    for (const [key, v] of Object.entries(o)) {
      const childHint = keyHintForField(key) || contextHint;
      extractMediaRefs(v, out, depth + 1, childHint);
    }
  }
}

function keyHintForField(key: string): MediaKind | "" {
  const k = key.toLowerCase();
  if (/video|clip|film|movie/.test(k)) return "video";
  if (/image|photo|picture|poster|thumbnail|thumb/.test(k)) return "image";
  if (/audio|voice|music|sound/.test(k)) return "audio";
  return "";
}

// ---------------------------------------------------------------------------
// Chat turn over the direct gateway
// ---------------------------------------------------------------------------

type AskMuseOptions = {
  timeoutMs?: number;
  completeSettleMs?: number;
  stopWhen?: (media: DirectMediaRef[]) => boolean;
  onDelta?: (delta: string) => void;
  onAssistantMessage?: (msg: { messageId: string; text: string }) => void;
  onMedia?: (media: DirectMediaRef[]) => void;
  signal?: AbortSignal;
  timezone?: string;
  sessionId?: string;
  firstDeltaTimeoutMs?: number;
  /**
   * v0.14.13: real reference-image attachments sent in the SAME
   * `/chat/stream` turn as `items: [{type:"image", filename, mime_type,
   * data_base64}…, {type:"text", text}]`. When present they are verified
   * before sending; a broken attachment aborts instead of falling back to
   * text-only generation.
   */
  images?: ResolvedRefImage[];
};

type AskMuseResult = {
  text: string;
  messageId: string;
  /** v0.11.4: assistant reply message ids seen in this turn (attribution). */
  assistantMessageIds?: string[];
  media: DirectMediaRef[];
  durationMs: number;
  followUps: string[];
};

function resolveTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
  } catch {
    return "Asia/Shanghai";
  }
}

function extractTranscriptText(payload: Record<string, unknown>): string {
  const transcript = payload.transcript as Record<string, unknown> | undefined;
  const messages = (transcript?.messages ?? []) as Record<string, unknown>[];
  if (!Array.isArray(messages)) return "";
  return messages
    .filter((message) => {
      const role = message.role ?? message.sender ?? message.author;
      return typeof role !== "string" || role === "assistant";
    })
    .flatMap((message) => {
      const content = (message.content ?? []) as Record<string, unknown>[];
      if (!Array.isArray(content)) return [];
      return content
        .filter((block) => block && block.type === "text" && typeof block.text === "string")
        .map((block) => block.text as string);
    })
    .join("");
}

/**
 * Send one message to the user's own Muse personal chat over the direct
 * gateway and collect the reply (deltas → final text) plus any generated
 * media references (`sandbox://workspace/...` images/videos/files).
 */
export async function askMuseDirect(
  text: string,
  opts: AskMuseOptions = {},
): Promise<AskMuseResult> {
  const gateway = await ensureDirectGateway();
  await gateway.ensureChatReady();
  const clientId = gateway.getOrCreateClientId();
  return gateway.runChatTurn(async () => {
    if (gateway.isClosed) throw new Error(`直连通道已断开：${gateway.closeDetail}`);
    const started = Date.now();
    const timeoutMs = opts.timeoutMs ?? 180000;
    const completeSettleMs = opts.completeSettleMs ?? 0;
    const deadline = started + timeoutMs;

    let streamText = "";
    let finalText = "";
    let completed = false;
    let completedAt = 0;
    let finishEarly = false;
    let messageId = "";
    let streamMsgId = "";
    const media: DirectMediaRef[] = [];
    const followUps: string[] = [];
    const seenMessageIds = new Set<string>();
    const seenFollowTexts = new Set<string>();
    let wake: (() => void) | null = null;
    let streamError = "";
    // v0.14.14: an image-bearing /chat/stream rejection is ALWAYS fatal — it
    // can never be swallowed into a silent text-only generation.
    let streamFatal = false;
    let lastRequestError = "";

    const notify = (): void => {
      const w = wake;
      wake = null;
      w?.();
    };

    // v0.9.3: an assistant message after the first reply is a distinct
    // follow-up (async generation delivery), not a replacement of the text.
    const appendFinal = (final: string, mid = ""): void => {
      if (!final) return;
      if (mid) {
        if (seenMessageIds.has(mid) && final !== finalText && !followUps.includes(final)) return;
      }
      if (finalText) {
        if (final === finalText) return;
        if (seenFollowTexts.has(final)) return;
        if (mid) seenMessageIds.add(mid);
        seenFollowTexts.add(final);
        followUps.push(final);
        opts.onAssistantMessage?.({ messageId: mid || randomUuid(), text: final });
        return;
      }
      if (final.startsWith(streamText)) {
        const suffix = final.slice(streamText.length);
        if (suffix) opts.onDelta?.(suffix);
      }
      streamText = final;
      finalText = final;
      if (mid) seenMessageIds.add(mid);
    };

    const registerMedia = (payload: Record<string, unknown>): void => {
      const before = media.length;
      extractMediaRefs(payload, media);
      if (media.length > before) opts.onMedia?.(media.slice(before));
    };

    const listener = (obj: Record<string, unknown>): void => {
      const tsMs = typeof obj.ts_ms === "number" ? obj.ts_ms : 0;
      if (tsMs > 0 && tsMs < started - 5000) return;
      const ev = typeof obj.event === "string" ? obj.event : "";
      const payload =
        obj.payload && typeof obj.payload === "object"
          ? (obj.payload as Record<string, unknown>)
          : {};
      // Proactive pushes / background chatter are not replies. v0.9.3: once
      // the first reply arrived, Muse may send async generation follow-ups
      // carrying reply_to_message_id — accept those during the settle wait.
      const replyTo = obj.reply_to_message_id ?? payload.reply_to_message_id;
      const hasReplyTo = typeof replyTo === "string" && replyTo.trim().length > 0;
      if (ev === "delta.presentation" || ev === "widget.state_updated" || ev === "task.status") {
        // v0.11.4: another parallel job's presentation carries its own
        // reply_to_message_id — never attach it to this turn.
        const target = eventReplyTarget(obj);
        if (target && messageId && target !== messageId && !seenMessageIds.has(target)) return;
        registerMedia(payload);
        if (opts.stopWhen?.(media)) {
          finishEarly = true;
          notify();
        }
        return;
      }
      if (hasReplyTo && !completed) return;
      if (ev === "delta.text_append") {
        const delta = payload.text ?? payload.delta;
        if (typeof delta === "string" && delta) {
          const mid = pickString(payload, ["message_id", "messageId", "id"]);
          if (mid && streamMsgId && mid !== streamMsgId && streamText) {
            const prev = streamText;
            streamText = "";
            appendFinal(prev, streamMsgId);
          }
          if (mid) streamMsgId = mid;
          streamText += delta;
          opts.onDelta?.(delta);
          notify();
        }
      } else if (ev === "delta.message_done") {
        const transcriptText = extractTranscriptText(payload);
        registerMedia(payload);
        const mid = pickString(payload, ["message_id", "messageId", "id"]);
        if (transcriptText) appendFinal(transcriptText, mid);
        if (transcriptText) {
          if (!completed) completed = true;
          completedAt = Date.now();
        }
        notify();
      } else if (ev === "message.assistant") {
        const t = payload.display_text ?? payload.content ?? payload.text ?? "";
        const mid = pickString(payload, ["message_id", "messageId", "id"]);
        registerMedia(payload);
        if (typeof t === "string" && t) {
          appendFinal(t, mid);
          if (!completed) completed = true;
          completedAt = Date.now();
        }
        notify();
      }
    };

    const removeListener = gateway.addChatListener(listener);
    try {
      // The web client sends `items` + node_id + capabilities (muse-cli
      // PROTOCOL.md “Quoting a message”); `message` is accepted by older
      // builds as well, so send both for resilience.
      // v0.14.13: reference images ride in the SAME items array as real
      // image attachments (Muse ignores the top-level `message` when images
      // are attached, so the text MUST also be an item).
      const attachedImages = Array.isArray(opts.images) ? opts.images : [];
      if (attachedImages.length && !text.trim()) {
        throw new Error("带参考图的请求必须同时附带文字提示词");
      }
      verifyChatImageBudget(attachedImages, utf8Encode(text).length);
      const items = buildChatStreamItems(text, attachedImages);
      verifyChatStreamItemsForImages(items, attachedImages.length, text);
      const body: Record<string, unknown> = {
        items,
        message: text,
        node_id: clientId,
        capabilities: CHAT_CAPABILITIES,
        timezone: opts.timezone ?? resolveTimezone(),
      };
      if (opts.sessionId) body.session_id = opts.sessionId;

      let aborted = Boolean(opts.signal?.aborted);
      const onAbort = (): void => {
        aborted = true;
        notify();
      };
      if (!aborted) opts.signal?.addEventListener("abort", onAbort);

      void gateway
        .requestJson("POST", "/chat/stream", body, attachedImages.length ? 120000 : 60000)
        .then((res) => {
          if (res.status >= 400) {
            if (attachedImages.length > 0) {
              // v0.14.14: crisp diagnostic — exact HTTP status, error snippet,
              // attachments sent vs echoed — and a fatal abort (never silent
              // fallback to text-only).
              const dataObj = res.data && typeof res.data === "object" ? res.data : null;
              const echoed = extractAttachmentsEcho(dataObj);
              const reason =
                dataObj && typeof (dataObj as Record<string, unknown>).error === "string"
                  ? String((dataObj as Record<string, unknown>).error)
                  : "";
              streamError = buildChatStreamRejectionDetail({
                status: res.status,
                bodyText: res.text,
                sentImages: attachedImages.length,
                echoedImages: echoed,
                reason,
              });
              streamFatal = true;
              notify();
              return;
            }
            const errBody = res.text ? excerpt(res.text, 300) : "";
            streamError = `Muse 直连返回 HTTP ${res.status}${errBody ? `：${errBody}` : ""}`;
            notify();
            return;
          }
          if (res.data && typeof res.data === "object") {
            const data = res.data as Record<string, unknown>;
            const mid = data.message_id;
            if (typeof mid === "string") messageId = mid;
            const errVal = data.error;
            if (typeof errVal === "string" && errVal.trim() && !mid) {
              if (attachedImages.length > 0) {
                streamError = buildChatStreamRejectionDetail({
                  status: res.status,
                  bodyText: res.text,
                  sentImages: attachedImages.length,
                  echoedImages: extractAttachmentsEcho(data),
                  reason: errVal.trim(),
                });
                streamFatal = true;
              } else {
                streamError = errVal.trim();
              }
              notify();
            }
            // v0.14.13/14: if the server echoes an attachments list, it must
            // carry every reference image we sent. Fewer echoed → abort with
            // sent vs echoed detail (never silently continue).
            if (attachedImages.length) {
              const echo = checkAttachmentsEcho(attachedImages.length, data);
              if (!echo.ok) {
                streamError = `${echo.message}（已发送 ${attachedImages.length} 张，服务端回显 ${echo.echoed ?? 0} 张）。已取消这次生成，不会用纯文字代替参考图。`;
                streamFatal = true;
                notify();
              }
            }
          }
        })
        .catch((e) => {
          lastRequestError = e instanceof Error ? e.message : String(e);
        });

      // Wait loop: one pending promise re-armed by events / short timers.
      while (Date.now() < deadline) {
        if (aborted) throw new Error("已停止直连对话");
        // v0.9.6: /chat/stream rejected (429 / quota / 401 …) with no reply yet.
        // v0.14.14: an image-bearing rejection (streamFatal) always aborts —
        // even if some text arrived — so it can never silently become a
        // text-only generation.
        if (streamError && (streamFatal || (!completed && !streamText && media.length === 0))) {
          throw new Error(streamError);
        }
        if (finishEarly) break;
        // v0.10.4: the WS dropped after Muse already replied with text — return
        // right away so the caller's async wait can reconnect for the video.
        if (gateway.isClosed && completed) break;
        if (completed) {
          if (completeSettleMs <= 0) break;
          if (Date.now() - completedAt >= completeSettleMs) break;
        }
        const waitMs = Math.min(
          1000,
          completed
            ? Math.max(50, completeSettleMs - (Date.now() - completedAt))
            : Math.max(50, deadline - Date.now()),
        );
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            if (wake === resolve) wake = null;
            resolve();
          }, waitMs);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      opts.signal?.removeEventListener("abort", onAbort);

      const replyText = finalText || streamText;
      if (!replyText && media.length === 0 && Date.now() >= deadline) {
        throw new Error(
          `等待 Muse 回复超时（${Math.round(timeoutMs / 1000)}s）${lastRequestError ? `：${lastRequestError}` : ""}`,
        );
      }
      return {
        text: replyText,
        messageId: messageId || randomUuid(),
        assistantMessageIds: Array.from(seenMessageIds),
        media,
        durationMs: Date.now() - started,
        followUps,
      };
    } finally {
      removeListener();
    }
  });
}

const MEDIA_DOWNLOAD_RETRIES = 2;

function downloadTimeoutFor(ref: DirectMediaRef): number {
  // Videos / audio get a generous 3-minute window; images 2 minutes.
  return ref.kind === "video" || ref.kind === "audio" ? 180000 : 120000;
}

function isConnectionDropError(message: string): boolean {
  return /直连通道已断开|WebSocket 已关闭|stream reset|直连请求超时|WebSocket 连接出错|BAD_DECRYPT/i.test(
    message,
  );
}

async function downloadRemoteMedia(ref: DirectMediaRef): Promise<string> {
  const url = ref.remoteUrl || ref.rawPath;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), downloadTimeoutFor(ref));
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`下载生成文件失败（HTTP ${res.status}）`);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!buf.length) throw new Error("下载生成文件失败（文件为空）");
    const header = (res.headers.get("content-type") || "").split(";", 1)[0]?.trim() ?? "";
    const pathPart = url.split(/[?#]/, 1)[0] ?? url;
    const mime = header && header !== "application/octet-stream" ? header : ref.mime || guessMimeFromPath(pathPart);
    return await externalizeMediaUrl(
      `data:${mime || "application/octet-stream"};base64,${bytesToBase64(buf)}`,
    );
  } catch (e) {
    if ((e as { name?: string } | null)?.name === "AbortError") {
      throw new Error(`下载生成文件超时（${Math.round(downloadTimeoutFor(ref) / 1000)}s）`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadWorkspaceMedia(
  gateway: (Pick<DirectGateway, "request"> & { isClosed?: boolean }) | null,
  ref: DirectMediaRef,
): Promise<string> {
  if (ref.dataUrl) return externalizeMediaUrl(ref.dataUrl);
  if (ref.remoteUrl && !ref.rawPath.startsWith("/media/")) return downloadRemoteMedia(ref);
  let gw: (Pick<DirectGateway, "request"> & { isClosed?: boolean }) | null = gateway;
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= MEDIA_DOWNLOAD_RETRIES; attempt += 1) {
    if (!gw || gw.isClosed) {
      gw = await reconnectDirectGateway();
      if (!gw) {
        lastError = new Error("直连通道已断开，重连失败，生成的文件没能下载");
        break;
      }
    }
    try {
      const res = await gw.request(
        "GET",
        safePathForRequest(ref.rawPath),
        undefined,
        undefined,
        downloadTimeoutFor(ref),
      );
      if (res.status === 0) {
        throw new Error("直连通道已断开（下载中连接中断）");
      }
      if (res.status < 200 || res.status >= 300) {
        throw new Error(
          `下载生成文件失败（${ref.rawPath} → HTTP ${res.status}${res.bodyText ? `：${excerpt(res.bodyText, 80)}` : ""}）`,
        );
      }
      const headerMime = sniffContentType(res.headers);
      const mime = headerMime && headerMime !== "application/octet-stream" ? headerMime : ref.mime;
      const dataUrl = `data:${mime || "application/octet-stream"};base64,${bytesToBase64(res.bodyBytes)}`;
      // v0.10.4: large media goes to IndexedDB as a tiny idb-media:// ref so
      // it never overflows localStorage's ~5 MB quota.
      return await externalizeMediaUrl(dataUrl);
    } catch (e) {
      lastError = e;
      const message = e instanceof Error ? e.message : String(e);
      if (!isConnectionDropError(message) || attempt >= MEDIA_DOWNLOAD_RETRIES) throw e;
      gw = null; // force reconnect + retry the download on a fresh socket
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(String(lastError ?? "下载生成文件失败"));
}

// ---------------------------------------------------------------------------
// Direct-mode agent store (pending / reply messages for the Agent panel)
// ---------------------------------------------------------------------------

type DirectAgentMessage = {
  id: string;
  canvasId: string;
  sessionId: string;
  runId: string | null;
  role: "user" | "agent" | "progress";
  content: string;
  attachments: unknown[];
  references: unknown[];
  settings: Record<string, unknown> | null;
  createdAt: string;
};

type DirectAgentRun = {
  id: string;
  canvasId: string;
  sessionId: string;
  userMessageId: string;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  mode: string;
  progress: string;
  error: string;
  createdAt: string;
  updatedAt: string;
  // v0.9.3: honest direct-mode autopilot state (nodes/media really created).
  direct?: DirectRunMeta | null;
};

type DirectAgentSession = {
  id: string;
  canvasId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

type DirectAgentStore = {
  sessions: DirectAgentSession[];
  messages: DirectAgentMessage[];
  runs: DirectAgentRun[];
};

function readAgentStore(): DirectAgentStore {
  const storage = safeStorage();
  const empty: DirectAgentStore = { sessions: [], messages: [], runs: [] };
  if (!storage) return empty;
  try {
    const raw = storage.getItem(DIRECT_AGENT_STORE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<DirectAgentStore> | null;
    if (!parsed || typeof parsed !== "object") return empty;
    return {
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      runs: Array.isArray(parsed.runs) ? parsed.runs : [],
    };
  } catch {
    return empty;
  }
}

function writeAgentStore(store: DirectAgentStore): void {
  const storage = safeStorage();
  if (!storage) return;
  store.sessions = store.sessions.slice(-60);
  store.messages = store.messages.slice(-300);
  store.runs = store.runs.slice(-120);
  try {
    storage.setItem(DIRECT_AGENT_STORE_KEY, JSON.stringify(store));
  } catch {
    /* quota: keep going in memory */
  }
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function toPublicMessage(m: DirectAgentMessage): Record<string, unknown> {
  return {
    id: m.id,
    sessionId: m.sessionId,
    runId: m.runId,
    role: m.role,
    content: m.content,
    attachments: m.attachments,
    references: m.references,
    settings: m.settings,
    createdAt: m.createdAt,
  };
}

function toPublicRun(r: DirectAgentRun): Record<string, unknown> {
  return {
    id: r.id,
    sessionId: r.sessionId,
    userMessageId: r.userMessageId,
    status: r.status,
    mode: r.mode,
    progress: r.progress,
    error: r.error,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    direct: r.direct ?? null,
  };
}

const activeChatControllers = new Map<string, AbortController>();

function ensureLoggedInForDirect(): void {
  // Keep this check cheap: the cached status is written by refreshMuseAuth.
  // (backend.ts only routes here while logged in, but direct calls from tests
  // should fail with a clear message.)
  const storage = safeStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem("muse-canvas-muse-auth-v2");
    if (!raw) return;
    const p = JSON.parse(raw) as { loggedIn?: boolean };
    if (p && p.loggedIn === false) {
      throw new ActionError(
        "直连模式需要先登录 Muse.ai：请点「登录 Muse.ai」完成登录后再试。",
        401,
        "MUSE_AUTH",
      );
    }
  } catch (e) {
    if (e instanceof ActionError) throw e;
  }
}

// ---------------------------------------------------------------------------
// Direct-mode autopilot canvas builder (v0.9.3, job fixes v0.9.4)
// ---------------------------------------------------------------------------

const BLUEPRINT_INSTRUCTION = [
  "",
  "---",
  "【画布蓝图协议】请在回复里额外附一个 ```muse-canvas 代码块，里面是合法 JSON（不要注释、不要在代码块前后加解释）：",
  '{"title":"作品标题","nodes":[{"id":"n1","type":"script","title":"脚本","text":"..."},{"id":"n2","type":"image","title":"主图","prompt":"可直接用于生成的完整提示词","aspect":"9:16"}],"edges":[{"from":"n1","to":"n2"}]}',
  "节点 type 只能用 text/script/image/video/audio/compose（角色、场景都用 image）；prompt 写清主体/场景/光线/风格/镜头与时长；文字说明写在代码块外面。",
  "多个独立镜头视频（如 段1、段2…）请并列排布，不要把视频首尾连成依赖链——视频之间不需要互相等待，可以同时生成；只有需要参考上游角色图/场景图/分镜图时才把图片连到视频，需要把镜头拼成成片时再建一个 compose 节点把视频都连进去。",
  "需要 15–30 秒长镜头或台词/音效与画面口型同步（音画同步）时，video 节点可写 \"model\":\"muse-video-2.0\"（Muse Video 2）、\"duration\":4–30（整数秒）、\"aspect\":\"9:16\"|\"16:9\"|\"3:4\"|\"4:3\"|\"1:1\"|\"21:9\"；Muse Video 2 输出 720p 24fps H.264 + AAC 原生音画同步。",
  "蓝图里的节点会直接建到我的画布上；需要生成的图片/视频，生成好后请直接把文件发我（或先发文字，生成好了再发给我）。",
].join("\n");

const NON_CANVAS_DIRECT_SKILLS = new Set(["全自动发布", "发布文案生成"]);

const SCREENWRITING_SKILL_RE = /短剧|剧本|编剧|脚本|分镜|剧情/;

/**
 * v0.10.2: creative loading copy for a direct Agent run — no VM/channel jargon.
 * Script/screenwriting context (短剧工作室 studio settings or a script skill)
 * shows 「正在编剧…」; everything else shows 「正在创作…」.
 */
export function directLoadingProgress(
  skillName: string,
  settings: Record<string, unknown> | null,
): string {
  const studio = Boolean(settings && typeof settings.studio === "object" && settings.studio !== null);
  if (studio || SCREENWRITING_SKILL_RE.test(skillName)) return "正在编剧…";
  return "正在创作…";
}

function shouldRequestBlueprint(text: string, skillName: string): boolean {
  if (NON_CANVAS_DIRECT_SKILLS.has(skillName)) return false;
  if (/^(为待发布条目生成发布文案|全自动发布待发布条目)/.test(text.trim())) return false;
  return true;
}

type DirectTurnGateway = {
  isClosed: boolean;
  addChatListener(fn: (obj: Record<string, unknown>) => void): () => void;
  request: DirectGateway["request"];
};

type DirectTurnDriver = {
  ask: (text: string, opts: AskMuseOptions) => Promise<AskMuseResult>;
  getGateway: () => DirectTurnGateway | null;
  /** v0.10.4: re-open the direct channel after a WS drop mid-generation. */
  reconnect?: () => Promise<DirectTurnGateway | null>;
  /** v0.10.4: backoff delays between reconnect attempts (tests shrink them). */
  reconnectDelaysMs?: number[];
  asyncWaitMs: number;
  quietAfterMediaMs: number;
  pollMs: number;
  historyPollMs: number;
  /* test hooks */
  useBlueprintPrompt?: boolean;
};

let directTurnDriverOverride: Partial<DirectTurnDriver> | null = null;

const DEFAULT_DIRECT_ASYNC_WAIT_MS = 5 * 60 * 1000;
const DEFAULT_DIRECT_QUIET_AFTER_MEDIA_MS = 20 * 1000;
const DEFAULT_DIRECT_HISTORY_POLL_MS = 4500;
/** v0.10.4: 2s → 4s → 6s → 8s → 10s → 10s backoff while reconnecting. */
const DEFAULT_DIRECT_RECONNECT_DELAYS_MS = [2000, 4000, 6000, 8000, 10000, 10000];

/**
 * v0.11.4: faster initial /chat/history poll cadence while a fresh generation
 * is starting up: 2s for the first 30s, 3s up to 90s, then the steady 4.5s.
 * Live /chat/subscribe push events stay instant (the listener wakes the wait
 * immediately, independent of this cadence).
 */
export function historyPollDelayMs(elapsedMs: number): number {
  if (elapsedMs < 30_000) return 2000;
  if (elapsedMs < 90_000) return 3000;
  return DEFAULT_DIRECT_HISTORY_POLL_MS;
}

/**
 * v0.11.4: several jobs can wait for Muse's async media in parallel now
 * (maxConcurrent = 4). These registries keep their results from crossing over:
 *   - `claimedAsyncMediaPaths`: a media rawPath already delivered to one job
 *     is never handed to another waiting job;
 *   - `activeAsyncWaits`: the oldest active wait may claim media events that
 *     carry no reply_to_message_id; events WITH reply_to_message_id are
 *     matched exactly to the requesting turn (messageId / assistant ids).
 */
const claimedAsyncMediaPaths = new Set<string>();
let asyncWaitSeq = 0;
type ActiveAsyncWait = { seq: number; startedAt: number; messageId: string };
const activeAsyncWaits = new Map<string, ActiveAsyncWait>();

function isOldestActiveAsyncWait(waitId: string): boolean {
  const me = activeAsyncWaits.get(waitId);
  if (!me) return true;
  for (const [id, w] of activeAsyncWaits) {
    if (id === waitId) continue;
    if (w.startedAt < me.startedAt || (w.startedAt === me.startedAt && w.seq < me.seq)) return false;
  }
  return true;
}

/** reply_to_message_id of a chat/history or live event (payload or top level). */
function eventReplyTarget(obj: Record<string, unknown>): string {
  const direct = obj.reply_to_message_id ?? obj.replyToMessageId ?? obj.reply_to;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  const payload = obj.payload;
  if (payload && typeof payload === "object") {
    const p = payload as Record<string, unknown>;
    const nested = p.reply_to_message_id ?? p.replyToMessageId ?? p.reply_to;
    if (typeof nested === "string" && nested.trim()) return nested.trim();
  }
  return "";
}

async function reconnectDirectGateway(): Promise<DirectGateway | null> {
  const override = directTurnDriverOverride?.reconnect;
  if (override) {
    try {
      const gw = await override();
      if (gw && !gw.isClosed && typeof (gw as unknown as DirectGateway).request === "function") {
        return gw as unknown as DirectGateway;
      }
    } catch {
      /* fall through to the real reconnect path */
    }
    return null;
  }
  try {
    if (activeConnection && activeConnection.gateway.isClosed) activeConnection = null;
    const gw = await ensureDirectGateway();
    if (!gw || gw.isClosed) return null;
    try {
      await gw.ensureChatReady();
    } catch {
      /* history polling still works without the subscribe stream */
    }
    return gw;
  } catch {
    return null;
  }
}

function getDirectTurnDriver(): DirectTurnDriver {
  const def: DirectTurnDriver = {
    ask: (text, opts) => askMuseDirect(text, opts),
    getGateway: () =>
      activeConnection && !activeConnection.gateway.isClosed ? activeConnection.gateway : null,
    reconnect: () => reconnectDirectGateway(),
    reconnectDelaysMs: DEFAULT_DIRECT_RECONNECT_DELAYS_MS,
    asyncWaitMs: DEFAULT_DIRECT_ASYNC_WAIT_MS,
    quietAfterMediaMs: DEFAULT_DIRECT_QUIET_AFTER_MEDIA_MS,
    pollMs: 1000,
    historyPollMs: DEFAULT_DIRECT_HISTORY_POLL_MS,
  };
  return { ...def, ...(directTurnDriverOverride ?? {}) };
}

async function directSendAgentMessage(
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  ensureLoggedInForDirect();
  const canvasId = String(args.canvasId ?? "");
  const rawContent = String(args.content ?? "").trim();
  if (!rawContent) {
    throw new ActionError("消息内容不能为空", 400);
  }
  const settings =
    args.settings && typeof args.settings === "object"
      ? (args.settings as Record<string, unknown>)
      : null;
  // v0.14.14: API-only official endpoints are refused honestly in direct chat.
  const settingsModelRaw = typeof settings?.model === "string" ? settings.model : "";
  if (settingsModelRaw) {
    const modelCheck = assertDirectModelRunnable(settingsModelRaw);
    if (!modelCheck.ok) throw new ActionError(modelCheck.message, 400, "MODEL_API_ONLY");
  }
  const skillName = typeof args.skillName === "string" ? args.skillName : "";
  // v0.13.9: 短剧工作室 is always locked to 全自动 + latest Muse models.
  const isShortDramaStudio =
    skillName === "短剧工作室" || /^\/短剧工作室(?:\s|$)/.test(rawContent.trim());
  const mode = isShortDramaStudio
    ? "fullauto"
    : typeof settings?.mode === "string"
      ? settings.mode
      : "fullauto";
  // Canvas skills are slash commands of the space agent; in direct mode Muse
  // only receives plain text, so strip the leading `/skill` token.
  const text = rawContent.replace(/^\/\S+\s*/, "").trim() || rawContent;

  const store = readAgentStore();
  let sessionId = typeof args.sessionId === "string" ? args.sessionId : "";
  const existing = store.sessions.find((s) => s.id === sessionId && s.canvasId === canvasId);
  const now = new Date().toISOString();
  if (!existing) {
    sessionId = newId("dsess");
    store.sessions.push({
      id: sessionId,
      canvasId,
      title: text.slice(0, 24) || "直连对话",
      createdAt: now,
      updatedAt: now,
    });
  } else {
    existing.updatedAt = now;
  }
  const messageId = newId("dmsg");
  const runId = newId("drun");
  const userMessage: DirectAgentMessage = {
    id: messageId,
    canvasId,
    sessionId,
    runId,
    role: "user",
    content: rawContent,
    attachments: Array.isArray(args.attachments) ? args.attachments : [],
    references: Array.isArray(args.references) ? args.references : [],
    settings,
    createdAt: now,
  };
  const run: DirectAgentRun = {
    id: runId,
    canvasId,
    sessionId,
    userMessageId: messageId,
    status: "running",
    mode,
    progress: directLoadingProgress(skillName, settings),
    error: "",
    createdAt: now,
    updatedAt: now,
    direct: initialDirectRunMeta(),
  };
  store.messages.push(userMessage);
  store.runs.push(run);
  writeAgentStore(store);

  const controller = new AbortController();
  activeChatControllers.set(runId, controller);

  const assistantMsgId = newId("dmsg");
  const driver = getDirectTurnDriver();
  const wantsBlueprint = shouldRequestBlueprint(text, skillName);
  const runSuffix = runId.replace(/[^a-z0-9]/gi, "").slice(-6).toLowerCase() || "run";
  const runDefaults = {
    aspect: typeof settings?.aspect === "string" ? settings.aspect : undefined,
    resolution: typeof settings?.resolution === "string" ? settings.resolution : undefined,
    duration: typeof settings?.duration === "number" ? settings.duration : undefined,
    count: typeof settings?.count === "number" ? settings.count : undefined,
  };

  void (async () => {
    let streamingText = "";
    let lastFlush = 0;
    let rawParts: string[] = [];
    let rawFull = "";
    let waiting: Array<{ id: string; type: string; title: string }> = [];
    let blueprint: MuseCanvasBlueprint | null = null;
    let blueprintApplied = false;
    let mediaNodeSeq = 0;
    let mediaAttached = 0;
    const seenMediaKeys = new Set<string>();
    const seenFollowTexts = new Set<string>();
    const seenFollowIds = new Set<string>();
    const meta: DirectRunMeta = initialDirectRunMeta();

    const flush = (force: boolean, finalText?: string): void => {
      const t = Date.now();
      if (!force && t - lastFlush < 250) return;
      lastFlush = t;
      const s = readAgentStore();
      const r = s.runs.find((x) => x.id === runId);
      if (r && streamingText && !meta.awaitingMedia) {
        r.progress = "Muse 正在回复…";
        r.updatedAt = new Date().toISOString();
      }
      let m = s.messages.find((x) => x.id === assistantMsgId);
      if (!m) {
        m = {
          id: assistantMsgId,
          canvasId,
          sessionId,
          runId,
          role: "agent",
          content: "",
          attachments: [],
          references: [],
          settings: null,
          createdAt: new Date().toISOString(),
        };
        s.messages.push(m);
      }
      m.content = finalText !== undefined ? finalText : streamingText;
      writeAgentStore(s);
    };

    const postProgress = (content: string): void => {
      const s = readAgentStore();
      const r = s.runs.find((x) => x.id === runId);
      if (r?.status === "cancelled") return;
      const nowIso = new Date().toISOString();
      s.messages.push({
        id: newId("dmsg"),
        canvasId,
        sessionId,
        runId,
        role: "progress",
        content,
        attachments: [],
        references: [],
        settings: null,
        createdAt: nowIso,
      });
      if (r) {
        r.progress = content.replace(/\s+/g, " ").slice(0, 160);
        r.updatedAt = nowIso;
      }
      writeAgentStore(s);
    };

    const saveMeta = (): void => {
      const s = readAgentStore();
      const r = s.runs.find((x) => x.id === runId);
      if (!r) return;
      r.direct = { ...meta, waitingNodeIds: waiting.map((w) => w.id) };
      r.updatedAt = new Date().toISOString();
      writeAgentStore(s);
    };

    const applyBlueprint = (bp: MuseCanvasBlueprint): boolean => {
      if (blueprintApplied || !bp || bp.nodes.length === 0) return false;
      blueprintApplied = true;
      const existingNodes = localCanvasNodes(canvasId);
      const built = buildBlueprintCanvasOp({
        canvasId,
        runId,
        blueprint: bp,
        existingNodes,
        defaults: runDefaults,
        forceLatestMuseModels: isShortDramaStudio,
      });
      if (!built.nodes.length) return false;
      applyDirectCanvasOpToLocalDoc(canvasId, built.op);
      enqueueDirectCanvasOp(built.op);
      notifyDirectCanvasOps();
      waiting = built.waitingNodes.map((w) => ({ id: w.id, type: w.type, title: w.title }));
      meta.planReceived = true;
      meta.blueprintReceived = true;
      meta.blueprintNodeCount = built.nodes.length;
      meta.createdNodes = built.nodes.length;
      meta.createdEdges = built.edges.length;
      saveMeta();
      postProgress(
        `已收到 Muse 画布蓝图：${built.nodes.length} 个节点 / ${built.edges.length} 条连线，已在画布建好`,
      );
      return true;
    };

    const labelOfKind = (kind: string): string =>
      kind === "video" ? "视频" : kind === "audio" ? "音频" : "图片";

    const attachMediaRef = async (ref: DirectMediaRef): Promise<void> => {
      if (controller.signal.aborted) return;
      const gw = driver.getGateway();
      if (!gw || gw.isClosed) return;
      const kind: "image" | "video" | "audio" | "file" =
        ref.kind === "file" ? mediaKindFromMime(guessMimeFromPath(ref.rawPath)) : ref.kind;
      if (kind === "file") return;
      let dataUrl = "";
      try {
        dataUrl = await downloadWorkspaceMedia(gw, ref);
      } catch (e) {
        postProgress(
          `Muse 生成文件下载失败：${excerpt(ref.rawPath, 80)}（${e instanceof Error ? e.message : String(e)}）`,
        );
        return;
      }
      if (controller.signal.aborted) return;
      const nowIso = new Date().toISOString();
      const match = waiting.find((w) =>
        kind === "video" ? w.type === "video" || w.type === "compose" : w.type === kind,
      );
      if (match) {
        waiting = waiting.filter((w) => w.id !== match.id);
        const patch: Record<string, unknown> = { mediaUrl: dataUrl, status: "done" };
        if (match.type === "compose") meta.composeDone = true;
        if (/封面/.test(match.title)) meta.coverDone = true;
        const op = makeDirectUpdateOp(canvasId, runId, [{ id: match.id, patch }]);
        op.createdAt = nowIso;
        applyDirectCanvasOpToLocalDoc(canvasId, op);
        enqueueDirectCanvasOp(op);
        notifyDirectCanvasOps();
        mediaAttached += 1;
        meta.mediaAttached = mediaAttached;
        saveMeta();
        postProgress(`已收到 Muse 生成的${labelOfKind(kind)}并回填到节点「${match.title}」`);
        return;
      }
      mediaNodeSeq += 1;
      const existingNodes = localCanvasNodes(canvasId);
      const pos = nextMediaNodePosition(existingNodes, mediaNodeSeq);
      const title =
        (ref.title && ref.title.trim().slice(0, 80)) || `Muse 生成${labelOfKind(kind)} ${mediaNodeSeq}`;
      const spec: DirectCanvasNodeSpec = {
        id: `dn-${runSuffix}-media-${mediaNodeSeq}`,
        type: kind,
        title,
        content: excerpt(stripMuseCanvasFence(rawFull), 400) || `Muse 直连生成的${labelOfKind(kind)}`,
        x: pos.x,
        y: pos.y,
        aspect: runDefaults.aspect,
        duration: runDefaults.duration,
        count: 1,
        mediaUrl: dataUrl,
        status: "done",
        forceLatestMuseModel: isShortDramaStudio,
      };
      const node = materializeDirectNode(spec, existingNodes.length);
      if (/封面/.test(title) && (kind === "image" || kind === "video")) meta.coverDone = true;
      const op = makeDirectNodesOp(canvasId, runId, [node]);
      op.createdAt = nowIso;
      applyDirectCanvasOpToLocalDoc(canvasId, op);
      enqueueDirectCanvasOp(op);
      notifyDirectCanvasOps();
      mediaAttached += 1;
      meta.mediaAttached = mediaAttached;
      saveMeta();
      postProgress(`已收到 Muse 生成的${labelOfKind(kind)}，已在画布新建节点「${title}」`);
    };

    let mediaChain: Promise<void> = Promise.resolve();
    const queueMediaRefs = (refs: DirectMediaRef[]): void => {
      for (const ref of refs) {
        if (!ref || !ref.rawPath || seenMediaKeys.has(ref.rawPath)) continue;
        seenMediaKeys.add(ref.rawPath);
        mediaChain = mediaChain.then(() => attachMediaRef(ref)).catch(() => undefined);
      }
    };

    try {
      const prompt = skillName ? `（按「${skillName}」思路）${text}` : text;
      // v0.11.6: when the panel picked Muse Video 2, tell Muse explicitly.
      const settingsModel = typeof settings?.model === "string" ? settings.model : "";
      // v0.13.9: 短剧工作室 always demands Muse Video 2 for every video step.
      const museVideo2Note =
        normalizeMuseVideo2Model(settingsModel) || isShortDramaStudio
          ? "\n【视频模型】本次视频请使用 Muse Video 2（muse-video-2.0）：时长 4–30 整秒（默认 10 秒）、画幅 9:16/16:9/3:4/4:3/1:1/21:9、720p 24fps H.264 + 原生音画同步 AAC 音轨（台词用引号标注说话人并口型逐字对齐，加入自然音效）。参考图 @Image1…@Image20 · 参考视频 @Video1…@Video5 · 参考音频 @Audio1…@Audio5；保留 @Video1 原声：Keep @Video1's original audio unchanged.；照搬 @Audio1 配乐：Copy the audio from @Audio1 as is.（不可与 previous_video 连用）。"
          : "";
      const studioNote = isShortDramaStudio
        ? `\n【短剧工作室·全自动绑定】\n${STUDIO_BLUEPRINT_RULE}\n${STUDIO_FULLAUTO_MODEL_RULE}\n节点 model 示例：video/compose=${STUDIO_LATEST_MODELS.video}，image=${STUDIO_LATEST_MODELS.image}，audio=${STUDIO_LATEST_MODELS.audio}，script=${STUDIO_LATEST_MODELS.script}，text=${STUDIO_LATEST_MODELS.text}。`
        : "";
      const fullPrompt =
        (wantsBlueprint ? `${prompt}\n${BLUEPRINT_INSTRUCTION}` : prompt) + museVideo2Note + studioNote;
      const res = await runWithAccountFailover(
        () =>
          driver.ask(fullPrompt, {
            timeoutMs: 300000,
            completeSettleMs: 4000,
            signal: controller.signal,
            onDelta: (delta) => {
              streamingText += delta;
              flush(false);
            },
          }),
        {
          onBeforeRetry: () => {
            streamingText = "";
            rawParts = [];
            rawFull = "";
          },
          onNotice: (msg) => {
            try {
              postProgress(msg);
            } catch {
              /* ignore */
            }
          },
        },
      );
      rawParts = [res.text, ...(res.followUps ?? [])].filter(
        (x): x is string => typeof x === "string" && x.trim().length > 0,
      );
      rawFull = rawParts.join("\n\n");
      for (const part of rawParts) seenFollowTexts.add(part);
      streamingText = stripMuseCanvasFence(rawFull) || streamingText;
      flush(true, streamingText);

      // 1) Structured blueprint → real nodes + edges on the local canvas.
      blueprint = parseMuseCanvasBlueprint(rawFull);
      if (blueprint && blueprint.nodes.length > 0) {
        applyBlueprint(blueprint);
      } else {
        const isAck = isAckOnlyReply(rawFull);
        meta.ackOnly = isAck;
        if (isAck) {
          meta.planReceived = false;
          meta.draftFallback = false;
          postProgress("已收到 Muse 文字回复，等待 Muse 后续生成…（暂未建节点）");
        } else if (stripMuseCanvasFence(rawFull).trim()) {
          meta.planReceived = true;
          meta.draftFallback = true;
          postProgress("已收到 Muse 文字回复（未含画布蓝图），暂未建节点");
        }
        saveMeta();
      }

      // 2) Media that arrived together with the first reply.
      queueMediaRefs(res.media);
      await mediaChain;

      // 3) Keep listening on the subscribed Noise WS for async follow-ups.
      const cleanedNow = stripMuseCanvasFence(rawFull);
      const deliveryPromise = ackOnlyOrPromise(meta.ackOnly, cleanedNow);
      const shouldAwait =
        wantsBlueprint &&
        !controller.signal.aborted &&
        (waiting.length > 0 || (meta.createdNodes === 0 && deliveryPromise));

      if (shouldAwait) {
        meta.awaitingMedia = true;
        saveMeta();
        {
          const s = readAgentStore();
          const r = s.runs.find((x) => x.id === runId);
          if (r) {
            r.progress =
              meta.createdNodes > 0
                ? `已建 ${meta.createdNodes} 个节点，等待 Muse 后续生成媒体…`
                : "已收到 Muse 文字回复，等待 Muse 后续生成…（暂未建节点）";
            r.updatedAt = new Date().toISOString();
            writeAgentStore(s);
          }
        }
        const gw = driver.getGateway();
        if (gw && !gw.isClosed) {
          const waitStarted = Date.now();
          let lastActivityAt = Date.now();
          const deadline = waitStarted + Math.max(50, driver.asyncWaitMs);
          let wakeWait: (() => void) | null = null;
          const poke = (): void => {
            const w = wakeWait;
            wakeWait = null;
            w?.();
          };
          const listener = (obj: Record<string, unknown>): void => {
            const tsMs = typeof obj.ts_ms === "number" ? obj.ts_ms : 0;
            if (tsMs > 0 && tsMs < waitStarted - 5000) return;
            const ev = typeof obj.event === "string" ? obj.event : "";
            const payload =
              obj.payload && typeof obj.payload === "object"
                ? (obj.payload as Record<string, unknown>)
                : {};
            if (ev === "delta.presentation" || ev === "widget.state_updated" || ev === "task.status") {
              const refs: DirectMediaRef[] = [];
              extractMediaRefs(payload, refs);
              if (refs.length) {
                queueMediaRefs(refs);
                lastActivityAt = Date.now();
                poke();
              }
              return;
            }
            if (ev === "message.assistant" || ev === "delta.message_done" || ev === "delta.text_append") {
              const mid = pickString(payload, ["message_id", "messageId", "id"]);
              const t =
                ev === "message.assistant"
                  ? typeof payload.display_text === "string"
                    ? payload.display_text
                    : typeof payload.content === "string"
                      ? payload.content
                      : typeof payload.text === "string"
                        ? payload.text
                        : ""
                  : ev === "delta.message_done"
                    ? extractTranscriptText(payload)
                    : "";
              if (t && t.trim()) {
                if (!(mid && seenFollowIds.has(mid))) {
                  if (mid) seenFollowIds.add(mid);
                  if (!seenFollowTexts.has(t) && !rawFull.includes(t)) {
                    seenFollowTexts.add(t);
                    rawParts.push(t);
                    rawFull = rawParts.join("\n\n");
                    streamingText = stripMuseCanvasFence(rawFull) || streamingText;
                    flush(true, streamingText);
                    if (!blueprintApplied) {
                      const bp = parseMuseCanvasBlueprint(rawFull);
                      if (bp && bp.nodes.length > 0) {
                        blueprint = bp;
                        applyBlueprint(bp);
                      } else if (meta.draftFallback || meta.createdNodes === 0) {
                        meta.planReceived = true;
                        meta.draftFallback = !isAckOnlyReply(rawFull);
                        saveMeta();
                      }
                    }
                  }
                }
              }
              const refs: DirectMediaRef[] = [];
              extractMediaRefs(payload, refs);
              if (refs.length) {
                queueMediaRefs(refs);
                lastActivityAt = Date.now();
                poke();
              }
            }
          };
          const remove = gw.addChatListener(listener);
          try {
            while (Date.now() < deadline) {
              if (controller.signal.aborted) break;
              const cur = readAgentStore().runs.find((x) => x.id === runId);
              if (!cur || cur.status === "cancelled") break;
              if (driver.getGateway()?.isClosed) break;
              if (
                waiting.length === 0 &&
                mediaAttached > 0 &&
                Date.now() - lastActivityAt >= driver.quietAfterMediaMs
              ) {
                break;
              }
              const remaining = deadline - Date.now();
              const sleepMs = Math.min(driver.pollMs, Math.max(10, remaining));
              await new Promise<void>((resolve) => {
                const timer = setTimeout(() => {
                  if (wakeWait === resolve) wakeWait = null;
                  resolve();
                }, sleepMs);
                wakeWait = () => {
                  clearTimeout(timer);
                  resolve();
                };
              });
            }
          } finally {
            remove();
          }
          await mediaChain;
        }
        meta.awaitingMedia = false;
        saveMeta();
      }

      // 4) Honest final state — never report green stages that did not happen.
      const curRun = readAgentStore().runs.find((x) => x.id === runId);
      if (curRun?.status !== "cancelled" && !controller.signal.aborted) {
        let finalProgress: string;
        if (mediaAttached > 0) {
          finalProgress =
            meta.createdNodes > 0
              ? `已完成：画布上已建 ${meta.createdNodes} 个节点，并回填 ${mediaAttached} 个生成媒体`
              : `已完成：已回填 ${mediaAttached} 个 Muse 生成媒体`;
        } else if (meta.createdNodes > 0) {
          finalProgress = `已在画布建 ${meta.createdNodes} 个节点、${meta.createdEdges} 条连线；Muse 尚未发回生成媒体`;
        } else if (meta.ackOnly) {
          finalProgress = "已收到 Muse 文字回复，未建节点（等待后续生成超时）";
          postProgress("等待 Muse 后续生成超时：Muse 还没有返回画布节点或媒体（暂未建节点）");
        } else if (meta.draftFallback) {
          finalProgress = "已收到 Muse 文字回复（未含画布蓝图），未建节点";
          postProgress("Muse 的文字回复里没有画布蓝图，暂未建节点（可以点「按此文字建草稿节点」）");
        } else {
          finalProgress = "Muse 未返回画布蓝图，未建节点";
        }
        const s = readAgentStore();
        const r = s.runs.find((x) => x.id === runId);
        if (r) {
          r.status = "done";
          r.progress = finalProgress;
          r.direct = { ...meta, waitingNodeIds: waiting.map((w) => w.id) };
          r.updatedAt = new Date().toISOString();
        }
        const sess = s.sessions.find((x) => x.id === sessionId);
        if (sess) sess.updatedAt = new Date().toISOString();
        writeAgentStore(s);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const s = readAgentStore();
      const r = s.runs.find((x) => x.id === runId);
      const cancelled = r?.status === "cancelled" || controller.signal.aborted;
      if (r) {
        r.status = cancelled ? "cancelled" : "failed";
        r.progress = cancelled ? "已停止" : "直连请求失败";
        r.error = cancelled ? "" : message;
        if (r.direct) r.direct = { ...r.direct, awaitingMedia: false };
        r.updatedAt = new Date().toISOString();
      }
      let m = s.messages.find((x) => x.id === assistantMsgId);
      if (!m) {
        m = {
          id: assistantMsgId,
          canvasId,
          sessionId,
          runId,
          role: "agent",
          content: "",
          attachments: [],
          references: [],
          settings: null,
          createdAt: new Date().toISOString(),
        };
        s.messages.push(m);
      }
      if (!cancelled) {
        m.content =
          (streamingText ? `${streamingText}\n\n` : "") +
          `⚠️ 直连模式没有拿到完整回复：${message}\n可在「··· → 后端 → 测试直连通道」查看每一步状态。`;
      }
      writeAgentStore(s);
    } finally {
      activeChatControllers.delete(runId);
    }
  })();

  return {
    sessionId,
    messageId,
    runId,
    spawned: true,
    error: null,
    queued: false,
    queuePosition: 0,
    activeRuns: 1,
  };
}

function ackOnlyOrPromise(ackOnly: boolean, cleaned: string): boolean {
  return ackOnly || promisesLaterDelivery(cleaned);
}

const STALE_DIRECT_RUN_MS = 15 * 60 * 1000;

function refreshStaleDirectRuns(store: DirectAgentStore): boolean {
  let changed = false;
  const now = Date.now();
  for (const r of store.runs) {
    if (r.status !== "running" && r.status !== "queued") continue;
    if (activeChatControllers.has(r.id)) continue;
    const updated = Date.parse(r.updatedAt || r.createdAt);
    if (Number.isFinite(updated) && now - updated > STALE_DIRECT_RUN_MS) {
      r.status = "failed";
      r.progress = "直连任务已中断（应用关闭或页面刷新）";
      r.error = "直连任务已中断（应用关闭或页面刷新，未收到 Muse 的最终结果）。可以重新发送再试一次。";
      if (r.direct) r.direct = { ...r.direct, awaitingMedia: false };
      r.updatedAt = new Date().toISOString();
      changed = true;
    }
  }
  return changed;
}

function directListAgentMessages(args: Record<string, unknown>): Record<string, unknown> {
  const canvasId = String(args.canvasId ?? "");
  const store = readAgentStore();
  if (refreshStaleDirectRuns(store)) writeAgentStore(store);
  const sessionRows = store.sessions
    .filter((s) => s.canvasId === canvasId)
    .slice()
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const sessions = sessionRows.map((s) => ({
    id: s.id,
    canvasId: s.canvasId,
    title: s.title,
    messageCount: store.messages.filter((m) => m.sessionId === s.id).length,
    updatedAt: s.updatedAt,
  }));
  const requested = args.sessionId;
  const activeSessionId =
    requested === null
      ? null
      : typeof requested === "string" && sessions.some((s) => s.id === requested)
        ? requested
        : (sessions[0]?.id ?? null);
  const canvasOps = listPendingDirectCanvasOps(canvasId);
  if (!activeSessionId) {
    return { sessions, activeSessionId: null, messages: [], runs: [], canvasOps };
  }
  const messages = store.messages
    .filter((m) => m.sessionId === activeSessionId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(toPublicMessage);
  const runs = store.runs
    .filter((r) => r.sessionId === activeSessionId)
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(toPublicRun);
  return { sessions, activeSessionId, messages, runs, canvasOps };
}

async function directStopAgentRun(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const runId = String(args.runId ?? "");
  const store = readAgentStore();
  const run = store.runs.find((r) => r.id === runId);
  if (!run) {
    return { ok: true, stopped: false, status: null, cancelledJobs: 0, cancelledQueued: 0 };
  }
  if (run.status !== "running" && run.status !== "queued") {
    return {
      ok: true,
      stopped: false,
      status: run.status,
      cancelledJobs: 0,
      cancelledQueued: 0,
    };
  }
  const now = new Date().toISOString();
  run.status = "cancelled";
  run.progress = "已停止（直连）";
  run.updatedAt = now;
  store.messages.push({
    id: newId("dmsg"),
    canvasId: run.canvasId,
    sessionId: run.sessionId,
    runId: run.id,
    role: "progress",
    content: "【直连·已停止】本次对话已停止。",
    attachments: [],
    references: [],
    settings: null,
    createdAt: now,
  });
  writeAgentStore(store);
  const ctrl = activeChatControllers.get(runId);
  ctrl?.abort();
  if (activeConnection && !activeConnection.gateway.isClosed) {
    void activeConnection.gateway.chatCancel();
  }
  // v0.13.9: 「停止全自动」 must cancel the whole 短剧工作室 pipeline, not
  // only the chat turn: cancel every queued/running direct generation job of
  // the run's canvas (already-generated media is kept on its nodes).
  let cancelledJobs = 0;
  const userMsg = store.messages.find((m) => m.id === run.userMessageId);
  const msgSettings =
    userMsg?.settings && typeof userMsg.settings === "object"
      ? (userMsg.settings as Record<string, unknown>)
      : null;
  const studioRun = Boolean(msgSettings && typeof msgSettings.studio === "object" && msgSettings.studio !== null);
  if (run.mode === "fullauto" && studioRun) {
    const jobs = readJobs();
    const cancelledIds: string[] = [];
    for (const j of jobs) {
      if (j.canvasId !== run.canvasId) continue;
      if (j.status !== "queued" && j.status !== "running") continue;
      j.status = "cancelled";
      j.error = "已停止全自动";
      j.finishedAt = now;
      j.updatedAt = now;
      cancelledJobs += 1;
      cancelledIds.push(j.id);
    }
    if (cancelledJobs > 0) writeJobs(jobs);
    for (const id of cancelledIds) activeJobControllers.get(id)?.abort();
  }
  return { ok: true, stopped: true, status: "cancelled", cancelledJobs, cancelledQueued: 0 };
}

// ---------------------------------------------------------------------------
// Direct-mode generation jobs (prompt → Muse chat → generated media)
// ---------------------------------------------------------------------------

type DirectJob = {
  id: string;
  canvasId: string;
  nodeId: string;
  nodeType: string;
  title: string;
  prompt: string;
  params: Record<string, unknown>;
  referenceMedia: unknown[];
  status: "queued" | "running" | "done" | "failed" | "cancelled" | "awaiting-backfill";
  /** v0.9.7: honest live note while waiting for an async generation file. */
  progress?: string;
  agentRunId: string | null;
  resultMediaUrl: string;
  resultPosterUrl: string;
  resultThumbUrl: string;
  extraMediaUrls: string[];
  resultText: string;
  resultShots: unknown[];
  error: string;
  taskId: string | null;
  spawnedAt: string | null;
  claimedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** v0.14.14: persisted hard deadline (ISO) so a stalled/backgrounded task is reaped cleanly. */
  deadlineAt?: string | null;
};

const activeJobControllers = new Map<string, AbortController>();

// v0.10.4: large generated media lives in IndexedDB (mediaStore.ts). If a
// legacy/large payload still overflows localStorage, terminal job media is
// kept here in memory for this session so the canvas merge still receives the
// result instead of losing it to a QuotaExceededError.
const jobMediaOverlay = new Map<
  string,
  { resultMediaUrl: string; resultPosterUrl: string; resultThumbUrl: string; extraMediaUrls: string[] }
>();

function hasJobMedia(j: DirectJob): boolean {
  return Boolean(
    j.resultMediaUrl ||
      j.resultPosterUrl ||
      j.resultThumbUrl ||
      (Array.isArray(j.extraMediaUrls) && j.extraMediaUrls.length > 0),
  );
}

function applyJobMediaOverlay(j: DirectJob): DirectJob {
  if (hasJobMedia(j)) return j;
  const overlay = jobMediaOverlay.get(j.id);
  if (!overlay) return j;
  return { ...j, ...overlay };
}

function stripJobMedia(j: DirectJob): DirectJob {
  if (!hasJobMedia(j)) return j;
  jobMediaOverlay.set(j.id, {
    resultMediaUrl: j.resultMediaUrl || "",
    resultPosterUrl: j.resultPosterUrl || "",
    resultThumbUrl: j.resultThumbUrl || "",
    extraMediaUrls: Array.isArray(j.extraMediaUrls) ? j.extraMediaUrls : [],
  });
  return { ...j, resultMediaUrl: "", resultPosterUrl: "", resultThumbUrl: "", extraMediaUrls: [] };
}

function readJobs(): DirectJob[] {
  const storage = safeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(DIRECT_JOBS_STORE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as DirectJob[]).map((j) => (j && typeof j === "object" ? applyJobMediaOverlay(j) : j))
      : [];
  } catch {
    return [];
  }
}

function writeJobs(jobs: DirectJob[]): void {
  const storage = safeStorage();
  if (!storage) return;
  const trimmed = jobs.slice(-60);
  const liveIds = new Set(
    trimmed
      .filter((j) => j.status === "running" || j.status === "queued")
      .map((j) => j.id),
  );
  for (const id of Array.from(jobMediaOverlay.keys())) {
    if (!trimmed.some((j) => j.id === id)) jobMediaOverlay.delete(id);
  }
  try {
    storage.setItem(DIRECT_JOBS_STORE_KEY, JSON.stringify(trimmed));
    return;
  } catch {
    /* QuotaExceededError (large data URLs) → progressively slim the rows */
  }
  // 1) Keep live jobs + the 4 newest terminal jobs; evict media of older
  //    terminal jobs (overlay keeps them available for this session).
  const terminal = trimmed.filter((j) => !liveIds.has(j.id));
  const keepTerminalIds = new Set(terminal.slice(-4).map((j) => j.id));
  const newestTerminalId = terminal[terminal.length - 1]?.id ?? "";
  const slim = trimmed
    .filter((j) => liveIds.has(j.id) || keepTerminalIds.has(j.id))
    .map((j) => (j.id === newestTerminalId || liveIds.has(j.id) ? j : stripJobMedia(j)));
  try {
    storage.setItem(DIRECT_JOBS_STORE_KEY, JSON.stringify(slim));
    return;
  } catch {
    /* still too big → strip media payloads from terminal rows */
  }
  const tiny = slim.map((j) =>
    liveIds.has(j.id) ? j : stripJobMedia({ ...j, resultText: (j.resultText || "").slice(0, 800) }),
  );
  try {
    storage.setItem(DIRECT_JOBS_STORE_KEY, JSON.stringify(tiny));
    return;
  } catch {
    /* fall through */
  }
  try {
    const liveOnly = trimmed.filter((j) => liveIds.has(j.id)).map((j) => ({ ...j, resultText: "" }));
    storage.setItem(DIRECT_JOBS_STORE_KEY, JSON.stringify(liveOnly));
  } catch {
    /* give up silently — in-memory jobs keep running */
  }
}

const STALE_DIRECT_JOB_MS = 20 * 60 * 1000;

function directJobTimeoutMs(j: DirectJob): number {
  const timings = generationTimings;
  const duration =
    j.params && typeof j.params.duration === "number" && Number.isFinite(j.params.duration)
      ? Math.round(j.params.duration)
      : 10;
  if (j.nodeType === "video" || j.nodeType === "compose") {
    return duration >= 20 ? timings.videoLongMs : timings.videoMs;
  }
  if (j.nodeType === "image") return timings.imageMs;
  if (j.nodeType === "audio") return timings.audioMs;
  return timings.textMs;
}

function refreshStaleJobs(jobs: DirectJob[]): boolean {
  let changed = false;
  const now = Date.now();
  for (const j of jobs) {
    if (j.status !== "running" && j.status !== "queued") continue;
    if (activeJobControllers.has(j.id)) continue;
    const updated = Date.parse(j.updatedAt || j.createdAt);
    const deadline = j.deadlineAt ? Date.parse(j.deadlineAt) : NaN;
    const expired = Number.isFinite(deadline) && now >= deadline;
    if (expired || (Number.isFinite(updated) && now - updated > STALE_DIRECT_JOB_MS)) {
      j.status = "failed";
      j.error = expired
        ? "生成等待超时（超过截止时间，WebSocket 可能已断开）。点「重试」重新生成。"
        : "直连生成中断（应用被关闭或页面刷新，未收到 Muse 的最终结果）。可以重新点生成再试一次。";
      j.progress = "";
      j.finishedAt = new Date(now).toISOString();
      j.updatedAt = j.finishedAt;
      changed = true;
    }
  }
  return changed;
}

// v0.9.4: per-kind direct generation timings (test hook can shrink them).
// v0.11.4: the in-turn settle wait used to hold the chat-turn lock for 45s
// (video) / 30s (image/audio) AFTER Muse's text ack — with parallel jobs that
// delayed every following node's request by 45s even though the real file
// arrives minutes later as a follow-up message. The async wait below takes
// over immediately (live listener + history poll), so 3s is plenty to catch a
// file delivered together with the reply while releasing the lock fast.
const DEFAULT_GENERATION_TIMINGS = {
  textMs: 90000,
  imageMs: 180000,
  imageSettleMs: 3000,
  videoMs: 480000,
  // v0.11.6: Muse Video 2 (muse-video-2.0) 20–30s clips render in ~1–4+ min,
  // so duration >= 20s waits at least 10 minutes.
  videoLongMs: 600000,
  videoSettleMs: 3000,
  audioMs: 180000,
  audioSettleMs: 3000,
};
let generationTimings = { ...DEFAULT_GENERATION_TIMINGS };

/**
 * Extract storyboard rows from a script/text reply so a script node filled in
 * direct mode shows real shots (mirrors the server-side shot parser).
 * Supports markdown tables and numbered shot lists; falls back to one shot
 * carrying the reply text so the result is never silently lost.
 */
export function parseScriptShotsFromText(
  text: string,
): Array<{ id: string; no: string; duration: string; shot: string; visual: string; dialogue: string }> {
  const cleaned = String(text ?? "")
    .replace(/```[\s\S]*?```/g, "")
    .trim();
  if (!cleaned) return [];
  const shots: Array<{ id: string; no: string; duration: string; shot: string; visual: string; dialogue: string }> = [];
  const pushShot = (no: string, duration: string, shot: string, visual: string, dialogue: string) => {
    if (shots.length >= 60) return;
    const v = visual.trim().slice(0, 2000);
    const d = dialogue.trim().slice(0, 1000);
    if (!v && !d) return;
    shots.push({
      id: `dshot-${shots.length + 1}`,
      no: (no || String(shots.length + 1)).trim().slice(0, 12),
      duration: (duration || "4s").trim().slice(0, 12),
      shot: (shot || "全景").trim().slice(0, 24),
      visual: v,
      dialogue: d,
    });
  };
  const lines = cleaned.split(/\r?\n/);
  // 1) Markdown table: locate the header row, map columns by keyword.
  const tableLines = lines.filter((l) => /^\s*\|.*\|\s*$/.test(l));
  if (tableLines.length >= 3) {
    const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    let headerIdx = tableLines.findIndex((l) => /镜号|镜头|景别|画面|台词/.test(l));
    if (headerIdx < 0) headerIdx = 0;
    const header = cells(tableLines[headerIdx] ?? "").map((h) => h.toLowerCase());
    const col = (...names: string[]) =>
      header.findIndex((h) => names.some((n) => h.includes(n.toLowerCase())));
    const noCol = col("镜号", "镜头", "no", "#");
    const durCol = col("时长", "duration", "时间");
    const typeCol = col("景别", "shot", "机位");
    const visCol = col("画面", "visual", "提示词", "内容", "description");
    const dlgCol = col("台词", "dialogue", "对白", "旁白");
    for (let i = headerIdx + 1; i < tableLines.length; i += 1) {
      const row = tableLines[i] ?? "";
      if (/^\s*\|[\s:|-]+\|\s*$/.test(row)) continue;
      const c = cells(row);
      if (c.length < 2) continue;
      const at = (idx: number) => (idx >= 0 ? c[idx] ?? "" : "");
      const fallbackNo = String(shots.length + 1);
      const visual = visCol >= 0 ? at(visCol) : c.slice(1).join(" ");
      pushShot(
        at(noCol) || c[0] || fallbackNo,
        at(durCol),
        at(typeCol),
        visual,
        at(dlgCol),
      );
    }
    if (shots.length) return shots;
  }
  // 2) Numbered shot blocks: lines starting with 「镜1 / 1. / 镜头1 / 第1镜」.
  const marker = /^(?:\s*)(?:镜(?:头)?\s*(\d+)|第\s*(\d+)\s*镜|(\d+)\s*[.、:：)])\s*(.*)$/;
  const blocks: Array<{ no: string; lines: string[] }> = [];
  for (const raw of lines) {
    const m = raw.match(marker);
    if (m) {
      const no = m[1] ?? m[2] ?? m[3] ?? String(blocks.length + 1);
      blocks.push({ no, lines: [m[4] ?? ""] });
    } else if (blocks.length) {
      blocks[blocks.length - 1]!.lines.push(raw);
    }
  }
  for (const block of blocks) {
    const body = block.lines.join(" ").replace(/\s+/g, " ").trim();
    if (!body) continue;
    const duration = body.match(/(\d+(?:\.\d+)?)\s*(?:s|秒)/i)?.[0] ?? "4s";
    const shotType =
      body.match(/(大特写|特写|近景|中景|中近景|远景|大全景|全景|空镜|俯拍|仰拍|跟拍|航拍)/)?.[0] ?? "全景";
    let dialogue = "";
    const dlgMatch = body.match(/(?:台词|对白|旁白)[：:]\s*([^\n]+)/);
    if (dlgMatch) dialogue = dlgMatch[1]!.replace(/^[「“"]|[」”"]$/g, "").trim();
    const rest = body
      .replace(duration, "")
      .replace(shotType, "")
      .replace(/(?:台词|对白|旁白)[：:][\s\S]*$/, "")
      .replace(/^[\s，,。:：\-—|]+/, "")
      .trim();
    pushShot(block.no, duration, shotType, rest || body, dialogue);
  }
  if (shots.length) return shots;
  // 3) Fallback: keep the reply visible as one shot rather than dropping it.
  pushShot("1", "4s", "全景", cleaned, "");
  return shots;
}

// v0.11.6 — Muse Video 2 (muse-video-2.0): 4–30 whole seconds, 720p 24fps
// H.264 + synchronized AAC audio, ratios 9:16 / 16:9 / 3:4 / 4:3 / 1:1 / 21:9.
export function normalizeMuseVideo2Model(model: unknown): boolean {
  const s = typeof model === "string" ? model.trim().toLowerCase() : "";
  if (!s) return false;
  return (
    s === "muse-video-2.0" ||
    s === "muse-video-2" ||
    s === "muse video 2" ||
    s.includes("muse video 2") ||
    s.includes("muse-video-2") ||
    s.includes("30s 音画同步")
  );
}

export function clampMuseVideo2Duration(duration: number): number {
  const n = Number.isFinite(duration) ? Math.round(duration) : 10;
  return Math.min(30, Math.max(4, n));
}

const MUSE_VIDEO2_RATIOS = ["9:16", "16:9", "3:4", "4:3", "1:1", "21:9"] as const;

export function normalizeMuseVideo2Ratio(aspect: string): string {
  const raw = String(aspect ?? "").trim();
  if ((MUSE_VIDEO2_RATIOS as readonly string[]).includes(raw)) return raw;
  const map: Record<string, string> = {
    "智能": "16:9",
    "3:2": "16:9",
    "2:3": "9:16",
    "4:5": "3:4",
    "竖版": "9:16",
    "竖屏": "9:16",
    "横版": "16:9",
    "横屏": "16:9",
    "方形": "1:1",
  };
  return map[raw] ?? "16:9";
}

function buildGenerationPrompt(
  args: Record<string, unknown>,
  job: DirectJob,
  attached?: ResolvedRefImage[],
): string {
  const nodeType = job.nodeType;
  const params = job.params;
  const aspect = typeof params.aspect === "string" ? params.aspect : "智能";
  const resolution = typeof params.resolution === "string" ? params.resolution : "2K";
  const duration = typeof params.duration === "number" ? params.duration : 10;
  const count = typeof params.count === "number" ? params.count : 1;
  const model = typeof params.model === "string" ? params.model : "";
  const prompt = String(args.prompt ?? job.prompt ?? job.title ?? "").trim();
  const refs = Array.isArray(job.referenceMedia) ? job.referenceMedia : [];
  const refTitles = refs
    .map((r) => (r && typeof r === "object" ? String((r as { title?: unknown }).title ?? "") : ""))
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 8);
  // v0.14.13: every reference IMAGE is attached as a real binary image item
  // in this same /chat/stream request and explicitly bound as 参考图1…N with
  // its role. `attached` carries the resolved attachments; when omitted (test
  // hook / legacy callers) the same numbered binding is derived from
  // referenceMedia so the prompt still names each image's index and role.
  const attachedImages = Array.isArray(attached) ? attached : [];
  const imageRefs = refs.filter(isAttachableImageReference);
  const mediaForAttach =
    nodeType === "image" || nodeType === "video" || nodeType === "compose";
  const bindingEntries: ReferenceBindingEntry[] = attachedImages.length
    ? attachedImages
    : mediaForAttach
      ? imageRefs.map((r, i) => bindingEntryFromRef(r, i))
      : [];
  const bindingBlock = bindingEntries.length ? buildReferenceBindingBlock(bindingEntries) : "";
  const otherRefsNote =
    refs.length > 0 && !bindingEntries.length
      ? `\n（注：这条请求在画布里带了参考素材${refTitles.length ? `：${refTitles.map((t) => `「${t}」`).join("、")}` : ""}；文字类参考请按上面的描述使用。）`
      : "";
  const refNote = `${bindingBlock}${otherRefsNote}`;
  const attachedCount = attachedImages.length || bindingEntries.length;
  // v0.14.14: API-only official endpoints never silently run as another model.
  const modelRoute = resolveMuseModelRoute(model);
  if (modelRoute && !modelRoute.directSupported) {
    throw new Error(apiOnlyDirectMessage(modelRoute.id));
  }
  if (nodeType === "image") {
    // v0.14.14: honor Muse Image 1 when it was explicitly selected instead of
    // silently rewriting every image request to muse-image-2.0.
    const imageModelLine =
      modelRoute?.id === "muse-image-1.0"
        ? "图片模型：Muse Image 1（muse-image-1.0，联网搜索生图）。请务必用 Muse Image 1（muse-image-1.0）生成，不要换旧版或其它模型"
        : "图片模型：muse-image-2.0（请务必用 Muse Image 2 生成，不要换旧版或其它模型）";
    return (
      `请直接用你的图片生成工具生成图片，不要只讨论或只写提示词。\n` +
      `${imageModelLine}。\n画面要求：${prompt}\n` +
      `画幅：${aspect}；分辨率：${resolution}；数量：${count} 张。\n` +
      `生成好后请把图片作为图片卡片/附件直接发给我。${refNote}`
    );
  }
  if (nodeType === "video" || nodeType === "compose") {
    // v0.11.0: paired dialogue + duration + audio pacing anchor (音画同步).
    const avBlock =
      formatAvPacingPrompt(params.avPacing) ||
      formatAvPacingPrompt(
        args.params && typeof args.params === "object"
          ? (args.params as Record<string, unknown>).avPacing
          : null,
      );
    // v0.11.6: Muse Video 2 (muse-video-2.0) — 4–30s synchronized audio-video.
    // v0.14.14: normalize by node type — any non-classic model (including the
    // default / 智能模型) routes to Muse Video 2; legacy "Muse Video" stays.
    const routedVideoModel = normalizeModelForNodeType(nodeType, model || "muse-video-2.0");
    const isMuseVideo2 =
      normalizeMuseVideo2Model(routedVideoModel) || !isLegacyMuseVideoClassic(routedVideoModel);
    if (isMuseVideo2) {
      const videoDuration = clampMuseVideo2Duration(duration);
      const ratio = normalizeMuseVideo2Ratio(aspect);
      const attachedHint =
        attachedCount > 0
          ? `本消息已真实附带 ${attachedCount} 张参考图（参考图1…参考图${attachedCount}，即 @Image1…@Image${attachedCount}）。`
          : "";
      const refHint =
        refs.length > 0
          ? `${attachedHint}参考素材已随本请求带入${refTitles.length ? `（${refTitles.map((t) => `「${t}」`).join("、")}）` : ""}：参考图请按 @Image1…@Image20 引用，参考视频按 @Video1…@Video5，参考音频按 @Audio1…@Audio5；保留 @Video1 原声用 "Keep @Video1's original audio unchanged."，照搬 @Audio1 配乐用 "Copy the audio from @Audio1 as is."（不可与 previous_video 连用）。`
          : "参考素材：后续补参考图/参考视频/参考音频时请用 @Image1…@Image20 / @Video1…@Video5 / @Audio1…@Audio5 引用；保留 @Video1 原声用 \"Keep @Video1's original audio unchanged.\"，照搬 @Audio1 配乐用 \"Copy the audio from @Audio1 as is.\"（不可与 previous_video 连用）；需要无缝延续上一段视频时用 previous_video。";
      return (
        `请直接用你的视频生成工具生成一条视频（最终输出 MP4 视频文件），不要只写脚本、分镜或提示词，也不要反问。\n` +
        `视频模型：Muse Video 2（muse-video-2.0，30 秒音画同步）。请务必用 Muse Video 2（muse-video-2.0）生成，不要换其他模型。\n` +
        `画面要求：${prompt}\n` +
        `画幅/比例：${ratio}（支持 9:16 / 16:9 / 3:4 / 4:3 / 1:1 / 21:9）；时长：${videoDuration} 秒（4–30 整秒）；分辨率：720p 24fps H.264 + 原生音画同步 AAC 音轨；数量：1 条。\n` +
        `音画同步要求：台词用引号写明并标注说话人（例：小美：“别走！”），口型与台词逐字对齐（lip-sync），加入与画面匹配的自然环境音与动作音效（SFX），人声、音效与画面保持同一时间轴。\n` +
        `${refHint}\n` +
        (avBlock ? `${avBlock}\n` : "") +
        `生成完成后，请务必把最终视频（.mp4 视频文件 / 视频卡片或附件）直接发给我；如果还在渲染，可以先回复“已开始生成”，完成后再把视频文件发回来。${refNote}`
      );
    }
    return (
      `请直接用你的视频生成工具生成一条视频（最终输出 MP4 视频文件），不要只写脚本、分镜或提示词，也不要反问。\n画面要求：${prompt}\n` +
      `画幅：${aspect}；时长：${duration} 秒；分辨率：${resolution}；数量：1 条。\n` +
      (avBlock ? `${avBlock}\n` : "") +
      `生成完成后，请务必把最终视频（.mp4 视频文件 / 视频卡片或附件）直接发给我；如果还在渲染，可以先回复“已开始生成”，完成后再把视频文件发回来。${refNote}`
    );
  }
  if (nodeType === "audio") {
    return (
      `请直接生成音频（配音/音乐），不要只给文字说明。\n` +
      `音频模型：${STUDIO_LATEST_MODELS.audio}（请务必用 Muse Audio 生成，不要换其他模型）。\n内容要求：${prompt}\n` +
      `生成好后请把音频文件直接发给我。${refNote}`
    );
  }
  if (nodeType === "script") {
    // v0.14.14: honor Muse Wonder / Spark / Ember when selected for scripts.
    const scriptRoute = resolveMuseModelRoute(model);
    const scriptModelLine =
      scriptRoute && scriptRoute.modality === "script"
        ? officialModelPromptSpec("script", scriptRoute.id).line
        : `脚本模型：${STUDIO_LATEST_MODELS.script}`;
    return (
      `${scriptModelLine}。\n请直接写出可用的脚本/分镜内容，不要客套，直接给结果：\n${prompt}`
    );
  }
  const textRoute = resolveMuseModelRoute(model);
  const textModelLine =
    textRoute && (textRoute.modality === "script" || textRoute.modality === "text")
      ? officialModelPromptSpec("text", textRoute.id).line
      : `文本模型：${STUDIO_LATEST_MODELS.text}`;
  return `${textModelLine}。\n请直接写出内容（只要正文结果，不要客套）：\n${prompt}${refNote}`;
}

function mediaMatchesNodeType(media: DirectMediaRef[], nodeType: string): DirectMediaRef[] {  if (nodeType === "image") return media.filter((m) => m.kind === "image");
  if (nodeType === "video" || nodeType === "compose") return media.filter((m) => m.kind === "video");
  if (nodeType === "audio") return media.filter((m) => m.kind === "audio");
  return media.filter((m) => m.kind === "image" || m.kind === "video" || m.kind === "audio");
}

function mediaLabelOfNodeType(nodeType: string): string {
  return nodeType === "image" ? "图片" : nodeType === "video" || nodeType === "compose" ? "视频" : "音频";
}

function historyEventTsMs(e: Record<string, unknown>): number {
  if (typeof e.ts_ms === "number") return e.ts_ms;
  const raw = e.created_at ?? e.createdAt ?? e.ts ?? e.timestamp;
  if (typeof raw === "number") return raw < 1e12 ? raw * 1000 : raw;
  if (typeof raw === "string" && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function historyEventMessageId(e: Record<string, unknown>): string {
  const direct = pickString(e, ["message_id", "messageId", "id"]);
  if (direct) return direct;
  const payload = e.payload;
  if (payload && typeof payload === "object") {
    return pickString(payload as Record<string, unknown>, ["message_id", "messageId", "id"]);
  }
  return "";
}

/**
 * v0.9.7: start reading Muse's chat history for THIS turn only — events after
 * our sent message (matched by message id) or, when the id isn't stored in
 * history, events timestamped around/after the request. Old assistant messages
 * before our turn are never re-matched as media.
 */
function extractTurnFromHistory(
  events: Array<Record<string, unknown>>,
  messageId: string,
  startedAt: number,
  opts?: { turnIds?: Set<string>; allowUnattributed?: boolean },
): { refs: DirectMediaRef[]; texts: string[] } {
  const needle = messageId.trim();
  let startIdx = -1;
  if (needle) {
    startIdx = events.findIndex((e) => historyEventMessageId(e) === needle);
  }
  let candidates: Array<Record<string, unknown>>;
  if (startIdx >= 0) {
    candidates = events.slice(startIdx + 1);
  } else {
    candidates = events.filter((e) => {
      const ts = historyEventTsMs(e);
      return ts > 0 && ts >= startedAt - 5000;
    });
  }
  const turnIds = opts?.turnIds ?? (needle ? new Set([needle]) : new Set<string>());
  const allowUnattributed = opts?.allowUnattributed !== false;
  const refs: DirectMediaRef[] = [];
  const texts: string[] = [];
  for (const e of candidates) {
    const evName = String(e.event_name ?? e.event ?? "");
    if (evName === "message.user" || evName === "delta.user") continue;
    // v0.11.4: with several generation jobs waiting on the same chat, a
    // follow-up that carries reply_to_message_id belongs to exactly one turn.
    // Events without reply target are only claimable by the oldest wait.
    const target = eventReplyTarget(e);
    if (target && turnIds.size > 0) {
      if (!turnIds.has(target)) continue;
    } else if (!target && !allowUnattributed) {
      continue;
    }
    extractMediaRefs(e, refs);
    if (evName === "message.assistant") {
      const t =
        typeof e.display_text === "string"
          ? e.display_text
          : typeof e.content === "string"
            ? e.content
            : typeof e.text === "string"
              ? e.text
              : "";
      if (t.trim()) texts.push(t.trim());
    }
  }
  return { refs, texts };
}

type AsyncGenerationWaitResult = {
  media: DirectMediaRef[];
  lastText: string;
  followUps: string[];
  timedOut: boolean;
  reconnectFailed?: boolean;
};

/**
 * v0.9.7: after Muse accepts a generation request and replies with text only,
 * keep listening on the live /chat/subscribe stream AND poll /chat/history
 * periodically until the generated file arrives or the generous window expires.
 *
 * v0.10.4: videos take 1–5+ minutes; an Android NAT/VPN/background WS drop
 * used to `break` immediately and fail the video even though Muse's VM was
 * still rendering it. Now a dropped socket is reconnected with backoff
 * (2s → 4s → 6s → 8s → 10s, cap 6 consecutive failures), the chat listener
 * re-attaches to the new gateway, and `/chat/history` is polled right away.
 *
 *   - video / compose: wait up to timings.videoMs (default 8 min)
 *   - video / compose with duration >= 20s (Muse Video 2 20–30s): timings.videoLongMs (default 10 min)
 *   - image / audio:   wait up to timings.imageMs / audioMs (default 3 min)
 */
async function waitForAsyncGenerationMedia(params: {
  nodeType: string;
  messageId: string;
  /** v0.11.4: assistant reply ids of this turn (reply_to attribution). */
  assistantMessageIds?: string[];
  /** v0.11.6: video duration (s) — 20–30s Muse Video 2 clips get the 10-min window. */
  durationSec?: number;
  initialText: string;
  startedAt: number;
  signal?: AbortSignal;
  onProgress?: (note: string) => void;
}): Promise<AsyncGenerationWaitResult> {
  const driver = getDirectTurnDriver();
  const timings = generationTimings;
  const longVideo =
    (params.nodeType === "video" || params.nodeType === "compose") &&
    (params.durationSec ?? 0) >= 20;
  const waitMs =
    params.nodeType === "video" || params.nodeType === "compose"
      ? longVideo
        ? timings.videoLongMs
        : timings.videoMs
      : params.nodeType === "image"
        ? timings.imageMs
        : timings.audioMs;
  const deadline = Math.max(Date.now() + 1000, params.startedAt + Math.max(50, waitMs));
  const pollMs = Math.max(10, driver.pollMs || 1000);
  const historyPollMs = Math.max(10, driver.historyPollMs || DEFAULT_DIRECT_HISTORY_POLL_MS);
  // v0.11.4: register this wait so parallel jobs don't steal each other's
  // media, and match reply_to_message_id against this turn's message ids.
  const waitId = `async-wait-${(asyncWaitSeq += 1)}`;
  activeAsyncWaits.set(waitId, { seq: asyncWaitSeq, startedAt: params.startedAt, messageId: params.messageId });
  const turnIds = new Set<string>(
    [params.messageId, ...(params.assistantMessageIds ?? [])]
      .map((v) => (typeof v === "string" ? v.trim() : ""))
      .filter(Boolean),
  );
  const attributionOf = (obj: Record<string, unknown>): "yes" | "no" | "unknown" => {
    const target = eventReplyTarget(obj);
    if (!target || turnIds.size === 0) return "unknown";
    return turnIds.has(target) ? "yes" : "no";
  };
  const canClaimUnattributed = (): boolean => isOldestActiveAsyncWait(waitId);
  const reconnectDelays = (
    driver.reconnectDelaysMs && driver.reconnectDelaysMs.length
      ? driver.reconnectDelaysMs
      : DEFAULT_DIRECT_RECONNECT_DELAYS_MS
  ).map((n) => Math.max(5, Number(n) || 5));
  const mediaLabel = mediaLabelOfNodeType(params.nodeType);
  const MAX_CONSECUTIVE_RECONNECT_FAILURES = 6;
  const MAX_TOTAL_RECONNECTS = 20;
  const refs: DirectMediaRef[] = [];
  const followUps: string[] = [];
  const seenTexts = new Set<string>();
  const initial = params.initialText.trim();
  if (initial) seenTexts.add(initial);
  let lastText = initial;
  let wake: (() => void) | null = null;
  const notify = (): void => {
    const w = wake;
    wake = null;
    w?.();
  };
  const addRefs = (found: DirectMediaRef[]): void => {
    for (const ref of found) {
      if (!ref.rawPath || refs.some((x) => x.rawPath === ref.rawPath)) continue;
      // v0.11.4: never re-deliver media another waiting job already claimed.
      if (claimedAsyncMediaPaths.has(ref.rawPath)) continue;
      refs.push(ref);
    }
  };
  const addText = (t: string): void => {
    const cleaned = t.trim();
    if (!cleaned || seenTexts.has(cleaned)) return;
    seenTexts.add(cleaned);
    followUps.push(cleaned);
    lastText = cleaned;
  };
  let lastProgressNote = "";
  const reportProgress = (note: string): void => {
    if (!note || note === lastProgressNote) return;
    lastProgressNote = note;
    try {
      params.onProgress?.(note);
    } catch {
      /* ignore */
    }
  };
  reportProgress("Muse 已开始生成，正在等待文件返回…");

  // Live stream listener: delta.presentation / widget.state_updated /
  // task.status carry async presentations; message.assistant carries the
  // follow-up "video is ready" message.
  const listener = (obj: Record<string, unknown>): void => {
    const tsMs = typeof obj.ts_ms === "number" ? obj.ts_ms : 0;
    if (tsMs > 0 && tsMs < params.startedAt - 5000) return;
    // v0.11.4: only accept events that belong to this turn — exact match via
    // reply_to_message_id, or (when unattributed) only the oldest active wait.
    const attribution = attributionOf(obj);
    if (attribution === "no") return;
    if (attribution === "unknown" && !canClaimUnattributed()) return;
    const ev = typeof obj.event === "string" ? obj.event : "";
    const payload =
      obj.payload && typeof obj.payload === "object"
        ? (obj.payload as Record<string, unknown>)
        : {};
    const found: DirectMediaRef[] = [];
    extractMediaRefs(payload, found);
    if (found.length) {
      const before = refs.length;
      addRefs(found);
      if (refs.length !== before) notify();
    }
    if (ev === "message.assistant" || ev === "delta.message_done") {
      const t =
        ev === "message.assistant"
          ? typeof payload.display_text === "string"
            ? payload.display_text
            : typeof payload.content === "string"
              ? payload.content
              : typeof payload.text === "string"
                ? payload.text
                : ""
          : extractTranscriptText(payload);
      if (t.trim()) {
        addText(t);
        notify();
      }
    }
  };

  let activeGw: DirectTurnGateway | null = driver.getGateway();
  let removeListener: () => void = () => undefined;
  const attachListener = (gw: DirectTurnGateway | null): void => {
    try {
      removeListener();
    } catch {
      /* old socket may already be gone */
    }
    removeListener = () => undefined;
    activeGw = gw;
    if (!gw) return;
    try {
      removeListener = gw.addChatListener(listener);
    } catch {
      /* ignore */
    }
  };
  attachListener(activeGw);

  const abortableDelay = (ms: number, floorToDeadline = true): Promise<void> =>
    new Promise<void>((resolve) => {
      if (ms <= 0 || params.signal?.aborted) {
        resolve();
        return;
      }
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        params.signal?.removeEventListener("abort", finish);
        resolve();
      };
      const capped = floorToDeadline
        ? Math.min(ms, Math.max(10, deadline - Date.now()))
        : ms;
      const timer = setTimeout(finish, Math.max(10, capped));
      params.signal?.addEventListener("abort", finish);
    });

  let nextHistoryPollAt = 0;
  let consecutiveReconnectFailures = 0;
  let totalReconnects = 0;
  let reconnectFailed = false;
  let heartbeatAt = Date.now() + 20000;

  try {
    while (Date.now() < deadline) {
      if (params.signal?.aborted) break;
      if (mediaMatchesNodeType(refs, params.nodeType).length > 0) break;

      // Adopt a gateway that was reconnected elsewhere (e.g. by askMuseDirect)
      // instead of staying stuck on the dead socket.
      const currentGw = driver.getGateway();
      if (currentGw && !currentGw.isClosed && currentGw !== activeGw) {
        attachListener(currentGw);
        nextHistoryPollAt = 0;
        consecutiveReconnectFailures = 0;
        reportProgress(`已重新连接，继续等待 Muse 生成${mediaLabel}…`);
      }
      if (activeGw && activeGw.isClosed) attachListener(null);

      if (!activeGw) {
        if (
          consecutiveReconnectFailures >= MAX_CONSECUTIVE_RECONNECT_FAILURES ||
          totalReconnects >= MAX_TOTAL_RECONNECTS
        ) {
          reconnectFailed = true;
          break;
        }
        const delay =
          reconnectDelays[Math.min(consecutiveReconnectFailures, reconnectDelays.length - 1)] ?? 2000;
        reportProgress(`连接波动，正在重连继续等待${mediaLabel}…`);
        await abortableDelay(delay);
        if (params.signal?.aborted) break;
        if (Date.now() >= deadline) break;
        totalReconnects += 1;
        let nextGw: DirectTurnGateway | null = null;
        try {
          nextGw = driver.reconnect ? await driver.reconnect() : null;
        } catch {
          nextGw = null;
        }
        if (nextGw && !nextGw.isClosed) {
          attachListener(nextGw);
          nextHistoryPollAt = 0;
          consecutiveReconnectFailures = 0;
          reportProgress(`已重新连接，继续等待 Muse 生成${mediaLabel}…`);
          continue;
        }
        consecutiveReconnectFailures += 1;
        reportProgress(`连接波动，正在重连继续等待${mediaLabel}…`);
        continue;
      }

      const now = Date.now();
      if (now >= nextHistoryPollAt) {
        // v0.11.4: 2s for the first 30s → 3s up to 90s → 4.5s afterward
        // (a test driver with a smaller historyPollMs keeps its fast cadence).
        nextHistoryPollAt = now + Math.min(historyPollMs, historyPollDelayMs(now - params.startedAt));
        try {
          const res = await activeGw.request(
            "GET",
            "/chat/history?limit=40&transcript_mode=messages",
            undefined,
            undefined,
            15000,
          );
          if (res.status >= 200 && res.status < 300 && res.bodyText) {
            const data = JSON.parse(res.bodyText) as {
              result?: { chat_events?: Array<Record<string, unknown>> };
            };
            const events = Array.isArray(data?.result?.chat_events)
              ? data.result!.chat_events!
              : [];
            const turn = extractTurnFromHistory(events, params.messageId, params.startedAt, {
              turnIds,
              allowUnattributed: canClaimUnattributed(),
            });
            addRefs(turn.refs);
            for (const t of turn.texts) addText(t);
          }
        } catch {
          /* keep waiting through transient history errors — the socket
             close event turns into a reconnect on the next iteration */
        }
      }
      if (mediaMatchesNodeType(refs, params.nodeType).length > 0) break;

      // Periodic heartbeat: keeps job.updatedAt fresh so the UI knows the
      // wait is alive (and shows elapsed time while Muse renders).
      if (Date.now() >= heartbeatAt) {
        heartbeatAt = Date.now() + 20000;
        if (!lastProgressNote.includes("正在重连")) {
          const elapsedSec = Math.max(1, Math.round((Date.now() - params.startedAt) / 1000));
          reportProgress(`Muse 正在生成${mediaLabel}（已等 ${elapsedSec} 秒）…`);
        }
      }

      if (Date.now() >= deadline) break;
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const sleepMs = Math.min(pollMs, Math.max(10, remaining));
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (wake === resolve) wake = null;
          resolve();
        }, sleepMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  } finally {
    try {
      removeListener();
    } catch {
      /* ignore */
    }
    activeAsyncWaits.delete(waitId);
  }
  const matched = mediaMatchesNodeType(refs, params.nodeType);
  // v0.11.4: claim this job's media so parallel waits never re-deliver it.
  for (const m of matched) {
    if (m.rawPath) claimedAsyncMediaPaths.add(m.rawPath);
  }
  return {
    media: matched.length > 0 ? refs : [],
    lastText,
    followUps,
    timedOut: matched.length === 0,
    ...(reconnectFailed ? { reconnectFailed: true } : {}),
  };
}

async function directEnqueueGeneration(
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  ensureLoggedInForDirect();
  const canvasId = String(args.canvasId ?? "");
  const nodeId = String(args.nodeId ?? "");
  const nodeType = String(args.nodeType ?? "image");
  if (nodeType === "sequence") {
    throw new ActionError("序列节点不直接生成：先入时间线，再对成片节点生成/合成。", 400);
  }
  const params =
    args.params && typeof args.params === "object"
      ? (args.params as Record<string, unknown>)
      : {};
  const rawModel = typeof params.model === "string" ? params.model : "";
  // v0.14.14: API-only official endpoints (voice transcribe / realtime voice /
  // SAM 3.1) are refused with an honest hint BEFORE any attachment download,
  // quota spend or silent wrong-model run.
  const modelCheck = assertDirectModelRunnable(rawModel);
  if (!modelCheck.ok) throw new ActionError(modelCheck.message, 400, "MODEL_API_ONLY");
  const routedModel = normalizeModelForNodeType(nodeType, rawModel);
  const timings = generationTimings;
  const jobDurationSec =
    typeof params.duration === "number" && Number.isFinite(params.duration)
      ? Math.round(params.duration)
      : 10;
  const longVideo = (nodeType === "video" || nodeType === "compose") && jobDurationSec >= 20;
  const timeoutMs =
    nodeType === "video" || nodeType === "compose"
      ? longVideo
        ? timings.videoLongMs
        : timings.videoMs
      : nodeType === "image"
        ? timings.imageMs
        : nodeType === "audio"
          ? timings.audioMs
          : timings.textMs;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  // v0.14.14: persist an explicit deadline with the task start time so a
  // stalled/backgrounded task is reaped cleanly on resume.
  const deadlineAt = new Date(nowMs + timeoutMs).toISOString();
  const rawReferenceMedia = Array.isArray(args.referenceMedia) ? args.referenceMedia : [];
  // v0.14.13: resolve EVERY reference image into a real attachment BEFORE
  // the job is created / sent. A failure aborts the enqueue with an honest,
  // specific error — no silent text-only fallback that burns the user's
  // Muse quota on an unconditioned image.
  const wantsReferenceAttachments =
    nodeType === "image" || nodeType === "video" || nodeType === "compose";
  let attachedImages: ResolvedRefImage[] = [];
  if (wantsReferenceAttachments) {
    try {
      attachedImages = await resolveDirectReferenceAttachments(rawReferenceMedia);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new ActionError(msg, 400, "REF_ATTACH_FAILED");
    }
  }
  // Keep the persisted job row small: the attachment bytes live only in the
  // in-memory closure below, never in localStorage.
  const slimReferenceMedia = rawReferenceMedia.map((r) => {
    if (!r || typeof r !== "object") return r;
    const rec = r as Record<string, unknown>;
    const url = typeof rec.url === "string" ? rec.url : "";
    if (url.length <= 2048) return rec;
    return { ...rec, url: "" };
  });
  const job: DirectJob = {
    id: `djob-${Date.now().toString(36)}-${randomBytes(3).reduce((s, b) => s + b.toString(16).padStart(2, "0"), "")}`,
    canvasId,
    nodeId,
    nodeType,
    title: String(args.title ?? ""),
    prompt: String(args.prompt ?? args.content ?? ""),
    params: {
      model: routedModel || "Muse 直连",
      aspect: typeof params.aspect === "string" ? params.aspect : "16:9",
      resolution: typeof params.resolution === "string" ? params.resolution : "2K",
      duration: typeof params.duration === "number" ? params.duration : 10,
      count: typeof params.count === "number" ? params.count : 1,
      textLock: params.textLock ?? null,
      // v0.11.0: paired dialogue/duration/audio pacing anchor for video prompts.
      avPacing: params.avPacing ?? null,
    },
    referenceMedia: slimReferenceMedia,
    status: "running",
    agentRunId: typeof args.agentRunId === "string" ? args.agentRunId : null,
    resultMediaUrl: "",
    resultPosterUrl: "",
    resultThumbUrl: "",
    extraMediaUrls: [],
    resultText: "",
    resultShots: [],
    error: "",
    taskId: null,
    spawnedAt: now,
    claimedAt: now,
    finishedAt: null,
    createdAt: now,
    updatedAt: now,
    deadlineAt,
  };

  const jobs = readJobs();
  jobs.push(job);
  writeJobs(jobs);

  const controller = new AbortController();
  activeJobControllers.set(job.id, controller);

  const updateJob = (patch: Partial<DirectJob>): void => {
    const all = readJobs();
    const idx = all.findIndex((j) => j.id === job.id);
    if (idx < 0) return;
    const cur = all[idx];
    if (!cur) return;
    if (cur.status === "cancelled" && patch.status !== undefined && patch.status !== "cancelled") {
      // A cancelled job never comes back.
      return;
    }
    all[idx] = { ...cur, ...patch, updatedAt: new Date().toISOString() };
    writeJobs(all);
  };

  void (async () => {
    try {
      const instruction = buildGenerationPrompt(args, job, attachedImages);
      const isMedia = nodeType === "image" || nodeType === "video" || nodeType === "audio" || nodeType === "compose";
      const res = await runWithAccountFailover(async () => {
        const askStartedAt = Date.now();
        const r = await getDirectTurnDriver().ask(instruction, {
          timeoutMs,
          images: attachedImages.length ? attachedImages : undefined,
          // Generated media arrives as a separate assistant presentation after
          // the text reply (~20s for an image); keep listening briefly, then
          // fail honestly instead of spinning forever.
          completeSettleMs: !isMedia
            ? 0
            : nodeType === "video" || nodeType === "compose"
              ? timings.videoSettleMs
              : nodeType === "image"
                ? timings.imageSettleMs
                : timings.audioSettleMs,
          stopWhen: (media) => {
            const wantCount =
              nodeType === "image" && typeof job.params.count === "number"
                ? Math.max(1, job.params.count)
                : 1;
            return mediaMatchesNodeType(media, nodeType).length >= wantCount;
          },
          signal: controller.signal,
        });
        if (!isMedia) return r;
        const matchedNow = mediaMatchesNodeType(r.media ?? [], nodeType);
        if (matchedNow.length > 0) return r;
        const replyText = (r.text || "").trim();
        // v0.9.6: a quota / auth error may come back as a plain text reply
        // with no media (e.g. "You've reached your weekly limit"). Throw so
        // the pool can switch accounts and retry.
        if (replyText && (isQuotaExhaustedError(replyText) || isAuthInvalidError(replyText))) {
          throw new Error(replyText);
        }
        if (!replyText) return r;
        // Explicit refusal / generation error → fail honestly without waiting.
        if (isExplicitGenerationRefusal(replyText) && !isAsyncAcceptedReply(replyText)) return r;
        // v0.9.7: Muse accepted the generation request in text and sends the
        // real file asynchronously later (「已经开始生成了：9:16 竖屏…」). Wait
        // for the follow-up media instead of failing immediately. Video/image
        // jobs treat any non-error acknowledgement as accepted; other kinds
        // wait when the reply clearly says it's generating.
        const wantsAsyncWait =
          isAsyncAcceptedReply(replyText) ||
          nodeType === "video" ||
          nodeType === "compose" ||
          nodeType === "image";
        if (!wantsAsyncWait) return r;
        const waited = await waitForAsyncGenerationMedia({
          nodeType,
          messageId: r.messageId || "",
          assistantMessageIds: r.assistantMessageIds ?? [],
          durationSec: jobDurationSec,
          initialText: replyText,
          startedAt: askStartedAt,
          signal: controller.signal,
          onProgress: (note) => updateJob({ progress: note }),
        });
        if (controller.signal.aborted) return r;
        return {
          ...r,
          text: waited.lastText || r.text,
          followUps: [...(r.followUps ?? []), ...waited.followUps],
          media: [...(r.media ?? []), ...waited.media],
          ...(waited.reconnectFailed ? { reconnectFailed: true } : {}),
        };
      });

      if (controller.signal.aborted) {
        updateJob({
          status: "cancelled",
          error: "已停止生成",
          progress: "",
          finishedAt: new Date().toISOString(),
        });
        return;
      }

      // Re-read the job in case it was cancelled while waiting.
      const cur = readJobs().find((j) => j.id === job.id);
      if (cur?.status === "cancelled") return;

      if (!isMedia) {
        const textOut = (res.text || "").trim();
        if (!textOut) {
          updateJob({
            status: "failed",
            error: "Muse 没有返回文字内容（直连回复为空），可以重新点生成再试一次。",
            finishedAt: new Date().toISOString(),
          });
          return;
        }
        updateJob({
          status: "done",
          resultText: textOut,
          // Script nodes render a storyboard table: parse rows from the text
          // (falls back to one shot carrying the whole reply).
          resultShots: nodeType === "script" ? parseScriptShotsFromText(textOut) : [],
          progress: "",
          finishedAt: new Date().toISOString(),
          error: "",
        });
        return;
      }

      const matched = mediaMatchesNodeType(res.media, nodeType);
      if (matched.length === 0) {
        const reconnectNote = (res as { reconnectFailed?: boolean }).reconnectFailed
          ? "（等待期间直连通道断开，自动重连多次仍失败）"
          : "";
        updateJob({
          status: "failed",
          error:
            `直连模式下 Muse 没有返回可下载的${mediaLabelOfNodeType(nodeType)}文件` +
            reconnectNote +
            (res.text ? `（只回复了文字：「${excerpt(res.text, 80)}」）` : "（没有收到回复）") +
            "。Muse 可能还在后台生成，可以稍后到 muse.ai 网页版查看，或重新点生成再试；也可以在「··· → 后端」配置有权限的 Muse 空间 / 自定义后端。",
          progress: "",
          finishedAt: new Date().toISOString(),
        });
        return;
      }

      // v0.10.4: the socket may have cycled while Muse was rendering; pass the
      // current gateway (possibly null/closed) — downloadWorkspaceMedia
      // reconnects and retries on a fresh channel before giving up.
      const gateway =
        activeConnection?.gateway ??
        (getDirectTurnDriver().getGateway() as unknown as DirectGateway | null) ??
        null;
      const urls: string[] = [];
      let posterOrThumb = "";
      for (const m of matched.slice(0, 8)) {
        const dataUrl = await downloadWorkspaceMedia(gateway, m);
        urls.push(dataUrl);
        if (m.kind === "image" && !posterOrThumb) posterOrThumb = dataUrl;
      }
      const first = urls[0] ?? "";
      updateJob({
        status: "done",
        resultMediaUrl: first,
        extraMediaUrls: urls.slice(1),
        resultPosterUrl: nodeType === "image" ? "" : posterOrThumb,
        resultThumbUrl: nodeType === "image" ? first : "",
        resultText: res.text || "",
        progress: "",
        finishedAt: new Date().toISOString(),
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const cur = readJobs().find((j) => j.id === job.id);
      if (cur?.status === "cancelled" || controller.signal.aborted) {
        updateJob({
          status: "cancelled",
          error: "已停止生成",
          finishedAt: new Date().toISOString(),
        });
      } else {
        updateJob({
          status: "failed",
          error: `直连生成失败：${message}`,
          progress: "",
          finishedAt: new Date().toISOString(),
        });
      }
    } finally {
      activeJobControllers.delete(job.id);
    }
  })();

  const video = nodeType === "video" ? 1 : 0;
  const image = nodeType === "image" ? Math.max(1, Math.min(8, Number(job.params.count) || 1)) : 0;
  const audio = nodeType === "audio" ? 1 : 0;
  return {
    jobId: job.id,
    status: "running",
    spawned: true,
    taskId: null,
    error: null,
    queueAhead: 0,
    quotaEstimate: {
      video,
      image,
      audio,
      label: "直连模式 · 使用你账号自己的 Muse 额度",
    },
  };
}

export type ReapedDirectJob = {
  jobId: string;
  nodeId: string;
  title: string;
  reason: "timeout";
  message: string;
};

/**
 * v0.14.14: reap stalled running/queued direct jobs whose persisted deadline
 * has passed (app backgrounded / WebSocket dropped / timers frozen). Marks
 * them failed with a one-tap retry message and aborts any live controller.
 */
export function reapStalledDirectJobs(
  nowMs = Date.now(),
): { reaped: ReapedDirectJob[]; jobs: DirectJob[] } {
  const jobs = readJobs();
  const reaped: ReapedDirectJob[] = [];
  let changed = false;
  for (const j of jobs) {
    if (j.status !== "running" && j.status !== "queued") continue;
    const deadline = j.deadlineAt ? Date.parse(j.deadlineAt) : NaN;
    const startedAt = Date.parse(j.spawnedAt || j.createdAt || "");
    const passed = Number.isFinite(deadline)
      ? nowMs >= deadline
      : Number.isFinite(startedAt) && nowMs - startedAt > directJobTimeoutMs(j);
    if (!passed) continue;
    const message = "生成等待超时（超过截止时间，WebSocket 可能已断开）。点「重试」重新生成。";
    j.status = "failed";
    j.error = message;
    j.progress = "";
    j.finishedAt = new Date(nowMs).toISOString();
    j.updatedAt = j.finishedAt;
    activeJobControllers.get(j.id)?.abort();
    changed = true;
    reaped.push({ jobId: j.id, nodeId: j.nodeId, title: j.title, reason: "timeout", message });
  }
  if (changed) writeJobs(jobs);
  return { reaped, jobs };
}

export type StalledDirectRecheckResult = {
  socketWasClosed: boolean;
  reconnected: boolean;
  reconnectFailed: boolean;
  statusChecked: boolean;
  statusOk: boolean;
  reaped: ReapedDirectJob[];
  jobs: DirectJob[];
};

/**
 * v0.14.14: resume-time recovery pass. When called on app resume
 * (visibilitychange → visible / native resume signal), it:
 *   1. detects a closed/missing direct WebSocket;
 *   2. attempts ONE safe reconnect;
 *   3. performs ONE status re-check (GET /chat/history?limit=1);
 *   4. reaps stalled jobs whose deadline passed.
 * The caller merges the returned jobs into the canvas so stalled nodes fail
 * cleanly with the one-tap 「重试生成」 button instead of spinning forever.
 */
export async function recheckStalledDirectTasksOnce(
  opts?: { nowMs?: number },
): Promise<StalledDirectRecheckResult> {
  const driver = getDirectTurnDriver();
  const gwBefore = driver.getGateway();
  const socketWasClosed = !isDirectGatewayOpen() || !gwBefore || Boolean(gwBefore.isClosed);
  let gw = gwBefore;
  let reconnected = false;
  let reconnectFailed = false;
  if (socketWasClosed) {
    try {
      const next = driver.reconnect ? await driver.reconnect() : null;
      if (next && !next.isClosed) {
        gw = next;
        reconnected = true;
      } else {
        reconnectFailed = true;
      }
    } catch {
      reconnectFailed = true;
    }
  }
  let statusChecked = false;
  let statusOk = false;
  if (gw && !gw.isClosed) {
    try {
      const res = await gw.request("GET", "/chat/history?limit=1", undefined, undefined, 8000);
      statusChecked = true;
      statusOk = res.status >= 200 && res.status < 300;
    } catch {
      statusChecked = true;
      statusOk = false;
      if (!reconnectFailed) {
        // The channel looked open but the status re-check failed → treat as dropped.
        reconnectFailed = true;
      }
    }
  } else if (!reconnectFailed) {
    reconnectFailed = true;
  }
  const reapedRes = reapStalledDirectJobs(opts?.nowMs ?? Date.now());
  return {
    socketWasClosed,
    reconnected,
    reconnectFailed,
    statusChecked,
    statusOk,
    reaped: reapedRes.reaped,
    jobs: reapedRes.jobs,
  };
}

function directGenerationStatus(args: Record<string, unknown>): { jobs: DirectJob[] } {
  const canvasId = String(args.canvasId ?? "");
  const jobs = readJobs();
  if (refreshStaleJobs(jobs)) writeJobs(jobs);
  return {
    jobs: jobs
      .filter((j) => j.canvasId === canvasId)
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 50),
  };
}

function directCancelGeneration(args: Record<string, unknown>): Record<string, unknown> {
  const jobId = String(args.jobId ?? "");
  const jobs = readJobs();
  const job = jobs.find((j) => j.id === jobId);
  if (!job) return { ok: true, cancelled: false, status: null };
  if (job.status !== "queued" && job.status !== "running") {
    return { ok: true, cancelled: false, status: job.status };
  }
  job.status = "cancelled";
  job.error = "已停止生成";
  job.progress = "";
  job.finishedAt = new Date().toISOString();
  job.updatedAt = job.finishedAt;
  writeJobs(jobs);
  const ctrl = activeJobControllers.get(jobId);
  ctrl?.abort();
  if (activeConnection && !activeConnection.gateway.isClosed) {
    void activeConnection.gateway.chatCancel();
  }
  return { ok: true, cancelled: true, status: "cancelled" };
}

function directRetryBackfill(args: Record<string, unknown>): Record<string, unknown> {
  const jobId = String(args.jobId ?? "");
  const job = readJobs().find((j) => j.id === jobId);
  if (!job) {
    return { ok: true, nodeFound: false, status: "awaiting-backfill" };
  }
  return { ok: true, nodeFound: true, status: job.status };
}

function directGenerationUsage(): Record<string, unknown> {
  const jobs = readJobs();
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const within = (j: DirectJob, ms: number): boolean => {
    const t = Date.parse(j.createdAt);
    return Number.isFinite(t) && now - t <= ms;
  };
  const count = (nodeTypes: string[], statuses: string[], ms: number): number =>
    jobs.filter(
      (j) => nodeTypes.includes(j.nodeType) && statuses.includes(j.status) && within(j, ms),
    ).length;
  const daily: Array<{ date: string; success: number; failed: number; quotaFailed: number }> = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(now - i * day);
    const key = d.toISOString().slice(0, 10);
    daily.push({ date: key, success: 0, failed: 0, quotaFailed: 0 });
  }
  for (const j of jobs) {
    const key = (j.createdAt || "").slice(0, 10);
    const bucket = daily.find((x) => x.date === key);
    if (!bucket) continue;
    if (j.status === "done") bucket.success += 1;
    if (j.status === "failed") bucket.failed += 1;
  }
  const videoSuccess7d = count(["video", "compose"], ["done"], 7 * day);
  return {
    checkedAt: new Date().toISOString(),
    status: "ok",
    video: {
      success24h: count(["video", "compose"], ["done"], day),
      failed24h: count(["video", "compose"], ["failed"], day),
      success7d: videoSuccess7d,
      failed7d: count(["video", "compose"], ["failed"], 7 * day),
      quotaFailed7d: 0,
      quotaFailed24h: 0,
      active: count(["video", "compose"], ["queued", "running"], 7 * day),
      queued: count(["video", "compose"], ["queued"], 7 * day),
      running: count(["video", "compose"], ["running"], 7 * day),
      lastQuotaFailAt: null,
      lastSuccessAt: null,
      earliestRolloutAt: null,
      daily,
    },
    image: {
      success24h: count(["image"], ["done"], day),
      success7d: count(["image"], ["done"], 7 * day),
      failed7d: count(["image"], ["failed"], 7 * day),
      active: count(["image"], ["queued", "running"], 7 * day),
    },
    audio: {
      success24h: count(["audio"], ["done"], day),
      success7d: count(["audio"], ["done"], 7 * day),
      failed7d: count(["audio"], ["failed"], 7 * day),
      active: count(["audio"], ["queued", "running"], 7 * day),
    },
    compose7d: count(["compose"], ["done"], 7 * day),
    pausedFullauto: null,
  };
}

// ---------------------------------------------------------------------------
// Action router (called by backend.ts for logged-in users without a space)
// ---------------------------------------------------------------------------

const DIRECT_UNSUPPORTED_LABELS: Record<string, string> = {
  requestTranscription: "语音转写",
  recognizeProductImage: "商品图识别",
  draftCommerceByName: "电商文案生成",
  testApiKey: "API Key 测试",
  generateWithApiKey: "自有 API Key 生成",
  createAgentSkill: "技能管理",
  deleteAgentSkill: "技能管理",
  importSkillFromWeb: "技能管理",
  ensureVideoPosters: "视频封面补全",
  ensureImageThumbs: "图片缩略图补全",
  uploadMedia: "素材上传",
};

function directUnsupported(action: string): ActionError {
  const label = DIRECT_UNSUPPORTED_LABELS[action] ?? "这个功能";
  return new ActionError(
    `直连模式（无需空间）暂不支持「${label}」：它需要 Muse 空间运行时或自定义后端。` +
      "本机画布的新建、编辑、保存照常可用，AI 对话与生成会直接走你账号自己的 Muse 直连通道；" +
      "要使用这个功能可以在「··· → 后端」连接有权限的 Muse 空间或后端地址。",
    501,
    "DIRECT_UNSUPPORTED",
  );
}

export async function invokeMuseDirectAction<T>(action: string, args: unknown): Promise<T> {
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  switch (action) {
    case "sendAgentMessage":
      return (await directSendAgentMessage(a)) as T;
    case "listAgentMessages":
      return directListAgentMessages(a) as T;
    case "stopAgentRun":
      return (await directStopAgentRun(a)) as T;
    case "enqueueGeneration":
      return (await directEnqueueGeneration(a)) as T;
    case "generationStatus":
      return directGenerationStatus(a) as T;
    case "generationUsage":
      return directGenerationUsage() as T;
    case "cancelGeneration":
      return directCancelGeneration(a) as T;
    case "retryGenerationBackfill":
      return directRetryBackfill(a) as T;
    case "listAgentSkills":
      return { skills: [] } as T;
    default:
      throw directUnsupported(action);
  }
}

// Test seam (used by /workspace/.research/direct-canvas-plan-test.ts): swap
// the Muse turn driver + gateway + wait timings without a live Noise VM.
export type { DirectTurnDriver };
export const __museDirectTestHooks = {
  setTurnDriver(driver: Partial<DirectTurnDriver> | null): void {
    directTurnDriverOverride = driver;
  },
  setActiveConnection(conn: ActiveConnection | null): void {
    activeConnection = conn;
  },
  setGenerationTimings(partial: Partial<typeof DEFAULT_GENERATION_TIMINGS> | null): void {
    generationTimings = partial
      ? { ...DEFAULT_GENERATION_TIMINGS, ...partial }
      : { ...DEFAULT_GENERATION_TIMINGS };
  },
  /* v0.10.4: direct unit access for /workspace/.research/video-direct-fix-test.ts */
  extractMediaRefs(value: unknown): DirectMediaRef[] {
    const out: DirectMediaRef[] = [];
    extractMediaRefs(value, out);
    return out;
  },
  /* v0.11.6: prompt builder access for /workspace/.research/muse-video-2-test.ts */
  buildGenerationPrompt(
    args: Record<string, unknown>,
    job: DirectJob,
    attached?: ResolvedRefImage[],
  ): string {
    return buildGenerationPrompt(args, job, attached);
  },
  defaultGenerationTimings(): typeof DEFAULT_GENERATION_TIMINGS {
    return { ...DEFAULT_GENERATION_TIMINGS };
  },
  readJobs(): DirectJob[] {
    return readJobs();
  },
  /* v0.14.14: protobuf framing / UTF-8 codec / resume reaper access for the audit hardening test. */
  framing: {
    encodeApplicationRequest,
    encodeServiceFrameRequest,
    encodeServiceFrameBodyChunk,
    encodeServiceRequest,
    decodePb,
    REQUEST_INLINE_BODY_MAX,
    REQUEST_BODY_CHUNK,
  },
  utf8Encode,
  utf8Decode,
  reapStalledDirectJobs,
  recheckStalledDirectTasksOnce,
  writeJobs(jobs: DirectJob[]): void {
    writeJobs(jobs);
  },
  clearJobMediaOverlay(): void {
    jobMediaOverlay.clear();
  },
  /* v0.11.4: reset parallel async-wait attribution registries between tests. */
  resetAsyncWaitState(): void {
    claimedAsyncMediaPaths.clear();
    activeAsyncWaits.clear();
    asyncWaitSeq = 0;
  },
};

