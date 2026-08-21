import { createContext, useContext } from 'react';

// App owns { session, setSession }. Kept in its own module (rather than
// exported from App.jsx) so route components can import it without a
// circular App <-> route dependency.
export const SessionContext = createContext(null);

export function useSessionContext() {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error('useSessionContext must be used within SessionContext.Provider');
  }
  return ctx;
}
