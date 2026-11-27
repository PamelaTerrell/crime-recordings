export const imageTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"];
export const imageLimit = 50 * 1024 * 1024;
export const batchLimit = 100;

export function isImageUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

export function initialImageTitle(filename: string) {
  return filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Case photograph";
}

export function imageTypeMatches(bytes: Uint8Array, type: string) {
  const text = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  switch (type) {
    case "image/jpeg": return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    case "image/png": return [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte);
    case "image/gif": return ["GIF87a", "GIF89a"].includes(text(0, 6));
    case "image/webp": return text(0, 4) === "RIFF" && text(8, 12) === "WEBP";
    case "image/avif":
      return text(4, 8) === "ftyp" && (
        ["avif", "avis"].includes(text(8, 12)) ||
        Array.from({ length: Math.max(0, Math.floor((bytes.length - 16) / 4)) }, (_, i) => text(16 + 4*i, 20 + 4*i))
          .some(brand => brand === "avif" || brand === "avis")
      );
    default: return false;
  }
}
