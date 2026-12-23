import { useState } from 'react';
import { isPosterAddress } from '../lib/imageHosts';

/**
 * A poster that can fail. Image hosts retire files, and the browser's broken
 * image mark says nothing, so `fallback` is shown instead, as it is when there
 * is no address at all, or one that is not on a host this site uses.
 */
export default function PosterImage({ src, fallback = null, alt = '', ...props }) {
  // Which address failed, so a new one is tried.
  const [broken, setBroken] = useState(null);
  if (!isPosterAddress(src) || broken === src) return fallback;
  return <img src={src} alt={alt} onError={() => setBroken(src)} {...props} />;
}
