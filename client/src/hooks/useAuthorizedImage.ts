import { useEffect, useState } from 'react';
import { fetchAuthorizedAssetBlob } from '../api';

const blobUrlCache = new Map<string, string>();

/**
 * Fetches private room artwork with Authorization: Bearer <token> header (never puts token in URL)
 * and renders via a scoped Blob URL.
 */
export function useAuthorizedImage(assetUrl: string | undefined, token: string | null): {
  src: string | null;
  loading: boolean;
  error: boolean;
} {
  const [src, setSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(assetUrl && token));
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!assetUrl || !token) {
      setSrc(null);
      setLoading(false);
      setError(false);
      return;
    }

    const cacheKey = `${token.slice(0, 8)}:${assetUrl}`;
    const existing = blobUrlCache.get(cacheKey);
    if (existing) {
      setSrc(existing);
      setLoading(false);
      setError(false);
      return;
    }

    let alive = true;
    setLoading(true);
    setError(false);

    fetchAuthorizedAssetBlob(assetUrl, token)
      .then((blob) => {
        if (!alive) return;
        const objectUrl = URL.createObjectURL(blob);
        blobUrlCache.set(cacheKey, objectUrl);
        if (blobUrlCache.size > 80) {
          const firstKey = blobUrlCache.keys().next().value;
          if (firstKey) {
            const old = blobUrlCache.get(firstKey);
            if (old) URL.revokeObjectURL(old);
            blobUrlCache.delete(firstKey);
          }
        }
        setSrc(objectUrl);
        setLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setError(true);
        setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [assetUrl, token]);

  return { src, loading, error };
}
