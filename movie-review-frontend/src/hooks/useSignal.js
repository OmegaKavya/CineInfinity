import { useEffect, useState } from 'react';
import { authHeaders, readableError } from '../api/client';
import { getAwake } from '../api/awake';
import { useAuth } from '../context/AuthContext';

/**
 * Your Signal: the signed-in user's rating profile.
 *
 * Everything judgemental is computed on the server, over every review the
 * user has written rather than whatever page happens to be loaded, so this
 * hook only fetches and holds it.
 */
export function useSignal() {
  const { user } = useAuth();
  const [signal, setSignal] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    // Another account's profile must not outlive the switch, whether the new
    // one is slow to load or fails to.
    setSignal(null);
    setError('');
    if (!user) return undefined;

    let current = true;
    setLoading(true);
    (async () => {
      try {
        const { data } = await getAwake('/reviews/me/signal', await authHeaders(user));
        if (current) setSignal(data);
      } catch (err) {
        if (current) setError(readableError(err, 'Could not build your signal.'));
      } finally {
        if (current) setLoading(false);
      }
    })();

    return () => {
      current = false;
    };
  }, [user]);

  return { signal, loading, error };
}
