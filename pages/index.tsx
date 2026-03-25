import Head from 'next/head';
import {
  useReducer, useState, useRef, useEffect, useCallback, type RefObject
} from 'react';

// ─── Types ────────────────────────────────────────────────────────────────────

type LoadStatus = 'newtab' | 'loading' | 'ready' | 'error';

interface Session {
  id: string;
  name: string;
  color: string;
  url: string;           // actual URL shown
  proxyUrl: string;      // /api/proxy?url=... OR url directly
  displayUrl: string;
  favicon: string;
  status: LoadStatus;
  useProxy: boolean;     // whether we're routing through proxy
  pinned: boolean;
  createdAt: number;
  addressBar: string;    // what's typed in the per-session address bar
}

type Action =
  | { type: 'ADD';       sessions: Session[] }
  | { type: 'ADD_ONE';   session: Session }
  | { type: 'CLOSE';     id: string }
  | { type: 'CLOSE_ALL' }
  | { type: 'ACTIVE';    id: string }
  | { type: 'STATUS';    id: string; s: LoadStatus }
  | { type: 'NAVIGATE';  id: string; url: string; useProxy: boolean }
  | { type: 'RENAME';    id: string; name: string }
  | { type: 'PIN';       id: string }
  | { type: 'ADDRESS';   id: string; val: string }
  | { type: 'PROXY_URL'; id: string; url: string };

interface BrowserState {
  sessions: Session[];
  activeId: string | null;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const COLORS = [
  '#6366f1','#06b6d4','#f59e0b','#ef4444',
  '#8b5cf6','#ec4899','#10b981','#f97316',
  '#3b82f6','#84cc16','#14b8a6','#a855f7',
  '#e11d48','#0ea5e9','#d97706','#7c3aed',
];

const NAMES = [
  'Alpha','Beta','Gamma','Delta','Epsilon','Zeta',
  'Eta','Theta','Iota','Kappa','Lambda','Mu',
  'Nu','Xi','Pi','Sigma','Tau','Omega',
];

const QUICK_LINKS = [
  { label:'YouTube',     url:'https://youtube.com',         icon:'▶️',  cat:'video'   },
  { label:'Google',      url:'https://google.com',           icon:'🔍',  cat:'search'  },
  { label:'Instagram',   url:'https://instagram.com',        icon:'📸',  cat:'social'  },
  { label:'X / Twitter', url:'https://x.com',               icon:'𝕏',   cat:'social'  },
  { label:'Reddit',      url:'https://reddit.com',           icon:'🤖',  cat:'social'  },
  { label:'WhatsApp',    url:'https://web.whatsapp.com',     icon:'💬',  cat:'chat'    },
  { label:'Gmail',       url:'https://mail.google.com',      icon:'✉️',  cat:'work'    },
  { label:'Netflix',     url:'https://netflix.com',          icon:'🎬',  cat:'video'   },
  { label:'GitHub',      url:'https://github.com',           icon:'🐙',  cat:'work'    },
  { label:'Maps',        url:'https://maps.google.com',      icon:'🗺️',  cat:'utility' },
  { label:'Wikipedia',   url:'https://wikipedia.org',        icon:'📖',  cat:'learn'   },
  { label:'Amazon',      url:'https://amazon.com',           icon:'📦',  cat:'shop'    },
];

let _n = 0;
const uid = () => `s${++_n}_${Math.random().toString(36).slice(2,6)}`;

function pretty(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname !== '/' ? u.pathname.slice(0,28) : '';
    return u.hostname.replace(/^www\./,'') + path;
  } catch { return url.slice(0, 40); }
}

