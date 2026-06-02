import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Create a minimal valid PNG with the requested width/height in the IHDR chunk.
 * Avoids extra deps (no canvas/sharp). Used to verify the PNG dimension parser.
 * CRC is zeroed — the parser does not verify CRC, only reads bytes 16-23.
 */
export function ensureFixturePng(path: string, width = 1920, height = 1080): void {
  if (existsSync(path)) return;
  mkdirSync(dirname(path), { recursive: true });

  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  // IHDR chunk: length(4)=13, type(4)='IHDR', width(4), height(4),
  // bit_depth(1)=8, color_type(1)=2 (RGB), compression(1)=0, filter(1)=0,
  // interlace(1)=0, crc(4)=zeros
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;  // bit depth
  ihdrData[9] = 2;  // color type RGB
  ihdrData[10] = 0; // compression
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace

  const ihdrChunk = Buffer.concat([
    Buffer.from([0, 0, 0, 13]),    // chunk length = 13
    Buffer.from("IHDR"),           // chunk type
    ihdrData,                      // chunk data
    Buffer.from([0, 0, 0, 0]),     // CRC (zeroed — parser doesn't verify)
  ]);

  // Minimal IEND chunk
  const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

  writeFileSync(path, Buffer.concat([sig, ihdrChunk, iend]));
}
