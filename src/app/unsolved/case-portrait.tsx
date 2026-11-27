import Image from "next/image";
import type { CasePhoto } from "./cases";
import styles from "./unsolved.module.css";

export default function CasePortrait({
  name,
  photo,
  featured = false,
  uploadedPhoto,
}: {
  name: string;
  photo?: CasePhoto;
  featured?: boolean;
  uploadedPhoto?: string;
}) {
  return (
    <div className={styles.portrait}>
      {photo ? (
        <Image
          src={photo.src}
          alt={name}
          width={photo.width}
          height={photo.height}
          sizes={featured
            ? "(max-width: 640px) calc(100vw - 4rem), 26rem"
            : "(max-width: 640px) calc(100vw - 4rem), 15.5rem"}
        />
      ) : uploadedPhoto ? (
        // Uploaded photographs load at their natural proportions and only while
        // published, without caching the photo route in the optimizer.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={uploadedPhoto} alt={name} loading="lazy" decoding="async" />
      ) : (
        <span>Photograph unavailable</span>
      )}
    </div>
  );
}
