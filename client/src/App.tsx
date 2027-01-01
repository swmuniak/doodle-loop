import React, { useEffect, useState } from 'react';
import { LandingView } from './views/LandingView';
import { PhoneView } from './views/PhoneView';
import { SoloView } from './views/SoloView';
import { TvView } from './views/TvView';

function parseRoute(pathname: string):
  | { view: 'landing' }
  | { view: 'tv'; code: string }
  | { view: 'watch'; code: string }
  | { view: 'join'; code: string }
  | { view: 'solo' } {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length === 0) return { view: 'landing' };
  if (parts[0] === 'tv' && parts[1]) return { view: 'tv', code: parts[1].toUpperCase() };
  if (parts[0] === 'watch' && parts[1]) return { view: 'watch', code: parts[1].toUpperCase() };
  if ((parts[0] === 'j' || parts[0] === 'play') && parts[1]) {
    return { view: 'join', code: parts[1].toUpperCase() };
  }
  if (parts[0] === 'join') return { view: 'join', code: '' };
  if (parts[0] === 'solo') return { view: 'solo' };
  return { view: 'landing' };
}

export const App: React.FC = () => {
  const [pathname, setPathname] = useState(window.location.pathname);
  const [toast, setToast] = useState<{ msg: string; isError: boolean; id: number } | null>(null);

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = (path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState(null, '', path);
    }
    setPathname(path);
  };

  const showToast = (msg: string, isError = false) => {
    const id = Date.now();
    setToast({ msg, isError, id });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3200);
  };

  const route = parseRoute(pathname);

  return (
    <>
      {route.view === 'landing' && <LandingView onNavigate={navigate} onToast={showToast} />}
      {route.view === 'tv' && <TvView code={route.code} onNavigate={navigate} onToast={showToast} />}
      {route.view === 'watch' && (
        <TvView code={route.code} readOnlyDisplay onNavigate={navigate} onToast={showToast} />
      )}
      {route.view === 'join' && (
        <PhoneView initialCode={route.code} onNavigate={navigate} onToast={showToast} />
      )}
      {route.view === 'solo' && <SoloView onNavigate={navigate} onToast={showToast} />}

      <div className="toast-region" aria-live="polite" aria-atomic="true">
        {toast && (
          <div className={`toast ${toast.isError ? 'toast--error' : ''}`}>
            {toast.msg}
          </div>
        )}
      </div>
    </>
  );
};
