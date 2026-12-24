/** Cuts a running recording into pieces and checks one recognizer against another. */

export const VOICE_SAMPLE_RATE = 16_000;
// Whisper reads 30 s windows. Long recordings in one go made it skip paragraphs.
const MIN_PIECE = VOICE_SAMPLE_RATE * 15;
const MAX_PIECE = VOICE_SAMPLE_RATE * 28;
const FRAME = VOICE_SAMPLE_RATE / 10;

/** One Float32Array per channel, all of the same length. */
export type AudioPiece = ReadonlyArray<Float32Array<ArrayBuffer>>;

/** The middle of the quietest 0.4 s between the shortest and the longest piece, over all channels. */
export function quietestCut(channels: AudioPiece): number {
  const levels: number[] = [];
  for (let start = MIN_PIECE; start + FRAME <= MAX_PIECE; start += FRAME) {
    let level = 0;
    for (const channel of channels)
      for (let index = start; index < start + FRAME; index++) level += channel[index]! ** 2;
    levels.push(level);
  }
  let best = 0;
  let bestLevel = Infinity;
  for (let index = 0; index + 4 <= levels.length; index++) {
    const level = levels[index]! + levels[index + 1]! + levels[index + 2]! + levels[index + 3]!;
    if (level < bestLevel) [best, bestLevel] = [index, level];
  }
  return MIN_PIECE + (best + 2) * FRAME;
}

/** Collects audio as it arrives and hands out a piece whenever enough of it is there. */
export class PieceCutter {
  private blocks: AudioPiece[] = [];
  private length = 0;

  /** All audio that has not been handed out yet. */
  pending(): AudioPiece {
    const count = this.blocks[0]?.length ?? 0;
    const joined = Array.from({ length: count }, (_, channel) => {
      const all = new Float32Array(this.length);
      let offset = 0;
      for (const block of this.blocks) {
        all.set(block[channel]!, offset);
        offset += block[channel]!.length;
      }
      return all;
    });
    this.blocks = count === 0 ? [] : [joined];
    return joined;
  }

  push(block: AudioPiece): AudioPiece | null {
    this.blocks.push(block);
    this.length += block[0]?.length ?? 0;
    if (this.length < MAX_PIECE) return null;
    const all = this.pending();
    const cut = quietestCut(all);
    this.blocks = [all.map((channel) => channel.slice(cut))];
    this.length -= cut;
    return all.map((channel) => channel.slice(0, cut));
  }
}

const wordsOf = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    // "ich ich ich weiß" counts once: Apple writes stutters down, Whisper does not.
    (word, index, all) => word !== all[index - 1],
  );

/** The share of `part`'s words that `whole` also has, from 0 to 1. */
export function sharedWords(part: string, whole: string): number {
  const words = wordsOf(part);
  if (words.length === 0) return 1;
  const left = new Map<string, number>();
  for (const word of wordsOf(whole)) left.set(word, (left.get(word) ?? 0) + 1);
  let shared = 0;
  for (const word of words) {
    const count = left.get(word) ?? 0;
    if (count > 0) {
      shared++;
      left.set(word, count - 1);
    }
  }
  return shared / words.length;
}

/**
 * Lines both texts up word by word and reports whether `text` lacks a sentence that `check` has, or
 * holds a passage `check` never heard. Single misheard words do not count.
 */
function strays(text: string, check: string): boolean {
  const a = wordsOf(text);
  const b = wordsOf(check);
  // common[i][j]: the most words a[i..] and b[j..] share in the same order.
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i]![j] =
        a[i] === b[j]
          ? common[i + 1]![j + 1]! + 1
          : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  let extra = 0;
  let missing = 0;
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      [extra, missing] = [0, 0];
      i++;
      j++;
    } else if (j === b.length || (i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!)) {
      extra++;
      i++;
    } else {
      missing++;
      j++;
    }
    if (extra >= 8 || missing - extra >= 6) return true;
  }
  return false;
}

export interface PieceTexts {
  /** The local model's text, or null when it could not run. */
  readonly model: string | null;
  /** Apple Speech in each language, the chosen language first; null when it could not run. */
  readonly apple: ReadonlyArray<string | null>;
}

/**
 * The model spells better, but it can swallow sentences or invent video outros. Apple Speech does
 * neither, so its text wins where the two disagree too much. The first Apple text is in the chosen
 * language: when Apple cannot hear that one, the others only tell whether anybody spoke. Null means
 * neither could run.
 */
export function pickText({ model, apple }: PieceTexts): string | null {
  const heard = apple.filter((text) => text !== null);
  if (model === null) return heard[0] ?? null;
  if (heard.length === 0) return model;
  const agreement = (text: string) => sharedWords(model, text) + sharedWords(text, model);
  const check = heard.reduce((best, text) => (agreement(text) > agreement(best) ? text : best));
  // Nobody spoke: whatever the model wrote is made up.
  if (wordsOf(check).length === 0) return "";
  if (apple[0] === null) return model;
  return strays(model, check) ? check : model;
}

/** Int16 bytes from the system audio helper, read in step with the microphone's blocks. */
export class SampleQueue {
  private samples: number[] = [];
  private rest = Buffer.alloc(0);
  /** False while the Mac delivered nothing but silence, which is what a missing permission does. */
  heard = false;

  push(bytes: Buffer) {
    const all = Buffer.concat([this.rest, bytes]);
    const even = all.length - (all.length % 2);
    for (let offset = 0; offset < even; offset += 2) {
      const sample = all.readInt16LE(offset) / 0x8000;
      if (sample !== 0) this.heard = true;
      this.samples.push(sample);
    }
    this.rest = all.subarray(even);
    // The microphone stood still; old sound would shift everything after it.
    if (this.samples.length > VOICE_SAMPLE_RATE * 5)
      this.samples.splice(0, this.samples.length - VOICE_SAMPLE_RATE);
  }

  /** Exactly `count` samples; what has not arrived yet is silence in front. */
  read(count: number): Float32Array<ArrayBuffer> {
    const block = new Float32Array(count);
    const taken = this.samples.splice(0, count);
    block.set(taken, count - taken.length);
    return block;
  }
}

/** What was said in one piece of a meeting. Loudspeaker sound the microphone picked up is dropped. */
export function meetingLines(
  time: string,
  me: { readonly label: string; readonly text: string },
  others: { readonly label: string; readonly text: string },
): string {
  const echo = others.text !== "" && sharedWords(me.text, others.text) >= 0.6;
  return [others, ...(echo ? [] : [me])]
    .filter((speaker) => speaker.text !== "")
    .map((speaker) => `**${time} ${speaker.label}:** ${speaker.text}\n\n`)
    .join("");
}
