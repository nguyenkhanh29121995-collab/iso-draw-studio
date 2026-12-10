/**
 * Large binary frames on the live socket are sent in pieces, so no proxy needs a raised WebSocket
 * message limit: the first sync of a diagram full of images is several MB, every piece stays small.
 * SOURCE OF TRUTH: src/collab/chunks.ts; server/src/chunks.ts is a verbatim copy.
 *
 * A piece is [MSG_CHUNK, message id, index, count, bytes]; any other frame passes through unchanged.
 */
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';

export const MSG_CHUNK = 1;
export const CHUNK_SIZE = 192 * 1024;
let seq = 0;

/** The frame as it goes on the wire: itself, or pieces of at most `size` bytes of payload. */
export function splitFrame(frame: Uint8Array, size = CHUNK_SIZE): Uint8Array[] {
  if (frame.length <= size) return [frame];
  const id = seq = (seq + 1) % 0x7fffffff;
  const count = Math.ceil(frame.length / size), out: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_CHUNK);
    encoding.writeVarUint(e, id);
    encoding.writeVarUint(e, i);
    encoding.writeVarUint(e, count);
    encoding.writeVarUint8Array(e, frame.subarray(i * size, (i + 1) * size));
    out.push(encoding.toUint8Array(e));
  }
  return out;
}

/** Puts pieces back together (one per connection). */
export class FrameAssembler {
  private open = new Map<number, { count: number; got: number; pieces: (Uint8Array | undefined)[]; bytes: number }>();
  constructor(private maxBytes = 64 * 1024 * 1024) {}
  /** A whole frame when one is complete (or the frame was not a piece), else null. */
  push(frame: Uint8Array): Uint8Array | null {
    let id: number, index: number, count: number, piece: Uint8Array;
    try {
      const d = decoding.createDecoder(frame);
      if (decoding.readVarUint(d) !== MSG_CHUNK) return frame;
      id = decoding.readVarUint(d); index = decoding.readVarUint(d); count = decoding.readVarUint(d);
      piece = decoding.readVarUint8Array(d);
    } catch { return null; }
    if (count < 2 || index >= count || count * 1024 > this.maxBytes * 2) return null;
    let entry = this.open.get(id);
    if (!entry) {
      if (this.open.size >= 4) this.open.delete(this.open.keys().next().value!); // forget the oldest unfinished one
      entry = { count, got: 0, pieces: new Array(count), bytes: 0 };
      this.open.set(id, entry);
    }
    if (entry.count !== count || entry.pieces[index]) return null;
    entry.pieces[index] = piece; entry.got++; entry.bytes += piece.length;
    if (entry.bytes > this.maxBytes) { this.open.delete(id); return null; }
    if (entry.got < count) return null;
    this.open.delete(id);
    const whole = new Uint8Array(entry.bytes);
    let at = 0;
    for (const p of entry.pieces) { whole.set(p!, at); at += p!.length; }
    return whole;
  }
}