function normalize(raw: string): string {
  const t = raw.trim();
  if (!t) return '';
  if (/^https?:\/\//i.test(t)) return t;
  if (t.includes('.') && !t.includes(' ')) return `https://${t}`;
  return `https://www.google.com/search?q=${encodeURIComponent(t)}`;
}

function faviconFor(url: string): string {
  try { return `https://www.google.com/s2/favicons?domain=${new URL(url).hostname}&sz=32`; }
  catch { return ''; }
}

function proxyUrl(url: string): string {
  return `/api/proxy?url=${encodeURIComponent(url)}`;
}

function makeSession(url: string, idx: number, name?: string, useProxy = false): Session {
  const norm = url ? normalize(url) : '';
  const isNew = !norm;
  return {
    id: uid(),
    name: name ?? NAMES[idx % NAMES.length],
    color: COLORS[idx % COLORS.length],
    url: norm,
    proxyUrl: norm ? (useProxy ? proxyUrl(norm) : norm) : '',
    displayUrl: norm ? pretty(norm) : 'New Tab',
    favicon: norm ? faviconFor(norm) : '',
    status: isNew ? 'newtab' : 'loading',
    useProxy,
    pinned: false,
    createdAt: Date.now(),
    addressBar: norm,
  };
}

// ─── Reducer ──────────────────────────────────────────────────────────────────

function reducer(state: BrowserState, action: Action): BrowserState {
  switch (action.type) {

    case 'ADD':
      return { sessions:[...state.sessions,...action.sessions], activeId: action.sessions[0]?.id ?? state.activeId };

    case 'ADD_ONE':
      return { sessions:[...state.sessions, action.session], activeId: action.session.id };

    case 'CLOSE': {
      if (state.sessions.find(s=>s.id===action.id)?.pinned) return state;
      const rest = state.sessions.filter(s=>s.id!==action.id);
      const idx  = state.sessions.findIndex(s=>s.id===action.id);
      return { sessions: rest, activeId: state.activeId===action.id ? (rest[Math.min(idx,rest.length-1)]?.id??null) : state.activeId };
    }

    case 'CLOSE_ALL':
      return { sessions: state.sessions.filter(s=>s.pinned), activeId: state.sessions.find(s=>s.pinned)?.id??null };

    case 'ACTIVE':
      return { ...state, activeId: action.id };

    case 'STATUS':
      return { ...state, sessions: state.sessions.map(s=>s.id===action.id?{...s,status:action.s}:s) };

    case 'NAVIGATE': {
      const norm = normalize(action.url);
      const px   = action.useProxy ? proxyUrl(norm) : norm;
      return {
        ...state,
        sessions: state.sessions.map(s=>s.id===action.id
          ? {...s, url:norm, proxyUrl:px, displayUrl:pretty(norm), favicon:faviconFor(norm),
              useProxy:action.useProxy, status:'loading', addressBar:norm}
          : s
        ),
      };
    }

    case 'RENAME':
      return { ...state, sessions: state.sessions.map(s=>s.id===action.id?{...s,name:action.name}:s) };

    case 'PIN':
      return { ...state, sessions: state.sessions.map(s=>s.id===action.id?{...s,pinned:!s.pinned}:s) };

    case 'ADDRESS':
      return { ...state, sessions: state.sessions.map(s=>s.id===action.id?{...s,addressBar:action.val}:s) };

    case 'PROXY_URL': {
      // update displayUrl when proxy reports actual navigated URL
      const norm = action.url;
      return { ...state, sessions: state.sessions.map(s=>s.id===action.id?{...s,displayUrl:pretty(norm),addressBar:norm}:s) };
    }

    default: return state;
  }
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function Browser() {
  const [state, dispatch] = useReducer(reducer, { sessions:[], activeId:null });
  const [globalInput, setGlobalInput] = useState('');
  const [spawnCount, setSpawnCount]   = useState(2);
  const [showLauncher, setShowLauncher] = useState(false);
  const [showDrawer, setShowDrawer]   = useState(false);
  const [renamingId, setRenamingId]   = useState<string|null>(null);
  const [renameVal, setRenameVal]     = useState('');
  const [isMobile, setIsMobile]       = useState(false);
  const [contextMenu, setContextMenu] = useState<{id:string;x:number;y:number}|null>(null);

  const iframeRefs  = useRef<Record<string,HTMLIFrameElement|null>>({});
  const renameRef   = useRef<HTMLInputElement>(null);
  const globalRef   = useRef<HTMLInputElement>(null);

  const { sessions, activeId } = state;
  const active = sessions.find(s=>s.id===activeId);

  // ── Effects ────────────────────────────────────────────────────────────────

  useEffect(()=>{
    const check = ()=>setIsMobile(window.innerWidth<700);
    check(); window.addEventListener('resize',check);
    return ()=>window.removeEventListener('resize',check);
  },[]);

  useEffect(()=>{
    if(renamingId) setTimeout(()=>renameRef.current?.select(),40);
  },[renamingId]);

  // Close context menu on any click
  useEffect(()=>{
    if(!contextMenu) return;
    const close = ()=>setContextMenu(null);
    window.addEventListener('click',close);
    return ()=>window.removeEventListener('click',close);
  },[contextMenu]);

  // Listen to proxy page URL change messages
  useEffect(()=>{
    const handler = (e:MessageEvent)=>{
      if(e.data?.type==='PROXY_URL') {
        // find which session this iframe belongs to
        for(const [id,ref] of Object.entries(iframeRefs.current)) {
          try {
            if(ref?.contentWindow===e.source) {
              dispatch({type:'PROXY_URL',id,url:e.data.url});
              break;
            }
          } catch {}
        }
      }
    };
    window.addEventListener('message',handler);
    return ()=>window.removeEventListener('message',handler);
  },[]);

  // ── Actions ────────────────────────────────────────────────────────────────

  const addNewTab = useCallback(()=>{
    const sess = makeSession('', sessions.length);
    dispatch({type:'ADD_ONE', session: sess});
    setShowDrawer(false);
    setShowLauncher(false);
  },[sessions.length]);

  const openUrl = useCallback((url:string, count:number, useProxy=false)=>{
    const newSessions = Array.from({length:count},(_,i)=>
      makeSession(url, sessions.length+i, undefined, useProxy)
    );
    dispatch({type:'ADD', sessions:newSessions});
    setShowLauncher(false);
    setShowDrawer(false);
    setGlobalInput('');
  },[sessions.length]);

  const navigateSession = useCallback((id:string, raw:string, useProxy=false)=>{
    const url = normalize(raw);
    if(!url) return;
    dispatch({type:'NAVIGATE', id, url, useProxy});
  },[]);

  const retryWithProxy = useCallback((id:string)=>{
    const sess = sessions.find(s=>s.id===id);
    if(!sess) return;
    dispatch({type:'NAVIGATE', id, url:sess.url, useProxy:true});
  },[sessions]);

  const handleGlobalSubmit = (e:React.FormEvent)=>{
    e.preventDefault();
    if(!globalInput.trim()) return;
    if(sessions.length===0 || showLauncher) {
      openUrl(globalInput, spawnCount);
    } else if(activeId) {
      navigateSession(activeId, globalInput);
      setGlobalInput('');
    }
  };

  const handleSessionAddressSubmit = (e:React.FormEvent, id:string)=>{
    e.preventDefault();
    const sess = sessions.find(s=>s.id===id);
    if(!sess) return;
    navigateSession(id, sess.addressBar, sess.useProxy);
  };

  const commitRename = ()=>{
    if(renamingId && renameVal.trim()) dispatch({type:'RENAME',id:renamingId,name:renameVal.trim()});
    setRenamingId(null);
  };

  const startRename = (id:string)=>{
    const s = sessions.find(s=>s.id===id);
    if(!s) return;
    setRenamingId(id); setRenameVal(s.name); setContextMenu(null);
  };

  const loadingCount = sessions.filter(s=>s.status==='loading').length;

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <>
      <Head>
        <title>MultiSession Browser</title>
        <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"/>
        <meta name="theme-color" content="#0a0a0f"/>
        <meta name="mobile-web-app-capable" content="yes"/>
        <meta name="apple-mobile-web-app-capable" content="yes"/>
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"/>
      </Head>

      <div className="root">

        {/* ══ TOPBAR ══════════════════════════════════════════════════════ */}
        <header className="topbar">
          {/* Brand */}
          <div className="brand">
            <div className="brand-dots">
              {COLORS.slice(0,3).map((c,i)=><span key={i} style={{background:c}}/>)}
            </div>
            {!isMobile && <span className="brand-name">MultiSession</span>}
          </div>

          {/* Global address / search bar */}
          <form className="global-form" onSubmit={handleGlobalSubmit}>
            <div className="global-bar">
              {active?.favicon && !showLauncher
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={active.favicon} className="bar-favicon" alt=""
                    onError={e=>{(e.target as HTMLImageElement).style.display='none';}}/>
                : <span className="bar-icon">{showLauncher ? '🔍' : sessions.length===0 ? '🌐' : '🔒'}</span>
              }
              <input
                ref={globalRef}
                className="global-input"
                value={globalInput}
                onChange={e=>setGlobalInput(e.target.value)}
                placeholder={
                  showLauncher ? `URL or search — opens ${spawnCount} sessions…`
                  : sessions.length===0 ? 'Enter a URL or search to start…'
                  : active?.displayUrl ?? 'Navigate…'
                }
                spellCheck={false} autoCapitalize="off" autoCorrect="off"
                onFocus={e=>e.target.select()}
              />
              {globalInput && <button type="button" className="bar-clear" onClick={()=>setGlobalInput('')}>✕</button>}
              <button type="submit" className="bar-go">→</button>
            </div>
          </form>

          {/* Right controls */}
          <div className="topbar-right">
            <button
              className={`tb-btn ${showLauncher?'tb-btn-active':''}`}
              onClick={()=>{setShowLauncher(p=>!p);setShowDrawer(false);}}
              title="Open multiple sessions"
            >
              <IconMulti/>
              {!isMobile && <span>Multi</span>}
            </button>

            <button
              className="tb-btn"
              onClick={addNewTab}
              title="New tab"
            >
              <IconPlus/>
              {!isMobile && <span>Tab</span>}
            </button>

            {sessions.length>0 && (
              <button
                className={`tb-btn ${showDrawer?'tb-btn-active':''}`}
                onClick={()=>{setShowDrawer(p=>!p);setShowLauncher(false);}}
                title="All sessions"
              >
                <IconSessions/>
                <span className="tb-badge">{sessions.length}</span>
              </button>
            )}
          </div>
        </header>

        {/* ══ MULTI-LAUNCH PANEL ══════════════════════════════════════════ */}
        {showLauncher && (
          <div className="launcher-panel">
            <div className="lp-inner">
              <p className="lp-title">Open the same URL in multiple sessions at once</p>
              <div className="lp-row">
                <span className="lp-label">Sessions:</span>
                <div className="stepper">
                  <button onClick={()=>setSpawnCount(Math.max(1,spawnCount-1))}>−</button>
                  <span>{spawnCount}</span>
                  <button onClick={()=>setSpawnCount(Math.min(12,spawnCount+1))}>+</button>
                </div>
                <button className="lp-launch" onClick={()=>openUrl(globalInput||'https://google.com',spawnCount)}>
                  Launch {spawnCount} Sessions
                </button>
              </div>
              <div className="quick-chips">
                {QUICK_LINKS.map(q=>(
                  <button key={q.url} className="quick-chip"
                    onClick={()=>{setGlobalInput(q.url); globalRef.current?.focus();}}>
                    <span>{q.icon}</span><span>{q.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ══ TAB STRIP ═══════════════════════════════════════════════════ */}
        {sessions.length>0 && (
          <div className="tabstrip">
            <div className="tab-list">
              {sessions.map(sess=>(
                <button
                  key={sess.id}
                  className={`tab ${activeId===sess.id?'tab-on':''}`}
                  style={{'--c':sess.color} as React.CSSProperties}
                  onClick={()=>dispatch({type:'ACTIVE',id:sess.id})}
                  onContextMenu={e=>{e.preventDefault();setContextMenu({id:sess.id,x:e.clientX,y:e.clientY});}}
                >
                  {sess.favicon && sess.status!=='newtab'
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={sess.favicon} className="tab-favicon" alt=""
                        onError={e=>{(e.target as HTMLImageElement).style.display='none';}}/>
                    : <span className="tab-dot" style={{background:sess.color}}/>
                  }

                  {renamingId===sess.id
                    ? <input ref={renameRef} className="tab-rename" value={renameVal}
                        onChange={e=>setRenameVal(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={e=>{if(e.key==='Enter')commitRename();if(e.key==='Escape')setRenamingId(null);}}
                        onClick={e=>e.stopPropagation()}/>
                    : <span className="tab-label">{sess.name}</span>
                  }

                  {sess.status==='loading' && <span className="tab-spin" style={{borderTopColor:sess.color}}/>}
                  {sess.pinned && <span className="tab-pin">📌</span>}

                  {!sess.pinned && (
                    <button className="tab-x"
                      onClick={e=>{e.stopPropagation();dispatch({type:'CLOSE',id:sess.id});}}>
                      ✕
                    </button>
                  )}
                </button>
              ))}

              {/* New tab button */}
              <button className="tab-new" onClick={addNewTab} title="New tab">+</button>
            </div>

            {/* Loading progress line */}
            {loadingCount>0 && (
              <div className="tab-progress" style={{background:active?.color??'var(--accent)'}}/>
            )}
          </div>
        )}

        {/* ══ SESSION DRAWER ══════════════════════════════════════════════ */}
        {showDrawer && (
          <div className="drawer">
            <div className="drawer-head">
              <span className="drawer-title">{sessions.length} Sessions</span>
              <div style={{display:'flex',gap:6,alignItems:'center'}}>
                <button className="drawer-close-all"
                  onClick={()=>{dispatch({type:'CLOSE_ALL'});setShowDrawer(false);}}>
                  Close All
                </button>
                <button className="drawer-x" onClick={()=>setShowDrawer(false)}>✕</button>
              </div>
            </div>
            <div className="drawer-body">
              {sessions.map(sess=>(
                <div key={sess.id}
                  className={`drawer-row ${activeId===sess.id?'drawer-row-on':''}`}
                  style={{borderLeftColor:sess.color}}
                  onClick={()=>{dispatch({type:'ACTIVE',id:sess.id});setShowDrawer(false);}}>
                  <div className="drawer-row-left">
                    <span className="drawer-dot" style={{background:sess.color}}/>
                    <div className="drawer-info">
                      <span className="drawer-name" style={{color:sess.color}}>{sess.name}</span>
                      <span className="drawer-url">{sess.displayUrl}</span>
                    </div>
                  </div>
                  <div className="drawer-row-right" onClick={e=>e.stopPropagation()}>
                    {sess.status==='loading' && <span className="drawer-spin" style={{borderTopColor:sess.color}}/>}
                    <button className="dr-btn" onClick={()=>startRename(sess.id)} title="Rename">✎</button>
                    <button className="dr-btn" onClick={()=>dispatch({type:'PIN',id:sess.id})}>{sess.pinned?'📌':'☆'}</button>
                    {!sess.pinned && (
                      <button className="dr-btn dr-btn-danger"
                        onClick={()=>dispatch({type:'CLOSE',id:sess.id})}>✕</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ══ MAIN VIEWPORT ═══════════════════════════════════════════════ */}
        <main className="viewport">

          {/* No sessions yet */}
          {sessions.length===0 && (
            <HomeScreen onLaunch={openUrl} onNewTab={addNewTab} setInput={setGlobalInput} focusInput={()=>globalRef.current?.focus()}/>
          )}

          {/* Session frames */}
          {sessions.map(sess=>(
            <div key={sess.id} className="frame" style={{display:sess.id===activeId?'flex':'none'}}>

              {/* ── Per-session address bar ── */}
              <div className="session-bar" style={{borderBottomColor: sess.color+'44'}}>
                <button className="sbar-nav"
                  onClick={()=>iframeRefs.current[sess.id]?.contentWindow?.history.back()}
                  title="Back">‹</button>
                <button className="sbar-nav"
                  onClick={()=>iframeRefs.current[sess.id]?.contentWindow?.history.forward()}
                  title="Forward">›</button>

                <form className="sbar-form"
                  onSubmit={e=>handleSessionAddressSubmit(e,sess.id)}>
                  <div className="sbar-input-wrap">
                    {sess.useProxy
                      ? <span className="sbar-badge" style={{background:sess.color+'22',color:sess.color}}>proxy</span>
                      : <span className="sbar-lock">🔒</span>
                    }
                    <input
                      className="sbar-input"
                      value={sess.addressBar}
                      onChange={e=>dispatch({type:'ADDRESS',id:sess.id,val:e.target.value})}
                      placeholder="Enter URL or search…"
                      spellCheck={false} autoCapitalize="off" autoCorrect="off"
                      onFocus={e=>e.target.select()}
                    />
                    <button type="submit" className="sbar-go" style={{background:sess.color}}>→</button>
                  </div>
                </form>

                <button className="sbar-nav"
                  onClick={()=>{dispatch({type:'STATUS',id:sess.id,s:'loading'});iframeRefs.current[sess.id]?.contentWindow?.location.reload();}}
                  title="Reload">↻</button>

                {/* Session color chip */}
                <span className="sbar-chip" style={{background:sess.color+'22',color:sess.color,borderColor:sess.color+'55'}}>
                  {sess.name}
                </span>
              </div>

              {/* ── NEW TAB PAGE ── */}
              {sess.status==='newtab' && (
                <NewTabPage
                  sess={sess}
                  onNavigate={(url)=>navigateSession(sess.id, url)}
                  onAddressChange={(val)=>dispatch({type:'ADDRESS',id:sess.id,val})}
                />
              )}

              {/* ── LOADING OVERLAY ── */}
              {sess.status==='loading' && (
                <div className="overlay">
                  <div className="ov-spinner" style={{borderTopColor:sess.color}}/>
                  <span className="ov-text">Loading <b style={{color:sess.color}}>{sess.name}</b>…</span>
                  <span className="ov-url">{sess.displayUrl}</span>
                </div>
              )}

              {/* ── ERROR PAGE ── */}
              {sess.status==='error' && (
                <ErrorPage
                  sess={sess}
                  onRetryProxy={()=>retryWithProxy(sess.id)}
                  onNavigate={(url)=>navigateSession(sess.id,url)}
                />
              )}

              {/* ── IFRAME ── */}
              {sess.status!=='newtab' && (
                <iframe
                  key={sess.proxyUrl}
                  ref={el=>{iframeRefs.current[sess.id]=el;}}
                  src={sess.proxyUrl}
                  className="iframe"
                  style={{display: sess.status==='ready' ? 'block' : 'none'}}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation allow-downloads allow-modals"
                  allow="autoplay; fullscreen; picture-in-picture; clipboard-write; encrypted-media; geolocation"
                  onLoad={()=>dispatch({type:'STATUS',id:sess.id,s:'ready'})}
                  onError={()=>dispatch({type:'STATUS',id:sess.id,s:'error'})}
                  title={sess.name}
                />
              )}
            </div>
          ))}
        </main>

        {/* ══ MOBILE BOTTOM NAV ═══════════════════════════════════════════ */}
        {isMobile && sessions.length>0 && (
          <nav className="bottom-nav">
            <button className="bn-btn" onClick={()=>iframeRefs.current[activeId??'']?.contentWindow?.history.back()}>
              <IconBack/>
            </button>
            <button className="bn-btn" onClick={()=>iframeRefs.current[activeId??'']?.contentWindow?.history.forward()}>
              <IconFwd/>
            </button>
            <button className="bn-btn" onClick={()=>{if(activeId){dispatch({type:'STATUS',id:activeId,s:'loading'});iframeRefs.current[activeId]?.contentWindow?.location.reload();}}}>
              <IconReload/>
            </button>
            <button className="bn-btn" onClick={addNewTab}><IconPlus/></button>
            <button className={`bn-btn ${showDrawer?'bn-btn-on':''}`}
              onClick={()=>{setShowDrawer(p=>!p);setShowLauncher(false);}}>
              <IconSessions/>
              <span className="bn-badge">{sessions.length}</span>
            </button>
          </nav>
        )}

        {/* ══ CONTEXT MENU ════════════════════════════════════════════════ */}
        {contextMenu && (()=>{
          const sess = sessions.find(s=>s.id===contextMenu.id);
          if(!sess) return null;
          return (
            <div className="ctx" style={{left:contextMenu.x, top:contextMenu.y}}
              onClick={e=>e.stopPropagation()}>
              <button className="ctx-item" onClick={()=>startRename(contextMenu.id)}>✎ Rename</button>
              <button className="ctx-item" onClick={()=>{dispatch({type:'PIN',id:contextMenu.id});setContextMenu(null);}}>
                {sess.pinned?'📌 Unpin':'📌 Pin'}
              </button>
              <button className="ctx-item" onClick={()=>{
                const dupe = makeSession(sess.url,sessions.length,sess.name+' (copy)',sess.useProxy);
                dispatch({type:'ADD_ONE',session:dupe}); setContextMenu(null);
              }}>⧉ Duplicate</button>
              <button className="ctx-item" onClick={()=>{retryWithProxy(contextMenu.id);setContextMenu(null);}}>
                🔀 Load via proxy
              </button>
              <div className="ctx-sep"/>
              {!sess.pinned && (
                <button className="ctx-item ctx-danger"
                  onClick={()=>{dispatch({type:'CLOSE',id:contextMenu.id});setContextMenu(null);}}>
                  ✕ Close
                </button>
              )}
            </div>
          );
        })()}

      </div>

      {/* ══ STYLES ══════════════════════════════════════════════════════ */}
      <style jsx global>{`
        .root{display:flex;flex-direction:column;height:100dvh;height:100vh;overflow:hidden;background:var(--bg);}

        /* TOPBAR */
        .topbar{display:flex;align-items:center;gap:8px;padding:7px 10px;background:var(--s1);border-bottom:1px solid var(--border);flex-shrink:0;height:50px;}
        .brand{display:flex;align-items:center;gap:7px;flex-shrink:0;}
        .brand-dots{display:flex;gap:3px;}
        .brand-dots span{width:8px;height:8px;border-radius:50%;display:block;}
        .brand-name{font-family:var(--mono);font-size:11px;font-weight:600;letter-spacing:.06em;white-space:nowrap;}

        .global-form{flex:1;min-width:0;}
        .global-bar{display:flex;align-items:center;background:var(--s2);border:1.5px solid var(--border);border-radius:22px;padding:0 5px 0 11px;gap:6px;height:36px;transition:border-color .15s,box-shadow .15s;}
        .global-bar:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px var(--glow);}
        .bar-favicon{width:15px;height:15px;border-radius:3px;flex-shrink:0;}
        .bar-icon{font-size:12px;flex-shrink:0;}
        .global-input{flex:1;background:none;border:none;outline:none;font-family:var(--mono);font-size:12px;color:var(--text);min-width:0;}
        .global-input::placeholder{color:var(--text3);}
        .bar-clear{color:var(--text3);font-size:11px;padding:2px 4px;border-radius:4px;transition:color .1s;}
        .bar-clear:hover{color:var(--text2);}
        .bar-go{background:var(--accent);border-radius:50%;width:26px;height:26px;display:flex;align-items:center;justify-content:center;color:#fff;font-size:14px;flex-shrink:0;transition:background .15s,transform .1s;}
        .bar-go:hover{background:var(--accent-h);transform:scale(1.06);}
        .bar-go:active{transform:scale(.94);}

        .topbar-right{display:flex;align-items:center;gap:5px;flex-shrink:0;}
        .tb-btn{display:flex;align-items:center;gap:4px;background:var(--s2);border:1.5px solid var(--border);border-radius:8px;color:var(--text2);font-size:12px;font-weight:500;padding:5px 9px;transition:all .15s;white-space:nowrap;position:relative;}
        .tb-btn svg{width:15px;height:15px;flex-shrink:0;}
        .tb-btn:hover,.tb-btn-active{border-color:var(--accent);color:var(--accent);background:var(--glow);}
        .tb-badge{position:absolute;top:-6px;right:-6px;background:var(--accent);color:#fff;font-size:9px;font-weight:700;width:16px;height:16px;border-radius:50%;display:flex;align-items:center;justify-content:center;border:1.5px solid var(--s1);}

        /* LAUNCHER PANEL */
        .launcher-panel{background:var(--s1);border-bottom:1px solid var(--border);flex-shrink:0;animation:fadeUp .15s ease;}
        .lp-inner{padding:12px 14px;display:flex;flex-direction:column;gap:10px;max-width:900px;margin:0 auto;}
        .lp-title{font-size:11px;color:var(--text2);font-weight:500;}
        .lp-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}
        .lp-label{font-size:12px;color:var(--text2);white-space:nowrap;}
        .stepper{display:flex;align-items:center;background:var(--s2);border:1px solid var(--border);border-radius:6px;overflow:hidden;}
        .stepper button{color:var(--text2);padding:4px 10px;font-size:15px;transition:background .1s,color .1s;}
        .stepper button:hover{background:var(--s3);color:var(--text);}
        .stepper span{font-family:var(--mono);font-size:13px;font-weight:600;color:var(--text);min-width:24px;text-align:center;}
        .lp-launch{background:var(--accent);border-radius:8px;color:#fff;font-size:13px;font-weight:600;padding:7px 16px;transition:all .15s;box-shadow:0 2px 12px rgba(99,102,241,.3);white-space:nowrap;}
        .lp-launch:hover{background:var(--accent-h);box-shadow:0 4px 20px rgba(99,102,241,.45);transform:translateY(-1px);}
        .lp-launch:active{transform:none;}
        .quick-chips{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;padding-bottom:2px;}
        .quick-chips::-webkit-scrollbar{display:none;}
        .quick-chip{display:flex;align-items:center;gap:5px;background:var(--s2);border:1px solid var(--border);border-radius:20px;color:var(--text2);font-size:12px;padding:5px 11px;white-space:nowrap;flex-shrink:0;transition:all .1s;}
        .quick-chip:hover{border-color:var(--accent);color:var(--text);background:var(--s3);}

        /* TABSTRIP */
        .tabstrip{background:var(--s1);border-bottom:1px solid var(--border);flex-shrink:0;display:flex;flex-direction:column;}
        .tab-list{display:flex;align-items:center;gap:2px;padding:4px 6px;overflow-x:auto;scrollbar-width:none;}
        .tab-list::-webkit-scrollbar{display:none;}
        .tab{display:flex;align-items:center;gap:5px;padding:5px 8px;border:1.5px solid transparent;border-radius:7px;color:var(--text2);font-size:12px;font-weight:500;white-space:nowrap;flex-shrink:0;transition:all .1s;cursor:pointer;max-width:150px;}
        .tab:hover{background:var(--s2);color:var(--text);}
        .tab-on{background:var(--s2);border-color:color-mix(in srgb,var(--c) 50%,transparent);color:var(--text);}
        .tab-favicon{width:14px;height:14px;border-radius:3px;flex-shrink:0;}
        .tab-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0;}
        .tab-label{overflow:hidden;text-overflow:ellipsis;font-family:var(--mono);font-size:11px;}
        .tab-rename{background:var(--s3);border:1px solid var(--accent);border-radius:3px;color:var(--text);font-family:var(--mono);font-size:11px;padding:1px 4px;outline:none;width:75px;}
        .tab-spin{width:10px;height:10px;border:1.5px solid var(--border);border-radius:50%;animation:spin .7s linear infinite;flex-shrink:0;}
        .tab-pin{font-size:9px;flex-shrink:0;}
        .tab-x{color:var(--text3);font-size:11px;padding:0 1px;border-radius:3px;margin-left:2px;flex-shrink:0;line-height:1;transition:color .1s,background .1s;}
        .tab-x:hover{color:var(--red);background:rgba(239,68,68,.12);}
        .tab-new{font-size:18px;color:var(--text3);padding:0 8px;border-radius:6px;flex-shrink:0;transition:color .1s,background .1s;line-height:28px;}
        .tab-new:hover{color:var(--accent);background:var(--glow);}
        .tab-progress{height:2px;background:var(--accent);animation:slidebar .4s ease;transform-origin:left;}

        /* DRAWER */
        .drawer{background:var(--s1);border-bottom:1px solid var(--border);flex-shrink:0;max-height:52vh;display:flex;flex-direction:column;animation:fadeUp .15s ease;overflow:hidden;}
        .drawer-head{display:flex;align-items:center;justify-content:space-between;padding:9px 14px;border-bottom:1px solid var(--border);flex-shrink:0;}
        .drawer-title{font-size:13px;font-weight:600;}
        .drawer-close-all{background:none;border:1px solid var(--border);border-radius:6px;font-size:12px;padding:4px 10px;color:var(--text2);transition:all .1s;}
        .drawer-close-all:hover{border-color:var(--red);color:var(--red);background:rgba(239,68,68,.1);}
        .drawer-x{color:var(--text2);font-size:16px;padding:4px 8px;border-radius:6px;transition:color .1s;}
        .drawer-x:hover{color:var(--text);}
        .drawer-body{overflow-y:auto;flex:1;}
        .drawer-row{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-bottom:1px solid var(--border);border-left:3px solid transparent;cursor:pointer;transition:background .1s;gap:8px;}
        .drawer-row:hover,.drawer-row-on{background:var(--s2);}
        .drawer-row-left{display:flex;align-items:center;gap:10px;min-width:0;}
        .drawer-dot{width:8px;height:8px;border-radius:50%;flex-shrink:0;}
        .drawer-info{display:flex;flex-direction:column;gap:2px;min-width:0;}
        .drawer-name{font-size:13px;font-weight:600;font-family:var(--mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
        .drawer-url{font-size:11px;color:var(--text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
        .drawer-row-right{display:flex;align-items:center;gap:3px;flex-shrink:0;}
        .drawer-spin{width:14px;height:14px;border:2px solid var(--border);border-radius:50%;animation:spin .7s linear infinite;}
        .dr-btn{color:var(--text2);font-size:14px;padding:4px 6px;border-radius:5px;transition:color .1s,background .1s;}
        .dr-btn:hover{color:var(--text);background:var(--s3);}
        .dr-btn-danger:hover{color:var(--red);background:rgba(239,68,68,.12);}

        /* VIEWPORT */
        .viewport{flex:1;min-height:0;overflow:hidden;background:var(--bg);position:relative;}
        .frame{flex-direction:column;height:100%;}

        /* SESSION BAR */
        .session-bar{display:flex;align-items:center;gap:5px;padding:5px 8px;background:var(--s1);border-bottom:2px solid;flex-shrink:0;}
        .sbar-nav{color:var(--text3);font-size:20px;padding:0 6px;border-radius:6px;line-height:1;transition:color .1s,background .1s;flex-shrink:0;}
        .sbar-nav:hover{color:var(--text);background:var(--s2);}
        .sbar-form{flex:1;min-width:0;}
        .sbar-input-wrap{display:flex;align-items:center;background:var(--s2);border:1px solid var(--border);border-radius:18px;padding:0 4px 0 10px;gap:6px;height:30px;transition:border-color .15s,box-shadow .15s;}
        .sbar-input-wrap:focus-within{border-color:var(--accent);box-shadow:0 0 0 2px var(--glow);}
        .sbar-lock{font-size:11px;flex-shrink:0;}
        .sbar-badge{font-family:var(--mono);font-size:9px;font-weight:600;padding:1px 6px;border-radius:10px;border:1px solid;flex-shrink:0;white-space:nowrap;}
        .sbar-input{flex:1;background:none;border:none;outline:none;font-family:var(--mono);font-size:11px;color:var(--text);min-width:0;}
        .sbar-input::placeholder{color:var(--text3);}
        .sbar-go{border-radius:50%;width:22px;height:22px;display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px;flex-shrink:0;transition:transform .1s,filter .1s;}
        .sbar-go:hover{filter:brightness(1.15);transform:scale(1.08);}
        .sbar-chip{font-family:var(--mono);font-size:9px;font-weight:600;padding:2px 8px;border-radius:10px;border:1px solid;flex-shrink:0;white-space:nowrap;}

        /* OVERLAY */
        .overlay{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:var(--bg);z-index:5;padding:24px;text-align:center;}
        .ov-spinner{width:36px;height:36px;border:3px solid var(--border);border-radius:50%;animation:spin .8s linear infinite;}
        .ov-text{font-size:14px;color:var(--text2);}
        .ov-url{font-family:var(--mono);font-size:11px;color:var(--text3);}

        /* IFRAME */
        .iframe{width:100%;height:100%;border:none;background:#fff;display:block;flex:1;}

        /* BOTTOM NAV */
        .bottom-nav{display:flex;align-items:center;justify-content:space-around;background:var(--s1);border-top:1px solid var(--border);padding:6px 4px env(safe-area-inset-bottom,6px);flex-shrink:0;}
        .bn-btn{display:flex;align-items:center;justify-content:center;color:var(--text2);padding:8px 16px;border-radius:8px;transition:all .1s;position:relative;}
        .bn-btn svg{width:20px;height:20px;}
        .bn-btn:hover,.bn-btn-on{color:var(--accent);background:var(--glow);}
        .bn-badge{position:absolute;top:2px;right:6px;background:var(--accent);color:#fff;font-size:8px;font-weight:700;width:14px;height:14px;border-radius:50%;display:flex;align-items:center;justify-content:center;}

        /* CONTEXT MENU */
        .ctx{position:fixed;z-index:999;background:var(--s2);border:1px solid var(--border);border-radius:10px;box-shadow:0 8px 32px rgba(0,0,0,.5);padding:4px;min-width:180px;animation:scaleIn .12s ease;}
        .ctx-item{display:flex;align-items:center;gap:8px;width:100%;color:var(--text);font-size:13px;padding:8px 11px;border-radius:6px;cursor:pointer;transition:background .1s;text-align:left;}
        .ctx-item:hover{background:var(--border);}
        .ctx-sep{height:1px;background:var(--border);margin:3px 7px;}
        .ctx-danger{color:var(--red)!important;}
        .ctx-danger:hover{background:rgba(239,68,68,.12)!important;}
      `}</style>
    </>
  );
}

// ─── New Tab Page ─────────────────────────────────────────────────────────────

function NewTabPage({ sess, onNavigate, onAddressChange }:{
  sess: Session;
  onNavigate: (url:string)=>void;
  onAddressChange: (val:string)=>void;
}) {
  const [input, setInput] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(()=>{ setTimeout(()=>inputRef.current?.focus(), 100); },[]);

  const go = (e:React.FormEvent)=>{
    e.preventDefault();
    const url = input.trim();
    if(!url) return;
    onAddressChange(url);
    onNavigate(url);
  };

  return (
    <div style={{flex:1,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:32,padding:'24px 20px',background:'var(--bg)',overflowY:'auto'}}>
      {/* Session label */}
      <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:8}}>
        <div style={{width:48,height:48,borderRadius:'50%',background:sess.color+'22',border:`2px solid ${sess.color}44`,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <span style={{width:18,height:18,borderRadius:'50%',background:sess.color,display:'block'}}/>
        </div>
        <span style={{fontFamily:'var(--mono)',fontSize:13,color:sess.color,fontWeight:600}}>Session {sess.name}</span>
        <span style={{fontSize:12,color:'var(--text3)'}}>New Tab</span>
      </div>

      {/* Search bar */}
      <form onSubmit={go} style={{width:'100%',maxWidth:520}}>
        <div style={{display:'flex',alignItems:'center',background:'var(--s2)',border:'1.5px solid var(--border)',borderRadius:28,padding:'0 6px 0 16px',gap:8,height:48,transition:'border-color .15s',boxShadow:'0 2px 20px rgba(0,0,0,.2)'}}>
          <span style={{fontSize:16}}>🔍</span>
          <input
            ref={inputRef}
            value={input}
            onChange={e=>{setInput(e.target.value);onAddressChange(e.target.value);}}
            placeholder="Search or enter URL…"
            style={{flex:1,background:'none',border:'none',outline:'none',fontFamily:'var(--mono)',fontSize:13,color:'var(--text)'}}
            spellCheck={false} autoCapitalize="off" autoCorrect="off"
          />
          <button type="submit" style={{background:sess.color,border:'none',borderRadius:50,width:36,height:36,display:'flex',alignItems:'center',justifyContent:'center',color:'#fff',fontSize:16,cursor:'pointer',transition:'transform .1s'}}>→</button>
        </div>
      </form>

      {/* Quick links */}
      <div style={{width:'100%',maxWidth:520}}>
        <p style={{fontSize:11,color:'var(--text3)',fontWeight:600,letterSpacing:'.06em',textTransform:'uppercase',marginBottom:10}}>Quick links</p>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(90px,1fr))',gap:8}}>
          {QUICK_LINKS.map(q=>(
            <button key={q.url}
              onClick={()=>{ onAddressChange(q.url); onNavigate(q.url); }}
              style={{display:'flex',flexDirection:'column',alignItems:'center',gap:6,background:'var(--s1)',border:'1.5px solid var(--border)',borderRadius:12,padding:'12px 8px',color:'var(--text2)',fontSize:12,fontWeight:500,transition:'all .15s',cursor:'pointer'}}
              onMouseEnter={e=>{(e.currentTarget as HTMLElement).style.borderColor=sess.color;(e.currentTarget as HTMLElement).style.color='var(--text)';}}
              onMouseLeave={e=>{(e.currentTarget as HTMLElement).style.borderColor='var(--border)';(e.currentTarget as HTMLElement).style.color='var(--text2)';}}
            >
              <span style={{fontSize:22}}>{q.icon}</span>
              <span>{q.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── Error Page ───────────────────────────────────────────────────────────────

function ErrorPage({ sess, onRetryProxy, onNavigate }:{
  sess: Session;
  onRetryProxy: ()=>void;
  onNavigate: (url:string)=>void;
}) {
  return (
    <div style={{flex:1,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:16,padding:32,background:'var(--bg)',textAlign:'center'}}>
      <span style={{fontSize:48}}>⚠️</span>
      <h3 style={{fontSize:18,fontWeight:700,color:'var(--text)'}}>Couldn&apos;t load this page</h3>
      <p style={{fontSize:13,color:'var(--text2)',maxWidth:380,lineHeight:1.6}}>
        This site may have blocked embedding. Try loading it through our proxy — it strips the blocking headers.
      </p>
      <span style={{fontFamily:'var(--mono)',fontSize:11,color:'var(--text3)'}}>{sess.url}</span>

      <div style={{display:'flex',gap:10,flexWrap:'wrap',justifyContent:'center',marginTop:8}}>
        <button onClick={onRetryProxy} style={{background:sess.color,border:'none',borderRadius:9,color:'#fff',fontSize:13,fontWeight:600,padding:'10px 20px',cursor:'pointer',transition:'all .15s',boxShadow:`0 2px 12px ${sess.color}44`}}>
          🔀 Retry with Proxy
        </button>
        <button onClick={()=>onNavigate('https://google.com')} style={{background:'var(--s2)',border:'1px solid var(--border)',borderRadius:9,color:'var(--text2)',fontSize:13,padding:'10px 20px',cursor:'pointer',transition:'all .15s'}}>
          ← Go Home
        </button>
      </div>
    </div>
  );
}

// ─── Home Screen ──────────────────────────────────────────────────────────────

function HomeScreen({ onLaunch, onNewTab, setInput, focusInput }:{
  onLaunch:(url:string,count:number)=>void;
  onNewTab:()=>void;
  setInput:(v:string)=>void;
  focusInput:()=>void;
}) {
  return (
    <div style={{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',height:'100%',gap:36,padding:'24px 20px',background:'var(--bg)',overflowY:'auto'}}>

      <div style={{textAlign:'center',display:'flex',flexDirection:'column',alignItems:'center',gap:12}}>
        <div style={{display:'flex',gap:5,marginBottom:4}}>
          {COLORS.slice(0,6).map((c,i)=><div key={i} style={{width:9,height:9,borderRadius:'50%',background:c}}/>)}
        </div>
        <h1 style={{fontSize:'clamp(20px,5vw,30px)',fontWeight:700,letterSpacing:'-.02em'}}>MultiSession Browser</h1>
        <p style={{fontSize:13,color:'var(--text2)',maxWidth:400,lineHeight:1.7}}>
          Open any website in multiple completely isolated sessions.<br/>
          Each session has its own cookies, storage, and login state.
        </p>
      </div>

      <div style={{width:'100%',maxWidth:500}}>
        <p style={{fontSize:11,color:'var(--text3)',fontWeight:600,letterSpacing:'.06em',textTransform:'uppercase',marginBottom:10}}>Quick launch (2 sessions)</p>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(100px,1fr))',gap:8}}>
          {QUICK_LINKS.map(q=>(
            <button key={q.url} onClick={()=>onLaunch(q.url,2)}
              style={{display:'flex',flexDirection:'column',alignItems:'center',gap:6,background:'var(--s1)',border:'1.5px solid var(--border)',borderRadius:12,padding:'14px 8px',color:'var(--text2)',fontSize:12,fontWeight:500,transition:'all .15s',cursor:'pointer'}}
              onMouseEnter={e=>{(e.currentTarget as HTMLElement).style.borderColor='var(--accent)';(e.currentTarget as HTMLElement).style.color='var(--text)';}}
              onMouseLeave={e=>{(e.currentTarget as HTMLElement).style.borderColor='var(--border)';(e.currentTarget as HTMLElement).style.color='var(--text2)';}}
            >
              <span style={{fontSize:24}}>{q.icon}</span>
              <span>{q.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div style={{display:'flex',gap:10,flexWrap:'wrap',justifyContent:'center'}}>
        <button onClick={onNewTab}
          style={{background:'var(--s1)',border:'1.5px solid var(--border)',borderRadius:10,color:'var(--text2)',fontSize:13,fontWeight:500,padding:'10px 22px',cursor:'pointer',transition:'all .15s'}}
          onMouseEnter={e=>{(e.currentTarget as HTMLElement).style.borderColor='var(--accent)';}}
          onMouseLeave={e=>{(e.currentTarget as HTMLElement).style.borderColor='var(--border)';}}
        >+ New Tab</button>
        <button onClick={()=>{setInput('');focusInput();}}
          style={{background:'var(--accent)',border:'none',borderRadius:10,color:'#fff',fontSize:13,fontWeight:600,padding:'10px 22px',cursor:'pointer',transition:'all .15s',boxShadow:'0 4px 20px rgba(99,102,241,.35)'}}>
          Multi-Session Launch →
        </button>
      </div>
    </div>
  );
}

// ─── Icons ────────────────────────────────────────────────────────────────────

const svg = (d: React.ReactNode) => <svg viewBox="0 0 20 20" fill="none">{d}</svg>;

const IconPlus     = () => svg(<><circle cx="10" cy="10" r="8.5" stroke="currentColor" strokeWidth="1.5"/><path d="M10 6.5v7M6.5 10h7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></>);
const IconMulti    = () => svg(<><rect x="2" y="4" width="7" height="12" rx="1.5" stroke="currentColor" strokeWidth="1.5"/><rect x="11" y="4" width="7" height="12" rx="1.5" stroke="currentColor" strokeWidth="1.5"/></>);
const IconSessions = () => svg(<><rect x="2" y="3" width="6" height="14" rx="1" stroke="currentColor" strokeWidth="1.4"/><rect x="10" y="3" width="3" height="6" rx="1" stroke="currentColor" strokeWidth="1.4"/><rect x="15" y="3" width="3" height="6" rx="1" stroke="currentColor" strokeWidth="1.4"/><rect x="10" y="11" width="8" height="6" rx="1" stroke="currentColor" strokeWidth="1.4"/></>);
const IconBack     = () => svg(<path d="M12 5L7 10l5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>);
const IconFwd      = () => svg(<path d="M8 5l5 5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>);
const IconReload   = () => svg(<><path d="M16 10a6 6 0 11-2-4.47" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/><path d="M16 5.5V10h-4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></>);
