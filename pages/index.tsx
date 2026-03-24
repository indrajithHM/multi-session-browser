import {
  useState, useRef, useCallback, useEffect, useReducer, DragEvent
} from 'react';
import Head from 'next/head';
import s from './index.module.css';

// ─── Types ───────────────────────────────────────────────────────────────────

type LoadStatus = 'idle' | 'loading' | 'loaded' | 'error';
type Layout = 'tabs' | 'grid' | 'side-by-side';

interface Session {
  id: string;           // stable internal id
  sessionId: string;    // unique session token (for proxy + storage isolation)
  name: string;         // user-editable display name
  color: string;
  targetUrl: string;    // original URL
  proxyUrl: string;     // current proxied URL (may change on navigation)
  currentUrl: string;   // live URL as navigated inside iframe
  status: LoadStatus;
  pinned: boolean;
  createdAt: number;
}

interface State {
  sessions: Session[];
  activeId: string | null;
  layout: Layout;
  addressInput: string;
  spawnCount: number;
  draggingId: string | null;
  dragOverId: string | null;
}

type Action =
  | { type: 'SET_ADDRESS'; value: string }
  | { type: 'SET_SPAWN_COUNT'; value: number }
  | { type: 'SET_LAYOUT'; value: Layout }
  | { type: 'SET_ACTIVE'; id: string }
  | { type: 'LAUNCH'; sessions: Session[] }
  | { type: 'ADD_SESSION'; session: Session }
  | { type: 'CLOSE'; id: string }
  | { type: 'CLOSE_ALL' }
  | { type: 'REFRESH'; id: string }
  | { type: 'RENAME'; id: string; name: string }
  | { type: 'PIN'; id: string }
  | { type: 'SET_STATUS'; id: string; status: LoadStatus }
  | { type: 'SET_CURRENT_URL'; id: string; url: string }
  | { type: 'DUPLICATE'; id: string; newSession: Session }
  | { type: 'REORDER'; fromId: string; toId: string }
  | { type: 'DRAG_START'; id: string }
  | { type: 'DRAG_OVER'; id: string | null }
  | { type: 'DRAG_END' };

// ─── Constants ───────────────────────────────────────────────────────────────

const COLORS = [
  '#5b5bf6', '#00e5c0', '#ff9f43', '#ff4757',
  '#a29bfe', '#fd79a8', '#26de81', '#fdcb6e',
  '#74b9ff', '#e17055', '#00cec9', '#d63031',
];

const DEFAULT_NAMES = [
  'Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon',
  'Zeta', 'Eta', 'Theta', 'Iota', 'Kappa',
  'Lambda', 'Mu',
];

let _counter = 0;
const uid = () => `s${++_counter}_${Math.random().toString(36).slice(2, 7)}`;

