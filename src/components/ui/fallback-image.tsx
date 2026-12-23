import { useState } from 'react';

interface FallbackImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet'> {
  /** Null when there is no artwork at all. */
  image: { src: string; srcSet?: string } | null | undefined;
  /** Shown when there is no artwork, and when it fails to load. */
  fallback: React.ReactNode;
}

/** Artwork that can fail. A dead image URL used to leave the browser's broken
 *  image icon in place; it now gets the same treatment as missing artwork. */
export function FallbackImage({ image, fallback, alt = '', ...rest }: FallbackImageProps) {
  // Remembers which URL failed rather than a flag, so a reused card that is
  // handed a different title gets a fresh attempt.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!image || failedSrc === image.src) return <>{fallback}</>;
  return (
    <img
      {...rest}
      src={image.src}
      srcSet={image.srcSet}
      alt={alt}
      decoding="async"
      onError={() => setFailedSrc(image.src)}
    />
  );
}
