import { useState, useEffect, useRef, useId, useCallback, useMemo } from 'react';
import mermaid from 'mermaid';
import DOMPurify from 'dompurify';
import './App.css';
import { I18nProvider, useI18n, LanguageSwitcher } from './i18n/I18nContext.jsx';
import ChatWidget from './components/ChatWidget.jsx';
import SupportPage from './components/SupportPage.jsx';

// Mermaid theme configurations
const mermaidLightTheme = {
  primaryColor: '#7c3aed',
  primaryTextColor: '#1a1a2e',
  primaryBorderColor: '#5E17EB',
  secondaryColor: '#E0E7FF',
  tertiaryColor: '#F5F3FF',
  lineColor: '#5E17EB',
  textColor: '#1a1a2e',
  mainBkg: '#F5F3FF',
  nodeBorder: '#5E17EB',
  clusterBkg: '#E0E7FF',
  clusterBorder: '#7c3aed',
  titleColor: '#1a1a2e',
  edgeLabelBackground: '#ffffff',
  nodeTextColor: '#1a1a2e',
};

const mermaidDarkTheme = {
  primaryColor: '#7c3aed',
  primaryTextColor: '#e2e8f0',
  primaryBorderColor: '#8b5cf6',
  secondaryColor: '#312e81',
  tertiaryColor: '#1e1b4b',
  lineColor: '#8b5cf6',
  textColor: '#e2e8f0',
  mainBkg: '#1e1b4b',
  nodeBorder: '#8b5cf6',
  clusterBkg: '#312e81',
  clusterBorder: '#7c3aed',
  titleColor: '#e2e8f0',
  edgeLabelBackground: '#1e293b',
  nodeTextColor: '#e2e8f0',
};

// Initialize mermaid
const initMermaid = (isDark = false) => {
  mermaid.initialize({
    startOnLoad: false,
    theme: 'base',
    themeVariables: isDark ? mermaidDarkTheme : mermaidLightTheme,
    // Render labels as native SVG <text>, not HTML inside <foreignObject>.
    // The SVG is passed through DOMPurify's svg profile, which strips
    // <foreignObject>; with HTML labels every flowchart/state label vanished.
    htmlLabels: false,
    flowchart: {
      htmlLabels: false,
      curve: 'basis',
      padding: 20,
    },
    sequence: {
      actorMargin: 50,
      boxMargin: 10,
      boxTextMargin: 5,
      noteMargin: 10,
      messageMargin: 35,
    },
  });
};

// Initial mermaid setup
initMermaid(document.documentElement.getAttribute('data-theme') === 'dark');

// Mermaid Diagram Component
function MermaidDiagram({ chart, title }) {
  const containerRef = useRef(null);
  const uniqueId = useId().replace(/:/g, '');
  const [svg, setSvg] = useState('');
  const [error, setError] = useState(null);
  const [themeKey, setThemeKey] = useState(0);

  // Listen for theme changes and trigger re-render
  useEffect(() => {
    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.attributeName === 'data-theme') {
          // Force re-render when theme changes
          setThemeKey(prev => prev + 1);
        }
      });
    });

    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const renderDiagram = async () => {
      if (!chart || !containerRef.current) return;

      try {
        // Clear previous content
        setSvg('');
        setError(null);

        // Small delay to ensure mermaid is re-initialized with new theme
        await new Promise(resolve => setTimeout(resolve, 50));

        const id = `mermaid-${uniqueId}-${Date.now()}`;
        const { svg: renderedSvg } = await mermaid.render(id, chart.trim());
        const sanitizedSvg = DOMPurify.sanitize(renderedSvg, {
          USE_PROFILES: { svg: true, svgFilters: true },
        });
        setSvg(sanitizedSvg);
      } catch (err) {
        console.error('Mermaid rendering error:', err);
        setError(err.message || 'Failed to render diagram');
      }
    };

    renderDiagram();
  }, [chart, uniqueId, themeKey]);

  return (
    <div className="mermaid-diagram" ref={containerRef}>
      {title && <div className="diagram-title">{title}</div>}
      {error ? (
        <div className="diagram-error">
          <span className="error-icon">!</span>
          <span>Diagram rendering failed: {error}</span>
          <pre className="diagram-source">{chart}</pre>
        </div>
      ) : svg ? (
        <div
          className="diagram-content"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <div className="diagram-loading">Loading diagram...</div>
      )}
    </div>
  );
}

const API_BASE_URL = '/api';

// Operator bearer token for the OSIA /v1 API. Held in sessionStorage only, so
// it is gone when the tab closes; never written to localStorage or a cookie.
const OPERATOR_TOKEN_KEY = 'osia.operatorToken';
function getOperatorToken() {
  try { return sessionStorage.getItem(OPERATOR_TOKEN_KEY) || ''; } catch { return ''; }
}
function setOperatorToken(value) {
  try {
    if (value) sessionStorage.setItem(OPERATOR_TOKEN_KEY, value);
    else sessionStorage.removeItem(OPERATOR_TOKEN_KEY);
  } catch { /* storage unavailable: token stays unset */ }
  window.dispatchEvent(new Event('osia-operator-token'));
}

// OSIA UIN Interface v2 call: adds a fresh transactionId and the operator
// token (if any) and turns an OSIA { code, message } error into a thrown Error.
async function osiaRequest(method, path, { query = {}, body } = {}) {
  const params = new URLSearchParams({ transactionId: `web-${crypto.randomUUID()}` });
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getOperatorToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${API_BASE_URL}/v1${path}?${params}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = data?.message || `Request failed (${response.status})`;
    if (response.status === 401 || response.status === 403) {
      throw new Error(`${message}. This operation needs an operator token (Operator access, top right).`);
    }
    throw new Error(message);
  }
  return data;
}

// ─── Web form → OSIA GenerateRequest ─────────────────────────────────────
const UI_CHARSETS = {
  'A-Z0-9': { charset: 'ALPHANUMERIC' },
  '0-9': { charset: 'NUMERIC' },
  safe: { charset: 'ALPHABETIC', excludeAmbiguous: true },
  hex: { charset: 'HEXADECIMAL' }
};
const UI_CHECKSUMS = { iso7064: 'ISO7064', iso7064mod97: 'ISO7064_MOD97_10', luhn: 'LUHN' };
const CHECK_GROUP = { ISO7064: '[0-9A-Z*]{1}', ISO7064_MOD97_10: '[0-9]{2}', LUHN: '[0-9]{1}' };
// Template letters map to administrative (non-personal) STRUCTURED attributes.
const TEMPLATE_GROUPS = {
  R: { name: 'regionCode', cls: '[0-9A-Z]' },
  Y: { name: 'registrationYear', cls: '[0-9]' },
  F: { name: 'officeCode', cls: '[0-9A-Z]' }
};

/** Convert a template such as RR-YYYY-FFF-NNNNN into an OSIA STRUCTURED pattern. */
function templateToStructured(template, values, checksum) {
  let pattern = '';
  let randoms = 0;
  const attributes = {};
  for (const [run] of template.matchAll(/([RYFN])\1*|[^RYFN]/g)) {
    const group = TEMPLATE_GROUPS[run[0]];
    if (run[0] === 'N') {
      pattern += `(?<random${++randoms}>[0-9]{${run.length}})`;
    } else if (group) {
      pattern += `(?<${group.name}>${group.cls}{${run.length}})`;
      attributes[group.name] = values[run[0]];
    } else {
      pattern += /[[\](){}*+?|.^$\\]/.test(run) ? `\\${run}` : run;
    }
  }
  if (checksum !== 'NONE') pattern += `-(?<checksum>${CHECK_GROUP[checksum]})`;
  return { pattern, attributes };
}

/** Map an OSIA GenerateResponse onto the shape the result panel renders. */
function fromGenerateResponse(r, uiMode) {
  return {
    value: r.uin,
    mode: uiMode,
    sector: r.sector,
    checksum: { used: Boolean(r.checksum) && r.checksum !== 'NONE', algorithm: r.checksum },
    hash_rmd160: r.integrityHash,
    provenance: r.entropy
      ? { hardware: r.entropy.hardware, source: r.entropy.source, fipsLevel: r.entropy.fipsLevel }
      : undefined
  };
}

/** Header control: enter or clear the operator bearer token for this tab. */
function OperatorAccess() {
  const [token, setToken] = useState(getOperatorToken());
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  useEffect(() => {
    const sync = () => setToken(getOperatorToken());
    window.addEventListener('osia-operator-token', sync);
    return () => window.removeEventListener('osia-operator-token', sync);
  }, []);
  if (token) {
    return (
      <button type="button" className="operator-access active" onClick={() => setOperatorToken('')}
        title="Operator token held for this browser tab only. Click to sign out.">
        Operator · sign out
      </button>
    );
  }
  if (!open) {
    return (
      <button type="button" className="operator-access" onClick={() => setOpen(true)}>
        Operator access
      </button>
    );
  }
  return (
    <form className="operator-access-form" onSubmit={(e) => {
      e.preventDefault();
      setOperatorToken(draft.trim());
      setDraft('');
      setOpen(false);
    }}>
      <input type="password" autoComplete="off" spellCheck="false" placeholder="Bearer token"
        aria-label="Operator bearer token" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
      <button type="submit" disabled={!draft.trim()}>Use</button>
      <button type="button" onClick={() => { setDraft(''); setOpen(false); }}>Cancel</button>
    </form>
  );
}
// Self-hosted: no third-party image origin in the CSP.
const OSIA_LOGO_URL = '/logos/osia.jpg';