function makeSessionId() {
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function normalizeUrl(input: string): string {
  const t = input.trim();
  if (!t) return '';
  if (/^https?:\/\//i.test(t)) return t;
  if (t.includes('.') && !t.includes(' ')) return `https://${t}`;
  return `https://www.google.com/search?q=${encodeURIComponent(t)}`;
}

function buildProxyUrl(targetUrl: string, sessionId: string, sessionName: string): string {
  return `/api/proxy?url=${encodeURIComponent(targetUrl)}&session=${encodeURIComponent(sessionId)}&sname=${encodeURIComponent(sessionName)}`;
}

function createSession(targetUrl: string, index: number, nameOverride?: string): Session {
  const id = uid();
  const sessionId = makeSessionId();
  const name = nameOverride || DEFAULT_NAMES[index % DEFAULT_NAMES.length];
  const color = COLORS[index % COLORS.length];
  return {
    id, sessionId, name, color,
    targetUrl,
    proxyUrl: buildProxyUrl(targetUrl, sessionId, name),
    currentUrl: targetUrl,
    status: 'loading',
    pinned: false,
    createdAt: Date.now(),
  };
}

// ─── Reducer ─────────────────────────────────────────────────────────────────

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'SET_ADDRESS': return { ...state, addressInput: action.value };
    case 'SET_SPAWN_COUNT': return { ...state, spawnCount: action.value };
    case 'SET_LAYOUT': return { ...state, layout: action.value };
    case 'SET_ACTIVE': return { ...state, activeId: action.id };

    case 'LAUNCH':
      return {
        ...state,
        sessions: action.sessions,
        activeId: action.sessions[0]?.id ?? null,
      };

    case 'ADD_SESSION': {
      const sessions = [...state.sessions, action.session];
      return { ...state, sessions, activeId: action.session.id };
    }

    case 'CLOSE': {
      if (state.sessions.find(s => s.id === action.id)?.pinned) return state;
      const sessions = state.sessions.filter(s => s.id !== action.id);
      let activeId = state.activeId;
      if (activeId === action.id) {
        const idx = state.sessions.findIndex(s => s.id === action.id);
        activeId = sessions[Math.min(idx, sessions.length - 1)]?.id ?? null;
      }
      return { ...state, sessions, activeId };
    }

    case 'CLOSE_ALL': {
      const pinned = state.sessions.filter(s => s.pinned);
      return { ...state, sessions: pinned, activeId: pinned[0]?.id ?? null };
    }

    case 'REFRESH': {
      return {
        ...state,
        sessions: state.sessions.map(s =>
          s.id === action.id
            ? { ...s, status: 'loading', proxyUrl: buildProxyUrl(s.targetUrl, s.sessionId, s.name) + `&_t=${Date.now()}` }
            : s
        ),
      };
    }

    case 'RENAME': {
      return {
        ...state,
        sessions: state.sessions.map(s =>
          s.id === action.id
            ? { ...s, name: action.name, proxyUrl: buildProxyUrl(s.targetUrl, s.sessionId, action.name) }
            : s
        ),
      };
    }

    case 'PIN': {
      return {
        ...state,
        sessions: state.sessions.map(s =>
          s.id === action.id ? { ...s, pinned: !s.pinned } : s
        ),
      };
    }

    case 'SET_STATUS':
      return {
        ...state,
        sessions: state.sessions.map(s =>
          s.id === action.id ? { ...s, status: action.status } : s
        ),
      };

    case 'SET_CURRENT_URL':
      return {
        ...state,
        sessions: state.sessions.map(s =>
          s.id === action.id ? { ...s, currentUrl: action.url } : s
        ),
      };

    case 'DUPLICATE': {
      const idx = state.sessions.findIndex(s => s.id === action.id);
      const sessions = [...state.sessions];
      sessions.splice(idx + 1, 0, action.newSession);
      return { ...state, sessions, activeId: action.newSession.id };
    }

    case 'REORDER': {
      const sessions = [...state.sessions];
      const fromIdx = sessions.findIndex(s => s.id === action.fromId);
      const toIdx = sessions.findIndex(s => s.id === action.toId);
      if (fromIdx < 0 || toIdx < 0) return state;
      const [moved] = sessions.splice(fromIdx, 1);
      sessions.splice(toIdx, 0, moved);
      return { ...state, sessions };
    }

    case 'DRAG_START': return { ...state, draggingId: action.id };
    case 'DRAG_OVER': return { ...state, dragOverId: action.id };
    case 'DRAG_END': return { ...state, draggingId: null, dragOverId: null };

    default: return state;
  }
}

const initState: State = {
  sessions: [],
  activeId: null,
  layout: 'tabs',
  addressInput: 'https://example.com',
  spawnCount: 3,
  draggingId: null,
  dragOverId: null,
};

// ─── Component ───────────────────────────────────────────────────────────────

