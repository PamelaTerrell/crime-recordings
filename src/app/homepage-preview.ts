export const preview = {
  recordingId: "f69c264d-2685-40c8-be15-ebc430232175",
  caseId: "8b0aebd0-f1e5-4986-807b-5a2397fce57b",
  // First frame inside the 00:51 boundary.
  start: 51.059,
  end: 61,
};

export const durations = [10, 30, 60, 90, 120, 180, 0];
export type Timing = { start: number; duration: number };

export function legacyTiming(id: string): Timing {
  return { start: id === preview.recordingId ? Math.floor(preview.start) : 0, duration: 10 };
}

export function bounds(id: string, timing?: Timing | null) {
  if (!timing && id === preview.recordingId) return { start: preview.start, end: preview.end };
  const { start, duration } = timing ?? legacyTiming(id);
  return { start, end: duration ? start + duration : Infinity };
}

export function validTiming(timing: Timing, length: number) {
  return Number.isFinite(length) && Number.isInteger(timing.start) && timing.start >= 0 &&
    durations.includes(timing.duration) && timing.start < length && timing.start + timing.duration <= length;
}

export function clock(seconds: number) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)]
    .map(value => String(value).padStart(2, "0")).join(":");
}
