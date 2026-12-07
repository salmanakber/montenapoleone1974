import React, { useEffect, useRef } from 'react';
import { isProductVideoUrl } from '../utils/productGallery.ts';

interface ProductGalleryMediaProps {
  src: string;
  alt: string;
  className?: string;
  /** object-fit class for media element */
  fitClassName?: string;
}

/** Renders image or muted autoplay looping video (no controls / no sound). */
export const ProductGalleryMedia: React.FC<ProductGalleryMediaProps> = ({
  src,
  alt,
  className = '',
  fitClassName = 'object-contain object-center',
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!isProductVideoUrl(src)) return;
    const video = videoRef.current;
    if (!video) return;

    // iOS / Android: muted + playsInline must be real DOM attributes, then play().
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('autoplay', '');

    const tryPlay = () => {
      const p = video.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          /* Autoplay may still be blocked until a user gesture; retry on interaction. */
        });
      }
    };

    tryPlay();
    video.addEventListener('loadeddata', tryPlay);
    video.addEventListener('canplay', tryPlay);

    const onGesture = () => tryPlay();
    document.addEventListener('touchstart', onGesture, { once: true, passive: true });
    document.addEventListener('click', onGesture, { once: true });

    // Resume when scrolled/swiped back into view (mobile slider).
    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) tryPlay();
            else video.pause();
          }
        },
        { threshold: 0.25 }
      );
      observer.observe(video);
    }

    return () => {
      video.removeEventListener('loadeddata', tryPlay);
      video.removeEventListener('canplay', tryPlay);
      document.removeEventListener('touchstart', onGesture);
      document.removeEventListener('click', onGesture);
      observer?.disconnect();
    };
  }, [src]);

  if (isProductVideoUrl(src)) {
    return (
      <video
        ref={videoRef}
        key={src}
        src={src}
        className={`${fitClassName} ${className}`.trim()}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        controls={false}
        controlsList="nodownload noplaybackrate noremoteplayback"
        disablePictureInPicture
        aria-label={alt}
      />
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      className={`${fitClassName} ${className}`.trim()}
    />
  );
};
