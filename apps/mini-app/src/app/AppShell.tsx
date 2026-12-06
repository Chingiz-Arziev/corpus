import { useEffect, useLayoutEffect, useRef } from 'react';
import { NavigationType, Outlet, useLocation, useNavigationType } from 'react-router';
import { BottomNav } from '@/shared/ui/BottomNav';
import { Spinner } from '@/shared/ui/Spinner';
import styles from './AppShell.module.scss';

/**
 * Going back returns to where the reader was on the previous screen; going
 * forward starts the new screen at the top.
 */
export function ScrollMemory() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const positions = useRef(new Map<string, number>());
  const currentKey = useRef(location.key);

  useEffect(() => {
    const remember = () => positions.current.set(currentKey.current, window.scrollY);
    window.addEventListener('scroll', remember, { passive: true });
    return () => window.removeEventListener('scroll', remember);
  }, []);

  useLayoutEffect(() => {
    currentKey.current = location.key;
    window.scrollTo(0, navigationType === NavigationType.Pop ? (positions.current.get(location.key) ?? 0) : 0);
  }, [location.key, navigationType]);

  return null;
}

/** The main sections: a screen above the tab bar. */
export function AppShell() {
  return (
    <>
      <main className={styles['content']}>
        <Outlet />
      </main>
      <BottomNav />
    </>
  );
}

export function FullScreenLoader({ label }: { label?: string }) {
  return (
    <div className={styles['loader']}>
      <Spinner size={28} />
      {label && <p>{label}</p>}
    </div>
  );
}