// Tab component
function TabButton({ active, onClick, children }) {
  return (
    <button
      className={`tab-button ${active ? 'active' : ''}`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

// Pool Statistics Dashboard Component
function PoolDashboard() {
  const { t } = useI18n();
  const [scope, setScope] = useState('');
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Pre-generation state
  const [pregenCount, setPregenCount] = useState(100);
  const [pregenMode, setPregenMode] = useState('foundational');
  const [pregenScope, setPregenScope] = useState('foundational');
  const [pregenLength, setPregenLength] = useState(19);
  const [pregenResult, setPregenResult] = useState(null);
  const [pregenFormat, setPregenFormat] = useState('');
  const [availableFormats, setAvailableFormats] = useState([]);

  const fetchStats = async (scopeValue = scope) => {
    setLoading(true);
    setError(null);
    try {
      const data = await osiaRequest('GET', '/pool/stats', { query: { scope: scopeValue } });
      setStats({
        total: data.total,
        available: data.byStatus.AVAILABLE,
        preassigned: data.byStatus.PREASSIGNED,
        assigned: data.byStatus.ASSIGNED,
        retired: data.byStatus.RETIRED,
        revoked: data.byStatus.REVOKED
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Load stats and formats on mount
  useEffect(() => {
    // Fetch stats on initial load
    fetchStats('');

    // Load available formats
    const loadFormats = async () => {
      try {
        setAvailableFormats(await osiaRequest('GET', '/formats'));
      } catch (err) {
        console.error('Failed to load formats:', err);
      }
    };
    loadFormats();
  }, []);

  const preGenerateUins = async () => {
    setLoading(true);
    setError(null);
    setPregenResult(null);
    try {
      const requestBody = {
        count: parseInt(pregenCount),
        mode: pregenMode.toUpperCase(),
        scope: pregenScope,
        length: parseInt(pregenLength),
        excludeAmbiguous: true
      };

      // Add format association if selected
      if (pregenFormat) {
        requestBody.formatCode = pregenFormat;
      }

      const data = await osiaRequest('POST', '/uin/pre-generate', { body: requestBody });
      setPregenResult(data);
      fetchStats();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="tab-content pool-tab">
      {/* Statistics Section - Fixed */}
      <div className="pool-stats-fixed">
        <div className="section-card">
          <div className="section-header">
            <h2>Pool Statistics</h2>
            <p className="section-description">View UIN pool statistics by scope</p>
          </div>

        <div className="stats-controls">
          <div className="form-inline">
            <label>Scope</label>
            <select value={scope} onChange={(e) => setScope(e.target.value)} className="input-select">
              <option value="">All Scopes</option>
              <option value="foundational">Foundational</option>
              <option value="health">Health</option>
              <option value="tax">Tax</option>
              <option value="finance">Finance</option>
              <option value="education">Education</option>
            </select>
          </div>
          <button onClick={() => fetchStats(scope)} disabled={loading} className="btn-primary">
            {loading ? 'Loading...' : 'Refresh Statistics'}
          </button>
        </div>

        {stats && (
          <div className="stats-grid">
            <div className="stat-card stat-total">
              <div className="stat-icon">T</div>
              <div className="stat-info">
                <div className="stat-value">{stats.total?.toLocaleString() || 0}</div>
                <div className="stat-label">Total UINs</div>
              </div>
            </div>
            <div className="stat-card stat-available">
              <div className="stat-icon">A</div>
              <div className="stat-info">
                <div className="stat-value">{stats.available?.toLocaleString() || 0}</div>
                <div className="stat-label">Available</div>
              </div>
            </div>
            <div className="stat-card stat-preassigned">
              <div className="stat-icon">P</div>
              <div className="stat-info">
                <div className="stat-value">{stats.preassigned?.toLocaleString() || 0}</div>
                <div className="stat-label">Pre-assigned</div>
              </div>
            </div>
            <div className="stat-card stat-assigned">
              <div className="stat-icon">U</div>
              <div className="stat-info">
                <div className="stat-value">{stats.assigned?.toLocaleString() || 0}</div>
                <div className="stat-label">Assigned</div>
              </div>
            </div>
            <div className="stat-card stat-retired">
              <div className="stat-icon">R</div>
              <div className="stat-info">
                <div className="stat-value">{stats.retired?.toLocaleString() || 0}</div>
                <div className="stat-label">Retired</div>
              </div>
            </div>
            <div className="stat-card stat-revoked">
              <div className="stat-icon">X</div>
              <div className="stat-info">
                <div className="stat-value">{stats.revoked?.toLocaleString() || 0}</div>
                <div className="stat-label">Revoked</div>
              </div>
            </div>
          </div>
        )}

        {!stats && !loading && (
          <div className="empty-state">
            <p>Click "Refresh Statistics" to load pool data</p>
          </div>
        )}
        </div>
      </div>

      {/* Scrollable content area */}
      <div className="pool-content-scroll">
        {/* Pre-generation Section */}
        <div className="section-card">
        <div className="section-header">
          <h2>Pre-generate UINs</h2>
          <p className="section-description">Batch generate UINs to populate the pool</p>
        </div>

        <div className="form-grid">
          <div className="form-group">
            <label>Count</label>
            <input
              type="number"
              value={pregenCount}
              onChange={(e) => setPregenCount(e.target.value)}
              min="1"
              max="10000"
              className="input-text"
            />
            <small className="help-text">Number of UINs to generate (1-10,000)</small>
          </div>
          <div className="form-group">
            <label>Mode</label>
            <select value={pregenMode} onChange={(e) => setPregenMode(e.target.value)} className="input-select">
              <option value="foundational">Foundational</option>
              <option value="random">Random</option>
            </select>
          </div>
          <div className="form-group">
            <label>Scope</label>
            <select value={pregenScope} onChange={(e) => setPregenScope(e.target.value)} className="input-select">
              <option value="foundational">Foundational</option>
              <option value="health">Health</option>
              <option value="tax">Tax</option>
              <option value="finance">Finance</option>
              <option value="education">Education</option>
            </select>
          </div>
          <div className="form-group">
            <label>Length</label>
            <input
              type="number"
              value={pregenLength}
              onChange={(e) => setPregenLength(e.target.value)}
              min="8"
              max="32"
              className="input-text"
            />
            <small className="help-text">Characters (8-32)</small>
          </div>
          <div className="form-group">
            <label>{t('pool.pregen.displayFormat') || 'Display Format'}</label>
            <select
              value={pregenFormat}
              onChange={(e) => setPregenFormat(e.target.value)}
              className="input-select"
            >
              <option value="">{t('pool.pregen.noFormat') || 'No format (use default)'}</option>
              {availableFormats.map(fmt => (
                <option key={fmt.code} value={fmt.code}>
                  {fmt.name} ({fmt.code})
                </option>
              ))}
            </select>
            <small className="help-text">{t('pool.pregen.formatHelp') || 'Associates format for display when UINs are retrieved'}</small>
          </div>
        </div>

        <div className="form-actions">
          <button onClick={preGenerateUins} disabled={loading} className="btn-primary btn-large">
            {loading ? 'Generating...' : 'Generate UINs'}
          </button>
        </div>

        {pregenResult && (
          <div className="success-banner">
            <span className="success-icon">+</span>
            <div className="success-content">
              <strong>{pregenResult.generated?.toLocaleString()} UINs generated successfully</strong>
              {pregenFormat && <span className="format-note"> (Format applied: {pregenFormat})</span>}
              {pregenResult.entropy && (
                <span className="format-note"> · {pregenResult.entropy.hardware ? 'HSM TRNG' : 'CSPRNG'}: {pregenResult.entropy.source}</span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* UIN Lifecycle Operations */}
      <UinLifecycleOperations onStatusChange={fetchStats} />

      {error && (
        <div className="error-message">
          <span className="error-icon">!</span>
          {error}
        </div>
      )}
      </div>
    </div>
  );
}

// UIN Lifecycle Operations Component
function UinLifecycleOperations({ onStatusChange }) {
  const [activeOp, setActiveOp] = useState('fetch');
  const [uinInput, setUinInput] = useState('');
  const [entityId, setEntityId] = useState('');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [fetchedUin, setFetchedUin] = useState(null);
  const [copied, setCopied] = useState(false);

  const operations = [
    { id: 'fetch', label: 'Fetch', desc: 'Get 1 UIN from pool', method: 'GET', endpoint: '/pool/peek' },
    { id: 'preassign', label: 'Pre-assign', desc: 'Reserve the UIN', method: 'POST', endpoint: '/uin/claim' },
    { id: 'assign', label: 'Assign', desc: 'Assign to entity', method: 'POST', endpoint: '/uin/assign' },
    { id: 'release', label: 'Release', desc: 'Return to pool', method: 'POST', endpoint: '/uin/release' },
    { id: 'revoke', label: 'Revoke', desc: 'Revoke UIN', method: 'POST', endpoint: '/uin/status' },
    { id: 'retire', label: 'Retire', desc: 'Retire UIN', method: 'POST', endpoint: '/uin/status' },
  ];

  const copyUin = () => {
    if (fetchedUin?.uin) {
      navigator.clipboard.writeText(fetchedUin.uin);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const useUin = () => {
    if (fetchedUin?.uin) {
      setUinInput(fetchedUin.uin);
    }
  };

  const executeOperation = async () => {
    setLoading(true);
    setError(null);
    setResult(null);

    const op = operations.find(o => o.id === activeOp);

    try {
      if (activeOp === 'fetch') {
        // Peek at one AVAILABLE UIN without claiming it
        const records = await osiaRequest('GET', op.endpoint, { query: { status: 'AVAILABLE', limit: 1 } });
        if (records.length > 0) {
          setFetchedUin(records[0]);
          setResult({ message: 'UIN fetched from pool', uin: records[0].uin });
        } else {
          setError('No available UINs in pool');
        }
      } else {
        let body = {};

        if (activeOp === 'preassign') {
          body = { scope: 'foundational', claimedBy: 'web-ui' };
        } else if (activeOp === 'assign') {
          body = { uin: uinInput, entityId: entityId || `entity-${Date.now()}` };
        } else if (activeOp === 'release') {
          body = reason ? { uin: uinInput, reason } : { uin: uinInput };
        } else if (activeOp === 'revoke') {
          body = { uin: uinInput, status: 'REVOKED', reason: reason || 'Manual revocation via UI' };
        } else if (activeOp === 'retire') {
          body = { uin: uinInput, status: 'RETIRED', reason: reason || 'Manual retirement via UI' };
        }

        const record = await osiaRequest(op.method, op.endpoint, { body });
        setResult({ uin: record.uin, status: record.status, entityId: record.assignedToRef || undefined });
        setUinInput(record.uin);
        setFetchedUin(record);
        if (onStatusChange) onStatusChange();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="section-card">
      <div className="section-header">
        <h2>UIN Lifecycle Operations</h2>
        <p className="section-description">Test the complete UIN lifecycle: pre-assign → assign → revoke/retire</p>
      </div>

      {/* Operation Tabs */}
      <div className="operation-tabs">
        {operations.map(op => (
          <button
            key={op.id}
            className={`operation-tab ${activeOp === op.id ? 'active' : ''}`}
            onClick={() => { setActiveOp(op.id); setResult(null); setError(null); }}
          >
            <span className="op-label">{op.label}</span>
            <span className="op-desc">{op.desc}</span>
          </button>
        ))}
      </div>

      {/* Current UIN Display - Always visible when we have a UIN */}
      {fetchedUin && (
        <div className="current-uin-display">
          <div className="current-uin-header">
            <span className="current-uin-label">Current UIN</span>
            {fetchedUin.status && (
              <span className={`status-pill status-${fetchedUin.status?.toLowerCase()}`}>{fetchedUin.status}</span>
            )}
          </div>
          <div className="current-uin-value">
            <code className="uin-formatted">{fetchedUin.formattedUin || fetchedUin.uin}</code>
            <div className="current-uin-actions">
              <button onClick={copyUin} className="btn-copy" title="Copy raw UIN to clipboard">
                {copied ? 'Copied!' : 'Copy'}
              </button>
              <button onClick={useUin} className="btn-use-uin" title="Use in operations">
                Use
              </button>
            </div>
          </div>
          {fetchedUin.formattedUin && fetchedUin.formattedUin !== fetchedUin.uin && (
            <div className="current-uin-raw">
              <span className="raw-label">Raw:</span>
              <code className="uin-raw">{fetchedUin.uin}</code>
            </div>
          )}
          {fetchedUin.scope && (
            <div className="current-uin-meta">
              <span>Scope: {fetchedUin.scope}</span>
              {fetchedUin.entropy && (
                <span className={`provenance-tag ${fetchedUin.entropy.hardware ? 'hardware' : 'software'}`}>
                  {fetchedUin.entropy.hardware ? 'HSM TRNG' : 'CSPRNG'}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Operation Form */}
      <div className="operation-form">
        {activeOp === 'fetch' && (
          <div className="form-hint">
            <p>Fetch a single available UIN from the pool to view and copy. This does not claim or reserve the UIN.</p>
          </div>
        )}

        {activeOp === 'preassign' && (
          <div className="form-hint">
            <p>Pre-assign reserves an available UIN from the pool. The UIN changes from AVAILABLE to PREASSIGNED status.</p>
          </div>
        )}

        {(activeOp === 'assign' || activeOp === 'release' || activeOp === 'revoke' || activeOp === 'retire') && (
          <div className="form-group">
            <label>UIN</label>
            <input
              type="text"
              value={uinInput}
              onChange={(e) => setUinInput(e.target.value.toUpperCase())}
              placeholder="Enter UIN or click 'Use' above"
              className="input-text mono"
            />
            <small className="help-text">
              {activeOp === 'assign' ? 'Enter a PREASSIGNED UIN to assign to an entity' :
               activeOp === 'release' ? 'Enter a PREASSIGNED UIN to return to the pool' :
               activeOp === 'revoke' ? 'Enter an ASSIGNED UIN to revoke' :
               'Enter an ASSIGNED UIN to permanently retire'}
            </small>
          </div>
        )}

        {activeOp === 'assign' && (
          <div className="form-group">
            <label>Entity ID</label>
            <input
              type="text"
              value={entityId}
              onChange={(e) => setEntityId(e.target.value)}
              placeholder="Entity identifier (optional)"
              className="input-text"
            />
            <small className="help-text">External reference for this UIN assignment</small>
          </div>
        )}

        {(activeOp === 'release' || activeOp === 'revoke' || activeOp === 'retire') && (
          <div className="form-group">
            <label>Reason</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={activeOp === 'revoke' ? 'Reason for revocation' : activeOp === 'release' ? 'Reason for release' : 'Reason for retirement'}
              className="input-text"
            />
            <small className="help-text">Optional reason for audit trail</small>
          </div>
        )}

        <div className="form-actions">
          <button
            onClick={executeOperation}
            disabled={loading || ((activeOp !== 'preassign' && activeOp !== 'fetch') && !uinInput)}
            className={`btn-primary btn-large ${activeOp === 'revoke' ? 'btn-warning' : ''} ${activeOp === 'retire' ? 'btn-danger' : ''}`}
          >
            {loading ? 'Processing...' :
              activeOp === 'fetch' ? 'Fetch UIN' :
              activeOp === 'preassign' ? 'Pre-assign UIN' :
              `${operations.find(o => o.id === activeOp)?.label} UIN`}
          </button>
        </div>

        {/* Result Display */}
        {result && (
          <div className="operation-result success">
            <div className="result-header">
              <span className="result-icon">✓</span>
              <span className="result-title">Operation Successful</span>
            </div>
            <div className="result-body">
              {result.uin && (
                <div className="result-item">
                  <span className="result-label">UIN</span>
                  <code className="result-value">{result.uin}</code>
                </div>
              )}
              {result.status && (
                <div className="result-item">
                  <span className="result-label">New Status</span>
                  <span className={`status-pill status-${result.status}`}>{result.status}</span>
                </div>
              )}
              {result.entityId && (
                <div className="result-item">
                  <span className="result-label">Entity ID</span>
                  <span className="result-value">{result.entityId}</span>
                </div>
              )}
              {result.message && (
                <div className="result-item">
                  <span className="result-label">Message</span>
                  <span className="result-value">{result.message}</span>
                </div>
              )}
              {result.record?.meta?.provenance && (
                <div className="result-item">
                  <span className="result-label">Provenance</span>
                  <span className={`provenance-badge ${result.record.meta.provenance.hardware ? 'hardware' : 'software'}`}>
                    {result.record.meta.provenance.source}
                    {result.record.meta.provenance.fipsLevel > 0 && ` (FIPS Level ${result.record.meta.provenance.fipsLevel})`}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        {error && (
          <div className="operation-result error">
            <div className="result-header">
              <span className="result-icon">✕</span>
              <span className="result-title">Operation Failed</span>
            </div>
            <div className="result-body">
              <p>{error}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// Documentation Component
function Documentation() {
  const { t } = useI18n();
  const [activeSection, setActiveSection] = useState('overview');

  const sections = [
    { id: 'overview', labelKey: 'docs.sections.overview' },
    { id: 'architecture', labelKey: 'docs.sections.architecture' },
    { id: 'api', labelKey: 'docs.sections.api' },
    { id: 'formats', labelKey: 'docs.sections.formats' },
    { id: 'lifecycle', labelKey: 'docs.sections.lifecycle' },
    { id: 'security', labelKey: 'docs.sections.security' },
    { id: 'deployment', labelKey: 'docs.sections.deployment' },
  ];

  return (
    <div className="tab-content docs-tab">
      <div className="docs-layout">
        {/* Sidebar Navigation */}
        <nav className="docs-nav">
          <h3>{t('docs.title')}</h3>
          <ul>
            {sections.map(s => (
              <li key={s.id}>
                <button
                  className={activeSection === s.id ? 'active' : ''}
                  onClick={() => setActiveSection(s.id)}
                >
                  {t(s.labelKey)}
                </button>
              </li>
            ))}
          </ul>
          <div className="docs-meta">
            <small>{t('docs.version')} 2.0.0</small>
          </div>
        </nav>

        {/* Content Area */}
        <div className="docs-content">
          {activeSection === 'overview' && (
            <article className="doc-article">
              <h1>{t('docs.overview.title')}</h1>
              <p className="lead" dangerouslySetInnerHTML={{ __html: t('docs.overview.lead') }} />

              <h2>{t('docs.overview.features.title')}</h2>
              <ul className="feature-list">
                <li><strong>{t('docs.overview.features.osia')}</strong> - {t('docs.overview.features.osiaDesc')}</li>
                <li><strong>{t('docs.overview.features.modes')}</strong> - {t('docs.overview.features.modesDesc')}</li>
                <li><strong>{t('docs.overview.features.pool')}</strong> - {t('docs.overview.features.poolDesc')}</li>
                <li><strong>{t('docs.overview.features.crypto')}</strong> - {t('docs.overview.features.cryptoDesc')}</li>
                <li><strong>{t('docs.overview.features.hsm')}</strong> - {t('docs.overview.features.hsmDesc')}</li>
                <li><strong>{t('docs.overview.features.audit')}</strong> - {t('docs.overview.features.auditDesc')}</li>
                <li><strong>{t('docs.overview.features.sector')}</strong> - {t('docs.overview.features.sectorDesc')}</li>
                <li><strong>{t('docs.overview.features.formats')}</strong> - {t('docs.overview.features.formatsDesc')}</li>
                <li><strong>{t('docs.overview.features.provenance')}</strong> - {t('docs.overview.features.provenanceDesc')}</li>
              </ul>

              <h2>{t('docs.overview.sectors.title')}</h2>
              <div className="sector-grid">
                {['health', 'tax', 'finance', 'telco', 'statistics', 'education', 'social', 'government'].map(s => (
                  <span key={s} className="sector-badge">{t(`docs.overview.sectors.${s}`)}</span>
                ))}
              </div>

              <h2>{t('docs.overview.stack.title')}</h2>
              <table className="doc-table">
                <thead>
                  <tr><th>{t('docs.overview.stack.layer')}</th><th>{t('docs.overview.stack.technology')}</th></tr>
                </thead>
                <tbody>
                  <tr><td>{t('docs.overview.stack.runtime')}</td><td>Node.js 20+</td></tr>
                  <tr><td>{t('docs.overview.stack.server')}</td><td>Express.js 4.x</td></tr>
                  <tr><td>{t('docs.overview.stack.database')}</td><td>PostgreSQL 15+</td></tr>
                  <tr><td>{t('docs.overview.stack.queryBuilder')}</td><td>Knex.js 3.x</td></tr>
                  <tr><td>{t('docs.overview.stack.frontend')}</td><td>React 18 + Vite</td></tr>
                  <tr><td>{t('docs.overview.stack.processManager')}</td><td>PM2</td></tr>
                </tbody>
              </table>

              <h2>{t('docs.overview.quickStart.title')}</h2>
              <pre className="code-block">{`# ${t('docs.overview.quickStart.install')}
npm install

# ${t('docs.overview.quickStart.migrate')}
npm run migrate

# ${t('docs.overview.quickStart.start')}
npm start

# ${t('docs.overview.quickStart.pm2')}
pm2 start ecosystem.config.cjs`}</pre>
            </article>
          )}

          {activeSection === 'architecture' && (
            <article className="doc-article">
              <h1>{t('docs.architecture.title')}</h1>

              <h2>{t('docs.architecture.highLevel')}</h2>
              <MermaidDiagram
                title="System Architecture"
                chart={`graph TB
    subgraph "Client Layer"
        WEB[Web UI<br/>React + Vite]
        EXT[External Systems<br/>Civil Registry / CRVS]
    end

    subgraph "API Layer"
        API[Express.js Server<br/>REST API]
        AUTH[Auth Middleware<br/>OAuth 2.0 / JWT]
    end

    subgraph "Business Logic"
        GEN[UIN Generator<br/>CSPRNG + Checksum]
        POOL[Pool Service<br/>Lifecycle Management]
        SECTOR[Sector Token<br/>HMAC Derivation]
    end

    subgraph "Data Layer"
        DB[(PostgreSQL<br/>uin_pool + uin_audit)]
    end

    WEB --> API
    EXT --> API
    API --> AUTH
    AUTH --> GEN
    AUTH --> POOL
    AUTH --> SECTOR
    GEN --> DB
    POOL --> DB
    SECTOR --> GEN`}
              />

              <h2>{t('docs.architecture.component')}</h2>
              <MermaidDiagram
                title="Component Architecture"
                chart={`flowchart LR
    subgraph API["API Layer"]
        SERVER["server.mjs"]
    end

    subgraph Core["Core Services"]
        GEN["uinGenerator.mjs"]
        POOL["poolService.mjs"]
        SECTOR["sectorToken.mjs"]
    end

    subgraph Utils["Utilities"]
        CHECK["checksum.mjs"]
        HASH["hash.mjs"]
        CONFIG["config.mjs"]
    end

    subgraph Data["Data Layer"]
        DB["db.mjs"]
    end

    SERVER --> GEN
    SERVER --> POOL
    GEN --> CHECK
    GEN --> HASH
    GEN --> SECTOR
    POOL --> DB
    POOL --> GEN
    SECTOR --> HASH
    DB --> CONFIG`}
              />

              <h2>{t('docs.architecture.dbSchema')}</h2>
              <MermaidDiagram
                title="Entity Relationship Diagram"
                chart={`erDiagram
    uin_pool {
        varchar uin PK "Primary UIN"
        text mode "Generation mode"
        text scope "Sector scope"
        uin_status status "Lifecycle status"
        timestamptz iat "Issued at"
        timestamptz nbf "Not before"
        timestamptz exp "Expiry"
        char hash_rmd160 "RIPEMD-160 hash"
        text claimed_by "Claiming system"
        timestamptz claimed_at "Claim timestamp"
        text assigned_to_ref "External reference"
        timestamptz assigned_at "Assignment time"
        text transaction_id "OSIA transaction"
        jsonb attributes "Person attributes"
        jsonb meta "Additional metadata"
    }

    uin_audit {
        bigserial id PK "Audit record ID"
        varchar uin FK "UIN reference"
        text event_type "Event type"
        uin_status old_status "Previous status"
        uin_status new_status "New status"
        text actor_system "Actor system"
        text actor_ref "Actor reference"
        jsonb details "Event details"
        timestamptz created_at "Event timestamp"
    }

    uin_pool ||--o{ uin_audit : "has"`}
              />

              <h2>{t('docs.architecture.genModes')}</h2>
              <table className="doc-table">
                <thead>
                  <tr><th>{t('docs.architecture.mode')}</th><th>{t('docs.architecture.description')}</th><th>{t('docs.architecture.useCase')}</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <td><code>foundational</code></td>
                    <td>{t('docs.architecture.modes.foundationalDesc')}</td>
                    <td>{t('docs.architecture.modes.foundationalUse')}</td>
                  </tr>
                  <tr>
                    <td><code>random</code></td>
                    <td>{t('docs.architecture.modes.randomDesc')}</td>
                    <td>{t('docs.architecture.modes.randomUse')}</td>
                  </tr>
                  <tr>
                    <td><code>structured</code></td>
                    <td>{t('docs.architecture.modes.structuredDesc')}</td>
                    <td>{t('docs.architecture.modes.structuredUse')}</td>
                  </tr>
                  <tr>
                    <td><code>sector_token</code></td>
                    <td>{t('docs.architecture.modes.sectorDesc')}</td>
                    <td>{t('docs.architecture.modes.sectorUse')}</td>
                  </tr>
                </tbody>
              </table>
            </article>
          )}

          {activeSection === 'api' && (
            <article className="doc-article">
              <h1>{t('docs.api.title')}</h1>
              <p className="lead">
                OSIA UIN Interface 2.0.0. The OpenAPI specification is <code>api/uin.yaml</code>; the public base URL
                is <code>https://uin-generator.app/api</code>. Every operation requires the <code>transactionId</code> query
                parameter and a bearer token (JWT) with the operation's scope; errors are returned as <code>{`{ "code", "message" }`}</code>.
              </p>

              <h4>{t('docs.api.queryParams')}</h4>
              <table className="doc-table">
                <thead><tr><th>{t('docs.api.parameter')}</th><th>{t('docs.api.type')}</th><th>{t('docs.api.required')}</th><th>{t('docs.api.descriptionCol')}</th></tr></thead>
                <tbody>
                  <tr><td><code>transactionId</code></td><td>string (1-128)</td><td>{t('common.yes')}</td><td>{t('docs.api.transactionIdDesc')}</td></tr>
                </tbody>
              </table>

              <h4>{t('docs.api.errorResponse')}</h4>
              <pre className="code-block">{`HTTP/1.1 400 Bad Request
{
  "code": 400,
  "message": "transactionId query parameter is required"
}`}</pre>

              <h2>{t('docs.api.infoEndpoints')}</h2>
              <table className="doc-table">
                <thead><tr><th>Endpoint</th><th>Scope</th><th>{t('docs.api.descriptionCol')}</th></tr></thead>
                <tbody>
                  <tr><td><code>GET /v1/health</code></td><td><code>uin.metadata</code></td><td>{t('docs.api.endpoints.health')}</td></tr>
                  <tr><td><code>GET /v1/crypto/status</code></td><td><code>uin.metadata</code></td><td>{t('docs.api.endpoints.cryptoStatus')}</td></tr>
                  <tr><td><code>GET /v1/modes</code></td><td><code>uin.metadata</code></td><td>{t('docs.api.endpoints.modes')}</td></tr>
                  <tr><td><code>GET /v1/sectors</code></td><td><code>uin.metadata</code></td><td>{t('docs.api.endpoints.sectors')}</td></tr>
                </tbody>
              </table>

              <h2>{t('docs.api.statelessEndpoints')}</h2>

              <div className="endpoint-card primary">
                <div className="endpoint-header">
                  <span className="method post">POST</span>
                  <code>/v1/generate</code>
                </div>
                <p>{t('docs.api.endpoints.generate')}</p>
                <pre className="code-block">{`POST /v1/generate?transactionId=7f3c2a10-enrol-0001
Authorization: Bearer <JWT with scope uin.generate>

{
  "mode": "FOUNDATIONAL",
  "length": 19,
  "charset": "ALPHANUMERIC",
  "excludeAmbiguous": true,
  "checksum": "ISO7064_MOD37_2",
  "formatting": { "enabled": true, "separator": "-", "groupSize": 4 },
  "lifecycle": { "issuer": "https://registry.example.gov", "infiniteLifetime": true },
  "outputFormat": "JSON"
}

// 200
{
  "uin": "K7M2QX9P4RTA8WZC3HN",
  "formattedUin": "K7M2-QX9P-4RTA-8WZC-3HN",
  "mode": "FOUNDATIONAL",
  "checksum": "ISO7064_MOD37_2",
  "integrityHash": "<RIPEMD-160(SHA3-256(uin))>",
  "issuedAt": "2026-11-25T12:00:00.000Z",
  "issuer": "https://registry.example.gov",
  "expiresAt": null,
  "infiniteLifetime": true,
  "entropy": { "hardware": true, "source": "Utimaco CryptoServer Hardware TRNG (c3)", "fipsLevel": 3 }
}`}</pre>
                <p>
                  Modes: <code>FOUNDATIONAL</code>, <code>RANDOM</code>, <code>STRUCTURED</code> (pattern with non-personal
                  attributes such as <code>regionCode</code>), <code>SECTOR</code> (<code>sector</code> + <code>baseUIN</code>,
                  deterministic HMAC-SHA256). Checksums: <code>NONE</code>, <code>ISO7064_MOD37_2</code>,{' '}
                  <code>ISO7064_MOD97_10</code>, <code>LUHN</code>, <code>DAMM</code>. Output: <code>JSON</code>,{' '}
                  <code>JWT</code>, <code>JSON_LD</code>.
                </p>
              </div>

              <table className="doc-table">
                <thead><tr><th>Endpoint</th><th>Scope</th><th>{t('docs.api.descriptionCol')}</th></tr></thead>
                <tbody>
                  <tr><td><code>POST /v1/batch</code></td><td><code>uin.generate</code></td><td>{'{ "count": 1-1000, "options": GenerateRequest }'}</td></tr>
                  <tr><td><code>POST /v1/uin</code></td><td><code>uin.generate</code></td><td>{t('docs.api.osiaEndpointDesc')} Attributes are accepted for OSIA 1.2 compatibility but are not used, stored or logged.</td></tr>
                  <tr><td><code>POST /v1/validate</code></td><td><code>uin.use</code></td><td>Syntax, length, charset, checksum and optional registry status (<code>checkRegistry</code>)</td></tr>
                  <tr><td><code>GET /v1/uin/{'{uin}'}</code></td><td><code>uin.use</code></td><td>{t('docs.api.endpoints.uinLookup')}</td></tr>
                  <tr><td><code>GET /v1/uin/{'{uin}'}/audit</code></td><td><code>uin.use</code></td><td>{t('docs.api.endpoints.uinAudit')}</td></tr>
                </tbody>
              </table>

              <h2>{t('docs.api.poolEndpoints')}</h2>
              <table className="doc-table">
                <thead><tr><th>Endpoint</th><th>Transition</th><th>{t('docs.api.descriptionCol')}</th></tr></thead>
                <tbody>
                  <tr><td><code>GET /v1/pool/stats</code></td><td>-</td><td>{t('docs.api.endpoints.poolStats')}</td></tr>
                  <tr><td><code>GET /v1/pool/peek</code></td><td>-</td><td>{t('docs.api.endpoints.poolPeek')}</td></tr>
                  <tr><td><code>POST /v1/uin/pre-generate</code></td><td>→ AVAILABLE</td><td>{t('docs.api.endpoints.uinPregenerate')}</td></tr>
                  <tr><td><code>POST /v1/uin/claim</code></td><td>AVAILABLE → PREASSIGNED</td><td>{t('docs.api.endpoints.uinClaim')}</td></tr>
                  <tr><td><code>POST /v1/uin/assign</code></td><td>PREASSIGNED → ASSIGNED</td><td>{t('docs.api.endpoints.uinAssign')}</td></tr>
                  <tr><td><code>POST /v1/uin/release</code></td><td>PREASSIGNED → AVAILABLE</td><td>{t('docs.api.endpoints.uinRelease')}</td></tr>
                  <tr><td><code>POST /v1/uin/status</code></td><td>ASSIGNED → RETIRED | REVOKED</td><td>{t('docs.api.endpoints.uinStatus')}</td></tr>
                  <tr><td><code>POST /v1/uin/cleanup-preassigned</code></td><td>PREASSIGNED → AVAILABLE</td><td>{t('docs.api.endpoints.uinCleanup')}</td></tr>
                </tbody>
              </table>
              <p>All pool operations require the <code>uin.pool</code> scope.</p>
              <pre className="code-block">{`POST /v1/uin/claim?transactionId=birth-2026-000123
{ "scope": "foundational", "claimedBy": "civil-registry", "ttlSeconds": 900 }

// 200 UinRecord
{
  "uin": "K7M2QX9P4RTA8WZC3HN",
  "formattedUin": "K7M2Q.X9P4.RTA8.WZC3.HN",
  "status": "PREASSIGNED",
  "mode": "FOUNDATIONAL",
  "scope": "foundational",
  "formatCode": "OSIA_STANDARD",
  "claimedBy": "civil-registry",
  "assignedToRef": null,
  "reason": null,
  "createdAt": "2026-11-20T08:00:00.000Z",
  "updatedAt": "2026-11-25T12:00:00.000Z"
}

POST /v1/uin/assign?transactionId=birth-2026-000123
{ "uin": "K7M2QX9P4RTA8WZC3HN", "entityId": "PERSON-12345" }

POST /v1/uin/status?transactionId=death-2071-000456
{ "uin": "K7M2QX9P4RTA8WZC3HN", "status": "RETIRED", "reason": "Death registration" }`}</pre>
            </article>
          )}

          {activeSection === 'formats' && (
            <article className="doc-article">
              <h1>{t('docs.formats.title')}</h1>
              <p className="lead">{t('docs.formats.description')}</p>

              <h2>{t('docs.formats.howItWorks')}</h2>
              <p>{t('docs.formats.howItWorksDesc')}</p>

              <h3>{t('docs.formats.example')}</h3>
              <div className="format-example">
                <div className="format-row">
                  <span className="format-label">{t('docs.formats.exampleRaw')}:</span>
                  <code className="uin-raw">ABCDEFGHIJKLMNOPQRS</code>
                </div>
                <div className="format-row">
                  <span className="format-label">{t('docs.formats.exampleFormatted')}:</span>
                  <code className="uin-formatted">ABCDE.FGHI.JKLM.NOPQ.RS</code>
                </div>
              </div>

              <h2>{t('docs.formats.configTable')}</h2>
              <table className="doc-table">
                <thead>
                  <tr>
                    <th>{t('docs.formats.field')}</th>
                    <th>{t('docs.formats.fieldDesc')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td><code>code</code></td><td>{t('docs.formats.fields.formatCode')}</td></tr>
                  <tr><td><code>separator</code></td><td>{t('docs.formats.fields.separator')}</td></tr>
                  <tr><td><code>groupSize / segmentLengths</code></td><td>{t('docs.formats.fields.segmentLengths')}</td></tr>
                  <tr><td><code>prefix</code></td><td>{t('docs.formats.fields.prefix')}</td></tr>
                  <tr><td><code>suffix</code></td><td>{t('docs.formats.fields.suffix')}</td></tr>
                </tbody>
              </table>

              <h2>{t('docs.formats.defaultFormats')}</h2>
              <p>{t('docs.formats.defaultFormatsDesc')}</p>
              <ul>
                <li><strong>OSIA_STANDARD</strong> - {t('docs.formats.formatNames.osiaStandard')}</li>
                <li><strong>OSIA_COMPACT</strong> - {t('docs.formats.formatNames.osiaCompact')}</li>
                <li><strong>OSIA_DASHED</strong> - {t('docs.formats.formatNames.osiaDashed')}</li>
                <li><strong>OSIA_SPACED</strong> - {t('docs.formats.formatNames.osiaSpaced')}</li>
                <li><strong>HEALTH_ID</strong> - {t('docs.formats.formatNames.healthId')}</li>
                <li><strong>TAX_ID</strong> - {t('docs.formats.formatNames.taxId')}</li>
                <li><strong>SHORT_ID</strong> - {t('docs.formats.formatNames.shortId')}</li>
              </ul>

              <h2>{t('docs.formats.apiUsage')}</h2>

              <h3>{t('docs.formats.listFormats')}</h3>
              <pre className="code-block">{`GET /v1/formats?transactionId=...

// 200
[
  {
    "code": "OSIA_STANDARD",
    "name": "OSIA Standard Format",
    "separator": ".",
    "groupSize": 5,
    "segmentLengths": [5, 4, 4, 4, 2],
    "description": "Standard 19-character UIN with dot separators: XXXXX.XXXX.XXXX.XXXX.XX"
  }
]`}</pre>

              <h3>{t('docs.formats.previewFormat')}</h3>
              <pre className="code-block">{`POST /v1/generate?transactionId=...
{ "mode": "FOUNDATIONAL", "formatting": { "formatCode": "OSIA_STANDARD" } }

// 200 (excerpt)
{ "uin": "ABCDEFGHIJKLMNOPQRS", "formattedUin": "ABCDE.FGHI.JKLM.NOPQ.RS", ... }`}</pre>

              <h2>{t('docs.api.formatEndpoints')}</h2>
              <table className="doc-table">
                <thead>
                  <tr>
                    <th>Endpoint</th>
                    <th>{t('docs.api.descriptionCol')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td><code>GET /v1/formats</code></td><td>{t('docs.api.endpoints.formatsList')}</td></tr>
                  <tr><td><code>GET /v1/formats/{'{code}'}</code></td><td>{t('docs.api.endpoints.formatsGet')}</td></tr>
                  <tr><td><code>POST /v1/formats</code></td><td>{t('docs.api.endpoints.formatsCreate')} (201, scope <code>uin.formats</code>)</td></tr>
                  <tr><td><code>PUT /v1/formats/{'{code}'}</code></td><td>{t('docs.api.endpoints.formatsUpdate')} (scope <code>uin.formats</code>)</td></tr>
                  <tr><td><code>DELETE /v1/formats/{'{code}'}</code></td><td>{t('docs.api.endpoints.formatsDelete')} (204, scope <code>uin.formats</code>)</td></tr>
                </tbody>
              </table>
            </article>
          )}

          {activeSection === 'lifecycle' && (
            <article className="doc-article">
              <h1>{t('docs.lifecycle.title')}</h1>

              <h2>{t('docs.lifecycle.stateMachine')}</h2>
              <MermaidDiagram
                title="UIN State Transitions"
                chart={`stateDiagram-v2
    [*] --> AVAILABLE: Pre-generate

    AVAILABLE --> PREASSIGNED: Claim
    PREASSIGNED --> AVAILABLE: Release
    PREASSIGNED --> ASSIGNED: Assign

    ASSIGNED --> RETIRED: Retire
    ASSIGNED --> REVOKED: Revoke

    RETIRED --> [*]
    REVOKED --> [*]

    note right of AVAILABLE: Pool of ready UINs
    note right of PREASSIGNED: Reserved, not yet bound
    note right of ASSIGNED: Bound to person/entity
    note right of RETIRED: End of life (death, etc.)
    note right of REVOKED: Fraud/abuse`}
              />

              <h2>{t('docs.lifecycle.states.title')}</h2>
              <table className="doc-table">
                <thead>
                  <tr><th>{t('docs.lifecycle.states.status')}</th><th>{t('docs.lifecycle.states.description')}</th><th>{t('docs.lifecycle.states.transitions')}</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <td><span className="status-badge available">AVAILABLE</span></td>
                    <td>{t('docs.lifecycle.states.available')}</td>
                    <td>→ PREASSIGNED</td>
                  </tr>
                  <tr>
                    <td><span className="status-badge preassigned">PREASSIGNED</span></td>
                    <td>{t('docs.lifecycle.states.preassigned')}</td>
                    <td>→ ASSIGNED, → AVAILABLE</td>
                  </tr>
                  <tr>
                    <td><span className="status-badge assigned">ASSIGNED</span></td>
                    <td>{t('docs.lifecycle.states.assigned')}</td>
                    <td>→ RETIRED, → REVOKED</td>
                  </tr>
                  <tr>
                    <td><span className="status-badge retired">RETIRED</span></td>
                    <td>{t('docs.lifecycle.states.retired')}</td>
                    <td>{t('docs.lifecycle.states.terminal')}</td>
                  </tr>
                  <tr>
                    <td><span className="status-badge revoked">REVOKED</span></td>
                    <td>{t('docs.lifecycle.states.revoked')}</td>
                    <td>{t('docs.lifecycle.states.terminal')}</td>
                  </tr>
                </tbody>
              </table>

              <h2>{t('docs.lifecycle.workflow.title')}</h2>
              <MermaidDiagram
                title="Civil Registration Sequence"
                chart={`sequenceDiagram
    participant CR as Civil Registry
    participant API as OSIA UIN API
    participant DB as PostgreSQL

    Note over CR,DB: Birth Registration Flow

    CR->>API: POST /v1/uin/claim?transactionId=T1 {scope: foundational}
    API->>DB: SELECT ... FOR UPDATE SKIP LOCKED
    DB-->>API: UIN row (status: AVAILABLE)
    API->>DB: UPDATE status = PREASSIGNED
    API->>DB: INSERT audit (CLAIMED, T1)
    API-->>CR: UinRecord {uin: ABC123, status: PREASSIGNED}

    Note over CR: Registry enrolment (outside the UIN Generator)

    CR->>API: POST /v1/uin/assign?transactionId=T1 {uin, entityId}
    API->>DB: UPDATE status = ASSIGNED
    API->>DB: INSERT audit (ASSIGNED, T1)
    API-->>CR: UinRecord {status: ASSIGNED}

    Note over CR,DB: Death Registration Flow

    CR->>API: POST /v1/uin/status?transactionId=T2 {uin, status: RETIRED}
    API->>DB: UPDATE status = RETIRED
    API->>DB: INSERT audit (RETIRED, T2)
    API-->>CR: UinRecord {status: RETIRED}`}
              />

              <h2>{t('docs.lifecycle.workflow.sectorTitle')}</h2>
              <MermaidDiagram
                title="Sector Token Derivation"
                chart={`sequenceDiagram
    participant HS as Health System
    participant API as OSIA UIN API
    participant HMAC as HMAC-SHA256

    Note over HS,HMAC: Derive Health Sector Token

    HS->>API: POST /v1/generate {mode: SECTOR, sector: health, baseUIN}
    API->>API: Canonicalise baseUIN
    API->>HMAC: HMAC(K_health, NUL-joined: osia-uin-sector-token/v1, health, UIN, counter)
    HMAC-->>API: Derived token bytes
    API->>API: Rejection-sample onto charset, append check character(s)
    API-->>HS: {uin: <health token>, sector: health}

    Note over HS,HMAC: Deterministic per (UIN, sector). Not linkable across sectors without the sector keys`}
              />
            </article>
          )}

          {activeSection === 'security' && (
            <article className="doc-article">
              <h1>{t('docs.security.title')}</h1>

              <h2>{t('docs.security.crypto.title')}</h2>
              <table className="doc-table">
                <thead>
                  <tr><th>{t('docs.security.crypto.component')}</th><th>{t('docs.security.crypto.algorithm')}</th><th>{t('docs.security.crypto.purpose')}</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{t('docs.security.crypto.randomPrimary')}</td>
                    <td>HSM Hardware TRNG</td>
                    <td>{t('docs.security.crypto.randomPrimaryPurpose')}</td>
                  </tr>
                  <tr>
                    <td>{t('docs.security.crypto.randomFallback')}</td>
                    <td>Node.js <code>crypto.randomBytes</code></td>
                    <td>{t('docs.security.crypto.randomFallbackPurpose')}</td>
                  </tr>
                  <tr>
                    <td>{t('docs.security.crypto.integrity')}</td>
                    <td>RIPEMD-160(SHA3-256(UIN+salt))</td>
                    <td>{t('docs.security.crypto.integrityPurpose')}</td>
                  </tr>
                  <tr>
                    <td>{t('docs.security.crypto.sectorDerivation')}</td>
                    <td>HMAC-SHA256</td>
                    <td>{t('docs.security.crypto.sectorDerivationPurpose')}</td>
                  </tr>
                  <tr>
                    <td>{t('docs.security.crypto.checksum')}</td>
                    <td>ISO 7064 MOD 37-2, MOD 97-10</td>
                    <td>{t('docs.security.crypto.checksumPurpose')}</td>
                  </tr>
                </tbody>
              </table>

              <h2>{t('docs.security.provenance.title')}</h2>
              <p>{t('docs.security.provenance.description')}</p>
              <pre className="code-block">{`{
  "provenance": {
    "source": "HSM Hardware TRNG" | "Node.js CSPRNG",
    "hardware": true | false,
    "fipsLevel": 0 | 2 | 3,
    "provider": "utimaco" | "yubihsm" | "thales" | "software"
  }
}`}</pre>
              <p>{t('docs.security.provenance.priority')}</p>

              <h2>{t('docs.security.sectorSecurity.title')}</h2>
              <MermaidDiagram
                title="HMAC Token Derivation Flow"
                chart={`flowchart LR
    subgraph IN["Inputs"]
        UIN["Base UIN<br/>(canonicalised)"]
        SECTOR["Sector code"]
        KEY["Per-sector key<br/>K_sector"]
        CTR["Block counter<br/>i = 0, 1, ..."]
    end

    subgraph P["Deterministic derivation"]
        MSG["Domain-separated message, NUL-separated<br/>osia-uin-sector-token/v1, sector, UIN, i"]
        HMAC["HMAC-SHA256<br/>(K_sector, message)"]
        RS["Rejection sampling<br/>onto the charset"]
        CHK["Append check<br/>character(s)"]
    end

    subgraph OUT["Output"]
        TOKEN["Sector token<br/>same UIN + sector = same token"]
    end

    UIN --> MSG
    SECTOR --> MSG
    CTR --> MSG
    MSG --> HMAC
    KEY --> HMAC
    HMAC --> RS
    RS --> CHK
    CHK --> TOKEN

    style KEY fill:#b91c1c,stroke:#7f1d1d,color:#ffffff
    style TOKEN fill:#15803d,stroke:#14532d,color:#ffffff`}
              />

              <h2>{t('docs.security.bestPractices.title')}</h2>
              <ul className="feature-list">
                <li><strong>{t('docs.security.bestPractices.sectorSecrets')}</strong> - {t('docs.security.bestPractices.sectorSecretsDesc')}</li>
                <li><strong>{t('docs.security.bestPractices.dbSecurity')}</strong> - {t('docs.security.bestPractices.dbSecurityDesc')}</li>
                <li><strong>{t('docs.security.bestPractices.noPii')}</strong> - {t('docs.security.bestPractices.noPiiDesc')}</li>
                <li><strong>{t('docs.security.bestPractices.constantTime')}</strong> - {t('docs.security.bestPractices.constantTimeDesc')}</li>
                <li><strong>{t('docs.security.bestPractices.auditImmutable')}</strong> - {t('docs.security.bestPractices.auditImmutableDesc')}</li>
                <li><strong>{t('docs.security.bestPractices.tls')}</strong> - {t('docs.security.bestPractices.tlsDesc')}</li>
              </ul>

              <h2>{t('docs.security.auth.title')}</h2>
              <pre className="code-block">{`# OAuth 2.0 Bearer Token
Authorization: Bearer <access_token>

# Required scope for UIN generation
Scope: uin.generate

# JWT Claims verification
{
  "iss": "identity-provider",
  "aud": "osia-uin-api",
  "scope": "uin.generate",
  "exp": 1735500000
}`}</pre>
            </article>
          )}

          {activeSection === 'deployment' && (
            <article className="doc-article">
              <h1>{t('docs.deployment.title')}</h1>

              <h2>{t('docs.deployment.envVars')}</h2>
              <pre className="code-block">{`# Server Configuration
PORT=19020
HOST=0.0.0.0
NODE_ENV=production

# Database (PostgreSQL)
OSIA_DB_HOST=localhost
OSIA_DB_PORT=5432
OSIA_DB_USER=osia_user
OSIA_DB_PASSWORD=secure_password
OSIA_DB_NAME=osia_prod

# UIN Defaults
UIN_DEFAULT_LENGTH=19
UIN_DEFAULT_CHARSET=A-Z0-9
UIN_DEFAULT_MODE=foundational
UIN_CHECKSUM_ALGORITHM=iso7064

# Sector Secrets (CHANGE IN PRODUCTION!)
SECTOR_SECRET_HEALTH=<32+ byte secret>
SECTOR_SECRET_TAX=<32+ byte secret>
SECTOR_SECRET_FINANCE=<32+ byte secret>
# ... other sectors

# CORS
UIN_ENABLE_CORS=true
UIN_CORS_ORIGIN=https://your-domain.gov`}</pre>

              <h2>{t('docs.deployment.pm2')}</h2>
              <pre className="code-block">{`# Start all services
pm2 start ecosystem.config.cjs

# Start API only
pm2 start ecosystem.config.cjs --only osia-uin-api-dev

# View logs
pm2 logs osia-uin-api-dev

# Monitor
pm2 monit

# Save process list
pm2 save

# Setup startup script
pm2 startup`}</pre>

              <h2>{t('docs.deployment.docker')}</h2>
              <pre className="code-block">{`# PostgreSQL
docker run -d \\
  --name osia-postgres \\
  -e POSTGRES_DB=osia_prod \\
  -e POSTGRES_USER=osia_user \\
  -e POSTGRES_PASSWORD=secure_password \\
  -p 5432:5432 \\
  -v osia_data:/var/lib/postgresql/data \\
  postgres:15

# Run migrations
npm run migrate

# Start API server
npm start`}</pre>

              <h2>{t('docs.deployment.architecture')}</h2>
              <MermaidDiagram
                title="Production Deployment"
                chart={`graph TB
    subgraph "Load Balancer"
        LB[nginx / HAProxy]
    end

    subgraph "Application Tier"
        API1[OSIA API Node 1]
        API2[OSIA API Node 2]
        API3[OSIA API Node 3]
    end

    subgraph "Database Tier"
        PG_PRIMARY[(PostgreSQL Primary)]
        PG_REPLICA[(PostgreSQL Replica)]
    end

    subgraph "Monitoring"
        PM2[PM2 Monitor]
        LOGS[Centralized Logs]
    end

    LB --> API1
    LB --> API2
    LB --> API3

    API1 --> PG_PRIMARY
    API2 --> PG_PRIMARY
    API3 --> PG_PRIMARY

    PG_PRIMARY --> PG_REPLICA

    API1 --> PM2
    API2 --> PM2
    API3 --> PM2

    API1 --> LOGS
    API2 --> LOGS
    API3 --> LOGS`}
              />

              <h2>{t('docs.deployment.healthCheck')}</h2>
              <pre className="code-block">{`# API Health endpoint
GET /health

# Response
{
  "status": "healthy",
  "service": "osia-uin-generator",
  "version": "2.0.0",
  "database": "connected",
  "config": { "mode": "foundational", "length": 19 }
}`}</pre>
            </article>
          )}
        </div>
      </div>
    </div>
  );
}

// Security/Crypto Status Component
function SecurityStatus() {
  const { t } = useI18n();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const fetchStatus = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await osiaRequest('GET', '/crypto/status');
      setStatus({ ...data, hsm: { ...data.hsm, initialized: data.hsm?.enabled } });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
  }, []);

  return (
    <div className="tab-content">
      <div className="section-card">
        <div className="section-header">
          <h2>{t('security.title')}</h2>
          <button onClick={fetchStatus} disabled={loading} className="btn-secondary">
            {loading ? t('common.loading') : t('security.refresh')}
          </button>
        </div>

        {error && (
          <div className="error-message">
            <span className="error-icon">!</span>
            {error}
          </div>
        )}

        {status && (
          <div className="security-grid">
            {/* HSM Status Card */}
            <div className={`security-card ${status.hsm?.enabled ? 'enabled' : 'disabled'}`}>
              <div className="security-card-header">
                <div className="header-with-logo">
                  {status.hsm?.provider && (
                    <img
                      src={`/logos/${status.hsm?.provider === 'yubihsm' ? 'yubico' : status.hsm?.provider}.png`}
                      alt="HSM"
                      className="card-logo"
                      onError={(e) => { e.target.style.display = 'none'; }}
                    />
                  )}
                  <h3>{status.hsm?.providerName || 'HSM'}</h3>
                </div>
                <span className={`status-indicator ${status.hsm?.enabled ? 'active' : 'inactive'}`}>
                  {status.hsm?.enabled ? t('security.enabled') : t('security.disabled')}
                </span>
              </div>
              <div className="security-card-body">
                <div className="security-detail">
                  <span className="label">{t('security.mode')}</span>
                  <span className="value">{status.hsm?.mode || t('common.na')}</span>
                </div>
                <div className="security-detail">
                  <span className="label">{t('security.provider')}</span>
                  <span className="value">{status.hsm?.providerName || status.hsm?.provider || t('common.na')}</span>
                </div>
                <div className="security-detail">
                  <span className="label">{t('security.initialized')}</span>
                  <span className={`value ${status.hsm?.initialized ? 'yes' : 'no'}`}>
                    {status.hsm?.initialized ? t('common.yes') : t('common.no')}
                  </span>
                </div>
                {status.hsm?.slot !== undefined && (
                  <div className="security-detail">
                    <span className="label">{t('security.slot')}</span>
                    <span className="value">{status.hsm?.slot}</span>
                  </div>
                )}
                {status.hsm?.keyLabel && (
                  <div className="security-detail">
                    <span className="label">{t('security.keyLabel')}</span>
                    <span className="value mono">{status.hsm?.keyLabel}</span>
                  </div>
                )}
              </div>
              <div className="security-card-footer">
                {status.hsm?.mode === 'hardware' ? (
                  <span className="security-badge hardware">{t('security.hardwareCrypto')}</span>
                ) : (
                  <span className="security-badge software">{t('security.softwareFallback')}</span>
                )}
              </div>
            </div>

            {/* Vault Status Card */}
            <div className={`security-card ${status.vault?.enabled ? 'enabled' : 'disabled'}`}>
              <div className="security-card-header">
                <div className="header-with-logo">
                  <img src="/logos/vault.png" alt="Vault" className="card-logo" onError={(e) => { e.target.style.display = 'none'; }} />
                  <h3>HashiCorp Vault</h3>
                </div>
                <span className={`status-indicator ${status.vault?.enabled ? 'active' : 'inactive'}`}>
                  {status.vault?.enabled ? t('security.enabled') : t('security.disabled')}
                </span>
              </div>
              <div className="security-card-body">
                <div className="security-detail">
                  <span className="label">{t('security.authenticated')}</span>
                  <span className={`value ${status.vault?.authenticated ? 'yes' : 'no'}`}>
                    {status.vault?.authenticated ? t('common.yes') : t('common.no')}
                  </span>
                </div>
                {status.vault?.address && (
                  <div className="security-detail">
                    <span className="label">{t('security.address')}</span>
                    <span className="value mono">{status.vault?.address}</span>
                  </div>
                )}
              </div>
              <div className="security-card-footer">
                {status.vault?.authenticated ? (
                  <span className="security-badge connected">{t('security.connected')}</span>
                ) : status.vault?.enabled ? (
                  <span className="security-badge warning">{t('security.notAuthenticated')}</span>
                ) : (
                  <span className="security-badge disabled">{t('security.disabled')}</span>
                )}
              </div>
            </div>

            {/* Secrets Status Card */}
            <div className={`security-card ${status.secretsLoaded > 0 ? 'enabled' : 'disabled'}`}>
              <div className="security-card-header">
                <h3>{t('security.sectorSecrets')}</h3>
                <span className={`status-indicator ${status.secretsLoaded > 0 ? 'active' : 'inactive'}`}>
                  {status.secretsLoaded > 0 ? t('security.loaded') : t('security.notLoaded')}
                </span>
              </div>
              <div className="security-card-body">
                <div className="security-detail">
                  <span className="label">{t('security.secretsCount')}</span>
                  <span className="value">{status.secretsLoaded || 0}</span>
                </div>
                <div className="security-detail">
                  <span className="label">{t('security.source')}</span>
                  <span className="value">
                    {status.vault?.authenticated ? 'Vault' : t('security.environment')}
                  </span>
                </div>
              </div>
              <div className="security-card-footer">
                {status.secretsLoaded >= 8 ? (
                  <span className="security-badge success">{t('security.allConfigured')}</span>
                ) : status.secretsLoaded > 0 ? (
                  <span className="security-badge warning">{t('security.partialConfig')}</span>
                ) : (
                  <span className="security-badge error">{t('security.noSecrets')}</span>
                )}
              </div>
            </div>
          </div>
        )}

        {!status && !loading && !error && (
          <div className="empty-state">
            <p>{t('security.clickRefresh')}</p>
          </div>
        )}
      </div>

      {/* HSM Providers Info */}
      <div className="section-card">
        <div className="section-header">
          <h2>{t('security.hsmProviders')}</h2>
        </div>
        <p className="section-description">
          {t('security.hsmProvidersDesc')}
        </p>
        <div className="providers-grid">
          {[
            { name: 'Utimaco', desc: 'CryptoServer/SecurityServer - Priority 1', priority: 1, fips: 3, trng: true, logo: '/logos/utimaco.png' },
            { name: 'Thales Luna', desc: 'Enterprise network HSM - Priority 2', priority: 2, fips: 3, trng: true, logo: '/logos/thales.png' },
            { name: 'SafeNet', desc: 'ProtectServer HSM - Priority 3', priority: 3, fips: 3, trng: true, logo: '/logos/safenet.png' },
            { name: 'Entrust nShield', desc: 'nShield HSM - Priority 4', priority: 4, fips: 3, trng: true, logo: '/logos/entrust.png' },
            { name: 'AWS CloudHSM', desc: 'AWS managed HSM - Priority 5', priority: 5, fips: 3, trng: true, logo: '/logos/aws.png' },
            { name: 'Azure Dedicated HSM', desc: 'Azure HSM (Thales-based) - Priority 6', priority: 6, fips: 3, trng: true, logo: '/logos/azure.png' },
            { name: 'YubiHSM 2', desc: 'Compact USB HSM - Priority 7', priority: 7, fips: 2, trng: true, logo: '/logos/yubikey.png' },
            { name: 'SoftHSM', desc: 'Development only - NO TRNG', priority: 8, fips: 0, trng: false, logo: '/logos/softhsm.png' },
          ].map(p => (
            <div key={p.name} className={`provider-card ${p.trng ? 'has-trng' : 'no-trng'}`}>
              <div className="provider-logo">
                <img
                  src={p.logo}
                  alt={`${p.name} logo`}
                  onError={(e) => { e.target.src = '/logos/default-hsm.svg'; }}
                />
              </div>
              <div className="provider-info">
                <h4>{p.name}</h4>
                <p>{p.desc}</p>
                <div className="provider-badges">
                  {p.trng ? (
                    <span className="badge badge-trng">Hardware TRNG</span>
                  ) : (
                    <span className="badge badge-no-trng">Software PRNG</span>
                  )}
                  {p.fips > 0 && (
                    <span className="badge badge-fips">FIPS Level {p.fips}</span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* TRNG Priority Explanation */}
      <div className="section-card">
        <div className="section-header">
          <h2>Random Number Generation</h2>
        </div>
        <div className="trng-explanation">
          <div className="priority-list">
            <div className="priority-item primary">
              <span className="priority-num">1</span>
              <div className="priority-content">
                <strong>HSM Hardware TRNG</strong>
                <p>FIPS 140-2 Level 3 certified entropy from physical random sources</p>
              </div>
            </div>
            <div className="priority-item fallback">
              <span className="priority-num">2</span>
              <div className="priority-content">
                <strong>Node.js CSPRNG</strong>
                <p>Software-based fallback (crypto.randomBytes)</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Configuration Guide */}
      <div className="section-card">
        <div className="section-header">
          <h2>Configuration</h2>
        </div>
        <div className="config-guide">
          <h4>Environment Variables</h4>
          <pre className="code-block">{`# HashiCorp Vault
VAULT_ENABLED=true
VAULT_ADDR=http://127.0.0.1:8200
VAULT_TOKEN=<token>
# Or use AppRole (recommended for production)
VAULT_ROLE_ID=<role_id>
VAULT_SECRET_ID=<secret_id>

# HSM Configuration
HSM_ENABLED=true
# Auto-detect in priority order (recommended)
HSM_PROVIDER=auto
# Or specify: utimaco|thales|safenet|ncipher|aws-cloudhsm|azure-hsm|yubihsm|softhsm
HSM_LIBRARY=/path/to/pkcs11/library.so
HSM_SLOT=0
HSM_PIN=<pin>
HSM_KEY_LABEL=osia-sector-key`}</pre>
        </div>
      </div>
    </div>
  );
}

// UIN Lookup Component
function UinLookup() {
  const [uin, setUin] = useState('');
  const [uinData, setUinData] = useState(null);
  const [auditData, setAuditData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const lookupUin = async () => {
    if (!uin.trim()) {
      setError('Please enter a UIN');
      return;
    }

    setLoading(true);
    setError(null);
    setUinData(null);
    setAuditData(null);

    try {
      const id = encodeURIComponent(uin);
      const record = await osiaRequest('GET', `/uin/${id}`);
      setUinData({
        uin: record.uin,
        status: record.status,
        mode: record.mode,
        scope: record.scope,
        iat: record.createdAt,
        claimed_by: record.claimedBy,
        assigned_to_ref: record.assignedToRef
      });
      const events = await osiaRequest('GET', `/uin/${id}/audit`);
      setAuditData((events || []).map((e) => ({
        id: e.id,
        event_type: e.eventType,
        old_status: e.previousStatus,
        new_status: e.newStatus,
        actor_ref: e.actor,
        created_at: e.timestamp
      })));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const getStatusColor = (status) => {
    const colors = {
      available: 'status-available',
      preassigned: 'status-preassigned',
      assigned: 'status-assigned',
      retired: 'status-retired',
      revoked: 'status-revoked'
    };
    return colors[status?.toLowerCase()] || '';
  };

  return (
    <div className="tab-content">
      <div className="section-card">
        <div className="section-header">
          <h2>Search UIN</h2>
          <p className="section-description">Enter a UIN to retrieve its details and audit history</p>
        </div>

        <div className="search-bar">
          <div className="search-input-wrapper">
            <input
              type="text"
              value={uin}
              onChange={(e) => setUin(e.target.value.toUpperCase())}
              onKeyPress={(e) => e.key === 'Enter' && lookupUin()}
              placeholder="Enter UIN (e.g., ABCD1234EFGH5678)"
              className="search-input"
              spellCheck="false"
            />
            <button onClick={lookupUin} disabled={loading} className="search-btn">
              {loading ? 'Searching...' : 'Search'}
            </button>
          </div>
        </div>

        {error && (
          <div className="error-message">
            <span className="error-icon">!</span>
            {error}
          </div>
        )}
      </div>

      {uinData && (
        <div className="section-card">
          <div className="section-header">
            <h2>UIN Details</h2>
            <span className={`status-pill ${getStatusColor(uinData.status)}`}>
              {uinData.status}
            </span>
          </div>

          <div className="uin-display-card">
            <div className="uin-display-value">{uinData.uin}</div>
            <div className="uin-display-hash">
              <span className="hash-label">RMD-160:</span>
              <code>{uinData.hash_rmd160}</code>
            </div>
          </div>

          <div className="details-grid">
            <div className="detail-item">
              <span className="detail-label">Mode</span>
              <span className="detail-value">{uinData.mode}</span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Scope</span>
              <span className="detail-value">{uinData.scope}</span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Issued At</span>
              <span className="detail-value">{new Date(uinData.iat).toLocaleString()}</span>
            </div>
            {uinData.claimed_by && (
              <div className="detail-item">
                <span className="detail-label">Claimed By</span>
                <span className="detail-value">{uinData.claimed_by}</span>
              </div>
            )}
            {uinData.claimed_at && (
              <div className="detail-item">
                <span className="detail-label">Claimed At</span>
                <span className="detail-value">{new Date(uinData.claimed_at).toLocaleString()}</span>
              </div>
            )}
            {uinData.assigned_to_ref && (
              <div className="detail-item">
                <span className="detail-label">Assigned To</span>
                <span className="detail-value">{uinData.assigned_to_ref}</span>
              </div>
            )}
            {uinData.assigned_at && (
              <div className="detail-item">
                <span className="detail-label">Assigned At</span>
                <span className="detail-value">{new Date(uinData.assigned_at).toLocaleString()}</span>
              </div>
            )}
            {uinData.transaction_id && (
              <div className="detail-item full-width">
                <span className="detail-label">Transaction ID</span>
                <span className="detail-value mono">{uinData.transaction_id}</span>
              </div>
            )}
          </div>

        </div>
      )}

      {auditData && auditData.length > 0 && (
        <div className="section-card">
          <div className="section-header">
            <h2>Audit Trail</h2>
            <span className="event-count">{auditData.length} events</span>
          </div>

          <div className="timeline">
            {auditData.map((event, index) => (
              <div key={event.id} className="timeline-item">
                <div className="timeline-marker"></div>
                <div className="timeline-content">
                  <div className="timeline-header">
                    <span className="event-type">{event.event_type.replace(/_/g, ' ')}</span>
                    <span className="event-time">{new Date(event.created_at).toLocaleString()}</span>
                  </div>
                  <div className="timeline-details">
                    {event.old_status && event.new_status && (
                      <div className="status-change">
                        <span className={`status-mini ${getStatusColor(event.old_status)}`}>{event.old_status}</span>
                        <span className="arrow">→</span>
                        <span className={`status-mini ${getStatusColor(event.new_status)}`}>{event.new_status}</span>
                      </div>
                    )}
                    {(event.actor_system || event.actor_ref) && (
                      <div className="actor-info">
                        {event.actor_system && <span>System: {event.actor_system}</span>}
                        {event.actor_ref && <span>Ref: {event.actor_ref}</span>}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Base64URL encode for JWT
function base64UrlEncode(str) {
  const base64 = btoa(unescape(encodeURIComponent(str)));
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Format UIN with separator
function formatUinWithSeparator(uin, pattern, separator) {
  if (!uin || !pattern || !separator) return uin;
  const segments = pattern.split('-').map(Number).filter(n => !isNaN(n) && n > 0);
  if (segments.length === 0) return uin;

  let result = [];
  let pos = 0;
  for (const len of segments) {
    if (pos >= uin.length) break;
    result.push(uin.substring(pos, pos + len));
    pos += len;
  }
  if (pos < uin.length) {
    result.push(uin.substring(pos));
  }
  return result.join(separator);
}

// Generate JWT from payload
function generateJwt(payload) {
  const header = { alg: 'none', typ: 'JWT' };
  const headerB64 = base64UrlEncode(JSON.stringify(header));
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  return `${headerB64}.${payloadB64}.`;
}

// Generate JSON-LD from payload
function generateJsonLd(payload, provenance) {
  return {
    "@context": {
      "@vocab": "https://schema.org/",
      "osia": "https://osia.readthedocs.io/en/latest/",
      "uin": "osia:uniqueIdentificationNumber",
      "iss": "osia:issuer",
      "iat": "osia:issuedAt",
      "exp": "osia:expiresAt",
      "provenance": "osia:provenance"
    },
    "@type": "osia:UniqueIdentificationNumber",
    "@id": `urn:osia:uin:${payload.uin}`,
    "identifier": payload.uin,
    "uin_formatted": payload.uin_formatted,
    "mode": payload.mode,
    "issuer": payload.iss,
    "issuedAt": payload.iat ? new Date(payload.iat * 1000).toISOString() : undefined,
    "notBefore": payload.nbf ? new Date(payload.nbf * 1000).toISOString() : undefined,
    "expiresAt": payload.exp ? new Date(payload.exp * 1000).toISOString() : undefined,
    "checksum": payload.checksum,
    "hash_rmd160": payload.hash_rmd160,
    "provenance": provenance ? {
      "@type": "osia:Provenance",
      "source": provenance.source,
      "hardware": provenance.hardware,
      "fipsLevel": provenance.fipsLevel,
      "provider": provenance.provider
    } : undefined
  };
}

// Theme Toggle Component
function ThemeToggle({ theme, onToggle }) {
  return (
    <button
      className="theme-toggle"
      onClick={onToggle}
      title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
      aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
    >
      {theme === 'dark' ? (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="5"/>
          <line x1="12" y1="1" x2="12" y2="3"/>
          <line x1="12" y1="21" x2="12" y2="23"/>
          <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/>
          <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>
          <line x1="1" y1="12" x2="3" y2="12"/>
          <line x1="21" y1="12" x2="23" y2="12"/>
          <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/>
          <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
        </svg>
      ) : (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
        </svg>
      )}
    </button>
  );
}

// Main App Content Component (uses i18n context)
function AppContent() {
  // i18n hook for translations
  const { t } = useI18n();

  // Theme state - check localStorage and system preference
  const [theme, setTheme] = useState(() => {
    const savedTheme = localStorage.getItem('osia-theme');
    if (savedTheme) return savedTheme;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  const [activeTab, setActiveTab] = useState('generate');
  const [mode, setMode] = useState('foundational');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  // Apply theme to document
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('osia-theme', theme);
    initMermaid(theme === 'dark');
  }, [theme]);

  // Toggle theme
  const toggleTheme = useCallback(() => {
    setTheme(prev => prev === 'dark' ? 'light' : 'dark');
  }, []);

  // Form state for different modes
  const [length, setLength] = useState(19);
  const [charset, setCharset] = useState('A-Z0-9');
  const [excludeAmbiguous, setExcludeAmbiguous] = useState(true);
  const [useChecksum, setUseChecksum] = useState(true);
  const [checksumAlgorithm, setChecksumAlgorithm] = useState('iso7064');

  // Separator/formatting options
  const [useSeparator, setUseSeparator] = useState(false);
  const [separatorChar, setSeparatorChar] = useState('');
  const [separatorPattern, setSeparatorPattern] = useState('');

  // Lifecycle options
  const [hasExpiry, setHasExpiry] = useState(false);
  const [expiryDays, setExpiryDays] = useState(365);
  const [notBeforeOffset, setNotBeforeOffset] = useState(0);
  const [issuer, setIssuer] = useState('osia-uin-generator');
  const [audience, setAudience] = useState('');

  // Structured mode
  const [template, setTemplate] = useState('RR-YYYY-FFF-NNNNN');
  const [regionCode, setRegionCode] = useState('12');
  const [year, setYear] = useState('2025');
  const [facilityCode, setFacilityCode] = useState('043');

  // Sector token mode
  const [foundationalUin, setFoundationalUin] = useState('');
  const [sector, setSector] = useState('health');
  const [tokenLength, setTokenLength] = useState(20);

  // Computed formatted UIN
  const formattedUin = result?.value && useSeparator
    ? formatUinWithSeparator(result.value, separatorPattern, separatorChar)
    : result?.value;

  // Compute payload with lifecycle
  const computePayload = () => {
    if (!result?.value) return null;

    const now = Math.floor(Date.now() / 1000);
    const payload = {
      uin: result.value,
      uin_formatted: useSeparator ? formattedUin : undefined,
      mode: result.mode,
      iss: issuer || undefined,
      aud: audience || undefined,
      iat: now,
      nbf: now + (notBeforeOffset * 60),
      exp: hasExpiry ? now + (expiryDays * 24 * 60 * 60) : undefined,
      checksum: result.checksum?.used ? {
        algorithm: result.checksum.algorithm,
        value: result.checksum.value
      } : undefined,
      properties: result.properties,
      hash_rmd160: result.hash_rmd160
    };

    // Remove undefined values
    Object.keys(payload).forEach(key => payload[key] === undefined && delete payload[key]);
    return payload;
  };

  const payload = computePayload();
  const jwt = payload ? generateJwt(payload) : null;
  const jsonLd = payload ? generateJsonLd(payload, result?.provenance) : null;

  // Output format state
  const [outputFormat, setOutputFormat] = useState('json');

  const generateUin = async () => {
    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const { charset: charsetName, excludeAmbiguous: forceSafe } = UI_CHARSETS[charset] || UI_CHARSETS['A-Z0-9'];
      const checksum = useChecksum ? (UI_CHECKSUMS[checksumAlgorithm] || 'ISO7064') : 'NONE';
      let request;
      switch (mode) {
        case 'structured':
          request = {
            mode: 'STRUCTURED',
            ...templateToStructured(template, { R: regionCode, Y: year, F: facilityCode }, checksum),
            checksum
          };
          break;
        case 'sector_token':
          if (!foundationalUin) {
            setError('Foundational UIN is required for sector token mode');
            setLoading(false);
            return;
          }
          request = {
            mode: 'SECTOR',
            sector,
            baseUIN: foundationalUin,
            length: parseInt(tokenLength),
            charset: charsetName,
            excludeAmbiguous: Boolean(forceSafe)
          };
          break;
        default:
          request = {
            mode: mode === 'random' ? 'RANDOM' : 'FOUNDATIONAL',
            length: parseInt(length),
            charset: charsetName,
            excludeAmbiguous: Boolean(excludeAmbiguous || forceSafe),
            checksum
          };
      }

      const data = await osiaRequest('POST', '/generate', { body: request });
      setResult(fromGenerateResponse(data, mode));
    } catch (err) {
      setError(err.message || 'Failed to connect to API server');
    } finally {
      setLoading(false);
    }
  };

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text || result?.value || '');
  };

  const copyFormatted = () => copyToClipboard(formattedUin);
  const copyRaw = () => copyToClipboard(result?.value);
  const copyPayload = () => copyToClipboard(JSON.stringify(payload, null, 2));
  const copyJwt = () => copyToClipboard(jwt);
  const copyJsonLd = () => copyToClipboard(JSON.stringify(jsonLd, null, 2));

  // Generate dynamic separator pattern based on UIN length and group size
  const generatePattern = (uinLength, groupSize) => {
    if (!uinLength || !groupSize || groupSize <= 0) return '';
    const groups = [];
    let remaining = uinLength;
    while (remaining > 0) {
      if (remaining <= groupSize) {
        groups.push(remaining);
        remaining = 0;
      } else {
        groups.push(groupSize);
        remaining -= groupSize;
      }
    }
    return groups.join('-');
  };

  // Get sample characters based on current charset
  const getSampleChars = (currentCharset) => {
    switch (currentCharset) {
      case '0-9':
        return '0123456789';
      case 'hex':
        return '0123456789ABCDEF';
      case 'safe':
        return 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // No I, O (confusing with 1, 0)
      case 'A-Z0-9':
      default:
        return 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    }
  };

  // Generate example formatted UIN for preview
  const generateExampleUin = (uinLength, pattern, separator, currentCharset) => {
    if (!pattern || !separator) return '';
    const sampleChars = getSampleChars(currentCharset);
    let sample = '';
    for (let i = 0; i < uinLength; i++) {
      sample += sampleChars[i % sampleChars.length];
    }
    const groups = pattern.split('-').map(n => parseInt(n, 10));
    let result = '';
    let pos = 0;
    for (let i = 0; i < groups.length; i++) {
      if (i > 0) result += separator;
      result += sample.substring(pos, pos + groups[i]);
      pos += groups[i];
    }
    return result;
  };

  // Dynamic separator presets based on current UIN length and charset
  const separatorPresets = useMemo(() => [
    {
      label: `Dashes`,
      pattern: generatePattern(length, 4),
      char: '-',
      example: generateExampleUin(length, generatePattern(length, 4), '-', charset)
    },
    {
      label: `Dots`,
      pattern: generatePattern(length, 5),
      char: '.',
      example: generateExampleUin(length, generatePattern(length, 5), '.', charset)
    },
    {
      label: `Spaces`,
      pattern: generatePattern(length, 4),
      char: ' ',
      example: generateExampleUin(length, generatePattern(length, 4), ' ', charset)
    },
    {
      label: `Colons`,
      pattern: generatePattern(length, 3),
      char: ':',
      example: generateExampleUin(length, generatePattern(length, 3), ':', charset)
    },
    { label: 'None', pattern: '', char: '' },
    { label: 'Custom', pattern: separatorPattern, char: separatorChar, isCustom: true },
  ], [length, charset, separatorPattern, separatorChar]);

  return (
    <div className="App">
      <header className="header">
        <div className="header-content">
          <div className="header-brand">
            <img
              src={OSIA_LOGO_URL}
              alt="OSIA Logo"
              className="logo"
              onError={(e) => {
                e.target.style.display = 'none';
              }}
            />
            <div className="header-titles">
              <h1>{t('header.title')} <span className="version">{t('header.version')}</span></h1>
              <p className="subtitle">{t('header.subtitle')}</p>
            </div>
          </div>
          <div className="header-actions">
            <OperatorAccess />
            <LanguageSwitcher />
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
          </div>
        </div>
      </header>

      <div className="main-container">

        <div className="tabs">
          <TabButton active={activeTab === 'generate'} onClick={() => setActiveTab('generate')}>
            {t('nav.generate')}
          </TabButton>
          <TabButton active={activeTab === 'pool'} onClick={() => setActiveTab('pool')}>
            {t('nav.pool')}
          </TabButton>
          <TabButton active={activeTab === 'lookup'} onClick={() => setActiveTab('lookup')}>
            {t('nav.lookup')}
          </TabButton>
          <TabButton active={activeTab === 'security'} onClick={() => setActiveTab('security')}>
            {t('nav.security')}
          </TabButton>
          <TabButton active={activeTab === 'docs'} onClick={() => setActiveTab('docs')}>
            {t('nav.docs')}
          </TabButton>
          <TabButton active={activeTab === 'support'} onClick={() => setActiveTab('support')}>
            {t('nav.support') || 'Support'}
          </TabButton>
        </div>

        {activeTab === 'generate' && (
          <div className="tab-content" style={{padding: 0}}>
          <div className="generate-layout">
            {/* Left Panel - Generator */}
            <div className="generator-panel">
              <div className="panel-card">
                <div className="panel-header">
                  <h2>{t('generate.title')}</h2>
                </div>

                {/* Mode Selection */}
                <div className="config-section">
                  <label className="config-label">{t('generate.mode.label')}</label>
                  <div className="mode-grid">
                    {[
                      { id: 'foundational', titleKey: 'generate.mode.foundational', descKey: 'generate.mode.foundationalDesc' },
                      { id: 'random', titleKey: 'generate.mode.random', descKey: 'generate.mode.randomDesc' },
                      { id: 'structured', titleKey: 'generate.mode.structured', descKey: 'generate.mode.structuredDesc' },
                      { id: 'sector_token', titleKey: 'generate.mode.sectorToken', descKey: 'generate.mode.sectorTokenDesc' },
                    ].map(m => (
                      <button
                        key={m.id}
                        className={`mode-chip ${mode === m.id ? 'active' : ''}`}
                        onClick={() => setMode(m.id)}
                      >
                        <span className="chip-title">{t(m.titleKey)}</span>
                        <span className="chip-desc">{t(m.descKey)}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Mode-specific Options */}
                {(mode === 'foundational' || mode === 'random') && (
                  <div className="config-section">
                    <label className="config-label">{t('generate.parameters.label')}</label>
                    <div className="param-grid">
                      <div className="param-item">
                        <label>{t('generate.parameters.length')}</label>
                        <input type="number" value={length} onChange={(e) => setLength(e.target.value)} min="8" max="64" className="input-sm" />
                      </div>
                      <div className="param-item">
                        <label>{t('generate.parameters.charset')}</label>
                        <select value={charset} onChange={(e) => setCharset(e.target.value)} className="input-sm">
                          <option value="A-Z0-9">{t('generate.parameters.charsetAlphaNum')}</option>
                          <option value="0-9">{t('generate.parameters.charsetNumeric')}</option>
                          <option value="safe">{t('generate.parameters.charsetAlpha')}</option>
                          <option value="hex">{t('generate.parameters.charsetHex')}</option>
                        </select>
                      </div>
                      <div className="param-item">
                        <label>{t('generate.checksum.label')}</label>
                        <select value={useChecksum ? checksumAlgorithm : 'none'} onChange={(e) => { if(e.target.value === 'none') { setUseChecksum(false); } else { setUseChecksum(true); setChecksumAlgorithm(e.target.value); }}} className="input-sm">
                          <option value="none">{t('common.none')}</option>
                          <option value="iso7064">{t('generate.checksum.iso7064')}</option>
                          <option value="luhn">Luhn (numeric)</option>
                          <option value="iso7064mod97">{t('generate.checksum.mod97')}</option>
                        </select>
                      </div>
                    </div>
                    <label className="checkbox-inline">
                      <input type="checkbox" checked={excludeAmbiguous} onChange={(e) => setExcludeAmbiguous(e.target.checked)} />
                      <span>{t('generate.parameters.excludeAmbiguous')}</span>
                    </label>
                  </div>
                )}

                {mode === 'structured' && (
                  <div className="config-section">
                    <label className="config-label">{t('generate.structured.label')}</label>
                    <div className="param-item full">
                      <label>{t('generate.structured.template')}</label>
                      <input type="text" value={template} onChange={(e) => setTemplate(e.target.value)} className="input-sm mono" placeholder="RR-YYYY-FFF-NNNNN" />
                    </div>
                    <div className="param-grid">
                      <div className="param-item"><label>{t('generate.structured.region')}</label><input type="text" value={regionCode} onChange={(e) => setRegionCode(e.target.value)} className="input-sm" /></div>
                      <div className="param-item"><label>{t('generate.structured.year')}</label><input type="text" value={year} onChange={(e) => setYear(e.target.value)} className="input-sm" /></div>
                      <div className="param-item"><label>{t('generate.structured.facility')}</label><input type="text" value={facilityCode} onChange={(e) => setFacilityCode(e.target.value)} className="input-sm" /></div>
                    </div>
                  </div>
                )}

                {mode === 'sector_token' && (
                  <div className="config-section">
                    <label className="config-label">{t('generate.sectorToken.label')}</label>
                    <div className="param-item full">
                      <label>{t('generate.sectorToken.foundationalUin')}</label>
                      <input type="text" value={foundationalUin} onChange={(e) => setFoundationalUin(e.target.value.toUpperCase())} className="input-sm mono" placeholder={t('generate.sectorToken.enterUin')} />
                    </div>
                    <div className="param-grid">
                      <div className="param-item">
                        <label>{t('generate.sectorToken.sector')}</label>
                        <select value={sector} onChange={(e) => setSector(e.target.value)} className="input-sm">
                          <option value="health">{t('generate.sectorToken.sectors.health')}</option>
                          <option value="tax">{t('generate.sectorToken.sectors.tax')}</option>
                          <option value="finance">{t('generate.sectorToken.sectors.finance')}</option>
                          <option value="education">{t('generate.sectorToken.sectors.education')}</option>
                          <option value="government">{t('generate.sectorToken.sectors.government')}</option>
                        </select>
                      </div>
                      <div className="param-item"><label>{t('generate.parameters.length')}</label><input type="number" value={tokenLength} onChange={(e) => setTokenLength(e.target.value)} className="input-sm" min="8" max="64" /></div>
                    </div>
                  </div>
                )}

                {/* Separator Configuration */}
                <div className="config-section">
                  <div className="config-header">
                    <label className="config-label">{t('generate.separator.label')}</label>
                    <label className="toggle-inline">
                      <input type="checkbox" checked={useSeparator} onChange={(e) => setUseSeparator(e.target.checked)} />
                      <span>{t('generate.separator.enabled')}</span>
                    </label>
                  </div>
                  {useSeparator && (
                    <div className="separator-config">
                      <div className="separator-presets">
                        <label className="preset-section-label">Quick Presets</label>
                        <div className="preset-chips">
                          {separatorPresets.filter(p => p.label !== 'None').map((p, i) => (
                            <button
                              key={i}
                              className={`preset-chip ${p.isCustom ? 'custom-preset' : ''} ${separatorPattern === p.pattern && separatorChar === p.char ? 'active' : ''}`}
                              onClick={() => {
                                if (!p.isCustom) {
                                  setSeparatorPattern(p.pattern);
                                  setSeparatorChar(p.char);
                                }
                              }}
                              title={p.isCustom ? 'Enter your own pattern' : (p.example || 'No separator')}
                            >
                              <span className="preset-label">{p.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="separator-custom-row">
                        <div className="param-item">
                          <label>{t('generate.separator.pattern')} <span className="hint">e.g., 5-4-4 for {length} chars</span></label>
                          <input
                            type="text"
                            value={separatorPattern}
                            onChange={(e) => setSeparatorPattern(e.target.value)}
                            className="input-sm mono"
                            placeholder={generatePattern(length, 4)}
                          />
                        </div>
                        <div className="param-item">
                          <label>{t('generate.separator.char')}</label>
                          <input
                            type="text"
                            value={separatorChar}
                            onChange={(e) => setSeparatorChar(e.target.value)}
                            className="input-sm mono"
                            maxLength="2"
                            placeholder="-"
                          />
                        </div>
                      </div>
                      {separatorPattern && separatorChar && (
                        <div className="format-preview">
                          <span className="preview-label">{t('generate.separator.preview')}:</span>
                          <code className="preview-value">{result?.value ? formattedUin : generateExampleUin(length, separatorPattern, separatorChar, charset)}</code>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Lifecycle Configuration */}
                <div className="config-section">
                  <label className="config-label">{t('generate.lifecycle.label')}</label>
                  <div className="claims-grid">
                    <div className="param-item">
                      <label>{t('generate.lifecycle.issuer')}</label>
                      <input type="text" value={issuer} onChange={(e) => setIssuer(e.target.value)} className="input-sm" placeholder="issuer" />
                    </div>
                    <div className="param-item">
                      <label>{t('generate.lifecycle.audience')}</label>
                      <input type="text" value={audience} onChange={(e) => setAudience(e.target.value)} className="input-sm" placeholder={t('common.optional')} />
                    </div>
                    <div className="param-item">
                      <label>{t('generate.lifecycle.notBefore')}</label>
                      <div className="input-with-suffix">
                        <input type="number" value={notBeforeOffset} onChange={(e) => setNotBeforeOffset(parseInt(e.target.value) || 0)} className="input-sm" min="0" />
                        <span className="suffix">{t('generate.lifecycle.minutes')}</span>
                      </div>
                    </div>
                  </div>
                  <div className="expiry-row">
                    <label className="expiry-toggle">
                      <input type="checkbox" checked={hasExpiry} onChange={(e) => setHasExpiry(e.target.checked)} />
                      <span>{t('generate.lifecycle.expires')}</span>
                    </label>
                    {hasExpiry ? (
                      <div className="expiry-input">
                        <input type="number" value={expiryDays} onChange={(e) => setExpiryDays(parseInt(e.target.value) || 1)} className="input-sm" min="1" />
                        <span className="suffix">{t('generate.lifecycle.days')}</span>
                      </div>
                    ) : (
                      <span className="no-expiry-badge">{t('generate.lifecycle.noExpiry')}</span>
                    )}
                  </div>
                </div>

                {/* Generate Button */}
                <button onClick={generateUin} disabled={loading} className="btn-generate-main">
                  {loading ? t('generate.generating') : t('generate.button')}
                </button>

                {error && (
                  <div className="error-inline">
                    <span className="error-icon">!</span>
                    {error}
                  </div>
                )}
              </div>
            </div>

            {/* Right Panel - Output */}
            <div className="output-panel">
              {result ? (
                <>
                  {/* UIN Display */}
                  <div className="output-card uin-card">
                    <div className="output-header">
                      <h3>{t('generate.output.title')}</h3>
                      <div className="output-actions">
                        <button onClick={copyRaw} className="btn-icon" title={t('common.copy')}>{t('generate.output.copyRaw')}</button>
                        {useSeparator && <button onClick={copyFormatted} className="btn-icon" title={t('common.copy')}>{t('generate.output.copyFormatted')}</button>}
                      </div>
                    </div>
                    <div className="uin-display">
                      <div className="uin-raw">{result.value}</div>
                      {useSeparator && <div className="uin-formatted">{formattedUin}</div>}
                    </div>
                    <div className="uin-badges">
                      <span className="badge">{result.mode}</span>
                      {result.checksum?.used && <span className="badge">{result.checksum.algorithm}</span>}
                      {!hasExpiry && <span className="badge badge-green">{t('generate.lifecycle.noExpiry')}</span>}
                      {hasExpiry && <span className="badge badge-orange">{expiryDays}d TTL</span>}
                    </div>
                  </div>

                  {/* Provenance Display */}
                  {result.provenance && (
                    <div className="output-card provenance-card">
                      <div className="output-header">
                        <h3>{t('generate.output.provenance')}</h3>
                        <span className={`provenance-indicator ${result.provenance.hardware ? 'hardware' : 'software'}`}>
                          {result.provenance.hardware ? t('generate.output.hardwareTrng') : t('generate.output.softwareCsprng')}
                        </span>
                      </div>
                      <div className="provenance-details">
                        <div className="provenance-item">
                          <span className="prov-label">{t('generate.output.source')}</span>
                          <span className="prov-value">{result.provenance.source}</span>
                        </div>
                        {result.provenance.provider && (
                          <div className="provenance-item">
                            <span className="prov-label">{t('generate.output.provider')}</span>
                            <span className="prov-value">{result.provenance.provider}</span>
                          </div>
                        )}
                        {result.provenance.fipsLevel > 0 && (
                          <div className="provenance-item">
                            <span className="prov-label">{t('generate.output.fipsLevel')}</span>
                            <span className="prov-value fips-badge">Level {result.provenance.fipsLevel}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Output Format Tabs */}
                  <div className="output-card">
                    <div className="output-format-tabs">
                      <button
                        className={`format-tab ${outputFormat === 'json' ? 'active' : ''}`}
                        onClick={() => setOutputFormat('json')}
                      >
                        {t('generate.output.format.json')}
                      </button>
                      <button
                        className={`format-tab ${outputFormat === 'jwt' ? 'active' : ''}`}
                        onClick={() => setOutputFormat('jwt')}
                      >
                        {t('generate.output.format.jwt')}
                      </button>
                      <button
                        className={`format-tab ${outputFormat === 'jsonld' ? 'active' : ''}`}
                        onClick={() => setOutputFormat('jsonld')}
                      >
                        {t('generate.output.format.jsonld')}
                      </button>
                    </div>

                    {outputFormat === 'json' && (
                      <div className="format-content">
                        <div className="output-header">
                          <h3>{t('generate.output.jsonPayload')}</h3>
                          <button onClick={copyPayload} className="btn-icon" title={t('common.copy')}>{t('common.copy')}</button>
                        </div>
                        <pre className="json-output">{JSON.stringify(payload, null, 2)}</pre>
                      </div>
                    )}

                    {outputFormat === 'jwt' && (
                      <div className="format-content">
                        <div className="output-header">
                          <h3>{t('generate.output.jwtTitle')}</h3>
                          <button onClick={copyJwt} className="btn-icon" title={t('common.copy')}>{t('common.copy')}</button>
                        </div>
                        <div className="jwt-output">
                          <code className="jwt-token">{jwt}</code>
                          <small className="jwt-note">{t('generate.output.jwtNote')}</small>
                        </div>
                      </div>
                    )}

                    {outputFormat === 'jsonld' && (
                      <div className="format-content">
                        <div className="output-header">
                          <h3>{t('generate.output.jsonldTitle')}</h3>
                          <button onClick={copyJsonLd} className="btn-icon" title={t('common.copy')}>{t('common.copy')}</button>
                        </div>
                        <pre className="json-output jsonld-output">{JSON.stringify(jsonLd, null, 2)}</pre>
                        <small className="jsonld-note">{t('generate.output.jsonldNote')}</small>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="output-empty">
                  <div className="empty-icon">ID</div>
                  <h3>{t('generate.output.emptyTitle')}</h3>
                  <p>{t('generate.output.emptyMessage')}</p>
                </div>
              )}
            </div>
          </div>
          </div>
        )}

        {activeTab === 'pool' && <PoolDashboard />}
        {activeTab === 'lookup' && <UinLookup />}
        {activeTab === 'security' && <SecurityStatus />}
        {activeTab === 'docs' && <Documentation />}
        {activeTab === 'support' && <SupportPage />}
      </div>

      {/* AI Assistant Chat Widget - hidden on support page */}
      {activeTab !== 'support' && (
        <ChatWidget
          currentTab={activeTab === 'generate' ? 0 : activeTab === 'pool' ? 1 : activeTab === 'lookup' ? 2 : activeTab === 'security' ? 3 : 4}
        />
      )}

      <footer className="footer">
        <div className="footer-content">
          <p>
            <strong>{t('footer.title')}</strong>
            <span className="footer-sep">|</span>
            {t('footer.subtitle')}
            <span className="footer-sep">|</span>
            <a href="https://secureidentityalliance.org/osia" target="_blank" rel="noopener noreferrer">
              {t('footer.learnMore')}
            </a>
          </p>
          <p className="footer-note">
            {t('footer.apiServer')}: {API_BASE_URL}
          </p>
        </div>
      </footer>
    </div>
  );
}

// App wrapper with I18n Provider
function App() {
  return (
    <I18nProvider>
      <AppContent />
    </I18nProvider>
  );
}

export default App;
