'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';

export type AnnouncerPoliteness = 'polite' | 'assertive';

export interface LiveAnnouncerContextValue {
  announce: (message: string, politeness?: AnnouncerPoliteness) => void;
  announcePolite: (message: string) => void;
  announceAssertive: (message: string) => void;
}

interface TextTarget {
  textContent: string | null;
}

interface FrameHandle {
  cancel: () => void;
}

function scheduleNextFrame(callback: () => void): FrameHandle {
  if (typeof requestAnimationFrame === 'function') {
    const id = requestAnimationFrame(callback);
    return {
      cancel: () => {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(id);
        }
      },
    };
  }
  const id = setTimeout(callback, 0);
  return {
    cancel: () => clearTimeout(id),
  };
}

/**
 * Creates a DOM announcer dispatcher bound to persistent polite and assertive
 * live-region nodes. Clears textContent before re-assigning on the next
 * animation frame so repeated identical messages re-trigger screen readers.
 */
export function createLiveAnnouncerDispatcher(
  getTargets: () => { polite: TextTarget | null; assertive: TextTarget | null },
) {
  const handles: Record<AnnouncerPoliteness, FrameHandle | null> = {
    polite: null,
    assertive: null,
  };

  const announce = (rawMessage: string, politeness: AnnouncerPoliteness = 'polite') => {
    const message = rawMessage.trim();
    if (!message) {
      return;
    }

    const targets = getTargets();
    const target = politeness === 'assertive' ? targets.assertive : targets.polite;
    if (!target) {
      return;
    }

    const prev = handles[politeness];
    if (prev) {
      prev.cancel();
      handles[politeness] = null;
    }

    target.textContent = '';

    handles[politeness] = scheduleNextFrame(() => {
      handles[politeness] = null;
      target.textContent = message;
    });
  };

  const dispose = () => {
    if (handles.polite) {
      handles.polite.cancel();
      handles.polite = null;
    }
    if (handles.assertive) {
      handles.assertive.cancel();
      handles.assertive = null;
    }
  };

  return {
    announce,
    announcePolite: (message: string) => announce(message, 'polite'),
    announceAssertive: (message: string) => announce(message, 'assertive'),
    dispose,
  };
}

const noopAnnouncer: LiveAnnouncerContextValue = {
  announce: () => {},
  announcePolite: () => {},
  announceAssertive: () => {},
};

const LiveAnnouncerContext = createContext<LiveAnnouncerContextValue>(noopAnnouncer);

export function LiveAnnouncerProvider({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const politeRef = useRef<HTMLDivElement | null>(null);
  const assertiveRef = useRef<HTMLDivElement | null>(null);
  const dispatcherRef = useRef<ReturnType<typeof createLiveAnnouncerDispatcher> | null>(null);

  useEffect(() => {
    const dispatcher = createLiveAnnouncerDispatcher(() => ({
      polite: politeRef.current,
      assertive: assertiveRef.current,
    }));
    dispatcherRef.current = dispatcher;
    return () => {
      dispatcher.dispose();
      dispatcherRef.current = null;
    };
  }, []);

  const announce = useCallback(
    (message: string, politeness: AnnouncerPoliteness = 'polite') => {
      dispatcherRef.current?.announce(message, politeness);
    },
    [],
  );

  const announcePolite = useCallback((message: string) => {
    dispatcherRef.current?.announcePolite(message);
  }, []);

  const announceAssertive = useCallback((message: string) => {
    dispatcherRef.current?.announceAssertive(message);
  }, []);

  const value = useMemo<LiveAnnouncerContextValue>(
    () => ({ announce, announcePolite, announceAssertive }),
    [announce, announcePolite, announceAssertive],
  );

  return (
    <LiveAnnouncerContext.Provider value={value}>
      {children}
      <div data-live-announcer-root="true" className="sr-only">
        <div
          ref={politeRef}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-live-announcer="polite"
        />
        <div
          ref={assertiveRef}
          role="alert"
          aria-live="assertive"
          aria-atomic="true"
          data-live-announcer="assertive"
        />
      </div>
    </LiveAnnouncerContext.Provider>
  );
}

export function useLiveAnnouncer(): LiveAnnouncerContextValue {
  return useContext(LiveAnnouncerContext);
}
