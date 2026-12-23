"use client";

import { useEffect, useRef } from "react";

// Use a local blob for the public derivative under the existing image CSP.
export default function PublicCaseTeaser({ bytes, archive = false, alt = "" }: { bytes: Uint8Array; archive?: boolean; alt?: string }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (!image.current) return;
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "image/webp" }));
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [bytes]);

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={image}
      alt={alt}
      width={240}
      height={180}
      className={archive ? "absolute inset-0 size-full object-contain" : "aspect-[4/3] h-auto w-full border border-[#c8a66a]/30 bg-[#101419] object-contain"}
    />
  );
}