export default function Browser() {
  const [state, dispatch] = useReducer(reducer, initState);
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  const renamingRef = useRef<HTMLInputElement>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [contextMenu, setContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);

  const { sessions, activeId, layout, addressInput, spawnCount } = state;
  const activeSession = sessions.find(s => s.id === activeId);

  // Listen for navigation messages from iframes
  useEffect(() => {
    const handler = (e: MessageEvent) => {
      if (e.data?.type === 'ms-nav') {
        dispatch({ type: 'SET_CURRENT_URL', id: '', url: e.data.url });
        // find session by sessionId
        dispatch({ type: 'SET_CURRENT_URL', id: e.data.sessionId, url: e.data.url });
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  // Close context menu on outside click
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [contextMenu]);

  const launch = useCallback((url: string, count: number) => {
    const normalized = normalizeUrl(url);
    if (!normalized) return;
    const newSessions = Array.from({ length: count }, (_, i) => createSession(normalized, i));
    dispatch({ type: 'LAUNCH', sessions: newSessions });
  }, []);

  useEffect(() => {
    launch('https://example.com', 3);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAddressSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    launch(addressInput, spawnCount);
  };

  const addSession = () => {
    const url = normalizeUrl(addressInput) || sessions[0]?.targetUrl;
    if (!url) return;
    const session = createSession(url, sessions.length);
    dispatch({ type: 'ADD_SESSION', session });
  };

  const duplicateSession = (id: string) => {
    const original = sessions.find(s => s.id === id);
    if (!original) return;
    const idx = sessions.findIndex(s => s.id === id);
    const dupe = createSession(original.targetUrl, idx + 1, `${original.name} (copy)`);
    dispatch({ type: 'DUPLICATE', id, newSession: dupe });
  };

  const startRename = (id: string) => {
    const sess = sessions.find(s => s.id === id);
    if (!sess) return;
    setRenamingId(id);
    setRenameValue(sess.name);
    setContextMenu(null);
    setTimeout(() => renamingRef.current?.select(), 50);
  };

  const commitRename = () => {
    if (renamingId && renameValue.trim()) {
      dispatch({ type: 'RENAME', id: renamingId, name: renameValue.trim() });
    }
    setRenamingId(null);
  };

  const openContextMenu = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ id, x: e.clientX, y: e.clientY });
  };

  // Drag & drop
  const onDragStart = (e: DragEvent, id: string) => {
    dispatch({ type: 'DRAG_START', id });
    e.dataTransfer.effectAllowed = 'move';
  };
  const onDragOver = (e: DragEvent, id: string) => {
    e.preventDefault();
    dispatch({ type: 'DRAG_OVER', id });
  };
  const onDrop = (e: DragEvent, id: string) => {
    e.preventDefault();
    if (state.draggingId && state.draggingId !== id) {
      dispatch({ type: 'REORDER', fromId: state.draggingId, toId: id });
    }
    dispatch({ type: 'DRAG_END' });
  };
  const onDragEnd = () => dispatch({ type: 'DRAG_END' });

  const loadingCount = sessions.filter(s => s.status === 'loading').length;

  return (
    <>
      <Head>
        <title>MultiSession Browser</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>

      <div className={s.root}>

        {/* ══ TOP BAR ══════════════════════════════════════════════════ */}
        <header className={s.topBar}>
          <div className={s.brand}>
            <div className={s.brandDots}>
              {COLORS.slice(0, 3).map((c, i) => (
                <span key={i} style={{ background: c }} />
              ))}
            </div>
            <span className={s.brandName}>MultiSession</span>
          </div>

          <form className={s.addressWrap} onSubmit={handleAddressSubmit}>
            <div className={s.addressBar}>
              <svg className={s.lockIco} viewBox="0 0 16 16" fill="none">
                <rect x="3" y="7" width="10" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.4"/>
                <path d="M5 7V5a3 3 0 016 0v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
              </svg>
              <input
                type="text"
                className={s.addressInput}
                value={addressInput}
                onChange={e => dispatch({ type: 'SET_ADDRESS', value: e.target.value })}
                placeholder="https://example.com  or  search query…"
                spellCheck={false}
              />
              <button type="submit" className={s.goBtn} title="Load URL in all sessions">
                <ArrowRight />
              </button>
            </div>
          </form>

          <div className={s.topControls}>
            {/* Session count */}
            <div className={s.spawnControl}>
              <span className={s.spawnLabel}>Sessions</span>
              <div className={s.stepper}>
                <button type="button" onClick={() => dispatch({ type: 'SET_SPAWN_COUNT', value: Math.max(1, spawnCount - 1) })}>−</button>
                <span>{spawnCount}</span>
                <button type="button" onClick={() => dispatch({ type: 'SET_SPAWN_COUNT', value: Math.min(20, spawnCount + 1) })}>+</button>
              </div>
            </div>

            {/* Layout */}
            <div className={s.layoutGroup}>
              {(['tabs', 'grid', 'side-by-side'] as Layout[]).map(l => (
                <button
                  key={l}
                  type="button"
                  className={`${s.layoutBtn} ${layout === l ? s.layoutActive : ''}`}
                  onClick={() => dispatch({ type: 'SET_LAYOUT', value: l })}
                  title={l}
                >
                  {l === 'tabs' && <IcoTabs />}
                  {l === 'grid' && <IcoGrid />}
                  {l === 'side-by-side' && <IcoSplit />}
                </button>
              ))}
            </div>

            <button type="button" className={s.launchBtn} onClick={() => launch(addressInput, spawnCount)}>
              <IcoLaunch />
              Launch
            </button>
          </div>
        </header>

        {/* ══ TAB STRIP (tabs layout) ═══════════════════════════════════ */}
        {layout === 'tabs' && (
          <div className={s.tabStrip}>
            <div className={s.tabList}>
              {sessions.map(sess => (
                <button
                  key={sess.id}
                  className={`${s.tab} ${activeId === sess.id ? s.tabActive : ''} ${state.draggingId === sess.id ? s.tabDragging : ''} ${state.dragOverId === sess.id && state.draggingId !== sess.id ? s.tabDragOver : ''}`}
                  style={{ '--tc': sess.color } as React.CSSProperties}
                  onClick={() => dispatch({ type: 'SET_ACTIVE', id: sess.id })}
                  onContextMenu={e => openContextMenu(e, sess.id)}
                  draggable
                  onDragStart={e => onDragStart(e, sess.id)}
                  onDragOver={e => onDragOver(e, sess.id)}
                  onDrop={e => onDrop(e, sess.id)}
                  onDragEnd={onDragEnd}
                >
                  <span className={s.tabDot} style={{ background: sess.color }} />

                  {renamingId === sess.id ? (
                    <input
                      ref={renamingRef}
                      className={s.renameInput}
                      value={renameValue}
                      onChange={e => setRenameValue(e.target.value)}
                      onBlur={commitRename}
                      onKeyDown={e => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') setRenamingId(null); }}
                      onClick={e => e.stopPropagation()}
                    />
                  ) : (
                    <span className={s.tabName} onDoubleClick={() => startRename(sess.id)}>
                      {sess.name}
                    </span>
                  )}

                  {sess.pinned && <span className={s.pinDot} title="Pinned">📌</span>}
                  {sess.status === 'loading' && <span className={s.spinnerDot} style={{ borderTopColor: sess.color }} />}
                  {sess.status === 'error' && <span className={s.errorDot}>!</span>}

                  {!sess.pinned && (
                    <button
                      className={s.closeBtn}
                      onClick={e => { e.stopPropagation(); dispatch({ type: 'CLOSE', id: sess.id }); }}
                      title="Close session"
                    >×</button>
                  )}
                </button>
              ))}

              <button className={s.addTabBtn} onClick={addSession} title="Add session">
                <IcoPlus />
              </button>

              {sessions.length > 1 && (
                <button className={s.closeAllBtn} onClick={() => dispatch({ type: 'CLOSE_ALL' })} title="Close all unpinned">
                  Clear
                </button>
              )}
            </div>

            {/* Active session info bar */}
            {activeSession && (
              <div className={s.sessionInfo}>
                <span
                  className={s.sessionBadge}
                  style={{ background: activeSession.color + '18', borderColor: activeSession.color + '55', color: activeSession.color }}
                >
                  {activeSession.name}
                </span>
                <span className={s.currentUrl} title={activeSession.currentUrl}>
                  {truncateUrl(activeSession.currentUrl, 60)}
                </span>
                <button
                  className={s.refreshIco}
                  onClick={() => dispatch({ type: 'REFRESH', id: activeSession.id })}
                  title="Refresh"
                >
                  <IcoRefresh />
                </button>
                <button
                  className={s.refreshIco}
                  onClick={() => window.open(activeSession.targetUrl, '_blank')}
                  title="Open in new tab"
                >
                  <IcoExternal />
                </button>
              </div>
            )}
          </div>
        )}

        {/* ══ VIEWPORT ══════════════════════════════════════════════════ */}
        <main className={`${s.viewport} ${s[layout.replace('-', '_') as keyof typeof s]}`}>
          {sessions.length === 0 && <EmptyState />}

          {sessions.map(sess => (
            <div
              key={sess.id}
              className={`${s.frame} ${layout === 'tabs' && activeId !== sess.id ? s.hidden : ''}`}
              style={{ '--tc': sess.color } as React.CSSProperties}
            >
              {/* Frame chrome for grid/side-by-side */}
              {layout !== 'tabs' && (
                <div className={s.frameChrome}>
                  <div className={s.frameChromeLeft}>
                    <span className={s.frameDot} style={{ background: sess.color }} />
                    {renamingId === sess.id ? (
                      <input
                        ref={renamingRef}
                        className={s.renameInput}
                        style={{ color: sess.color }}
                        value={renameValue}
                        onChange={e => setRenameValue(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={e => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') setRenamingId(null); }}
                      />
                    ) : (
                      <span
                        className={s.frameName}
                        style={{ color: sess.color }}
                        onDoubleClick={() => startRename(sess.id)}
                        title="Double-click to rename"
                      >
                        {sess.name}
                      </span>
                    )}
                    <span className={s.frameUrl} title={sess.currentUrl}>{truncateUrl(sess.currentUrl, 40)}</span>
                  </div>
                  <div className={s.frameChromeRight}>
                    {sess.status === 'loading' && <span className={s.loadingChip}>Loading</span>}
                    {sess.status === 'error' && <span className={s.errorChip}>Error</span>}
                    <button className={s.chromBtn} onClick={() => dispatch({ type: 'REFRESH', id: sess.id })} title="Refresh"><IcoRefresh /></button>
                    <button className={s.chromBtn} onClick={() => window.open(sess.targetUrl, '_blank')} title="Open externally"><IcoExternal /></button>
                    <button className={s.chromBtn} onClick={e => openContextMenu(e, sess.id)} title="More"><IcoDots /></button>
                    {!sess.pinned && (
                      <button className={s.chromBtn} onClick={() => dispatch({ type: 'CLOSE', id: sess.id })} title="Close">×</button>
                    )}
                  </div>
                </div>
              )}

              {/* Loading overlay */}
              {sess.status === 'loading' && (
                <div className={s.overlay}>
                  <div className={s.spinner} style={{ borderTopColor: sess.color }} />
                  <span className={s.overlayText}>Loading {sess.name}…</span>
                  <span className={s.overlayUrl}>{truncateUrl(sess.targetUrl, 50)}</span>
                </div>
              )}

              {/* Error overlay */}
              {sess.status === 'error' && (
                <div className={s.overlay}>
                  <span className={s.overlayIcon}>⚠</span>
                  <span className={s.overlayText}>Embedding blocked</span>
                  <span className={s.overlayUrl}>{sess.targetUrl}</span>
                  <a href={sess.targetUrl} target="_blank" rel="noopener noreferrer" className={s.externalLink}>
                    Open in new tab ↗
                  </a>
                </div>
              )}

              <iframe
                ref={el => { iframeRefs.current[sess.id] = el; }}
                key={sess.proxyUrl} // remount on refresh
                src={sess.proxyUrl}
                className={s.iframe}
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
                onLoad={() => dispatch({ type: 'SET_STATUS', id: sess.id, status: 'loaded' })}
                onError={() => dispatch({ type: 'SET_STATUS', id: sess.id, status: 'error' })}
                title={`Session: ${sess.name}`}
              />
            </div>
          ))}
        </main>

        {/* ══ STATUS BAR ══════════════════════════════════════════════════ */}
        <footer className={s.statusBar}>
          <div className={s.statusLeft}>
            <IcoSessions />
            <span>{sessions.length} session{sessions.length !== 1 ? 's' : ''}</span>
            {loadingCount > 0 && (
              <span className={s.loadingBadge}>
                <span className={s.pulseDot} />
                {loadingCount} loading
              </span>
            )}
            {sessions.filter(s => s.pinned).length > 0 && (
              <span className={s.pinnedBadge}>
                {sessions.filter(s => s.pinned).length} pinned
              </span>
            )}
          </div>
          <div className={s.statusRight}>
            <span className={s.isolationBadge}>
              🔒 localStorage · sessionStorage · IndexedDB isolated per session
            </span>
          </div>
        </footer>

        {/* ══ CONTEXT MENU ══════════════════════════════════════════════ */}
        {contextMenu && (() => {
          const sess = sessions.find(s => s.id === contextMenu.id);
          if (!sess) return null;
          return (
            <div
              className={s.contextMenu}
              style={{ left: contextMenu.x, top: contextMenu.y }}
              onClick={e => e.stopPropagation()}
            >
              <button onClick={() => { startRename(contextMenu.id); setContextMenu(null); }}>
                <IcoPencil /> Rename
              </button>
              <button onClick={() => { dispatch({ type: 'REFRESH', id: contextMenu.id }); setContextMenu(null); }}>
                <IcoRefresh /> Refresh
              </button>
              <button onClick={() => { duplicateSession(contextMenu.id); setContextMenu(null); }}>
                <IcoCopy /> Duplicate session
              </button>
              <button onClick={() => { dispatch({ type: 'PIN', id: contextMenu.id }); setContextMenu(null); }}>
                {sess.pinned ? '📌 Unpin' : '📌 Pin'}
              </button>
              <div className={s.ctxDivider} />
              <button onClick={() => window.open(sess.targetUrl, '_blank')}>
                <IcoExternal /> Open in new tab
              </button>
              {!sess.pinned && (
                <>
                  <div className={s.ctxDivider} />
                  <button className={s.ctxDanger} onClick={() => { dispatch({ type: 'CLOSE', id: contextMenu.id }); setContextMenu(null); }}>
                    × Close session
                  </button>
                </>
              )}
            </div>
          );
        })()}
      </div>
    </>
  );
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function truncateUrl(url: string, max: number) {
  try {
    const u = new URL(url);
    const short = u.hostname + (u.pathname !== '/' ? u.pathname : '');
    return short.length > max ? short.slice(0, max) + '…' : short;
  } catch {
    return url.length > max ? url.slice(0, max) + '…' : url;
  }
}

function EmptyState() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 16, color: 'var(--muted)', fontSize: 14 }}>
      <svg width="56" height="56" viewBox="0 0 56 56" fill="none">
        <rect x="4" y="10" width="48" height="36" rx="4" stroke="currentColor" strokeWidth="2" opacity=".4" />
        <path d="M4 18h48" stroke="currentColor" strokeWidth="2" opacity=".4" />
        <circle cx="12" cy="14" r="2" fill="currentColor" opacity=".4" />
        <circle cx="20" cy="14" r="2" fill="currentColor" opacity=".4" />
        <circle cx="28" cy="14" r="2" fill="currentColor" opacity=".4" />
        <path d="M16 32h24M18 38h18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity=".3" />
      </svg>
      <p style={{ opacity: 0.6 }}>Enter a URL above and click <strong>Launch</strong></p>
    </div>
  );
}

// ─── Icons ───────────────────────────────────────────────────────────────────

const ico = (children: React.ReactNode, vb = '0 0 16 16') => (
  <svg viewBox={vb} fill="none" style={{ width: 14, height: 14, display: 'block' }}>{children}</svg>
);

const ArrowRight = () => ico(<path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />);
const IcoPlus = () => ico(<path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />);
const IcoRefresh = () => ico(<><path d="M13 3.5A6 6 0 112.5 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /><path d="M13 7V3.5H9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></>);
const IcoExternal = () => ico(<><path d="M7 3H3v10h10V9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /><path d="M10 3h3v3M13 3L7 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></>);
const IcoDots = () => ico(<><circle cx="4" cy="8" r="1.2" fill="currentColor" /><circle cx="8" cy="8" r="1.2" fill="currentColor" /><circle cx="12" cy="8" r="1.2" fill="currentColor" /></>);
const IcoPencil = () => ico(<><path d="M11 2.5l2.5 2.5L5 13.5H2.5V11L11 2.5z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /></>);
const IcoCopy = () => ico(<><rect x="5" y="5" width="8" height="8" rx="1" stroke="currentColor" strokeWidth="1.3" /><path d="M3 11V3h8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></>);
const IcoLaunch = () => ico(<><circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" /><path d="M8 5.5v5M5.5 8h5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></>);
const IcoTabs = () => ico(<><rect x="1" y="5" width="14" height="10" rx="1" stroke="currentColor" strokeWidth="1.3" /><path d="M1 8h4V5H2a1 1 0 00-1 1v2z" fill="currentColor" opacity=".5" /><path d="M5 8h5V5H5v3z" stroke="currentColor" strokeWidth="1.3" /></>);
const IcoGrid = () => ico(<><rect x="1" y="1" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.3" /><rect x="9" y="1" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.3" /><rect x="1" y="9" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.3" /><rect x="9" y="9" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.3" /></>);
const IcoSplit = () => ico(<><rect x="1" y="1" width="6" height="14" rx="1" stroke="currentColor" strokeWidth="1.3" /><rect x="9" y="1" width="6" height="14" rx="1" stroke="currentColor" strokeWidth="1.3" /></>);
const IcoSessions = () => ico(<><rect x="1" y="3" width="6" height="10" rx="1" stroke="currentColor" strokeWidth="1.2" /><rect x="9" y="3" width="6" height="10" rx="1" stroke="currentColor" strokeWidth="1.2" /></>);
