import type { Me, PublicConfig } from '@corpus/shared';
import { createContext, useContext } from 'react';

export interface Session {
  me: Me;
  config: PublicConfig;
}

export const SessionContext = createContext<Session | null>(null);

/** The signed-in user and the server's public settings. Available on every screen. */
export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession must be used inside <AuthGate>');
  return session;
}
