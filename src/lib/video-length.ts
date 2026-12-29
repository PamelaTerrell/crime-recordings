import "server-only";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { r2BucketName, r2Client } from "@/lib/r2";

// Read container headers only. Jump over MP4 media data when moov follows mdat.
export async function videoLength(key: string) {
  return readLength(async offset => {
    const result = await r2Client.send(new GetObjectCommand({
      Bucket: r2BucketName, Key: key, Range: `bytes=${offset}-${offset + 65535}`,
    }), { abortSignal: AbortSignal.timeout(5000) });
    if (!result.Body || !result.ContentRange?.startsWith(`bytes ${offset}-`) ||
        !result.ContentLength || result.ContentLength > 65536) throw Error("Invalid range");
    return Buffer.from(await result.Body.transformToByteArray());
  });
}

export async function readLength(read: (offset: number) => Promise<Buffer>) {
  let data = await read(0);
  if (data.readUInt32BE() === 0x1a45dfa3) return webmLength(data);
  let offset = 0;
  let base = 0;
  let inMovie = false;
  for (let i = 0, reads = 1; i < 64; i++) {
    if (offset - base + 64 > data.length && offset !== base) {
      if (++reads > 4) break;
      data = await read(offset);
      base = offset;
    }
    const p = offset - base;
    const type = data.toString("ascii", p + 4, p + 8);
    const size = data.readUInt32BE(p);
    const header = size === 1 ? 16 : 8;
    const bytes = size === 1 ? Number(data.readBigUInt64BE(p + 8)) : size;
    if (bytes < header || !Number.isSafeInteger(offset + bytes)) break;
    if (type === "moov") {
      inMovie = true;
      offset += header;
    } else if (inMovie && type === "mvhd") {
      const version = data.readUInt8(p + header);
      if (version > 1) break;
      const scale = p + header + (version ? 20 : 12);
      const ticks = version ? Number(data.readBigUInt64BE(scale + 4)) : data.readUInt32BE(scale + 4);
      if (!Number.isSafeInteger(ticks) || (!version && ticks === 0xffffffff)) break;
      return ticks / data.readUInt32BE(scale);
    } else {
      offset += bytes;
    }
  }
  throw Error("Missing movie duration");
}

// WebM Segment / Info stores Duration in TimestampScale units (default 1 ms).
function webmLength(data: Buffer) {
  let pos = 0;
  function integer(id: boolean) {
    const first = data.readUInt8(pos++);
    const width = Math.clz32(first) - 23;
    if (width > 8) throw Error("Invalid EBML integer");
    let value = id ? first : first & (255 >> width);
    for (let i = 1; i < width; i++) value = value * 256 + data.readUInt8(pos++);
    return value;
  }
  let scale = 1000000;
  let duration = NaN;
  let infoEnd = 0;
  while (pos < (infoEnd || data.length)) {
    const id = integer(true);
    const size = integer(false);
    if (id === 0x18538067) continue;
    if (id === 0x1549a966) {
      infoEnd = pos + size;
      if (infoEnd > data.length) break;
      continue;
    }
    if (infoEnd && id === 0x2ad7b1) scale = data.readUIntBE(pos, size);
    if (infoEnd && id === 0x4489) {
      if (size === 4) duration = data.readFloatBE(pos);
      if (size === 8) duration = data.readDoubleBE(pos);
    }
    pos += size;
  }
  return duration * scale / 1e9;
}
