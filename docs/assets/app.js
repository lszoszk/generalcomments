/* =========================================================
   UN Human Rights Database · Search app
   Vanilla JS, no dependencies. Substring search for parity
   with the existing Flask app; FlexSearch comes in step 4+.
   ========================================================= */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

// ─────────── State ───────────
const state = {
  manifest: null,
  paragraphs: [],
  paragraphById: new Map(),     // id → paragraph, for O(1) FlexSearch hydration
  lang: 'en',                   // 'en' | 'es' — language of the GC texts (Spanish: corpus.es.json)
  esById: new Map(),            // paragraph id → {id, text, section?, footnotes?} in Spanish
  searchIndexEs: null,          // FlexSearch over the Spanish texts (local fallback search)
  paraIdAlias: new Map(),       // v19.80: superseded JUR paragraph id → canonical id
                                // (null = record removed), from shard legacyIds and
                                // /api/paragraph redirects — see resolveParagraphId
  documents: new Map(),
  facets: null,
  baseFacets: null,
  searchIndex: null,            // FlexSearch.Document instance, populated after boot
  gcCorpusLoaded: false,        // corpus.json (GC bodies) parsed into paragraphs? Guards
                                // ensureCorpusReady's fetch independently of
                                // paragraphs.length — else a JUR/SP local-fallback load
                                // (which fills the array first when the API is offline)
                                // trips the length check and corpus.json is skipped,
                                // leaving GC document readers blank.
  liteMode: false,              // v19.58: memory-constrained device (iOS / low-RAM) —
                                // skip the FlexSearch index, use a linear scan instead
  // v19.60: SP paragraphs were split out of corpus.json into the lazy,
  // un-indexed sp-corpus.json. SP search routes through the API; the
  // SP corpus is fetched only when the document reader opens an SP doc.
  spCorpusLoaded: false,
  spCorpusPromise: null,
  // Ternary online status. null = ping not yet returned, true = API
  // reachable, false = unreachable (local fallback engaged for the session).
  apiOnline: null,
  apiStats: null,               // /api/stats snapshot used in reproducible exports
  citations: null,              // docs/citations/index.json → {docId: {cites, citedBy}}
  citationsLoading: null,
  related: null,                // docs/related/gc.json → {paraId: [[otherId, score]]}
  relatedLoading: null,
  view: 'search',               // 'search' | 'documents' | 'about' — driven by URL hash
  docsScope: 'gc',              // documents-view scope: 'gc' | 'jur' | 'sp' (v19.49: dropped "all" tab — GC is primary)
  docsFilter: '',               // documents-view free-text filter
  docsActiveDocId: null,        // v17: currently-open document in the reader
  docsActiveParaId: null,       // v17: currently-active ¶ inside the reader (for highlight)
  docsDrawerCollapsed: false,   // v17: right drawer collapsed?
  // v19.56.5: semantic flipped. Was `docsRailCollapsed` (set of keys that
  // are explicitly collapsed; default open). Now `docsRailExpanded` (set
  // of keys that are explicitly expanded; default collapsed) — user
  // feedback was that the rail forces them to manually fold each body
  // before they can scan the list of committees. With everything closed
  // by default, the rail becomes a short list of committee summaries the
  // user can drill into one at a time.
  docsRailExpanded: new Set(), // v19.56.5: which committee groups the user opened
  scope: 'gc',         // 'gc' | 'jur' | 'sp' | 'all'
  resultSort: 'relevance',      // 'relevance' | 'date'
  resultGroup: 'paragraphs',    // 'paragraphs' | 'documents'
  searchInFootnotes: false,     // v19.61: footnote search is opt-in (default OFF — body only)
  searchInPreamble:  true,      // v19.43: include preamble paragraphs (isPreamble=true) in search
  collapsedDocGroups: new Set(),
  query: '',
  filters: {
    committees: new Set(),
    labels: new Set(),
    labelsMode: 'any',     // 'any' | 'all' — match-mode for concerned groups
    yearMin: null,
    yearMax: null,
    reportTypes: new Set(),      // SP only — annual / thematic / communications / addendum / country-visit
    countries: new Set(),        // JUR only — state party of the case
    outcomes: new Set(),         // JUR only — case outcome (violation_found, inadmissible, …)
    decisionTypes: new Set(),    // JUR only — juris.ohchr.org type of decision
    substantiveIssues: new Set(),// JUR only — juris.ohchr.org substantive issues (ANY)
    proceduralIssues: new Set(), // JUR only — juris.ohchr.org procedural issues (ANY)
    rightsKeywords: new Set(),   // JUR / CCPR only — rights-based topic tags from CCPR Centre
    articles: new Set(),         // JUR only — substantive Covenant articles cited
    recThemes: new Set(),        // REC only — UHRI theme labels (ANY)
    recGroups: new Set(),        // REC only — UHRI affected-persons labels (ANY)
    recSdgs: new Set(),          // REC only — SDG goal / target labels (ANY)
    recOnly: false,              // REC only — keep annotation type "Recommendations", drop observations
    showSuperseded: false,       // hide superseded GCs by default
  },
  results: [],
  activeId: null,
  // Dossier shows the active paragraph inside a context
  // window (±2 paragraphs within the same section). When this flag is
  // true the user has clicked "Show entire section" and the dossier
  // expands to render the full section. Per-session, resets on
  // setActive() so opening a different paragraph collapses again.
  dossierExpanded: false,
  searchRun: 0,
  // v19.51.4 (audit C3): run-token for openDocReader. Incremented on
  // each call; awaited continuations bail when it changes.
  docsOpenRun: 0,
  // Same pattern for jumpToParagraph (which can also race when the
  // user clicks a workspace row mid-search-result-load).
  jumpRun: 0,
  jur: {
    manifest: null,
    facets: null,
    loaded: false,             // ALL shards loaded (full search ready)
    loading: null,
    error: null,
    // v19.48: per-shard tracking so the Documents tab can lazy-load
    // just the shard a clicked doc lives in (~1-3 MB) instead of the
    // whole corpus (~30 MB sequential).
    loadedShards: new Set(),   // shardId names ("jur_CCPR_2014-2015") fetched so far
    shardLoaders: new Map(),   // shardId → in-flight Promise (so two parallel reads coalesce)
  },
  // v19.64: SP paragraphs were split from the monolithic sp-corpus.json
  // into per-committee shards (docs/sp/shards/sp_<Committee>.json) so no
  // single file exceeds GitHub's 100 MB limit. The document reader
  // lazy-loads only the shard a clicked SP doc lives in (doc.shardId).
  sp: {
    loadedShards: new Set(),   // shardId names ("sp_SR_Food") fetched so far
    shardLoaders: new Map(),   // shardId → in-flight Promise (coalesce parallel reads)
  },
  // Recommendations to States (UHRI). Nothing is shipped statically except
  // the vocabularies (docs/rec/vocab.json); the 268k records live on the
  // uhri-dataset-api and the browser holds only the current page plus the
  // counts for the current query.
  rec: {
    facets: null,        // vocab.json → { total, bodies, countries, themes, affectedPersons, sdgs, types, years }
    facetsPromise: null,
    counts: null,        // { analytics, map } for the current query; null = whole-dataset counts from the vocabulary
    countsRun: 0,
    lastPublished: '',   // newest PublicationDate in the dataset (ISO day)
    deepLink: null,      // ?p=rec-<uuid> to open once the first search has painted
    docCache: new Map(), // docId → records of that document (dossier "all records" list)
    docOpen: null,       // docId whose record list is expanded in the dossier
  },
  // Citation check ("check my text"): per-document paragraph cache and the
  // last report (for the copy button).
  check: {
    bound: false,
    paraCache: new Map(),
    run: 0,
    last: null,
  },
};

const DATA_BASE = './';      // corpus.json etc. live alongside index.html
const JUR_BASE = './jur/';    // jurisprudence pilot: lightweight metadata eager, paragraphs lazy
const SP_BASE = './sp/';      // Special Procedures: per-committee paragraph shards, lazy

// Server-side search API is the DEFAULT for jurisprudence and
// scope=all. The local FlexSearch path stays as the offline fallback —
// it kicks in automatically if the boot-time ping fails or any API call
// errors. Opt-out is via `?api=0` in the URL or
// `localStorage.unhrdb_useApi = '0'`. The corpus is now ~125 MB of JUR
// shards plus the FlexSearch build, so downloading + indexing it in
// every browser was a 60-second tax — letting the SQLite FTS5 server
// handle JUR brings first-search latency under 200 ms while the local
// path remains a graceful degradation.
const API_BASE = 'https://150.254.115.204/unhrdb-api';
const API_TIMEOUT_MS = 5_000;     // fail fast if the VM is unreachable
// Recommendations to States: the uhri-dataset-api on the same VM, a separate
// service on its own base path (nginx caches its facet endpoints for 15 min).
const UHRI_API_BASE = 'https://150.254.115.204/uhri-api';
const UHRI_TIMEOUT_MS = 15_000;   // a text query over 268k records takes 0.3–2 s; leave room for slow links
function apiEnabled() {
  try {
    // Explicit per-session opt-out (URL wins over localStorage).
    const urlFlag = new URLSearchParams(location.search).get('api');
    if (urlFlag === '0') return false;
    if (urlFlag === '1') return true;        // legacy explicit-opt-in still honored
    const lsFlag = localStorage.getItem('unhrdb_useApi');
    if (lsFlag === '0') return false;
    if (lsFlag === '1') return true;
    // Auto-disable on localhost / 127.0.0.1 / file:// dev
    // origins. The production API at 150.254.115.204 doesn't include
    // those origins in its CORS allow-list, so the boot ping fails
    // noisily and clutters the console. GC + SP corpora are local
    // anyway; the API only matters for JUR/all on the live deploy.
    const host = location.hostname;
    if (host === '127.0.0.1' || host === 'localhost' || host === '' || host === '0.0.0.0') {
      return false;
    }
    // No explicit signal → default ON.
  } catch {}
  return true;
}
function apiActive(scope) {
  // Hybrid mode: GC, JUR, SP and "all" route through the server FTS5
  // API. GC was previously kept local (its ~7 k-paragraph FlexSearch
  // index builds in ~1 s), but the local engine's phrase recall diverged
  // from the server (candidate-narrowing dropped legitimate matches), so
  // GC now rides the same API as everything else for exact parity — with
  // the built-in fall-back to the local FlexSearch index when the API is
  // unreachable. v19.60: SP joined the
  // API set — its paragraphs were split out of corpus.json, so the
  // API is the only SP search path. runSearch retries a failed boot ping
  // before evaluating this guard and presents an unavailable state if the
  // retry fails, rather than reporting a false zero-result local search.
  // While the ping is in flight (`state.apiOnline === null`) we
  // optimistically try the API; runSearchViaApi handles request failures.
  if (!apiEnabled()) return false;
  if (scope === 'rec') return false;       // UHRI has its own client — never the unhrdb API
  if (state.apiOnline === false) return false;
  // SP has no local corpus to fall back to, so always use the API.
  if (scope === 'sp') return true;
  if (!(scope === 'gc' || scope === 'jur' || scope === 'all')) return false;
  // v19.50: JUR-only client filters that the API doesn't support yet
  // (rights-keywords, articles-cited, country, outcome, report-type).
  // Without this gate the user toggled a chip and saw NO change in
  // results because runSearchViaApi only forwards body/labels/years.
  // Falling back to local search when any of these are active keeps
  // the filter actually filtering. The cost is the local-shard load
  // (one-time, ~3-4 MB) — acceptable in exchange for correct results.
  // Drop this gate per-filter as the API gains support.
  const f = state.filters;
  // countries / outcomes / articles / decision types / issues are forwarded
  // to the server since the 2026-09 API update — selecting a State party used
  // to push the whole session onto the 180 MB offline path.
  const usesUnsupportedFilter =
    (f.rightsKeywords && f.rightsKeywords.size) ||
    (f.reportTypes && f.reportTypes.size);
  if (usesUnsupportedFilter) return false;
  return true;
}
async function apiFetch(path, params, timeoutMs = API_TIMEOUT_MS) {
  return _apiGet(API_BASE, path, params, timeoutMs);
}
async function uhriFetch(path, params, timeoutMs = UHRI_TIMEOUT_MS) {
  return _apiGet(UHRI_API_BASE, path, params, timeoutMs);
}
async function _apiGet(base, path, params, timeoutMs) {
  const url = new URL(base + path);
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== null && v !== undefined && v !== '') url.searchParams.set(k, v);
  }
  // AbortController gives us a hard wall: if the VM is down or behind
  // a captive portal, we want fallback within seconds rather than the
  // browser-default 30+ seconds. AbortSignal.timeout() is widely
  // supported in modern browsers; older Safari needs the manual variant.
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error('timeout')), timeoutMs);
  try {
    const res = await fetch(url.toString(), { credentials: 'omit', signal: ac.signal });
    if (!res.ok) {
      const payload = await res.json().catch(() => null);
      const detail = payload?.detail;
      const message = typeof detail === 'string'
        ? detail
        : (detail?.message || `API ${path} → ${res.status}`);
      const error = new Error(message);
      error.status = res.status;
      error.detail = detail;
      error.payload = payload;   // v19.80: /api/paragraph 404s carry {doc_id, removed}
      throw error;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Boot-time smoke for the API. v19.11: API is the default for JUR/all,
// so this runs for everyone unless explicitly opted out (?api=0). Logs
// round-trip time + version, stamps a tiny "API · NN ms" badge near
// the result count, and crucially sets state.apiOnline so apiActive()
// can decide between API vs local for subsequent searches.
async function pingApi() {
  if (!apiEnabled()) return;
  // Two attempts, the second with a longer budget: one slow round trip must
  // not push a visitor onto the offline path for the rest of the session.
  for (const timeoutMs of [API_TIMEOUT_MS, API_TIMEOUT_MS * 2]) {
    const t0 = performance.now();
    try {
      const r = await apiFetch('/api/stats', {}, timeoutMs);
      const ms = Math.round(performance.now() - t0);
      console.info(`[unhrdb-api] online · ${r.version} · ${r.totalParagraphs.toLocaleString()} ¶ · ${ms} ms`);
      state.apiOnline = true;
      state.apiStats = r;
      paintApiBadge(true, ms);
      paintDataAsOf();
      paintUpdateLog();
      return;
    } catch (e) {
      console.warn(`[unhrdb-api] unreachable (${timeoutMs} ms budget):`, e.message);
    }
  }
  state.apiOnline = false;
  paintApiBadge(false);
}
// v19: API-backed runSearch. Maps an /api/search response into the
// same `{p, score}` shape the local renderer expects, hydrates
// state.paragraphById on the fly so the dossier + workspace marks
// keep working, and short-circuits the local FlexSearch + BM25 path.
async function runSearchViaApi(runId) {
  const f = state.filters;
  const scope = state.scope;

  // Build the API param set from current state.
  const params = {
    q: state.query || '',
    scope: scope,
    sort: state.resultSort === 'date'
            ? 'date_desc'
            : 'relevance',
    page: 1,
    // The API caps page_size at 200. That's enough for the first
    // screen + a few infinite-scroll ticks — past 200, follow-up
    // pages are fetched on demand by fetchNextApiPage() (called from
    // the IntersectionObserver below paintResults). 200 is also a
    // sensible "you should refine your filters" cliff, mirroring our
    // local RESULT_HARD_CAP behaviour.
    page_size: 200,
  };
  // Route every chip through `body=` — a server-side union that
  // matches when ANY of d.treaty / d.committee / d.mandate is in the
  // list. The frontend's chip values map cleanly onto those three
  // columns:
  //
  //   "CAT"   → matches d.committee for GC rows
  //   "CRPD"  → matches d.committee (GC) AND d.treaty (JUR) — both
  //             desired, OR'd together
  //   "SR Freedom of Religion or Belief"
  //           → matches d.committee for SP rows (the column there
  //             holds the SR title; d.mandate holds the person name,
  //             which the frontend doesn't expose as a filter)
  //
  // Lumping into committees+treaties+mandates as separate AND'd IN
  // clauses (v19.1) silently dropped every row because no single doc
  // satisfies all three columns at once — JUR mandate is NULL, GC
  // treaty is NULL, etc.
  if (f.committees.size) {
    params.body = [...f.committees].join(',');
  }
  if (f.labels.size) {
    params.labels = [...f.labels].join(',');
    // Forward the ANY/ALL toggle to the server. Without this the
    // API silently treated every multi-label query as ANY (its IN-clause
    // default), so the ALL toggle in scope=all / scope=jur was inert.
    if (f.labelsMode === 'all') params.labels_mode = 'all';
  }
  if (f.yearMin && f.yearMin !== state.facets?.years?.min) params.year_from = f.yearMin;
  if (f.yearMax && f.yearMax !== state.facets?.years?.max) params.year_to   = f.yearMax;
  // JUR document-level filters. Values may contain commas ("cruel, inhuman
  // or degrading treatment"; joint cases carry "Afghanistan,Sweden"), so
  // they travel pipe-separated; a leading "|" tells the server which mode.
  const pipe = (set) => '|' + [...set].join('|');
  if (f.countries.size) params.countries = pipe(f.countries);
  if (f.outcomes.size) params.outcomes = [...f.outcomes].join(',');
  if (f.articles.size) params.articles = [...f.articles].join('|');
  if (f.decisionTypes.size) params.decision_types = [...f.decisionTypes].join('|');
  if (f.substantiveIssues.size) params.substantive_issues = [...f.substantiveIssues].join('|');
  if (f.proceduralIssues.size) params.procedural_issues = [...f.proceduralIssues].join('|');
  // Footnote search is opt-in (default OFF). Forward the toggle so the
  // server column-filters the FTS match to body columns unless ON. Sent
  // explicitly both ways so a mid-session toggle always round-trips.
  params.footnotes = state.searchInFootnotes ? 1 : 0;
  if (state.lang === 'es' && (scope === 'gc' || scope === 'all')) params.lang = 'es';

  // UI-side loading hint (kept short so the badge keeps reflecting reality).
  paintApiBadge(true, '…');
  const t0 = performance.now();

  let body;
  try {
    body = await apiFetch('/api/search', params);
  } catch (e) {
    if (runId !== state.searchRun) return;
    if (e.status === 422) {
      paintQuerySyntaxIssue({
        title: 'This query needs a small syntax change',
        body: e.detail?.message || e.message,
      });
      return;
    }
    console.warn(`[unhrdb-api] search failed${scope === 'sp' ? '' : ', falling back to local'}:`, e.message);
    paintApiBadge(false);
    state.apiOnline = false;
    if (scope === 'sp') {
      paintSpSearchUnavailable();
      return;
    }
    // Re-run via the local path so the user gets results either way.
    return runSearch();
  }
  if (runId !== state.searchRun) return;     // user typed again mid-flight

  paintApiBadge(true, Math.round(performance.now() - t0));

  // Hydrate state.paragraphById + state.documents so the dossier and
  // the per-row workspace marks (which look up by para.id) keep
  // working.  Only writes on cache miss.
  const matched = body.hits.map(h => {
    const p = adaptApiHit(h);
    _cacheApiPara(p);
    if (!state.documents.has(p.docId)) {
      state.documents.set(p.docId, adaptApiDoc(h));
    }
    return { p, score: h.score ?? 0, snippetHtml: h.snippet };
  });

  state.results = matched;
  // Server returned in the order we asked for — don't re-sort.
  // Keep an "alsoTry" suggestion list for the empty-state painter and
  // the API's true total so the count badge tells the truth even when
  // we only paged in 200 rows.
  state.alsoTry = body.alsoTry || [];
  state.apiTotal = body.total;
  // v19.6 (U2): server-side breakdown over the FULL match-set,
  // not just the first 200-row page slice. paintResultBreakdown reads
  // this when running through the API — without it, the GC/JUR/SP
  // pills under the searchbar showed only what was rendered.
  state.apiBreakdown = body.breakdown || null;
  // v19.57: server-side per-treaty-body facet counts over the FULL
  // match-set. paintFacetCounts uses this so the rail's committee
  // counts are accurate even though we only render a ≤200-row page.
  // Older API builds omit `facets` — null then, and the frontend
  // falls back to counting the rendered window.
  state.apiFacets = body.facets || null;
  // Stash the params + page cursor so the IntersectionObserver
  // can fetch /api/search?page=N+1 when the user scrolls past 200.
  state.apiKind = 'unhrdb';
  state.apiPage = 1;
  state.apiPageSize = params.page_size;
  state.apiSearchParams = params;
  state.apiHasMore = body.total > matched.length;
  state.apiPageInflight = null;
  paintResults();
  updateDocumentTitle();
}

// Pull the next /api/search page and append to state.results.
// Returns true when new rows landed, false when the server has nothing
// left or the call failed. Concurrency-safe via state.apiPageInflight —
// a Promise stash prevents two scroll ticks from double-fetching.
async function fetchNextApiPage() {
  if (!state.apiHasMore) return false;
  if (state.apiPageInflight) return state.apiPageInflight;

  // Run-token: if the user changes the query/filter while this page is in
  // flight, discard the late rows instead of leaking them into the new
  // result set (every other async result path already does this). (audit Medium)
  const runId = state.searchRun;
  const t0 = performance.now();
  paintApiBadge(true, '…');
  const nextPage = (state.apiPage || 1) + 1;
  const params = { ...state.apiSearchParams, page: nextPage };

  state.apiPageInflight = (async () => {
    try {
      const page = await fetchSearchPage(params);
      if (runId !== state.searchRun) return false;   // query changed mid-flight — drop these rows
      const more = page.rows;
      state.results.push(...more);
      state.apiPage = nextPage;
      state.apiHasMore = state.results.length < page.total;
      paintApiBadge(true, Math.round(performance.now() - t0));
      return more.length > 0;
    } catch (e) {
      console.warn('[unhrdb-api] fetchNextApiPage failed:', e.message);
      state.apiHasMore = false;
      paintApiBadge(false);
      return false;
    } finally {
      state.apiPageInflight = null;
    }
  })();
  return state.apiPageInflight;
}

// One page of the current server search, whichever service runs it. Returns
// { rows: [{p, score, snippetHtml}], total } so infinite scroll and the export
// loop need not know whether the rows are unhrdb paragraphs or UHRI records.
async function fetchSearchPage(params) {
  if (state.apiKind === 'uhri') {
    const body = await uhriFetch('/api/data/records', params);
    return { rows: (body.records || []).map(adaptRecRecord), total: Number(body.total_records) || 0 };
  }
  const body = await apiFetch('/api/search', params);
  return { rows: (body.hits || []).map(adaptApiExportHit), total: Number(body.total) || 0 };
}

// Map one `hits[i]` entry from the API into a paragraph object that
// matches what build_corpus.py emits for the static corpus.json. The
// shape has to satisfy paintDossier + renderResult + workspace marks
// without further conditional logic in those code paths.
function adaptApiHit(h) {
  _registerLegacyParaIds({ id: h.para_id, legacyIds: h.legacy_ids });   // v19.80, when the server sends them
  if (h.lang === 'es' && !state.esById.has(h.para_id)) {
    state.esById.set(h.para_id, { id: h.para_id, text: h.text, section: h.section });
  }
  const year = documentResearchYear({
    type: h.type,
    year: h.year,
    adoptionYear: h.adoption_year,
    adoptionDate: h.adoption_date,
  });
  return {
    id:      h.para_id,
    docId:   h.doc_id,
    idx:     h.idx,
    n:       h.n,
    section: h.section,
    text:    h.text,
    type:    h.type,
    year,
    committee:  h.committee || h.mandate || h.treaty,
    committees: [h.committee || h.mandate || h.treaty].filter(Boolean),
    labels:  [],     // API doesn't return per-paragraph labels in the page slice yet
    // The API search path hydrates state.paragraphById (Map) but NOT
    // state.paragraphs (the array the document reader renders from). This
    // flag lets the shard/corpus loaders tell "already in the array" apart
    // from "only seen via an API hit", so a searched-then-opened JUR/SP
    // doc still gets its full body pushed to the array (else the reader
    // shows "DOCUMENT BODY UNAVAILABLE" because the shard's paragraphs got
    // deduped away against the API-only Map entries sharing the same id).
    _apiOnly: true,
    _textLang: h.lang === 'es' ? 'es' : undefined,
  };
}
function adaptApiDoc(h) {
  const title = publicDocTitle({
    docId: h.doc_id,
    type: h.type,
    name: h.name,
    nameShort: h.name_short,
    title: h.name,
    signature: h.signature,
    symbol: h.signature,
    country: h.country,
  });
  return {
    docId:        h.doc_id,
    type:         h.type,
    treaty:       h.treaty,
    committee:    h.committee,
    committees:   [h.committee || h.mandate || h.treaty].filter(Boolean),
    mandate:      h.mandate,
    name:         title,
    nameShort:    title,
    title:        title,
    signature:    h.signature,
    link:         h.link,
    country:      h.country,
    outcome:      h.outcome,
    year:         documentResearchYear({
      type: h.type,
      year: h.year,
      adoptionYear: h.adoption_year,
      adoptionDate: h.adoption_date,
    }),
    communicationYear: h.communication_year ?? (h.type === 'jur' ? h.year : null),
    adoptionYear: h.adoption_year ?? yearFromDate(h.adoption_date),
    adoptionDate: h.adoption_date,
  };
}

// ─────────── Spanish texts (lang=es) ───────────
// The official Spanish text of the General Comments: docs/corpus.es.json,
// {id, text, section?, footnotes?} keyed by the English paragraph ids. The
// interface stays English; only paragraph text, notes and headings and the
// GC titles switch. The English record stays the anchor: ids, numbering,
// labels and citedArticles never come from the Spanish, and
// state.paragraphById always holds English — renderers call viewPara() for a
// display copy. Paragraphs without a Spanish text show English with an "EN"
// badge (GC) or plainly (jurisprudence and Special Procedures, English only).
let _esLoading = null;
async function ensureSpanishReady() {
  if (state.esById.size) return true;
  if (!_esLoading) {
    _esLoading = fetchJson(`${DATA_BASE}corpus.es.json`)
      .then((arr) => {
        for (const p of arr) state.esById.set(p.id, p);
        return true;
      })
      .catch((e) => {
        console.warn('[es] corpus.es.json failed:', e.message);
        _esLoading = null;
        return false;
      });
  }
  return _esLoading;
}
function viewPara(p) {
  if (!p || state.lang !== 'es') return p;
  const es = state.esById.get(p.id);
  if (!es) return p;
  return { ...p, text: es.text, footnotes: es.footnotes || [], section: es.section || p.section, _lang: 'es' };
}
function enOnlyBadge(p) {
  return state.lang === 'es' && p?.type === 'gc' && !state.esById.has(p.id)
    ? '<span class="lang-en-badge" title="UNHRDB has no official Spanish text of this paragraph; shown in English">EN</span>'
    : '';
}
// Display title: the Spanish short title of a GC in ES mode. Citations keep
// publicDocTitle() — they stay English.
function displayDocTitle(doc) {
  if (state.lang === 'es' && doc?.nameShortEs) return doc.nameShortEs;
  return publicDocTitle(doc);
}
// An API hit made in ES mode carries the Spanish text; it must not stand in
// for the English record once the session is back in English.
function _cacheApiPara(p) {
  const cur = state.paragraphById.get(p.id);
  if (!cur || (cur._textLang === 'es' && p._textLang !== 'es')) state.paragraphById.set(p.id, p);
}
async function buildEsSearchIndex() {
  if (state.searchIndexEs || state.liteMode || !state.esById.size) return;
  const FlexSearch = await loadFlexSearch();
  const idx = new FlexSearch.Document({
    document: { id: 'id', index: ['text', 'fnText'] },
    tokenize: 'forward',
    charset: 'latin:simple',
    cache: 100,
  });
  for (const p of state.esById.values()) {
    idx.add({
      id: p.id,
      text: foldDiacritics(stripFnMarkers(p.text)),
      fnText: foldDiacritics((p.footnotes || []).map(f => f.text || '').join(' ')),
    });
  }
  state.searchIndexEs = idx;
}
// Spanish exists for the General Comments only. The switch is off (and the
// API asked in English) wherever the texts on screen are jurisprudence,
// Special Procedures or recommendations to States; state.lang itself is kept,
// so going back to the General Comments shows Spanish again.
function esApplies() {
  if (state.view === 'documents') {
    const doc = document.body.classList.contains('doc-reading') && state.documents.get(state.docsActiveDocId);
    return doc ? doc.type === 'gc' : state.docsScope === 'gc';
  }
  if (state.view === 'search') return state.scope === 'gc' || state.scope === 'all';
  return true;
}
// .lang-banner-more and .lang-banner-en are hidden on phones (first sentence only).
const LANG_BANNER = {
  gc: '<strong>Español:</strong> solo las observaciones y recomendaciones generales<span class="lang-banner-more"> '
    + '(191 de 195 documentos). La jurisprudencia, los procedimientos especiales y las recomendaciones a los Estados están '
    + 'en inglés</span>. <span class="lang-banner-en">Spanish texts cover the General Comments only.</span>',
  enOnly: '<strong>Español:</strong> esta colección solo está disponible en inglés<span class="lang-banner-more">; '
    + 'los textos en español abarcan las observaciones y recomendaciones generales</span>. '
    + '<span class="lang-banner-en">This collection is English only.</span>',
};
function syncLangControl() {
  const ok = esApplies();
  const sw = document.getElementById('lang-switch');
  // The switch also sets the interface language, so it stays usable in the
  // English-only collections; there it is only dimmed and the banner says why.
  for (const btn of document.querySelectorAll('#lang-switch .lang-opt')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.lang === state.lang));
  }
  if (sw) {
    sw.classList.toggle('is-disabled', !ok && state.lang === 'es');
    sw.title = state.lang === 'es'
      ? (ok ? 'Idioma: textos oficiales en español de las observaciones generales e interfaz en español'
        : 'Solo las observaciones generales están en español; esta colección solo está disponible en inglés')
      : 'Language: official Spanish texts of the General Comments and a Spanish interface';
  }
  const banner = document.getElementById('lang-banner');
  if (banner) {
    banner.hidden = state.lang !== 'es';
    banner.innerHTML = ok ? LANG_BANNER.gc : LANG_BANNER.enOnly;
  }
}
async function setLang(lang) {
  lang = lang === 'es' ? 'es' : 'en';
  if (lang === 'es' && !(await ensureSpanishReady())) {
    showFeedbackToast({ ok: false, _msg: 'The Spanish texts could not be loaded', _mark: '⚠' });
    lang = 'en';
  }
  state.lang = lang;
  try { localStorage.setItem(_LS.lang, lang); } catch {}
  syncLangControl();
  applyUiLanguage();
  encodeUrlState();
  updateDocumentTitle();
  if (lang === 'es' && state.searchIndex) await buildEsSearchIndex();
  rerenderAskResult();
  if (state.view === 'search') {
    runSearch();
  } else if (state.view === 'documents') {
    paintDocsRail();
    const doc = state.documents.get(state.docsActiveDocId);
    if (doc) {
      paintDocReaderBody(doc, state.docsActiveParaId);
      paintDocDrawer(doc);
    }
  }
}
function bindLangSwitch() {
  syncLangControl();
  for (const btn of document.querySelectorAll('#lang-switch .lang-opt')) {
    btn.addEventListener('click', () => { if (btn.dataset.lang !== state.lang) setLang(btn.dataset.lang); });
  }
  applyUiLanguage();
}

// ── Spanish interface ─────────────────────────────────────────────────
// The app renders English; in ES mode a dictionary (assets/i18n-es.js,
// loaded on demand) rewrites interface text nodes and title / placeholder /
// aria-label attributes in place, and a MutationObserver does the same for
// whatever the app renders later. Document content (UI_I18N_SKIP) is never
// touched: GC texts come from corpus.es.json, everything else stays English.
// Each rewritten node remembers {en, es}; if the app later writes a new
// English value the record is replaced, and switching back to EN restores
// the English values. Strings missing from the dictionary stay English.
const UI_I18N_SKIP = [
  '.result-body p', '.result-text', '.snippet', 'mark', '.docs-reader-para-text', '.docs-reader-body .docs-reader-para',
  '.dossier-context-prose', 'blockquote', '.result-doc', '.result-doc-summary-title', '.docs-reader-title',
  '.docs-rail-row-title', '.dossier-title', '.ask-answer-body', '.ask-source-text', '.ask-source-title',
  '.ask-source-header', '.ask-answer-source-title', '.ask-hyde-term', '.ask-hyde-expansion', '.fn-note', '.notes',
  '.docs-reader-section', '.dossier-context-section', '#mast-doc-context', '.treaty-popover-para',
  '.lang-banner', '#lang-switch', '.ws-note-text', '.saved-search-q',
  '[data-no-i18n]', 'script', 'style', 'code', 'pre',
].join(',');
const UI_I18N_ATTRS = ['title', 'placeholder', 'aria-label'];
const _uiText = new WeakMap();    // Text node → {en, es}
const _uiAttr = new WeakMap();    // Element → {attr: {en, es}}
let _uiDict = null;
let _uiDictLoading = null;
let _uiObserver = null;
function loadUiDict() {
  if (_uiDict) return Promise.resolve(_uiDict);
  if (!_uiDictLoading) {
    // Same ?v= cache-buster as app.js itself.
    const url = new URL('./i18n-es.js', import.meta.url);
    url.search = new URL(import.meta.url).search;
    _uiDictLoading = import(url.href)
      .then((m) => (_uiDict = m.default))
      .catch((e) => { console.warn('[es] i18n-es.js failed:', e.message); _uiDictLoading = null; return null; });
  }
  return _uiDictLoading;
}
function uiTranslate(s) {
  const key = s.replace(/\s+/g, ' ').trim();
  if (!key || !/[A-Za-z]/.test(key)) return null;
  const hit = _uiDict.exact[key];
  if (hit != null) return hit;
  for (const [re, rep] of _uiDict.patterns) if (re.test(key)) return key.replace(re, rep);
  return null;
}
function _uiTextNode(n) {
  const rec = _uiText.get(n);
  const cur = n.nodeValue;
  if (rec && cur === rec.es) return;
  const tr = uiTranslate(cur);
  if (tr == null) { if (rec) _uiText.delete(n); return; }
  const es = cur.match(/^\s*/)[0] + tr + cur.match(/\s*$/)[0];
  _uiText.set(n, { en: cur, es });
  if (es !== cur) n.nodeValue = es;
}
function _uiElementAttrs(el) {
  for (const a of UI_I18N_ATTRS) {
    const cur = el.getAttribute(a);
    if (!cur) continue;
    const recs = _uiAttr.get(el) || {};
    if (recs[a] && cur === recs[a].es) continue;
    const tr = uiTranslate(cur);
    if (tr == null) continue;
    recs[a] = { en: cur, es: tr };
    _uiAttr.set(el, recs);
    if (tr !== cur) el.setAttribute(a, tr);
  }
}
function _uiWalk(root, fn) {
  if (!root) return;
  if (root.nodeType === Node.TEXT_NODE) {
    if (!root.parentElement?.closest(UI_I18N_SKIP)) fn.text(root);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE || root.closest(UI_I18N_SKIP)) return;
  fn.el(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.nodeType === Node.ELEMENT_NODE && n.matches(UI_I18N_SKIP)
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) fn.text(n); else fn.el(n);
  }
}
const _uiToEs = { text: _uiTextNode, el: _uiElementAttrs };
const _uiToEn = {
  text: (n) => { const r = _uiText.get(n); if (r) { if (n.nodeValue === r.es) n.nodeValue = r.en; _uiText.delete(n); } },
  el: (el) => {
    const recs = _uiAttr.get(el);
    if (!recs) return;
    for (const [a, r] of Object.entries(recs)) if (el.getAttribute(a) === r.es) el.setAttribute(a, r.en);
    _uiAttr.delete(el);
  },
};
async function applyUiLanguage() {
  const es = state.lang === 'es' && await loadUiDict();
  if (es && state.lang !== 'es') return;          // switched back while the dictionary loaded
  document.documentElement.lang = es ? 'es' : 'en';
  if (!es) {
    _uiObserver?.disconnect();
    _uiObserver = null;
    _uiWalk(document.body, _uiToEn);
    return;
  }
  _uiWalk(document.body, _uiToEs);
  if (_uiObserver) return;
  _uiObserver = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'childList') for (const n of m.addedNodes) _uiWalk(n, _uiToEs);
      else if (m.type === 'characterData') { if (!m.target.parentElement?.closest(UI_I18N_SKIP)) _uiTextNode(m.target); }
      else if (m.type === 'attributes' && !m.target.closest(UI_I18N_SKIP)) _uiElementAttrs(m.target);
    }
    _uiObserver?.takeRecords();                   // our own rewrites
  });
  _uiObserver.observe(document.body, {
    subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: UI_I18N_ATTRS,
  });
}

// v19.59: ?debug=1 keeps the API badge visible in its happy state
// (developer diagnostics). Read once at module-eval time — boot's
// encodeUrlState() strips unknown query params before later reads.
const _URL_DEBUG = (() => {
  try { return new URLSearchParams(location.search).get('debug') === '1'; }
  catch { return false; }
})();
function paintApiBadge(online, ms) {
  const host = $('#result-breakdown');
  if (!host) return;
  let badge = $('#api-badge');
  if (!badge) {
    badge = document.createElement('span');
    badge.id = 'api-badge';
    badge.className = 'rb-pill rb-api';
    host.appendChild(badge);
    host.hidden = false;
  }
  badge.textContent = online ? `API · ${ms} ms` : 'API · offline';
  badge.title = online
    ? `Connected to ${API_BASE}. JUR queries route through the API for instant search. Add ?api=0 to the URL to force local mode.`
    : state.scope === 'sp'
      ? `${API_BASE} unreachable. Special Procedures search requires the server index; retry the search to reconnect.`
      : `${API_BASE} unreachable. Using local FlexSearch (the JUR corpus is ~125 MB; first search may take ~60 s while it indexes).`;
  badge.classList.toggle('rb-api-offline', !online);
  // v19.59 (Hick's-law declutter): the "API · N ms" happy state is
  // developer diagnostics, not user-facing signal. Show the badge ONLY
  // when the API is offline — i.e. search silently fell back to local,
  // which the user genuinely should know. ?debug=1 forces it always.
  badge.hidden = online && !_URL_DEBUG;
}
// First-page render budget. v19.10: trimmed from 50 → 20 because each
// jurisprudence row carries enriched metadata (case name, articles, issues),
// which makes per-row paint heavier. Subsequent pages append on scroll.
const RESULT_FIRST_PAGE = 20;
const RESULT_PAGE_SIZE = 50;       // page size for subsequent appends
const RESULT_HARD_CAP  = 5000;     // safety net so a 26k-paragraph wildcard match doesn't blow up the DOM

// ─────────── URL state ───────────
// Short keys keep shareable URLs human-readable.
const URL_KEYS = { q: 'q', scope: 'scope', tb: 'tb', g: 'g', gm: 'gm', y1: 'y1', y2: 'y2', p: 'p', sort: 'sort', group: 'group', rt: 'rt', sup: 'sup', cy: 'cy', oc: 'oc', rk: 'rk', ar: 'ar', dt: 'dt', si: 'si', pi: 'pi', fn: 'fn', pre: 'pre', th: 'th', ap: 'ap', sdg: 'sdg', ro: 'ro', lang: 'lang' };

function documentIdForParagraphId(paraId) {
  if (!paraId) return null;
  const id = String(paraId);
  // v19.80: JUR paragraph ids are label-based, "<docId>:<label>". A colon
  // never occurs in a docId or a label, so the docId is everything before
  // the first one. GC / SP (and legacy JUR) ids stay positional "<docId>-NNNN".
  const colon = id.indexOf(':');
  const positional = colon > 0 ? id.slice(0, colon) : id.replace(/-\d{4}$/, '');
  if (state.documents.has(positional)) return positional;

  // A merged duplicate keeps its old id alive through alternativeIds
  // (e.g. the Narymbaev stub folded into ccpr-c-133-d-2904-2907-2016) —
  // resolve those before the prefix fallback.
  for (const d of state.documents.values()) {
    if (Array.isArray(d.alternativeIds) && d.alternativeIds.includes(positional)) return d.docId;
  }
  if (colon > 0) return null;

  // Defensive fallback for legacy/non-positional paragraph IDs: choose the
  // longest document-id prefix so similarly named documents cannot collide.
  let best = null;
  for (const docId of state.documents.keys()) {
    if (id.startsWith(`${docId}-`) && (!best || docId.length > best.length)) best = docId;
  }
  return best;
}

// True when paraId names a paragraph of docId, in either id scheme:
// positional "<docId>-NNNN" (GC, SP, legacy JUR) or "<docId>:<label>" (JUR).
function _paraIdInDoc(paraId, docId) {
  if (!paraId || !docId) return false;
  const id = String(paraId);
  return id.startsWith(docId + '-') || id.startsWith(docId + ':');
}

// v19.80: index a JUR paragraph's superseded ids (shard `legacyIds`: its old
// positional id plus any earlier label ids) so links and saved items made
// under them still land on it. Called wherever a JUR paragraph enters
// state.paragraphById. Returns how many ids were indexed.
function _registerLegacyParaIds(p) {
  const ids = p?.legacyIds || p?.legacy_ids;
  if (!p?.id || !Array.isArray(ids)) return 0;
  let n = 0;
  for (const old of ids) {
    if (old && old !== p.id) { state.paraIdAlias.set(old, p.id); n++; }
  }
  return n;
}

// v19.80: the one resolver for paragraph ids that come from outside this
// session — ?p= links, workspace bookmarks / notes / pins, citation, related
// and ask-source rows. JUR ids changed from positional to label-based in the
// 2026-10 re-ingest; GC and SP ids never change. Resolves to
//   - the id itself when it is a loaded paragraph or not a JUR id,
//   - the canonical id when the shard legacyIds or /api/paragraph know it,
//   - null when the old record was removed (not a paragraph of the
//     decision) — callers fall back to the document,
//   - the id unchanged when nothing is known (API offline, shard not yet
//     loaded); that outcome is not cached, so a later call can still win.
// The 9 MB paragraph-redirects.json is deliberately not loaded here.
const _paraIdResolving = new Map();   // id → in-flight Promise
async function resolveParagraphId(paraId) {
  if (!paraId) return paraId;
  const id = String(paraId);
  if (state.paragraphById.has(id)) return id;
  if (state.paraIdAlias.has(id)) return state.paraIdAlias.get(id);
  const doc = state.documents.get(documentIdForParagraphId(id) || '');
  if (doc?.type !== 'jur') return id;
  if (!apiEnabled() || state.apiOnline === false) return id;
  if (_paraIdResolving.has(id)) return _paraIdResolving.get(id);
  const run = (async () => {
    let canon;
    try {
      const body = await apiFetch(`/api/paragraph/${encodeURIComponent(id)}`);
      canon = body?.para_id || id;
      // Keep the body so a workspace row can show it before the shard loads.
      if (!state.paragraphById.has(canon)) state.paragraphById.set(canon, adaptApiHit(body));
    } catch (e) {
      if (e.status !== 404) return id;            // network / server error: retry later
      // `removed` may sit at the top level or inside FastAPI's `detail`.
      canon = (e.payload?.removed || e.detail?.removed) ? null : id;   // else remember the miss
    }
    state.paraIdAlias.set(id, canon);
    if (canon && canon !== id) _wsMigrateParaIds();
    return canon;
  })().finally(() => _paraIdResolving.delete(id));
  _paraIdResolving.set(id, run);
  return run;
}

function paragraphPermalink(para, { preserveSearch = false } = {}) {
  const paraId = para?.id;
  if (!paraId) return null;
  if (para?.type === 'rec') {
    // UHRI records open in the search dossier (no reader page): scope + id.
    const url = new URL(window.location.pathname, window.location.origin);
    url.searchParams.set(URL_KEYS.scope, 'rec');
    url.searchParams.set(URL_KEYS.p, paraId);
    return url;
  }
  const docId = para?.docId || documentIdForParagraphId(paraId);
  const url = preserveSearch
    ? new URL(window.location.href)
    : new URL(window.location.pathname, window.location.origin);
  url.searchParams.set(URL_KEYS.p, paraId);
  if (docId) url.hash = `documents/${encodeURIComponent(docId)}`;
  return url;
}

// Whole-document permalink — what a document-level citation points at, and
// the fallback share URL when no paragraph is active.
function documentPermalink(doc) {
  const docId = doc?.docId;
  if (!docId) return null;
  const url = new URL(window.location.pathname, window.location.origin);
  if (doc.type === 'rec') {
    // A UHRI pseudo-document is the search narrowed to its mechanism, State
    // and year — the records endpoint has no per-document filter.
    url.searchParams.set(URL_KEYS.scope, 'rec');
    if (doc.committee) url.searchParams.set(URL_KEYS.tb, doc.committee);
    const first = (doc.countryList && doc.countryList[0]) || doc.country;
    if (first) url.searchParams.set(URL_KEYS.cy, first);
    if (doc.year) { url.searchParams.set(URL_KEYS.y1, doc.year); url.searchParams.set(URL_KEYS.y2, doc.year); }
    return url;
  }
  url.hash = `documents/${encodeURIComponent(docId)}`;
  return url;
}

function upgradeLegacyParagraphLink() {
  const url = new URL(window.location.href);
  const paraId = url.searchParams.get(URL_KEYS.p);
  if (!paraId || url.hash.startsWith('#documents/')) return;
  const docId = documentIdForParagraphId(paraId);
  if (!docId) return;
  // A paragraph of a merged duplicate resolves through alternativeIds to
  // another document id; rewrite the pinpoint onto that id too, or the
  // later prefix check discards it and the reader opens at the top.
  const positional = _docIdFromParaId(paraId);
  if (positional && positional !== docId) {
    url.searchParams.set(URL_KEYS.p, docId + paraId.slice(positional.length));
  }
  // A superseded JUR id ("<docId>-NNNN" or an earlier label) keeps its
  // docId, so routing it to the document is enough here; openDocReader
  // swaps in the canonical id once the shard (and its legacyIds) is in.
  url.hash = `documents/${encodeURIComponent(docId)}`;
  history.replaceState(null, '', url.toString());
}

function encodeUrlState() {
  if (!state.facets) return;
  const u = new URLSearchParams();
  // v19.50.1 (audit Step 3.C): preserve the explicit `?api=0|1` opt-in.
  // It's not part of URL_KEYS (the encoder otherwise rebuilds from
  // state) but it's user-set and must survive the boot-time canonical
  // URL rewrite — without this, `?api=1` was stripped before pingApi()
  // ran, so apiEnabled() fell through to the localhost-disable branch
  // and the API badge / api-mode tests never observed any traffic.
  const incomingApi = new URLSearchParams(window.location.search).get('api');
  if (incomingApi === '0' || incomingApi === '1') u.set('api', incomingApi);
  if (state.query) u.set(URL_KEYS.q, state.query);
  if (state.scope !== 'gc') u.set(URL_KEYS.scope, state.scope);
  if (state.filters.committees.size) u.set(URL_KEYS.tb, [...state.filters.committees].join('|'));
  if (state.filters.labels.size) u.set(URL_KEYS.g, [...state.filters.labels].join('|'));
  if (state.filters.labelsMode !== 'any') u.set(URL_KEYS.gm, state.filters.labelsMode);
  if (state.filters.yearMin != null && state.filters.yearMin !== state.facets.years.min) {
    u.set(URL_KEYS.y1, state.filters.yearMin);
  }
  if (state.filters.yearMax != null && state.filters.yearMax !== state.facets.years.max) {
    u.set(URL_KEYS.y2, state.filters.yearMax);
  }
  // Result-display preferences (sort, group) and the active-paragraph
  // anchor (p) NO LONGER go in the URL by default for the SEARCH view
  // — sort/group are user prefs → localStorage, active paragraph is
  // per-session. The URL stays neutral on fresh search loads.
  //
  // EXCEPTION: when the hash is `#documents/<docId>`, `?p=<paraId>` IS
  // the legitimate share param (the docs reader's deep-link target).
  // Preserve it through the canonical URL rewrite — otherwise a
  // hard-navigate from `openInDocReader()` lands on a URL whose `?p=`
  // gets wiped by encodeUrlState before the docs reader can act on
  // it (smoke 9 flake root cause). Mirrors the v19.50.1 fix in
  // applyUrlState that preserves state.activeId for docs-view hashes.
  const hashNow = window.location.hash || '';
  const docMatch = hashNow.match(/^#documents\/(.+)$/);
  const docHashId = docMatch ? decodeURIComponent(docMatch[1]) : null;
  const incomingP = new URLSearchParams(window.location.search).get('p');
  if (docHashId && incomingP && _paraIdInDoc(incomingP, docHashId)) {
    u.set(URL_KEYS.p, incomingP);
  }
  if (state.filters.reportTypes.size) u.set(URL_KEYS.rt, [...state.filters.reportTypes].join('|'));
  if (state.filters.countries.size) u.set(URL_KEYS.cy, [...state.filters.countries].join('|'));
  // v19.46: outcome filter (JUR-only). Encoded as pipe-separated values.
  if (state.filters.outcomes.size) u.set(URL_KEYS.oc, [...state.filters.outcomes].join('|'));
  if (state.filters.decisionTypes.size) u.set(URL_KEYS.dt, [...state.filters.decisionTypes].join('|'));
  if (state.filters.substantiveIssues.size) u.set(URL_KEYS.si, [...state.filters.substantiveIssues].join('|'));
  if (state.filters.proceduralIssues.size) u.set(URL_KEYS.pi, [...state.filters.proceduralIssues].join('|'));
  // Recommendations (UHRI) filters.
  if (state.filters.recThemes.size) u.set(URL_KEYS.th, [...state.filters.recThemes].join('|'));
  if (state.filters.recGroups.size) u.set(URL_KEYS.ap, [...state.filters.recGroups].join('|'));
  if (state.filters.recSdgs.size) u.set(URL_KEYS.sdg, [...state.filters.recSdgs].join('|'));
  if (state.filters.recOnly) u.set(URL_KEYS.ro, '1');
  // A UHRI record has no reader page, so its share link is the search view
  // carrying the record id; keep it in the URL while the record is open.
  if (state.scope === 'rec' && state.activeId && state.activeId.startsWith('rec-')) u.set(URL_KEYS.p, state.activeId);
  // v19.47: rights-keywords + article-cited filters (JUR-only).
  if (state.filters.rightsKeywords.size) u.set(URL_KEYS.rk, [...state.filters.rightsKeywords].join('|'));
  if (state.filters.articles.size) u.set(URL_KEYS.ar, [...state.filters.articles].join('|'));
  if (state.filters.showSuperseded) u.set(URL_KEYS.sup, '1');
  // v19.63 (P1 audit): when a query is active, ALWAYS encode the
  // footnote/preamble toggles. They change the result set, and a copied
  // link that omits them silently inherits the recipient's saved
  // preference — two researchers "sharing the same search" could see
  // different counts. Without a query the toggles are inert, so URLs on
  // the browse view stay short.
  if (state.query && state.query.trim()) {
    u.set(URL_KEYS.fn, state.searchInFootnotes === true ? '1' : '0');
    u.set(URL_KEYS.pre, state.searchInPreamble === false ? '0' : '1');
  } else {
    if (state.searchInFootnotes === true) u.set(URL_KEYS.fn, '1');
    if (state.searchInPreamble === false) u.set(URL_KEYS.pre, '0');
  }
  if (state.lang === 'es') u.set(URL_KEYS.lang, 'es');
  const qs = u.toString();
  // v17: preserve the hash — the docs reader relies on "#documents/<docId>"
  // to remember which document is open. Earlier versions silently stripped
  // it which made deep links unsharable.
  const hash = window.location.hash || '';
  const next = (qs ? `${window.location.pathname}?${qs}` : window.location.pathname) + hash;
  history.replaceState(null, '', next);
}

// `?y1=abc` used to parse to NaN and then persist as `y1=NaN`.
function _intParam(value) {
  const n = parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : null;
}

function decodeUrlState() {
  const u = new URLSearchParams(window.location.search);
  const split = (key) => (u.get(URL_KEYS[key]) || '').split('|').filter(Boolean);
  return {
    query: u.get(URL_KEYS.q) || '',
    scope: u.get(URL_KEYS.scope) || 'gc',
    committees: split('tb'),
    labels: split('g'),
    labelsMode: u.get(URL_KEYS.gm) === 'all' ? 'all' : 'any',
    yearMin: _intParam(u.get(URL_KEYS.y1)),
    yearMax: _intParam(u.get(URL_KEYS.y2)),
    resultSort: u.get(URL_KEYS.sort) || 'relevance',
    // resultGroup: leave undefined when no URL key is present so the
    // boot-time auto-default ("documents" on jurisprudence, "paragraphs"
    // elsewhere) wins. An explicit value freezes the user's choice.
    resultGroup: u.get(URL_KEYS.group) || null,
    activeId: u.get(URL_KEYS.p) || null,
    reportTypes: split('rt'),
    countries: split('cy'),
    outcomes: split('oc'),
    decisionTypes: split('dt'),
    substantiveIssues: split('si'),
    proceduralIssues: split('pi'),
    recThemes: split('th'),
    recGroups: split('ap'),
    recSdgs: split('sdg'),
    recOnly: u.get(URL_KEYS.ro) === '1',
    rightsKeywords: split('rk'),
    articles: split('ar'),
    showSuperseded: u.get(URL_KEYS.sup) === '1',
    // Omitted = OFF (default). Only 'fn=1' turns footnote search ON.
    searchInFootnotes: u.get(URL_KEYS.fn) === '1',
    searchInFootnotesUrl: u.has(URL_KEYS.fn),     // explicit URL signal
    // Same semantics for preambles.
    searchInPreamble: u.get(URL_KEYS.pre) !== '0',
    searchInPreambleUrl: u.has(URL_KEYS.pre),
    lang: u.get(URL_KEYS.lang),
  };
}

// Debounced URL update — fires after a burst of state changes.
let urlUpdateTimer = null;
function scheduleUrlUpdate() {
  clearTimeout(urlUpdateTimer);
  urlUpdateTimer = setTimeout(encodeUrlState, 250);
}

// ─────────── Loader ───────────
const loader = $('#loader');
const loaderFill = $('#loader-fill');
const loaderMsg = $('#loader-msg');
function setProgress(pct, msg) {
  const w = `${Math.min(100, Math.max(0, pct))}%`;
  loaderFill.style.width = w;
  if (msg) loaderMsg.textContent = msg;
  // Mirror progress on the masthead folio's thin bar so the
  // user sees forward motion even after the splash loader has faded.
  const folioFill = document.getElementById('mast-folio-bar-fill');
  if (folioFill) folioFill.style.width = w;
}
function hideLoader() {
  loader.classList.add('hidden');
  setTimeout(() => loader.remove(), 300);
}

// v19.6 (B3): theme preference is restored synchronously, BEFORE
// boot() awaits anything, so users on dark mode don't see a
// light-mode flash while corpus.json downloads.
(function restoreThemePref() {
  try {
    const saved = localStorage.getItem('unhrdb_theme_v1');
    if (saved === 'dark' || saved === 'light') {
      document.documentElement.setAttribute('data-theme', saved);
    }
  } catch {}
})();

// ─────────── Boot ───────────
async function boot() {
  try {
    setProgress(5, 'Fetching manifest…');
    const manifest = await fetchJson(`${DATA_BASE}manifest.json`);
    state.manifest = manifest;
    paintMastFolio(manifest);

    // Only the small metadata files load on boot
    // (manifest + documents.json + facets.json + JUR meta = ~1 MB).
    // The 25 MB corpus.json + FlexSearch index build are deferred to
    // ensureCorpusReady(), which runs in the background on desktop
    // (kicked off after first paint) and lazily on mobile (on first
    // user interaction). Stops mobile devices from OOM-crashing
    // during initial JSON.parse and gives every device a fast paint.
    setProgress(15, 'Loading metadata in parallel…');
    const docsPromise   = fetchJson(`${DATA_BASE}documents.json`);
    const facetsPromise = fetchJson(`${DATA_BASE}facets.json`);
    const jurPromise    = loadJurMetadata();

    const docs = await docsPromise;
    docs.forEach(d => state.documents.set(d.docId, d));

    setProgress(30, 'Loading facets…');
    state.facets = await facetsPromise;
    state.baseFacets = state.facets;

    setProgress(38, 'Checking jurisprudence…');
    await jurPromise;
    state.facets = mergeJurFacets(state.baseFacets);
    paintMastFolio(manifest);

    setProgress(80, 'Wiring interface…');
    paintScopeCounts();
    initYearRange();
    // Old citations used a bare `?p=<paragraphId>`. Upgrade them before URL
    // state is decoded so the canonicaliser preserves the paragraph anchor.
    upgradeLegacyParagraphLink();
    applyUrlState(decodeUrlState());     // restore from ?q=…&scope=…&tb=… etc.
    if (state.lang === 'es' && !(await ensureSpanishReady())) state.lang = 'en';
    // Rewrite the address bar with the canonical URL so
    // legacy params (?p=…&sort=…&group=…) drop off after they've been
    // applied (or ignored). Keeps the URL neutral on a fresh load and
    // clears stale per-session state from previous reloads.
    encodeUrlState();
    paintCommitteeFilter(state.scope);
    paintLabelFilter();
    paintReportTypeFilter();
    paintStatusFilter();
    paintCountryFilter();
    paintOutcomeFilter();
    paintJurDocFilters();
    paintRightsFilter();
    paintArticleFilter();
    syncReportTypeFilterVisibility();
    syncCountryFilterVisibility();
    syncOutcomeFilterVisibility();
    syncJurDocFiltersVisibility();
    syncRightsFilterVisibility();
    syncArticleFilterVisibility();
    syncStatusFilterVisibility();
    syncRecFiltersVisibility();
    syncFiltersToDom();                  // checkboxes, chips and ANY/ALL toggle visuals
    bindUI();
    bindRecFilterControls();
    loadRecVocab();                      // small static file; fills the scope count and the rail
    bindRouter();
    bindTour();                          // v19.43: first-visit tour controller
    bindLangSwitch();                    // EN | ES — language of the General Comment texts
    initDossierResizer();                // v15: drag handle + persisted width
    initDossierFontPref();               // v15: restore S/M/L preference
    state.apiPingPromise = pingApi();    // v19.11: stashed so the first JUR runSearch can await it briefly
    paintDiffTray();                     // restore pinned-tray on reload
    paintWorkspaceBadge();
    setView(viewFromHash());             // honor the initial hash

    setProgress(100, 'Ready.');
    setTimeout(hideLoader, 250);

    // Initial GA4 pageview is fired by setView(...)
    // above (which we just called to honor the URL hash). Subsequent
    // navigations are tracked from setView + the hashchange listener.

    // v19.58: memory tiers.
    //  • <1 GB devices can't run even the lightweight path → hard
    //    "use a desktop" fallback, skip the corpus load entirely.
    //  • iOS / <2 GB devices → lite mode: load the corpus but SKIP the
    //    FlexSearch index (its hundreds-of-MB build OOM-crashed the tab
    //    — "A problem repeatedly occurred" on iOS Safari) and use a
    //    linear-scan search instead. Set before ensureCorpusReady().
    if (isTinyMemoryDevice()) {
      paintLowMemoryFallback();
      return;
    }
    state.liteMode = isLiteSearchDevice();
    if (state.liteMode) {
      document.body.classList.add('is-lite-mode');
      const liteNote = document.getElementById('lite-note');
      if (liteNote) liteNote.hidden = false;
      console.info('[unhrdb] lite mode — FlexSearch index skipped, linear-scan search active');
    }

    // Corpus pre-warm. Desktop uses requestIdleCallback
    // so the browser parses the corpus in an idle slot (post-paint,
    // not stealing CPU from the user's first scroll). Mobile sticks
    // to a short setTimeout — idle callbacks on iOS Safari are
    // unreliable. Either way the load is post-loader so the heavy
    // JSON.parse runs after the UI has already composed.
    const _kickCorpusLoad = () => {
      ensureCorpusReady().catch(e => console.warn('Background corpus load failed:', e));
    };
    if (!isMobileViewport() && typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(_kickCorpusLoad, { timeout: 2000 });
    } else {
      setTimeout(_kickCorpusLoad, 100);
    }

    runSearch();   // awaits ensureCorpusReady internally; renders lede status while waiting

    // Auto-focus the search input on initial paint, but ONLY
    // when the user is on the search view AND there's no query already
    // (URL deep-link or restored from previous session).  Avoids
    // hijacking focus from any deep-linked active paragraph.
    if (state.view === 'search' && !state.query) {
      setTimeout(() => {
        const q = document.getElementById('q');
        // Don't steal focus if the user has already started interacting
        // with another control during the boot sequence.
        if (q && document.activeElement === document.body) {
          q.focus({ preventScroll: true });
        }
      }, 350);  // after the loader fades out
    }

    // First-visit welcome card.  Only shown if the user hasn't
    // seen it before and is on the search view.
    if (state.view === 'search' && !state.query) {
      maybeShowWelcomeCard();
    }
  } catch (err) {
    loaderMsg.textContent = `Failed to load: ${err.message}`;
    loaderMsg.style.color = 'var(--garnet)';
    console.error(err);
  }
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return res.json();
}

async function loadJurMetadata() {
  try {
    state.jur.manifest = await fetchJson(`${JUR_BASE}manifest.json`);
    state.jur.facets = await fetchJson(`${JUR_BASE}facets.json`);
    let docs;
    try {
      docs = await fetchJson(`${JUR_BASE}documents-lite.json`);
    } catch {
      docs = await fetchJson(`${JUR_BASE}documents.json`);
    }
    docs.forEach(d => state.documents.set(d.docId, normalizeJurDocument(d)));
  } catch (err) {
    state.jur.error = err;
    console.warn('Jurisprudence unavailable:', err);
  }
}

// v16: a single source of truth for "what to call this document on a result
// row / dossier folio / workspace row". Folds the body / mandate prefix into
// the title so search results don't all start with the same words.
//
// Format:
//   GC :   "<COMMITTEE> · <nameShort>"            e.g. "CAT · GC1: Implementation of Art. 3…"
//   JUR:   "<TREATY> · <signature> · <country>"   e.g. "CRPD · 103/2022 · Spain"
//   SP :   "<MANDATE> · <nameShort>"              e.g. "Religion · Elimination of all forms… (1995)"
//   else:  fall back to nameShort / name / docId.
function formatDocHeadline(doc, { compact = false } = {}) {
  if (!doc) return '';
  const baseTitle = displayDocTitle(doc);
  if (doc.type === 'gc') {
    const body = doc.committee || (doc.committees?.[0]) || '';
    return body ? `${body} · ${baseTitle}` : baseTitle;
  }
  if (doc.type === 'jur') {
    const treaty = doc.treaty || doc.committee || '';
    const sig = doc.signature || doc.symbol || '';
    const country = doc.country || '';
    const parts = [treaty, sig, country].filter(Boolean);
    if (compact) return parts.join(' · ');
    // Promote the case title (often "Communication Nº X: outcome") only when
    // we actually have one — otherwise the parts are sufficient.
    const caseTitle = publicDocTitle(doc);
    return caseTitle && caseTitle !== sig
      ? `${treaty} · ${sig}${country ? ` · ${country}` : ''} — ${caseTitle}`
      : parts.join(' · ');
  }
  if (doc.type === 'sp') {
    // Lead with the mandate, the way the GC branch leads with the committee.
    // `doc.mandate` holds the individual mandate holder, not the mandate, so
    // it belongs in the meta row rather than in front of the title.
    const mandate = doc.committee || '';
    return mandate ? `${mandate} · ${baseTitle}` : baseTitle;
  }
  if (doc.type === 'rec') {
    const body = doc.committee || '';
    return body ? `${body} · ${baseTitle}` : baseTitle;
  }
  return baseTitle;
}

function yearFromDate(value) {
  const matches = String(value || '').match(/\b(?:19|20)\d{2}\b/g);
  return matches?.length ? Number(matches[matches.length - 1]) : null;
}

function plausibleDecisionYear(value) {
  const year = Number(value);
  return Number.isInteger(year) && year >= 1900 && year <= new Date().getFullYear()
    ? year
    : null;
}

function canonicalAdoptionDate(d) {
  for (const value of [d?.jurisDecisionDate, d?.juris_decision_date, d?.adoptionDate, d?.adoption_date]) {
    const year = yearFromDate(value);
    if (value && plausibleDecisionYear(year)) return value;
  }
  return '';
}

function documentResearchYear(d) {
  if (d?.type === 'jur') {
    return plausibleDecisionYear(yearFromDate(d.jurisDecisionDate || d.juris_decision_date))
      ?? plausibleDecisionYear(d.adoptionYear ?? d.adoption_year)
      ?? plausibleDecisionYear(yearFromDate(d.adoptionDate || d.adoption_date))
      ?? d.year
      ?? null;
  }
  return d?.year ?? d?.adoptionYear ?? d?.adoption_year ?? null;
}

function normalizeJurDocument(d) {
  const title = publicDocTitle(d);
  return {
    ...d,
    type: 'jur',
    committee: d.committee || d.treaty,
    committees: d.committees || (d.treaty ? [d.treaty] : []),
    // v19.46: preserve original caseName (full long form for compound
    // joint-communications). The previous implementation always set
    // `caseName: title` which clobbered the long form with the display
    // string — silently breaking any consumer that needed the canonical
    // applicant list (e.g. the new "Full applicant list" disclosure).
    name: d.name || title,
    nameShort: d.nameShort || title,
    title: d.title || title,
    caseName: d.caseName || title,
    signature: d.signature || d.symbol || '',
    year: documentResearchYear({ ...d, type: 'jur' }),
    communicationYear: d.communicationYear ?? d.communication_year ?? d.year ?? null,
    adoptionYear: plausibleDecisionYear(yearFromDate(d.jurisDecisionDate))
      ?? plausibleDecisionYear(d.adoptionYear ?? d.adoption_year)
      ?? plausibleDecisionYear(yearFromDate(d.adoptionDate)),
    adoptionDate: canonicalAdoptionDate(d),
  };
}

function isPlaceholderTitle(value) {
  return String(value || '').trim().toLowerCase() === 'english title';
}

function fallbackJurTitle(doc) {
  const parts = [doc?.signature || doc?.symbol || doc?.docId];
  if (doc?.country) parts.push(doc.country);
  return parts.filter(Boolean).join(' · ') || doc?.docId || '';
}

function publicDocTitle(doc) {
  if (!doc) return '';
  if (doc.type !== 'jur') return doc.nameShort || doc.name || doc.title || doc.docId || '';
  // v19.46: prefer caseNameDisplay (the "First applicant et al. v. State"
  // form) over the full caseName for compound joint-communications. The
  // long form stays available on the doc record for citation/details.
  for (const key of ['caseNameDisplay', 'caseName', 'title', 'nameShort', 'name']) {
    const value = doc[key];
    if (value && !isPlaceholderTitle(value)) return value;
  }
  return fallbackJurTitle(doc);
}

const SOURCE_PROFILES = Object.freeze({
  gc: {
    label: 'General Comment',
    dateLabel: 'Adopted',
    legalCharacter: 'Authoritative treaty-body interpretation of a human rights treaty; not a judgment and not formally binding as such.',
  },
  jur: {
    label: 'Treaty-body decision',
    dateLabel: 'Decision adopted',
    legalCharacter: 'Outcome of an individual communication examined by a UN treaty body. Its legal weight depends on the applicable procedure and jurisdiction.',
  },
  sp: {
    label: 'Special Procedures report',
    dateLabel: 'Issued',
    legalCharacter: 'Independent expert or mandate-holder report; not a court judgment or a treaty-body decision.',
  },
  rec: {
    label: 'Recommendation to a State',
    dateLabel: 'Published',
    legalCharacter: 'Concluding observation, Universal Periodic Review or country-visit recommendation addressed to one State. It applies the standards to that State’s situation and is not binding as such; the text and its theme / affected-persons / SDG tags come from the OHCHR Universal Human Rights Index.',
  },
});

function sourceProfile(type) {
  return SOURCE_PROFILES[type] || SOURCE_PROFILES.gc;
}

// The date line under a document title / on a result card. Jurisprudence
// records without a known decision date used to fall back to `year`, which
// for a communication is the year it was REGISTERED (No. 3260/2018 → 2018),
// so the reader announced "Decision adopted 2018" for Views adopted in
// 2024. Say only what the record supports.
// `full` keeps the day-month-year form (reader header); result cards pass
// false and get the year alone.
function documentDateText(doc, profile, fallbackYear, { full = true } = {}) {
  const p = profile || sourceProfile(doc?.type);
  if (doc?.type === 'jur') {
    const decided = plausibleDecisionYear(yearFromDate(doc.jurisDecisionDate || doc.juris_decision_date))
      ?? plausibleDecisionYear(doc.adoptionYear ?? doc.adoption_year)
      ?? plausibleDecisionYear(yearFromDate(doc.adoptionDate || doc.adoption_date));
    if (decided) return `${p.dateLabel} ${full && doc.adoptionDate ? doc.adoptionDate : decided}`;
    const registered = doc.communicationYear ?? doc.year ?? fallbackYear;
    return registered ? `Communication registered ${registered}` : '';
  }
  if (full && doc?.adoptionDate) return `${p.dateLabel} ${doc.adoptionDate}`;
  const year = doc?.year ?? fallbackYear;
  return year ? `${p.dateLabel} ${year}` : '';
}

function documentStatusDetails(doc) {
  if (!doc) return null;
  // A GC the committee has published only in Spanish so far (CED/C/GC/2): the stored text is the
  // Spanish original in both language modes until the English translation replaces it.
  if (doc.textLanguage === 'es') {
    return {
      label: 'Spanish original only',
      tone: 'revised',
      note: 'The Committee has so far published this general comment only in Spanish (advance unedited version). UNHRDB shows the Spanish text in both language modes; the English translation will replace it here once published.',
      source: doc.link || '',
    };
  }
  if (doc.status === 'superseded') {
    const replacement = doc.supersededBy ? ` by ${doc.supersededBy}` : '';
    return {
      label: 'Superseded',
      tone: 'superseded',
      note: `This text has been superseded${replacement}. Do not rely on it as the current interpretation without checking the replacement and official source.`,
      source: doc.statusSource || '',
    };
  }
  if (doc.status === 'revised') {
    return {
      label: 'Revised',
      tone: 'revised',
      note: 'This is a revised text. Cite the revision symbol shown and verify that you are not relying on an earlier version.',
      source: doc.statusSource || '',
    };
  }
  if (doc.status === 'corrected') {
    return {
      label: 'Corrected text',
      tone: 'corrected',
      note: 'This record incorporates an official corrigendum. Cite the corrected symbol shown and use this text rather than the uncorrected version.',
      source: doc.statusSource || '',
    };
  }
  if (doc.updatedBy) {
    return {
      label: 'Updated guidance',
      tone: 'updated',
      note: `This text remains relevant, but its guidance was complemented and updated by ${doc.updatedBy}. Read and cite the documents together where the later guidance applies.`,
      source: doc.relationshipSource || '',
    };
  }
  if (doc.supplementedBy) {
    return {
      label: 'Supplemented',
      tone: 'supplemented',
      note: `This text has an official addendum, ${doc.supplementedBy}. Check the addendum for later or additional guidance before relying on this text alone.`,
      source: doc.relationshipSource || '',
    };
  }
  if (!doc.status || doc.status === 'final') return null;
  return {
    label: String(doc.status),
    tone: 'other',
    note: `Document status: ${doc.status}. Verify the status against the official source before relying on it.`,
    source: doc.statusSource || '',
  };
}

// Special Procedures reports whose text does not come from the Word file on
// UN Documents: re-cut from the PDF layout, still as first extracted, or recent
// reports whose Word file is not out yet (rebuilt once it is).
// The shares are from the automated integrity check (September 2026).
function spTextBannerHtml(doc, sourceUrl) {
  if (doc?.type !== 'sp' || doc.textSource === 'documents.un.org docx') return '';
  const pdf = sourceUrl ? `<a href="${escape(sourceUrl)}" target="_blank" rel="noopener">original PDF</a>` : 'original PDF';
  if (doc.textSource === 'documents.un.org pdf (docx pending)') {
    return `<aside class="docs-reader-ocr-banner ocr-banner-cleaned sp-text-banner" role="note">
      <span class="ocr-banner-tag">FROM PDF</span>
      <div class="ocr-banner-body"><strong>A recent report: UN Documents has not yet published its Word file, so the text comes from the PDF.</strong>
        Footnotes and headings may be incomplete until it is rebuilt from the Word file; check quotations against the ${pdf}.</div>
    </aside>`;
  }
  const recut = doc.textSource === 'documents.un.org pdf (layout)';
  return `<aside class="docs-reader-ocr-banner ocr-banner-${recut ? 'cleaned' : 'raw'} sp-text-banner" role="note">
      <span class="ocr-banner-tag">${recut ? 'FROM PDF' : 'PDF · UNREVIEWED'}</span>
      <div class="ocr-banner-body">${recut
        ? `<strong>No Word file exists for this report, so its text was re-cut from the PDF layout.</strong>
           In such reports about one paragraph in nine may still show a slip — often OCR in older scans.`
        : `<strong>This report still carries its original PDF extraction.</strong>
           About one paragraph in six may be cut short or have a heading or footnote run into it.`}
        We are working on it; check quotations against the ${pdf}.</div>
    </aside>`;
}

function legalStatusWarningHtml(doc, className = '') {
  const status = documentStatusDetails(doc);
  if (!status) return '';
  return `<aside class="legal-status-warning ${status.tone} ${className}" role="note">
    <span class="folio">${escape(status.label)}</span>
    <p>${escape(status.note)}</p>
    ${status.source ? `<a href="${escape(status.source)}" target="_blank" rel="noopener">Official status source ↗</a>` : ''}
  </aside>`;
}

function currentRelationshipHtml(doc, className = '') {
  if (!doc) return '';
  let label = '';
  let note = '';
  if (doc.supersedes) {
    const values = Array.isArray(doc.supersedes) ? doc.supersedes : [doc.supersedes];
    label = 'Supersedes earlier guidance';
    note = `This is the current replacement for ${values.join(' and ')}.`;
  } else if (doc.updates) {
    label = 'Updates earlier guidance';
    note = `This document complements and updates ${doc.updates}; the documents should be read together.`;
  } else if (doc.supplements) {
    label = 'Official addendum';
    note = `This document supplements ${doc.supplements}.`;
  }
  if (!label) return '';
  return `<aside class="dossier-authority-note relationship-note ${className}" role="note">
    <span class="folio">${escape(label)}</span>
    <p>${escape(note)}</p>
  </aside>`;
}

// OHCHR's retired document surfaces: tbinternet went behind a permanent
// Cloudflare 520 in August 2026 and juris.ohchr.org only ever served a chooser
// page. UN Documents carries the same texts under a stable symbol-addressed URL,
// so a stored link to either of these is worth less than one rebuilt from the
// symbol. docstore.ohchr.org is NOT here: its FilesHandler links are the only
// copy of the pre-2000 communications UN Documents never indexed, and the
// September 2026 re-keying was repaired record by record (validate_links.py
// checks them by content type, since dead tokens answer 200 with an HTML page).
const STALE_SOURCE_HOSTS = new Set(['tbinternet.ohchr.org', 'juris.ohchr.org']);

// Signatures carry things UN Documents doesn't index: a locator into a
// compilation ("HRI/GEN/1/Rev.9 (Vol. I) p. 181"), a stray dot
// ("CCPR/C/21/Rev.1./Add.9"), or a joint form naming both committees. Reduce to
// the symbol of the document that actually holds the text.
function unDocsSymbol(signature) {
  let s = String(signature || '').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  s = s.replace(/\.\s*\//g, '/');
  s = s.replace(/\/(Add|Rev|Corr|Amend|Suppl)\.\s+(?=\d)/gi, '/$1.');
  // Leading whitespace is required so a locator is only stripped when it is a
  // separate token — otherwise "Supp.2" reads as a page reference.
  let prev;
  do {
    prev = s;
    s = s.replace(/[,;]?\s+(?:annex\s+[IVXLC\d]+|chap(?:ter|\.)?\s*[\dIVXLC]+|pp?\.?\s*\d+)$/i, '')
      .trim().replace(/[,;]$/, '');
  } while (s !== prev);
  // Joint comments are issued under each committee's own symbol, dash-joined
  // ("CEDAW/…–CRC/…") or comma-joined ("CRC/C/GC/22, CMW/C/GC/3"). Either way
  // UN Documents indexes the parts, not the pair.
  for (const sep of [/-(?=[A-Z]{2,}\/)/, /\s*,\s*(?=[A-Z]{2,}\/)/]) {
    const parts = s.split(sep);
    if (parts.length > 1) s = parts[0].trim();
  }
  return s;
}

function unDocsUrl(signature) {
  const symbol = unDocsSymbol(signature);
  if (!symbol) return '';
  return `https://docs.un.org/en/${symbol.split('/').map(encodeURIComponent).join('/')}`;
}

function officialSourceUrl(doc) {
  if (!doc) return '';
  const link = String(doc.link || '').trim();
  const signature = String(doc.signature || doc.symbol || '').trim();
  let host = '';
  try { host = link ? new URL(link).hostname.toLowerCase() : ''; } catch {}

  // A stored UN Documents link wins over anything derived here: validate_links.py
  // resolves each one through the access API, so it also covers the records UN
  // Documents indexes under something other than the signature we display.
  if (host === 'un.org' || host.endsWith('.un.org')) return link;

  // Rebuild anything on a dead or retired surface. Other ohchr.org pages — the
  // mandate pages a couple of SP records point at — are left alone.
  if (!link || host === 'undocs.org' || STALE_SOURCE_HOSTS.has(host)) {
    return unDocsUrl(signature) || link;
  }
  if (host === 'ohchr.org' || host.endsWith('.ohchr.org')) return link;
  return unDocsUrl(signature) || link;
}

function jurCommitteeFacets() {
  const treaties = state.jur.facets?.treaties || [];
  const paraTotal = state.jur.manifest?.counts?.paragraphs;
  return treaties.map(item => ({
    value: item.value,
    count: treaties.length === 1 && paraTotal ? paraTotal : item.count,
  }));
}

function jurTreatyLabel({ compact = false } = {}) {
  const treaties = (state.jur.facets?.treaties || []).map(item => item.value).filter(Boolean);
  if (!treaties.length) return 'jurisprudence';
  if (compact && treaties.length > 1) return `${treaties.length} bodies`;
  if (treaties.length <= 3) return treaties.join(' + ');
  return `${treaties.length} treaty bodies`;
}

function mergeFacetItems(...lists) {
  const byValue = new Map();
  for (const list of lists) {
    for (const item of list || []) {
      byValue.set(item.value, (byValue.get(item.value) || 0) + (item.count || 0));
    }
  }
  return [...byValue.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => (b.count - a.count) || a.value.localeCompare(b.value));
}

function mergeYearFacet(base, jur) {
  if (!jur?.years) return base.years;
  const hist = new Map();
  for (const item of base.years.histogram || []) hist.set(item.year, (hist.get(item.year) || 0) + item.count);
  for (const item of jur.years.histogram || []) hist.set(item.year, (hist.get(item.year) || 0) + item.count);
  return {
    min: Math.min(base.years.min, jur.years.min),
    max: Math.max(base.years.max, jur.years.max),
    histogram: [...hist.entries()].sort((a, b) => a[0] - b[0]).map(([year, count]) => ({ year, count })),
  };
}

function jurResearchYearFacet() {
  const histogram = new Map();
  for (const doc of state.documents.values()) {
    if (doc.type !== 'jur' || !doc.year) continue;
    histogram.set(doc.year, (histogram.get(doc.year) || 0) + 1);
  }
  const rows = [...histogram.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, count]) => ({ year, count }));
  return rows.length
    ? { min: rows[0].year, max: rows[rows.length - 1].year, histogram: rows }
    : state.jur.facets?.years;
}

// Document-level facet from the case catalogue (documents-lite carries the
// juris.ohchr.org taxonomy on every case record).
function jurDocFacet(field) {
  const counts = new Map();
  for (const d of state.documents.values()) {
    if (d.type !== 'jur') continue;
    const v = d[field];
    for (const x of (Array.isArray(v) ? v : (v ? [v] : []))) counts.set(x, (counts.get(x) || 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value)));
}

function mergeJurFacets(base) {
  if (!base || !state.jur.facets) return base;
  return {
    ...base,
    committees: mergeFacetItems(base.committees, jurCommitteeFacets()),
    labels: mergeFacetItems(base.labels, state.jur.facets.labels),
    years: mergeYearFacet(base, { years: jurResearchYearFacet() }),
    // v19.46: surface JUR-only facets through state.facets so the
    // outcome filter (and other JUR-specific UIs) can read them at
    // the same level as the GC facets. GC's facet object lacks these
    // keys entirely; we add them when JUR loads so they appear
    // alongside committees/labels/years.
    outcomes: state.jur.facets.outcomes || [],
    outcomesDetailed: state.jur.facets.outcomesDetailed || [],
    decisionTypes: jurDocFacet('jurisDecisionType'),
    substantiveIssues: jurDocFacet('jurisSubstantiveIssues'),
    proceduralIssues: jurDocFacet('jurisProceduralIssues'),
    rightsKeywords: state.jur.facets.rightsKeywords || [],
    countryCodes: state.jur.facets.countryCodes || [],
  };
}

// ─────────── Update log (About › Methodology) and the footer chip ───────────
// docs/updates/log.json is written by the pipeline (build_feeds.py): every document added since the log
// started, and the ones reviewed and left out, with the reason. The footer chip says when the data last
// changed and how many documents arrived in the last 30 days; it opens the log.
const _logDay = d => new Date(d + (d.length === 10 ? 'T00:00:00Z' : '')).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
let _updateLog = null;
async function paintUpdateLog() {
  try {
    if (!_updateLog) {
      const r = await fetch('updates/log.json', { cache: 'no-cache' });
      if (!r.ok) return;
      _updateLog = await r.json();
    }
  } catch (e) { return; }
  const log = _updateLog, entries = log.entries || [];
  const since = $('#update-log-since');
  if (since && log.since) since.textContent = _logDay(log.since);
  const list = $('#update-log-list');
  if (list) {
    list.innerHTML = entries.length ? entries.map(e => {
      const added = e.status === 'added';
      const sym = added && e.docId
        ? `<a class="about-link" href="#documents/${encodeURIComponent(e.docId)}">${escape(e.symbol || e.docId)}</a>`
        : `<span>${escape(e.symbol)}</span>`;
      return `<li class="update-log-row${added ? '' : ' is-not-added'}"><time datetime="${escape(e.date)}">${escape(_logDay(e.date))}</time>`
        + `<span class="update-log-status">${added ? 'Added' : 'Not added'}</span>`
        + `<span class="update-log-doc">${sym} · ${escape(e.title)}${e.body ? ` <span class="dim">— ${escape(e.body)}</span>` : ''}`
        + `${e.note ? `<span class="update-log-note">${escape(e.note)}</span>` : ''}</span></li>`;
    }).join('') : '<li class="dim">No changes since the log started.</li>';
  }
  const chip = $('#foot-updated');
  if (chip) {
    const built = state.apiStats?.manifest?.builtAt || state.manifest?.builtAt || '';
    const latest = [built.slice(0, 10), entries[0]?.date || ''].sort().pop();
    const cutoff = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    const recent = entries.filter(e => e.status === 'added' && e.date >= cutoff).length;
    if (latest) {
      chip.textContent = `Data updated ${_logDay(latest)}` + (recent ? ` · +${recent} new` : '');
      chip.title = (recent ? `${recent} ${recent === 1 ? 'document' : 'documents'} added in the last 30 days. ` : '') + 'Open the update log.';
      chip.hidden = false;
    }
  }
}
function openUpdateLog(ev) {
  ev.preventDefault();
  window.location.hash = 'about';
  setTimeout(() => $('#update-log')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
}

// ─────────── "Data as of" chip under the Source list ───────────
// When the corpus behind the selected source last changed. UNHRDB: the live API's build date (the static
// manifest when the API is offline). Recommendations: the newest UHRI recommendation and the last check of
// OHCHR for new ones, from the UHRI mirror's refresh status.
const _asofDay = d => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
let _uhriFresh = null;
async function loadUhriFreshness() {
  if (_uhriFresh) return _uhriFresh;
  try {
    const [st, h] = await Promise.all([
      fetch(UHRI_API_BASE + '/refresh_status.json', { cache: 'no-store' }).then(r => (r.ok ? r.json() : {})),
      uhriFetch('/api/data/health'),
    ]);
    _uhriFresh = { latest: st.latest_publication || null, changed: h.modified_at || null,
                   checked: st.last_checked_at || st.finished_at || null };
  } catch (e) { _uhriFresh = null; }
  return _uhriFresh;
}
async function paintDataAsOf() {
  const el = $('#data-asof');
  if (!el) return;
  if (state.scope === 'rec') {
    el.hidden = true;
    const f = await loadUhriFreshness();
    if (!f || state.scope !== 'rec') return;
    const main = f.latest ? `Recommendations to ${_asofDay(f.latest)}` : f.changed ? `Updated ${_asofDay(f.changed)}` : '';
    if (!main) return;
    el.textContent = main + (f.checked ? ` · checked ${_asofDay(f.checked)}` : '');
    el.title = 'UHRI recommendations reach the index some weeks after the documents are published. '
      + (f.checked ? `OHCHR was last checked for new ones on ${_asofDay(f.checked)}` : '')
      + (f.changed ? `; the data last changed on ${_asofDay(f.changed)}.` : '.');
  } else {
    const built = state.apiStats?.manifest?.builtAt || state.manifest?.builtAt;
    if (!built) { el.hidden = true; return; }
    el.textContent = `Data updated ${_asofDay(built)}`;
    el.title = `General Comments, jurisprudence and Special Procedures reports, as built on ${_asofDay(built)}. New documents are added after review, not automatically.`;
  }
  el.hidden = false;
}

// ─────────── Masthead folio ───────────
function paintMastFolio(m) {
  const today = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' }).toUpperCase();
  const jurDocs = state.jur.manifest?.counts?.documents || 0;
  const jurParas = state.jur.manifest?.counts?.paragraphs || 0;
  // Write into the inner #mast-folio-text span so the loading
  // bar stays in the DOM (now invisible because progress reaches 100%).
  const textNode = document.getElementById('mast-folio-text');
  const newText = `${today} · ${(m.counts.paragraphs + jurParas).toLocaleString()} ¶ · ${m.counts.documents + jurDocs} DOCUMENTS`;
  if (textNode) {
    textNode.textContent = newText;
  } else {
    $('#mast-folio').textContent = newText;
  }
  // Once the manifest is here, we have at least 30% loaded data —
  // collapse the bar quickly when boot reaches 100%.
  // Compact chrome dropped the masthead dateline, so the corpus-scale
  // signal moves to the two places that cost no chrome height: the
  // footer build line and the (empty) search placeholder.
  const totParas = (m.counts.paragraphs + jurParas).toLocaleString();
  const totDocs = (m.counts.documents + jurDocs).toLocaleString();
  $('#foot-version').textContent = `Build ${m.version} · ${totParas} ¶ · ${totDocs} docs`;
  const q = $('#q');
  if (q) q.placeholder = `Search ${totParas} paragraphs across ${totDocs} UN documents…`;
  paintFreshnessCard(m);
  paintDataAsOf();
  paintUpdateLog();
  $('#foot-updated')?.addEventListener('click', openUpdateLog);
}

// Freshness card — green/amber/red traffic light on the About tab.
// Reads manifest.builtAt; "amber" after 30 days, "red" after 60. Surfaces
// total paragraph count and the latest GC + JUR + SP build dates. Adapted
// from UHRI's dashboard-methodology.js renderFreshnessCard() pattern but
// driven entirely from our static manifest (no API).
// "New since your last visit": the date of the previous visit is kept in
// localStorage; every document whose firstAddedAt is later gets a chip in
// the Documents rail and a line in the freshness card (plus the changelog).
function rememberVisit() {
  if (state.lastVisit !== undefined) return;
  let prev = null;
  try { prev = localStorage.getItem(_LS.lastVisit); } catch {}
  state.lastVisit = prev && /^\d{4}-\d{2}-\d{2}$/.test(prev) ? prev : null;
  try { localStorage.setItem(_LS.lastVisit, new Date().toISOString().slice(0, 10)); } catch {}
}
function isNewSinceVisit(doc) {
  return Boolean(state.lastVisit && doc?.firstAddedAt && String(doc.firstAddedAt).slice(0, 10) > state.lastVisit);
}
function newSinceVisitCount() {
  let n = 0;
  for (const d of state.documents.values()) if (isNewSinceVisit(d)) n++;
  return n;
}

function paintFreshnessCard(m) {
  const card = $('#freshness-card');
  if (!card || !m?.builtAt) return;
  rememberVisit();
  const newCount = newSinceVisitCount();
  const sinceLabel = state.lastVisit
    ? new Date(state.lastVisit + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })
    : '';
  const newLine = state.lastVisit
    ? (newCount
        ? `<strong>${newCount.toLocaleString()} ${newCount === 1 ? 'document' : 'documents'} added since your last visit</strong> (${escape(sinceLabel)}) — <a href="changelog.html">what is new</a>.`
        : `Nothing added since your last visit (${escape(sinceLabel)}) — <a href="changelog.html">changelog</a>.`)
    : `<a href="changelog.html">What is new</a> · <a href="feeds/all.xml">Atom feed</a>.`;

  const built = new Date(m.builtAt);
  const ageDays = Math.max(0, Math.round((Date.now() - built.getTime()) / 86_400_000));
  const tone = ageDays < 30 ? 'fresh'
             : ageDays < 60 ? 'aging'
             : 'stale';
  const dateLabel = built.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });

  const jurBuilt = state.jur.manifest?.builtAt
    ? new Date(state.jur.manifest.builtAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })
    : null;
  const jurDocs = state.jur.manifest?.counts?.documents || 0;
  const jurParas = state.jur.manifest?.counts?.paragraphs || 0;
  const totalDocs = (m.counts.documents || 0) + jurDocs;
  const totalParas = (m.counts.paragraphs || 0) + jurParas;
  const ageWord = ageDays === 0 ? 'today' : (ageDays === 1 ? 'yesterday' : `${ageDays} days ago`);
  const linksLabel = m.counts.linksVerified
    ? ` · ${m.counts.linksVerified}/${m.counts.linksTotal || m.counts.linksVerified} URLs OK`
    : '';

  card.hidden = false;
  card.className = `freshness-card freshness-${tone}`;
  card.innerHTML = `
    <div class="freshness-dot" aria-hidden="true"></div>
    <div class="freshness-body">
      <div class="folio">Dataset freshness</div>
      <div class="freshness-headline">
        <strong>Built ${ageWord}</strong>
        <span class="freshness-date">· ${escape(dateLabel)}</span>
      </div>
      <div class="freshness-meta">
        ${totalParas.toLocaleString()} paragraphs across ${totalDocs.toLocaleString()} documents${linksLabel}.
        ${jurBuilt ? `Jurisprudence shard built ${escape(jurBuilt)}.` : ''}
        Links are revalidated weekly.
      </div>
      <div class="freshness-meta freshness-new">${newLine}</div>
    </div>`;
}

// ─────────── Scope counts ───────────
function paintScopeCounts() {
  const m = state.manifest.counts;
  $('#count-gc').textContent = m.gcDocuments;
  $('#count-jur').textContent = state.jur.manifest
    ? `${state.jur.manifest.counts.documents} · ${jurTreatyLabel({ compact: true })}`
    : '—';
  // Mandate count is derived from the loaded catalogue — documents.json
  // carries every SP doc's committee — so it never goes stale as new
  // Special Procedures mandates are ingested.
  const spMandates = new Set();
  for (const d of state.documents.values()) {
    if (d.type === 'sp' && d.committee) spMandates.add(d.committee);
  }
  $('#count-sp').textContent =
    `${m.spDocuments} · ${spMandates.size} mandate${spMandates.size === 1 ? '' : 's'}`;
  const recTotal = state.rec.facets?.total;
  const recCount = $('#count-rec');
  if (recCount) recCount.textContent = recTotal ? `${recTotal.toLocaleString()} · UHRI` : 'UHRI · live';
}

// ─────────── State restoration from URL ───────────
function applyUrlState(parsed) {
  // Scope
  const validScope = ['gc', 'jur', 'sp', 'rec', 'all'].includes(parsed.scope) ? parsed.scope : 'gc';
  state.scope = validScope;
  $$('.scope-opt').forEach(b => {
    const on = b.dataset.scope === validScope;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
    b.tabIndex = on ? 0 : -1;   // roving tabindex (radiogroup)
  });
  // Deep-link `?scope=jur|sp` opens the preview banner up front.
  syncScopeBanner();

  // Query
  state.query = parsed.query;
  $('#q').value = parsed.query;
  syncClearChip();

  // Committees & labels — only keep values that exist in current facets
  const validCommittees = new Set(state.facets.committees.map(c => c.value));
  const validLabels = new Set(state.facets.labels.map(l => l.value));
  // UHRI mechanism labels ("UPR", "SR Torture") are not in the static facets;
  // keep them as typed for the recommendations scope.
  state.filters.committees = new Set(validScope === 'rec' ? parsed.committees : parsed.committees.filter(c => validCommittees.has(c)));
  state.filters.labels = new Set(parsed.labels.filter(l => validLabels.has(l)));
  state.filters.labelsMode = parsed.labelsMode;

  // Report types and superseded toggle
  const validReportTypes = new Set((state.facets.reportTypes || []).map(r => r.value));
  state.filters.reportTypes = new Set((parsed.reportTypes || []).filter(r => validReportTypes.has(r)));
  state.filters.showSuperseded = !!parsed.showSuperseded;

  // JUR state-party filter — only meaningful when jurisprudence is in scope.
  const jurCountrySet = computeJurCountryFacet().map(c => c.value);
  const validCountries = new Set(jurCountrySet);
  state.filters.countries = new Set(validScope === 'rec' ? (parsed.countries || []) : (parsed.countries || []).filter(c => validCountries.has(c)));

  // v19.46: JUR outcome filter — same scoping pattern.
  const validOutcomes = new Set((state.facets.outcomes || []).map(o => o.value));
  state.filters.outcomes = new Set((parsed.outcomes || []).filter(o => validOutcomes.has(o)));
  // Decision-type / issue filters (juris.ohchr.org taxonomy) — same pattern.
  const validValues = (items) => new Set((items || []).map(o => o.value));
  const vDt = validValues(state.facets.decisionTypes), vSi = validValues(state.facets.substantiveIssues), vPi = validValues(state.facets.proceduralIssues);
  state.filters.decisionTypes = new Set((parsed.decisionTypes || []).filter(v => vDt.has(v)));
  state.filters.substantiveIssues = new Set((parsed.substantiveIssues || []).filter(v => vSi.has(v)));
  state.filters.proceduralIssues = new Set((parsed.proceduralIssues || []).filter(v => vPi.has(v)));

  // Recommendations (UHRI) filters. The vocabulary loads after boot, so the
  // values are kept as typed; an unknown one simply matches nothing.
  state.filters.recThemes = new Set(parsed.recThemes || []);
  state.filters.recGroups = new Set(parsed.recGroups || []);
  state.filters.recSdgs = new Set(parsed.recSdgs || []);
  state.filters.recOnly = !!parsed.recOnly;
  if (validScope === 'rec' && parsed.activeId && parsed.activeId.startsWith('rec-')) state.rec.deepLink = parsed.activeId;

  // v19.47: JUR rights-keywords + articles filters
  const validRights = new Set((state.facets.rightsKeywords || []).map(o => o.value));
  state.filters.rightsKeywords = new Set((parsed.rightsKeywords || []).filter(o => validRights.has(o)));
  // articles: collect all distinct articlesCited values from currently-loaded jur docs
  const validArticles = new Set();
  for (const d of state.documents.values()) {
    if (d.type === 'jur') {
      for (const a of (d.articlesCited || [])) validArticles.add(a);
    }
  }
  state.filters.articles = new Set((parsed.articles || []).filter(a => validArticles.has(a)));

  // Year range
  const { min, max } = state.facets.years;
  state.filters.yearMin = parsed.yearMin != null ? Math.max(min, Math.min(max, parsed.yearMin)) : min;
  state.filters.yearMax = parsed.yearMax != null ? Math.max(min, Math.min(max, parsed.yearMax)) : max;
  if (state.filters.yearMin > state.filters.yearMax) {
    [state.filters.yearMin, state.filters.yearMax] = [state.filters.yearMax, state.filters.yearMin];
  }
  $('#year-min').value = state.filters.yearMin;
  $('#year-max').value = state.filters.yearMax;
  paintYearFill();

  // Results controls
  // Precedence is URL > localStorage > default. URL was the
  // old persistence channel; we keep reading it so existing share links
  // still work, but new clicks write only to localStorage (see bindUI).
  let lsSort = null, lsGroup = null;
  try { lsSort = localStorage.getItem(_LS.resultSort); } catch {}
  try { lsGroup = localStorage.getItem(_LS.resultGroup); } catch {}
  const sortPick = parsed.resultSort || lsSort;
  state.resultSort = ['relevance', 'date'].includes(sortPick) ? sortPick : 'relevance';
  const groupPick = parsed.resultGroup || lsGroup;
  if (['paragraphs', 'documents', 'bodies'].includes(groupPick)) {
    state.resultGroup = groupPick;
    state.resultGroupUserSet = true;     // explicit choice — keep on scope switch
  } else {
    // v19.10 introduced a JUR-specific default of "documents"; reverted in
    // v19.11.1 because the new shorter result-rendering already addresses
    // the original motivation (overwhelming first-page paint), and the
    // special case made JUR feel inconsistent with GC and SP. Now every
    // scope defaults to "paragraphs" unless the URL specifies otherwise.
    state.resultGroup = 'paragraphs';
  }
  syncResultsControls();

  // Search-in-footnotes preference. URL > localStorage > default(OFF).
  if (parsed.searchInFootnotesUrl) {
    state.searchInFootnotes = parsed.searchInFootnotes;
  } else {
    // localStorage stores the raw string '0' or '1' (no JSON wrapping) so
    // a fresh user with no key reads as `null`, which we treat as OFF.
    let ls = null;
    try { ls = localStorage.getItem(_LS.searchInFn); } catch {}
    state.searchInFootnotes = ls === '1';
  }
  syncFnToggleControl();

  // Same precedence chain for preamble-search preference.
  if (parsed.searchInPreambleUrl) {
    state.searchInPreamble = parsed.searchInPreamble;
  } else {
    let ls = null;
    try { ls = localStorage.getItem(_LS.searchInPre); } catch {}
    state.searchInPreamble = ls !== '0';
  }
  syncPreambleToggleControl();

  // Language of the GC texts. URL > localStorage > English.
  if (parsed.lang === 'es' || parsed.lang === 'en') {
    state.lang = parsed.lang;
  } else {
    let ls = null;
    try { ls = localStorage.getItem(_LS.lang); } catch {}
    state.lang = ls === 'es' ? 'es' : 'en';
  }

  // Active paragraph
  // Per-session interaction — never auto-restored from
  // URL on boot for the SEARCH view (the dossier should start closed
  // on a fresh page load, and old share links carrying ?p=… on the
  // search hash are silently ignored).
  //
  // v19.50: BUT the documents reader uses ?p=<paraId> as a legitimate
  // deep-link target ("scroll to this paragraph and highlight it") —
  // openDocReader writes that param itself. So when the URL hash is
  // `#documents/<docId>` AND the parsed.activeId belongs to that doc,
  // preserve it for parseDocsHash() to consume.
  const hash = window.location.hash.replace(/^#/, '');
  const docMatch = hash.match(/^documents\/(.+)$/);
  const docHashId = docMatch ? decodeURIComponent(docMatch[1]) : null;
  const paraIdBelongsToDoc = parsed.activeId && docHashId
    && _paraIdInDoc(parsed.activeId, docHashId);
  state.activeId = paraIdBelongsToDoc ? parsed.activeId : null;
}

// Keep the operators-row chip's visual state synchronized with
// state.searchInFootnotes. Called whenever the value changes (URL apply,
// click handler, programmatic toggle).
/* v19.64 — the "Search in" chips are hidden on the published build.
   The preamble toggle is inert whenever the API serves the search: the server
   has no preamble parameter (preambles=0 and preambles=1 return the same rows)
   and API hits are never filtered client-side, so the chip flips and nothing
   happens. Rather than ship a control that lies, both chips are hidden until
   the server learns the parameter — the footnote one goes with it because the
   two are one row and the pair should return together.

   Nothing else changes: state, ?fn= / ?pre= URL keys, localStorage and the
   local-search filtering all still work, so the behaviour under the hood is
   exactly what it was. Flip this back to true to restore the row. */
const TEXT_SCOPE_UI = false;

function syncFnToggleControl() {
  const btn = document.getElementById('fn-toggle');
  if (!btn) return;
  const on = state.searchInFootnotes !== false;
  btn.classList.toggle('is-on', on);
  btn.setAttribute('aria-pressed', String(on));
  const mark = btn.querySelector('.op-toggle-mark');
  if (mark) mark.textContent = on ? '✓' : '✗';
  btn.title = on
    ? 'Footnote text is included in search. Click to toggle off and search paragraph bodies only.'
    : 'Search is restricted to paragraph bodies (footnotes excluded). Click to include footnotes.';
}

// Mirror of syncFnToggleControl for the preamble-search chip.
function syncPreambleToggleControl() {
  const btn = document.getElementById('pre-toggle');
  if (!btn) return;
  const on = state.searchInPreamble !== false;
  btn.classList.toggle('is-on', on);
  btn.setAttribute('aria-pressed', String(on));
  const mark = btn.querySelector('.op-toggle-mark');
  if (mark) mark.textContent = on ? '✓' : '✗';
  btn.title = on
    ? 'Preamble text is included in search. Click to exclude preambles (search numbered paragraphs only).'
    : 'Preambles are excluded from search results. Click to include them again.';
}

// ─────────── Hash router (Search / Ask / Documents / About) ───────────
const VIEWS = ['search', 'ask', 'documents', 'about', 'workspace', 'check'];

// v19.56.14 (audit): explicit allowlist of in-page anchors that live
// inside the About view (the Methodology accordion TOC). The router
// keeps the user on About — instead of bouncing to Search — when the
// hash is one of these. Earlier the check was "any DOM element with
// id == hash root", which would have mis-routed a future hash like
// `#search-tips` (no slash, element id exists) to About. An explicit
// set is unambiguous; extend it when new About anchors are added.
const ABOUT_ANCHORS = new Set([
  'm-ask', 'm-ocr', 'm-layers', 'm-conservatism', 'm-cescr', 'm-ai',
]);

function viewFromHash() {
  const h = window.location.hash.replace(/^#/, '');
  // v17: "#documents/<docId>" → still the documents view; the deep-link
  // segment is stripped here and re-parsed inside paintDocumentsView.
  const root = h.split('/')[0];
  if (VIEWS.includes(root)) return root;
  // v19.56.10: in-page anchor on the About view (Methodology TOC links
  // like #m-ocr, #m-layers, #m-ask). The previous fallback bounced any
  // unknown hash to 'search', so clicking a TOC link dropped the user
  // back at the home view. Stay on About for any known About anchor;
  // if the user is already in a non-search view (and the anchor
  // exists on that page) keep them put.
  if (ABOUT_ANCHORS.has(root)) {
    if (state?.view && state.view !== 'search') return state.view;
    return 'about';
  }
  return 'search';
}

function setView(view) {
  if (!VIEWS.includes(view)) view = 'search';
  state.view = view;
  document.body.dataset.activeView = view;
  syncLangControl();
  // Outside the reader and an open dossier there is no document to save.
  if (view !== 'documents' && !(view === 'search' && state.activeId)) clearScholarlyMeta();

  // v19.51.6 (audit Tier A): toggle the section[data-view] `hidden`
  // attribute in lockstep with the body[data-active-view] selector.
  // The CSS rule `body[...] section[...] { display: block; }` already
  // overrides the `hidden`-driven `display: none`, but axe-core (and
  // screen readers) honour the `hidden` attribute directly — so the
  // workspace + about sections were flagged as a serious
  // `scrollable-region-focusable` violation despite being visible.
  // Keep both signals consistent.
  $$('section[data-view]').forEach(section => {
    if (section.dataset.view === view) {
      section.removeAttribute('hidden');
      // a11y (audit Medium): exactly one <main> landmark — on the active
      // view — plus a stable #main-content target for the skip link.
      section.setAttribute('role', 'main');
      section.id = 'main-content';
      if (!section.hasAttribute('tabindex')) { section.setAttribute('tabindex', '-1'); section.dataset.skipTab = '1'; }
    } else {
      section.setAttribute('hidden', '');
      section.removeAttribute('role');
      if (section.id === 'main-content') section.removeAttribute('id');
      if (section.dataset.skipTab) { section.removeAttribute('tabindex'); delete section.dataset.skipTab; }
    }
  });

  // Active link in masthead nav
  $$('.mast-nav a').forEach(a => {
    const target = a.getAttribute('href')?.replace(/^#/, '') || 'search';
    a.classList.toggle('active', target === view);
  });

  // Lazy-paint the view-specific content
  if (view === 'documents') paintDocumentsView();
  if (view === 'workspace') renderWorkspace();
  if (view === 'check') paintCheckView();
  // 'about' is static HTML, no paint needed
  // 'search' results are kept in DOM after boot, no need to repaint

  updateDocumentTitle();
  // GA4 SPA pageview on view switch. Fires only after
  // boot completes (state.manifest is set) so we don't double-count
  // the very first paint (handled by the initial trackPageView call).
  if (state.manifest) trackPageView();
}

// Tiny GA4 wrapper. Sends page_view events on hash
// route changes so the dashboard's SPA navigation shows up as
// distinct subpages in GA, not just the single root URL.
//   • #search                  → /search
//   • #documents               → /documents
//   • #documents/cedaw-c-gc-39 → /documents/cedaw-c-gc-39
//   • #workspace, #about       → /workspace, /about
// No-op if gtag isn't loaded (e.g., user blocks it / extension off).
function trackPageView(extraPath = null, extraTitle = null) {
  const hash = window.location.hash || '#search';
  const path = extraPath || ('/' + hash.replace(/^#/, ''));
  const title = extraTitle || document.title || 'UN Human Rights Database';
  countView(path, title);
  if (typeof window.gtag !== 'function') return;
  try {
    window.gtag('event', 'page_view', {
      page_location: window.location.href,
      page_path: path,
      page_title: title,
    });
  } catch (e) { /* analytics failure is never fatal */ }
}

// ─── Cookie-free page counter (GoatCounter) ───────────────────
// Records which view or document was opened — the route only (#documents/<id>,
// #about …), never the search text, filters or anything typed — and the usual
// referrer / screen width / browser. It sets no cookies and stores nothing in
// the browser, so it runs without the consent banner that GA4 needs. Skipped
// for automation, localhost, ?notrack=1 and Do-Not-Track (see
// _analyticsSuppressed). The same GoatCounter site counts the static document
// pages (d/<docId>/) and hrc-voting. A view repeated back to back counts once;
// later hits drop the referrer so one visit does not re-count where it came from.
const GC_URL = 'https://lszoszk.goatcounter.com/count';
let _gcQueue = [], _gcReady = false, _gcTag = false, _gcFirst = true, _gcLast = '';
function countView(path, title) {
  if (_analyticsSuppressed()) return;
  const p = '/generalcomments' + (path.startsWith('/') ? path : '/' + path);
  if (p === _gcLast) return;
  _gcLast = p;
  const hit = { path: p, title };
  if (!_gcFirst) hit.referrer = '';
  _gcFirst = false;
  if (_gcReady && window.goatcounter?.count) { try { window.goatcounter.count(hit); } catch {} return; }
  _gcQueue.push(hit);
  if (_gcTag) return;
  _gcTag = true;
  const sc = document.createElement('script');
  sc.async = true;
  sc.src = 'https://gc.zgo.at/count.js';
  sc.dataset.goatcounter = GC_URL;
  sc.dataset.goatcounterSettings = '{"no_onload":true}';
  sc.onload = () => {
    _gcReady = true;
    _gcQueue.splice(0).forEach(h => { try { window.goatcounter.count(h); } catch {} });
  };
  document.head.appendChild(sc);
}

// ─── Analytics consent (opt-in) ───────────────────────────────
// GA4 is NOT loaded until the visitor explicitly accepts. trackEvent /
// trackPageView already no-op while window.gtag is undefined, so nothing
// is sent before consent. The choice persists in localStorage. (audit Medium · GDPR)
const GA_ID = 'G-F3XBX45HQC';
const GA_CONSENT_KEY = 'unhrdb_ga_consent_v1';
let _gaLoaded = false;
// Suppress analytics for our own automation (Claude/Playwright preview + any
// CDP/WebDriver-driven Chrome), the local preview, an explicit ?notrack=1, or a
// browser Do-Not-Track signal — so testing traffic and privacy-opted-out users
// never load GA and don't skew the numbers. (True reach is measured server-side
// from the API access logs, independent of consent.)
function _analyticsSuppressed() {
  try {
    if (navigator.webdriver) return true;
    if (/HeadlessChrome/.test(navigator.userAgent || '')) return true;
    const h = location.hostname;
    if (h === 'localhost' || h === '127.0.0.1' || h === '') return true;
    if (new URLSearchParams(location.search).get('notrack') === '1') return true;
    if (navigator.doNotTrack === '1' || window.doNotTrack === '1') return true;
  } catch {}
  return false;
}
function loadAnalytics() {
  if (_gaLoaded || typeof window.gtag === 'function') return;
  if (_analyticsSuppressed()) return;
  _gaLoaded = true;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() { window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', GA_ID, { send_page_view: false, anonymize_ip: true });
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
  document.head.appendChild(s);
}
function initConsent() {
  // Automation / localhost / ?notrack / DNT: don't load GA and don't even show
  // the consent banner — there's nothing to consent to.
  if (_analyticsSuppressed()) return;
  let choice = null;
  try { choice = localStorage.getItem(GA_CONSENT_KEY); } catch {}
  if (choice === 'granted') { loadAnalytics(); return; }
  if (choice === 'denied') return;
  const banner = document.getElementById('consent-banner');
  if (!banner) return;
  banner.hidden = false;
  const decide = (val) => { try { localStorage.setItem(GA_CONSENT_KEY, val); } catch {} banner.hidden = true; };
  document.getElementById('consent-accept')?.addEventListener('click', () => {
    decide('granted'); loadAnalytics(); trackPageView();
  });
  document.getElementById('consent-decline')?.addEventListener('click', () => decide('denied'));
}

// v19.56.11: typed event tracker. Sends GA4 events for key user
// actions (search, ask, doc-open) so usage patterns surface in the
// behaviour reports alongside the SPA page_view stream. All events
// follow GA4 recommended-event vocabulary where possible (`search`,
// `select_content`) so they land in the standard reports without
// custom dimensions. Debounced via the optional `dedupeKey` so a
// re-render or duplicate handler doesn't double-count.
const _gaDedupe = new Map();
function trackEvent(name, params = {}, opts = {}) {
  if (typeof window.gtag !== 'function') return;
  const { dedupeKey, dedupeMs = 500 } = opts;
  if (dedupeKey) {
    const last = _gaDedupe.get(dedupeKey) || 0;
    const now = Date.now();
    if (now - last < dedupeMs) return;
    _gaDedupe.set(dedupeKey, now);
    // v19.56.14 (audit): the dedupe map keeps one entry per unique
    // search/ask string. Over a long research session that's an
    // unbounded slow leak. Once it crosses 200 entries, drop anything
    // whose last-fire is older than the longest dedupe window we use
    // (1.5 s) — those keys can never suppress a future event anyway.
    if (_gaDedupe.size > 200) {
      for (const [k, t] of _gaDedupe) {
        if (now - t > 1500) _gaDedupe.delete(k);
      }
    }
  }
  try {
    window.gtag('event', name, params);
  } catch (e) { /* analytics failure is never fatal */ }
}

// ─────────── v19.43: First-visit tour ───────────
//
// Lightweight 6-step spotlight tour. Triggered by:
//  • welcome-card "Start tour" button on first visit
//  • #tour-launch button in the masthead nav at any time
//
// Each step targets a CSS selector, draws a backdrop overlay with a
// transparent cutout around the element, and shows a popover next to
// it. Esc / "Skip tour" closes; arrow keys step through.

const TOUR_STEPS = [
  {
    selector: '#q',
    view: 'search',
    title: 'Type to search',
    body: 'Type any keyword. Try phrases in "quotes", combine with AND / OR / NOT, or use * for prefix wildcards. The "?" button to the right shows full operator syntax.',
  },
  // Source moved from a top horizontal bar into the
  // left pane. Tour now points at the new vertical block.
  {
    selector: '.filter-block-source',
    view: 'search',
    title: 'Pick your source',
    body: 'Switch between General Comments (the authoritative core), Special Procedures (all 46 mandates), Jurisprudence (~98% of OHCHR JURIS), or All sources. Each row shows the live count of available paragraphs.',
  },
  // Filters block — every filter except Source. We point at Years +
  // Treaty bodies as the most-used pair; everything else (groups,
  // state party, doc status) cascades from there.
  {
    selector: '#filter-block-bodies',
    view: 'search',
    title: 'Filter year, body, and group',
    body: 'Years drag-to-range. Treaty bodies + Concerned groups (Children, Women/girls, etc.) narrow results further. State party and Document status are tucked behind disclosures below.',
  },
  {
    selector: '#fn-toggle, #pre-toggle',
    view: 'search',
    // The chips are hidden while TEXT_SCOPE_UI is false; the step would
    // spotlight nothing and park the popover in the corner.
    when: () => TEXT_SCOPE_UI,
    title: 'Search options',
    body: 'Toggle whether the search includes footnote text (default OFF — body only) and preamble paragraphs (default ON). Turn footnotes ON to also match citations and cross-references held in footnotes.',
  },
  // Drawer step. The dossier only renders after a ¶ is
  // clicked, so this step pre-clicks the first result so the user
  // sees what they're being told about. beforeShow runs synchronously
  // BEFORE the spotlight measures positions.
  {
    selector: '.dossier',
    view: 'search',
    title: 'Case-note drawer',
    body: 'Click any paragraph (we just opened the first one for you) — a side panel shows the surrounding ±2 paragraphs, the section heading, document metadata, and a one-click Cite button in your preferred format. ⋯ hides Permalink, Open in reader, and Report a problem.',
    beforeShow: () => {
      // Open the first available result so the dossier is rendered.
      // If something is already active, leave it as-is.
      if (state.activeId) return;
      const firstId = state.results?.[0]?.p?.id;
      if (firstId) setActive(firstId);
    },
  },
  {
    selector: '.mast-nav a[href="#documents"]',
    view: 'search',
    title: 'Read full documents',
    body: 'The Documents tab opens any General Comment in a 3-pane reader: paragraph rail on the left, full text in the middle, section outline on the right. Click any paragraph to bookmark, cite, or copy it.',
  },
  {
    // Scoped to the masthead: a bare a[href="#about"] also matched a link
    // in the Ask view and the union spotlight spanned half the page.
    selector: '.mast-nav a[href="#workspace"], .mast-nav a[href="#about"]',
    view: 'search',
    title: 'Methodology + workspace',
    body: 'About explains the corpus pipeline (PDF→JSON, label taxonomy, OCR provenance). Workspace holds your bookmarks, notes, and saved searches across sessions.',
  },
];

// v19.49: Documents-tab tour. Triggered when the user clicks the masthead
// Tour button while already on the Documents view. Pre-opens the first
// available doc so the reader-pane and outline-drawer steps have content
// to point at.
const DOCUMENTS_TOUR_STEPS = [
  {
    selector: '.docs-scope',
    view: 'documents',
    title: 'Pick a corpus',
    body: 'General Comments is the authoritative core (187 docs, exhaustive). Special Procedures is the complete set of thematic annual reports — 1,560 reports across all 46 mandates (soft law). Jurisprudence is near-complete CCPR/CEDAW/CRPD case-law (~98% of OHCHR JURIS). Tabs split the rail equally.',
  },
  {
    selector: '.docs-filter',
    view: 'documents',
    title: 'Filter the rail',
    body: 'Type any fragment of a case name, signature ("CCPR/C/145"), country, year, or outcome — the rail narrows live. Useful when you know roughly what you are looking for.',
  },
  {
    selector: '#docs-rail-list',
    view: 'documents',
    title: 'Browse the catalog',
    body: 'Documents grouped by treaty body, ordered newest-first within each. Click any row to load it in the reader; only that case’s shard is fetched (not the whole corpus), so navigation feels instant.',
    beforeShow: () => {
      // Pre-open the first doc in the active scope so subsequent steps
      // have content to point at. Check the DOM, not docsActiveDocId:
      // the id outlives the reader when the user goes back to #documents.
      if (document.querySelector('.docs-reader-head')) return;
      const firstRow = document.querySelector('.docs-rail-row');
      if (firstRow?.dataset?.docId) openDocReader(firstRow.dataset.docId);
    },
  },
  {
    selector: '.docs-reader-head',
    view: 'documents',
    title: 'Document header',
    body: 'Signature, date, country, paragraph count and a link to the original UN PDF. For OCR-recovered scanned cases you also see a banner declaring OCR provenance with a one-click "report an OCR error" link to the GitHub tracker.',
  },
  // v19.56: "Multilingual links" tour step retired with the langStrip
  // UI — restore both when CCPR-Centre parity is achieved for the other
  // committees.
  {
    selector: '.docs-reader-para',
    view: 'documents',
    // Every paragraph matches; spotlight the first one, not the union.
    single: true,
    title: 'Paragraph-level actions',
    body: 'Click any ¶ to bookmark it (★), copy its text, or generate a citation in your preferred style. The right-pane outline jumps to sections; the rail row stays in sync as you scroll.',
  },
  {
    selector: '#docs-drawer',
    view: 'documents',
    title: 'Outline + workspace',
    body: 'Section outline (jump-to-¶), then any bookmarks/notes you have on this doc. Workspace state syncs with the dedicated Workspace tab.',
  },
];

let _tourState = { idx: 0, active: false, steps: null };

function startTour(fromStep = 0, opts = {}) {
  // Mobile-aware tour entry. The desktop tour positions
  // a 360-px popover with absolute coordinates against fixed-width
  // panes; on phones the spotlights land off-screen and the popover
  // overflows the viewport. Skip the walkthrough on narrow screens
  // and surface a one-line orientation toast instead — researchers
  // on mobile already get visible call-to-action ("type to search")
  // from the empty result state.
  document.getElementById('welcome-card')?.setAttribute('hidden', '');
  if (isMobileViewport()) {
    showMobileOrientationToast();
    try { localStorage.setItem(_LS.tourSeen, '1'); } catch {}
    return;
  }
  // v19.49: tour can be either the search-view walkthrough (default) or
  // the documents-view walkthrough; pick from `opts.steps` or auto-detect
  // by the user's currently-active view.
  const steps = (opts.steps || (state.view === 'documents' ? DOCUMENTS_TOUR_STEPS : TOUR_STEPS))
    .filter(s => !s.when || s.when());
  _tourState = { idx: fromStep, shown: fromStep, active: true, steps };
  paintTourStep();
}

// Shared mobile detection. Used in tour skip, deviceMemory
// fallback, and (above) ensureCorpusReady's mobile-aware decisions.
function isMobileViewport() {
  return window.matchMedia('(max-width: 900px)').matches;
}
// iOS / iPadOS detection. All iOS browsers are WebKit, and WebKit's
// per-tab memory budget is what OOM-crashes the full FlexSearch index
// build ("A problem repeatedly occurred with this page"). iPadOS 13+
// reports as a desktop "MacIntel" but is touch-capable — catch that.
function isIOS() {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/.test(ua)) return true;
  return navigator.platform === 'MacIntel'
    && typeof navigator.maxTouchPoints === 'number'
    && navigator.maxTouchPoints > 1;
}
// Truly tiny devices (<1 GB) can't run even the lightweight path —
// keep the hard "use a desktop" fallback for them.
function isTinyMemoryDevice() {
  const dm = navigator.deviceMemory;
  return typeof dm === 'number' && dm > 0 && dm < 1;
}
// v19.58: devices that must skip the in-browser FlexSearch index
// (hundreds of MB for ~26k paragraphs) and use the linear-scan path
// instead. Triggered by navigator.deviceMemory < 2 GB, OR by iOS —
// where deviceMemory is never exposed AND the index build reliably
// crashes the tab. `?lite=1` / `?lite=0` force it for testing, same
// pattern as `?api`.
// Captured at module-eval time: boot's encodeUrlState() rewrites the
// URL from known state and drops unknown query params, so the ?lite
// override must be read here — before any boot code runs — or it's
// already gone by the time isLiteSearchDevice() is called.
const _URL_LITE_FLAG = (() => {
  try { return new URLSearchParams(location.search).get('lite'); }
  catch { return null; }
})();
function isLiteSearchDevice() {
  if (_URL_LITE_FLAG === '1') return true;   // ?lite=1 — force on (testing/preview)
  if (_URL_LITE_FLAG === '0') return false;  // ?lite=0 — force off
  const dm = navigator.deviceMemory;
  if (typeof dm === 'number' && dm > 0 && dm < 2) return true;
  return isIOS();
}

// One-line mobile orientation toast — replaces the desktop tour on
// phones. Auto-dismisses after 6 s; tap-to-dismiss too.
function showMobileOrientationToast() {
  let toast = document.getElementById('mobile-orient-toast');
  if (toast) return;
  toast = document.createElement('div');
  toast.id = 'mobile-orient-toast';
  toast.className = 'mobile-orient-toast';
  toast.setAttribute('role', 'status');
  toast.innerHTML = `
    <span class="folio garnet">QUICK TOUR</span>
    <p>Type a keyword in the search bar above. Tap any paragraph to see
       its document context, citations and surrounding paragraphs.</p>
    <button type="button" class="mobile-orient-toast-close" aria-label="Dismiss">×</button>`;
  document.body.appendChild(toast);
  const close = () => { toast.classList.add('is-out'); setTimeout(() => toast.remove(), 250); };
  toast.querySelector('.mobile-orient-toast-close').addEventListener('click', close);
  toast.addEventListener('click', (e) => { if (e.target === toast) close(); });
  setTimeout(close, 6000);
}

function endTour({ markSeen = true } = {}) {
  _tourState.active = false;
  const overlay = document.getElementById('tour-overlay');
  if (overlay) {
    overlay.hidden = true;
    overlay.setAttribute('aria-hidden', 'true');
  }
  if (markSeen) {
    try { localStorage.setItem(_LS.tourSeen, '1'); } catch {}
  }
}

function paintTourStep() {
  // v19.49: tour can be either the search-view walkthrough or the
  // documents-view walkthrough. _tourState.steps was set by startTour().
  const steps = _tourState.steps || TOUR_STEPS;
  const step = steps[_tourState.idx];
  if (!step) { endTour(); return; }
  // Switch view if needed (some steps target elements that only exist in
  // certain views — currently all are on the search view, but be safe).
  if (step.view && state.view !== step.view) {
    setView(step.view);
  }
  // Optional beforeShow hook — lets a step prepare DOM
  // state (e.g. open the dossier by activating the first result) before
  // the spotlight measures bounding rects. Runs synchronously.
  if (typeof step.beforeShow === 'function') {
    try { step.beforeShow(); } catch (e) { console.warn('[tour] beforeShow failed:', e); }
  }
  // A step's selector may match MULTIPLE elements (e.g. both
  // search-option toggles). Compute the union bounding box so the
  // spotlight covers them all as one rectangle.
  let targets = Array.from(document.querySelectorAll(step.selector))
    .filter(el => { const rr = el.getBoundingClientRect(); return rr.width || rr.height; });
  if (step.single) targets = targets.slice(0, 1);
  if (!targets.length) {
    // Target missing or hidden at this width (e.g. #docs-drawer below
    // ~1100 px): drop the step from this run rather than spotlight a 0×0
    // rect and park the popover in the corner. Keep the travel direction.
    steps.splice(_tourState.idx, 1);
    if (_tourState.idx < _tourState.shown) _tourState.idx--;
    paintTourStep();
    return;
  }
  // Scroll the first target into view; the rest tend to be siblings.
  targets[0].scrollIntoView({ block: 'center', behavior: 'instant' });

  // Draw spotlight + popover
  const overlay = document.getElementById('tour-overlay');
  const spot    = document.getElementById('tour-spotlight');
  const pop     = document.getElementById('tour-popover');
  if (!overlay || !spot || !pop) return;

  // Union the rects of the targets (hidden ones were filtered out above).
  let top = Infinity, left = Infinity, right = -Infinity, bottom = -Infinity;
  for (const el of targets) {
    const rr = el.getBoundingClientRect();
    top    = Math.min(top, rr.top);
    left   = Math.min(left, rr.left);
    right  = Math.max(right, rr.right);
    bottom = Math.max(bottom, rr.bottom);
  }
  const r = { top, left, right, bottom, width: right - left, height: bottom - top };
  const PAD = 8;
  Object.assign(spot.style, {
    top:    (r.top    - PAD) + 'px',
    left:   (r.left   - PAD) + 'px',
    width:  (r.width  + PAD * 2) + 'px',
    height: (r.height + PAD * 2) + 'px',
  });

  document.getElementById('tour-step').textContent  = `${_tourState.idx + 1} / ${steps.length}`;
  document.getElementById('tour-title').textContent = step.title;
  document.getElementById('tour-body').textContent  = step.body;
  document.getElementById('tour-prev').toggleAttribute('disabled', _tourState.idx === 0);
  const nextBtn = document.getElementById('tour-next');
  nextBtn.textContent = _tourState.idx === steps.length - 1 ? 'Done' : 'Next →';

  // Position popover: prefer below the target; if no room, above; if the
  // target is too tall for either, beside it (left, else right).
  pop.style.visibility = 'hidden';
  overlay.hidden = false;
  overlay.setAttribute('aria-hidden', 'false');
  // Force layout to read pop dimensions
  pop.style.left = '0px'; pop.style.top = '0px';
  const popR = pop.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  // v19.43-fix: distinct locals (popTop/popLeft) to avoid colliding
  // with the union-bounding-box `top`/`left` declared earlier in the
  // same function — that collision was a SyntaxError that blocked boot.
  let popTop = r.bottom + 12, popLeft = Math.max(12, r.left);
  if (popTop + popR.height > vh - 12) {
    popTop = Math.max(12, r.top - popR.height - 12);
    if (popTop + popR.height > r.top - PAD) {
      popTop = Math.min(Math.max(12, r.top), vh - popR.height - 12);
      if (r.left - PAD - popR.width - 12 >= 12) {
        popLeft = r.left - PAD - popR.width - 12;
      } else if (r.right + PAD + 12 + popR.width <= vw - 12) {
        popLeft = r.right + PAD + 12;
      } else {
        // No room anywhere: pin to the bottom edge so the top of the
        // target, where its content starts, stays readable.
        popTop = vh - popR.height - 12;
      }
    }
  }
  if (popLeft + popR.width > vw - 12) {
    popLeft = Math.max(12, vw - popR.width - 12);
  }
  pop.style.top  = popTop + 'px';
  pop.style.left = popLeft + 'px';
  pop.style.visibility = 'visible';
  _tourState.shown = _tourState.idx;
}

function bindTour() {
  document.getElementById('tour-launch')?.addEventListener('click', () => startTour(0));
  document.getElementById('welcome-card-start')?.addEventListener('click', () => {
    try { localStorage.setItem(_LS.welcomeSeen, '1'); } catch {}
    startTour(0);
  });
  const dismissWelcome = () => {
    try { localStorage.setItem(_LS.welcomeSeen, '1'); } catch {}
    document.getElementById('welcome-card')?.setAttribute('hidden', '');
  };
  document.getElementById('welcome-card-dismiss')?.addEventListener('click', dismissWelcome);
  document.getElementById('welcome-card-skip')?.addEventListener('click', dismissWelcome);
  document.getElementById('tour-skip')?.addEventListener('click', () => endTour());
  document.getElementById('tour-prev')?.addEventListener('click', () => {
    if (_tourState.idx > 0) { _tourState.idx--; paintTourStep(); }
  });
  document.getElementById('tour-next')?.addEventListener('click', () => {
    const len = (_tourState.steps || TOUR_STEPS).length;
    if (_tourState.idx < len - 1) { _tourState.idx++; paintTourStep(); }
    else endTour();
  });
  // Keyboard navigation
  document.addEventListener('keydown', (e) => {
    if (!_tourState.active) return;
    if (e.key === 'Escape')                      { endTour(); }
    else if (e.key === 'ArrowRight' || e.key === ' ') {
      e.preventDefault();
      const len = (_tourState.steps || TOUR_STEPS).length;
      if (_tourState.idx < len - 1) { _tourState.idx++; paintTourStep(); }
      else endTour();
    }
    else if (e.key === 'ArrowLeft') {
      if (_tourState.idx > 0) { _tourState.idx--; paintTourStep(); }
    }
  });
  // Re-position on window resize / scroll while tour is active
  let _tourReposition = null;
  ['resize', 'scroll'].forEach(ev =>
    window.addEventListener(ev, () => {
      if (!_tourState.active) return;
      clearTimeout(_tourReposition);
      _tourReposition = setTimeout(paintTourStep, 50);
    }, { passive: true })
  );
}

function maybeShowWelcomeCard() {
  let seen = null;
  try { seen = localStorage.getItem(_LS.welcomeSeen); } catch {}
  if (seen === '1') return;
  // Stagger after the loader fades + auto-focus completes
  setTimeout(() => {
    document.getElementById('welcome-card')?.removeAttribute('hidden');
  }, 600);
}

function bindRouter() {
  window.addEventListener('hashchange', () => {
    setView(viewFromHash());
    // v19.56.10: auto-open the targeted <details> when an in-page
    // anchor (e.g. #m-ocr) points to one. Browser scrolls there
    // natively but the section content stays collapsed otherwise,
    // which makes the "redirect" feel like the click did nothing.
    const id = window.location.hash.replace(/^#/, '').split('/')[0];
    if (id) {
      const el = document.getElementById(id);
      if (el && el.tagName === 'DETAILS' && !el.open) {
        el.open = true;
        // Browser scroll happens before we open the details, so
        // re-align after expansion so the content (not just the
        // summary) is on screen.
        requestAnimationFrame(() => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
      }
    }
  });
}

// ─────────── Documents view (v17 · 3-pane reader: rail · body · drawer) ───────────
//
// Architecture
//  - LEFT RAIL (#docs-rail-list): a filter-aware list of every document,
//    grouped by treaty body / mandate. Click → opens the doc in the body.
//  - CENTRE (#docs-reader-body): full document text. Every paragraph
//    rendered with a sticky ¶ marker that toggles bookmark / activates
//    drawer. Long docs scroll inside the pane.
//  - RIGHT DRAWER (#docs-drawer): outline (jump-to-¶), workspace tools
//    (bookmark / note / pin / cite), document-level export. Collapsible
//    to a 32 px strip via the » button.
//
// URL contract
//   #documents                      → reader empty, rail visible
//   #documents/<docId>              → that doc opened
//   #documents/<docId>?p=<paraId>   → doc opened, scroll to paragraph
function paintDocumentsView() {
  paintDocsRail();
  // If the URL has a doc target, honour it; otherwise render empty state.
  const target = parseDocsHash();
  if (target.docId) {
    openDocReader(target.docId, { paraId: target.paraId, fromUrl: true });
  } else {
    $('#docs-reader-body').innerHTML = `
      <div class="docs-reader-empty">
        <div class="folio garnet">SELECT A DOCUMENT</div>
        <p class="serif" style="font-style: italic; color: var(--ink-3);">
          Pick any document from the rail on the left to read its full text.
          Bookmarks, notes and citations stay attached to specific paragraphs.
        </p>
      </div>`;
    $('#docs-drawer').hidden = true;
    // No document open → restore the full mast + catalogue header.
    document.body.classList.remove('doc-reading');
    const mastCtx = $('#mast-doc-context');
    if (mastCtx) mastCtx.textContent = '';
  }
}

// Parse "#documents/<docId>" optionally combined with "?p=<paraId>".
function parseDocsHash() {
  const hash = window.location.hash.replace(/^#/, '');                 // "documents/<docId>"
  const m = hash.match(/^documents\/(.+)$/);
  const docId = m ? decodeURIComponent(m[1]) : null;
  // v19.50: encodeUrlState() runs early in boot and strips ?p= (per
  // the v19.43-fix3 design — active paragraph is per-session, not in
  // the URL). The decoded value is preserved on state.activeId, so
  // fall back to that when the query string has been wiped. Without
  // this, deep links like "?p=<paraId>#documents/<docId>" silently
  // drop the paragraph anchor between cold-load and paintDocumentsView.
  const fromQuery = new URLSearchParams(window.location.search).get('p');
  const paraId = fromQuery || state.activeId || null;
  // Only honour the paraId when it actually belongs to the docId we're
  // opening, otherwise ignore (it's probably a search-view share URL).
  const paraOk = docId && paraId && _paraIdInDoc(paraId, docId);
  return { docId, paraId: paraOk ? paraId : null };
}

function paintDocsRail() {
  const host = $('#docs-rail-list');
  const headTitle = $('#docs-title');
  const headSub = $('#docs-sub');
  if (!host) return;

  const wantScope = state.docsScope;
  const filterText = state.docsFilter.trim().toLowerCase();

  const docs = [...state.documents.values()].filter(d => {
    if (wantScope === 'gc' && d.type !== 'gc') return false;
    if (wantScope === 'jur' && d.type !== 'jur') return false;
    if (wantScope === 'sp' && d.type !== 'sp') return false;
    if (filterText) {
      const haystack = `${d.name} ${d.signature} ${d.year ?? ''} ${d.committee} ${d.mandate ?? ''} ${d.country ?? ''} ${d.outcome ?? ''}`.toLowerCase();
      if (!haystack.includes(filterText)) return false;
    }
    return true;
  });

  // v19.63 (P1 audit): the composition line counts the WHOLE catalogue
  // (text filter applied, scope tab NOT applied). Counting the
  // scope-filtered list made the header read "0 Jurisprudence cases ·
  // 0 Special Procedures reports" whenever the GC tab was active —
  // which reads as "this database has no case law". The scope tab
  // narrows the rail list; the header describes what exists.
  const allDocs = wantScope === 'all' ? docs : [...state.documents.values()].filter(d => {
    if (!filterText) return true;
    const haystack = `${d.name} ${d.signature} ${d.year ?? ''} ${d.committee} ${d.mandate ?? ''} ${d.country ?? ''} ${d.outcome ?? ''}`.toLowerCase();
    return haystack.includes(filterText);
  });
  const gcDocs = allDocs.filter(d => d.type === 'gc').length;
  const jurDocs = allDocs.filter(d => d.type === 'jur').length;
  const spDocs = allDocs.filter(d => d.type === 'sp').length;
  // When the JUR catalogue hasn't lazy-loaded yet, fall back to the
  // manifest totals so the line never shows a misleading zero.
  const jurShown = jurDocs || state.jur?.manifest?.counts?.documents || 0;
  const spShown  = spDocs  || state.manifest?.counts?.spDocuments || 0;
  if (headTitle) headTitle.textContent = `${docs.length.toLocaleString()} document${docs.length === 1 ? '' : 's'}`;
  if (headSub) headSub.innerHTML = `${gcDocs} General Comment${gcDocs === 1 ? '' : 's'} · ${jurShown.toLocaleString()} Jurisprudence case${jurShown === 1 ? '' : 's'} · ${spShown.toLocaleString()} Special Procedures report${spShown === 1 ? '' : 's'}`;

  if (!docs.length) {
    // v19.63 (P2 audit): recovery action instead of a dead end — mirror
    // the search view's empty-state pattern.
    host.innerHTML = `<div class="docs-rail-empty">
      No documents match ${filterText ? `“${escape(state.docsFilter.trim())}”` : 'the current filter'}.
      ${filterText ? '<button class="btn btn-ghost docs-rail-empty-clear" type="button">Clear filter</button>' : ''}
    </div>`;
    host.querySelector('.docs-rail-empty-clear')?.addEventListener('click', () => {
      state.docsFilter = '';
      const inp = document.getElementById('docs-filter');
      if (inp) inp.value = '';
      paintDocsRail();
    });
    return;
  }

  // type → committee → docs (newest first)
  const groups = { gc: new Map(), jur: new Map(), sp: new Map() };
  for (const d of docs) {
    const bucket = groups[d.type];
    if (!bucket) continue;
    if (!bucket.has(d.committee)) bucket.set(d.committee, []);
    bucket.get(d.committee).push(d);
  }
  for (const t of ['gc', 'jur', 'sp']) {
    for (const list of groups[t].values()) {
      list.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    }
  }
  const sortedCommittees = (bucket) =>
    [...bucket.keys()].sort((a, b) => bucket.get(b).length - bucket.get(a).length || a.localeCompare(b));

  const html = [];
  if (groups.gc.size && (wantScope === 'all' || wantScope === 'gc')) {
    html.push('<div class="docs-rail-section">General Comments</div>');
    for (const c of sortedCommittees(groups.gc)) html.push(renderRailCommittee(c, groups.gc.get(c), 'gc'));
  }
  if (groups.jur.size && (wantScope === 'all' || wantScope === 'jur')) {
    html.push(`<div class="docs-rail-section jur">${escape(jurTreatyLabel())} jurisprudence</div>`);
    for (const c of sortedCommittees(groups.jur)) html.push(renderRailCommittee(c, groups.jur.get(c), 'jur'));
  }
  if (groups.sp.size && (wantScope === 'all' || wantScope === 'sp')) {
    html.push('<div class="docs-rail-section sp">Special Procedures</div>');
    for (const c of sortedCommittees(groups.sp)) html.push(renderRailCommittee(c, groups.sp.get(c), 'sp'));
  }
  host.innerHTML = html.join('');

  // v19.48: TRUE single-delegation click handler (was attaching 3,176
  // individual listeners — visible jank when the rail rebuilds). Bind
  // once via dataset flag; subsequent renders just replace innerHTML.
  if (!host.dataset.delegateBound) {
    host.dataset.delegateBound = '1';
    host.addEventListener('click', (e) => {
      const a = e.target.closest('.docs-rail-row');
      if (!a) return;
      e.preventDefault();
      const docId = a.dataset.docId;
      if (docId) openDocReader(docId);
    });
    // v19.56.5: persist user expand/collapse on each <details> toggle so
    // the choice survives across re-renders (filter typing, doc opening,
    // scope switches all rebuild innerHTML). The `toggle` event does not
    // bubble — must use capture phase to delegate from the host.
    host.addEventListener('toggle', (e) => {
      const det = e.target;
      if (!det || !det.matches?.('.docs-rail-committee')) return;
      const key = det.dataset.collapseKey;
      if (!key) return;
      if (det.open) state.docsRailExpanded.add(key);
      else state.docsRailExpanded.delete(key);
    }, true);
  }
}

function renderRailCommittee(committee, list, type) {
  const collapseKey = `${type}::${committee}`;
  // v19.56.5: default-collapsed. Three reasons we force-open anyway:
  //  (a) user has explicitly toggled this group open (persisted in
  //      state.docsRailExpanded).
  //  (b) the active document lives in this committee — collapsing would
  //      hide the row we're currently reading, which is disorienting.
  //  (c) a filter narrows the rail to a small number of docs — auto-
  //      expanding while filtering avoids the "empty list" puzzle where
  //      the only matching doc is hidden behind a collapsed body.
  const isActiveCommittee = state.docsActiveDocId
    && list.some(d => d.docId === state.docsActiveDocId);
  const isFiltered = (state.docsFilter || '').trim().length > 0;
  const open = state.docsRailExpanded.has(collapseKey) || isActiveCommittee || isFiltered;
  const rows = list.map(d => {
    const isActive = state.docsActiveDocId === d.docId;
    const statusBadge = (d.status === 'superseded' ? '<span class="docs-status superseded">superseded</span>'
                      : d.status === 'revised'   ? '<span class="docs-status revised">revised</span>' : '')
                      + (isNewSinceVisit(d) ? '<span class="docs-status new" title="Added since your last visit">new</span>' : '');
    // v19.46: when the rail title is a shortened "First et al." form, surface
    // the full applicant list as a hover tooltip so users can still see who
    // is involved without leaving the rail.
    const fullCaseName = (d.caseNameDisplay && d.caseName && d.caseNameDisplay !== d.caseName)
      ? d.caseName : '';
    return `
      <a class="docs-rail-row ${type} ${isActive ? 'is-active' : ''}"
         href="#documents/${encodeURIComponent(d.docId)}"
         data-doc-id="${escape(d.docId)}"
         ${fullCaseName ? `title="${escape(fullCaseName)}"` : ''}>
        <span class="docs-rail-row-sig mono">${escape(d.signature || d.symbol || '—')}</span>
        <span class="docs-rail-row-title">${escape(displayDocTitle(d) || d.docId)}${statusBadge}</span>
        <span class="docs-rail-row-meta mono">${d.year ?? '—'} · ${d.paragraphCount ?? 0}¶</span>
      </a>`;
  }).join('');
  return `
    <details class="docs-rail-committee ${type}" ${open ? 'open' : ''} data-collapse-key="${escape(collapseKey)}">
      <summary>
        <span class="docs-rail-committee-name">${escape(committee)}</span>
        <span class="docs-rail-committee-count">${list.length}</span>
      </summary>
      <div class="docs-rail-rows">${rows}</div>
    </details>`;
}

// ─── Reader: open a document ─────────────────────────────────────────────
//
// Loads JUR shards on demand, paints the centre body, sets the URL, and
// seeds the right drawer.  Reusable: search-view code can also call this
// when the user wants to "read the whole document".
//
// v19.51.4 (audit C3): each call captures `state.docsOpenRun` at entry
// and re-checks after every `await`. A second `openDocReader()` call
// (e.g. user clicks doc B before A's shard load resolves) bumps the
// counter; A's continuation bails on its next runId check instead of
// clobbering B's docsActive* state with stale data.
// Citation errata (December 2026 audit): wrong references to general comments found in this
// document, from https://lszoszk.github.io/treaty-body-citation-network/errors.html . The document text is
// not changed; a note above it lists the errors and marks the paragraphs.
const ERRATA_URL = '/treaty-body-citation-network/data/errors.json';
let _errataByDoc = null;
async function loadCitationErrata() {
  if (_errataByDoc) return _errataByDoc;
  // Only on the public site, where the audit is published alongside (same origin).
  if (location.hostname !== 'lszoszk.github.io') return (_errataByDoc = new Map());
  try {
    const rows = await fetch(ERRATA_URL, { cache: 'no-cache' }).then(r => r.ok ? r.json() : []);
    _errataByDoc = new Map();
    for (const r of rows) {
      if (!r.unhrdb) continue;
      const u = new URL(r.unhrdb);
      const docId = decodeURIComponent((u.hash.match(/#documents\/(.+)$/) || [])[1] || '');
      if (!docId) continue;
      r._paraId = u.searchParams.get('p');
      if (!_errataByDoc.has(docId)) _errataByDoc.set(docId, []);
      _errataByDoc.get(docId).push(r);
    }
  } catch (e) { _errataByDoc = new Map(); }
  return _errataByDoc;
}
async function paintCitationErrata(doc, docId) {
  if (!docId) return;
  const map = await loadCitationErrata();
  const rows = map.get(docId);
  if (!rows || !rows.length || state.docsActiveDocId !== docId) return;
  const host = document.getElementById('docs-reader-body');
  if (!host || host.querySelector('.docs-errata')) return;
  const where = r => ['para. ' + r.paragraph, r.footnote ? 'footnote ' + r.footnote : ''].filter(Boolean).join(', ');
  const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
  const items = rows.map(r => {
    const copy = r.status === 'copy of the database only';
    const href = r._paraId ? `?p=${encodeURIComponent(r._paraId)}#documents/${encodeURIComponent(docId)}` : `#documents/${encodeURIComponent(docId)}`;
    return `<li><a href="${escape(href)}" class="docs-errata-where">${escape(where(r))}</a>: ${escape(cap(r.problem))}${copy ? ' <span class="docs-errata-copy">(error of this database copy only; the official text reads correctly)</span>' : ''}${r.status === 'same defect' ? ' <span class="docs-errata-copy">(same error again)</span>' : ''}</li>`;
  }).join('');
  const box = document.createElement('aside');
  box.className = 'docs-errata';
  box.setAttribute('role', 'note');
  box.innerHTML = `<div class="folio garnet">Citation errata</div>
    <p>${rows.length === 1 ? 'One reference to a general comment in this document was found to be wrong' : rows.length + ' references to general comments in this document were found to be wrong'} by the <a href="https://lszoszk.github.io/treaty-body-citation-network/errors.html#q=${encodeURIComponent(doc.signature || docId)}" target="_blank" rel="noopener">citation audit of December 2026</a>. The text below is unchanged.</p>
    <ul>${items}</ul>`;
  const head = host.querySelector('.docs-reader-head');
  if (head) head.after(box); else host.prepend(box);
  for (const r of rows) {
    if (!r._paraId) continue;
    const el = host.querySelector(`.docs-reader-para[data-para-id="${CSS.escape(r._paraId)}"]`);
    if (el) { el.classList.add('has-errata'); el.title = 'Citation errata: ' + cap(r.problem); }
  }
}

async function openDocReader(docId, { paraId = null, fromUrl = false } = {}) {
  const runId = ++state.docsOpenRun;
  let doc = state.documents.get(docId);
  // Stable-URL fallback — the joint-comment docId scheme was
  // normalised in the May 2026 batch (e.g. "cmw-c-gc-7cerd-c-gc-38" →
  // "cmw-c-gc-7-cerd-c-gc-38").  Old URLs are kept alive by looking up
  // any doc that lists the requested id in its `alternativeIds`.
  if (!doc) {
    for (const d of state.documents.values()) {
      if (Array.isArray(d.alternativeIds) && d.alternativeIds.includes(docId)) {
        doc = d;
        // Paragraph ids are positional, and a merged duplicate's paragraphs
        // are position-identical to the survivor's — carry the pinpoint over
        // before the URL is rewritten below.
        if (paraId && _paraIdInDoc(paraId, docId)) {
          paraId = d.docId + paraId.slice(docId.length);
        }
        // Rewrite the URL silently to the new canonical id so subsequent
        // shares use the current scheme.
        if (!fromUrl) {
          const url = new URL(window.location);
          url.hash = `documents/${encodeURIComponent(d.docId)}`;
          if (paraId) url.searchParams.set('p', paraId);
          window.history.replaceState(null, '', url.toString());
        }
        docId = d.docId;
        break;
      }
    }
  }
  if (!doc) {
    console.warn('[openDocReader] unknown docId', docId);
    return;
  }
  // v19.56.11: GA4 doc-open event. Dedupe per (docId + paraId) so a
  // double-click or re-mount doesn't double-count. Captures the doc
  // type (gc/jur/sp) and committee for cohort-breakdown reports.
  trackEvent('document_open', {
    doc_id: docId,
    doc_type: doc.type || 'unknown',
    committee: doc.committee || '',
    para_id: paraId || undefined,
    from_url: fromUrl ? 1 : 0,
  }, { dedupeKey: `doc_open:${docId}:${paraId || ''}`, dedupeMs: 500 });

  // v19.48: JUR paragraphs live in lazy shards. Pull ONLY the shard
  // this doc lives in (~1-3 MB) instead of the whole corpus
  // (~30 MB sequential). doc.shardId is set at ingest time
  // (e.g. "jur_CCPR_2014-2015"). Falls back to the full loader for
  // legacy records that lack the field.
  if (doc.type === 'jur') {
    const shardId = doc.shardId;
    const alreadyLoaded = shardId && state.jur.loadedShards.has(shardId);
    if (!alreadyLoaded) {
      try {
        // v19.63 (P2 audit): tell the user how much is coming — on a slow
        // connection an unsized "Loading…" reads as frozen.
        const shardBytes = state.jur?.manifest?.files?.[`shards/${shardId}.json`]?.bytes;
        const mb = shardBytes ? ` (${(shardBytes / 1048576).toFixed(1)} MB)` : '';
        $('#docs-reader-body').innerHTML = `<div class="docs-reader-loading">Loading jurisprudence shard${mb}…</div>`;
        if (shardId) {
          await loadJurShard(shardId);
        } else if (!state.jur.loaded) {
          await loadJurCorpus();
        }
      } catch (e) {
        console.warn('[jur shard load failed]', e);
        // Don't leave a stale "Loading…" — give the user a way forward.
        $('#docs-reader-body').innerHTML =
          '<div class="docs-reader-loading">Couldn’t load this case’s text (network error). <button class="btn btn-ghost" onclick="location.reload()">Retry</button></div>';
        return;
      }
      if (runId !== state.docsOpenRun) return;
    }
  }

  // v19.60: a doc's body comes from the corpus matching its type —
  // GC from corpus.json (ensureCorpusReady), SP from the lazy
  // sp-corpus.json (ensureSpCorpusReady). Both loaders are idempotent,
  // so awaiting them unconditionally also covers the cold deep-link
  // case (#documents/<id> opened before any background pre-warm).
  if (doc.type === 'gc') {
    try {
      $('#docs-reader-body').innerHTML = '<div class="docs-reader-loading">Loading document corpus…</div>';
      await ensureCorpusReady();
    } catch (e) { console.warn('[corpus load failed]', e); }
    if (runId !== state.docsOpenRun) return;
  } else if (doc.type === 'sp') {
    try {
      $('#docs-reader-body').innerHTML = '<div class="docs-reader-loading">Loading Special Procedures document…</div>';
      // v19.64: pull only this doc's committee shard. doc.shardId is set
      // at ingest time (e.g. "sp_SR_Food"); pre-split records without it
      // fall back to the legacy monolithic loader.
      if (doc.shardId) await loadSpShard(doc.shardId);
      else await ensureSpCorpusReady();
    } catch (e) { console.warn('[sp corpus load failed]', e); }
    if (runId !== state.docsOpenRun) return;
  }

  // v19.80: a JUR pinpoint that is not one of this case's paragraphs is a
  // superseded id (old positional "<docId>-NNNN" or an earlier label) from
  // a shared link, a citation row or a saved item. The shard is in by now,
  // so its legacyIds usually answer locally; otherwise the API does. A
  // removed record (null) opens the case at the top. The canonical id
  // replaces the old one in the URL, so the next share uses it.
  let paraIdResolved = false;
  if (paraId && doc.type === 'jur' && state.paragraphById.get(paraId)?.docId !== docId) {
    const canon = await resolveParagraphId(paraId);
    if (runId !== state.docsOpenRun) return;
    if (canon !== paraId) { paraId = canon; paraIdResolved = true; }
  }

  state.docsActiveDocId = docId;
  state.docsActiveParaId = paraId;

  // Reading mode: collapse the mast + docs-mast into a thin context bar
  // (see the READING MODE block in app.css) and surface the open doc's
  // signature + short title next to the wordmark.
  document.body.classList.add('doc-reading');
  const mastCtx = $('#mast-doc-context');
  if (mastCtx) {
    mastCtx.textContent = [doc.signature || doc.symbol, (state.lang === 'es' && doc.nameShortEs) || doc.nameShort || doc.name]
      .filter(Boolean).join(' · ');
  }

  // URL: keep the user's deep link alive on reload / share.
  if (!fromUrl || paraIdResolved) {
    const url = new URL(window.location);
    url.hash = `documents/${encodeURIComponent(docId)}`;
    if (paraId) url.searchParams.set('p', paraId); else url.searchParams.delete('p');
    window.history.replaceState(null, '', url.toString());
  }

  paintDocReaderBody(doc, paraId);
  paintCitationErrata(doc, docId);
  paintDocDrawer(doc);
  syncLangControl();
  // Keep rail row in sync (highlight new active row).
  paintDocsRail();
  // v19.6 (B1): tab <title> reflects the open doc.
  updateDocumentTitle();
  // Reference managers see the open document, not the app shell.
  updateScholarlyMeta(doc);
  // Scroll the rail so the active row is visible.
  document.querySelector('.docs-rail-row.is-active')?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

// ===== Print (roadmap item 6) =====
// The print stylesheet hides the app chrome; this collects the open
// document's footnotes into a numbered list at the end, since the in-page
// popovers cannot print.
function buildPrintFootnotes() {
  document.getElementById('print-footnotes')?.remove();
  const docId = state.docsReaderDocId || documentIdForParagraphId(document.querySelector('#docs-reader-body .docs-reader-para')?.dataset.paraId);
  if (!docId) return;
  const items = [];
  for (const el of document.querySelectorAll('#docs-reader-body .docs-reader-para')) {
    const para = state.paragraphById.get(el.dataset.paraId);
    for (const fn of (para?.footnotes || [])) {
      if (fn && typeof fn === 'object' && fn.text) items.push(`<li><span class="mono">${escape(String(fn.mark ?? fn.n ?? ''))}</span> ${escape(fn.text)}</li>`);
    }
  }
  if (!items.length) return;
  const box = document.createElement('section');
  box.id = 'print-footnotes';
  box.className = 'print-only';
  box.innerHTML = `<h2>Footnotes</h2><ol class="print-footnotes-list">${items.join('')}</ol>`;
  document.getElementById('docs-reader-body')?.appendChild(box);
}
window.addEventListener('beforeprint', buildPrintFootnotes);
window.addEventListener('afterprint', () => document.getElementById('print-footnotes')?.remove());
document.addEventListener('click', (e) => {
  if (e.target.closest?.('#docs-reader-print')) { buildPrintFootnotes(); window.print(); }
});

// ===== In-reader find-in-document (v19.62) =====
// Native Cmd/Ctrl+F cannot reach text inside the reader's nested
// overflow:auto pane (the app shell locks html,body to 100vh/hidden), so
// matches below the fold are unreachable. This provides find scoped to
// the reader: highlights every match via the CSS Custom Highlight API
// (zero DOM mutation — doesn't disturb footnote markers / treaty refs)
// and navigates between them. Degrades to scroll-into-view only where
// the Highlight API is unavailable.
const _readerFind = {
  q: '', ranges: [], idx: -1,
  supported: typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight !== 'undefined',
};

function _readerFindClearHighlights() {
  if (!_readerFind.supported) return;
  CSS.highlights.delete('reader-find');
  CSS.highlights.delete('reader-find-current');
}

function computeReaderFind(query) {
  _readerFind.q = query;
  _readerFind.ranges = [];
  _readerFind.idx = -1;
  _readerFindClearHighlights();
  const stream = document.querySelector('#docs-reader-body .docs-reader-stream');
  const count = document.getElementById('reader-find-count');
  const q = (query || '').trim().toLowerCase();
  if (!stream || q.length < 2) { if (count) count.textContent = ''; return; }

  const walker = document.createTreeWalker(stream, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      // Skip the marker column (¶N, cite/copy buttons) — match body text only.
      if (node.parentElement && node.parentElement.closest('.docs-reader-para-marker')) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const ranges = [];
  let node;
  while ((node = walker.nextNode())) {
    const hay = node.nodeValue.toLowerCase();
    let from = 0, i;
    while ((i = hay.indexOf(q, from)) !== -1) {
      const r = document.createRange();
      r.setStart(node, i);
      r.setEnd(node, i + q.length);
      ranges.push(r);
      from = i + q.length;
    }
  }
  _readerFind.ranges = ranges;
  if (_readerFind.supported && ranges.length) {
    CSS.highlights.set('reader-find', new Highlight(...ranges.map(r => r.cloneRange())));
  }
  if (count) count.textContent = ranges.length ? `1 / ${ranges.length}` : 'no matches';
  if (ranges.length) gotoReaderFind(0);
}

function gotoReaderFind(target) {
  const n = _readerFind.ranges.length;
  if (!n) return;
  _readerFind.idx = ((target % n) + n) % n;
  const r = _readerFind.ranges[_readerFind.idx];
  const count = document.getElementById('reader-find-count');
  if (count) count.textContent = `${_readerFind.idx + 1} / ${n}`;
  if (_readerFind.supported) {
    CSS.highlights.set('reader-find-current', new Highlight(r.cloneRange()));
  }
  const anchor = r.startContainer.parentElement;
  if (anchor && anchor.scrollIntoView) {
    anchor.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

function openReaderFind() {
  const bar = document.getElementById('reader-find');
  if (!bar) return;
  bar.hidden = false;
  const input = document.getElementById('reader-find-input');
  if (input) { input.focus(); input.select(); }
}

function closeReaderFind() {
  _readerFind.q = '';
  _readerFind.ranges = [];
  _readerFind.idx = -1;
  _readerFindClearHighlights();
  const bar = document.getElementById('reader-find');
  const input = document.getElementById('reader-find-input');
  const count = document.getElementById('reader-find-count');
  if (input) input.value = '';
  if (count) count.textContent = '';
  if (bar) bar.hidden = true;
}

// Wire the find bar after each reader repaint. Uses on* assignment (not
// addEventListener) so re-running on repaint is idempotent. Restores an
// in-progress query if the reader repainted (e.g. after a bookmark toggle).
function setupReaderFind() {
  const input = document.getElementById('reader-find-input');
  if (!input) return;
  input.oninput = () => computeReaderFind(input.value);
  input.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); gotoReaderFind(_readerFind.idx + (e.shiftKey ? -1 : 1)); }
    else if (e.key === 'Escape') { e.preventDefault(); closeReaderFind(); }
  };
  const prev = document.getElementById('reader-find-prev');
  const next = document.getElementById('reader-find-next');
  const close = document.getElementById('reader-find-close');
  const toggle = document.getElementById('docs-reader-find-toggle');
  if (prev)  prev.onclick  = () => gotoReaderFind(_readerFind.idx - 1);
  if (next)  next.onclick  = () => gotoReaderFind(_readerFind.idx + 1);
  if (close) close.onclick = () => closeReaderFind();
  if (toggle) toggle.onclick = () => openReaderFind();
  if (_readerFind.q) {
    document.getElementById('reader-find').hidden = false;
    input.value = _readerFind.q;
    computeReaderFind(_readerFind.q);
  }
}

// Document-level "Cite" menu in the reader header. Same format list and
// same stored preference as the per-paragraph menu, but built with no
// paragraph, so the citation refers to the report as a whole.
function setupDocumentCite(doc) {
  const wrap = document.getElementById('docs-reader-cite');
  if (!wrap || !doc) return;
  wrap.querySelectorAll('.cite-opt').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const fmt = CITE_FORMATS.find(f => f.key === btn.dataset.citeKey);
      if (!fmt) return;
      try {
        await navigator.clipboard?.writeText(fmt.build(doc, null));
      } catch {
        showFeedbackToast({ ok: false, _msg: 'Clipboard write failed', _mark: '⚠' });
        return;
      }
      setPrefCiteFmt(fmt.key);
      wrap.querySelectorAll('.cite-opt').forEach(b => b.classList.remove('is-default'));
      btn.classList.add('is-default');
      wrap.open = false;
      showFeedbackToast({ ok: true, _msg: `${fmt.name} citation copied`, _mark: '”' });
    });
  });
  // Click outside closes the popover — <details> has no such behaviour.
  // Replace the previous paint's listener instead of stacking one per paint.
  if (setupDocumentCite._outside) document.removeEventListener('click', setupDocumentCite._outside);
  setupDocumentCite._outside = (e) => {
    if (wrap.open && !wrap.contains(e.target)) wrap.open = false;
  };
  document.addEventListener('click', setupDocumentCite._outside);
}

// Cmd/Ctrl+F → open the in-reader find, but ONLY when the documents
// reader is the visible view (otherwise leave native find alone).
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'f') {
    const body = document.getElementById('docs-reader-body');
    // Only intercept when a document is actually open (the #reader-find bar
    // exists). On the empty Documents state there's no in-reader find, so
    // let native Cmd/Ctrl+F through instead of dead-keying it. (audit Medium)
    if (body && body.offsetParent !== null && document.getElementById('reader-find')) {
      e.preventDefault();
      openReaderFind();
    }
  }
});

// O(1) paragraph activation in the reader — swap the is-active class
// instead of re-rendering the whole document body. paintDocReaderBody is
// O(N) over up to ~1,009 paragraphs (rebuild + re-bind N listeners +
// re-init the find bar), but active/inactive paragraphs render IDENTICAL
// DOM (action buttons always present; only .is-active differs), so a
// class swap is a complete substitute for plain-click activation — and it
// avoids resetting the find bar and re-scrolling. (audit Medium perf)
function setReaderActivePara(doc, id) {
  const host = $('#docs-reader-body');
  if (!host) return;
  host.querySelector('.docs-reader-para.is-active')?.classList.remove('is-active');
  host.querySelector(`#reader-para-${CSS.escape(id)}`)?.classList.add('is-active');
  state.docsActiveParaId = id;
}

function paintDocReaderBody(doc, paraId) {
  const host = $('#docs-reader-body');
  if (!host) return;
  const sourceUrl = officialSourceUrl(doc);
  const profile = sourceProfile(doc.type);

  // v19.50.1 (audit H5): when the user lands here from a search result,
  // continue highlighting the matched terms — the dossier already does
  // this, so without it the highlights vanish the moment the reader
  // takes over the centre pane and the user loses the eye-anchor that
  // brought them here. Empty query → terms is `[]`, no-op in
  // renderParagraphHtml's fast path.
  //
  // v19.56.7: highlighting suppressed in the document reader.
  // Reason: the `<mark class="hl">…</mark>` wrappers around individual
  // search-term tokens (e.g., "article" and "6" wrapped separately)
  // split the input that annotateTreatyText scans for "article N"
  // patterns — the regex requires `articles? \s+ \d+` contiguously,
  // and the intervening `</mark> <mark>` tags break that. The
  // clickable article-reference popover is a stronger affordance for
  // a researcher reading the full text than fading search highlights;
  // the dossier in the Search tab still highlights matches there.
  // Search query state is otherwise preserved (returning to Search
  // restores the filter + result list).
  const readerTerms = [];

  // v19.51 (audit Classes A + B): filter out metadata-as-paragraph
  // noise (Class B) and duplicate-preamble paragraphs (Class A).
  // The data fix in _docs_internal/sanitize_metadata_paragraphs.py +
  // resplit_gc_paragraphs.py removes these from corpus.json / jur
  // shards, but a future ingest could reintroduce them — this runtime
  // guard keeps the reader clean unconditionally.
  const docParagraphs = state.paragraphs.filter(p => p.docId === doc.docId).map(viewPara);
  const preambleText = (
    docParagraphs.find(p => p.isPreamble === true)?.text || ''
  ).trim();
  const paragraphs = docParagraphs.filter(p => {
    // In follow-up reports "State party's response: …" and "Date of adoption of Views: …" are the content.
    if (doc.jurisDecisionType !== 'Follow-up report' && isReaderNoiseStub(p.text)) return false;
    // Class A: a non-preamble paragraph that repeats the preamble verbatim
    // (older `annotated-cedaw-gr*` extraction emitted the entire document
    // twice — once with isPreamble=true, once as ¶1 with identical text).
    if (!p.isPreamble && preambleText && preambleText === (p.text || '').trim()) {
      return false;
    }
    return true;
  });
  if (!paragraphs.length) {
    host.innerHTML = `
      <div class="docs-reader-empty">
        <div class="folio garnet">DOCUMENT BODY UNAVAILABLE</div>
        <p class="serif">The text for ${escape(doc.nameShort || doc.name || doc.docId)} is not loaded.
        ${doc.type === 'jur' ? 'Try reopening — the jurisprudence shard may not have fetched.' : ''}</p>
      </div>`;
    return;
  }

  // OCR-provenance banner. When the document came from a scanned
  // PDF (sourceFormat === "pdf_ocr"), surface that fact prominently in the
  // reader so users know the text passed through OCR and may carry residual
  // character-level errors despite the cleanup pipeline. The banner also
  // exposes the OCR mean confidence and a pre-filled GitHub-issue link so
  // anyone spotting a residual error can flag it in one click.
  const isOcrDoc = doc.sourceFormat === 'pdf_ocr';
  const ocrConf = typeof doc.ocrMeanConf === 'number' ? doc.ocrMeanConf.toFixed(1) : null;
  const issueTitle = encodeURIComponent(`OCR error in ${doc.signature || doc.docId}`);
  const issueBody = encodeURIComponent(
    `**Document:** ${doc.signature || doc.docId}\n` +
    `**Paragraph:** _(¶ number, e.g. ¶3.2)_\n` +
    `**OCR error spotted:**\n\n_(quote the affected word/phrase as it currently reads)_\n\n` +
    `**Should be:**\n\n_(what the original PDF says)_\n\n` +
    `**Original PDF:** ${sourceUrl || '(link to source)'}\n`
  );
  const issueUrl = `https://github.com/lszoszk/generalcomments/issues/new?labels=ocr-error&title=${issueTitle}&body=${issueBody}`;
  // v19.56.2: OCR banner now distinguishes two provenance tiers:
  //   ocrStatus="pass"           → CCPR Cat-Z OCR: 5-stage cleanup + confidence
  //   ocrStatus="tesseract_eng"  → raw Tesseract (1990s scanned CAT cases);
  //                                no post-processing, no confidence numbers,
  //                                stronger "verify before citing" warning.
  const ocrCleaned = doc.ocrStatus === 'pass';
  const ocrTone = ocrCleaned ? 'cleaned' : 'raw';
  const ocrBanner = isOcrDoc
    ? `<aside class="docs-reader-ocr-banner ocr-banner-${ocrTone}">
         <span class="ocr-banner-tag">OCR · ${ocrCleaned ? 'CLEANED' : 'RAW'}</span>
         <div class="ocr-banner-body">
           ${ocrCleaned
             ? `<strong>Recovered from a scanned PDF via OCR${ocrConf ? ` (mean confidence ${ocrConf}%)` : ''}.</strong>
               Text passed through Tesseract + a 5-stage corpus cleanup pipeline
               (mechanical fn-marker repairs, Tesseract TSV-leak strip, ~80
               letter-substitution rules, hand-vetted mangled-word audit).
               Residual character-level errors may remain — please cite
               cautiously and verify against the
               ${sourceUrl ? `<a href="${escape(sourceUrl)}" target="_blank" rel="noopener">original PDF</a>` : 'original PDF'}.`
             : `<strong>⚠ Recovered from a scanned PDF via raw OCR (Tesseract eng).</strong>
               This document came from a 1990s scanned image with no embedded
               text layer. Output is the direct Tesseract result — no
               post-cleanup, no confidence audit. Expect noticeable
               character-level errors (especially with diacritics, footnote
               markers, and proper names). <strong>Do not cite without
               verifying against the
               ${sourceUrl ? `<a href="${escape(sourceUrl)}" target="_blank" rel="noopener">original PDF</a>` : 'original PDF'}.</strong>`}
           <a class="ocr-banner-report" href="${issueUrl}" target="_blank" rel="noopener" title="Open a pre-filled GitHub issue">↗ report an OCR error</a>
         </div>
       </aside>`
    : '';

  // v19.46: when the displayed title is a shortened "First et al." form,
  // expose the full applicant list under a <details> disclosure so the
  // long list is one click away (and the title attribute carries it for
  // hover discovery).
  const isShortened = doc.caseNameDisplay && doc.caseName && doc.caseNameDisplay !== doc.caseName;
  const fullCaseHtml = isShortened
    ? `<details class="docs-reader-applicants">
         <summary><span class="folio">FULL APPLICANT LIST</span></summary>
         <p class="serif docs-reader-applicants-body">${escape(doc.caseName)}</p>
       </details>`
    : '';

  // v19.56: documentLinks "Read in:" strip retired from the UI until parity
  // with the non-CCPR committees is achieved (data ingested only for CCPR
  // via the v19.47 CCPR-Centre batch). The field is still on documents —
  // re-enable by restoring the langStripHtml block once CAT/CRC/CEDAW/etc.
  // are tagged.
  const langStripHtml = '';

  const head = `
    <header class="docs-reader-head">
      <div class="folio garnet">${escape(formatDocHeadline(doc, { compact: true }))}</div>
      <h1 class="docs-reader-title"${isShortened ? ` title="${escape(doc.caseName)}"` : ''}>${escape(displayDocTitle(doc) || doc.docId)}</h1>
      <div class="docs-reader-meta mono">
        ${doc.signature ? `<span>${escape(doc.signature)}</span>` : ''}
        ${documentDateText(doc, profile) ? `<span>${escape(documentDateText(doc, profile))}</span>` : ''}
        ${doc.country ? `<span>${escape(doc.country)}${doc.countryCode ? ` <span class="country-code mono">${escape(doc.countryCode)}</span>` : ''}</span>` : ''}
        ${doc.type === 'sp' && doc.mandate
          ? `<span title="Mandate holder">${escape(doc.mandate)}</span>`
          : (doc.committee || doc.treaty ? `<span>${escape(doc.committee || doc.treaty)}</span>` : '')}
        ${doc.type === 'jur' && jurDecisionSummary(doc) ? `<span class="jur-decision-line" title="${escape(jurDecisionSummary(doc, { full: true }))}">${escape(jurDecisionSummary(doc, { full: true }))}</span>` : ''}
        <span>${paragraphs.length} ${paragraphs.length === 1 ? 'paragraph' : 'paragraphs'}</span>
        ${sourceUrl ? `<a href="${escape(sourceUrl)}" target="_blank" rel="noopener" class="docs-reader-source">↗ official source</a>` : ''}
        <button type="button" class="docs-reader-find-toggle" id="docs-reader-find-toggle" title="Find in document (⌘F / Ctrl+F)" aria-label="Find in document">⌕ Find</button>
        <button type="button" class="docs-reader-find-toggle" id="docs-reader-print" title="Print or save as PDF — the document alone, footnotes at the end" aria-label="Print this document">⎙ Print</button>
        <details class="docs-reader-cite" id="docs-reader-cite">
          <summary class="docs-reader-find-toggle" title="Copy a citation for the whole document" aria-label="Cite this document">” Cite</summary>
          <div class="docs-reader-cite-pop">
            ${(() => { const pk = getPrefCiteFmt(); return CITE_FORMATS.map(c => `
              <button type="button" class="cite-opt ${c.key === pk ? 'is-default' : ''}" data-cite-key="${escape(c.key)}">
                <span class="cite-fmt">${escape(c.fmt)}</span>
                <span class="cite-name">${escape(c.name)}</span>
              </button>`).join(''); })()}
          </div>
        </details>
      </div>
      ${legalStatusWarningHtml(doc, 'docs-reader-status-warning')}
      ${currentRelationshipHtml(doc, 'docs-reader-relationship')}
      ${langStripHtml}
      ${fullCaseHtml}
      ${ocrBanner}
      ${spTextBannerHtml(doc, sourceUrl)}
    </header>`;

  // Emit only the section LEVELS that changed since the previous
  // paragraph, each at its own depth. So a hop from
  //   [V. Obligations, A. General, 4. Previous]
  // to
  //   [V. Obligations, A. General, 5. New]
  // emits ONLY "5. New" (level-2 styling — the only thing that changed).
  // A hop across a higher branch emits multiple lines, one per new
  // level. The right-pane outline holds the full hierarchy so users can
  // always recover where they are; the middle pane stays scannable.
  let prevPath = [];
  const derivedKeys = derivedSpOutline(doc, paragraphs)?.keyByParaId || null;
  const body = paragraphs.map(p => {
    const isPre = p.isPreamble === true || p.n === 0;
    const marker = isPre
      ? '<span class="docs-preamble-badge">PREAMBLE</span>'
      : (p.n != null ? `¶${escape(String(p.n))}` : `¶${p.idx}`) + enOnlyBadge(p);
    const isActive = p.id === paraId;
    const isBm = bmHas(p.id);
    const isPin = pinHas(p.id);
    const hasNote = noteHas(p.id);
    let sectionHead = '';
    let curSectionKey = '';
    if (p.section) {
      const path = Array.isArray(p.section) ? p.section : [String(p.section)];
      curSectionKey = path.join(' › ');
      // Find length of common prefix with prevPath.
      let commonLen = 0;
      while (commonLen < prevPath.length && commonLen < path.length
             && prevPath[commonLen] === path[commonLen]) {
        commonLen++;
      }
      // Emit one heading per level beyond the common prefix.  Each
      // heading carries its own depth-N class for visual hierarchy.
      if (commonLen < path.length) {
        sectionHead = path.slice(commonLen).map((title, i) => {
          const depth = commonLen + i;
          const fullKey = path.slice(0, depth + 1).join(' › ');
          return `<h3 class="docs-reader-section depth-${depth}" data-section-key="${escape(fullKey)}" title="${escape(curSectionKey)}">${escape(title)}</h3>`;
        }).join('');
      }
      prevPath = path;
    } else {
      // No extracted section: fall back to the derived key so the outline
      // scroll-spy can still follow along. No rollup <h3> is emitted — the
      // heading is already visible at the tail of the preceding paragraph.
      curSectionKey = derivedKeys?.get(p.id) || '';
      prevPath = [];
    }
    return `
      ${sectionHead}
      <div class="docs-reader-para ${isActive ? 'is-active' : ''} ${isBm ? 'is-bookmarked' : ''} ${isPin ? 'is-pinned' : ''} ${hasNote ? 'has-note' : ''}" id="reader-para-${escape(p.id)}" data-para-id="${escape(p.id)}" data-section-key="${escape(curSectionKey)}">
        <div class="docs-reader-para-marker">
          <span class="mono">${marker}</span>
          <button class="docs-para-bm ${isBm ? 'on' : ''}" data-act="bm" title="${isBm ? 'Remove bookmark' : 'Bookmark this paragraph'}">${isBm ? '★' : '☆'}</button>
          <button class="docs-para-act docs-para-act-cite" data-act="cite" title="Cite this paragraph in your preferred format" aria-label="Cite this paragraph">
            <span class="mono">cite</span>
          </button>
          <button class="docs-para-act docs-para-act-copy" data-act="copy" title="Copy paragraph text to clipboard" aria-label="Copy paragraph text">
            <span class="mono">copy</span>
          </button>
          <button class="docs-para-act docs-para-act-copycite" data-act="copycite" title="Copy the paragraph with its citation and a link that resolves it" aria-label="Copy paragraph with citation and link">
            <span class="mono">copy+cite</span>
          </button>
          <button class="docs-para-act docs-para-act-flag" data-act="flag" title="Report a problem with this paragraph (wrong article link, OCR, metadata…)" aria-label="Report a problem with this paragraph">
            <span class="mono">flag</span>
          </button>
          ${hasNote ? '<span class="docs-para-note-flag" title="You have a note on this paragraph">✎</span>' : ''}
        </div>
        <p class="docs-reader-para-text serif">${annotateTreatyText(emphasiseTrailingSubhead(renderParagraphHtml(p.text, p.footnotes, { terms: readerTerms }), doc?.type), doc?.committee, p?.citedArticles)}</p>
        ${renderUnanchoredNotes(p.footnotes)}
      </div>`;
  }).join('');

  // v19.62: in-reader find bar. Native Cmd/Ctrl+F cannot reach text in
  // this nested overflow:auto pane (the shell locks html,body), so we
  // ship our own. Sticky at the top of the scroll pane; opened via the
  // ⌕ toggle or Cmd/Ctrl+F (see setupReaderFind / the global handler).
  const findBar = `
    <div class="reader-find" id="reader-find" hidden role="search">
      <span class="reader-find-icon" aria-hidden="true">⌕</span>
      <input type="search" id="reader-find-input" class="reader-find-input"
             placeholder="Find in document…" aria-label="Find in document" autocomplete="off" />
      <span class="reader-find-count mono" id="reader-find-count" aria-live="polite"></span>
      <button type="button" class="reader-find-nav" id="reader-find-prev" title="Previous match (Shift+Enter)" aria-label="Previous match">↑</button>
      <button type="button" class="reader-find-nav" id="reader-find-next" title="Next match (Enter)" aria-label="Next match">↓</button>
      <button type="button" class="reader-find-close" id="reader-find-close" title="Close (Esc)" aria-label="Close find">✕</button>
    </div>`;
  host.innerHTML = findBar + head + `<div class="docs-reader-stream">${body}</div>`;
  setupReaderFind();
  setupDocumentCite(doc);

  // Per-paragraph click handlers (delegated by data-act).
  host.querySelectorAll('.docs-reader-para').forEach(el => {
    const id = el.dataset.paraId;
    el.addEventListener('click', (e) => {
      // Footnote markers: open popover, swallow further handling so the
      // paragraph doesn't re-paint underneath us.
      const fn = e.target.closest('button.fn-marker');
      if (fn) {
        e.stopPropagation();
        e.preventDefault();
        openFnPopover(fn);
        return;
      }
      // v19.56.6: treaty article-reference button — same popover UX
      // that Search dossier and Ask answer already use. Swallow the
      // click so the paragraph isn't promoted to active underneath.
      const tArt = e.target.closest('button.treaty-article-ref');
      if (tArt) {
        e.stopPropagation();
        e.preventDefault();
        showTreatyPopover(tArt);
        return;
      }
      const btn = e.target.closest('button[data-act]');
      if (btn) {
        e.stopPropagation();
        if (btn.dataset.act === 'bm')  { bmToggle(id); paintWorkspaceBadge(); }
        if (btn.dataset.act === 'cite') {
          // One-click cite using the user's preferred format
          // (set via the docs-drawer <details> Cite menu). Mid-panels
          // never open a chooser — that's the drawer's job.
          const para = state.paragraphById.get(id);
          if (para) copyCiteWithPref(btn, para);
          return;                                  // skip the re-paint
        }
        if (btn.dataset.act === 'copycite') {
          e.stopPropagation();
          const para = state.paragraphById.get(id);
          if (para) copyParagraphWithCite(btn, para);
          return;
        }
        if (btn.dataset.act === 'copy') {
          // Copy raw paragraph text to clipboard.  Strips inline
          // [[fn:N]] markers + footnote-marker glyphs so the copied text
          // reads cleanly without UI artifacts.
          const para = state.paragraphById.get(id);
          if (para) copyParagraphText(btn, para);
          return;
        }
        if (btn.dataset.act === 'flag') {
          // v19.62: report a problem with this exact paragraph. Opens the
          // existing report modal pre-filled with paraId + docId; submits
          // to /api/feedback (feedback.jsonl on the VM) for weekly triage.
          openReportModal({ paraId: id, docId: doc.docId });
          return;
        }
        // pin/flag/link actions removed in v19.43 — moved to workspace
        // dossier where they're more discoverable when actually needed.
        // Re-paint just this paragraph row + drawer.
        state.docsActiveParaId = id;
        paintDocReaderBody(doc, id);
        paintDocDrawer(doc);
        return;
      }
      // If the user is mid-drag selecting text inside this paragraph,
      // don't activate it — the re-paint would wipe the selection.
      // We allow native browser select-and-copy as the default
      // behaviour; activation requires a click without a selection.
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed
          && sel.anchorNode && el.contains(sel.anchorNode)
          && sel.focusNode && el.contains(sel.focusNode)) {
        return;
      }
      // Plain click → make this the active paragraph (drawer follows).
      // O(1) class swap instead of a full document re-render (audit Medium perf).
      setReaderActivePara(doc, id);
      paintDocDrawer(doc);
      const url = new URL(window.location);
      url.searchParams.set('p', id);
      window.history.replaceState(null, '', url.toString());
    });
  });

  // If we have a target ¶, scroll it into view (centre of the pane).
  if (paraId) {
    const el = host.querySelector(`#reader-para-${CSS.escape(paraId)}`);
    if (el) {
      // Wait one tick so layout is settled before scrolling.
      requestAnimationFrame(() => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    }
  }

  // Outline scroll-spy.  As the user scrolls through the
  // middle pane, find the topmost-visible paragraph and highlight the
  // matching `.docs-outline-link` in the right-pane outline. Because
  // the middle pane only emits the changed level of each section
  // header, the scroll-spy is what tells the user "you're in II › B"
  // — without forcing the body to repeat the full path.
  setupOutlineScrollSpy(host);
}

let _outlineScrollSpy = null;
function setupOutlineScrollSpy(host) {
  // Tear down any previous observer (re-painting the body re-creates
  // paragraph elements, so the old observer would leak references).
  if (_outlineScrollSpy) {
    _outlineScrollSpy.disconnect();
    _outlineScrollSpy = null;
  }
  if (!('IntersectionObserver' in window)) return;
  const paras = host.querySelectorAll('.docs-reader-para[data-section-key]:not([data-section-key=""])');
  if (!paras.length) return;
  const visible = new Map();    // element → intersectionRatio
  const observer = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) visible.set(e.target, e.intersectionRatio);
      else                  visible.delete(e.target);
    }
    if (!visible.size) return;
    // Pick the topmost visible para (smallest top boundingRect).
    let topmost = null, topmostY = Infinity;
    for (const el of visible.keys()) {
      const r = el.getBoundingClientRect();
      if (r.top < topmostY) { topmost = el; topmostY = r.top; }
    }
    if (!topmost) return;
    const key = topmost.dataset.sectionKey || '';
    if (!key) return;
    // Find the outline link whose section is a PREFIX of (or equal to)
    // the current paragraph's full section key — that's the leaf the
    // paragraph belongs to.  Mark it active; clear all others.
    const links = document.querySelectorAll('.docs-outline-link');
    let bestLink = null, bestLen = -1;
    links.forEach(a => {
      const linkKey = a.dataset.sectionKey || '';
      if (!linkKey) return;
      if (key === linkKey || key.startsWith(linkKey + ' › ')) {
        if (linkKey.length > bestLen) { bestLink = a; bestLen = linkKey.length; }
      }
    });
    links.forEach(a => a.classList.toggle('is-active', a === bestLink));
    // Auto-scroll the active link into view in the drawer if it's offscreen.
    if (bestLink) {
      const linkRect = bestLink.getBoundingClientRect();
      const drawerRect = bestLink.closest('.docs-outline-list')?.getBoundingClientRect();
      if (drawerRect && (linkRect.top < drawerRect.top || linkRect.bottom > drawerRect.bottom)) {
        bestLink.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }, {
    // Trigger when the paragraph passes the upper third of the viewport.
    rootMargin: '-25% 0px -65% 0px',
    threshold: [0, 0.1, 0.5, 1],
  });
  paras.forEach(p => observer.observe(p));
  _outlineScrollSpy = observer;
}

// ─────────── Citation graph (build_citation_graph.py) ───────────
// docs/citations/index.json holds, per document, the documents it cites
// (its authorities) and the documents citing it, each with the number of
// citing paragraphs and the first citing paragraph id. Loaded once, lazily,
// the first time a reader drawer or dossier asks for it.
// Related paragraphs (build_related.py): BGE nearest neighbours from other
// General Comments, for the GC paragraphs that have vectors.
async function loadRelatedIndex() {
  if (state.related) return state.related;
  if (!state.relatedLoading) {
    const sha = state.manifest?.files?.['related/gc.json']?.sha || '';
    state.relatedLoading = fetchJson(`${DATA_BASE}related/gc.json${sha ? `?v=${sha}` : ''}`)
      .then(data => { state.related = data?.related || {}; return state.related; })
      .catch(e => { console.warn('[related] index unavailable:', e.message); state.related = {}; return state.related; })
      .finally(() => { state.relatedLoading = null; });
  }
  return state.relatedLoading;
}
function _relatedRowsHtml(paraId) {
  const rows = state.related?.[paraId] || [];
  return rows.map(([otherId, score]) => {
    const p = state.paragraphById.get(otherId);
    const doc = state.documents.get(p?.docId || documentIdForParagraphId(otherId) || '');
    if (!doc) return '';
    const snippet = String(p?.text || '').replace(/\[\[fn:\d+\]\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 150);
    return `<li><a class="related-row" href="#" data-doc="${escape(doc.docId)}" data-para="${escape(otherId)}" title="similarity ${score}">
        <span class="related-head"><span class="mono dim">${escape(doc.signature || '')}</span> <span class="related-doc">${escape(doc.nameShort || doc.name || doc.docId)}</span> <span class="mono dim">¶${escape(String(p?.n ?? ''))}</span></span>
        <span class="related-snip">${escape(snippet)}${snippet.length === 150 ? '…' : ''}</span>
      </a></li>`;
  }).join('');
}
function _bindRelatedRows(host) {
  host.querySelectorAll('.related-row').forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    openDocReader(a.dataset.doc, { paraId: a.dataset.para });
    if (state.view !== 'documents') setView('documents');
  }));
}
async function paintRelatedForParagraph(host, para, { collapsed = false } = {}) {
  if (!host || !para || para.type !== 'gc') { if (host) host.hidden = true; return; }
  await loadRelatedIndex();
  if (host.dataset.para && host.dataset.para !== para.id) return;
  host.dataset.para = para.id;
  const html = _relatedRowsHtml(para.id);
  if (!html) { host.hidden = true; return; }
  host.hidden = false;
  const list = `<ol class="related-list">${html}</ol>
    <p class="serif dim docs-cite-note">Nearest neighbours by BGE-large embedding, other documents only; General Comments have vectors today, decisions and reports do not.</p>`;
  host.innerHTML = collapsed
    ? `<details class="dossier-related-more"><summary class="folio">Related paragraphs (${(html.match(/<li>/g) || []).length})</summary>${list}</details>`
    : `<h3 class="folio">Related paragraphs <span class="dim">General Comments</span></h3>${list}`;
  _bindRelatedRows(host);
}

async function loadCitationIndex() {
  if (state.citations) return state.citations;
  if (!state.citationsLoading) {
    const sha = state.manifest?.files?.['citations/index.json']?.sha || '';
    state.citationsLoading = fetchJson(`${DATA_BASE}citations/index.json${sha ? `?v=${sha}` : ''}`)
      .then(data => { state.citations = data?.docs || {}; return state.citations; })
      .catch(e => { console.warn('[citations] index unavailable:', e.message); state.citations = {}; return state.citations; })
      .finally(() => { state.citationsLoading = null; });
  }
  return state.citationsLoading;
}
function citationLinks(docId) {
  const entry = state.citations?.[docId];
  return { cites: entry?.cites || [], citedBy: entry?.citedBy || [] };
}
function _citeRowHtml([otherId, count, firstPara], direction) {
  const other = state.documents.get(otherId);
  if (!other) return '';
  const label = other.type === 'jur' ? publicDocTitle(other) : (other.nameShort || other.name || otherId);
  // "Cited by" rows land on the citing paragraph; "Cites" rows open the authority itself.
  const para = direction === 'citedBy' ? (firstPara || '') : '';
  return `<li><a class="docs-cite-row" href="#" data-doc="${escape(otherId)}" data-para="${escape(para)}" title="${escape(other.signature || '')}">
      <span class="mono dim">${escape(other.signature || '')}</span>
      <span class="docs-cite-title">${escape(label)}</span>
      <span class="docs-cite-count mono dim" title="${count === 1 ? 'one citing paragraph' : `${count} citing paragraphs`}">${count}¶</span>
    </a></li>`;
}
function _citeListHtml(rows, direction, limit = 12) {
  const shown = rows.slice(0, limit).map(r => _citeRowHtml(r, direction)).join('');
  const rest = rows.length > limit
    ? `<li><button type="button" class="btn btn-ghost docs-cite-more" data-direction="${direction}">Show all ${rows.length}</button></li>`
    : '';
  return `<ol class="docs-cite-list" data-direction="${direction}">${shown}${rest}</ol>`;
}
async function paintDrawerCitations(doc) {
  const host = $('#docs-drawer-cites');
  if (!host || !doc) return;
  await loadCitationIndex();
  // The drawer may have moved on to another document while the index loaded.
  if (host.dataset.doc && host.dataset.doc !== doc.docId) return;
  const { cites, citedBy } = citationLinks(doc.docId);
  host.dataset.doc = doc.docId;
  if (!cites.length && !citedBy.length) { host.hidden = true; return; }
  host.hidden = false;
  host.innerHTML = `
    <h3 class="folio">Cited by <span class="dim">${citedBy.length}</span></h3>
    ${citedBy.length ? _citeListHtml(citedBy, 'citedBy') : '<p class="serif dim" style="font-size:12px">No document in the corpus cites this one.</p>'}
    <h3 class="folio">Cites <span class="dim">${cites.length}</span></h3>
    ${cites.length ? _citeListHtml(cites, 'cites') : '<p class="serif dim" style="font-size:12px">No reference to another document in the corpus was found.</p>'}
    <p class="serif dim docs-cite-note">References found in the text and footnotes (UN symbols, "general comment No. N", "communication No. N/YYYY"). Whole graph: <a href="${DATA_BASE}citations/graph.json" download>JSON</a> · <a href="${DATA_BASE}citations/graph.csv" download>CSV</a>.</p>`;
  host.querySelectorAll('.docs-cite-row').forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    openDocReader(a.dataset.doc, { paraId: a.dataset.para || null });
  }));
  host.querySelectorAll('.docs-cite-more').forEach(btn => btn.addEventListener('click', () => {
    const direction = btn.dataset.direction;
    const rows = direction === 'citedBy' ? citedBy : cites;
    const list = host.querySelector(`.docs-cite-list[data-direction="${direction}"]`);
    if (!list) return;
    list.outerHTML = _citeListHtml(rows, direction, rows.length);
    host.querySelectorAll('.docs-cite-row').forEach(a => a.addEventListener('click', e => {
      e.preventDefault();
      openDocReader(a.dataset.doc, { paraId: a.dataset.para || null });
    }));
  }));
}
async function fillDossierCitations(doc) {
  const slot = $('#dossier-cites');
  if (!slot || !doc) return;
  await loadCitationIndex();
  if (!$('#dossier-cites') || state.activeId !== slot.dataset.para) return;
  const { cites, citedBy } = citationLinks(doc.docId);
  slot.textContent = `cited by ${citedBy.length} · cites ${cites.length}`;
  slot.title = 'Documents in this corpus citing this one / cited by it — open the document for the lists.';
}

function paintDocDrawer(doc) {
  // Remember the document for the once-bound collapse button (see below).
  const _collapseBtn = $('#docs-drawer-collapse');
  if (_collapseBtn) _collapseBtn._drawerDoc = doc;
  const drawer = $('#docs-drawer');
  const body = $('#docs-drawer-body');
  if (!drawer || !body) return;
  drawer.hidden = false;
  drawer.classList.toggle('is-collapsed', state.docsDrawerCollapsed);

  if (state.docsDrawerCollapsed) {
    body.innerHTML = '';
    return;
  }

  const paraId = state.docsActiveParaId;
  const para = paraId ? state.paragraphById.get(paraId) : null;
  const paragraphs = state.paragraphs.filter(p => p.docId === doc.docId).map(viewPara);

  // Outline shows each unique section ONCE, with the paragraph
  // range that belongs to it. Previously every paragraph carrying the
  // same section was duplicated, producing 15+ identical entries for
  // long sections. Now we walk paragraphs in order, group by canonical
  // section path, and emit one row per group with the leaf heading
  // displayed prominently and the full ancestor chain as a tooltip.
  const outlineGroups = [];
  let prevPath = null;
  for (const p of paragraphs) {
    if (!p.section) continue;
    const path = Array.isArray(p.section) ? p.section : [String(p.section)];
    const same = prevPath && prevPath.length === path.length && prevPath.every((t, i) => t === path[i]);
    if (!same) {
      // One row per heading level the paragraph opens, so a heading with no
      // paragraph directly under it (IV, opening straight into IV.A) still
      // gets its own row, as it gets its own heading in the stream.
      let common = 0;
      while (prevPath && common < prevPath.length && common < path.length - 1
             && prevPath[common] === path[common]) common++;
      for (let d = common; d < path.length; d++) {
        outlineGroups.push({
          firstId: p.id,
          firstN:  p.n ?? null,
          lastN:   p.n ?? null,
          path: path.slice(0, d + 1),
          depth: d,
        });
      }
      prevPath = path;
    } else {
      const cur = outlineGroups[outlineGroups.length - 1];
      cur.lastN = p.n ?? cur.lastN;
    }
  }
  // Reports with no extracted structure fall back to the headings the prose
  // itself announces, so the drawer can navigate them too.
  if (!outlineGroups.length) {
    const derived = derivedSpOutline(doc, paragraphs);
    if (derived) outlineGroups.push(...derived.groups);
  }

  const formatRange = g => (
    g.firstN != null && g.lastN != null && g.firstN !== g.lastN
      ? `¶${g.firstN}–${g.lastN}`
      : `¶${g.firstN ?? '—'}`
  );
  const outlineHtml = outlineGroups.length
    ? `<ol class="docs-outline-list">${
        outlineGroups.map(g => {
          const leaf = g.path[g.path.length - 1] || '';
          const ancestors = g.path.slice(0, -1).join(' › ');
          const tooltip = g.path.join(' › ');
          const sectionKey = tooltip;   // same canonical key used on paragraphs
          return `
            <li class="docs-outline-item depth-${g.depth}">
              <a class="docs-outline-link" href="#" data-jump="${escape(g.firstId)}" data-section-key="${escape(sectionKey)}" title="${escape(tooltip)}">
                <span class="mono dim">${escape(formatRange(g))}</span>
                <span class="docs-outline-leaf">${escape(leaf)}</span>
                ${ancestors ? `<span class="docs-outline-ancestors dim">${escape(ancestors)}</span>` : ''}
              </a>
            </li>`;
        }).join('')
      }</ol>`
    : '<p class="serif dim" style="font-size:12px">No headings detected — every paragraph is reachable from the body.</p>';

  // Workspace + cite block (only meaningful when a paragraph is active).
  const wsHtml = para ? `
    <div class="docs-drawer-block">
      <h3 class="folio">Active paragraph</h3>
      <div class="docs-drawer-active mono">${escape(para.id)}${para.n != null ? ` · ¶${escape(String(para.n))}` : ''}</div>
      <div class="docs-drawer-actions">
        <button class="btn btn-ghost" id="dw-bm" type="button">${bmHas(para.id) ? '★ Bookmarked' : '☆ Bookmark'}</button>
      </div>
      <textarea class="docs-drawer-note serif" id="dw-note" rows="3"
                placeholder="Private note — autosaved per paragraph.">${escape(noteGet(para.id) || '')}</textarea>
      <details class="docs-drawer-cite">
        <summary class="btn btn-ghost">”  Cite this paragraph</summary>
        <div class="docs-drawer-cite-pop">
          ${(() => { const pk = getPrefCiteFmt(); return CITE_FORMATS.map(c => `
            <button type="button" class="cite-opt ${c.key === pk ? 'is-default' : ''}" data-cite-key="${c.key}">
              <span class="cite-fmt">${escape(c.fmt)}</span>
              <span class="cite-name">${escape(c.name)}</span>
            </button>`).join(''); })()}
        </div>
      </details>
    </div>` : '<div class="docs-drawer-block"><p class="serif dim" style="font-size:12px">Click any paragraph to bookmark, note, pin or cite it.</p></div>';

  body.innerHTML = `
    <div class="docs-drawer-block">
      <h3 class="folio">Outline</h3>
      ${outlineHtml}
    </div>
    ${wsHtml}
    <div class="docs-drawer-related" id="docs-drawer-related" hidden></div>
    <div class="docs-drawer-cites" id="docs-drawer-cites" hidden></div>`;
  paintDrawerCitations(doc);
  {
    const activeEl = document.querySelector('#docs-reader-body .docs-reader-para.is-active');
    const activePara = activeEl ? state.paragraphById.get(activeEl.dataset.paraId) : null;
    if (activePara) paintRelatedForParagraph($('#docs-drawer-related'), activePara);
  }

  // Collapse button. It lives outside the rebuilt drawer body, so bind it
  // once and let the handler read the current document — binding on every
  // paint stacked one listener per repaint and the toggle fired N times.
  const collapseBtn = $('#docs-drawer-collapse');
  if (collapseBtn && !collapseBtn.dataset.bound) {
    collapseBtn.dataset.bound = '1';
    collapseBtn.addEventListener('click', () => {
      state.docsDrawerCollapsed = !state.docsDrawerCollapsed;
      paintDocDrawer(collapseBtn._drawerDoc);
    });
  }

  // Outline jump links — scroll the centre pane.
  body.querySelectorAll('.docs-outline-link').forEach(a => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      const id = a.dataset.jump;
      state.docsActiveParaId = id;
      paintDocReaderBody(doc, id);
      paintDocDrawer(doc);
      const url = new URL(window.location);
      url.searchParams.set('p', id);
      window.history.replaceState(null, '', url.toString());
    });
  });

  if (para) {
    $('#dw-bm')?.addEventListener('click', () => { bmToggle(para.id); paintDocReaderBody(doc, para.id); paintDocDrawer(doc); paintWorkspaceBadge(); });
    // Dw-pin removed — pinning lives on the per-¶ row in the
    // reader body (📌 button next to ☆/cite/flag), so the drawer doesn't
    // duplicate the affordance.

    const noteTa = $('#dw-note');
    if (noteTa) {
      let t;
      const save = () => { noteSet(para.id, noteTa.value); paintWorkspaceBadge(); };
      noteTa.addEventListener('input', () => { clearTimeout(t); t = setTimeout(save, 600); });
      noteTa.addEventListener('blur',  () => { clearTimeout(t); save(); });
    }

    // Cite menu
    body.querySelectorAll('.docs-drawer-cite .cite-opt').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const fmt = CITE_FORMATS.find(f => f.key === btn.dataset.citeKey);
        if (!fmt) return;
        const cite = fmt.build(doc, para);
        try { navigator.clipboard?.writeText(cite); } catch {}
        // Drawer click persists choice as the one-click default.
        setPrefCiteFmt(fmt.key);
        body.querySelectorAll('.docs-drawer-cite .cite-opt').forEach(b => b.classList.remove('is-default'));
        btn.classList.add('is-default');
        const lbl = btn.querySelector('.cite-fmt');
        const orig = lbl.textContent;
        lbl.textContent = '✓';
        setTimeout(() => { lbl.textContent = orig; }, 1100);
      });
    });
  }
}

function syncFiltersToDom() {
  // Label checkboxes
  $$('#filter-labels input[type=checkbox]').forEach(cb => {
    const labelEl = cb.closest('label');
    const value = labelEl?.querySelector('span')?.textContent;
    cb.checked = value ? state.filters.labels.has(value) : false;
  });
  // ANY / ALL toggle
  $$('#labels-mode .aa-opt').forEach(b => {
    b.classList.toggle('is-active', b.dataset.mode === state.filters.labelsMode);
  });
  // Committee chips already get .on applied during render via paintCommitteeChips
}

// ─────────── Facets / Filters UI ───────────
function paintCommitteeFilter(scope) {
  const tbHost = $('#filter-committees');
  const spHost = $('#filter-mandates');
  const subSection = $('#filter-bodies-sp');
  const sectionLabel = $('#bodies-label');

  const baseCommittees = state.baseFacets?.committees || state.facets.committees;
  const tb = baseCommittees.filter(c => !isSp(c.value));
  const sp = baseCommittees.filter(c => isSp(c.value));
  const jur = jurCommitteeFacets();

  tbHost.innerHTML = '';
  spHost.innerHTML = '';

  if (scope === 'gc') {
    sectionLabel.textContent = 'Treaty bodies';
    subSection.hidden = true;
    paintCommitteeChips(tbHost, tb);
  } else if (scope === 'jur') {
    sectionLabel.textContent = 'Jurisprudence treaty body';
    subSection.hidden = true;
    paintCommitteeChips(tbHost, jur, 'jur-chip');
  } else if (scope === 'sp') {
    sectionLabel.textContent = 'Mandates';
    subSection.hidden = true;
    paintSpRail(tbHost, sp);
  } else if (scope === 'rec') {
    sectionLabel.textContent = 'Mechanism';
    subSection.hidden = true;
    paintRecBodyChips(tbHost);
  } else {
    sectionLabel.textContent = 'Treaty bodies';
    subSection.hidden = false;
    paintCommitteeChips(tbHost, mergeFacetItems(tb, jur));
    paintSpRail(spHost, sp);
  }
}

function paintCommitteeChips(container, items, toneClass = '') {
  for (const { value, count } of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    if (isSp(value)) b.classList.add('sp-chip');
    if (toneClass) b.classList.add(toneClass);
    if (state.filters.committees.has(value)) b.classList.add('on');
    b.dataset.committee = value;
    b.innerHTML = `${escape(value)} <span class="dim">${count.toLocaleString()}</span>`;
    b.addEventListener('click', () => {
      if (state.filters.committees.has(value)) state.filters.committees.delete(value);
      else state.filters.committees.add(value);
      b.classList.toggle('on');
      runSearch();
    });
    container.appendChild(b);
  }
}

// ─────────── SP mandate rail (v20) — scalable facet for 46 mandates ───────────
// The flat chip list doesn't scale past ~10 committees. For Special Procedures
// (46 mandates) this renders three behaviours from one component:
//   1. typeahead "Filter mandates…"  → flat, ranked, filtered list
//   2. query/filter active           → only mandates WITH hits, ranked by count,
//                                       capped at SP_RAIL_CAP, + "Show all" expander
//   3. browse (no query) / expanded  → accordion grouped by mandate type
//                                       (Special Rapporteurs / Independent Experts /
//                                       Working Groups). 0-hit rows dimmed when a
//                                       query/filter is active.
// Counts are fed by paintFacetCounts() via refreshSpRail(); the click + filter
// semantics are identical to the old chips (toggle state.filters.committees).
const SP_RAIL_CAP = 8;
const SP_TYPE_ORDER = ['SR', 'IE', 'WG', 'Other'];
const SP_TYPE_LABEL = { SR: 'Special rapporteurs', IE: 'Independent experts', WG: 'Working groups', Other: 'Other mandates' };
function spTypeOf(value) {
  if (/^SR /.test(value)) return 'SR';
  if (/^IE /.test(value)) return 'IE';
  if (/^WG /.test(value)) return 'WG';
  return 'Other';
}

function paintSpRail(host, items) {
  state.spRail = state.spRail || { query: '', expandedAll: false, openGroups: new Set(), counts: new Map(), hasQF: false };
  const r = state.spRail;
  r.items = items.slice();
  r.counts = new Map(items.map(it => [it.value, it.count]));
  r.hasQF = false;
  r.expandedAll = false;
  r.openGroups = new Set(['SR']); // browse default: largest group open, others collapsed
  host.innerHTML = '';
  host.classList.add('sp-rail');

  const filter = document.createElement('input');
  filter.type = 'search';
  filter.className = 'sp-rail-filter';
  filter.placeholder = 'Filter mandates…';
  filter.setAttribute('aria-label', 'Filter Special Procedures mandates');
  filter.value = r.query;
  filter.addEventListener('input', () => { r.query = filter.value; renderSpRailList(); });
  host.appendChild(filter);

  const list = document.createElement('div');
  list.className = 'sp-rail-list';
  host.appendChild(list);

  renderSpRailList();
}

// Called from paintFacetCounts after each search with the live committee
// hit-counts. Re-renders only the list (the filter input keeps focus/value).
function refreshSpRail(countsMap, hasQF) {
  const r = state.spRail;
  if (!r || !document.querySelector('.sp-rail-list')) return;
  if (countsMap && countsMap.size) r.counts = countsMap;
  r.hasQF = !!hasQF;
  if (!hasQF) r.expandedAll = false;
  renderSpRailList();
}

function spRailRow(value, count, zero) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'sp-row';
  if (state.filters.committees.has(value)) b.classList.add('on');
  if (zero) b.classList.add('is-zero');
  b.dataset.committee = value;
  b.innerHTML = `<span class="name">${escape(value)}</span><span class="dim">${count.toLocaleString()}</span>`;
  b.addEventListener('click', () => {
    if (state.filters.committees.has(value)) state.filters.committees.delete(value);
    else state.filters.committees.add(value);
    runSearch();
  });
  return b;
}

function renderSpRailList() {
  const r = state.spRail;
  const list = document.querySelector('.sp-rail-list');
  if (!r || !list) return;
  const cnt = v => r.counts.get(v) ?? 0;
  const withCount = r.items.map(it => ({ value: it.value, count: cnt(it.value) }));
  const byRank = (a, b) => (b.count - a.count) || a.value.localeCompare(b.value);
  list.innerHTML = '';
  const q = (r.query || '').trim().toLowerCase();

  // 1) typeahead → flat, ranked, filtered (ignores caps/grouping)
  if (q) {
    const rows = withCount.filter(it => it.value.toLowerCase().includes(q)).sort(byRank);
    if (!rows.length) { list.innerHTML = `<p class="sp-rail-empty">No mandate matches “${escape(r.query)}”.</p>`; return; }
    rows.forEach(it => list.appendChild(spRailRow(it.value, it.count, r.hasQF && it.count === 0)));
    return;
  }

  // 2) query/filter active, not expanded → top-N ranked hits + "Show all"
  if (r.hasQF && !r.expandedAll) {
    const hits = withCount.filter(it => it.count > 0).sort(byRank);
    if (!hits.length) { list.innerHTML = `<p class="sp-rail-empty">No mandate has matches for this search.</p>`; return; }
    hits.slice(0, SP_RAIL_CAP).forEach(it => list.appendChild(spRailRow(it.value, it.count, false)));
    if (hits.length > SP_RAIL_CAP || r.items.length > hits.length) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'sp-more';
      more.innerHTML = `Show all ${r.items.length} mandates <span class="dim" aria-hidden="true">▾</span>`;
      more.addEventListener('click', () => { r.expandedAll = true; r.openGroups = new Set(SP_TYPE_ORDER); renderSpRailList(); });
      list.appendChild(more);
    }
    return;
  }

  // 3) browse / expanded → accordion grouped by mandate type
  const groups = new Map();
  for (const it of withCount) {
    const t = spTypeOf(it.value);
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(it);
  }
  for (const t of SP_TYPE_ORDER) {
    const arr = groups.get(t);
    if (!arr || !arr.length) continue;
    arr.sort(byRank);
    const open = r.openGroups.has(t);
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'sp-group-head';
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
    head.innerHTML = `<span class="name"><span class="caret" aria-hidden="true">${open ? '▾' : '▸'}</span> ${escape(SP_TYPE_LABEL[t])}</span><span class="dim">${arr.length}</span>`;
    head.addEventListener('click', () => { if (open) r.openGroups.delete(t); else r.openGroups.add(t); renderSpRailList(); });
    list.appendChild(head);
    if (open) arr.forEach(it => list.appendChild(spRailRow(it.value, it.count, r.hasQF && it.count === 0)));
  }
  if (r.hasQF && r.expandedAll) {
    const less = document.createElement('button');
    less.type = 'button';
    less.className = 'sp-more';
    less.innerHTML = `Show top matches only <span class="dim" aria-hidden="true">▴</span>`;
    less.addEventListener('click', () => { r.expandedAll = false; renderSpRailList(); });
    list.appendChild(less);
  }
}

// v19.56.11: labels that exist in the data but should NOT appear as
// concerned-group filter chips. "preamble" is a structural marker
// (paragraph appears in a preamble block) — it's not a concerned-
// group taxonomy entry and was confusing users who expected to filter
// by group affiliation. The label stays on paragraphs (the search
// toggle "search in preambles" still uses it), only the filter chip
// is suppressed.
const LABEL_FILTER_EXCLUDE = new Set(['preamble']);

function paintLabelFilter() {
  const lblHost = $('#filter-labels');
  lblHost.innerHTML = '';
  for (const { value, count } of state.facets.labels) {
    if (LABEL_FILTER_EXCLUDE.has(String(value).toLowerCase())) continue;
    const id = `lbl-${value.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
    const wrap = document.createElement('label');
    wrap.innerHTML = `
      <input type="checkbox" id="${id}" />
      <span>${escape(value)}</span>
      <span class="count">${count.toLocaleString()}</span>
    `;
    wrap.querySelector('input').addEventListener('change', e => {
      if (e.target.checked) state.filters.labels.add(value);
      else state.filters.labels.delete(value);
      runSearch();
    });
    lblHost.appendChild(wrap);
  }
}

// SP report-type filter — small set of values
function paintReportTypeFilter() {
  const host = $('#filter-reporttypes');
  if (!host) return;
  const facet = state.facets.reportTypes || [];
  host.innerHTML = '';
  // Friendly labels
  const niceLabel = {
    'thematic': 'Thematic',
    'annual': 'Annual to UNGA',
    'communications': 'Communications',
    'addendum': 'Addendum',
    'country-visit': 'Country visit',
    'other': 'Other',
  };
  for (const item of facet) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip chip-compact';
    b.dataset.value = item.value;
    b.innerHTML = `${escape(niceLabel[item.value] || item.value)} <span class="chip-count">${item.count}</span>`;
    if (state.filters.reportTypes.has(item.value)) b.classList.add('on');
    b.addEventListener('click', () => {
      if (state.filters.reportTypes.has(item.value)) {
        state.filters.reportTypes.delete(item.value);
      } else {
        state.filters.reportTypes.add(item.value);
      }
      paintReportTypeFilter();
      runSearch();
    });
    host.appendChild(b);
  }
}

// Status filter — supersede toggle
function paintStatusFilter() {
  const cb = $('#filter-show-superseded');
  const cnt = $('#filter-superseded-count');
  if (!cb || !state.facets) return;
  const supEntry = (state.facets.statuses || []).find(s => s.value === 'superseded');
  const n = supEntry ? supEntry.count : 0;
  if (cnt) cnt.textContent = n ? `+${n} hidden` : '';
  cb.checked = state.filters.showSuperseded;
  // Bind once — guard via dataset flag
  if (!cb.dataset.bound) {
    cb.dataset.bound = '1';
    cb.addEventListener('change', () => {
      state.filters.showSuperseded = cb.checked;
      paintStatusFilter();
      runSearch();
    });
  }
}

// v19.50: hide the "Document status" block (superseded toggle) when
// the active scope is JUR or SP — superseded is a GC-only concept,
// the toggle was visible-but-inert in non-GC scopes which read as a
// bug. Mirrors the visibility helpers for report-types / countries /
// outcomes / rights / articles.
function syncStatusFilterVisibility() {
  const block = $('.filter-block-status');
  if (!block) return;
  block.hidden = !(state.scope === 'gc' || state.scope === 'all');
}

// Show or hide the SP report-type filter based on scope
function syncReportTypeFilterVisibility() {
  const block = $('#filter-block-reporttype');
  if (!block) return;
  block.hidden = !(state.scope === 'sp' || state.scope === 'all');
}

// JUR-only state-party filter. The country list is derived from the loaded
// jurisprudence catalog (state.documents) — we don't ship a precomputed
// facet for it. Only displayed when scope === 'jur'.
function computeJurCountryFacet() {
  const counts = new Map();
  for (const d of state.documents.values()) {
    if (d.type !== 'jur' || !d.country) continue;
    counts.set(d.country, (counts.get(d.country) || 0) + (d.paragraphCount || 1));
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => (b.count - a.count) || a.value.localeCompare(b.value));
}

function paintCountryFilter() {
  const host = $('#filter-countries');
  const counter = $('#filter-country-count');
  if (!host) return;
  if (state.scope === 'rec') { paintRecCountryFilter(); return; }
  const label = $('#filter-country-label'); if (label) label.textContent = 'State party';
  const search = $('#filter-countries-search'); if (search) search.hidden = true;
  const facet = computeJurCountryFacet();
  if (counter) counter.textContent = facet.length ? `${facet.length} states` : '';
  host.innerHTML = '';
  for (const { value, count } of facet) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip chip-compact jur-chip';
    if (state.filters.countries.has(value)) b.classList.add('on');
    b.dataset.country = value;
    b.innerHTML = `${escape(value)} <span class="chip-count">${count.toLocaleString()}</span>`;
    b.addEventListener('click', () => {
      if (state.filters.countries.has(value)) state.filters.countries.delete(value);
      else state.filters.countries.add(value);
      b.classList.toggle('on');
      runSearch();
    });
    host.appendChild(b);
  }
}

// Show the JUR state-party filter only when jurisprudence is in scope.
// We hide it on 'all' too — country values would be meaningless next to
// GC + SP paragraphs that don't carry country.
function syncCountryFilterVisibility() {
  const block = $('#filter-block-country');
  if (!block) return;
  block.hidden = !(state.scope === 'jur' || state.scope === 'rec');
}

// ─────────── JUR outcome filter (v19.46) ───────────
// Outcomes come from the precomputed `state.facets.outcomes` (built by
// build_corpus + refreshed on every shard rebuild). Only meaningful for
// jurisprudence — GC/SP paragraphs don't carry an outcome dimension.
const OUTCOME_LABELS = {
  violation_found:    'Violation found',
  inadmissible:       'Inadmissible',
  admissible:         'Admissible',
  discontinued:       'Discontinued',
  merits_no_violation:'No violation on merits',
  views:              'Views adopted',
  other:              'Other',
  decision:           'Decision',
};

function paintOutcomeFilter() {
  const host = $('#filter-outcomes');
  const counter = $('#filter-outcome-count');
  if (!host || !state.facets) return;
  const outcomes = state.facets.outcomes || [];
  if (counter) {
    counter.textContent = state.filters.outcomes.size
      ? `${state.filters.outcomes.size} of ${outcomes.length}`
      : `${outcomes.length} outcomes`;
  }
  host.innerHTML = '';
  for (const { value, count } of outcomes) {
    const id = `filter-outcome-${value}`;
    const wrap = document.createElement('label');
    wrap.innerHTML = `
      <input type="checkbox" id="${id}" data-outcome="${escape(value)}" ${state.filters.outcomes.has(value) ? 'checked' : ''} />
      <span>${escape(OUTCOME_LABELS[value] || value)}</span>
      <span class="count">${count.toLocaleString()}</span>`;
    wrap.querySelector('input').addEventListener('change', e => {
      const v = e.target.dataset.outcome;
      if (e.target.checked) state.filters.outcomes.add(v);
      else state.filters.outcomes.delete(v);
      runSearch();
    });
    host.appendChild(wrap);
  }
}

// JUR-only — same scoping rule as the country filter.
function syncOutcomeFilterVisibility() {
  const block = $('#filter-block-outcome');
  if (!block) return;
  block.hidden = state.scope !== 'jur';
}

// ─────────── JUR decision-type + issue filters (juris.ohchr.org taxonomy) ───────────
const JUR_DOC_FILTERS = [
  { key: 'decisionTypes',     facet: 'decisionTypes',     host: '#filter-decision-types',     count: '#filter-decision-type-count',     block: '#filter-block-decision-type',     noun: 'types',  search: null },
  { key: 'substantiveIssues', facet: 'substantiveIssues', host: '#filter-substantive-issues', count: '#filter-substantive-issue-count', block: '#filter-block-substantive-issue', noun: 'issues', search: '#filter-substantive-issues-search' },
  { key: 'proceduralIssues',  facet: 'proceduralIssues',  host: '#filter-procedural-issues',  count: '#filter-procedural-issue-count',  block: '#filter-block-procedural-issue',  noun: 'issues', search: null },
];

function paintJurDocFilters() {
  if (!state.facets) return;
  for (const spec of JUR_DOC_FILTERS) {
    const host = $(spec.host);
    if (!host) continue;
    const items = state.facets[spec.facet] || [];
    const selected = state.filters[spec.key];
    const counter = $(spec.count);
    if (counter) counter.textContent = selected.size ? `${selected.size} of ${items.length}` : `${items.length} ${spec.noun}`;
    host.innerHTML = '';
    for (const { value, count } of items) {
      const wrap = document.createElement('label');
      wrap.dataset.value = String(value).toLowerCase();
      wrap.innerHTML = `
        <input type="checkbox" data-value="${escape(value)}" ${selected.has(value) ? 'checked' : ''} />
        <span>${escape(value)}</span>
        <span class="count">${count.toLocaleString()}</span>`;
      wrap.querySelector('input').addEventListener('change', e => {
        if (e.target.checked) selected.add(value); else selected.delete(value);
        runSearch();
      });
      host.appendChild(wrap);
    }
    const search = spec.search ? $(spec.search) : null;
    if (search && !search.dataset.bound) {
      search.dataset.bound = '1';
      search.addEventListener('input', () => {
        const q = (search.value || '').toLowerCase().trim();
        host.querySelectorAll('label').forEach(lbl => { lbl.hidden = Boolean(q) && !lbl.dataset.value.includes(q); });
      });
    }
  }
}

function syncJurDocFiltersVisibility() {
  for (const spec of JUR_DOC_FILTERS) {
    const block = $(spec.block);
    if (block) block.hidden = state.scope !== 'jur';
  }
}

// One-line decision header for a case card / reader: type · outcome ·
// substantive articles (short), with procedural issues in the long form.
function jurDecisionSummary(doc, { full = false } = {}) {
  if (!doc || doc.type !== 'jur') return '';
  const parts = [];
  if (doc.jurisDecisionType) parts.push(doc.jurisDecisionType);
  if (doc.outcome && OUTCOME_LABELS[doc.outcome] && !['other', 'decision', 'views'].includes(doc.outcome)) parts.push(OUTCOME_LABELS[doc.outcome]);
  const arts = (doc.jurisSubstantiveArticles || []).map(a => String(a).replace(/\s+/g, ''));
  if (arts.length) {
    const cap = full ? arts.length : 3;
    parts.push(`art. ${arts.slice(0, cap).join(', ')}${arts.length > cap ? ` +${arts.length - cap}` : ''}`);
  }
  if (full) {
    const proc = doc.jurisProceduralIssues || [];
    if (proc.length) parts.push(`procedural: ${proc.join('; ')}`);
    if (doc.interimMeasuresMentioned === true) parts.push('interim measures mentioned');
  }
  return parts.join(' · ');
}

// ─────────── Citation check ("check my text") ───────────
//
// Paste a passage; every UN document symbol, "General Comment No. N",
// "Communication No. N/YYYY" and "X v. State" case name is resolved against
// the catalogue already in memory (state.documents), a pinpointed paragraph
// is checked to exist, and a quotation is compared word by word with the
// source paragraph. The pasted text never leaves the browser: paragraph
// texts arrive by document id (local corpus, /api/document, or the shard).
// The extraction mirrors build_citation_graph.py so the checker and the
// citation graph agree on what counts as a reference.
const CHECK_COMMITTEE_NAMES = [
  ['Human Rights Committee', 'CCPR'],
  ['Committee on Economic, Social and Cultural Rights', 'CESCR'],
  ['Committee on the Elimination of Racial Discrimination', 'CERD'],
  ['Committee on the Elimination of Discrimination against Women', 'CEDAW'],
  ['Committee against Torture', 'CAT'],
  ['Subcommittee on Prevention of Torture', 'CAT-OP'],
  ['Committee on the Rights of the Child', 'CRC'],
  ['Committee on the Protection of the Rights of All Migrant Workers', 'CMW'],
  ['Committee on Migrant Workers', 'CMW'],
  ['Committee on the Rights of Persons with Disabilities', 'CRPD'],
  ['Committee on Enforced Disappearances', 'CED'],
  ['ICCPR', 'CCPR'], ['ICESCR', 'CESCR'], ['ICERD', 'CERD'], ['ICRMW', 'CMW'], ['ICPPED', 'CED'], ['CPED', 'CED'], ['SPT', 'CAT-OP'],
];
const CHECK_COMMITTEE_CODE = new Map(CHECK_COMMITTEE_NAMES.map(([n, c]) => [n.toLowerCase(), c]));
const CHECK_COMMITTEE_SRC = '(' + CHECK_COMMITTEE_NAMES.map(([n]) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + '|\\b(?:CCPR|CESCR|CERD|CEDAW|CAT|CRC|CMW|CRPD|CED)\\b)';
const CHECK_SYMBOL_RE = /\b(?:CCPR|CESCR|CERD|CEDAW|CAT|CRC|CMW|CRPD|CED|HRI|E\/C\.12|E\/CN\.4|A\/HRC|A\/RES|A\/C\.3|A)\/[A-Za-z0-9./()\-]*[A-Za-z0-9)]/g;
const CHECK_GC_RE = /\bgeneral\s+(comments?|recommendations?)\s+(?:Nos?\.?\s*)?(\d{1,3}(?:\s*(?:,|and|&)\s*(?:No\.?\s*)?\d{1,3})*)\b/gi;
const CHECK_GC_SHORT_RE = /\b(CCPR|CESCR|CERD|CEDAW|CAT|CRC|CMW|CRPD|CED)\s+(GC|GR)\s*(?:No\.?\s*)?(\d{1,3})\b/g;
const CHECK_COMM_RE = /\bcommunications?\s+Nos?\.?\s*(\d{1,5}(?:\s*\/\s*\d{4})?(?:\s*(?:,|and|&)\s*\d{1,5}(?:\s*\/\s*\d{4})?)*\s*\/\s*\d{4})\b/gi;
const CHECK_CASE_RE = /\b([A-Z][\w.'’\-]*(?:\s+(?:[A-Z][\w.'’\-]*|et\s+al\.?|and|&))*)\s+v\.?\s+(?:the\s+)?([A-Z][\w'’\-]+(?:\s+(?:of|and|the|[A-Z][\w'’\-]+))*)/g;
const CHECK_PIN_AFTER_RE = /^[\s,;:()]*(?:\(\d{4}\)[\s,;:]*)?(?:at\s+)?(?:paras?\.?|paragraphs?|¶{1,2}|§{1,2})\s*(\d{1,4}(?:\.\d{1,3})*)(?:\s*(?:[-–—]|to|and)\s*(\d{1,4}(?:\.\d{1,3})*))?/i;
const CHECK_PIN_BEFORE_RE = /(?:paras?\.?|paragraphs?|¶{1,2})\s*(\d{1,4}(?:\.\d{1,3})*)(?:\s*(?:[-–—]|to|and)\s*(\d{1,4}(?:\.\d{1,3})*))?\s*(?:of|in)\s*(?:the\s+)?(?:[A-Za-z' ]{0,40}\s)?$/i;
const CHECK_QUOTE_RE = /[“"]([^”"]{40,1500})[”"]/g;
const CHECK_NAME_STOP = new Set(['in', 'the', 'see', 'also', 'case', 'and', 'others', 'et', 'al', 'cf', 'compare', 'contrast', 'but', 'however', 'following', 'unlike']);

function checkNormName(s) {
  return foldDiacritics(String(s || '')).toLowerCase().replace(/[^a-z0-9]+/g, '');
}
function checkNameWords(s) {
  return foldDiacritics(String(s || '')).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !CHECK_NAME_STOP.has(w));
}
function checkNormSymbol(s) {
  return String(s || '').replace(/\s+/g, '').toUpperCase().replace(/[.,;:)]+$/, '');
}
function checkCommitteeCode(raw) {
  return CHECK_COMMITTEE_CODE.get(String(raw).toLowerCase()) || String(raw).toUpperCase();
}

// Lookups over the catalogue in memory, rebuilt when the catalogue grows.
let _checkLookups = null;
function checkLookups() {
  if (_checkLookups && _checkLookups.size === state.documents.size) return _checkLookups;
  const bySig = new Map();
  const ambiguous = new Set();
  const add = (sig, id) => {
    const n = checkNormSymbol(sig);
    if (!n) return;
    if (bySig.has(n) && bySig.get(n) !== id) { ambiguous.add(n); return; }
    bySig.set(n, id);
  };
  const gcByNum = new Map();    // "CCPR|36" → docId, or null when two documents claim it
  const gcMax = new Map();      // committee → highest GC number known
  const commByNum = new Map();  // "CCPR|2348/2014" → [docId]
  const cases = [];
  const countries = new Set();
  for (const d of state.documents.values()) {
    if (d.type === 'rec') continue;
    for (const key of ['signature', 'symbol', 'ohchrSymbol']) if (d[key]) add(d[key], d.docId);
    for (const alt of d.alternativeSignatures || []) add(alt, d.docId);
    const sig = d.signature || '';
    for (const part of sig.split(/\s*[,–—]\s*/)) if (part && part !== sig) add(part, d.docId);
    if (d.type === 'gc') {
      const committees = d.committees?.length ? d.committees : (d.committee ? [d.committee] : []);
      const nums = [...String(d.nameShort || '').matchAll(/\bG[CR]\s?(\d{1,3})\b/g)].map(m => Number(m[1]));
      if (!nums.length) {
        const m = /general\s+(?:comment|recommendation)\s+No\.?\s*(\d{1,3})/i.exec(d.name || '');
        if (m) nums.push(Number(m[1]));
      }
      committees.forEach((com, i) => {
        const num = nums[i] ?? nums[0];
        if (num == null) return;
        const k = `${com}|${num}`;
        gcByNum.set(k, gcByNum.has(k) && gcByNum.get(k) !== d.docId ? null : d.docId);
        gcMax.set(com, Math.max(gcMax.get(com) || 0, num));
      });
    } else if (d.type === 'jur') {
      const com = d.committee || d.treaty || '';
      const numbers = new Set();
      for (const key of ['communicationNumbers', 'jurisCommunicationNumbers']) {
        const v = d[key];
        for (const x of (Array.isArray(v) ? v : (v ? [v] : []))) {
          const m = /(\d{1,5})\s*\/\s*(\d{4})/.exec(String(x));
          if (m) numbers.add(`${m[1]}/${m[2]}`);
        }
      }
      const m = /\/D\/([\d\-&,\s]+)\/(\d{4})/.exec(sig);
      if (m) for (const n of m[1].match(/\d+/g) || []) numbers.add(`${n}/${m[2]}`);
      for (const n of numbers) {
        const k = `${com}|${n}`;
        if (!commByNum.has(k)) commByNum.set(k, []);
        if (!commByNum.get(k).includes(d.docId)) commByNum.get(k).push(d.docId);
      }
      const name = d.caseName || d.caseNameDisplay || '';
      const vi = name.search(/\s+v\.?\s+/i);
      if (vi > 0) {
        const applicant = name.slice(0, vi);
        cases.push({ docId: d.docId, applicantNorm: checkNormName(applicant), applicantWords: checkNameWords(applicant), countryNorm: checkNormName(d.country || '') });
      }
      if (d.country) for (const c of String(d.country).split(/\s*,\s*/)) countries.add(c);
    }
  }
  for (const n of ambiguous) bySig.delete(n);
  // "/Rev.N" and "/Corr.N" tails: alias the bare symbol when that leaves one document.
  const tails = new Map();
  for (const [n, id] of bySig) {
    const base = n.replace(/\/(REV|CORR)\.?\d+$/, '');
    if (base !== n) { if (!tails.has(base)) tails.set(base, new Set()); tails.get(base).add(id); }
  }
  for (const [base, ids] of tails) if (!bySig.has(base) && ids.size === 1) bySig.set(base, [...ids][0]);
  _checkLookups = { size: state.documents.size, bySig, gcByNum, gcMax, commByNum, cases, countries: [...countries] };
  return _checkLookups;
}

// The committee named within 160 characters before a mention, else within
// 90 after it ("General Comment No. 36 of the Human Rights Committee").
function checkCommitteeNear(text, start, end) {
  const before = text.slice(Math.max(0, start - 160), start);
  let last = null;
  for (const m of before.matchAll(new RegExp(CHECK_COMMITTEE_SRC, 'gi'))) last = m[1];
  if (last) return { code: checkCommitteeCode(last), from: last, where: 'before' };
  // Looking ahead stays inside the sentence: "General Comment No. 36 of the
  // Human Rights Committee" counts, the next sentence's committee does not.
  const after = text.slice(end, end + 90).split(/[.;!?\n](?=\s|$)/)[0];
  const m = new RegExp(CHECK_COMMITTEE_SRC, 'i').exec(after);
  return m ? { code: checkCommitteeCode(m[1]), from: m[1], where: 'after' } : null;
}
// The longest leading run of words of a greedy "v. …" capture that names a
// State party known to the jurisprudence catalogue.
function checkCountryPrefix(candidate, countries) {
  const words = candidate.trim().split(/\s+/);
  for (let k = Math.min(6, words.length); k >= 1; k--) {
    const cand = words.slice(0, k).join(' ');
    const n = checkNormName(cand);
    if (n.length < 4 && k === 1 && !/^[A-Z]{2,}$/.test(cand)) continue;
    const hit = countries.find(c => checkNormName(c) === n) || (n.length >= 5 ? countries.find(c => checkNormName(c).startsWith(n)) : null);
    if (hit) return { country: hit, raw: cand };
  }
  return null;
}
function checkMatchCase(applicant, respondent, cases) {
  const appNorm = checkNormName(applicant);
  const words = checkNameWords(applicant);
  const countryNorm = checkNormName(respondent);
  const scored = [];
  for (const c of cases) {
    if (countryNorm && c.countryNorm && c.countryNorm !== countryNorm && !c.countryNorm.includes(countryNorm)) continue;
    let score = 0;
    if (appNorm && (c.applicantNorm === appNorm || c.applicantNorm.endsWith(appNorm) || appNorm.endsWith(c.applicantNorm))) score = 10;
    else score = words.filter(w => c.applicantWords.includes(w)).length * 3;
    if (score) scored.push([score, c.docId]);
  }
  if (!scored.length) return [];
  scored.sort((a, b) => b[0] - a[0]);
  const best = scored[0][0];
  return scored.filter(([sc]) => sc === best).map(([, id]) => id);
}

// Every reference in the text, with its position, kind and pinpoint.
function checkDetect(text) {
  const L = checkLookups();
  const found = [];
  const taken = [];
  const free = (s, e) => !taken.some(([a, b]) => s < b && e > a);
  const push = (m) => { if (m.end <= m.start || !free(m.start, m.end)) return; taken.push([m.start, m.end]); found.push(m); };
  for (const m of text.matchAll(CHECK_SYMBOL_RE)) {
    let raw = m[0];
    // "(… CCPR/C/GC/36)" — a closing parenthesis without its opening one is punctuation.
    while (raw.endsWith(')') && (raw.split('(').length - 1) < (raw.split(')').length - 1)) raw = raw.slice(0, -1);
    const norm = checkNormSymbol(raw);
    if (!/\d/.test(norm) || norm.length < 5) continue;
    push({ kind: 'symbol', start: m.index, end: m.index + raw.length, raw, norm });
  }
  for (const m of text.matchAll(CHECK_GC_RE)) {
    const nums = (m[2].match(/\d{1,3}/g) || []).map(Number);
    push({ kind: 'gc', start: m.index, end: m.index + m[0].length, raw: m[0], gcKind: /recommendation/i.test(m[1]) ? 'gr' : 'gc',
           context: checkCommitteeNear(text, m.index, m.index + m[0].length), numbers: nums });
  }
  for (const m of text.matchAll(CHECK_GC_SHORT_RE)) {
    push({ kind: 'gc', start: m.index, end: m.index + m[0].length, raw: m[0], gcKind: m[2].toUpperCase() === 'GR' ? 'gr' : 'gc',
           context: { code: checkCommitteeCode(m[1]), from: m[1], where: 'inline' }, numbers: [Number(m[3])] });
  }
  for (const m of text.matchAll(CHECK_COMM_RE)) {
    const items = [...m[1].matchAll(/(\d{1,5})(?:\s*\/\s*(\d{4}))?/g)].map(x => ({ n: x[1], y: x[2] || null }));
    for (let i = items.length - 1, y = null; i >= 0; i--) { if (items[i].y) y = items[i].y; else items[i].y = y; }
    push({ kind: 'comm', start: m.index, end: m.index + m[0].length, raw: m[0],
           context: checkCommitteeNear(text, m.index, m.index + m[0].length), numbers: items.filter(x => x.y).map(x => `${x.n}/${x.y}`) });
  }
  for (const m of text.matchAll(CHECK_CASE_RE)) {
    const hit = checkCountryPrefix(m[2], L.countries);
    if (!hit) continue;
    const end = m.index + m[0].length - (m[2].length - hit.raw.length);
    // The applicant capture may start at the sentence's first capitalised word ("In Toussaint"); the matcher scores by words.
    push({ kind: 'case', start: m.index, end, raw: text.slice(m.index, end), applicant: m[1], respondent: hit.country });
  }
  found.sort((a, b) => a.start - b.start);
  for (const f of found) {
    const after = text.slice(f.end, f.end + 90);
    const pm = CHECK_PIN_AFTER_RE.exec(after);
    if (pm) { f.pin = { from: pm[1], to: pm[2] || null, start: f.end, end: f.end + pm[0].length }; continue; }
    const before = text.slice(Math.max(0, f.start - 80), f.start);
    const bm = CHECK_PIN_BEFORE_RE.exec(before);
    f.pin = bm ? { from: bm[1], to: bm[2] || null, start: f.start - (before.length - bm.index), end: f.start } : null;
  }
  return found;
}

function checkOutside(norm) {
  if (/\/(GC|GR)\/\d+/.test(norm)) return { status: 'bad', note: 'No document with this symbol. The General Comments collection is complete for all ten treaty bodies, so a GC symbol that does not resolve is most likely invented or mistyped.' };
  if (/\/D\/\d+\/\d{4}/.test(norm)) return { status: 'bad', note: 'No decision with this symbol in the database (about 98 % of the OHCHR JURIS catalogue is indexed). Verify it on juris.ohchr.org before relying on it.' };
  if (/\/CO\//.test(norm)) return { status: 'outside', note: 'Concluding observations are not in this catalogue; their recommendations are searchable in the Recommendations scope (UHRI records). Open the document on UN Documents to verify.' };
  return { status: 'outside', note: 'Not in this database. Country reports, communications, resolutions and other UN documents are not indexed here; open the symbol on UN Documents to verify it exists.' };
}
function checkItem(f, status, docId, note, label, candidates) {
  const doc = docId ? state.documents.get(docId) : null;
  const item = { mention: f, status, docId: docId || null, doc, label: label || (doc ? formatDocHeadline(doc) : f.raw), notes: note ? [note] : [], candidates: candidates || [], pin: f.pin || null, pinResult: null, quotes: [] };
  if (doc) {
    if (doc.status === 'superseded') {
      item.status = 'warn';
      const rep = doc.supersededBy ? state.documents.get(checkLookups().bySig.get(checkNormSymbol(doc.supersededBy)) || '') : null;
      item.notes.push(`Superseded${doc.supersededBy ? ` by ${doc.supersededBy}` : ''}${rep ? ` (${publicDocTitle(rep)})` : ''} — cite the replacement unless the historical text is the point.`);
      if (rep) item.replacement = rep;
    } else if (doc.status === 'revised' || doc.status === 'corrected') {
      item.status = item.status === 'ok' ? 'warn' : item.status;
      item.notes.push(doc.status === 'revised' ? 'A revised text: make sure the symbol you cite is the revision.' : 'Incorporates an official corrigendum: cite the corrected symbol.');
    }
    if (doc.updatedBy) {
      item.status = item.status === 'ok' ? 'warn' : item.status;
      item.notes.push(`Updated by ${doc.updatedBy}; read and cite the two together where the later guidance applies.`);
    }
  }
  return item;
}
function checkResolve(found) {
  const L = checkLookups();
  const items = [];
  for (const f of found) {
    if (f.kind === 'symbol') {
      const id = L.bySig.get(f.norm) || L.bySig.get(f.norm.replace(/\/(REV|CORR)\.?\d+$/, ''));
      if (id) items.push(checkItem(f, 'ok', id, null));
      else { const o = checkOutside(f.norm); items.push(checkItem(f, o.status, null, o.note, f.norm)); }
      continue;
    }
    if (f.kind === 'gc') {
      const via = f.context ? (f.context.where === 'inline' ? '' : ` — committee taken from “${f.context.from}” nearby`) : '';
      for (const num of f.numbers) {
        const label = `${f.gcKind === 'gr' ? 'General Recommendation' : 'General Comment'} No. ${num}`;
        if (f.context) {
          const com = f.context.code;
          const id = L.gcByNum.get(`${com}|${num}`);
          if (id) { items.push(checkItem(f, 'ok', id, via ? `Resolved as ${com} ${label}${via}.` : null)); continue; }
          const max = L.gcMax.get(com);
          items.push(checkItem(f, 'bad', null, max
            ? `${_CITE_LONG_COMMITTEE[com] || com} has no ${label}: its ${f.gcKind === 'gr' ? 'general recommendations' : 'general comments'} in this database run up to No. ${max}${via}.`
            : `No general comments of ${com} in this database${via}.`, `${com} ${label}`));
          continue;
        }
        const wantGr = f.gcKind === 'gr';
        const cands = [...L.gcByNum.entries()]
          .filter(([k, id]) => id && Number(k.split('|')[1]) === num && /^(CEDAW|CERD)$/.test(k.split('|')[0]) === wantGr)
          .map(([, id]) => id);
        if (cands.length === 1) items.push(checkItem(f, 'ok', cands[0], `Only one committee has a ${label}.`));
        else if (cands.length > 1) items.push(checkItem(f, 'ambiguous', null, `${cands.length} committees have a ${label}; name the committee.`, label, cands));
        else items.push(checkItem(f, 'bad', null, `No committee has a ${label} in this database.`, label));
      }
      continue;
    }
    if (f.kind === 'comm') {
      for (const n of f.numbers) {
        const label = `Communication No. ${n}`;
        const keys = f.context ? [`${f.context.code}|${n}`] : [...L.commByNum.keys()].filter(k => k.endsWith(`|${n}`));
        const ids = [...new Set(keys.flatMap(k => L.commByNum.get(k) || []))];
        if (ids.length === 1) items.push(checkItem(f, 'ok', ids[0], f.context ? null : 'Only one committee has a decision with this number.'));
        else if (ids.length > 1) items.push(checkItem(f, 'ambiguous', null, `${ids.length} decisions carry this number${f.context ? '' : ' (no committee named)'} — add the symbol.`, label, ids));
        else items.push(checkItem(f, 'bad', null, `${label}${f.context ? ` of ${f.context.code}` : ''} is not in the database (about 98 % of the OHCHR JURIS catalogue is indexed; verify on juris.ohchr.org).`, label));
      }
      continue;
    }
    if (f.kind === 'case') {
      const ids = checkMatchCase(f.applicant, f.respondent, L.cases);
      const label = `${f.applicant.trim()} v. ${f.respondent}`;
      if (ids.length === 1) items.push(checkItem(f, 'ok', ids[0], null));
      else if (ids.length > 1) items.push(checkItem(f, 'ambiguous', null, `${ids.length} decisions match this case name; add the communication number or symbol.`, label, ids));
      else items.push(checkItem(f, 'outside', null, 'No treaty-body decision with this name in the database (about 98 % of OHCHR JURIS; regional courts and domestic cases are not covered).', label));
    }
  }
  return items;
}

// Paragraphs of a cited document, by id only: the local corpus for General
// Comments, /api/document for the rest, the static shard as the fallback.
async function checkDocParagraphs(doc) {
  const cache = state.check.paraCache;
  if (cache.has(doc.docId)) return cache.get(doc.docId);
  const local = () => state.paragraphs.filter(p => p.docId === doc.docId && !p._apiOnly);
  const complete = (arr) => arr.length > 0 && (!doc.paragraphCount || arr.length >= doc.paragraphCount - 1);
  let paras = local();
  if (!complete(paras)) {
    if (doc.type === 'gc') {
      await ensureCorpusReady();
      paras = local();
    } else if (apiEnabled() && state.apiOnline !== false) {
      try {
        const body = await apiFetch(`/api/document/${encodeURIComponent(doc.docId)}`, {}, 12_000);
        paras = (body.paragraphs || []).map(p => ({ id: p.para_id, docId: doc.docId, idx: p.idx, n: p.n, section: p.section, text: p.text, type: doc.type }));
        // v19.80: index superseded JUR ids if the server lists them.
        for (const p of body.paragraphs || []) _registerLegacyParaIds({ id: p.para_id, legacyIds: p.legacy_ids || p.legacyIds });
      } catch (e) {
        console.warn('[check] /api/document failed, trying the shard:', e.message);
      }
    }
    if (!complete(paras) && doc.shardId) {
      if (doc.type === 'jur') await loadJurShard(doc.shardId);
      else if (doc.type === 'sp') await loadSpShard(doc.shardId);
      paras = local();
    }
  }
  paras = paras.slice().sort((a, b) => (a.idx ?? 0) - (b.idx ?? 0));
  cache.set(doc.docId, paras);
  return paras;
}
function checkParaNumber(n) {
  return String(n ?? '').trim().replace(/\.$/, '');
}

// Word-level comparison of a quotation with a source text. Tokens are folded
// and lower-cased; footnote markers and punctuation are ignored. Returns the
// share of the quotation's words found in order in the source (containment),
// the differences inside the aligned window and a redline as HTML.
function checkTokens(s) {
  const clean = String(s || '').replace(/\[\[fn:\d+\]\]/g, ' ').replace(/[“”„‟"]/g, ' ').replace(/[‘’‚‛]/g, "'");
  const out = [];
  for (const m of clean.matchAll(/[A-Za-zÀ-ɏ0-9]+(?:['’][A-Za-z]+)?/g)) {
    out.push({ raw: m[0], norm: foldDiacritics(m[0]).toLowerCase().replace(/[^a-z0-9]/g, '') });
  }
  return out.filter(t => t.norm);
}
function checkCompare(quoteText, sourceText) {
  const a = checkTokens(quoteText).slice(0, 400);
  const b = checkTokens(sourceText);
  if (!a.length || !b.length) return { containment: 0, eq: 0, del: a.length, ins: 0, html: escape(quoteText) };
  const n = a.length, m = b.length;
  // LCS table (n+1)×(m+1) as one Uint16Array.
  const W = m + 1;
  const T = new Uint16Array((n + 1) * W);
  for (let i = 1; i <= n; i++) {
    const an = a[i - 1].norm;
    for (let j = 1; j <= m; j++) {
      T[i * W + j] = an === b[j - 1].norm ? T[(i - 1) * W + (j - 1)] + 1 : Math.max(T[(i - 1) * W + j], T[i * W + (j - 1)]);
    }
  }
  // Backtrack into ops.
  const ops = [];
  let i = n, j = m;
  while (i > 0 && j > 0) {
    if (a[i - 1].norm === b[j - 1].norm) { ops.push(['eq', a[i - 1].raw]); i--; j--; }
    else if (T[(i - 1) * W + j] >= T[i * W + (j - 1)]) { ops.push(['del', a[i - 1].raw]); i--; }
    else { ops.push(['ins', b[j - 1].raw]); j--; }
  }
  while (i > 0) { ops.push(['del', a[--i].raw]); }
  while (j > 0) { ops.push(['ins', b[--j].raw]); }
  ops.reverse();
  // Source words before the first and after the last matched word are not
  // differences — the quotation is an excerpt.
  const firstEq = ops.findIndex(o => o[0] === 'eq');
  let lastEq = -1;
  for (let k = ops.length - 1; k >= 0; k--) if (ops[k][0] === 'eq') { lastEq = k; break; }
  const inner = firstEq === -1 ? [] : ops.slice(firstEq, lastEq + 1);
  const outerDel = ops.filter((o, k) => o[0] === 'del' && (firstEq === -1 || k < firstEq || k > lastEq));
  const eq = inner.filter(o => o[0] === 'eq').length;
  const del = inner.filter(o => o[0] === 'del').length + outerDel.length;
  const ins = inner.filter(o => o[0] === 'ins').length;
  const html = [
    ...ops.slice(0, Math.max(firstEq, 0)).filter(o => o[0] === 'del').map(o => `<del>${escape(o[1])}</del>`),
    ...inner.map(o => o[0] === 'eq' ? escape(o[1]) : o[0] === 'del' ? `<del>${escape(o[1])}</del>` : `<ins>${escape(o[1])}</ins>`),
    ...ops.slice(lastEq + 1).filter(o => o[0] === 'del').map(o => `<del>${escape(o[1])}</del>`),
  ].join(' ');
  return { containment: eq / n, eq, del, ins, html };
}
function checkBestParagraph(quoteText, paras) {
  let best = null;
  for (const p of paras) {
    const r = checkCompare(quoteText, p.text || '');
    if (!best || r.containment > best.result.containment) best = { para: p, result: r };
    if (best.result.containment >= 0.99) break;
  }
  return best;
}
function checkQuoteVerdict(r) {
  if (r.containment >= 0.97 && r.del + r.ins === 0) return { status: 'ok', text: 'verbatim' };
  if (r.containment >= 0.9) return { status: 'ok', text: `matches with ${r.del + r.ins} small difference${r.del + r.ins === 1 ? '' : 's'}` };
  if (r.containment >= 0.7) return { status: 'warn', text: `${Math.round(r.containment * 100)} % of the words match; ${r.del} in the quotation are not in the source, ${r.ins} source words are missing` };
  return { status: 'bad', text: `only ${Math.round(r.containment * 100)} % of the words match` };
}

// Attach each quotation to the nearest resolvable citation (after it within
// 350 characters, else before it), then verify pinpoints and quotations.
async function checkVerify(items, text, { quotes = true } = {}) {
  const quoteList = [];
  if (quotes) {
    for (const m of text.matchAll(CHECK_QUOTE_RE)) {
      const q = m[1];
      if (checkTokens(q).length < 6) continue;
      const start = m.index + 1, end = m.index + 1 + q.length;
      const resolvable = items.filter(it => it.doc);
      const after = resolvable.filter(it => it.mention.start >= end && it.mention.start - end <= 350).sort((x, y) => x.mention.start - y.mention.start)[0];
      const before = resolvable.filter(it => it.mention.end <= start && start - it.mention.end <= 350).sort((x, y) => y.mention.end - x.mention.end)[0];
      const owner = after || before;
      const entry = { text: q, start, end, owner: owner || null, result: null };
      quoteList.push(entry);
      if (owner) owner.quotes.push(entry);
    }
  }
  const need = items.filter(it => it.doc && (it.pin || it.quotes.length));
  const docs = new Map(need.map(it => [it.doc.docId, it.doc]));
  const setStatus = (msg) => { const el = $('#check-status'); if (el) el.textContent = msg; };
  let loaded = 0;
  await Promise.all([...docs.values()].map(async (doc) => {
    try { await checkDocParagraphs(doc); }
    catch (e) { console.warn('[check] paragraphs unavailable for', doc.docId, e.message); state.check.paraCache.set(doc.docId, []); }
    loaded++;
    setStatus(`Loading cited documents… ${loaded} / ${docs.size}`);
  }));
  for (const it of need) {
    const paras = state.check.paraCache.get(it.doc.docId) || [];
    if (!paras.length) { it.notes.push('The paragraphs of this document could not be loaded, so the pinpoint and quotation were not checked.'); continue; }
    const numbers = paras.map(p => checkParaNumber(p.n)).filter(Boolean);
    let target = null;
    if (it.pin) {
      const from = paras.find(p => checkParaNumber(p.n) === checkParaNumber(it.pin.from));
      const to = it.pin.to ? paras.find(p => checkParaNumber(p.n) === checkParaNumber(it.pin.to)) : from;
      if (!from || !to) {
        const missing = !from ? it.pin.from : it.pin.to;
        it.status = 'bad';
        it.pinResult = { ok: false, text: `Paragraph ${missing} does not exist in ${it.doc.signature || 'this document'}: it has ${paras.length} paragraphs (¶ ${numbers[0] || '?'}–${numbers[numbers.length - 1] || '?'}).` };
      } else {
        const i0 = paras.indexOf(from), i1 = paras.indexOf(to);
        target = paras.slice(Math.min(i0, i1), Math.max(i0, i1) + 1);
        it.pinResult = { ok: true, text: `Paragraph${target.length > 1 ? 's' : ''} ${it.pin.from}${it.pin.to ? `–${it.pin.to}` : ''} exist${target.length > 1 ? '' : 's'}.`, para: from, paras: target };
      }
    }
    for (const q of it.quotes) {
      const pinned = target ? checkCompare(q.text, target.map(p => p.text || '').join(' ')) : null;
      const best = (!pinned || pinned.containment < 0.9) ? checkBestParagraph(q.text, paras) : null;
      if (pinned && (!best || pinned.containment >= best.result.containment - 0.05)) {
        const v = checkQuoteVerdict(pinned);
        q.result = { ...v, where: `¶ ${it.pin.from}${it.pin.to ? `–${it.pin.to}` : ''}`, html: pinned.html, para: target[0] };
      } else if (best && best.result.containment >= 0.7) {
        const v = checkQuoteVerdict(best.result);
        const elsewhere = it.pin && checkParaNumber(best.para.n) !== checkParaNumber(it.pin.from);
        q.result = { ...v, status: elsewhere ? 'warn' : v.status, where: `¶ ${checkParaNumber(best.para.n) || best.para.idx}`, html: best.result.html, para: best.para,
                     text: elsewhere ? `found in ¶ ${checkParaNumber(best.para.n)}, not in the cited ¶ ${it.pin.from} (${v.text})` : v.text };
      } else {
        const b = best || (pinned ? { result: pinned, para: target[0] } : null);
        q.result = { status: 'bad', where: b?.para ? `best match ¶ ${checkParaNumber(b.para.n) || b.para.idx}` : '', html: b?.result.html || escape(q.text),
                     text: `not found in ${it.doc.signature || 'this document'}${b ? ` (best match ¶ ${checkParaNumber(b.para.n) || b.para.idx}, ${Math.round(b.result.containment * 100)} % of the words)` : ''}`, para: b?.para || null };
      }
      if (q.result.status === 'bad') it.status = 'bad';
      else if (q.result.status === 'warn' && it.status === 'ok') it.status = 'warn';
    }
  }
  return quoteList;
}

const CHECK_STATUS_LABEL = { ok: '✓ found', warn: '⚠ check', bad: '✖ not found', ambiguous: '? ambiguous', outside: '○ outside' };
const CHECK_STATUS_TITLE = {
  ok: 'Resolved to a document in this database; pinpoint and quotation, if any, agree with it.',
  warn: 'Resolved, but something needs a second look: a superseded or updated text, or a quotation that differs from the source.',
  bad: 'No such document, paragraph or quotation in the database.',
  ambiguous: 'Several documents fit; add the committee, the symbol or the communication number.',
  outside: 'Not covered by this database; verify at the source.',
};
function checkOpenUrl(it) {
  if (!it.doc) return '';
  const para = it.pinResult?.para || it.quotes.find(q => q.result?.para)?.result?.para;
  const url = para?.id ? paragraphPermalink({ id: para.id, docId: it.doc.docId, type: it.doc.type }) : documentPermalink(it.doc);
  return url ? url.toString() : '';
}
function checkRenderAnnotated(text, items, quoteList) {
  const spans = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const key = `${it.mention.start}:${it.mention.end}`;
    // Several items can share one mention ("general comments Nos. 3 and 14"): worst status wins.
    const existing = spans.find(s => s.key === key);
    const rank = { bad: 4, ambiguous: 3, warn: 2, outside: 1, ok: 0 };
    if (existing) { if (rank[it.status] > rank[existing.status]) existing.status = it.status; existing.ids.push(i); continue; }
    spans.push({ key, start: it.mention.start, end: it.mention.end, status: it.status, ids: [i], kind: 'cite' });
    if (it.pin && it.pin.end > it.pin.start) spans.push({ key: `pin${key}`, start: it.pin.start, end: it.pin.end, status: it.pinResult ? (it.pinResult.ok ? 'ok' : 'bad') : 'pin', ids: [i], kind: 'pin' });
  }
  for (const q of quoteList) {
    if (!q.owner) continue;
    if (spans.some(s => q.start < s.end && q.end > s.start)) continue;
    spans.push({ key: `q${q.start}`, start: q.start, end: q.end, status: q.result?.status || 'pending', ids: [items.indexOf(q.owner)], kind: 'quote', html: q.result?.html });
  }
  spans.sort((a, b) => a.start - b.start);
  let out = '', pos = 0;
  for (const s of spans) {
    if (s.start < pos) continue;
    out += escape(text.slice(pos, s.start));
    const body = s.kind === 'quote' && s.html ? s.html : escape(text.slice(s.start, s.end));
    out += `<mark class="ck ck-${s.kind} ck-${s.status}" data-ck-row="${s.ids[0]}" title="${escape(CHECK_STATUS_TITLE[s.status] || '')}">${body}</mark>`;
    pos = s.end;
  }
  out += escape(text.slice(pos));
  return out;
}
/* The cited paragraph itself, folded under the pinpoint note. Collapsed by default: the
   verdict is what the reader scans for; the text is one click away when they want to see
   what the citation actually rests on. Long ranges are capped — the reader link opens
   the rest. */
const CHECK_PARA_CAP = 6;
function checkParaBlock(it) {
  const paras = it.pinResult?.ok ? (it.pinResult.paras || (it.pinResult.para ? [it.pinResult.para] : [])) : [];
  if (!paras.length || !it.doc) return '';
  const label = paras.length > 1 ? `paragraphs ${escape(it.pin.from)}–${escape(it.pin.to)}` : `paragraph ${escape(it.pin.from)}`;
  const shown = paras.slice(0, CHECK_PARA_CAP);
  const url = checkOpenUrl(it);
  return `<details class="ck-para">
      <summary class="ck-para-summary" title="Show the text of ${label}"><span class="ck-para-caret" aria-hidden="true">▸</span>${escape(String(it.pinResult.text).replace(/\.$/, ''))} <span class="ck-para-label">· show text</span></summary>
      <div class="ck-para-body serif">
        ${shown.map(p => {
          const n = String(checkParaNumber(p.n) || p.n || '');
          const text = stripFnMarkers(p.text || '').trim();
          const numbered = n && new RegExp('^' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[.)]').test(text);   // corpus text usually opens "3. The right…"
          return `<p class="ck-para-p">${!numbered && n ? `<span class="mono ck-para-n">${escape(n)}.</span> ` : ''}${escape(text)}</p>`;
        }).join('')}
        ${paras.length > shown.length ? `<p class="ck-para-more dim">… and ${paras.length - shown.length} more paragraph${paras.length - shown.length === 1 ? '' : 's'} in this range.</p>` : ''}
        ${url ? `<p class="ck-para-open"><a class="about-link" href="${escape(url)}">Open in the reader ↗</a></p>` : ''}
      </div>
    </details>`;
}
// One row per citation, Hick's-law layout: the verdict and three fixed actions
// (UNHRDB reader, official UN source, cite) on the first line; the resolved
// document on the second; then only what explains the verdict. Notes on how a
// citation was resolved fold away; a quotation identical to the source shows no diff.
function checkActions(it, i) {
  const doc = it.doc;
  if (!doc) return '';
  const url = checkOpenUrl(it);
  const src = officialSourceUrl(doc);
  return `<span class="ck-actions">${
    url ? `<a class="ck-act" href="${escape(url)}" title="Open ${it.pinResult?.ok ? 'the cited paragraph' : 'the document'} in the UNHRDB reader">Reader</a>` : ''}${
    src ? `<a class="ck-act" href="${escape(src)}" target="_blank" rel="noopener" title="Open the official UN document (${escape(doc.signature || 'UN Documents')})">UN source ↗</a>` : ''}${
    doc.type !== 'rec' ? `<button type="button" class="ck-act ck-copy-cite" data-ck-cite="${i}" title="Copy the citation in your default format">” Cite</button>` : ''}</span>`;
}
function checkCandidateLinks(ids) {
  return ids.slice(0, 6).map(id => {
    const d = state.documents.get(id);
    if (!d) return escape(id);
    const src = officialSourceUrl(d);
    return `<span class="ck-cand"><a class="about-link" href="${escape(documentPermalink(d)?.toString() || '#')}" title="${escape(formatDocHeadline(d))} — open in the reader">${escape(d.signature || id)}</a>${
      src ? `<a class="ck-cand-src" href="${escape(src)}" target="_blank" rel="noopener" title="Official UN document">↗</a>` : ''}</span>`;
  }).join(' · ') + (ids.length > 6 ? ` · +${ids.length - 6}` : '');
}
function checkRenderRows(items) {
  return items.map((it, i) => {
    const doc = it.doc;
    const resolved = doc
      ? `<div class="ck-resolved">${sourceBadge(doc.type)} <span class="ck-doc">${escape(formatDocHeadline(doc))}</span> · <span class="mono">${escape(doc.signature || '')}</span></div>`
      : it.candidates.length
        ? `<div class="ck-resolved"><span class="dim">Candidates:</span> ${checkCandidateLinks(it.candidates)}</div>`
        : (it.mention.kind === 'symbol' ? `<div class="ck-resolved"><a class="about-link" href="${escape(unDocsUrl(it.mention.raw) || '#')}" target="_blank" rel="noopener">Look up ${escape(it.mention.norm)} on UN Documents ↗</a></div>` : '');
    const main = [
      ...(it.pinResult ? [`<li class="ck-note ck-note-${it.pinResult.ok ? 'ok' : 'bad'}">${checkParaBlock(it) || escape(it.pinResult.text)}</li>`] : (it.pin && doc ? ['<li class="ck-note dim">Pinpoint not checked.</li>'] : [])),
      ...it.quotes.map(q => q.result
        ? `<li class="ck-note ck-note-${q.result.status}">Quotation ${q.result.where ? `(${escape(q.result.where)}) ` : ''}${escape(q.result.text)}.${/<(del|ins)\b/.test(q.result.html || '') ? `<div class="ck-diff serif">${q.result.html}</div>` : ''}</li>`
        : '<li class="ck-note dim">Quotation not checked.</li>'),
    ];
    // How a citation was resolved ("Resolved as …") is background; a problem note is not,
    // so on a row that is not ok the problem stays in view and only the background folds.
    const isHow = (n) => it.status === 'ok' || /^Resolved as /.test(n);
    main.push(...it.notes.filter(n => !isHow(n)).map(n => `<li class="ck-note">${escape(n)}</li>`));
    const extra = it.notes.filter(isHow).map(n => `<li class="ck-note">${escape(n)}</li>`);
    const more = extra.length
      ? `<details class="ck-more"><summary>How it was resolved</summary><ul class="ck-notes-more">${extra.join('')}</ul></details>` : '';
    return `<li class="ck-row ck-${it.status}" id="ck-row-${i}" data-ck-row="${i}" data-ck-status="${it.status}">
      <div class="ck-row-head">
        <span class="mono ck-num">№ ${String(i + 1).padStart(2, '0')}</span>
        <span class="ck-pill ck-${it.status}" title="${escape(CHECK_STATUS_TITLE[it.status])}">${CHECK_STATUS_LABEL[it.status]}</span>
        <span class="ck-raw serif">${escape(it.mention.raw)}${it.pin ? ` <span class="dim">para. ${escape(it.pin.from)}${it.pin.to ? `–${escape(it.pin.to)}` : ''}</span>` : ''}</span>
        ${checkActions(it, i)}
      </div>
      ${resolved}
      ${main.length ? `<ul class="ck-notes">${main.join('')}</ul>` : ''}
      ${more}
    </li>`;
  }).join('');
}
// Problems first; zero counts are left out, so the chips are also the legend.
const CHECK_FILTER_ORDER = ['bad', 'warn', 'ambiguous', 'outside', 'ok'];
function checkSummary(items, quoteList) {
  const c = {};
  for (const it of items) c[it.status] = (c[it.status] || 0) + 1;
  const words = { ok: 'found', warn: 'to check', bad: 'not found', ambiguous: 'ambiguous', outside: 'outside this database' };
  const filter = state.check.filter || '';
  const chips = [`<button type="button" class="ck-filter${filter ? '' : ' is-on'}" data-ck-filter="" aria-pressed="${!filter}"><strong>${items.length}</strong> citation${items.length === 1 ? '' : 's'}</button>`];
  for (const st of CHECK_FILTER_ORDER) {
    if (!c[st]) continue;
    chips.push(`<button type="button" class="ck-filter ck-pill ck-${st}${filter === st ? ' is-on' : ''}" data-ck-filter="${st}" aria-pressed="${filter === st}" title="${escape(CHECK_STATUS_TITLE[st])} Click to show only these.">${CHECK_STATUS_LABEL[st].split(' ')[0]} ${c[st]} ${words[st]}</button>`);
  }
  const lines = [`<div class="ck-filters" role="group" aria-label="Show citations by status">${chips.join('')}</div>`];
  const qs = quoteList.filter(q => q.owner);
  const orphan = quoteList.filter(q => !q.owner).length;
  if (qs.length || orphan) {
    const q = { ok: 0, warn: 0, bad: 0 };
    for (const x of qs) if (x.result) q[x.result.status]++;
    const qbits = [];
    if (qs.length) qbits.push(`<strong>${qs.length}</strong> quotation${qs.length === 1 ? '' : 's'}: ${[q.ok && `${q.ok} verbatim or near-verbatim`, q.warn && `${q.warn} differ`, q.bad && `${q.bad} not found`].filter(Boolean).join(' · ') || 'not checked'}`);
    if (orphan) qbits.push(`${orphan} without a nearby resolvable citation`);
    lines.push(`<p class="ck-quotes-line">${qbits.join(' — ')}</p>`);
  }
  return lines.join('');
}
function applyCheckFilter() {
  const f = state.check.filter || '';
  for (const row of document.querySelectorAll('#check-list .ck-row')) row.hidden = !!f && row.dataset.ckStatus !== f;
}
function checkReportMarkdown(items, quoteList) {
  const lines = ['| # | As written | Status | Resolved to | Notes |', '|---|---|---|---|---|'];
  items.forEach((it, i) => {
    const notes = [it.pinResult?.text, ...it.notes, ...it.quotes.map(q => q.result ? `Quotation ${q.result.where || ''}: ${q.result.text}` : '')].filter(Boolean).join(' ');
    lines.push(`| ${i + 1} | ${it.mention.raw.replace(/\|/g, '\\|')}${it.pin ? ` para. ${it.pin.from}${it.pin.to ? `–${it.pin.to}` : ''}` : ''} | ${CHECK_STATUS_LABEL[it.status]} | ${it.doc ? `${it.doc.signature || ''} — ${formatDocHeadline(it.doc)}` : (it.candidates.length ? it.candidates.map(id => state.documents.get(id)?.signature || id).join(', ') : '—')} | ${notes.replace(/\|/g, '\\|')} |`);
  });
  lines.push('', `Checked against the UN Human Rights Database (${location.origin}${location.pathname}#check) on ${new Date().toISOString().slice(0, 10)}.`);
  return lines.join('\n');
}

const CHECK_SAMPLE = `General Comment No. 14 is often cited without naming its committee. The Human Rights Committee has stressed that the right to life “is a right that should not be interpreted narrowly” (General Comment No. 36, para. 3; CCPR/C/GC/36). Its earlier General Comment No. 6 on the same article is still widely quoted. On the equality of arms, General Comment No. 32, para. 99, requires that “adequate facilities” include access to all materials the prosecution plans to offer. In Toussaint v. Canada (Communication No. 2348/2014) the Committee found a violation of article 6 in the denial of health care to an irregular migrant. Some authors also rely on General Comment No. 45 of the Human Rights Committee and on CRC/C/GC/99, neither of which exists. The Committee on the Rights of the Child, General Comment No. 25, para. 1, quoted a child consulted for the text: “By the means of digital technology, we can get information from all around the world.”`;

function paintCheckView() {
  if (state.check.bound) return;
  state.check.bound = true;
  const ta = $('#check-text');
  try { const draft = sessionStorage.getItem('unhrdb_check_draft'); if (draft && ta && !ta.value) ta.value = draft; } catch {}
  ta?.addEventListener('input', () => { try { sessionStorage.setItem('unhrdb_check_draft', ta.value); } catch {} });
  $('#check-run')?.addEventListener('click', () => runCitationCheck());
  $('#check-sample')?.addEventListener('click', () => { if (ta) { ta.value = CHECK_SAMPLE; ta.dispatchEvent(new Event('input')); } runCitationCheck(); });
  $('#check-clear')?.addEventListener('click', () => {
    if (ta) { ta.value = ''; ta.dispatchEvent(new Event('input')); ta.focus(); }
    const out = $('#check-output'); if (out) out.hidden = true;
    const st = $('#check-status'); if (st) st.textContent = '';
  });
  ta?.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); runCitationCheck(); } });
  $('#check-copy-report')?.addEventListener('click', async (e) => {
    const last = state.check.last;
    if (!last) return;
    try { await navigator.clipboard?.writeText(checkReportMarkdown(last.items, last.quotes)); showFeedbackToast({ ok: true, _msg: 'Report copied as Markdown', _mark: '⎘' }); }
    catch { showFeedbackToast({ ok: false, _msg: 'Clipboard write failed', _mark: '⚠' }); }
  });
  const out = $('#check-output');
  out?.addEventListener('click', async (e) => {
    const mark = e.target.closest('mark[data-ck-row]');
    if (mark) {
      const row = document.getElementById(`ck-row-${mark.dataset.ckRow}`);
      if (row) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); row.classList.add('is-flash'); setTimeout(() => row.classList.remove('is-flash'), 900); }
      return;
    }
    const cite = e.target.closest('.ck-copy-cite');
    if (cite) {
      const it = state.check.last?.items[Number(cite.dataset.ckCite)];
      if (!it?.doc) return;
      const fmt = CITE_FORMATS.find(f => f.key === getPrefCiteFmt()) || CITE_FORMATS[0];
      const para = it.pinResult?.para || it.quotes.find(q => q.result?.para)?.result?.para || (it.pin ? { n: it.pin.from, docId: it.doc.docId } : null);
      try { await navigator.clipboard?.writeText(fmt.build(it.doc, para)); showFeedbackToast({ ok: true, _msg: `${fmt.fmt} citation copied`, _mark: '”' }); }
      catch { showFeedbackToast({ ok: false, _msg: 'Clipboard write failed', _mark: '⚠' }); }
      return;
    }
    const chip = e.target.closest('[data-ck-filter]');
    if (chip) {
      const f = chip.dataset.ckFilter;
      state.check.filter = state.check.filter === f ? '' : f;
      const last = state.check.last;
      if (last) $('#check-summary').innerHTML = checkSummary(last.items, last.quotes);
      applyCheckFilter();
      return;
    }
    const scopeLink = e.target.closest('a[data-check-scope]');
    if (scopeLink) {
      e.preventDefault();
      window.location.hash = 'search';
      document.querySelector(`.scope-opt[data-scope="${scopeLink.dataset.checkScope}"]`)?.click();
    }
  });
}
async function runCitationCheck() {
  const ta = $('#check-text');
  const text = (ta?.value || '').replace(/\r\n/g, '\n');
  const out = $('#check-output'), status = $('#check-status'), summary = $('#check-summary'), ann = $('#check-annotated'), list = $('#check-list');
  if (!out || !summary || !ann || !list) return;
  const run = ++state.check.run;
  state.check.filter = '';
  if (!text.trim()) { if (status) status.textContent = 'Paste some text first.'; return; }
  if (status) status.textContent = 'Resolving citations…';
  const found = checkDetect(text);
  const items = checkResolve(found);
  const wantQuotes = $('#check-quotes')?.checked !== false;
  out.hidden = false;
  if (!items.length) {
    summary.innerHTML = 'No UN citation recognised. The checker looks for document symbols (CCPR/C/GC/36, A/HRC/44/57), “General Comment No. N”, “Communication No. N/YYYY” and “X v. State”.';
    ann.innerHTML = escape(text);
    list.innerHTML = '';
    if (status) status.textContent = '';
    state.check.last = { items: [], quotes: [] };
    trackEvent('citation_check', { citations: 0 }, { dedupeKey: 'check:0', dedupeMs: 1500 });
    return;
  }
  // First paint: resolution only. Paragraph checks land asynchronously.
  summary.innerHTML = checkSummary(items, []);
  ann.innerHTML = checkRenderAnnotated(text, items, []);
  list.innerHTML = checkRenderRows(items);
  const need = items.filter(it => it.doc && it.pin).length + (wantQuotes ? (text.match(CHECK_QUOTE_RE) || []).length : 0);
  if (status) status.textContent = need ? 'Loading cited documents…' : '';
  let quotes = [];
  try {
    quotes = await checkVerify(items, text, { quotes: wantQuotes });
  } catch (e) {
    console.warn('[check] verification failed:', e);
  }
  if (run !== state.check.run) return;
  summary.innerHTML = checkSummary(items, quotes);
  ann.innerHTML = checkRenderAnnotated(text, items, quotes);
  list.innerHTML = checkRenderRows(items);
  if (status) status.textContent = `Checked ${items.length} citation${items.length === 1 ? '' : 's'}${quotes.filter(q => q.owner).length ? ` and ${quotes.filter(q => q.owner).length} quotation${quotes.filter(q => q.owner).length === 1 ? '' : 's'}` : ''}.`;
  state.check.last = { items, quotes };
  trackEvent('citation_check', { citations: items.length, not_found: items.filter(i => i.status === 'bad').length }, { dedupeKey: `check:${items.length}`, dedupeMs: 1500 });
}

// ─────────── Recommendations to States (UHRI) ───────────
//
// Fourth scope. The records — concluding observations, Universal Periodic
// Review and Special Procedures country-visit recommendations addressed to
// one State — are OHCHR's Universal Human Rights Index annotations, served by
// the uhri-dataset-api on the project VM (UHRI_API_BASE). Nothing is shipped
// statically except the vocabularies in docs/rec/vocab.json
// (build_rec_vocab.py), so the rail paints before the first request and deep
// links keep their filter values offline. Counts for the current query come
// from /analytics (exact per-year breakdowns, summed here) and /map (per-State
// counts). Records are ordered by publication date: the service has no
// relevance ranking.
const REC_VOCAB_URL = `${DATA_BASE}rec/vocab.json`;
const REC_PAGE_SIZE = 200;

function recBodyLabel(raw) {
  return String(raw || '').replace(/^-\s*/, '').trim();
}
// Which family a UHRI issuing-body label belongs to.
function recMechanismKind(label) {
  const v = recBodyLabel(label);
  if (v === 'UPR') return 'upr';
  if (/^(SR|IE|WG|SSR)\b/.test(v)) return 'sp';
  return 'tb';
}
function recTypeLabel(raw) {
  const v = recBodyLabel(raw);
  if (/recommend/i.test(v)) return 'Recommendation';
  if (/observ|concern/i.test(v)) return 'Observation';
  return 'Other';
}
function recDocName(bodyLabel, country) {
  const kind = recMechanismKind(bodyLabel);
  const where = country ? `: ${country}` : '';
  if (kind === 'upr') return `Universal Periodic Review${where}`;
  if (kind === 'sp') return `Country visit${where}`;
  return `Concluding observations${where}`;
}
function recHumanDate(iso) {
  const t = iso ? Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z') : NaN;
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
// UHRI keeps the printed paragraph number inside the text ("65. The
// Committee…", UPR "120.184 Continue…"). Lift it into `n` so the card margin
// and the citations carry it, and strip it from the body.
const REC_PARA_NUMBER = /^(\d{1,3}(?:\.\d{1,3})?(?:\s*\([a-z]{1,2}\))?)\s*[.:)]?\s*(?=[A-Z“"(])/;
function recSplitNumber(text) {
  const m = REC_PARA_NUMBER.exec(text);
  if (!m) return { n: null, text };
  return { n: m[1].replace(/\s+/g, ' '), text: text.slice(m[0].length) };
}
function recRecordText(r) {
  const cleaned = String(r.TextPlainCleaned || '').trim();
  if (cleaned) return cleaned;
  const raw = String(r.TextPlainRaw || '').trim();
  if (raw) return raw;
  const tmp = document.createElement('div');
  tmp.innerHTML = String(r.Text || '');
  return (tmp.textContent || '').replace(/\s+/g, ' ').trim();
}
// One UHRI record → a paragraph object the result list, dossier, workspace
// and citation builders already understand, plus a pseudo-document per UN
// symbol. Returns the {p, score, snippetHtml} row shape the renderers take.
function adaptRecRecord(r) {
  const id = `rec-${r.AnnotationId}`;
  let p = state.paragraphById.get(id);
  if (!p) {
    const bodyLabel = recBodyLabel(r.Body);
    const countries = (r.Countries || []).filter(Boolean);
    const country = countries.join(', ');
    const symbol = String(r.Symbol || '').trim();
    const docSlug = symbol.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const docId = `rec-doc-${docSlug || r.DocumentId || r.AnnotationId}`;
    const iso = String(r.PublicationDate || '').slice(0, 10);
    const year = /^\d{4}/.test(iso) ? Number(iso.slice(0, 4)) : null;
    const { n, text } = recSplitNumber(recRecordText(r));
    const sections = (r.SectionHeadings || []).filter(Boolean);
    p = {
      id, docId, n,
      idx: n != null ? parseFloat(n) : null,
      section: sections.length ? sections : null,
      text, type: 'rec', year,
      committee: bodyLabel, committees: bodyLabel ? [bodyLabel] : [],
      labels: (r.AffectedPersons || []).filter(Boolean),
      country,
      recType: recTypeLabel(r.AnnotationType),
      recThemes: (r.Themes || []).filter(Boolean),
      recSdgs: (r.Sdgs || []).filter(Boolean),
      recSections: sections,
      recRegion: (r.Regions || [])[0] || '',
      annotationId: r.AnnotationId,
      recDocumentId: r.DocumentId || '',
      _apiOnly: true,
    };
    state.paragraphById.set(id, p);
    if (!state.documents.has(docId)) {
      const name = recDocName(bodyLabel, country);
      state.documents.set(docId, {
        docId, type: 'rec', committee: bodyLabel, committees: bodyLabel ? [bodyLabel] : [],
        treaty: null, mandate: null,
        name, nameShort: name, title: name,
        signature: symbol, symbol, link: unDocsUrl(symbol),
        country, countryList: countries, year,
        adoptionDate: recHumanDate(iso), adoptionIso: iso,
        recDocumentId: r.DocumentId || '', recKind: recMechanismKind(bodyLabel),
      });
    }
  }
  return { p, score: 0, snippetHtml: null };
}

// Vocabularies + whole-dataset counts from the static file.
async function loadRecVocab() {
  if (state.rec.facets) return state.rec.facets;
  if (state.rec.facetsPromise) return state.rec.facetsPromise;
  state.rec.facetsPromise = (async () => {
    const sha = state.manifest?.files?.['rec/vocab.json']?.sha || '';
    const v = await fetchJson(`${REC_VOCAB_URL}${sha ? `?v=${sha}` : ''}`);
    const list = (arr) => (arr || []).map(x => ({ value: recBodyLabel(x.value), count: Number(x.count) || 0 })).filter(x => x.value);
    state.rec.facets = {
      total: Number(v.total) || 0,
      documents: Number(v.documents) || 0,
      lastPublished: v.lastPublished || '',
      years: v.years || null,
      bodies: list(v.bodies), countries: list(v.countries), themes: list(v.themes),
      affectedPersons: list(v.affectedPersons), sdgs: list(v.sdgs), types: list(v.types),
    };
    state.rec.lastPublished = state.rec.facets.lastPublished;
    paintScopeCounts();
    if (state.scope === 'rec') {
      paintCommitteeFilter('rec');
      paintCountryFilter();
      paintRecFilters();
      syncScopeBanner();
      paintYearHistogram();
    }
    return state.rec.facets;
  })().catch((e) => {
    console.warn('[rec] vocabulary unavailable:', e.message);
    state.rec.facetsPromise = null;
    return null;
  });
  return state.rec.facetsPromise;
}

// Counts for the rail: the analytics + map of the current query when there is
// one, otherwise the whole-dataset counts from the vocabulary.
function recCountMaps() {
  const c = state.rec.counts;
  const f = state.rec.facets;
  const fromList = (arr) => new Map((arr || []).map(x => [x.value, x.count]));
  if (!c) {
    return {
      bodies: fromList(f?.bodies), countries: fromList(f?.countries), themes: fromList(f?.themes),
      groups: fromList(f?.affectedPersons), sdgs: fromList(f?.sdgs), types: fromList(f?.types),
      years: new Map((f?.years?.histogram || []).map(x => [x.year, x.count])),
    };
  }
  const sum = (rows, key, norm = (x) => x) => {
    const m = new Map();
    for (const r of rows || []) {
      const k = norm(r[key]);
      if (!k) continue;
      m.set(k, (m.get(k) || 0) + (Number(r.count) || 0));
    }
    return m;
  };
  const tr = c.analytics?.trends || {};
  const th = c.analytics?.themes || {};
  const tx = c.analytics?.text || {};
  return {
    bodies: sum(tr.yearly_body_counts, 'body', recBodyLabel),
    years: new Map((tr.yearly_counts || []).map(x => [x.year, x.count])),
    types: sum(tr.yearly_type_counts, 'annotation_type', recTypeLabel),
    themes: new Map((th.theme_counts || []).map(x => [x.theme, x.count])),
    // The flat affected/SDG counters are sampled above 5k records; the
    // per-year breakdowns are exact, so sum those instead.
    groups: sum(tx.yearly_affected_person_counts, 'affected_person'),
    sdgs: sum(tx.yearly_sdg_counts, 'sdg'),
    countries: new Map((c.map?.country_counts || []).map(x => [x.country, x.count])),
  };
}
function recYearCounts() {
  return recCountMaps().years;
}
function recHasQueryOrFilter() {
  const f = state.filters;
  const yrs = state.facets?.years;
  return !!((state.query && state.query.trim()) || f.committees.size || f.countries.size
    || f.recThemes.size || f.recGroups.size || f.recSdgs.size || f.recOnly
    || (yrs && f.yearMin != null && f.yearMin > yrs.min)
    || (yrs && f.yearMax != null && f.yearMax < yrs.max));
}

// Mechanism chips: treaty bodies and the UPR in the open, the ~56 Special
// Procedures mandates (country visits) behind a disclosure.
function paintRecBodyChips(host) {
  host.innerHTML = '';
  const f = state.rec.facets;
  if (!f) { host.innerHTML = '<div class="rec-rail-loading dim">Loading the UHRI vocabulary…</div>'; return; }
  const counts = recCountMaps().bodies;
  const hasQF = recHasQueryOrFilter();
  const items = (kind) => f.bodies.filter(b => recMechanismKind(b.value) === kind)
    .map(b => ({ value: b.value, count: counts.get(b.value) || 0 }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  paintCommitteeChips(host, [...items('tb'), ...items('upr')], 'rec-chip');
  const sp = items('sp');
  if (sp.length) {
    const det = document.createElement('details');
    det.className = 'rec-sp-mandates';
    det.open = sp.some(b => state.filters.committees.has(b.value));
    det.innerHTML = `<summary class="folio">Special Procedures country visits · ${sp.length} mandates</summary><div class="chip-grid rec-sp-grid"></div>`;
    paintCommitteeChips(det.querySelector('.rec-sp-grid'), sp, 'rec-chip');
    host.appendChild(det);
  }
  host.querySelectorAll('.chip[data-committee]').forEach(chip => {
    const count = counts.get(chip.dataset.committee) || 0;
    chip.classList.toggle('is-zero', hasQF && count === 0);
  });
}

function paintRecCountryFilter() {
  const host = $('#filter-countries');
  const counter = $('#filter-country-count');
  const label = $('#filter-country-label');
  const search = $('#filter-countries-search');
  if (!host) return;
  if (label) label.textContent = 'State';
  if (search) search.hidden = false;
  host.innerHTML = '';
  const f = state.rec.facets;
  if (!f) {
    host.innerHTML = '<div class="rec-rail-loading dim">Loading the UHRI vocabulary…</div>';
    if (counter) counter.textContent = '';
    return;
  }
  const counts = recCountMaps().countries;
  const needle = foldDiacritics((search?.value || '').trim().toLowerCase());
  const hasQF = recHasQueryOrFilter();
  const rows = f.countries
    .map(c => ({ value: c.value, count: counts.get(c.value) || 0, on: state.filters.countries.has(c.value) ? 1 : 0 }))
    .sort((a, b) => (b.on - a.on) || (b.count - a.count) || a.value.localeCompare(b.value));
  if (counter) counter.textContent = state.filters.countries.size ? `${state.filters.countries.size} of ${rows.length} States` : `${rows.length} States`;
  for (const { value, count, on } of rows) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip chip-compact rec-chip';
    if (on) b.classList.add('on');
    if (hasQF && count === 0) b.classList.add('is-zero');
    if (needle && !foldDiacritics(value.toLowerCase()).includes(needle)) b.hidden = true;
    b.dataset.country = value;
    b.innerHTML = `${escape(value)} <span class="chip-count">${count.toLocaleString()}</span>`;
    b.addEventListener('click', () => {
      if (state.filters.countries.has(value)) state.filters.countries.delete(value);
      else state.filters.countries.add(value);
      b.classList.toggle('on');
      runSearch();
    });
    host.appendChild(b);
  }
}

const REC_LIST_FILTERS = [
  { key: 'recThemes', vocab: 'themes',          counts: 'themes', host: '#filter-rec-themes', count: '#filter-rec-theme-count', search: '#filter-rec-themes-search', noun: 'themes' },
  { key: 'recGroups', vocab: 'affectedPersons', counts: 'groups', host: '#filter-rec-groups', count: '#filter-rec-group-count', search: null,                       noun: 'groups' },
  { key: 'recSdgs',   vocab: 'sdgs',            counts: 'sdgs',   host: '#filter-rec-sdgs',   count: '#filter-rec-sdg-count',   search: '#filter-rec-sdgs-search',   noun: 'goals and targets' },
];
// "16 - PEACE…" before "16.3 - …" before "17 - …": goals then their targets.
function recSdgSortKey(value) {
  const m = /^(\d{1,2})(?:\.([0-9a-z]+))?/.exec(value);
  if (!m) return [99, 999];
  const target = m[2] == null ? -1 : (/^\d+$/.test(m[2]) ? Number(m[2]) : 100 + m[2].charCodeAt(0));
  return [Number(m[1]), target];
}
function paintRecFilters() {
  const f = state.rec.facets;
  const maps = recCountMaps();
  const hasQF = recHasQueryOrFilter();
  for (const spec of REC_LIST_FILTERS) {
    const host = $(spec.host);
    const counter = $(spec.count);
    if (!host) continue;
    host.innerHTML = '';
    if (!f) { host.innerHTML = '<div class="rec-rail-loading dim">Loading the UHRI vocabulary…</div>'; continue; }
    const selected = state.filters[spec.key];
    const counts = maps[spec.counts];
    const rows = f[spec.vocab].map(x => ({ value: x.value, count: counts.get(x.value) || 0 }));
    if (spec.key === 'recSdgs') {
      rows.sort((a, b) => { const ka = recSdgSortKey(a.value), kb = recSdgSortKey(b.value); return ka[0] - kb[0] || ka[1] - kb[1] || a.value.localeCompare(b.value); });
    } else {
      rows.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
    }
    const needle = foldDiacritics(($(spec.search)?.value || '').trim().toLowerCase());
    if (counter) counter.textContent = selected.size ? `${selected.size} of ${rows.length}` : `${rows.length} ${spec.noun}`;
    for (const { value, count } of rows) {
      const wrap = document.createElement('label');
      if (spec.key === 'recSdgs' && /^\d{1,2}\s*-/.test(value)) wrap.classList.add('rec-sdg-goal');
      if (hasQF && count === 0) wrap.classList.add('is-zero');
      if (needle && !foldDiacritics(value.toLowerCase()).includes(needle)) wrap.hidden = true;
      wrap.innerHTML = `<input type="checkbox" data-rec-value="${escape(value)}" ${selected.has(value) ? 'checked' : ''} /><span title="${escape(value)}">${escape(value)}</span><span class="count">${count.toLocaleString()}</span>`;
      wrap.querySelector('input').addEventListener('change', (e) => {
        if (e.target.checked) selected.add(value); else selected.delete(value);
        runSearch();
      });
      host.appendChild(wrap);
    }
  }
  const only = $('#filter-rec-only');
  if (only) only.checked = !!state.filters.recOnly;
  const onlyCount = $('#filter-rec-only-count');
  if (onlyCount) {
    const n = maps.types.get('Recommendation');
    onlyCount.textContent = n != null ? n.toLocaleString() : '—';
  }
}
function paintRecFacetCounts() {
  if (state.scope !== 'rec') return;
  paintCommitteeFilter('rec');
  paintRecCountryFilter();
  paintRecFilters();
}
// Ask the service for the counts of the current query and repaint the rail
// when they land. An unfiltered browse keeps the vocabulary's counts.
function refreshRecFacetCounts(runId, params) {
  const run = ++state.rec.countsRun;
  const facetParams = { ...params };
  for (const k of ['page', 'page_size', 'sort_by', 'sort_dir']) delete facetParams[k];
  if (!Object.keys(facetParams).length) {
    state.rec.counts = null;
    paintRecFacetCounts();
    paintYearHistogram();
    return;
  }
  Promise.all([
    uhriFetch('/api/data/analytics', { ...facetParams, sections: 'trends,themes,text' }).catch(() => null),
    uhriFetch('/api/data/map', facetParams).catch(() => null),
  ]).then(([analytics, map]) => {
    if (run !== state.rec.countsRun || runId !== state.searchRun) return;
    state.rec.counts = (analytics || map) ? { analytics, map } : null;
    paintRecFacetCounts();
    paintYearHistogram();
  });
}

function syncRecFiltersVisibility() {
  const rec = state.scope === 'rec';
  for (const id of ['#filter-block-rec-type', '#filter-block-rec-theme', '#filter-block-rec-group', '#filter-block-rec-sdg']) {
    const el = $(id);
    if (el) el.hidden = !rec;
  }
  // Footnote/preamble toggles and the General Comments group labels have no
  // meaning for UHRI records.
  const textScope = $('#filter-block-textscope');
  if (textScope) textScope.hidden = rec || !TEXT_SCOPE_UI;
  const groups = $('#filter-block-groups');
  if (groups) groups.hidden = rec;
  if (!rec) {
    const search = $('#filter-countries-search');
    if (search) search.hidden = true;
    const label = $('#filter-country-label');
    if (label) label.textContent = 'State party';
  }
}
function bindRecFilterControls() {
  $('#filter-rec-only')?.addEventListener('change', (e) => {
    state.filters.recOnly = !!e.target.checked;
    runSearch();
  });
  for (const spec of REC_LIST_FILTERS) {
    if (!spec.search) continue;
    $(spec.search)?.addEventListener('input', () => {
      const needle = foldDiacritics(($(spec.search).value || '').trim().toLowerCase());
      $$(`${spec.host} label`).forEach(l => {
        const v = l.querySelector('input')?.dataset.recValue || '';
        l.hidden = !!needle && !foldDiacritics(v.toLowerCase()).includes(needle);
      });
    });
  }
  $('#filter-countries-search')?.addEventListener('input', () => {
    if (state.scope !== 'rec') return;
    const needle = foldDiacritics(($('#filter-countries-search').value || '').trim().toLowerCase());
    $$('#filter-countries .chip[data-country]').forEach(c => {
      c.hidden = !!needle && !foldDiacritics(c.dataset.country.toLowerCase()).includes(needle);
    });
  });
}

// The service's FTS parser takes AND / OR / NOT / "phrases" and prefix-
// matches every bare word, but it does not read grouping parentheses or
// wildcards — normalise those away rather than send a query that yields
// nothing.
function recQueryText(q) {
  return String(q || '').replace(/[()]/g, ' ').replace(/\*/g, '').replace(/\s+/g, ' ').trim();
}
function recSearchParams() {
  const f = state.filters;
  const params = {};
  const q = recQueryText(state.query);
  if (q) params.text_query = q;
  // Pipe-separated: theme labels contain commas; the service accepts either
  // the bare label or UHRI's "- " prefixed form.
  if (f.committees.size) params.bodies = [...f.committees].join('|');
  if (f.countries.size) params.countries = [...f.countries].join('|');
  if (f.recOnly) params.annotation_type = 'Recommendations';
  if (f.recThemes.size) params.themes = [...f.recThemes].join('|');
  if (f.recGroups.size) params.affected_persons = [...f.recGroups].join('|');
  if (f.recSdgs.size) params.sdgs = [...f.recSdgs].join('|');
  const yrs = state.facets?.years;
  if (yrs && f.yearMin != null && f.yearMin > yrs.min) params.year_start = f.yearMin;
  if (yrs && f.yearMax != null && f.yearMax < yrs.max) params.year_end = f.yearMax;
  return params;
}
async function runSearchViaUhri(runId) {
  if (!apiEnabled()) { paintRecSearchUnavailable('disabled'); return; }
  loadRecVocab();
  const params = { ...recSearchParams(), page_size: REC_PAGE_SIZE, sort_by: 'publication_date', sort_dir: 'desc' };
  let body;
  try {
    body = await uhriFetch('/api/data/records', { ...params, page: 1 });
  } catch (e) {
    if (runId !== state.searchRun) return;
    console.warn('[uhri-api] search failed:', e.message);
    paintRecSearchUnavailable();
    return;
  }
  if (runId !== state.searchRun) return;
  const matched = (body.records || []).map(adaptRecRecord);
  state.results = matched;
  state.matchedIds = new Set(matched.map(m => m.p.id));
  state.alsoTry = [];
  state.apiTotal = Number(body.total_records) || 0;
  state.apiBreakdown = null;
  state.apiFacets = null;
  state.apiKind = 'uhri';
  state.apiPage = Number(body.page) || 1;
  state.apiPageSize = REC_PAGE_SIZE;
  state.apiSearchParams = params;
  state.apiHasMore = state.apiTotal > matched.length;
  state.apiPageInflight = null;
  paintResults();
  updateDocumentTitle();
  refreshRecFacetCounts(runId, params);
  if (state.rec.deepLink) {
    const id = state.rec.deepLink;
    state.rec.deepLink = null;
    openRecById(id);
  }
}
function paintRecSearchUnavailable(reason) {
  state.results = [];
  state.matchedIds = new Set();
  state.apiTotal = null;
  state.apiBreakdown = null;
  state.apiFacets = null;
  state.apiHasMore = false;
  state.apiKind = null;
  const disabled = reason === 'disabled';
  const count = $('#result-count');
  const title = $('#results-title');
  const sub = $('#results-sub');
  const list = $('#result-list');
  const more = $('#result-more');
  if (count) count.textContent = '— offline';
  if (title) title.textContent = disabled ? 'Recommendations need the server' : 'The recommendations service did not answer';
  if (sub) sub.textContent = disabled
    ? 'Server access is switched off for this session (?api=0). Recommendations are not shipped with the site; drop the flag to search them.'
    : 'UHRI records are served live from the project server. Your query and filters are kept; retry when the connection is back.';
  if (more) more.textContent = '';
  if (list) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="folio">RECOMMENDATIONS · OFFLINE</div>
        <h3 class="serif empty-title">This is not a zero-result search</h3>
        <p class="serif empty-body">Recommendations to States are not part of the offline corpus: every search asks the server, and the server could not be reached, so no count can be shown. The same records are searchable at <a href="https://uhri.ohchr.org/en/search/annotations" target="_blank" rel="noopener">uhri.ohchr.org</a>.</p>
        <div class="empty-actions">
          ${disabled ? '' : '<button type="button" class="empty-action" id="rec-api-retry">Retry connection</button>'}
        </div>
      </div>`;
    $('#rec-api-retry')?.addEventListener('click', () => runSearch());
  }
  paintDossier();
}
function paintRecScopeBanner() {
  const banner = $('#scope-banner');
  if (!banner) return;
  const f = state.rec.facets;
  const total = f?.total ? f.total.toLocaleString() : '267,000+';
  const facts = f
    ? `${f.countries.length} States · ${f.bodies.length} mechanisms · ${f.years?.min || 2006}–${f.years?.max || ''}${f.lastPublished ? ` · newest record ${escape(recHumanDate(f.lastPublished))}` : ''}`
    : 'loading the vocabulary…';
  banner.innerHTML = `
    <button class="banner-dismiss" id="banner-dismiss" aria-label="Dismiss">×</button>
    <span class="folio">RECOMMENDATIONS</span>What the UN mechanism said to <em>one State</em>: concluding observations of the treaty bodies, Universal Periodic Review recommendations and Special Procedures recommendations — <strong>${total} records</strong> · ${facts}. Each record carries OHCHR’s Universal Human Rights Index annotations (themes, affected persons, SDGs) and is served live from the project server. It is not part of the offline corpus.
  `;
  $('#banner-dismiss')?.addEventListener('click', () => { banner.hidden = true; });
}
// Result-card extras: the annotation type in the headline, themes in the meta row.
function recResultLine(p) {
  const kind = String(p.recType || 'other').toLowerCase();
  return `<span class="rec-type-pill rec-type-${escape(kind)}" title="UHRI annotation type">${escape(p.recType || 'Record')}</span>`;
}
function recThemeChips(p) {
  return (p.recThemes || []).slice(0, 3).map(t => `<span class="chip rec-chip rec-theme-chip" title="UHRI theme">${escape(t)}</span>`).join('');
}
// ?p=rec-<uuid>: fetch the record if the first page did not carry it.
async function openRecById(id) {
  const uuid = String(id).replace(/^rec-/, '');
  if (!/^[0-9a-f-]{16,}$/i.test(uuid)) return;
  let p = state.paragraphById.get(`rec-${uuid}`);
  if (!p) {
    try {
      const body = await uhriFetch(`/api/data/record/${encodeURIComponent(uuid)}`);
      const rec = body?.record || body;
      if (!rec?.AnnotationId) return;
      p = adaptRecRecord(rec).p;
    } catch (e) {
      console.warn('[uhri-api] record lookup failed:', e.message);
      return;
    }
  }
  if (state.scope !== 'rec') return;
  if (!state.results.some(r => r.p.id === p.id)) {
    // Not on the current page: pin it on top so the dossier has a row to mark.
    state.results.unshift({ p, score: 0, snippetHtml: null });
    paintResults();
  }
  setActive(p.id);
}
// Dossier grid for a record. Theme / group / SDG chips are buttons that
// toggle the matching filter; the disclosure lists the whole document.
function recDossierGridHtml(doc, para) {
  const chips = (label, values, facet, noun) => (values && values.length)
    ? `<div class="dossier-dp dossier-dp-wide"><div class="folio">${label}</div><div class="v">${
        values.map(v => `<button type="button" class="dossier-chip dossier-chip-soft rec-facet-chip" data-rec-facet="${facet}" data-rec-value="${escape(v)}" title="Filter the results by this ${noun}">${escape(v)}</button>`).join(' ')
      }</div></div>`
    : '';
  const uhri = para.recDocumentId
    ? `<a class="about-link" href="https://uhri.ohchr.org/en/document/${encodeURIComponent(para.recDocumentId)}" target="_blank" rel="noopener">Open in UHRI ↗</a>`
    : '';
  const open = state.rec.docOpen === doc?.docId;
  return `
    <div class="dossier-dp"><div class="folio">Published</div><div class="v">${escape(doc?.adoptionDate || '—')}</div></div>
    <div class="dossier-dp"><div class="folio">Mechanism</div><div class="v">${escape(doc?.committee || '—')}</div></div>
    <div class="dossier-dp"><div class="folio">State</div><div class="v">${escape(doc?.country || '—')}</div></div>
    <div class="dossier-dp"><div class="folio">Record type</div><div class="v">${escape(para.recType || '—')}${para.recRegion ? ` <span class="dim">· ${escape(para.recRegion)}</span>` : ''}</div></div>
    ${para.recSections?.length ? `<div class="dossier-dp dossier-dp-wide"><div class="folio">Section</div><div class="v">${escape(para.recSections.join(' › '))}</div></div>` : ''}
    ${chips('Themes', para.recThemes, 'theme', 'theme')}
    ${chips('Affected persons', para.labels, 'group', 'group')}
    ${chips('Sustainable Development Goals', para.recSdgs, 'sdg', 'goal or target')}
    <div class="dossier-dp dossier-dp-wide"><div class="folio">UHRI record</div><div class="v">${uhri}${uhri ? ' · ' : ''}<span class="mono rec-annotation-id" title="UHRI annotation id">${escape(para.annotationId || '')}</span></div></div>
    <div class="dossier-dp dossier-dp-wide">
      <details class="rec-doc-details" id="rec-doc-details"${open ? ' open' : ''}>
        <summary class="folio">All records from ${escape(doc?.signature || 'this document')}</summary>
        <div id="rec-doc-list" class="rec-doc-list"></div>
      </details>
    </div>`;
}
function bindRecDossier(host, para, doc) {
  host.querySelectorAll('.rec-facet-chip').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const set = btn.dataset.recFacet === 'theme' ? state.filters.recThemes
        : btn.dataset.recFacet === 'group' ? state.filters.recGroups
        : state.filters.recSdgs;
      const v = btn.dataset.recValue;
      if (set.has(v)) set.delete(v); else set.add(v);
      runSearch();
    });
  });
  const det = host.querySelector('#rec-doc-details');
  if (!det) return;
  if (det.open) loadRecDocumentList(doc, para);
  det.addEventListener('toggle', () => {
    state.rec.docOpen = det.open ? doc?.docId : null;
    if (det.open) loadRecDocumentList(doc, para);
  });
}
// The records endpoint has no per-document filter, so the document is
// approximated as mechanism + State + year and then narrowed to the exact
// symbol client-side (a body adopts one such document per State and year;
// revisions and addenda carry their own symbols).
async function loadRecDocumentList(doc, para) {
  const host = $('#rec-doc-list');
  if (!host || !doc) return;
  const render = (rows) => {
    if (!rows.length) { host.innerHTML = '<p class="serif dim">No other records of this document are indexed in UHRI.</p>'; return; }
    host.innerHTML = `<p class="folio dim rec-doc-count">${rows.length} record${rows.length === 1 ? '' : 's'} · ${escape(doc.signature || '')}${doc.link ? ` · <a class="about-link" href="${escape(doc.link)}" target="_blank" rel="noopener">UN Documents ↗</a>` : ''}</p>` +
      rows.map(p => `<div class="dossier-context-para${p.id === state.activeId ? ' dossier-context-active' : ''}" data-rec-id="${escape(p.id)}"><span class="dossier-context-num mono">${p.n != null ? `¶ ${escape(String(p.n))}` : '—'}</span><p class="dossier-context-prose">${escape(p.text)}</p></div>`).join('');
    host.querySelectorAll('[data-rec-id]').forEach(el => el.addEventListener('click', () => {
      const id = el.dataset.recId;
      if (id === state.activeId) return;
      if (!state.results.some(r => r.p.id === id)) {
        const p = state.paragraphById.get(id);
        if (p) state.results.unshift({ p, score: 0, snippetHtml: null });
        paintResults();
      }
      setActive(id);
    }));
  };
  const cached = state.rec.docCache.get(doc.docId);
  if (cached) { render(cached); return; }
  host.innerHTML = '<div class="docs-reader-loading">Loading the document’s records…</div>';
  const first = (doc.countryList && doc.countryList[0]) || doc.country || '';
  try {
    const body = await uhriFetch('/api/data/records', {
      bodies: doc.committee, countries: first, year_start: doc.year, year_end: doc.year,
      page_size: 1000, sort_by: 'publication_date', sort_dir: 'asc',
    });
    const want = String(doc.signature || '').trim().toUpperCase();
    const rows = (body.records || [])
      .filter(r => String(r.Symbol || '').trim().toUpperCase() === want)
      .map(r => adaptRecRecord(r).p);
    const key = (p) => String(p.n || '').split(/[.\s()]+/).filter(Boolean).map(x => { const v = parseInt(x, 10); return Number.isFinite(v) ? v : x.charCodeAt(0); });
    rows.sort((a, b) => {
      const ka = key(a), kb = key(b);
      for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
        const d = (ka[i] ?? -1) - (kb[i] ?? -1);
        if (d) return d;
      }
      return 0;
    });
    state.rec.docCache.set(doc.docId, rows);
    if ($('#rec-doc-list') === host) render(rows);
  } catch (e) {
    host.innerHTML = `<p class="serif dim">Could not load the document (${escape(e.message)}).</p>`;
  }
}
// Citation identity of a record: the mechanism is the author and the
// document is the concluding observations, the UPR Working Group report or
// the country-visit report the record was lifted from.
function recCiteAuthor(doc) {
  const code = recBodyLabel(doc?.committee);
  const kind = recMechanismKind(code);
  if (kind === 'upr') return { short: 'UNHRC', long: 'United Nations Human Rights Council' };
  if (kind === 'sp') {
    const organ = _unOrgan(doc?.signature || '');
    return { short: organ.short, long: organ.long };
  }
  if (code === 'SPT') return { short: 'SPT', long: 'Subcommittee on Prevention of Torture' };
  const base = code.replace(/-OP-(AC|SC)$/i, '');
  const long = _CITE_LONG_COMMITTEE[base] || code || 'United Nations';
  return { short: base === 'CCPR' ? 'UNHRC' : (base || 'UN'), long };
}
function recCiteTitle(doc) {
  const code = recBodyLabel(doc?.committee);
  const kind = recMechanismKind(code);
  const country = doc?.country || '';
  if (kind === 'upr') return `Report of the Working Group on the Universal Periodic Review${country ? `: ${country}` : ''}`;
  if (kind === 'sp') {
    const mandate = SP_MANDATE_NAMES[code];
    return mandate
      ? `Report of the ${mandate}${country ? ` on the visit to ${country}` : ''}`
      : `${code}${country ? `, country visit report: ${country}` : ''}`;
  }
  return `Concluding observations${country ? `: ${country}` : ''}`;
}
function recCiteBluebookShort(doc) {
  const code = recBodyLabel(doc?.committee);
  if (recMechanismKind(code) === 'upr') return 'U.N. Human Rights Council';
  return _CITE_BLUEBOOK_SHORT[code.replace(/-OP-(AC|SC)$/i, '')] || recCiteAuthor(doc).long;
}

// ─────────── JUR rights-keywords filter (v19.47) ───────────
// 119-tag CCPR Centre rights vocabulary — too many for a flat list,
// so we render top-N by paragraph count plus a typeahead input that
// hides non-matching rows in real time.
function paintRightsFilter() {
  const host = $('#filter-rights');
  const counter = $('#filter-rights-count');
  const search = $('#filter-rights-search');
  if (!host || !state.facets) return;
  const items = state.facets.rightsKeywords || [];
  if (counter) {
    counter.textContent = state.filters.rightsKeywords.size
      ? `${state.filters.rightsKeywords.size} of ${items.length}`
      : `${items.length} keywords`;
  }
  host.innerHTML = '';
  for (const { value, count } of items) {
    const id = `filter-rk-${value.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
    const wrap = document.createElement('label');
    wrap.dataset.value = value.toLowerCase();
    wrap.innerHTML = `
      <input type="checkbox" id="${id}" data-rk="${escape(value)}" ${state.filters.rightsKeywords.has(value) ? 'checked' : ''} />
      <span>${escape(value)}</span>
      <span class="count">${count.toLocaleString()}</span>`;
    wrap.querySelector('input').addEventListener('change', e => {
      const v = e.target.dataset.rk;
      if (e.target.checked) state.filters.rightsKeywords.add(v);
      else state.filters.rightsKeywords.delete(v);
      runSearch();
    });
    host.appendChild(wrap);
  }
  // Typeahead: hide rows whose label doesn't contain the query
  if (search && !search.dataset.bound) {
    search.dataset.bound = '1';
    search.addEventListener('input', () => {
      const q = (search.value || '').toLowerCase().trim();
      host.querySelectorAll('label').forEach(lbl => {
        lbl.hidden = q && !lbl.dataset.value.includes(q);
      });
    });
  }
}

function syncRightsFilterVisibility() {
  const block = $('#filter-block-rights');
  if (!block) return;
  // v19.55.11: rightsKeywords filter retired from the UI. The vocabulary
  // is CCPR-only and our scope spans all UN treaty bodies, so a CCPR-
  // exclusive filter created an asymmetry with the rest of the corpus.
  // Data is still ingested and present in the dataset for downstream
  // consumers; we just don't surface it as a UI filter.
  block.hidden = true;
}

// ─────────── JUR articles-cited filter (v19.47) ───────────
// Aggregates `articlesCited` across loaded JUR docs. Render as
// chip-grid sorted by frequency. Each chip toggles inclusion.
//
// v19.50: defensive runtime sanitizer. The OHCHR-JURIS ingest used by
// the v19.47 batch has a parsing bug that produces malformed values
// like "Art. 319450" or "Art. 761879" (concatenated multi-article
// strings — "art. 3, 19, 4, 50" → "319450" after comma+space stripping)
// for two CCPR cases. The data fix lives in `_docs_internal/
// sanitize_articles.py` (run as part of the next ingest batch); this
// guard keeps the UI clean in the meantime by dropping any chip whose
// leading article number exceeds the largest article in any UN core
// treaty (CMW art. 93). Anything > 99 is therefore mechanically wrong.
const ARTICLE_NUM_MAX = 99;
function isPlausibleArticle(value) {
  const m = String(value).match(/^Art\.\s*(\d+)/i);
  if (!m) return true;     // unknown shape — leave alone, don't mask real bugs
  return parseInt(m[1], 10) <= ARTICLE_NUM_MAX;
}
function sanitizeArticleList(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.filter(isPlausibleArticle);
}

// v19.51 (audit Classes A + B): runtime filter for reader noise.
// Drops paragraphs that are actually case-header metadata fields
// emitted as bogus paragraphs by the upstream PDF extractor
// ("Communication submitted by:", "State party:", "Substantive
// issue:", etc.) and bare-stub paragraphs (date crumbs, title
// lines). Also drops the older Class-A duplicate-preamble pattern
// where a non-preamble paragraph repeats the preamble text verbatim.
// Mirrors `_docs_internal/sanitize_metadata_paragraphs.py` +
// `resplit_gc_paragraphs.py`. The data files have been cleaned,
// but this guard keeps the reader resilient against future ingest
// regressions.
const READER_NOISE_KV = /^(?:Communication submitted by|Submitted by|Alleged victim|State [Pp]arty|Dates? of communication|Date of adoption of (?:decision|[Vv]iews)|Subject matter|Procedural issues?|Substantive issues?|Document references?|Articles? of the Covenant|Articles? of the (?:Optional Protocol|Convention))\b\s*:?/;
const READER_NOISE_TITLE = /^(?:Decision|Views) adopted by the Committee\b.*(?:communication|case) No\.\s*\d+\/\d+/i;
const READER_NOISE_COMM_NO = /^Communication No\.\s*\d+\/\d+\s*$/i;
const READER_NOISE_MONTH_YEAR = /^(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\s*$/i;
const READER_NOISE_PAGE_HEADER = /^on civil and political rights\s*$|^on the elimination of (?:racial )?discrimination(?: against women)?\s*$/i;
function isReaderNoiseStub(text) {
  const t = (text || '').trim();
  if (!t) return true;
  return (
    READER_NOISE_KV.test(t) ||
    READER_NOISE_TITLE.test(t) ||
    READER_NOISE_COMM_NO.test(t) ||
    READER_NOISE_MONTH_YEAR.test(t) ||
    READER_NOISE_PAGE_HEADER.test(t)
  );
}

function computeJurArticleFacet() {
  const counts = new Map();
  for (const d of state.documents.values()) {
    if (d.type !== 'jur') continue;
    for (const a of sanitizeArticleList(d.articlesCited)) {
      counts.set(a, (counts.get(a) || 0) + (d.paragraphCount || 1));
    }
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => (b.count - a.count) || a.value.localeCompare(b.value));
}

// v19.50: typeahead-filtered + collapsed chip list. The full facet has
// ~155 distinct articles after sanitisation — too many to scan as a
// flat chip-grid. Show the top 12 by frequency by default, with a
// typeahead input that narrows by substring and a "Show all" toggle
// for the long tail. Selected chips are always rendered (so the user
// can deselect them without scrolling away from a filtered view).
const ARTICLE_FILTER_DEFAULT_LIMIT = 12;
function paintArticleFilter() {
  const host = $('#filter-articles');
  const counter = $('#filter-articles-count');
  const search = $('#filter-articles-search');
  const toggle = $('#filter-articles-toggle');
  if (!host) return;

  const facet = computeJurArticleFacet();
  if (counter) counter.textContent = facet.length ? `${facet.length} articles` : '';

  const expanded = host.dataset.expanded === '1';
  const needle = (search?.value || '').trim().toLowerCase();
  const matches = needle
    ? facet.filter(({ value }) => value.toLowerCase().includes(needle))
    : facet;
  // Always render selected chips, then top-N by frequency.
  const selected = matches.filter(({ value }) => state.filters.articles.has(value));
  const rest = matches.filter(({ value }) => !state.filters.articles.has(value));
  const visibleRest = expanded || needle ? rest : rest.slice(0, ARTICLE_FILTER_DEFAULT_LIMIT);
  const visible = [...selected, ...visibleRest];

  host.innerHTML = '';
  for (const { value, count } of visible) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip chip-compact jur-chip';
    if (state.filters.articles.has(value)) b.classList.add('on');
    b.dataset.article = value;
    b.innerHTML = `${escape(value)} <span class="chip-count">${count.toLocaleString()}</span>`;
    b.addEventListener('click', () => {
      if (state.filters.articles.has(value)) state.filters.articles.delete(value);
      else state.filters.articles.add(value);
      paintArticleFilter();
      runSearch();
    });
    host.appendChild(b);
  }

  // Show-all toggle: only meaningful when there's actually a tail to expand.
  if (toggle) {
    const hiddenCount = !expanded && !needle ? Math.max(0, rest.length - ARTICLE_FILTER_DEFAULT_LIMIT) : 0;
    toggle.hidden = hiddenCount === 0 && !expanded;
    toggle.textContent = expanded ? 'Show fewer' : `Show all (${rest.length})`;
    if (!toggle.dataset.bound) {
      toggle.dataset.bound = '1';
      toggle.addEventListener('click', () => {
        host.dataset.expanded = expanded ? '0' : '1';
        paintArticleFilter();
      });
    }
  }
  if (search && !search.dataset.bound) {
    search.dataset.bound = '1';
    search.addEventListener('input', () => paintArticleFilter());
  }
}

function syncArticleFilterVisibility() {
  const block = $('#filter-block-articles');
  if (!block) return;
  // v19.56.11: filter retired from the UI. articlesCited coverage is
  // CCPR-only (≈70% of JUR), so the chip list misrepresents the
  // corpus when the user is browsing CAT / CEDAW / CRPD / CRC cases
  // — selecting any chip silently drops every non-CCPR case from
  // the results, which the user couldn't tell from the UI. Until the
  // articlesCited backfill covers all 8 OP committees, keep the
  // filter hidden. The underlying data + sanitizer stay in place
  // so re-enabling is a one-line change once coverage catches up.
  block.hidden = true;
}

function initYearRange() {
  const { min, max } = state.facets.years;
  state.filters.yearMin = min;
  state.filters.yearMax = max;
  const lo = $('#year-min'), hi = $('#year-max');
  lo.min = hi.min = min;
  lo.max = hi.max = max;
  lo.step = hi.step = 1;
  lo.value = min;
  hi.value = max;
  // v19.6 (A2): explicit slider ARIA. Native <input type="range">
  // already has implicit role="slider" + valuemin/max/now derived
  // from min/max/value, but axe-core's aria-required-attr rule wants
  // them spelled out + aria-valuetext to read like "1960" instead of
  // raw "min: 1960; max: 1960" some screen readers concoct.
  syncYearSliderAria(lo, min, max, lo.value);
  syncYearSliderAria(hi, min, max, hi.value);
  paintYearFill();
  paintYearHistogram();
}

function syncYearSliderAria(el, min, max, val) {
  el.setAttribute('aria-valuemin',  String(min));
  el.setAttribute('aria-valuemax',  String(max));
  el.setAttribute('aria-valuenow',  String(val));
  el.setAttribute('aria-valuetext', String(val));
}

// ─────────── UI bindings ───────────
// v18.1: minimum query length before we kick the FlexSearch index. Typing
// 1–3 chars (the JUR scope hits ~40k+ candidates) noticeably stutters on
// older laptops and pegs the main thread; the user sees keystrokes lag.
// 4 chars is the sweet spot — the index returns useful candidates and
// per-key cost stays under one frame.
const MIN_QUERY = 4;

// Mobile filters accordion. Below 900 px the entire
// filter pane collapses behind a "Filters · ▾" toggle pill at the top.
// Researcher lands → sees results immediately. Tap toggle → filters
// expand below. Toggle state lives only in the body class (no LS) so
// every fresh visit starts collapsed (results-first UX).
function initMobileFilterToggle() {
  const filters = document.querySelector(".filters");
  if (!filters || filters.querySelector(".mobile-filters-toggle")) return;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "mobile-filters-toggle";
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-controls", "filters-content");
  btn.innerHTML = `
    <span><span class="folio">FILTERS</span> &nbsp;Source · year · groups · bodies</span>
    <span class="chev" aria-hidden="true">▾</span>
  `;
  filters.insertBefore(btn, filters.firstChild);

  // Default state: collapsed on mobile.
  if (window.matchMedia("(max-width: 900px)").matches) {
    document.body.classList.add("is-mobile-filters-collapsed");
  }

  let userExpanded = false;   // explicit expand this session wins over auto-collapse
  btn.addEventListener("click", () => {
    const collapsed = document.body.classList.toggle("is-mobile-filters-collapsed");
    userExpanded = !collapsed;
    btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
  });

  // Re-evaluate on viewport changes — symmetric in both directions:
  // crossing UP past the breakpoint drops the collapsed class so the
  // desktop layout renders normally; crossing DOWN re-collapses (unless
  // the user explicitly expanded this session), so a desktop→mobile
  // resize or tablet rotation doesn't bury the results under ~700px of
  // filter chrome (P0 audit fix).
  window.addEventListener("resize", () => {
    if (!window.matchMedia("(max-width: 900px)").matches) {
      document.body.classList.remove("is-mobile-filters-collapsed");
    } else if (!userExpanded) {
      document.body.classList.add("is-mobile-filters-collapsed");
      btn.setAttribute("aria-expanded", "false");
    }
  });
}

// ─────────── v19.51.7 (Tier B.1): recent-searches dropdown ───────────
//
// Local-only history of the user's last 12 successful queries
// (≥ MIN_QUERY chars and at least one hit). Stored in localStorage as
// [{q, ts}] newest-first. Surfaces as a panel below #q whenever the
// input is focused and empty. Click an entry to re-run the query.
const RECENT_Q_MAX = 12;
// v19.53.1: search runs on every keystroke (debounced 180ms), so
// recording on every successful render saved partial typings like
// '"internal life" OR "inner life" OR "ment' as separate entries.
// Debounce the RECORDING itself by 2 s — only queries that stay
// stable for that long are considered "the user actually meant this".
// The pending query is force-flushed on Enter, Escape, blur, and on
// hash navigation away from the search view, so a real submit doesn't
// have to wait the full 2 s.
const RECENT_Q_STABLE_MS = 2000;
let _recentQTimer = null;
let _recentQPending = null;

function _flushRecentQuery() {
  if (_recentQTimer) {
    clearTimeout(_recentQTimer);
    _recentQTimer = null;
  }
  const q = _recentQPending;
  _recentQPending = null;
  if (!q) return;
  const list = _lsGet(_LS.recentQ, []);
  // v19.56.1: prefix-collapse. The 2 s debounce alone still records each
  // partial when the user pauses to think (e.g. "harmful pr" → wait →
  // "harmful practice"). Drop any existing entry that is a strict prefix
  // of the new query, or where the new query is a strict prefix of the
  // existing one — they're the same search, just at different keystroke
  // depths. Case-insensitive, normalised whitespace.
  const norm = s => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const qNorm = norm(q);
  const filtered = list.filter(r => {
    if (!r) return false;
    const rNorm = norm(r.q);
    if (rNorm === qNorm) return false;
    if (qNorm.startsWith(rNorm) || rNorm.startsWith(qNorm)) return false;
    return true;
  });
  filtered.unshift({ q, ts: Date.now() });
  _lsSet(_LS.recentQ, filtered.slice(0, RECENT_Q_MAX));
  const panel = document.getElementById('q-recent');
  if (panel && !panel.hidden) paintRecentQueriesDropdown();
}

function recordRecentQuery(q) {
  q = (q || '').trim();
  if (q.length < MIN_QUERY) return;
  _recentQPending = q;
  if (_recentQTimer) clearTimeout(_recentQTimer);
  _recentQTimer = setTimeout(_flushRecentQuery, RECENT_Q_STABLE_MS);
}

function paintRecentQueriesDropdown() {
  const panel = document.getElementById('q-recent');
  if (!panel) return;
  const list = _lsGet(_LS.recentQ, []);
  if (!list.length) {
    panel.hidden = true;
    return;
  }
  panel.innerHTML = `
    <div class="q-recent-head">
      <span class="folio">Recent searches</span>
      <button type="button" id="q-recent-clear" class="q-recent-clear" title="Clear history">Clear</button>
    </div>
    <ul class="q-recent-list">
      ${list.map((r, i) => `
        <li>
          <button type="button" class="q-recent-opt" data-q="${escape(r.q)}">
            <span class="q-recent-q">${escape(r.q)}</span>
            <span class="q-recent-ago folio">${_relativeTimeFolio(r.ts)}</span>
          </button>
        </li>`).join('')}
    </ul>`;
  panel.hidden = false;
  // Click handler — wire once per paint.
  panel.querySelectorAll('.q-recent-opt').forEach(btn => {
    btn.addEventListener('click', () => {
      const q = btn.dataset.q || '';
      const input = document.getElementById('q');
      if (!input) return;
      input.value = q;
      state.query = q;
      panel.hidden = true;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });
  document.getElementById('q-recent-clear')?.addEventListener('click', (e) => {
    e.stopPropagation();
    _lsSet(_LS.recentQ, []);
    panel.hidden = true;
  });
}

function _relativeTimeFolio(ts) {
  const diff = (Date.now() - ts) / 1000;
  if (diff < 60)        return 'just now';
  if (diff < 3600)      return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400)     return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

function initRecentQueriesDropdown() {
  const input = document.getElementById('q');
  const panel = document.getElementById('q-recent');
  if (!input || !panel) return;

  const showIfEmpty = () => {
    if ((input.value || '').trim() === '') paintRecentQueriesDropdown();
  };

  input.addEventListener('focus', showIfEmpty);
  input.addEventListener('input', () => {
    if ((input.value || '').trim() === '') paintRecentQueriesDropdown();
    else panel.hidden = true;
  });
  // Hide on outside click. Use mousedown so a click on a recent-opt
  // button still resolves before the panel hides.
  document.addEventListener('mousedown', (e) => {
    const target = e.target;
    if (target instanceof Node && (input.contains(target) || panel.contains(target))) {
      return;
    }
    panel.hidden = true;
  });
  // Hide on Escape from the input.
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') panel.hidden = true;
  });
}

function bindUI() {
  initMobileFilterToggle();
  initRecentQueriesDropdown();
  // Search input (debounced)
  let t;
  const qInput = $('#q');
  const qClear = $('#q-clear');
  qInput.addEventListener('input', e => {
    clearTimeout(t);
    syncClearChip();
    const v = e.target.value.trim();
    // On narrow viewports the dossier covers the results column, so a
    // query typed with a dossier open updates the list invisibly behind
    // it. Close the (now stale) dossier when the query changes so the
    // fresh results are what the user sees (P0 audit fix). Desktop keeps
    // the dossier open — there the list repaints visibly beside it.
    if (state.activeId && v !== state.query
        && window.matchMedia('(max-width: 980px)').matches) {
      state.activeId = null;
      paintDossier();
      refreshResultMarks();
    }
    if (v.length >= MIN_QUERY && serverSearchScope()) {
      // v19.70: server-backed scopes search on Enter / the Search button, not
      // on every keystroke. Typing used to send ~12 API searches per query
      // ('enc', 'encr', 'encry'…), each a cache miss on the VM; the result
      // list now stays as it is until the reader submits.
      state.query = v;                        // keep state in sync for URL
      paintPressEnterHint(v);
    } else if (v.length === 0 || v.length >= MIN_QUERY) {
      t = setTimeout(() => {
        state.query = v;
        runSearch();
      }, 180);
    } else {
      // 1–3 chars: don't run the index. Show a tiny inline "keep typing"
      // hint where the result count usually lives so the user understands.
      state.query = v;                        // keep state in sync for URL
      // v19.50.1 (audit C3 / smoke#3): bump the run counter so any
      // in-flight runSearch (e.g. the empty-query boot search awaiting
      // ensureCorpusReady) bails on its `runId !== state.searchRun`
      // re-check before painting and stomping the hint.
      state.searchRun = (state.searchRun || 0) + 1;
      paintShortQueryHint(v);
    }
  });
  const submitQuery = () => {
    clearTimeout(t);
    const v = qInput.value.trim();
    if (v.length && v.length < MIN_QUERY) { paintShortQueryHint(v); return; }
    state.query = v;
    runSearch();
  };
  $('#q-go')?.addEventListener('click', () => { submitQuery(); _flushRecentQuery(); });
  qInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      submitQuery();
      // v19.53.1: explicit submit — flush the pending recent-query
      // record immediately rather than waiting for the 2 s stability
      // window. Lets the user "lock in" a query the moment they press
      // Enter regardless of whether it would otherwise stay stable.
      _flushRecentQuery();
    }
    if (e.key === 'Escape' && qInput.value) {
      e.preventDefault();
      qInput.value = '';
      state.query = '';
      syncClearChip();
      runSearch();
    }
  });
  // v19.53.1: also flush on blur — user moving focus elsewhere is a
  // strong signal the current query is the one they meant.
  qInput.addEventListener('blur', () => _flushRecentQuery());
  qClear?.addEventListener('click', () => {
    qInput.value = '';
    state.query = '';
    syncClearChip();
    runSearch();
    qInput.focus();
  });

  // v19.17 (recommendation D): always-accessible search-syntax help.
  // The empty-state card already shows a brief cheatsheet, but only
  // when the query yields 0 hits — useless for the larger UX class
  // of "I'm getting too many results, how do I narrow?". The ? button
  // exposes operators + clickable examples + tips on demand.
  $('#q-help')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const trigger = e.currentTarget;
    if (trigger.getAttribute('aria-expanded') === 'true') {
      closeQueryHelpPopover();
    } else {
      openQueryHelpPopover(trigger);
    }
  });

  // Suggestions
  $$('.suggest').forEach(b => b.addEventListener('click', () => {
    $('#q').value = b.dataset.q;
    state.query = b.dataset.q;
    syncClearChip();
    runSearch();
  }));

  // Footnote-search toggle in the operators row.
  document.getElementById('fn-toggle')?.addEventListener('click', () => {
    state.searchInFootnotes = !state.searchInFootnotes;
    try { localStorage.setItem(_LS.searchInFn, state.searchInFootnotes ? '1' : '0'); } catch {}
    syncFnToggleControl();
    scheduleUrlUpdate();
    runSearch();
  });

  // Preamble-search toggle.  When OFF, paragraphs flagged
  // `isPreamble: true` are filtered out of result sets even if their text
  // matches the query.
  document.getElementById('pre-toggle')?.addEventListener('click', () => {
    state.searchInPreamble = !state.searchInPreamble;
    try { localStorage.setItem(_LS.searchInPre, state.searchInPreamble ? '1' : '0'); } catch {}
    syncPreambleToggleControl();
    scheduleUrlUpdate();
    runSearch();
  });

  // Result sorting / grouping controls
  // Persist preferences to localStorage instead of URL.
  $$('#result-sort .result-opt').forEach(b => b.addEventListener('click', () => {
    state.resultSort = b.dataset.sort;
    try { localStorage.setItem(_LS.resultSort, state.resultSort); } catch {}
    sortResults();
    paintResults();
    updateDocumentTitle();
    scheduleUrlUpdate();
  }));

  $$('#result-group .result-opt').forEach(b => b.addEventListener('click', () => {
    state.resultGroup = b.dataset.group;
    state.resultGroupUserSet = true;     // freeze auto-switch on scope changes
    try { localStorage.setItem(_LS.resultGroup, state.resultGroup); } catch {}
    syncResultsControls();
    paintResults();
    updateDocumentTitle();
    scheduleUrlUpdate();
    // Close the "More views…" dropdown after a selection so it
    // doesn't linger overlapping the result list.
    const moreViews = document.getElementById('result-more-views');
    if (moreViews) moreViews.open = false;
  }));

  // v19.62: mobile dropdown mirrors. The <select>s in index.html proxy
  // their picked value to the matching segmented button so the existing
  // state/persist/paint logic above runs unchanged. syncResultsControls()
  // writes select.value back when state changes from elsewhere.
  const sortSelect = document.getElementById('result-sort-select');
  if (sortSelect) sortSelect.addEventListener('change', () => {
    const btn = document.querySelector(
      `#result-sort .result-opt[data-sort="${sortSelect.value}"]`
    );
    if (btn && !btn.disabled) btn.click();
  });
  const groupSelect = document.getElementById('result-group-select');
  if (groupSelect) groupSelect.addEventListener('change', () => {
    const btn = document.querySelector(
      `#result-group .result-opt[data-group="${groupSelect.value}"],` +
      ` .result-more-views-pop .result-opt[data-group="${groupSelect.value}"]`
    );
    if (btn && !btn.disabled) btn.click();
  });

  $('#expand-groups').addEventListener('click', () => {
    if (state.resultGroup === 'paragraphs') {
      // In paragraph view, expand every truncated snippet at once.
      $$('#result-list .result-expand-btn:not(.is-expanded)').forEach(btn => btn.click());
      return;
    }
    state.collapsedDocGroups.clear();
    paintResults();
  });

  $('#collapse-groups').addEventListener('click', () => {
    if (state.resultGroup === 'paragraphs') {
      // In paragraph view, collapse every expanded snippet at once.
      $$('#result-list .result-expand-btn.is-expanded').forEach(btn => btn.click());
      return;
    }
    for (const docId of currentResultGroupDocIds()) state.collapsedDocGroups.add(docId);
    paintResults();
  });

  // Scope toggle — also drops committee selections that don't belong in the new scope
  // Arrow-key navigation for the scope + docs radiogroups (audit Medium a11y):
  // move focus to the prev/next option and select it (radiogroup convention).
  const wireRadioKeys = (sel) => {
    const group = $(sel);
    if (!group) return;
    group.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
      const opts = [...group.querySelectorAll('[role="radio"]')];
      const cur = opts.indexOf(document.activeElement);
      if (cur < 0) return;
      e.preventDefault();
      let n = cur;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') n = (cur - 1 + opts.length) % opts.length;
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = (cur + 1) % opts.length;
      else if (e.key === 'Home') n = 0;
      else if (e.key === 'End') n = opts.length - 1;
      opts[n].focus();
      opts[n].click();
    });
  };
  wireRadioKeys('.scope-list');
  wireRadioKeys('.docs-scope');

  $$('.scope-opt').forEach(b => b.addEventListener('click', () => {
    $$('.scope-opt').forEach(x => {
      x.classList.remove('is-active');
      x.setAttribute('aria-checked', 'false');
      x.tabIndex = -1;
    });
    b.classList.add('is-active');
    b.setAttribute('aria-checked', 'true');
    b.tabIndex = 0;
    state.scope = b.dataset.scope;

    // Prune committee filters that no longer belong to this scope
    const valid = scopeCommitteeSet(state.scope);
    for (const c of [...state.filters.committees]) {
      if (!valid.has(c)) state.filters.committees.delete(c);
    }
    // Country filter is JUR-only — drop the chips when leaving the jur tab
    // so a stale state-party doesn't silently zero out GC/SP results.
    if (state.scope !== 'jur' && state.scope !== 'rec' && state.filters.countries.size) {
      state.filters.countries.clear();
    }
    paintCommitteeFilter(state.scope);
    syncReportTypeFilterVisibility();
    syncCountryFilterVisibility();
    syncLangControl();
    syncOutcomeFilterVisibility();
    syncJurDocFiltersVisibility();
    syncRightsFilterVisibility();
    syncArticleFilterVisibility();
    syncStatusFilterVisibility();
    syncRecFiltersVisibility();
    paintCountryFilter();
    if (state.scope === 'rec') { loadRecVocab(); paintRecFilters(); }
    paintDataAsOf();

    // Jurisprudence has 3,100+ documents and 111k paragraphs, so
    // the default "Paragraphs" view dumps a wall of weakly-related rows on
    // a cold tab switch. Group by document by default — much more useful,
    // far fewer DOM nodes. The user's explicit choice (clicked the
    // segmented control) wins via state.resultGroupUserSet.
    if (!state.resultGroupUserSet) {
      const targetGroup = state.scope === 'jur' ? 'documents' : 'paragraphs';
      if (state.resultGroup !== targetGroup) {
        state.resultGroup = targetGroup;
        $$('#result-group .result-opt').forEach(x => {
          x.classList.toggle('is-active', x.dataset.group === targetGroup);
          x.setAttribute('aria-pressed', x.dataset.group === targetGroup ? 'true' : 'false');
        });
      }
    }

    // Banner follows the scope.  Always show on jur/sp, always
    // hide on gc/all — previously a "shown once" flag froze it open after
    // first reveal even if the user navigated away.  Dismiss button still
    // hides it for the current visit; re-entering the scope re-shows.
    syncScopeBanner();
    runSearch();
  }));

  // The banner is now fully JS-populated (paintScopeBanner wires its own
  // dismiss button when shown), so the static button may not exist at boot.
  $('#banner-dismiss')?.addEventListener('click', () => {
    $('#scope-banner').hidden = true;
  });

  // Export menu — wire each format button
  $$('.export-opt').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    runExport(b.dataset.format, b);
  }));
  // Close the dropdown when clicking elsewhere
  document.addEventListener('click', (e) => {
    const menu = $('#export-menu');
    if (menu.open && !menu.contains(e.target)) menu.open = false;
  });

  // Copy permanent link to current search
  $('#copy-link').addEventListener('click', async () => {
    encodeUrlState();   // flush pending updates immediately
    const btn = $('#copy-link');
    try {
      await navigator.clipboard.writeText(window.location.href);
      btn.classList.add('is-copied');
      btn.querySelector('.copy-link-label').textContent = 'Link copied ✓';
      setTimeout(() => {
        btn.classList.remove('is-copied');
        btn.querySelector('.copy-link-label').textContent = 'Copy link';
      }, 1500);
    } catch {
      btn.querySelector('.copy-link-label').textContent = 'Press ⌘+C';
    }
  });

  // B5 Save search — name it, store URL with name, surface in Workspace
  $('#save-search')?.addEventListener('click', () => {
    encodeUrlState();
    const defaultName = state.query
      ? `"${state.query.slice(0, 40)}${state.query.length > 40 ? '…' : ''}"`
      : `${state.scope.toUpperCase()} search`;
    // v19.57: replaced window.prompt() — a blocking native dialog that
    // can't be themed and that THROWS ("prompt() is not supported")
    // inside sandboxed iframes / some embedded browsers, silently
    // aborting the save with no feedback. In-app modal instead.
    openSaveSearchModal(defaultName, (name) => {
      // Persist the URL with #search so a direct browser-history visit
      // also lands on the search view (the workspace renderer intercepts
      // the click in-app, but the entry should be a valid bookmark URL).
      ssAdd(name, window.location.pathname + window.location.search + '#search');
      showFeedbackToast({
        _msg: 'Search saved to your workspace.',
        _mark: '★',
        _linkHref: '#workspace',
        _linkText: 'View in Workspace',
      });
      const lbl = $('#save-search')?.querySelector('.copy-link-label');
      if (lbl) {
        const orig = lbl.textContent;
        lbl.textContent = 'Saved ✓';
        setTimeout(() => { lbl.textContent = orig; }, 1500);
      }
    });
  });

  // v19.59: ⋯ overflow toggle — collapses the post-search actions
  // (export / copy-link / save) on the mobile layout. The toggle is
  // CSS-hidden on desktop, where the actions stay inline.
  $('#results-more-toggle')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = document.body.classList.toggle('results-more-open');
    $('#results-more-toggle')?.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  const _closeResultsMore = () => {
    if (!document.body.classList.contains('results-more-open')) return;
    document.body.classList.remove('results-more-open');
    $('#results-more-toggle')?.setAttribute('aria-expanded', 'false');
  };
  document.addEventListener('click', (e) => {
    if (e.target.closest('#results-more') || e.target.closest('#results-more-toggle')) return;
    _closeResultsMore();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') _closeResultsMore();
  });

  // Dual-range year slider — swap-on-cross strategy
  bindYearSlider();

  // ANY / ALL match-mode toggle for concerned groups
  $$('#labels-mode .aa-opt').forEach(opt => opt.addEventListener('click', () => {
    $$('#labels-mode .aa-opt').forEach(x => x.classList.remove('is-active'));
    opt.classList.add('is-active');
    state.filters.labelsMode = opt.dataset.mode;
    runSearch();
  }));

  // Reset
  $('#reset-filters').addEventListener('click', () => {
    state.filters.committees.clear();
    state.filters.labels.clear();
    state.filters.reportTypes.clear();
    state.filters.countries.clear();
    state.filters.outcomes.clear();
    state.filters.decisionTypes.clear();
    state.filters.substantiveIssues.clear();
    state.filters.proceduralIssues.clear();
    state.filters.rightsKeywords.clear();
    state.filters.articles.clear();
    state.filters.recThemes.clear();
    state.filters.recGroups.clear();
    state.filters.recSdgs.clear();
    state.filters.recOnly = false;
    state.filters.showSuperseded = false;
    state.filters.labelsMode = 'any';
    state.filters.yearMin = state.facets.years.min;
    state.filters.yearMax = state.facets.years.max;
    $$('#filter-committees .chip, #filter-mandates .chip, #filter-countries .chip, #filter-articles .chip').forEach(c => c.classList.remove('on'));
    $$('#filter-labels input').forEach(i => i.checked = false);
    $$('#filter-outcomes input').forEach(i => i.checked = false);
    $$('#filter-decision-types input, #filter-substantive-issues input, #filter-procedural-issues input').forEach(i => i.checked = false);
    $$('#filter-rights input').forEach(i => i.checked = false);
    $$('#filter-rec-themes input, #filter-rec-groups input, #filter-rec-sdgs input, #filter-rec-only').forEach(i => i.checked = false);
    const rkSearch = $('#filter-rights-search'); if (rkSearch) rkSearch.value = '';
    $$('#filter-rights label').forEach(l => { l.hidden = false; });
    $$('#labels-mode .aa-opt').forEach(x => x.classList.toggle('is-active', x.dataset.mode === 'any'));
    $('#year-min').value = state.facets.years.min;
    $('#year-max').value = state.facets.years.max;
    paintYearFill();
    paintReportTypeFilter();
    paintStatusFilter();
    paintCountryFilter();
    paintOutcomeFilter();
    paintJurDocFilters();
    paintRightsFilter();
    paintArticleFilter();
    if (state.scope === 'rec') paintRecFilters();
    runSearch();
  });

  // Theme toggle. v19.6 (B3): persist to localStorage so the
  // preference survives reload. Boot-time restore is in initThemePref()
  // — runs before paintMastFolio so we don't see a light→dark flicker.
  $('#theme-toggle').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem(_LS.theme, next); } catch {}
  });

  // Documents view: scope segmented + filter input.
  // v17 — these only re-render the rail; the centre + drawer keep showing
  // the currently-open doc so changing scope/filter doesn't kick the user
  // out of their reading position.
  $$('.docs-scope-opt').forEach(b => b.addEventListener('click', () => {
    // v19.51.2 (audit C2): keep aria-selected in lockstep with the
    // visual is-active state so screen readers announce the active
    // corpus tab. role="tab" + aria-selected together satisfy the
    // aria-required-children rule on the parent role="tablist".
    $$('.docs-scope-opt').forEach(x => {
      x.classList.remove('is-active');
      x.setAttribute('aria-checked', 'false');
      x.tabIndex = -1;
    });
    b.classList.add('is-active');
    b.setAttribute('aria-checked', 'true');
    b.tabIndex = 0;
    state.docsScope = b.dataset.docsScope;
    paintDocsRail();
    syncLangControl();
  }));
  let docsFilterTimer;
  $('#docs-filter')?.addEventListener('input', e => {
    clearTimeout(docsFilterTimer);
    docsFilterTimer = setTimeout(() => {
      state.docsFilter = e.target.value;
      paintDocsRail();
    }, 150);
  });

  // Report-a-problem affordance in the footer + Esc / backdrop close
  // on the modal. The actual submit handler lives in openReportModal()
  // because it needs to know the current paragraph context at click time.
  $('#foot-report')?.addEventListener('click', () => openReportModal());
  // Footer "Cite this database" — one-click copy of the suggested citation.
  // Mirrors the form in CITATION.cff and the XLSX export's Info sheet.
  $('#foot-cite')?.addEventListener('click', () => {
    const cite = 'Szoszkiewicz, Ł., & Kowalska, Z. (2026). UNHRD — UN Human Rights Database. Zenodo. https://doi.org/10.5281/zenodo.10495719';
    navigator.clipboard?.writeText(cite)
      .then(() => showFeedbackToast({ ok: true, _msg: 'Citation copied to clipboard', _mark: '❝' }))
      .catch(() => showFeedbackToast({ ok: true, _msg: 'Copy failed — citation is in the About tab', _mark: '⚠' }));
  });
  $('#report-modal .report-modal-backdrop')?.addEventListener('click', closeReportModal);
  $('#report-modal .report-modal-close')?.addEventListener('click', closeReportModal);
  $('#report-modal .report-cancel')?.addEventListener('click', closeReportModal);
  // a11y (audit Medium): trap Tab within the open report modal (aria-modal).
  $('#report-modal')?.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const m = $('#report-modal');
    if (!m || m.hidden) return;
    const f = [...m.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter(el => el.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#report-modal')?.hidden) closeReportModal();
    // Esc also closes the dossier when nothing else is on
    // top. Skip if a modal is open (report, tour, cite popover) so it
    // doesn't fight existing escape handlers.
    // v19.43-fix11 (bug): the previous "skip if input/textarea focused"
    // guard fired for the SEARCH input too — which is the most common
    // focus target after opening a result, so Esc never closed the
    // drawer in normal use. Tightened: only skip when the focused
    // input lives INSIDE the dossier (e.g., the note textarea), or is
    // contenteditable. Search input clears its own value via its own
    // keydown handler, which still fires before this one.
    if (e.key === 'Escape'
        && state.activeId
        && $('#report-modal')?.hidden
        && document.getElementById('tour-overlay')?.hidden !== false) {
      const ae = document.activeElement;
      const isInsideDrawer = ae && document.querySelector('.dossier')?.contains(ae)
                              && ae.matches('input, textarea, [contenteditable="true"]');
      const isCEdit = ae?.matches?.('[contenteditable="true"]');
      if (!isInsideDrawer && !isCEdit) {
        state.activeId = null;
        paintDossier();
        refreshResultMarks();
      }
    }
  });
  $('#report-form')?.addEventListener('submit', submitReport);
  $('#report-message')?.addEventListener('input', _updateReportCharcount);
}

function scopeCommitteeSet(scope) {
  const baseCommittees = state.baseFacets?.committees || state.facets.committees;
  if (scope === 'gc') return new Set(baseCommittees.filter(c => !isSp(c.value)).map(c => c.value));
  if (scope === 'jur') return new Set(jurCommitteeFacets().map(c => c.value));
  if (scope === 'sp') return new Set(baseCommittees.filter(c => isSp(c.value)).map(c => c.value));
  if (scope === 'rec') return new Set(state.rec.facets ? state.rec.facets.bodies.map(b => b.value) : state.filters.committees);
  return new Set(mergeFacetItems(baseCommittees, jurCommitteeFacets()).map(c => c.value));
}

// ─────────── Export ───────────
// Exports always reflect the current filtered/searched results, never the whole corpus.

function buildExportRows(results = state.results) {
  return results.map(({ p }, idx) => {
    const doc = state.documents.get(p.docId);
    const isJur = p.type === 'jur';
    const profile = sourceProfile(p.type);
    const status = documentStatusDetails(doc);
    const articleStr = (a) => {
      let s = a.article;
      if (a.paragraph) s += `(${a.paragraph}${a.subparagraph ? ')(' + a.subparagraph : ''})`;
      else if (a.subparagraph) s += `(${a.subparagraph})`;
      return s;
    };
    const articlesParsed = isJur ? [
      ...(doc?.covenantArticlesParsed || []),
      ...(doc?.conventionArticlesParsed || []),
      ...(doc?.optionalProtocolArticlesParsed || []),
    ] : [];
    return {
      rank: idx + 1,
      type: p.type,
      source_category: profile.label,
      legal_character: profile.legalCharacter,
      document_status: doc?.status || (p.type === 'gc' ? 'final' : 'not_applicable'),
      status_note: status?.note || '',
      status_source: status?.source || '',
      supersedes: Array.isArray(doc?.supersedes) ? doc.supersedes.join(' · ') : (doc?.supersedes || ''),
      superseded_by: doc?.supersededBy || '',
      updated_by: doc?.updatedBy || '',
      supplemented_by: doc?.supplementedBy || '',
      doc_id: p.docId,
      doc_name: doc?.name ?? '',
      doc_short_name: doc?.nameShort ?? '',
      signature: doc?.signature ?? '',
      committee: p.committee || p.treaty || doc?.committee || '',
      committees: (p.committees || []).join(' · '),
      country: p.country || doc?.country || '',
      outcome: p.outcome || doc?.outcome || '',
      section: p.section || '',
      year: p.year ?? '',
      date_type: isJur && !doc?.adoptionDate && !plausibleDecisionYear(doc?.adoptionYear ?? doc?.adoption_year)
        ? 'Communication registered'
        : profile.dateLabel,
      adoption_date: doc?.adoptionDate ?? '',
      communication_date: isJur ? (doc?.communicationDate ?? '') : '',
      mandate_holder: doc?.mandate ?? '',
      paragraph_id: p.id,
      paragraph_n: p.n ?? '',
      paragraph_text: p.text,
      labels: (p.labels || []).join('; '),
      // UHRI recommendation records (blank for the static collections).
      record_type: p.recType || '',
      themes: (p.recThemes || []).join('; '),
      affected_persons: p.type === 'rec' ? (p.labels || []).join('; ') : '',
      sdgs: (p.recSdgs || []).join('; '),
      section_headings: (p.recSections || []).join(' › '),
      uhri_annotation_id: p.annotationId || '',
      uhri_document_id: p.recDocumentId || '',
      // JUR-only enriched metadata. Non-JUR rows leave these blank so the
      // CSV header is stable across mixed-scope exports.
      case_name: isJur ? (doc?.caseName ?? '') : '',
      case_name_source: isJur ? (doc?.caseNameSource ?? '') : '',
      submitted_by: isJur ? (doc?.submittedByClean || doc?.submittedBy || '') : '',
      representation: isJur ? (doc?.representation ?? '') : '',
      alleged_victims: isJur ? (doc?.allegedVictims ?? '') : '',
      state_party: isJur ? (doc?.stateParty ?? '') : '',
      subject_matter: isJur ? (Array.isArray(doc?.subjectMatter) ? doc.subjectMatter.join('; ') : (doc?.subjectMatter ?? '')) : '',
      substantive_issues: isJur ? ((doc?.substantiveIssues || []).join('; ')) : '',
      procedural_issues: isJur ? ((doc?.proceduralIssues || []).join('; ')) : '',
      articles_invoked: isJur ? articlesParsed.map(articleStr).join('; ') : '',
      articles_invoked_raw: isJur ? [doc?.covenantArticles, doc?.conventionArticles, doc?.optionalProtocolArticles].filter(Boolean).join(' | ') : '',
      metadata_confidence: isJur ? (doc?.metadataConfidence ?? '') : '',
      link: officialSourceUrl(doc),
    };
  });
}

// A browser export should either contain the full API result set or not be
// produced at all. Beyond this threshold the number of requests and the
// in-memory workbook size become unsafe; the user gets an explicit prompt to
// narrow the search instead of a silently truncated file.
const EXPORT_RESULT_LIMIT = 50_000;
const EXPORT_FETCH_CONCURRENCY = 4;

function adaptApiExportHit(h) {
  const p = adaptApiHit(h);
  _cacheApiPara(p);
  if (!state.documents.has(p.docId)) state.documents.set(p.docId, adaptApiDoc(h));
  return { p, score: h.score ?? 0, snippetHtml: h.snippet };
}

function setExportProgress(button, completed, total) {
  const hint = button?.querySelector('.export-hint');
  if (hint) hint.textContent = `Preparing ${completed.toLocaleString()} / ${total.toLocaleString()}`;
}

async function collectCompleteExportResults(button, restarted = false) {
  // Local search computes its entire match set before rendering. API search is
  // paged, so its authoritative total is the completeness contract.
  if (!state.apiSearchParams || !Number.isFinite(state.apiTotal)) {
    return { results: [...state.results], expectedTotal: state.results.length, source: 'local' };
  }

  const expectedTotal = Number(state.apiTotal);
  if (expectedTotal > EXPORT_RESULT_LIMIT) {
    throw new Error(
      `${expectedTotal.toLocaleString()} matches exceed the browser export limit of ` +
      `${EXPORT_RESULT_LIMIT.toLocaleString()}. Narrow the query or filters and try again.`
    );
  }

  const runId = state.searchRun;
  if (state.apiPageInflight) await state.apiPageInflight;
  if (runId !== state.searchRun) throw new Error('The search changed while the export was being prepared. Try again.');

  const results = [...state.results];
  const seen = new Set(results.map(({ p }) => p.id));
  const pageSize = state.apiPageSize || state.apiSearchParams.page_size || 200;
  const totalPages = Math.ceil(expectedTotal / pageSize);
  let nextPage = (state.apiPage || 1) + 1;
  setExportProgress(button, results.length, expectedTotal);

  while (nextPage <= totalPages) {
    const pages = [];
    for (let i = 0; i < EXPORT_FETCH_CONCURRENCY && nextPage <= totalPages; i++, nextPage++) {
      pages.push(nextPage);
    }
    const responses = await Promise.all(pages.map(page =>
      fetchSearchPage({ ...state.apiSearchParams, page })
    ));
    if (runId !== state.searchRun) throw new Error('The search changed while the export was being prepared. Try again.');

    for (const body of responses) {
      if (body.total !== expectedTotal) {
        // The rows on screen came from an older build of the database (a tab left open across a
        // data update): start over from page 1 against the current data, once.
        if (!restarted) return collectCompleteExportFresh(button);
        throw new Error('The result set changed on the server while exporting. Run the search again.');
      }
      for (const result of body.rows) {
        if (!seen.has(result.p.id)) {
          seen.add(result.p.id);
          results.push(result);
        }
      }
    }
    setExportProgress(button, results.length, expectedTotal);
  }

  if (results.length !== expectedTotal) {
    throw new Error(
      `Export completeness check failed: received ${results.length.toLocaleString()} of ` +
      `${expectedTotal.toLocaleString()} matches. No partial file was created.`
    );
  }
  return { results, expectedTotal, source: 'api' };
}

// collectCompleteExportResults() found the server's total differs from the one on screen: collect
// every page again, page 1 included, under the server's current total.
async function collectCompleteExportFresh(button) {
  const runId = state.searchRun;
  const pageSize = state.apiPageSize || state.apiSearchParams.page_size || 200;
  const first = await fetchSearchPage({ ...state.apiSearchParams, page: 1, _: Date.now() });
  if (runId !== state.searchRun) throw new Error('The search changed while the export was being prepared. Try again.');
  const saved = { results: state.results, apiTotal: state.apiTotal, apiPage: state.apiPage };
  state.results = first.rows;
  state.apiTotal = first.total;
  state.apiPage = 1;
  try {
    return await collectCompleteExportResults(button, true);
  } finally {
    Object.assign(state, saved);
  }
}

function buildExportProvenance(exportedCount, expectedTotal, resultSource) {
  encodeUrlState();
  const searchUrl = new URL(window.location.href);
  // Search-result ordering and grouping are normally personal UI preferences
  // and stay out of shared links. An evidentiary export needs the exact view,
  // so preserve both in its dedicated reproducibility URL.
  searchUrl.searchParams.set(URL_KEYS.sort, state.resultSort);
  searchUrl.searchParams.set(URL_KEYS.group, state.resultGroup);
  return {
    completeness: exportedCount === expectedTotal ? 'complete' : 'partial',
    exportedResultCount: exportedCount,
    totalMatchingResults: expectedTotal,
    generatedAt: new Date().toISOString(),
    source: 'https://lszoszk.github.io/generalcomments/',
    searchUrl: searchUrl.toString(),
    resultSource,
    database: {
      staticBuild: state.manifest?.version || null,
      staticBuiltAt: state.manifest?.builtAt || null,
      apiVersion: state.apiStats?.version || null,
    },
    query: state.query,
    scope: state.scope,
    sort: state.resultSort,
    group: state.resultGroup,
    filters: {
      committees: [...state.filters.committees],
      labels: [...state.filters.labels],
      labelsMode: state.filters.labelsMode,
      yearMin: state.filters.yearMin,
      yearMax: state.filters.yearMax,
      reportTypes: [...state.filters.reportTypes],
      countries: [...state.filters.countries],
      outcomes: [...state.filters.outcomes],
      decisionTypes: [...state.filters.decisionTypes],
      substantiveIssues: [...state.filters.substantiveIssues],
      proceduralIssues: [...state.filters.proceduralIssues],
      rightsKeywords: [...state.filters.rightsKeywords],
      articles: [...state.filters.articles],
      recThemes: [...state.filters.recThemes],
      recAffectedPersons: [...state.filters.recGroups],
      recSdgs: [...state.filters.recSdgs],
      recommendationsOnly: state.filters.recOnly,
      includeSuperseded: state.filters.showSuperseded,
      searchFootnotes: state.searchInFootnotes,
      searchPreambles: state.searchInPreamble,
    },
  };
}

function timestampSlug() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function csvEscape(v) {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportCsv(rows, provenance) {
  if (!rows.length) return;
  const auditFields = {
    export_completeness: provenance.completeness,
    exported_result_count: provenance.exportedResultCount,
    total_matching_results: provenance.totalMatchingResults,
    export_generated_at: provenance.generatedAt,
    reproducible_search_url: provenance.searchUrl,
    database_build: provenance.database.staticBuild || provenance.database.apiVersion || '',
  };
  const auditedRows = rows.map(row => ({ ...auditFields, ...row }));
  const headers = Object.keys(auditedRows[0]);
  const lines = [headers.join(',')];
  for (const r of auditedRows) lines.push(headers.map(h => csvEscape(r[h])).join(','));
  // Prepend BOM so Excel detects UTF-8 correctly when opening directly.
  const blob = new Blob(['﻿', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  downloadBlob(blob, `UNHRD-${timestampSlug()}.csv`);
}

function exportJson(rows, provenance) {
  const payload = {
    provenance,
    count: rows.length,
    results: rows,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `UNHRD-${timestampSlug()}.json`);
}

// Document-level BibTeX (one entry per document, citing all matching paragraphs as a note).
function exportBibtex(rows, provenance) {
  const byDoc = new Map();
  for (const r of rows) {
    if (!byDoc.has(r.doc_id)) byDoc.set(r.doc_id, { doc: r, paragraphs: [] });
    byDoc.get(r.doc_id).paragraphs.push(r.paragraph_n || r.paragraph_id);
  }
  const escBib = (s) => String(s ?? '').replace(/[{}\\]/g, '');
  const entries = [...byDoc.values()].map(({ doc, paragraphs }) => {
    const key = (doc.signature || doc.doc_id).replace(/[^A-Za-z0-9]+/g, '');
    const author = doc.mandate_holder
      ? escBib(doc.mandate_holder)
      : `UN Committee (${escBib(doc.committee)})`;
    return [
      `@misc{${key},`,
      `  author       = {${author}},`,
      `  title        = {${escBib(doc.doc_name)}},`,
      `  number       = {${escBib(doc.signature)}},`,
      `  year         = {${doc.year}},`,
      `  url          = {${officialSourceUrl(doc)}},`,
      `  note         = {Paragraphs cited: ${paragraphs.join(', ')}}`,
      `}`,
    ].join('\n');
  });
  const header = [
    `% UNHRDB export: ${provenance.completeness.toUpperCase()} — ${provenance.exportedResultCount} of ${provenance.totalMatchingResults} matching paragraphs`,
    `% Search: ${provenance.searchUrl}`,
    `% Generated: ${provenance.generatedAt}`,
    `% Database build: ${provenance.database.staticBuild || provenance.database.apiVersion || 'unknown'}`,
  ].join('\n');
  const blob = new Blob([header + '\n\n' + entries.join('\n\n') + '\n'], { type: 'application/x-bibtex' });
  downloadBlob(blob, `UNHRD-${timestampSlug()}.bib`);
}

// SheetJS is large (~600 KB) — load on demand, only when user asks for XLSX.
let sheetJsPromise = null;
// v19.50.2 (audit H7): Subresource Integrity for CDN-hosted scripts.
// Without `integrity=` a CDN compromise (or DNS hijack) could silently
// inject arbitrary JS into the SPA. The hash pins this exact build of
// SheetJS xlsx-0.20.3; bumping the version means recomputing it via:
//   curl -sf <url> | openssl dgst -sha384 -binary | openssl base64 -A
const SHEETJS_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
const SHEETJS_SRI = 'sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT';
function loadSheetJS() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (sheetJsPromise) return sheetJsPromise;
  sheetJsPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SHEETJS_URL;
    s.integrity = SHEETJS_SRI;
    s.crossOrigin = 'anonymous';
    s.onload = () => resolve(window.XLSX);
    s.onerror = () => reject(new Error('SheetJS failed to load (or SRI mismatch)'));
    document.head.appendChild(s);
  });
  return sheetJsPromise;
}

async function exportXlsx(rows, provenance) {
  const XLSX = await loadSheetJS();
  // Refreshed Info sheet — UNHRD branding, human-readable
  // export timestamp, citation suggestion, and the same query/scope/
  // filter snapshot used to produce the Results sheet.
  const exportedHuman = new Date().toLocaleString('en-GB', {
    year: 'numeric', month: 'short', day: '2-digit',
    hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  });
  const meta = [
    ['UNHRD — UN Human Rights Database'],
    ['Paragraph-level export of UN Treaty Body General Comments + jurisprudence + Special Procedures.'],
    [],
    ['Exported',          exportedHuman],
    ['Completeness',      provenance.completeness.toUpperCase()],
    ['Exported results',  provenance.exportedResultCount],
    ['Matching results',  provenance.totalMatchingResults],
    ['Source URL',        'https://lszoszk.github.io/generalcomments/'],
    ['Reproducible search URL', provenance.searchUrl],
    ['Static data build', provenance.database.staticBuild || '(unknown)'],
    ['Static data built', provenance.database.staticBuiltAt || '(unknown)'],
    ['API version',       provenance.database.apiVersion || '(local search)'],
    ['Dataset licence',   'CC BY-NC-SA 4.0 — https://creativecommons.org/licenses/by-nc-sa/4.0/'],
    ['Software licence',  'AGPL-3.0 — https://www.gnu.org/licenses/agpl-3.0.txt'],
    [],
    ['Query',             state.query || '(none)'],
    ['Scope',             state.scope],
    ['Year range',        `${state.filters.yearMin}–${state.filters.yearMax}`],
    ['Committees',        [...state.filters.committees].join(', ') || '(any)'],
    ['Concerned groups',  `${[...state.filters.labels].join(', ') || '(any)'}  [mode: ${state.filters.labelsMode.toUpperCase()}]`],
    ['Footnote search',   state.searchInFootnotes ? 'on' : 'off'],
    ['Preamble search',   state.searchInPreamble  ? 'on' : 'off'],
    ['Total results',     rows.length],
    [],
    ['Suggested citation:'],
    ['Szoszkiewicz, Ł., & Kowalska, Z. (2026). UNHRD — UN Human Rights Database. Zenodo. https://doi.org/10.5281/zenodo.10495719'],
    ['When citing individual paragraphs use the original UN document signature (e.g. CRC/C/GC/25 ¶12), not this database.'],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(meta), 'Info');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Results');
  XLSX.writeFile(wb, `UNHRD-${timestampSlug()}.xlsx`);
}

async function runExport(format, button) {
  const originalHint = button?.querySelector('.export-hint')?.textContent || '';
  if (button) {
    button.disabled = true;
    button.classList.add('is-busy');
    button.setAttribute('aria-busy', 'true');
  }
  try {
    const complete = await collectCompleteExportResults(button);
    const rows = buildExportRows(complete.results);
    if (!rows.length) {
      alert('No results to export. Refine your search and try again.');
      return;
    }
    const provenance = buildExportProvenance(rows.length, complete.expectedTotal, complete.source);
    if (provenance.completeness !== 'complete') {
      throw new Error('Completeness verification failed. No partial file was created.');
    }
    if (format === 'csv') exportCsv(rows, provenance);
    else if (format === 'json') exportJson(rows, provenance);
    else if (format === 'bibtex') exportBibtex(rows, provenance);
    else if (format === 'xlsx') await exportXlsx(rows, provenance);
  } catch (e) {
    console.error('Export failed:', e);
    alert(`Export failed: ${e.message}`);
  } finally {
    if (button) {
      button.disabled = false;
      button.classList.remove('is-busy');
      button.removeAttribute('aria-busy');
      const hint = button.querySelector('.export-hint');
      if (hint) hint.textContent = originalHint;
    }
    $('#export-menu').open = false;
  }
}

// Replace the banner body with the actual mandate breakdown computed from documents.
// Strips out the mandate prefix so 'SR Freedom of Expression' reads as 'Freedom of Expression'.
// Paint+show on jur/sp, hide otherwise. Single source of truth
// for the preview banner — called from both the scope-tab click handler
// and the URL-state restore path so a deep-link `?scope=jur` opens with
// the banner visible.
function syncScopeBanner() {
  const banner = $('#scope-banner');
  if (!banner) return;
  if (state.scope === 'jur') {
    paintScopeBanner(state.scope);
    banner.hidden = false;
  } else if (state.scope === 'rec') {
    paintRecScopeBanner();
    banner.hidden = false;
  } else {
    banner.hidden = true;
  }
}

function paintScopeBanner() {
  const docs = state.jur.manifest?.counts?.documents || 0;
  const paras = state.jur.manifest?.counts?.paragraphs || 0;
  const treatyLabel = jurTreatyLabel();
  const banner = $('#scope-banner');
  banner.innerHTML = `
    <button class="banner-dismiss" id="banner-dismiss" aria-label="Dismiss">×</button>
    <span class="folio">JURISPRUDENCE</span>Individual-complaint decisions — ${escape(treatyLabel)}: <strong>${docs} cases</strong>, <strong>${paras.toLocaleString()} paragraphs</strong>. Coverage is about <strong>98%</strong> of the OHCHR JURIS catalogue; a small remainder (non-English-only or image-only scans) is not yet indexed — see the About page for the coverage audit.
  `;
  $('#banner-dismiss').addEventListener('click', () => { banner.hidden = true; });
}

function bindYearSlider() {
  const lo = $('#year-min'), hi = $('#year-max');
  const onInput = (which) => {
    let loV = +lo.value, hiV = +hi.value;
    if (loV > hiV) {
      // Don't let the moving handle cross the other one — clamp instead.
      if (which === 'lo') { loV = hiV; lo.value = loV; }
      else                 { hiV = loV; hi.value = hiV; }
    }
    state.filters.yearMin = loV;
    state.filters.yearMax = hiV;
    paintYearFill();
  };
  lo.addEventListener('input', () => onInput('lo'));
  hi.addEventListener('input', () => onInput('hi'));
  // Only run search when the user releases — keeps drag smooth.
  lo.addEventListener('change', () => { runSearch(); paintYearHistogram(); });
  hi.addEventListener('change', () => { runSearch(); paintYearHistogram(); });
}

function paintYearFill() {
  const { min, max } = state.facets.years;
  const span = max - min || 1;
  const left  = ((state.filters.yearMin - min) / span) * 100;
  const right = ((state.filters.yearMax - min) / span) * 100;
  const fill = $('#year-fill');
  fill.style.left = `${left}%`;
  fill.style.width = `${right - left}%`;
  $('#year-lo').textContent = state.filters.yearMin;
  $('#year-hi').textContent = state.filters.yearMax;
  $('#year-display').textContent = `${state.filters.yearMin} – ${state.filters.yearMax}`;
  // v19.6 (A2): keep aria-valuenow / aria-valuetext in sync with the
  // visual values. Some screen readers cache the initial values and
  // never re-poll, so the explicit attribute write is meaningful.
  const lo = $('#year-min'), hi = $('#year-max');
  if (lo) syncYearSliderAria(lo, min, max, state.filters.yearMin);
  if (hi) syncYearSliderAria(hi, min, max, state.filters.yearMax);
}

// ─────────── Query parsing (boolean) ───────────
//
// Recursive-descent parser for the query language:
//
//   query     := orExpr
//   orExpr    := andExpr ( ('OR' | '|') andExpr )*
//   andExpr   := notExpr ( ('AND' | '&') notExpr )*    ← also implicit AND on whitespace
//   notExpr   := ('NOT' | '-' | '!') term | term
//   term      := '(' orExpr ')' | '"' phrase '"' | bareWord
//
// `bareWord` may end in a single `*` for prefix-matching (FlexSearch handles
// the index lookup; smartSnippet/_findBestCluster mirror the semantics).
//
// Output is an AST consumed by evaluateQuery() — leaf form
//   { kind: 'phrase'|'word', value, prefix?: true }
// internal form
//   { kind: 'and'|'or', items: [...] } | { kind: 'not', item: ... }
//
// Backwards-compat: a query with no operators behaves exactly as before
// (phrases AND'd with bare words, OR groups when "or" appears between terms).
function parseQuery(raw) {
  if (!raw || !raw.trim()) return null;
  const tokens = _tokenizeQuery(raw);
  if (!tokens.length) return null;
  const ctx = { tokens, pos: 0 };
  const ast = _parseOr(ctx);
  return ast;
}

function queryAstCanUseIndex(ast) {
  if (!ast) return false;
  if (ast.kind === 'word' || ast.kind === 'phrase') return true;
  if (ast.kind === 'not') return false;
  if (ast.kind === 'or') return ast.items.length > 0 && ast.items.every(queryAstCanUseIndex);
  if (ast.kind === 'and') {
    const positives = ast.items.filter(item => item?.kind !== 'not');
    const negatives = ast.items.filter(item => item?.kind === 'not');
    return positives.length > 0
      && positives.every(queryAstCanUseIndex)
      && negatives.every(item => queryAstCanUseIndex(item.item));
  }
  return false;
}

// Keep malformed or unbounded expressions away from both search backends.
// FTS5 cannot execute a negative-only MATCH expression; a manual complement
// would scan the full corpus just to answer the first results page.
function querySyntaxIssue(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;

  let quoted = false;
  let depth = 0;
  for (const char of value) {
    if (char === '"') quoted = !quoted;
    if (quoted) continue;
    if (char === '(') depth++;
    if (char === ')' && --depth < 0) {
      return { title: 'Check the parentheses', body: 'There is a closing parenthesis without a matching opening parenthesis.' };
    }
  }
  if (quoted) {
    return { title: 'Close the quoted phrase', body: 'Add the closing quotation mark before searching.' };
  }
  if (depth !== 0) {
    return { title: 'Check the parentheses', body: 'Add the missing closing parenthesis before searching.' };
  }

  const tokens = _tokenizeQuery(value);
  const binary = token => token?.t === 'AND' || token?.t === 'OR';
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const previous = tokens[i - 1];
    const next = tokens[i + 1];
    if (binary(token) && (!previous || !next || binary(previous) || previous.t === 'NOT' || previous.t === '(' || binary(next) || next.t === ')')) {
      return { title: 'Complete the logical expression', body: 'Add a search term on both sides of AND or OR.' };
    }
    if (token.t === 'NOT' && (!next || binary(next) || next.t === ')')) {
      return { title: 'Complete the exclusion', body: 'Add the term or group that should be excluded after NOT.' };
    }
  }

  const ast = parseQuery(value);
  if (!queryAstCanUseIndex(ast)) {
    return {
      title: 'Start with a positive search term',
      body: 'NOT must narrow a positive query, for example “privacy NOT surveillance”. Negative-only searches are disabled because they would scan the entire corpus and slow the service for everyone.',
    };
  }
  return null;
}

function _tokenizeQuery(raw) {
  // Yield a flat list of: ('AND'|'OR'|'NOT'|'('|')'|{phrase}|{word, prefix?})
  const out = [];
  let i = 0;
  const s = raw;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(') { out.push({ t: '(' }); i++; continue; }
    if (c === ')') { out.push({ t: ')' }); i++; continue; }
    if (c === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== '"') j++;
      // v19.46: fold diacritics so quoted phrases match unaccented input
      // against the (also folded) index + body haystack.
      const phrase = foldDiacritics(s.slice(i + 1, j).trim().toLowerCase());
      if (phrase) out.push({ t: 'phrase', value: phrase });
      i = j + 1;
      continue;
    }
    if (c === '-' || c === '!') {
      // Unary NOT prefix when followed by a term, not a stray operator
      const next = s[i + 1];
      if (next && next !== ' ' && next !== ')' && next !== '-' && next !== '!') {
        out.push({ t: 'NOT' });
        i++;
        continue;
      }
    }
    // Bare word — consume up to whitespace / paren
    let j = i;
    while (j < s.length && !/[\s()]/.test(s[j])) j++;
    const word = s.slice(i, j);
    const lower = word.toLowerCase();
    // OR and NOT are operators only in capitals: in a sentence ("she was
    // not told") a lowercase "not" is a word and must not exclude the next
    // one. "and" in any case stays AND, which is what a space means anyway.
    if (lower === 'and' || lower === '&') {
      out.push({ t: 'AND' });
    } else if (word === 'OR' || lower === '|') {
      out.push({ t: 'OR' });
    } else if (word === 'NOT') {
      out.push({ t: 'NOT' });
    } else if (lower) {
      const prefix = lower.endsWith('*') && lower.length > 1;
      // v19.46: fold diacritics — same rationale as phrase tokens above.
      const folded = foldDiacritics(prefix ? lower.slice(0, -1) : lower);
      out.push({ t: 'word', value: folded, prefix });
    }
    i = j;
  }
  return out;
}

function _peek(ctx) { return ctx.tokens[ctx.pos]; }
function _eat(ctx)  { return ctx.tokens[ctx.pos++]; }

function _parseOr(ctx) {
  const items = [_parseAnd(ctx)];
  while (_peek(ctx)?.t === 'OR') { _eat(ctx); items.push(_parseAnd(ctx)); }
  return items.length === 1 ? items[0] : { kind: 'or', items };
}
function _parseAnd(ctx) {
  const items = [_parseNot(ctx)];
  while (_peek(ctx) && _peek(ctx).t !== 'OR' && _peek(ctx).t !== ')') {
    if (_peek(ctx).t === 'AND') _eat(ctx);            // explicit AND
    items.push(_parseNot(ctx));                       // or implicit AND
  }
  // Drop nulls that would crash evaluation (defensive — happens on stray tokens)
  const cleaned = items.filter(Boolean);
  return cleaned.length === 1 ? cleaned[0] : { kind: 'and', items: cleaned };
}
function _parseNot(ctx) {
  if (_peek(ctx)?.t === 'NOT') { _eat(ctx); return { kind: 'not', item: _parseTerm(ctx) }; }
  return _parseTerm(ctx);
}
function _parseTerm(ctx) {
  const tok = _eat(ctx);
  if (!tok) return null;
  if (tok.t === '(') {
    const inner = _parseOr(ctx);
    if (_peek(ctx)?.t === ')') _eat(ctx);
    return inner;
  }
  if (tok.t === 'phrase') return { kind: 'phrase', value: tok.value };
  if (tok.t === 'word')   return { kind: 'word', value: tok.value, prefix: !!tok.prefix };
  // Stray operator at term position — treat as no-op
  return null;
}

// Walk the AST and collect every leaf (used for highlighting + KWIC).
// Skips the children of NOT nodes — those terms must NOT be highlighted.
function leafTermsForHighlight(ast) {
  const out = [];
  const walk = (n, inNot) => {
    if (!n) return;
    if (n.kind === 'word' || n.kind === 'phrase') {
      if (!inNot) out.push(n);
    } else if (n.kind === 'not') {
      walk(n.item, true);
    } else if (n.kind === 'and' || n.kind === 'or') {
      for (const c of n.items) walk(c, inNot);
    }
  };
  walk(ast, false);
  return out;
}

// ─────────── FlexSearch index ───────────
// Strategy:
//   * Free-text terms are narrowed through a prefix-capable FlexSearch index
//     (CDN-loaded, ~28 KB), then verified as exact Unicode word forms.
//     Inflections are opt-in: `child*` matches child, children and childhood.
//   * Quoted phrases stay strict — substring scan over candidate paragraphs.
//   * The whole index is serialised to IndexedDB keyed by manifest sha so
//     subsequent visits skip the rebuild (~3 s → ~50 ms).

const IDB_NAME = 'gr-cache';
const IDB_STORE = 'flex-index';

let flexSearchPromise = null;
// v19.50.2 (audit H7): SRI for the FlexSearch CDN script. See SHEETJS_SRI
// above for the rationale and recompute steps.
const FLEXSEARCH_URL = 'https://cdn.jsdelivr.net/npm/flexsearch@0.7.43/dist/flexsearch.bundle.min.js';
const FLEXSEARCH_SRI = 'sha384-omGpH0ys9SL6Z7v/u6TzV7YS77iCT53Bjl2W1MCkg58+e3huwjWJgHrpOkumVj1c';
function loadFlexSearch() {
  if (window.FlexSearch) return Promise.resolve(window.FlexSearch);
  if (flexSearchPromise) return flexSearchPromise;
  flexSearchPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = FLEXSEARCH_URL;
    s.integrity = FLEXSEARCH_SRI;
    s.crossOrigin = 'anonymous';
    s.onload = () => resolve(window.FlexSearch);
    s.onerror = () => reject(new Error('FlexSearch failed to load (or SRI mismatch)'));
    document.head.appendChild(s);
  });
  return flexSearchPromise;
}

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(key) {
  try {
    const db = await idbOpen();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch { return null; }
}
async function idbPut(key, value) {
  try {
    const db = await idbOpen();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* swallow — cache is best-effort */ }
}

async function ensureSearchIndex() {
  const FlexSearch = await loadFlexSearch();
  const sha = state.manifest?.files?.['corpus.json']?.sha;
  // v19.46: bump the cache key namespace so any pre-folding index cached
  // from an older session gets discarded — otherwise the import path
  // restores tokens with their original accents and the new query path
  // (folded) would miss them. Bump again whenever the fold logic
  // changes shape.
  const cacheKey = `idx-fold1-${sha}`;

  state.searchIndex = new FlexSearch.Document({
    // Index `text` (marker-stripped body) AND `fnText` (concatenated
    // footnote bodies). FlexSearch uses BM25-ish scoring; default field
    // weights are equal which matches the user's desired UX (footnote hits
    // should surface, but the renderer downranks them visually with the
    // "match in citation" pill rather than via index weighting).
    document: { id: 'id', index: ['text', 'fnText'] },
    tokenize: 'forward',
    charset: 'latin:simple',
    cache: 100,
  });

  // Try to restore from IndexedDB. v19.8: tests that seed synthetic
  // footnotes via the corpus.json fetch interceptor set
  // `__unhrdbDisableIdxCache` so the cached (pre-seed) index isn't reused.
  // Production paths leave this flag false → caching behaves as before.
  const skipCache = typeof window !== 'undefined' && window.__unhrdbDisableIdxCache === true;
  const cached = !skipCache && sha ? await idbGet(cacheKey) : null;
  if (cached && Array.isArray(cached) && cached.length) {
    try {
      for (const [key, value] of cached) state.searchIndex.import(key, value);
      return;
    } catch (e) {
      console.warn('Index restore failed, rebuilding…', e);
    }
  }

  // Build fresh — feed marker-stripped text to the index so [[fn:N]] tokens
  // never become search hits (only the surrounding prose does).
  // v19.46: fold diacritics during indexing so accented and unaccented
  // queries both hit the same tokens. The original p.text is preserved
  // for display/snippets — only the FlexSearch view is folded.
  const t0 = performance.now();
  for (const p of state.paragraphs) {
    const fnText = (p.footnotes && p.footnotes.length)
      ? p.footnotes.map(f => f.text || '').join(' ')
      : '';
    state.searchIndex.add({
      id: p.id,
      text: foldDiacritics(stripFnMarkers(p.text)),
      fnText: foldDiacritics(fnText),
    });
  }
  console.info(`FlexSearch built in ${(performance.now() - t0).toFixed(0)} ms`);

  // Serialise to IDB after a brief idle (don't block first paint).
  if (sha && !skipCache) {
    setTimeout(async () => {
      try {
        const dump = await dumpIndex();
        if (dump.length) await idbPut(cacheKey, dump);
      } catch (e) { console.warn('Index dump failed:', e); }
    }, 1500);
  }
}

// FlexSearch's export fires its callback per index part — sync or async depending
// on the build. Settle 200 ms after the last call.
function dumpIndex() {
  return new Promise((resolve) => {
    const dump = [];
    let timer = setTimeout(() => resolve(dump), 200);
    state.searchIndex.export((key, value) => {
      dump.push([key, value]);
      clearTimeout(timer);
      timer = setTimeout(() => resolve(dump), 200);
    });
  });
}

// v19.58: linear-scan search for liteMode (no FlexSearch index — see
// isLiteSearchDevice / ensureCorpusReady). `query` is one bare term,
// possibly *-suffixed. Substring match on the diacritic-folded,
// marker-stripped paragraph text. Bare terms use exact Unicode token
// boundaries; only an explicit trailing `*` enables prefix matching.
// The folded text is memoised per paragraph on first use. The
// downstream BM25 re-rank still runs over the matched set, so result
// ORDERING is unchanged — only the matching step is simpler.
function liteSearchIds(query) {
  if (!query) return null;
  const raw = String(query);
  const prefix = /\*+$/.test(raw);
  const term = foldDiacritics(raw.replace(/\*+$/, '').toLowerCase());
  if (!term) return null;
  const inFn = state.searchInFootnotes !== false;
  const ids = new Set();
  for (const p of state.paragraphs) {
    cacheParagraphSearchText(p);
    if (textHasLexicalTerm(p._lcText, term, prefix)
        || (inFn && p._lcFn && textHasLexicalTerm(p._lcFn, term, prefix))) {
      ids.add(p.id);
    }
  }
  return ids;
}

function cacheParagraphSearchText(p) {
  if (p._lcText !== undefined) return;
  p._lcText = foldDiacritics(stripFnMarkers(p.text || '').toLowerCase());
  p._lcFn = (p.footnotes && p.footnotes.length)
    ? foldDiacritics(p.footnotes.map(f => f.text || '').join(' ').toLowerCase())
    : '';
}

// Run one FlexSearch term and return matching paragraph ids.
// Boolean query semantics are composed below so OR always means a true union.
// When state.searchInFootnotes is false, restrict the index to the
// `text` field so footnote text never matches. Default behaviour is to
// query both fields (text + fnText) for citation-aware coverage.
function flexSearchIds(query) {
  if (state.liteMode) return liteSearchIds(query);
  if (!state.searchIndex || !query) return null;
  const opts = { limit: 5000, suggest: false };
  if (state.searchInFootnotes === false) opts.field = ['text'];
  const hits = state.searchIndex.search(query, opts);
  const ids = new Set();
  for (const field of hits) for (const id of field.result) ids.add(id);
  // ES mode: Spanish paragraphs answer from the Spanish index; the English
  // hits stay as candidates and runSearch checks every one against the text
  // it will show (viewPara), so an English word cannot match a Spanish text.
  if (state.lang === 'es' && state.searchIndexEs) {
    for (const field of state.searchIndexEs.search(query, opts)) for (const id of field.result) ids.add(id);
  }
  return ids;
}

// Words too common to use as a phrase narrowing constraint. They appear in
// most paragraphs, so searching for them just saturates the FlexSearch limit
// and then truncation drops legitimate phrase matches from the AND-intersection.
const PHRASE_NARROW_STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'yet',
  'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with', 'from', 'as', 'into',
  'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'has', 'have', 'had', 'do', 'does', 'did',
  'this', 'that', 'these', 'those', 'such',
  'it', 'its', 'their', 'his', 'her', 'they', 'them', 'we', 'us',
  'no', 'not', 'any', 'all',
]);

// ─────────── AST → candidate id evaluation ───────────
// Walks the parsed AST and returns a Set of paragraph ids (or null = unbounded).
// Phrases and prefix wildcards delegate to FlexSearch where possible; phrases
// are re-verified later as substrings (FlexSearch tokenises by word).
function evaluateAstToIds(ast) {
  if (!ast) return null;
  if (ast.kind === 'word') {
    if (ast.prefix) {
      // Prefix wildcard — scan cached folded text for token starts that match.
      return flexSearchPrefixIds(ast.value);
    }
    return flexSearchIds(ast.value);
  }
  if (ast.kind === 'phrase') {
    // Treat each non-stop word as an AND constraint; the substring re-check
    // in runSearch's body filter eliminates word-order false positives.
    //
    // Two narrowing pitfalls we explicitly avoid:
    //
    //   1. STOPWORDS — words like "and", "of", "the" appear in nearly every
    //      paragraph. Searching for them returns the FlexSearch limit (5000)
    //      truncated arbitrarily, so the AND-intersection drops paragraphs
    //      that genuinely contain the phrase. Symptom: `"will and preferences"`
    //      returns 0 matches even though `will and preferences` (no quotes)
    //      finds them. We skip these from index narrowing entirely; the
    //      paragraph-body substring check still enforces the exact phrase.
    //
    //   2. CAP-SATURATED RESULTS — even non-stopwords (e.g. "rights") can
    //      saturate the limit in larger corpora (jurisprudence + SP after
    //      lazy-load). When a word's hits reach the limit we treat it as
    //      "doesn't help narrow" rather than letting truncation eat
    //      legitimate matches.
    const FLEX_LIMIT_WAS = 5000;
    const words = ast.value.split(/\s+/)
      .filter(w => w.length >= 2 && !PHRASE_NARROW_STOPWORDS.has(w));
    let ids = null;
    for (const w of words) {
      const wIds = flexSearchIds(w);
      if (!wIds || wIds.size === 0) continue;
      if (wIds.size >= FLEX_LIMIT_WAS) continue;          // truncated → skip
      ids = ids ? new Set([...ids].filter(id => wIds.has(id))) : wIds;
    }
    return ids;       // null = unconstrained — paragraphMatchesAst still verifies
  }
  if (ast.kind === 'and') {
    let ids = null;
    for (const child of ast.items) {
      // NOT children don't narrow at index time — handled in body filter.
      if (child?.kind === 'not') continue;
      const childIds = evaluateAstToIds(child);
      if (childIds == null) continue;
      ids = ids ? new Set([...ids].filter(id => childIds.has(id))) : childIds;
    }
    return ids;
  }
  if (ast.kind === 'or') {
    const all = new Set();
    for (const child of ast.items) {
      const childIds = evaluateAstToIds(child);
      if (childIds == null) return null;          // unbounded OR can't narrow
      for (const id of childIds) all.add(id);
    }
    return all;
  }
  if (ast.kind === 'not') {
    return null;                                  // NOT alone is unbounded
  }
  return null;
}

// Final per-paragraph match check against the AST. Word leaves use exact
// Unicode token boundaries; the FlexSearch index does the cheap up-front
// narrowing, but the body filter is what actually verifies a result. The
// strict check is required for correctness inside NOT subtrees: an
// optimistic "accept all word leaves" makes NOT(word) always false, which
// silently breaks queries like `A AND B NOT (C)` even when matches exist.
function paragraphMatchesAst(text, ast) {
  if (!ast) return true;
  if (ast.kind === 'word') {
    return textHasLexicalTerm(text, ast.value, ast.prefix);
  }
  if (ast.kind === 'phrase') {
    return text.includes(ast.value);
  }
  if (ast.kind === 'and') {
    return ast.items.every(c => paragraphMatchesAst(text, c));
  }
  if (ast.kind === 'or') {
    return ast.items.some(c => paragraphMatchesAst(text, c));
  }
  if (ast.kind === 'not') {
    return !paragraphMatchesAst(text, ast.item);
  }
  return true;
}

function escapeRegex(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// JavaScript's `\b` and `\w` are ASCII-centric, which breaks token boundaries
// around names and legal terms containing diacritics. Search operates on folded
// text but may still contain non-Latin scripts, so use Unicode letter/number
// classes explicitly. A prefix wildcard changes only the token suffix.
const _lexicalRegexCache = new Map();
function lexicalTermRegex(value, prefix = false, global = false) {
  const key = `${global ? 'g' : 's'}|${prefix ? 'p' : 'w'}|${value}`;
  const cached = _lexicalRegexCache.get(key);
  if (cached) return cached;
  const tokenChar = '[\\p{L}\\p{N}_]';
  const suffix = prefix ? `${tokenChar}*` : '';
  const matcher = new RegExp(
    `(?:^|[^\\p{L}\\p{N}_])${escapeRegex(value)}${suffix}(?=$|[^\\p{L}\\p{N}_])`,
    global ? 'giu' : 'iu'
  );
  // Queries can be restored from arbitrary URLs, so keep the cache bounded.
  if (_lexicalRegexCache.size >= 256) _lexicalRegexCache.clear();
  _lexicalRegexCache.set(key, matcher);
  return matcher;
}

function textHasLexicalTerm(text, value, prefix = false) {
  if (!value) return false;
  return lexicalTermRegex(value, prefix).test(String(text || ''));
}

function countLexicalOccurrences(text, value, prefix = false) {
  if (!value) return 0;
  const matcher = lexicalTermRegex(value, prefix, true);
  matcher.lastIndex = 0;
  const count = (String(text || '').match(matcher) || []).length;
  matcher.lastIndex = 0;
  return count;
}

// v19.46: diacritic-insensitive search helpers.
// After the JUR Cat-T cleanup normalised "Sanjudn" → "Sanjuán",
// "Velasquez Rodriguez" → "Velásquez Rodríguez", "Pilar Gaitan" → "Pilar
// Gaitán" etc., a regression appeared: querying for the unaccented form
// returned 0 results because the FlexSearch index was built from the
// (now-accented) corpus and the query was passed through unchanged.
// Researchers typing without accents — i.e. essentially everyone using
// an English keyboard — got nothing back.
//
// Fix is two-sided:
//   1. Fold both the index input AND the query through `foldDiacritics`,
//      so they meet in unaccented space (ASCII fallback for Latin).
//   2. For visual highlighting (where we still want to show the original
//      accented text), build accent-tolerant regexes via
//      `accentInsensitivePattern`, which replaces each ASCII letter with
//      a character class covering its common accented variants.
//
// The fold is conservative: only Latin-script combining marks. Cyrillic,
// Arabic, CJK pass through untouched.
function foldDiacritics(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Per-letter accent class. Covers Latin Extended-A/B + the common
// Spanish/French/German/Polish/Czech accents that appear in our JUR
// corpus (Spanish-speaking author/state names, French Senegal cases,
// Hungarian compensation cases, etc.). Lower- and upper-case both map
// to a class that matches both cases — `flags='i'` on the regex makes
// case-folding redundant but harmless.
const ACCENT_FOLD_CLASS = {
  a: '[aàáâãäåāăąǎǟǡǻȁȃȧḁạảấầẩẫậắằẳẵặ]',
  c: '[cćĉċčçḉ]',
  d: '[dďđḋḍḏḑḓ]',
  e: '[eèéêëēĕėęěȅȇȩḕḗḙḛḝẹẻẽếềểễệ]',
  g: '[gĝğġģǧǵḡ]',
  h: '[hĥħḣḥḧḩ]',
  i: '[iìíîïĩīĭįıǐȉȋḭḯỉị]',
  j: '[jĵǰ]',
  k: '[kķǩḱḳḵ]',
  l: '[lĺļľŀłḷḹḻḽ]',
  m: '[mḿṁṃ]',
  n: '[nñńņňǹṅṇṉṋ]',
  o: '[oòóôõöøōŏőǒȍȏȯọỏốồổỗộớờởỡợ]',
  p: '[pṕṗ]',
  r: '[rŕŗřȑȓṙṛṝṟ]',
  s: '[sśŝşšșṡṣṥṧṩ]',
  t: '[tţťțṫṭṯṱ]',
  u: '[uùúûüũūŭůűųǔȕȗụủứừửữựṳṵṷ]',
  v: '[vṽṿ]',
  w: '[wŵẁẃẅẇẉ]',
  x: '[xẋẍ]',
  y: '[yýÿŷȳỳỵỹỷ]',
  z: '[zźżžẑẓẕ]',
};

// Build an accent-tolerant regex source for a literal term. Each ASCII
// letter expands into its accent class so e.g. "Sanjuan" matches both
// "Sanjuan" AND "Sanjuán" in the original (un-folded) text used by the
// snippet/highlight renderer.
function accentInsensitivePattern(term) {
  const escaped = escapeRegex(term);
  return escaped.replace(/[A-Za-z]/g, ch => ACCENT_FOLD_CLASS[ch.toLowerCase()] || ch);
}


// Prefix-wildcard helper: take every paragraph whose tokenized text contains
// a word starting with `prefix`. Implemented as a substring scan on top of a
// pre-tokenized lower text — simpler than reaching into FlexSearch internals.
function flexSearchPrefixIds(prefix) {
  if (!prefix || prefix.length < 1) return new Set();
  // v19.46: prefix is already folded by _tokenizeQuery; match against the
  // folded paragraph text so accented words also satisfy a plain-ASCII
  // prefix (e.g. `Sanjua*` finds `Sanjuán`).
  const inFn = state.searchInFootnotes !== false;
  const ids = new Set();
  for (const p of state.paragraphs) {
    cacheParagraphSearchText(p);
    if (textHasLexicalTerm(p._lcText, prefix, true)
        || (inFn && p._lcFn && textHasLexicalTerm(p._lcFn, prefix, true))) ids.add(p.id);
  }
  return ids;
}

// ─────────── Lazy jurisprudence loader ───────────
const JUR_OFFLINE_KEY = 'unhrdb_jur_offline_ok';
function jurOfflineConsent() {
  try { return localStorage.getItem(JUR_OFFLINE_KEY) === '1'; } catch { return false; }
}

// Offline jurisprudence search means fetching every shard (~180 MB). When the
// visitor expected the server and it merely failed to answer, ask before
// spending that much of their connection — and offer to try the server again.
function paintJurOfflineChoice() {
  const files = state.jur.manifest?.files || {};
  const bytes = Object.entries(files).filter(([n]) => n.startsWith('shards/')).reduce((sum, [, f]) => sum + (f?.bytes || 0), 0);
  const mb = bytes ? `~${Math.round(bytes / 1048576)} MB` : 'about 180 MB';
  $('#results-title').textContent = 'The search server did not answer';
  $('#results-sub').textContent = 'Searching the decisions needs the server or an offline copy of every case.';
  const list = $('#result-list');
  if (!list) return;
  list.innerHTML = `<li class="result-empty jur-offline-choice">
      <p>Searching 4,000+ decisions offline means downloading ${mb} of case text into this browser (kept for later visits). Case pages in <a href="#documents">Documents</a> load one case at a time and work now.</p>
      <div class="jur-offline-actions">
        <button type="button" class="btn" id="jur-retry-api">Retry the server</button>
        <button type="button" class="btn btn-ghost" id="jur-load-offline">Download offline copy (${mb})</button>
      </div>
    </li>`;
  $('#jur-retry-api')?.addEventListener('click', async () => {
    state.apiOnline = null;
    await pingApi();
    runSearch();
  });
  $('#jur-load-offline')?.addEventListener('click', () => {
    try { localStorage.setItem(JUR_OFFLINE_KEY, '1'); } catch {}
    runSearch();
  });
  paintApiBadge(false);
}

async function ensureScopeLoaded(scope) {
  if (scope !== 'jur' && scope !== 'all') return;
  if (!state.jur.manifest || state.jur.loaded) return;
  if (apiEnabled() && state.apiOnline === false && !jurOfflineConsent()) {
    paintJurOfflineChoice();
    return 'pending-consent';
  }
  if (!state.jur.loading) {
    state.jur.loading = loadJurCorpus().finally(() => { state.jur.loading = null; });
  }
  return state.jur.loading;
}

// Lazy corpus + FlexSearch index loader.
// Device-memory aware. Adds an `is-corpus-loading` body
// class while the heavy work is in flight so accidental taps don't
// queue handlers that compound the JSON.parse memory peak (the cause
// of mobile OOM crashes on click). Idempotent — second call returns
// the in-flight or completed promise.
async function ensureCorpusReady() {
  // Ready once the GC corpus is parsed (liteMode builds no index; otherwise
  // the FlexSearch index must exist too). Keyed on gcCorpusLoaded, NOT
  // paragraphs.length — the array may already hold JUR/SP paragraphs from a
  // local-fallback load while corpus.json is still unfetched.
  if (state.gcCorpusLoaded && (state.searchIndex || state.liteMode)) return;
  if (state._corpusLoadPromise) return state._corpusLoadPromise;

  state._corpusLoadPromise = (async () => {
    document.body.classList.add('is-corpus-loading');
    try {
      // Step 1: corpus.json fetch + parse.
      if (!state.gcCorpusLoaded) {
        paintCorpusLoadingState('fetch');
        const arr = await fetchJson(`${DATA_BASE}corpus.json`);
        // APPEND (not `state.paragraphs = arr`): a JUR/SP shard may have
        // populated the array first (API-offline search), and a wholesale
        // replace would wipe it. Skip a paragraph only if it's already
        // array-resident; an `_apiOnly` Map entry (from a GC API hit) is
        // Map-only, so it must not block the full body from the array.
        for (const p of arr) {
          const existing = state.paragraphById.get(p.id);
          if (!existing || existing._apiOnly) {
            state.paragraphs.push(p);
            state.paragraphById.set(p.id, p);
          }
        }
        state.gcCorpusLoaded = true;
        _flushDfCache();
        _avgDocLen = null;
      }
      // Step 2: FlexSearch index. IndexedDB cache hit → instant; cold
      // build → 3-5 s on desktop, 8-15 s on mobile. The latter is the
      // step that historically OOM'd on first run; we now do it after
      // paint so the browser has memory headroom.
      // v19.58: skip the FlexSearch index on memory-constrained
      // devices — building it for ~26k paragraphs is the step that
      // OOM-crashes iOS Safari. liteMode search uses a linear scan
      // (see liteSearchIds), so the index is never created.
      if (!state.searchIndex && !state.liteMode) {
        paintCorpusLoadingState('index');
        await ensureSearchIndex();
      }
      if (state.lang === 'es') await buildEsSearchIndex();
      paintCorpusLoadingState('ready');
      // v19.50.1 (audit Step 3.C / W3): re-paint the workspace if the
      // user landed directly on #workspace before the lazy corpus load
      // finished. Without this they saw the "(paragraph body will load
      // when you open this scope…)" placeholder forever, since
      // renderWorkspace was only called once at boot — bookmarks never
      // hydrated to full text and the workspace looked broken.
      if (state.view === 'workspace') renderWorkspace();
    } finally {
      document.body.classList.remove('is-corpus-loading');
    }
  })();
  return state._corpusLoadPromise;
}

// v19.60: lazy loader for the Special Procedures corpus.
// SP paragraphs were split out of corpus.json into sp-corpus.json
// (~40 MB) so the boot-time FlexSearch index stays GC-only and small.
// SP *search* runs through the API; the ONLY consumer of these
// paragraphs is the document reader, when the user opens an SP report
// and needs its full body. They are pushed into state.paragraphs /
// paragraphById for the reader + drawer to filter, but are NEVER added
// to the FlexSearch index. Coalesces concurrent calls; idempotent.
async function ensureSpCorpusReady() {
  if (state.spCorpusLoaded) return;
  if (state.spCorpusPromise) return state.spCorpusPromise;
  state.spCorpusPromise = (async () => {
    const arr = await fetchJson(`${DATA_BASE}sp-corpus.json`);
    for (const p of arr) {
      // Push unless already array-resident. An `_apiOnly` Map entry (from
      // an SP search hit) is NOT in the array, so it must not block the
      // full record — else the reader drops the searched paragraphs.
      const existing = state.paragraphById.get(p.id);
      if (!existing || existing._apiOnly) {
        state.paragraphs.push(p);
        state.paragraphById.set(p.id, p);
      }
    }
    state.spCorpusLoaded = true;
    // Scoring caches mix in the new paragraphs' doc-frequencies /
    // lengths; drop them so the next search recomputes (scope filters
    // keep GC-scope search unaffected either way).
    _flushDfCache();
    _avgDocLen = null;
  })().finally(() => { state.spCorpusPromise = null; });
  return state.spCorpusPromise;
}

// v19.64: lazy single-shard loader for Special Procedures. The reader
// opens an SP report and needs only that committee's paragraphs, so we
// fetch ONLY its shard (docs/sp/shards/sp_<Committee>.json, ~2-12 MB)
// instead of the whole SP corpus. SP paragraphs are pushed into
// state.paragraphs / paragraphById for the reader + drawer to filter,
// but — like the old monolithic loader — are NEVER added to FlexSearch
// (SP search runs through the API). Coalesces concurrent calls.
async function loadSpShard(shardName) {
  if (!shardName) return 0;
  const shardId = shardName.replace(/^shards\//, '').replace(/\.json$/, '');
  if (state.sp.loadedShards.has(shardId)) return 0;
  const inflight = state.sp.shardLoaders.get(shardId);
  if (inflight) return inflight;

  const promise = (async () => {
    // Version the URL by the manifest hash so a rebuilt shard is never
    // served from a browser or CDN cache that still holds the old bytes.
    if (state.sp && !state.sp.manifest) {
      try { state.sp.manifest = await fetchJson(`${SP_BASE}manifest.json`); } catch { state.sp.manifest = { files: {} }; }
    }
    const spSha = state.sp?.manifest?.files?.[`shards/${shardId}.json`]?.sha || '';
    const arr = await fetchJson(`${SP_BASE}shards/${shardId}.json${spSha ? `?v=${spSha}` : ''}`);
    for (const p of arr) {
      // Push unless already array-resident; an `_apiOnly` Map entry (from
      // an SP search hit) is Map-only and must not block the full record.
      const existing = state.paragraphById.get(p.id);
      if (!existing || existing._apiOnly) {
        state.paragraphs.push(p);
        state.paragraphById.set(p.id, p);
      }
    }
    state.sp.loadedShards.add(shardId);
    _flushDfCache();
    _avgDocLen = null;
    return arr.length;
  })().finally(() => { state.sp.shardLoaders.delete(shardId); });

  state.sp.shardLoaders.set(shardId, promise);
  return promise;
}

// Warmer first-visit messaging. The earlier copy was
// neutral ("Loading the paragraph corpus (~25 MB)"); on a slow link
// users assumed it was hung. New copy is reassuring + explains the
// one-time cost of the local index. Once cached in IndexedDB, the
// next visit shows nothing because cache hits are sub-100 ms.
function paintCorpusLoadingState(phase) {
  const count = document.getElementById('result-count');
  const sub   = document.getElementById('results-sub');
  const title = document.getElementById('results-title');
  if (!count || !sub) return;
  // Recommendations never touch the local index; its offline / result state
  // must not be overwritten by the background corpus build.
  if (state.scope === 'rec') return;
  // v19.50.1 (audit Step 3.C / A6): suppress the local-index loading
  // chrome when a search has already painted results (typically the
  // API path landed first). Without this guard, the late-arriving
  // FlexSearch build phase clobbered "1,844 ¶" with "— indexing"
  // even though the user has results on screen and doesn't care
  // that the local fallback index is still building behind them.
  if (state.results && state.results.length) return;
  if (phase === 'fetch') {
    count.textContent = '— loading';
    if (title) title.textContent = 'Setting up search…';
    sub.textContent = state.liteMode
      ? `Loading the paragraph corpus for on-device search. This is the lightweight mobile build — it skips the heavy in-browser index.`
      : `First visit: building the local search index so search runs entirely in your browser. Ready in a few seconds on a fast connection.`;
  } else if (phase === 'index') {
    count.textContent = '— indexing';
    if (title) title.textContent = 'Building search index…';
    sub.textContent = `Almost there — the index is cached for the rest of your visits, so this only happens once.`;
  } else if (phase === 'ready') {
    // runSearch repaints title/sub immediately after; nothing to do here.
  }
}

// Low-memory device fallback. Replaces the search
// shell with a clear, non-blame-y explanation that the local index
// is too large for this device, plus links to alternatives that work
// in low-memory contexts (the OHCHR site, the document reader which
// loads docs one-at-a-time, GitHub for power users).
function paintLowMemoryFallback() {
  const lede = document.getElementById('results-lede');
  const tools = document.getElementById('results-tools');
  const list = document.getElementById('result-list');
  if (tools) tools.style.display = 'none';
  if (list) list.style.display = 'none';
  if (!lede) return;
  lede.innerHTML = `
    <div class="folio garnet">SEARCH UNAVAILABLE ON THIS DEVICE</div>
    <h2 class="serif results-title" id="results-title" style="font-size:24px;">
      The local search index is too large for this device's memory.
    </h2>
    <p class="serif results-sub" id="results-sub" style="font-style:italic;">
      UNHRD runs a 7,077-paragraph FlexSearch index entirely in your browser.
      That requires ~150 MB of working memory; this device reports
      ${navigator.deviceMemory ?? '<2'} GB available, which isn't enough.
    </p>
    <ul class="serif" style="margin-top: 18px; line-height: 1.7;">
      <li><strong>Use a laptop or desktop</strong> — the same URL works there
          and the index loads in ~10 s.</li>
      <li><strong>Browse documents one-by-one</strong> — the
          <a class="about-link" href="#documents">Documents</a> reader
          loads each General Comment individually, no index needed.</li>
      <li><strong>Search via OHCHR</strong> — the official corpus is at
          <a class="about-link" href="https://tbinternet.ohchr.org/_layouts/15/treatybodyexternal/TBSearch.aspx?Lang=en"
             target="_blank" rel="noopener">tbinternet.ohchr.org</a>.</li>
    </ul>`;
}

// v19.48: shared paragraph-ingest path used by both the per-shard lazy
// loader and the bulk corpus loader. Idempotent — re-ingesting the same
// shard is a no-op because state.jur.loadedShards is checked upstream.
function _ingestJurShardData(shard) {
  const additions = [];
  let legacy = 0;
  for (const p of shard.paragraphs || []) {
    // v19.80: index superseded ids first — also for paragraphs skipped below.
    legacy += _registerLegacyParaIds(p);
    // Skip only when this paragraph is already resident in state.paragraphs
    // (a prior shard ingest). An `_apiOnly` entry lives in paragraphById
    // but NOT in the array, so it must NOT block the shard's full record
    // from reaching the reader — otherwise a searched-then-opened case is
    // deduped down to an empty body. Fall through to push + overwrite the
    // Map with the fuller shard record.
    const existing = state.paragraphById.get(p.id);
    if (existing && !existing._apiOnly) continue;
    const doc = state.documents.get(p.docId);
    const enriched = {
      ...p,
      type: 'jur',
      labels: p.labels || [],
      committee: doc?.committee || p.treaty || 'Jurisprudence',
      committees: doc?.committees || (p.treaty ? [p.treaty] : ['Jurisprudence']),
      year: doc?.year ?? p.year ?? null,
      n: p.n ?? p.paragraphId ?? p.idx,
    };
    state.paragraphs.push(enriched);
    state.paragraphById.set(enriched.id, enriched);
    additions.push(enriched);
  }
  // Add to FlexSearch if it's already built (boot path may not have built it yet).
  if (state.searchIndex && additions.length) {
    for (const p of additions) {
      const fnText = (p.footnotes && p.footnotes.length)
        ? p.footnotes.map(f => f.text || '').join(' ')
        : '';
      state.searchIndex.add({
        id: p.id,
        text: foldDiacritics(stripFnMarkers(p.text)),
        fnText: foldDiacritics(fnText),
      });
    }
  }
  // Saved workspace items under an id this shard supersedes move onto the
  // canonical id now, so the ★ / note marks show on the right paragraph.
  if (legacy && _wsMigrateParaIds() && state.view === 'workspace') renderWorkspace();
  return additions.length;
}

// v19.48: lazy single-shard loader. Used when a user opens a JUR doc
// in the Documents tab — we fetch ONLY the shard that doc lives in
// (~1-3 MB) instead of all 28 shards (~30 MB sequential). Coalesces
// duplicate concurrent calls via an in-flight Promise registry.
async function loadJurShard(shardName) {
  if (!shardName) return 0;
  const key = shardName.startsWith('shards/') ? shardName : `shards/${shardName}.json`;
  const shardId = key.replace('shards/', '').replace(/\.json$/, '');
  if (state.jur.loadedShards.has(shardId)) return 0;
  const inflight = state.jur.shardLoaders.get(shardId);
  if (inflight) return inflight;

  const promise = (async () => {
    const jurSha = state.jur?.manifest?.files?.[key]?.sha || '';
    const shard = await fetchJson(`${JUR_BASE}${key}${jurSha ? `?v=${jurSha}` : ''}`);
    const added = _ingestJurShardData(shard);
    state.jur.loadedShards.add(shardId);
    _flushDfCache();
    _avgDocLen = null;
    return added;
  })().finally(() => {
    state.jur.shardLoaders.delete(shardId);
  });

  state.jur.shardLoaders.set(shardId, promise);
  return promise;
}

// v19.48: full-corpus loader (used by JUR-scope search & "All scope").
// Skips shards already pulled in lazily, parallelises the rest.
async function loadJurCorpus() {
  const files = state.jur.manifest?.files || {};
  const shardNames = Object.keys(files)
    .filter(name => name.startsWith('shards/'))
    .sort();
  const remaining = shardNames.filter(n => {
    const id = n.replace('shards/', '').replace(/\.json$/, '');
    return !state.jur.loadedShards.has(id);
  });
  if (!remaining.length) {
    state.jur.loaded = true;
    paintScopeCounts();
    if (state.view === 'documents') paintDocumentsView();
    return;
  }
  const totalBytes = remaining.reduce((sum, name) => sum + (files[name]?.bytes || 0), 0);
  const mb = totalBytes ? ` (~${(totalBytes / 1024 / 1024).toFixed(0)} MB)` : '';
  $('#results-title').textContent = 'Loading local jurisprudence fallback…';
  $('#results-sub').textContent = `Fetching ${remaining.length} paragraph shards${mb}. API search is faster; local mode keeps the database usable offline.`;
  paintApiBadge(false);

  // v19.48: parallel fetch with a small concurrency bound. Sequential was
  // ~30 s on a typical connection; parallel-of-4 brings it under 8 s and
  // doesn't peg the browser memory peak.
  const CONCURRENCY = 4;
  let completed = 0;
  const queue = [...remaining];
  async function worker() {
    while (queue.length) {
      const name = queue.shift();
      if (!name) break;
      try {
        await loadJurShard(name);
      } catch (e) {
        console.warn(`[jur shard] ${name} failed:`, e);
      }
      completed++;
      $('#results-sub').textContent = `Loaded ${completed}/${remaining.length} jurisprudence shards${mb}.`;
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  state.jur.loaded = true;
  state.jur.error = null;
  paintScopeCounts();
  if (state.view === 'documents') paintDocumentsView();
}

// ─────────── Document-frequency cache (for BM25-lite IDF) ───────────
//
// IDF (inverse document frequency) for a term is log(N / (df + 1)) where
// N is the total paragraph count and df is the number of paragraphs
// containing the term. Computing df naïvely on every keystroke is O(N×|q|),
// so we memoize per term. Cache invalidates when scope changes (the term's
// df differs across GC-only / SP-only / All).
const _dfCache = new Map();   // key: `${scope}|${prefix?'p':'w'}|${value}` → df
function _docFreq(term, scope) {
  const key = `${scope}|${term.prefix ? 'p' : 'w'}|${term.value}`;
  if (_dfCache.has(key)) return _dfCache.get(key);
  let df = 0;
  for (const p of state.paragraphs) {
    if (!paragraphInScope(p, scope)) continue;
    // v19.46: term.value is folded; check against the folded paragraph
    // text so DF (and through it, BM25 IDF) treats accented and
    // unaccented variants as the same lexeme.
    const text = foldDiacritics(p.text.toLowerCase());
    if (textHasLexicalTerm(text, term.value, term.prefix)) df++;
  }
  _dfCache.set(key, df);
  return df;
}
// Stub flushed when corpus reloads (scope-keyed key auto-handles scope flips).
function _flushDfCache() { _dfCache.clear(); }

// BM25-lite parameters. Standard BM25 is k1·(occ·(k1+1))/(occ+k1·(1-b+b·|d|/avgdl))
// — we want the scoring to feel familiar, so we keep classic constants.
const BM25_K1 = 1.5;
const BM25_B  = 0.75;
let _avgDocLen = null;
function _avgDocLength(scope) {
  // Recompute lazily, scope-aware. Cheap (one pass over paragraphs).
  if (_avgDocLen && _avgDocLen.scope === scope) return _avgDocLen.value;
  let total = 0, n = 0;
  for (const p of state.paragraphs) {
    if (!paragraphInScope(p, scope)) continue;
    total += p.text.length;
    n++;
  }
  const value = n ? total / n : 1;
  _avgDocLen = { scope, value };
  return value;
}

function paragraphInScope(p, scope) {
  return scope === 'all' ? true : p.type === scope;
}

// ─────────── Search ───────────
// v18.1: hint shown while the user is still typing the first 1–3 chars.
// We don't yet have a result set; tell them how many more chars to add.
// Scopes whose search runs on the server (FTS5 API, or the UHRI service for
// recommendations); the local FlexSearch fall-back keeps searching as you type.
function serverSearchScope() {
  return state.scope === 'rec' || (apiActive(state.scope) && state.apiOnline !== false);
}

function paintPressEnterHint(v) {
  const count = $('#result-count');
  const sub   = $('#results-sub');
  if (count) count.textContent = '↵ Enter';
  if (sub)   sub.textContent = `Press Enter (or Search) to search for “${v.length > 60 ? v.slice(0, 60) + '…' : v}”.`;
}

function paintShortQueryHint(v) {
  const count = $('#result-count');
  const title = $('#results-title');
  const sub   = $('#results-sub');
  const list  = $('#result-list');
  const more  = $('#result-more');
  const need = MIN_QUERY - v.length;
  if (count) count.textContent = `${need}+ chars`;
  if (title) title.textContent = `Keep typing — at least ${MIN_QUERY} characters`;
  if (sub)   sub.textContent = `Searching kicks in once your query is at least ${MIN_QUERY} characters long. This keeps the page snappy on the larger jurisprudence index.`;
  if (list)  list.innerHTML = '';
  if (more)  more.textContent = '';
}

// Special Procedures search is API-backed: its 160k paragraphs are split
// across 46 static shards and intentionally not loaded into the browser index.
// Never turn an API outage into a misleading zero-result search.
function paintSpSearchUnavailable() {
  state.results = [];
  state.apiTotal = null;
  state.apiBreakdown = null;
  state.apiFacets = null;
  state.apiHasMore = false;

  const count = $('#result-count');
  const title = $('#results-title');
  const sub = $('#results-sub');
  const list = $('#result-list');
  const more = $('#result-more');
  if (count) count.textContent = '— offline';
  if (title) title.textContent = 'Special Procedures search is temporarily unavailable';
  if (sub) sub.textContent = 'The search service did not respond. Your query is preserved; retry when the connection is available.';
  if (more) more.textContent = '';
  if (list) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="folio">SEARCH SERVICE · OFFLINE</div>
        <h3 class="serif empty-title">This is not a zero-result search</h3>
        <p class="serif empty-body">Special Procedures search uses the server index. The server could not be reached, so no result count can be calculated.</p>
        <div class="empty-actions">
          <button type="button" class="empty-action" id="sp-api-retry">Retry connection</button>
        </div>
      </div>`;
    $('#sp-api-retry')?.addEventListener('click', () => {
      state.apiOnline = null;
      runSearch();
    });
  }
  paintApiBadge(false);
}

function paintQuerySyntaxIssue(issue) {
  state.results = [];
  state.matchedIds = new Set();
  state.apiTotal = null;
  state.apiBreakdown = null;
  state.apiFacets = null;
  state.apiHasMore = false;

  const count = $('#result-count');
  const title = $('#results-title');
  const sub = $('#results-sub');
  const list = $('#result-list');
  const more = $('#result-more');
  if (count) count.textContent = '— syntax';
  if (title) title.textContent = issue.title;
  if (sub) sub.textContent = issue.body;
  if (more) more.textContent = '';
  if (list) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="folio">SEARCH SYNTAX</div>
        <h3 class="serif empty-title">${escape(issue.title)}</h3>
        <p class="serif empty-body">${escape(issue.body)}</p>
        <div class="empty-actions">
          <button type="button" class="empty-action" id="syntax-help-open">Show operator examples</button>
        </div>
      </div>`;
    $('#syntax-help-open')?.addEventListener('click', () => $('#q-help')?.click());
  }
}

// What GA4 may learn about a search or question: how it is built, never what it says.
function gaQueryShape(q) {
  const words = q.split(/\s+/).filter(w => w && !/^(AND|OR|NOT)$/.test(w)).length;
  return {
    query_words: words <= 1 ? '1' : words <= 3 ? '2-3' : words <= 8 ? '4-8' : '9+',
    query_kind: q.includes('"') ? 'phrase' : /\b(AND|OR|NOT)\b|(^|\s)-\S/.test(q) ? 'boolean' : (q.includes('*') ? 'wildcard' : 'plain'),
  };
}

async function runSearch() {
  const runId = ++state.searchRun;
  scheduleUrlUpdate();
  // v19.56.11: GA4 search event. Skip for empty queries (those are
  // "clear" actions, not user-initiated searches) and dedupe on
  // (scope + query) so a result-list re-render doesn't double-count.
  // v19.71: the query text is NOT sent, only its shape (gaQueryShape):
  // the About page promises that searches never leave the browser.
  const q = (state.query || '').trim();
  const syntaxIssue = querySyntaxIssue(q);
  if (syntaxIssue) {
    paintQuerySyntaxIssue(syntaxIssue);
    return;
  }
  if (q.length >= 2) {
    trackEvent('search', {
      ...gaQueryShape(q),
      scope: state.scope,
      committees: [...state.filters.committees].slice(0, 8).join(',') || undefined,
    }, { dedupeKey: `search:${state.scope}:${q}`, dedupeMs: 1500 });
  }

  // Recommendations to States live on the UHRI dataset service; there is no
  // local copy to fall back to, so the scope has its own client.
  if (state.scope === 'rec') {
    return runSearchViaUhri(runId);
  }

  // One boot-time timeout must not disable SP search for the rest of the tab.
  // SP has no lightweight local index, so retry its health check on the next
  // search and resume the API path automatically when the service recovers.
  if (state.scope === 'sp' && apiEnabled() && state.apiOnline === false) {
    await pingApi();
    if (runId !== state.searchRun) return;
    if (state.apiOnline === false) {
      paintSpSearchUnavailable();
      return;
    }
  }

  // If the boot-time ping is still in flight when JUR/all needs
  // to choose between API vs local, give it a brief grace window. This
  // avoids speculatively firing an API search that times out 5 s later
  // when the VM is actually unreachable. We race against a 1.5 s wall
  // so a slow ping doesn't punish the first keystroke either way.
  if (state.apiPingPromise && (state.scope === 'gc' || state.scope === 'jur' || state.scope === 'all') && state.apiOnline === null) {
    try {
      await Promise.race([
        state.apiPingPromise,
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch { /* pingApi swallows its own errors */ }
    if (runId !== state.searchRun) return;
  }

  // When the API is active for this scope, bypass local FlexSearch
  // entirely. GC, JUR and scope=all all ride the SQLite FTS5 server for
  // result parity; the local FlexSearch path remains as the offline
  // fall-back when the API is unreachable (see runSearchViaApi's catch).
  if (apiActive(state.scope)) {
    return runSearchViaApi(runId);
  }

  // The current result set is local. Clear the previous API cursor so an
  // export after changing to an unsupported client-side filter cannot fetch
  // pages belonging to the earlier query.
  state.apiSearchParams = null;
  state.apiKind = null;
  state.apiTotal = null;
  state.apiHasMore = false;

  // SP paragraphs are not in the compact browser index. If API use was
  // disabled, say so instead of searching an empty local set.
  if (state.scope === 'sp') {
    paintSpSearchUnavailable();
    return;
  }

  try {
    // Lazy corpus + index. First search after boot
    // awaits the load (and shows a status while it runs); subsequent
    // searches are instant.
    await ensureCorpusReady();
    if (runId !== state.searchRun) return;
    const gate = await ensureScopeLoaded(state.scope);
    if (runId !== state.searchRun) return;
    if (gate === 'pending-consent') return;
  } catch (err) {
    $('#results-title').textContent = 'Failed to load search index';
    $('#results-sub').textContent = err.message;
    console.error(err);
    return;
  }

  const ast = parseQuery(state.query);
  const f = state.filters;
  const scope = state.scope;

  // Stage 1 — narrow to candidate ids using the parsed AST. For unbounded
  // ASTs (pure NOT, single OR over wildcards, etc.) we fall back to scanning
  // every paragraph.
  let candidateIds = ast ? evaluateAstToIds(ast) : null;

  // Highlight + scoring tokens come from the AST, skipping NOT branches.
  const highlightTerms = ast ? leafTermsForHighlight(ast) : [];

  // Pre-compute per-term IDF for the current scope. Rare terms (high IDF)
  // contribute much more to the score than common ones — so a paragraph
  // matching "non-refoulement" outranks one matching "the".
  const totalDocs = state.paragraphs.filter(p =>
    paragraphInScope(p, scope)
  ).length;
  const termIdf = new Map();
  for (const term of highlightTerms) {
    if (!term.value) continue;
    const df = _docFreq(term, scope);
    // Smoothed IDF (BM25 default) — keeps the value positive even when df > N/2.
    const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
    termIdf.set(term.value + (term.prefix ? '*' : ''), idf);
  }
  const avgDocLen = _avgDocLength(scope);

  // Stage 2 — apply structural filters + post-AST verification
  const matched = [];
  const iter = candidateIds
    ? [...candidateIds].map(id => state.paragraphById.get(id)).filter(Boolean)
    : state.paragraphs;

  for (const p of iter) {
    if (!paragraphInScope(p, scope)) continue;

    // Drop preamble entries when the user has toggled off
    // "search in preambles". Preamble paragraphs are flagged
    // `isPreamble: true` and carry the resolution-style "The Committee
    // on…, Recalling…" text — useful by default but easily filtered out
    // for users who only want to search numbered substantive paragraphs.
    if (state.searchInPreamble === false && p.isPreamble) continue;

    if (p.year !== null) {
      if (f.yearMin && p.year < f.yearMin) continue;
      if (f.yearMax && p.year > f.yearMax) continue;
    }

    if (f.committees.size && !p.committees.some(c => f.committees.has(c))) continue;
    // JUR-only country filter. GC/SP paragraphs lack p.country, so a
    // non-empty country filter naturally narrows the result set to jur.
    if (f.countries.size && (!p.country || !f.countries.has(p.country))) continue;
    // v19.46: JUR-only outcome filter — same containment semantics as
    // countries; a non-empty set drops every non-JUR paragraph because
    // GC/SP paragraphs lack `p.outcome`.
    if (f.outcomes.size && (!p.outcome || !f.outcomes.has(p.outcome))) continue;
    // Decision-type / issue filters live on the case record.
    if (f.decisionTypes.size || f.substantiveIssues.size || f.proceduralIssues.size) {
      const jdoc = state.documents.get(p.docId);
      if (!jdoc) continue;
      if (f.decisionTypes.size && !f.decisionTypes.has(jdoc.jurisDecisionType)) continue;
      if (f.substantiveIssues.size && !(jdoc.jurisSubstantiveIssues || []).some(v => f.substantiveIssues.has(v))) continue;
      if (f.proceduralIssues.size && !(jdoc.jurisProceduralIssues || []).some(v => f.proceduralIssues.has(v))) continue;
    }
    // v19.47: rights-keywords + article-cited filters — JUR-only.
    // These live on the DOC, not the paragraph. Pull the doc record once.
    if (f.rightsKeywords.size || f.articles.size) {
      const doc = state.documents.get(p.docId);
      if (!doc) continue;
      if (f.rightsKeywords.size) {
        const dRk = doc.rightsKeywords || [];
        if (!dRk.length || ![...f.rightsKeywords].some(k => dRk.includes(k))) continue;
      }
      if (f.articles.size) {
        // v19.50: sanitised view, so a chip the user can SEE in the
        // filter aligns with the values we actually match against here.
        const dArt = sanitizeArticleList(doc.articlesCited);
        if (!dArt.length || ![...f.articles].some(a => dArt.includes(a))) continue;
      }
    }
    if (f.labels.size) {
      const pl = p.labels || [];
      if (f.labelsMode === 'all') {
        let allOk = true;
        for (const l of f.labels) { if (!pl.includes(l)) { allOk = false; break; } }
        if (!allOk) continue;
      } else {
        if (!pl.some(l => f.labels.has(l))) continue;
      }
    }

    // Document-level filters (look up the doc record once)
    const doc = state.documents.get(p.docId);
    if (doc) {
      // Hide superseded GCs by default
      if (!f.showSuperseded && doc.status === 'superseded') continue;
      // SP report type filter
      if (f.reportTypes.size && p.type === 'sp') {
        if (!f.reportTypes.has(doc.reportType)) continue;
      }
    }

    const pv = viewPara(p);
    const text = pv.text.toLowerCase();
    // Build the AST-verification haystack from BOTH body text and
    // footnote bodies so a query that hits a footnote-only term (e.g. a
    // case citation) survives the substring re-check below. BM25 scoring
    // still uses `text` only, so footnote-only hits stay ranked beneath
    // body hits — and the renderer flags them with the
    // "match in citation" pill.
    // v19.46: fold the haystack so .includes()/regex checks against the
    // already-folded query.value tokens find matches regardless of
    // accent presence. The original `text` keeps its accents for display.
    const haystack = foldDiacritics(
      (pv.footnotes && pv.footnotes.length)
        ? text + ' ' + pv.footnotes.map(f => (f.text || '').toLowerCase()).join(' ')
        : text
    );

    // AST-level enforcement catches NOT clauses and verifies exact word,
    // phrase and explicit-prefix semantics after broad index narrowing.
    if (ast && !paragraphMatchesAst(haystack, ast)) continue;

    // BM25-lite ranking: rare terms (high IDF) outweigh common ones; long
    // paragraphs are penalised so a 5-occurrence hit in a 200-char doc beats
    // 5 occurrences in a 2000-char doc.  This mirrors how SQLite FTS5's
    // bm25() function ranks the reference app's results without us needing
    // to ship a SQL engine to the browser.
    let score = 0;
    if (highlightTerms.length) {
      const docLen = text.length;
      const lenNorm = (1 - BM25_B) + BM25_B * (docLen / avgDocLen);
      for (const term of highlightTerms) {
        const t = term.value;
        if (!t) continue;
        const idf = termIdf.get(t + (term.prefix ? '*' : '')) || 0;
        if (idf <= 0) continue;
        // v19.46: query terms are folded; the original `text` may have
        // accents. Count against the folded text so BM25 doesn't 0-out
        // genuine matches purely because of an accent.
        const foldedText = foldDiacritics(text);
        const occ = countLexicalOccurrences(foldedText, t, term.prefix);
        if (!occ) continue;
        // Standard BM25 term contribution
        score += idf * (occ * (BM25_K1 + 1)) / (occ + BM25_K1 * lenNorm);
      }
    }
    if (state.query && score === 0) score = 0.01;  // retain phrase/footnote-only matches
    matched.push({ p, score });
  }

  // v19.50.1 (audit Step 3.C / smoke 3 flake): re-check the run token
  // before mutating state + painting. The synchronous matching loop
  // above can iterate 25k+ paragraphs on an empty/wildcard query —
  // long enough for a fast-typing user (or a Playwright `fill`) to
  // queue the next keystroke, which bumps state.searchRun via
  // paintShortQueryHint and expects this in-flight search to bail.
  // Without the check, the older runSearch overwrites paintResults +
  // updateDocumentTitle on top of the just-painted "Keep typing" hint.
  if (runId !== state.searchRun) return;
  state.results = matched;
  // v19.60: snapshot the full set of ¶ ids that passed the AST + filter
  // pipeline so the facet sidebar can count over the EXACT same set the
  // result list paints. Without this, computeDynamicFacetCounts fell
  // back to flexSearchIds(state.query) — a loose token match that
  // counted paragraphs failing the parsed AST (e.g. paragraphs with the
  // separate words but not the "phrase", or with the NOT branch
  // matching). Resulted in chips/year-bars showing more hits than the
  // result list actually had.
  state.matchedIds = new Set(matched.map(m => m.p.id));
  state.alsoTry = [];                       // v19: local path doesn't have synonyms
  state.apiTotal = null;                    // local path: state.results.length is the truth
  state.apiBreakdown = null;                // v19.6 (U2): same — count from results
  state.apiFacets = null;                   // v19.57: local path counts facets from results
  state.apiHasMore = false;                 // v19.2: no API pagination on the local path
  state.apiPageInflight = null;
  sortResults();
  paintResults();
  updateDocumentTitle();
}

function sortResults() {
  const byTextOrder = (a, b) =>
    String(a.p.docId).localeCompare(String(b.p.docId)) || ((a.p.idx || 0) - (b.p.idx || 0));

  if (effectiveResultSort() === 'date') {
    state.results.sort((a, b) =>
      (resultDateValue(b) - resultDateValue(a)) ||
      (b.score - a.score) ||
      byTextOrder(a, b)
    );
    return;
  }

  state.results.sort((a, b) =>
    (b.score - a.score) ||
    (resultDateValue(b) - resultDateValue(a)) ||
    byTextOrder(a, b)
  );
}

function resultDateValue(result) {
  const doc = state.documents.get(result.p.docId);
  const parsed = doc?.adoptionDate ? Date.parse(doc.adoptionDate) : NaN;
  if (!Number.isNaN(parsed)) return parsed;
  const year = result.p.year || doc?.year || 0;
  return year ? Date.UTC(year, 0, 1) : 0;
}

function hasSearchQuery() {
  return state.query.trim().length > 0;
}

function effectiveResultSort() {
  if (state.scope === 'rec') return 'date';   // UHRI orders by publication date; no relevance rank
  return hasSearchQuery() && state.resultSort === 'relevance' ? 'relevance' : 'date';
}

function shouldShowRelevanceScore() {
  return state.resultGroup === 'documents' && effectiveResultSort() === 'relevance';
}

function syncResultsControls() {
  const activeSort = effectiveResultSort();
  $$('#result-sort .result-opt').forEach(b => {
    const on = b.dataset.sort === activeSort;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.toggleAttribute('disabled', b.dataset.sort === 'relevance' && (!hasSearchQuery() || state.scope === 'rec'));
    if (b.dataset.sort === 'relevance') {
      b.title = state.scope === 'rec' ? 'UHRI records come ordered by publication date; the service has no relevance ranking.' : '';
    }
  });

  $$('#result-group .result-opt').forEach(b => {
    const on = b.dataset.group === state.resultGroup;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });

  // v19.62: keep the mobile <select> mirrors aligned with the active
  // sort/group state. Disable "Relevance" in the sort select when there
  // is no query, matching the disabled state on the chip.
  const sortSelect = document.getElementById('result-sort-select');
  if (sortSelect) {
    sortSelect.value = activeSort;
    const relevanceOpt = sortSelect.querySelector('option[value="relevance"]');
    if (relevanceOpt) relevanceOpt.disabled = !hasSearchQuery() || state.scope === 'rec';
  }
  const groupSelect = document.getElementById('result-group-select');
  if (groupSelect) groupSelect.value = state.resultGroup;
  // When the active group is one of the disclosure-hidden
  // options ("bodies"), mark the parent <details> with .has-active-child
  // so the … chip turns garnet ✓ — gives the user feedback that their
  // current selection is "in there".
  const moreViews = document.getElementById('result-more-views');
  if (moreViews) {
    const activeChild = moreViews.querySelector('.result-opt.is-active');
    moreViews.classList.toggle('has-active-child', !!activeChild);
  }

  // Expand/collapse buttons work in grouped views AND (v19.19) in paragraph
  // view with a query — where they expand/collapse all truncated snippets.
  const grouped = (state.resultGroup === 'documents' || state.resultGroup === 'bodies')
                  && state.results.length > 0;
  const canExpandSnippets = state.resultGroup === 'paragraphs'
                            && state.results.length > 0
                            && hasSearchQuery();
  $('#expand-groups')?.toggleAttribute('disabled', !grouped && !canExpandSnippets);
  $('#collapse-groups')?.toggleAttribute('disabled', !grouped && !canExpandSnippets);
}

function currentResultGroupDocIds() {
  const view = state.results.slice(0, RESULT_HARD_CAP);
  if (state.resultGroup === 'bodies') {
    // The collapse-set holds bodyKeys for body grouping. Mirror the keying
    // logic in renderBodyGroupedResults so collapse-all hides every header.
    const keys = new Set();
    for (const { p } of view) {
      const doc = state.documents.get(p.docId);
      if (doc?.type === 'sp')      keys.add('sp::' + (doc.mandate || 'unknown mandate'));
      else if (doc?.type === 'jur') keys.add('jur::' + (doc.treaty || doc.committee || 'unknown'));
      else if (doc?.type === 'rec') keys.add('rec::' + (doc.committee || 'unknown'));
      else                          keys.add('gc::' + (doc?.committee || doc?.committees?.[0] || 'unknown'));
    }
    return [...keys];
  }
  return [...new Set(view.map(({ p }) => p.docId))];
}

// ─────────── Render (paginated, infinite scroll) ───────────
//
// Pagination model: paintResults() does the first page; an IntersectionObserver
// at the bottom of the list appends subsequent pages as the user scrolls.
// Rendered count is held in `state.renderedCount`. Document grouping mode keeps
// its single-shot render (it's bounded by the unique-doc count which is much
// smaller than the paragraph count).
let _resultObserver = null;

function paintResults() {
  const list = $('#result-list');
  list.innerHTML = '';
  // v19: prefer the API's `total` (server-side count over the full corpus)
  // when it's set; the local `state.results.length` is clipped to the
  // API's 200-row page when running through the API path.
  const renderedTotal = state.results.length;
  const total = state.apiTotal != null ? state.apiTotal : renderedTotal;
  const clippedToApi = state.apiTotal != null && state.apiTotal > renderedTotal;
  const docCount = new Set(state.results.map(r => r.p.docId)).size;
  syncResultsControls();

  $('#result-count').textContent = `${total.toLocaleString()} ¶`;
  // Hide post-search controls (Export, Copy link, Save search)
  // until the user has *actively initiated a search* — not just on the
  // basis of "results > 0", because runSearch() runs on initial boot
  // and returns the full corpus by default. Tying to !!state.query
  // means: nothing typed → controls hidden; user types → controls show.
  // Pure progressive disclosure: declutters the first-paint searchbar.
  const hasActiveQuery = !!(state.query && state.query.trim());
  document.body.classList.toggle('has-results', hasActiveQuery && total > 0);
  // v19.51.7 (Tier B.1): record successful queries (≥ MIN_QUERY chars,
  // ≥ 1 hit) for the recent-searches dropdown.
  if (hasActiveQuery && total > 0) recordRecentQuery(state.query);
  $('#results-title').textContent = total
    ? (clippedToApi
        ? `${total.toLocaleString()} passages — showing first ${renderedTotal.toLocaleString()} from ${docCount} document${docCount === 1 ? '' : 's'}`
        : `${total.toLocaleString()} passages from ${docCount} document${docCount === 1 ? '' : 's'}`)
    : 'No matches';
  $('#results-sub').textContent = resultSubtitle();
  $('#results-sub').appendChild(scopeNotice());
  paintResultBreakdown();

  // Refresh facet counts to reflect the current query +
  // filter set. Both facet chips/checkboxes and the year histogram
  // pick up new counts. Heavy-ish (~30 ms on 7K paragraphs) so we
  // run it AFTER results are committed so user sees results-text
  // first, then facets settle.
  paintFacetCounts();
  paintYearHistogram();
  paintActiveFilters();
  paintResetVisibility();

  // Empty state — render in place of the list. Provides one of three
  // tailored hints depending on what's narrowing the result set:
  //   (a) the user typed a query that nothing matched
  //   (b) filters are active that may be too narrow
  //   (c) neither — corpus / scope mismatch
  if (total === 0) {
    list.appendChild(_buildEmptyState());
    $('#result-more').textContent = '';
    paintDossier();
    return;
  }

  const ast = parseQuery(state.query);
  const allTerms = ast ? leafTermsForHighlight(ast).map(t => t.value) : [];

  // Tear down any previous observer; render mode may have changed.
  if (_resultObserver) { _resultObserver.disconnect(); _resultObserver = null; }
  state.renderedCount = 0;

  list.classList.toggle('is-grouped', state.resultGroup === 'documents' || state.resultGroup === 'bodies');
  if (state.resultGroup === 'documents') {
    // Document grouping mode renders once: there are far fewer documents than
    // paragraphs (≤359 today) and the per-group expansion is local DOM only.
    const view = state.results.slice(0, RESULT_HARD_CAP);
    renderGroupedResults(list, view, allTerms);
    state.renderedCount = view.length;
    $('#result-more').textContent = total > RESULT_HARD_CAP
      ? moreResultsText(total, view)
      : '';
  } else if (state.resultGroup === 'bodies') {
    // v16: group by treaty body / mandate. Same render budget as 'documents'.
    const view = state.results.slice(0, RESULT_HARD_CAP);
    renderBodyGroupedResults(list, view, allTerms);
    state.renderedCount = view.length;
    $('#result-more').textContent = total > RESULT_HARD_CAP
      ? moreResultsText(total, view)
      : '';
  } else {
    // Paragraph mode: append in pages of RESULT_PAGE_SIZE on scroll.
    appendNextPage(list, allTerms);
    _attachResultSentinel(list, allTerms);
  }

  // Do NOT auto-open the dossier on every paintResults.
  // Drawer is a click-to-reveal panel now (see app-shell layout). If
  // the user hasn't selected a paragraph, the dossier stays hidden.
  // We still clear stale activeIds when their row drops out of the
  // current result set, so the dossier doesn't show a paragraph that
  // isn't visible in the list any more.
  if (state.activeId && !state.results.find(r => r.p.id === state.activeId)) {
    state.activeId = null;
  }
  paintDossier();
}

// Build a tailored empty-state element. Reads `state.filters` to decide
// which hints to surface and offers one-click recovery actions.
// Show/hide the inline × clear button based on input value.
function syncClearChip() {
  const btn = $('#q-clear');
  const v = $('#q')?.value || '';
  if (btn) btn.hidden = !v;
}

// Render small "GC 4,521 ¶ · SP 1,237 ¶" breakdown pills next to the
// result-count badge. Hidden when the corpus is empty or the scope is
// already filtered to a single type.
function paintResultBreakdown() {
  const wrap  = $('#result-breakdown');
  const gcPill = $('#rb-gc');
  const jurPill = $('#rb-jur');
  const spPill = $('#rb-sp');
  if (!wrap || !gcPill || !jurPill || !spPill) return;
  if (!state.results.length || state.scope !== 'all') {
    // v19.50.1 (audit Step 3.C / A1): the api-badge lives inside this
    // wrap (paintApiBadge appends to #result-breakdown). Hiding the
    // wrap on empty results also hid the badge — so the boot-time
    // pingApi result was invisible until the user ran a scope=all
    // query. Keep the wrap visible if the badge is present, hide the
    // GC/JUR/SP pills individually instead.
    const hasBadge = !!wrap.querySelector('#api-badge');
    wrap.hidden = !hasBadge;
    gcPill.hidden = jurPill.hidden = spPill.hidden = true;
    return;
  }
  gcPill.hidden = jurPill.hidden = spPill.hidden = false;
  // v19.6 (U2): in API mode, prefer the server-supplied breakdown so
  // the pills reflect the FULL match-set (not just the 200-row page
  // slice that we have rendered). Falls back to a local count for the
  // FlexSearch path.
  //
  // Guard against stale state. The API always returns
  // breakdown.gc + .jur + .sp === total, so any mismatch means
  // state.apiBreakdown is from a different search than state.apiTotal
  // (can happen during rapid filter changes). When inconsistent, fall
  // back to counting from the rendered results — always consistent.
  let nGc, nJur, nSp;
  if (state.apiBreakdown) {
    const bd = state.apiBreakdown;
    const bdSum = (bd.gc || 0) + (bd.jur || 0) + (bd.sp || 0);
    const isConsistent = state.apiTotal == null || bdSum === state.apiTotal;
    if (isConsistent) {
      nGc  = bd.gc  || 0;
      nJur = bd.jur || 0;
      nSp  = bd.sp  || 0;
    } else {
      // Stale breakdown — recompute from rendered results.
      nGc = nJur = nSp = 0;
      for (const { p } of state.results) {
        if (p.type === 'gc') nGc++;
        else if (p.type === 'jur') nJur++;
        else if (p.type === 'sp') nSp++;
      }
    }
  } else {
    nGc = nJur = nSp = 0;
    for (const { p } of state.results) {
      if (p.type === 'gc') nGc++;
      else if (p.type === 'jur') nJur++;
      else if (p.type === 'sp') nSp++;
    }
  }
  wrap.hidden = false;
  gcPill.hidden = nGc === 0;
  jurPill.hidden = nJur === 0;
  spPill.hidden = nSp === 0;
  gcPill.textContent = `GC ${nGc.toLocaleString()} ¶`;
  jurPill.textContent = `JUR ${nJur.toLocaleString()} ¶`;
  spPill.textContent = `SP ${nSp.toLocaleString()} ¶`;
}

function _buildEmptyState() {
  const f = state.filters;
  const q = state.query.trim();
  const li = document.createElement('li');
  li.className = 'result-empty';

  const hasNarrowingFilters =
    f.committees.size > 0 ||
    f.labels.size > 0 ||
    f.reportTypes.size > 0 ||
    f.countries.size > 0 ||
    f.recThemes.size > 0 || f.recGroups.size > 0 || f.recSdgs.size > 0 || f.recOnly ||
    (f.yearMin && state.facets && f.yearMin > state.facets.years.min) ||
    (f.yearMax && state.facets && f.yearMax < state.facets.years.max);

  let title, body, actions = '';

  // v19.63 (P1 audit): the two highest-value one-click recoveries for a
  // 0-result query — broaden the corpus before asking the user to edit
  // the query. Footnote search defaults OFF (the term may live in a
  // citation), and the scope may be narrower than the full corpus.
  const broadenActions = q ? `
      ${state.searchInFootnotes === false
        ? (TEXT_SCOPE_UI ? '<button class="btn btn-ghost" data-empty-action="enable-fn">Search footnotes too</button>' : '') : ''}
      ${state.scope !== 'all'
        ? '<button class="btn btn-ghost" data-empty-action="scope-all">Search all sources</button>' : ''}` : '';

  if (q && hasNarrowingFilters) {
    title = `No paragraph matches "${escape(q)}" within the current filters`;
    body = 'Try removing one or two filters, broadening the year range, or relaxing the query operators.';
    actions = `${broadenActions}
      <button class="btn btn-ghost" data-empty-action="clear-q">Drop the query</button>
      <button class="btn btn-ghost" data-empty-action="clear-filters">Clear all filters</button>`;
  } else if (q) {
    title = `No paragraph matches "${escape(q)}"`;
    body = 'Check the spelling, try a wildcard like <code>discriminat*</code>, or replace AND with OR for a broader search.';
    actions = `${broadenActions}
      <button class="btn btn-ghost" data-empty-action="clear-q">Drop the query</button>`;
  } else if (hasNarrowingFilters) {
    title = 'No paragraphs match these filters';
    body = 'Your filter combination eliminated every paragraph in the corpus. Try removing some constraints.';
    actions = `
      <button class="btn btn-ghost" data-empty-action="clear-filters">Clear all filters</button>`;
  } else {
    title = 'No paragraphs in the corpus for this scope';
    body = 'Switch the scope tab above to General Comments or All sources.';
  }

  // v19: when the API returned synonym hints for a 0-result query,
  // surface them as one-click "did you also try" links. Server already
  // verified the suggested terms hit something useful in the corpus.
  const alsoTry = (state.alsoTry && state.alsoTry.length)
    ? `
      <div class="empty-also-try">
        <div class="folio">Did you also try…</div>
        <div class="empty-also-try-row">
          ${state.alsoTry.map(t => `
            <button class="btn btn-ghost" type="button" data-empty-suggest="${escape(t)}">${escape(t)}</button>
          `).join('')}
        </div>
      </div>` : '';

  li.innerHTML = `
    <div class="empty-card">
      <div class="folio garnet">SEARCH · NO RESULTS</div>
      <h3 class="serif empty-title">${title}</h3>
      <p class="serif empty-sub">${body}</p>
      ${alsoTry}
      <div class="empty-syntax">
        <div class="folio">Search syntax</div>
        <div class="empty-syntax-row">
          <code>"exact phrase"</code>·<code>A AND B</code>·<code>A OR B</code>·<code>A NOT B</code>·<code>(grouping)</code>·<code>prefix*</code>
        </div>
      </div>
      ${actions ? `<div class="empty-actions">${actions}</div>` : ''}
    </div>
  `;
  // Wire any synonym-suggestion buttons.
  li.querySelectorAll('[data-empty-suggest]').forEach(btn => {
    btn.addEventListener('click', () => {
      const term = btn.dataset.emptySuggest;
      $('#q').value = term;
      state.query = term;
      runSearch();
    });
  });

  // Wire the recovery buttons (idempotent — buttons may not exist for case (d))
  li.querySelector('[data-empty-action="clear-q"]')?.addEventListener('click', () => {
    state.query = '';
    $('#q').value = '';
    runSearch();
  });
  li.querySelector('[data-empty-action="clear-filters"]')?.addEventListener('click', () => {
    $('#reset-filters')?.click();
  });
  // v19.63 (P1 audit): broaden-the-corpus recoveries.
  li.querySelector('[data-empty-action="enable-fn"]')?.addEventListener('click', () => {
    // Route through the real toggle so state, localStorage, URL param and
    // the control's visual all stay in sync.
    document.getElementById('fn-toggle')?.click();
  });
  li.querySelector('[data-empty-action="scope-all"]')?.addEventListener('click', () => {
    // Same pattern as the saved-search restorer — reuse the scope tab's
    // click pipeline (banner, lazy corpus loads, repaint).
    document.querySelector('.scope-opt[data-scope="all"]')?.click();
  });
  return li;
}

// Append the next page of paragraph results into the list.
// `state.results` may be shorter than the true match-set when running
// against the API (200 rows per fetch); the IntersectionObserver tops
// it up before calling this, so by the time we slice we always have at
// least RESULT_PAGE_SIZE buffered (or are at the very end).
function appendNextPage(list, terms) {
  const total = state.results.length;
  const start = state.renderedCount;
  // First paint uses a smaller batch (RESULT_FIRST_PAGE) so the user sees
  // results sooner; the IntersectionObserver picks up the rest on scroll.
  const pageSize = start === 0 ? RESULT_FIRST_PAGE : RESULT_PAGE_SIZE;
  const end   = Math.min(start + pageSize, total, RESULT_HARD_CAP);
  if (start >= end) return false;
  const frag = document.createDocumentFragment();
  for (let i = start; i < end; i++) {
    const { p, snippetHtml } = state.results[i];
    frag.appendChild(renderResult(p, i + 1, terms, { snippetHtml }));
  }
  // Insert before the sentinel so the sentinel stays at the tail.
  const sentinel = list.querySelector('.result-sentinel');
  if (sentinel) list.insertBefore(frag, sentinel);
  else list.appendChild(frag);
  state.renderedCount = end;
  // Update tail status (showing X of Y, more on scroll, etc.)
  updateResultMore();
  return true;
}

function updateResultMore() {
  // The source-of-truth total is state.apiTotal when we're in
  // API-paginated mode, otherwise state.results.length. Keep the
  // "End of results" copy honest in both modes.
  const buffered = state.results.length;
  const total = state.apiTotal != null ? state.apiTotal : buffered;
  const rendered = state.renderedCount;
  const more = $('#result-more');
  if (!more) return;
  if (total === 0) { more.textContent = ''; return; }
  if (rendered >= total) {
    more.textContent = total > 1
      ? `End of results · ${total.toLocaleString()} passages`
      : '';
  } else if (rendered >= RESULT_HARD_CAP) {
    more.textContent = `Showing first ${RESULT_HARD_CAP.toLocaleString()} of ${total.toLocaleString()} passages — refine your filters to narrow down.`;
  } else if (state.apiHasMore && rendered >= buffered) {
    // We've rendered every buffered row and the server has more; the
    // sentinel is about to fetch.
    more.textContent = `Loading next page from server… (${rendered.toLocaleString()} of ${total.toLocaleString()})`;
  } else {
    more.textContent = `Showing ${rendered.toLocaleString()} of ${total.toLocaleString()} passages — keep scrolling for more.`;
  }
}

function _attachResultSentinel(list, terms) {
  // Add a sentinel <li> at the end of the list and observe it.
  const sentinel = document.createElement('li');
  sentinel.className = 'result-sentinel';
  sentinel.innerHTML = '<span class="dot"></span> Loading more…';
  list.appendChild(sentinel);

  if (state.renderedCount >= state.results.length || state.renderedCount >= RESULT_HARD_CAP) {
    sentinel.style.display = 'none';
    return;
  }
  // The result list lives in a `.results` section that has its own
  // overflow-y: auto, so the **section** scrolls, not the window.
  // IntersectionObserver should handle this with a custom root, but
  // Chrome's implementation misses events when a scrollTop=… jump
  // happens inside a custom-root container in some cases. A plain
  // throttled scroll listener does what we need without the corner
  // cases.
  const scrollRoot = _findScrollAncestor(list) || window;
  const isWindow = scrollRoot === window;

  let scheduled = false;
  let teardown = null;
  let inflight = false;

  /* A hidden view has no layout: `display: none` makes every
     getBoundingClientRect() inside it return 0×0 at 0,0. The distance
     measured below then comes out as `0 - rootBottom` — a large negative
     number, i.e. exactly what "the user scrolled to the bottom" looks
     like — and because appending rows cannot change a rect that stays
     0×0, the loop never sees itself make progress and keeps paging until
     its safety cap. Landing on #documents or #workspace fetched pages
     2-4 at page_size=200 that way: 600 GC paragraphs pulled per visit
     that nothing could display. Measured before/after: 5 API calls per
     visit → 2. */
  const isLaidOut = () => {
    const r = list.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  };

  const run = state.searchRun;
  const tick = async () => {
    scheduled = false;
    if (inflight) return;
    // The query changed since this sentinel was attached: its closure holds
    // the old highlight terms, so it must stop rather than page the new list.
    if (run !== state.searchRun) { sentinel.style.display = 'none'; return; }
    if (sentinel.style.display === 'none') return;
    if (!isLaidOut()) return;

    // Distance from the sentinel's top to the bottom of the scroll-root's
    // viewport. Negative = sentinel below visible area; <= 600 = the
    // 600px pre-load margin we want to honour.
    const rootBottom = isWindow ? window.innerHeight : scrollRoot.getBoundingClientRect().bottom;
    const dist = sentinel.getBoundingClientRect().top - rootBottom;
    if (dist > 600) return;

    inflight = true;
    try {
      // Loop here so that one scroll-to-bottom keeps appending pages
      // until the sentinel finally exits the 600px pre-load zone.
      let safety = 0;
      while (safety++ < 12) {
        if (sentinel.style.display === 'none') return;
        // Re-check: the user can switch views mid-fetch, and from that
        // point the re-measure at the bottom of this loop is blind.
        if (!isLaidOut()) return;

        const buffered = state.results.length - state.renderedCount;
        if (state.apiHasMore && buffered <= RESULT_PAGE_SIZE) {
          sentinel.querySelector('.dot')?.classList.add('is-loading');
          await fetchNextApiPage();
          sentinel.querySelector('.dot')?.classList.remove('is-loading');
          if (run !== state.searchRun) { sentinel.style.display = 'none'; return; }
        }

        const more = appendNextPage(list, terms);
        const exhausted = !more
          || state.renderedCount >= RESULT_HARD_CAP
          || (!state.apiHasMore && state.renderedCount >= state.results.length);
        if (exhausted) {
          sentinel.style.display = 'none';
          teardown?.();
          return;
        }

        // Re-measure: did this batch push the sentinel below the
        // pre-load zone? If so, we're done until the next scroll.
        const newRootBottom = isWindow ? window.innerHeight : scrollRoot.getBoundingClientRect().bottom;
        const newDist = sentinel.getBoundingClientRect().top - newRootBottom;
        if (newDist > 600) break;
      }
    } finally {
      inflight = false;
    }
  };

  const onScroll = () => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(tick, 0);                  // microtask-deferred so we coalesce a burst of events
  };

  scrollRoot.addEventListener('scroll', onScroll, { passive: true });
  // Also handle the "page already short enough that the sentinel is
  // visible at boot" case — fire one tick on mount.
  setTimeout(tick, 0);

  teardown = () => {
    scrollRoot.removeEventListener('scroll', onScroll);
    teardown = null;
  };
  // Stash on the module-level pointer so a fresh paintResults() can
  // tear this down before re-attaching.
  _resultObserver = { disconnect: () => teardown?.() };
}

// Walk up from `el` to the first ancestor whose computed overflow-y is
// auto/scroll AND that actually has scrollable content. Returns null
// (i.e. document viewport root) if nothing matches — that's the right
// fallback for layouts where the window itself scrolls.
function _findScrollAncestor(el) {
  let cur = el?.parentElement;
  while (cur && cur !== document.body) {
    const cs = getComputedStyle(cur);
    if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') &&
        cur.scrollHeight > cur.clientHeight) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

function resultSubtitle() {
  // Don't double-wrap phrase queries the user already quoted:
  // `"forced eviction"` should read …relevance to "forced eviction",
  // not …relevance to ""forced eviction"".
  const q = (state.query || '').trim();
  const displayQ = q.startsWith('"') && q.endsWith('"') && q.length > 1 ? q : `"${q}"`;
  const sortText = effectiveResultSort() === 'date'
    ? hasSearchQuery()
      ? 'Sorted by date, newest first.'
      : 'Showing newest matching paragraphs.'
    : hasSearchQuery()
      ? `Sorted by relevance to ${displayQ}.`
      : 'Showing newest matching paragraphs.';
  const groupText = state.resultGroup === 'documents' ? ' Grouped by document.'
                  : state.resultGroup === 'bodies'    ? ' Grouped by treaty body / mandate.'
                  : ' Paragraph view.';
  return `${sortText}${groupText} `;
}

function moreResultsText(total, view) {
  if (state.resultGroup === 'documents') {
    const docs = new Set(view.map(({ p }) => p.docId)).size;
    return `Showing top ${RESULT_HARD_CAP.toLocaleString()} paragraphs grouped into ${docs} document${docs === 1 ? '' : 's'} out of ${total.toLocaleString()} matches. Refine your filters to narrow down.`;
  }
  return `Showing first ${RESULT_HARD_CAP.toLocaleString()} of ${total.toLocaleString()}. Refine your filters to narrow down.`;
}

function renderGroupedResults(list, view, terms) {
  const groups = new Map();
  view.forEach((result, idx) => {
    const docId = result.p.docId;
    if (!groups.has(docId)) groups.set(docId, []);
    groups.get(docId).push({ ...result, rank: idx + 1 });
  });

  for (const [docId, rows] of groups) {
    list.appendChild(renderResultGroup(docId, rows, terms));
  }
}

// v16: group by treaty body (GC + JUR) or mandate-holder (SP). Two-level
// nesting: body → documents → paragraphs. Reuses the existing per-doc
// group renderer for the inner level.
function renderBodyGroupedResults(list, view, terms) {
  const bodyGroups = new Map();   // bodyKey → { label, type, rows[] }
  view.forEach((result, idx) => {
    const doc = state.documents.get(result.p.docId);
    let bodyKey, label;
    if (doc?.type === 'sp') {
      bodyKey = 'sp::' + (doc.mandate || 'unknown mandate');
      label = doc.mandate || 'Unknown mandate';
    } else if (doc?.type === 'jur') {
      bodyKey = 'jur::' + (doc.treaty || doc.committee || 'unknown');
      label = `${doc.treaty || doc.committee || 'Unknown'} jurisprudence`;
    } else if (doc?.type === 'rec') {
      bodyKey = 'rec::' + (doc.committee || 'unknown');
      label = `${doc.committee || 'Unknown mechanism'} · recommendations`;
    } else {
      bodyKey = 'gc::' + (doc?.committee || (doc?.committees?.[0]) || 'unknown');
      label = doc?.committee || doc?.committees?.[0] || 'Unknown body';
    }
    if (!bodyGroups.has(bodyKey)) {
      bodyGroups.set(bodyKey, { label, type: doc?.type || 'gc', rows: [] });
    }
    bodyGroups.get(bodyKey).rows.push({ ...result, rank: idx + 1 });
  });

  for (const [bodyKey, group] of bodyGroups) {
    list.appendChild(renderBodyGroup(bodyKey, group, terms));
  }
}

function renderBodyGroup(bodyKey, group, terms) {
  const li = document.createElement('li');
  li.className = `result-body-group ${group.type}`;
  li.dataset.bodyKey = bodyKey;

  const details = document.createElement('details');
  details.className = 'result-body-details';
  details.open = !state.collapsedDocGroups.has(bodyKey);
  details.addEventListener('toggle', () => {
    if (details.open) state.collapsedDocGroups.delete(bodyKey);
    else state.collapsedDocGroups.add(bodyKey);
  });

  const docCount = new Set(group.rows.map(r => r.p.docId)).size;
  const summary = document.createElement('summary');
  summary.innerHTML = `
    <div class="result-body-summary-main">
      ${sourceBadge(group.type)}
      <span class="result-body-summary-title">${escape(group.label)}</span>
    </div>
    <div class="result-body-summary-meta">
      <span class="match-count">${group.rows.length} ¶</span>
      <span class="folio">${docCount} doc${docCount === 1 ? '' : 's'}</span>
    </div>
  `;

  // Inner level: re-use the per-document group renderer.
  const innerList = document.createElement('ol');
  innerList.className = 'result-body-inner';
  const docMap = new Map();
  group.rows.forEach(r => {
    if (!docMap.has(r.p.docId)) docMap.set(r.p.docId, []);
    docMap.get(r.p.docId).push(r);
  });
  for (const [docId, rows] of docMap) {
    innerList.appendChild(renderResultGroup(docId, rows, terms));
  }

  details.appendChild(summary);
  details.appendChild(innerList);
  li.appendChild(details);
  return li;
}

function renderResultGroup(docId, rows, terms) {
  const doc = state.documents.get(docId);
  const li = document.createElement('li');
  li.className = `result-doc-group ${rows[0]?.p.type || ''}`;
  li.dataset.docId = docId;

  const details = document.createElement('details');
  details.className = 'result-doc-details';
  details.open = !state.collapsedDocGroups.has(docId);
  details.addEventListener('toggle', () => {
    if (details.open) state.collapsedDocGroups.delete(docId);
    else state.collapsedDocGroups.add(docId);
  });

  const badge = sourceBadge(rows[0]?.p.type);
  const bestScore = Math.max(...rows.map(r => r.score || 0));
  const scoreMeta = shouldShowRelevanceScore() && bestScore > 0
    ? `<span class="relevance-score">relevance ${bestScore.toFixed(1)}</span>`
    : '';

  const summary = document.createElement('summary');
  summary.innerHTML = `
    <div class="result-doc-summary-main">
      ${badge}
      <span class="result-doc-summary-title">${escape(formatDocHeadline(doc) || docId)}</span>
    </div>
    <div class="result-doc-summary-meta">
      <span class="folio">${doc?.year ?? ''}</span>
      <span class="sig">${escape(doc?.signature || '—')}</span>
      <span class="match-count">${rows.length} ¶</span>
      ${scoreMeta}
    </div>
  `;

  const nested = document.createElement('ol');
  nested.className = 'result-group-list';
  rows.forEach(({ p, rank }) => nested.appendChild(renderResult(p, rank, terms, { grouped: true })));

  details.appendChild(summary);
  details.appendChild(nested);
  li.appendChild(details);
  return li;
}

function scopeNotice() {
  const span = document.createElement('span');
  if (state.scope === 'jur') {
    span.innerHTML = ` <span class="badge badge-jur">JUR</span> · ${escape(jurTreatyLabel())} jurisprudence · ~98% of OHCHR JURIS.`;
  } else if (state.scope === 'sp') {
    span.innerHTML = ` Independent mandate-holder reports · all 46 thematic mandates.`;
  } else if (state.scope === 'rec') {
    const total = state.rec.facets?.total;
    const latest = state.rec.lastPublished ? ` · newest record ${escape(recHumanDate(state.rec.lastPublished))}` : '';
    span.innerHTML = ` <span class="badge badge-rec">REC</span> · Recommendations to States, OHCHR Universal Human Rights Index${total ? ` · ${total.toLocaleString()} records` : ''}${latest}. Served live, newest first.`;
  } else if (state.scope === 'all') {
    span.innerHTML = ` Mixed scope: General Comments + Jurisprudence + Special Procedures.`;
  }
  return span;
}

function renderResult(p, rank, terms, opts = {}) {
  p = viewPara(p);
  const doc = state.documents.get(p.docId);
  const sourceUrl = officialSourceUrl(doc);
  const profile = sourceProfile(p.type);
  const researchYear = documentResearchYear({ ...doc, type: p.type }) || p.year || '';
  const status = documentStatusDetails(doc);
  const li = document.createElement('li');
  li.className = `result fade-up ${p.type}${opts.grouped ? ' is-grouped-result' : ''}`;
  li.dataset.paraId = p.id;
  if (p.id === state.activeId) li.classList.add('is-active');

  const badge = sourceBadge(p.type);
  const sourceKindLabel = `<span class="source-kind-label" title="${escape(profile.legalCharacter)}">${escape(profile.label)}</span>`;
  const statusPill = status
    ? `<span class="docs-status legal-status-pill ${status.tone}" title="${escape(status.note)}">${escape(status.label)}</span>`
    : '';
  const dateText = documentDateText(doc, profile, researchYear, { full: false });
  const dateLabel = dateText
    ? `<span class="folio result-date-label">${escape(dateText)}</span>`
    : '';

  // OCR-provenance pill on the result headline. Shown when the
  // paragraph itself was OCR-recovered (per-¶ flag, since within an OCR
  // doc some pages may be text-layer extracted). Tooltip points users at
  // the issue tracker for residual character-level errors.
  const isOcrPara = p.sourceFormat === 'pdf_ocr'
    || (doc?.sourceFormat === 'pdf_ocr' && p.sourceFormat == null);
  const ocrPill = isOcrPara
    ? `<span class="ocr-pill" title="Recovered from a scanned PDF via OCR. Residual character-level errors may remain — click the title to open the document and use the “report issue” link to flag any. Cleanup: ~1,388 fixes applied (TSV-leak strip, letter-substitution sweep, mangled-word audit).">OCR</span>`
    : '';

  const decisionLine = p.type === 'jur' && jurDecisionSummary(doc)
    ? `<span class="jur-decision-line" title="${escape(jurDecisionSummary(doc, { full: true }))}">${escape(jurDecisionSummary(doc))}</span>`
    : '';
  const recLine = p.type === 'rec' ? recResultLine(p) : '';
  const labelChips = (p.labels || []).slice(0, 4).map(l => `<span class="chip">${escape(l)}</span>`).join('');
  const committeeChips = p.committees.map(c => `<span class="chip ${p.type === 'rec' ? 'rec-chip' : isSp(c) ? 'sp-chip' : p.type === 'jur' ? 'jur-chip' : ''}">${escape(c)}</span>`).join('');

  const headline = opts.grouped
    ? `
        ${badge}
        ${sourceKindLabel}
        ${statusPill}
        ${decisionLine}
        ${recLine}
        ${ocrPill}
        ${enOnlyBadge(p)}
        <span class="folio">MATCHED PARAGRAPH</span>
        <span class="result-spacer"></span>
        ${dateLabel}
      `
    : `
        ${badge}
        ${sourceKindLabel}
        ${statusPill}
        ${decisionLine}
        ${recLine}
        ${ocrPill}
        ${enOnlyBadge(p)}
        <span class="result-doc">${escape(formatDocHeadline(doc) || p.docId)}</span>
        <span class="result-spacer"></span>
        ${dateLabel}
      `;

  // v19.62: always build the snippet locally via smartSnippet so result cards
  // obey KWIC_TRUNCATE — paragraphs at or below the threshold render in full,
  // longer ones get a sentence-snapped KWIC window with an Expand button. The
  // API still returns a 24-token FTS5 snippet() string in `opts.snippetHtml`
  // (kept for backwards compat / wire format), but it's intentionally ignored
  // here: that window is too tight for legal research, and p.text already
  // carries the full paragraph. smartSnippet's _findBestCluster gives an
  // equivalent best-match window when truncation is needed.
  // SmartSnippet receives marker-stripped text so [[fn:N]] tokens never
  // appear in snippets. The full marker text is only used inside the
  // documents reader.
  const bareText = stripFnMarkers(p.text);
  // v19.56.8: pass an `annotate` callback so smartSnippet inserts
  // treaty-article-ref buttons BEFORE the highlight marks land. Without
  // this the same "article 6" appears unlinked in the result list (only
  // the dossier annotated it). Click handler is wired by setupResultDelegation
  // below — same showTreatyPopover that powers Search dossier + Documents.
  const snippet = smartSnippet(bareText, terms, {
    annotate: (escapedHtml) =>
      annotateTreatyText(escapedHtml, doc?.committee, p?.citedArticles),
  });
  const kwicBadge = snippet.isKwic
    ? `<span class="kwic-badge" title="Keyword-in-context · paragraph is long — click Expand to read in full">◎ KWIC · ${snippet.fullLen.toLocaleString()} chars</span>`
    : '';
  // Truncated rows get an inline expand toggle; "Expand all" fires it
  // in batch. The button is omitted when the API already sent a pre-trimmed
  // snippet (the server snippet is intentionally opaque — we don't have the
  // full text to show here in a meaningful way without an extra round-trip).
  const isTruncated = snippet.isTruncated;
  const expandBtnHtml = isTruncated
    ? `<button class="result-expand-btn" type="button" aria-expanded="false"
               title="Show the full paragraph text">Expand ▾ <span class="result-expand-count">${snippet.fullLen.toLocaleString()} chars</span></button>`
    : '';

  // Detect "match in citation" — query term hit only inside a
  // footnote (visible snippet wouldn't show why). Show a small pill so the
  // user understands the match without opening the doc.
  // Only flag "match in citation" when the user has footnote-search
  // enabled. With the toggle OFF the index never returns footnote-only hits,
  // and showing the pill would be misleading.
  const matchInFn = state.searchInFootnotes !== false
    && p.footnotes && p.footnotes.length
    && hasFootnoteMatch(p, terms || [])
    && !(terms || []).some(t => bareText.toLowerCase().includes(String(t).toLowerCase()));
  const fnMatchPill = matchInFn
    ? `<span class="match-in-citation" title="Search term matched a footnote citation, not the paragraph body">◇ match in citation</span>`
    : '';

  // Workspace state for this paragraph (B1/B2/B3 indicators)
  const isBookmarked = bmHas(p.id);
  const isPinned = pinHas(p.id);
  const hasNote = noteHas(p.id);

  li.innerHTML = `
    <div class="result-margin">
      <div class="result-rank">№ ${String(rank).padStart(2, '0')}</div>
      ${p.n != null ? `<div class="result-pn">¶${p.n}</div>` : ''}
    </div>
    <div class="result-body">
      <div class="result-headline">
        ${headline}
        ${kwicBadge}
        ${fnMatchPill}
      </div>
      <p class="result-text${snippet.isKwic ? ' is-kwic' : ''}">${snippet.html}</p>
      ${expandBtnHtml}
      <div class="result-meta">
        ${committeeChips}
        ${labelChips}
        ${p.type === 'rec' ? recThemeChips(p) : ''}
      </div>
    </div>
    <div class="result-aside">
      <div class="folio">Source</div>
      <div class="sig">${
        sourceUrl
          ? `<a class="sig-link" href="${escape(sourceUrl)}" target="_blank" rel="noopener" title="Open official UN source" data-no-dossier="1">${escape(doc?.signature || '—')} <span class="sig-arrow" aria-hidden="true">↗</span></a>`
          : escape(doc?.signature || '—')
      }</div>
      <div class="result-marks">
        <button class="ws-mark ws-mark-bm ${isBookmarked ? 'on' : ''}" type="button"
                data-ws="bm" title="${isBookmarked ? 'Bookmarked' : 'Bookmark'}">${isBookmarked ? '★' : '☆'}</button>
        <button class="ws-mark ws-mark-pin ${isPinned ? 'on' : ''}" type="button"
                data-ws="pin" title="${pinHas(p.id) ? 'Pinned for compare' : 'Pin for compare'}">📌</button>
        <button class="ws-mark ws-mark-cite" type="button"
                data-ws="cite" title="Copy citation in your default format (change default in dossier ‟ menu)">”</button>
        ${hasNote ? '<span class="ws-mark ws-mark-note" title="You have a note on this paragraph" aria-hidden="true">✎</span>' : ''}
      </div>
    </div>
  `;
  // Expand/collapse a truncated paragraph snippet.
  // stopPropagation() keeps the li click-to-dossier handler from firing.
  if (isTruncated) {
    const expandBtnEl = li.querySelector('.result-expand-btn');
    expandBtnEl?.addEventListener('click', (e) => {
      e.stopPropagation();
      const textEl = li.querySelector('.result-text');
      if (!textEl) return;
      const expanded = expandBtnEl.classList.contains('is-expanded');
      if (expanded) {
        textEl.innerHTML = snippet.html;
        expandBtnEl.classList.remove('is-expanded');
        textEl.classList.remove('is-expanded');   // v19.43-fix17: drop mobile line-clamp release
        expandBtnEl.setAttribute('aria-expanded', 'false');
        expandBtnEl.innerHTML = `Expand ▾ <span class="result-expand-count">${snippet.fullLen.toLocaleString()} chars</span>`;
      } else {
        textEl.innerHTML = highlight(bareText, terms);
        expandBtnEl.classList.add('is-expanded');
        textEl.classList.add('is-expanded');      // v19.43-fix17: lift mobile line-clamp
        expandBtnEl.setAttribute('aria-expanded', 'true');
        expandBtnEl.textContent = 'Collapse ▴';
      }
    });
  }

  li.addEventListener('click', (e) => {
    // Source-symbol link → opens un.org in a new tab, doesn't
    // touch the active paragraph. The browser handles the navigation;
    // we just need to bail before setActive so the dossier doesn't
    // also flip while the user is just chasing a citation.
    if (e.target.closest('.sig-link[data-no-dossier="1"]')) {
      e.stopPropagation();
      return;
    }
    // v19.56.8: treaty article-reference inside the snippet → open the
    // treaty popover, swallow further handling so the row doesn't
    // also "open dossier" on the same click.
    const tArt = e.target.closest('button.treaty-article-ref');
    if (tArt) {
      e.stopPropagation();
      e.preventDefault();
      showTreatyPopover(tArt);
      return;
    }
    // Workspace marks click: don't open the dossier, just toggle the action
    const wsBtn = e.target.closest('.ws-mark[data-ws]');
    if (wsBtn) {
      e.stopPropagation();
      if (wsBtn.dataset.ws === 'bm') bmToggle(p.id);
      else if (wsBtn.dataset.ws === 'pin') pinToggle(p.id);
      else if (wsBtn.dataset.ws === 'cite') {
        // One-click cite — copies in the user's preferred format
        // (default 'unfn', set via the dossier-toolbar / docs-drawer
        // popover). No popover here; mid-panels are for action, not
        // choice. Tooltip on the button reflects the current pref.
        copyCiteWithPref(wsBtn, p);
        return;                                  // don't repaint marks
      }
      // Re-paint just this row's marks instead of the whole list
      const updated = renderResult(p, rank, terms, opts);
      li.replaceWith(updated);
      // Also refresh dossier if it's currently showing this paragraph
      if (state.activeId === p.id) paintDossier();
      return;
    }
    setActive(p.id);
  });
  // a11y (audit High): the row opens the dossier — the app's core Search
  // interaction — but was mouse-only. Make it keyboard-operable. We don't
  // give the <li> role="button" because it contains real buttons/links
  // (sig-link, ws-marks), which would be an invalid nested-interactive
  // pattern; instead the row is focusable and Enter/Space activate it,
  // but only when focus is on the row itself (child controls keep their
  // own keys).
  li.tabIndex = 0;
  li.addEventListener('keydown', (e) => {
    if (e.target !== li) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      setActive(p.id);
    }
  });
  return li;
}

function isSp(committee) {
  // Special Procedures committee labels: Special Rapporteurs (SR …),
  // Independent Experts (IE …) and Working Groups (WG …). All carry
  // type 'sp' in the data; this label test buckets them into the SP
  // rail / SP scope. (Pre-v20 this only matched "SR " — the IE/WG
  // mandates added in the 46-mandate push were mis-filed as treaty
  // bodies until this was broadened.)
  return committee.startsWith('SR ') || committee.startsWith('IE ')
      || committee.startsWith('WG ') || committee.startsWith('SSR');
}

function sourceBadge(type) {
  if (type === 'jur') return '<span class="badge badge-jur">JUR</span>';
  if (type === 'sp') return '<span class="badge badge-sp">SP</span>';
  if (type === 'rec') return '<span class="badge badge-rec">REC</span>';
  return '<span class="badge badge-gc">GC</span>';
}

function setActive(id) {
  // Opening a new paragraph resets the section-expand
  // toggle. The "Show entire section" disclosure is per-active-¶, not
  // a global preference.
  if (state.activeId !== id) state.dossierExpanded = false;
  state.activeId = id;
  $$('.result').forEach(el => {
    el.classList.toggle('is-active', el.dataset.paraId === id);
  });

  const paintActive = () => {
    if (state.activeId !== id) return;
    if (isMobileViewport()) setTimeout(() => {
      if (state.activeId === id) paintDossier();
    }, 0);
    else paintDossier();
  };

  // API search hits intentionally carry only the paragraph fields needed for
  // the result list. SP footnote bodies live in the static committee shard,
  // so hydrate the full record before opening the dossier. Otherwise the
  // `[[fn:N]]` marker renders but its popover has no text.
  const apiPara = state.paragraphById.get(id);
  // A JUR hit only needs its shard when it actually carries footnote
  // markers and the case has a shard to load; everything else paints at once.
  const jurNeedsShard = apiPara?.type === 'jur' && apiPara._apiOnly
    && /\[\[fn:\d+\]\]/.test(apiPara.text || '')
    && Boolean(state.documents.get(apiPara.docId)?.shardId);
  if ((apiPara?.type === 'sp' && apiPara._apiOnly) || jurNeedsShard) {
    const doc = state.documents.get(apiPara.docId);
    document.body.classList.remove('dossier-collapsed');
    const host = $('#dossier');
    if (host) host.innerHTML = '<div class="docs-reader-loading" id="dossier-hydrating">Loading paragraph context and citations…</div>';
    // JUR hits carry `[[fn:N]]` markers but no footnote bodies either —
    // those live in the case's shard, so pull it the same way.
    const hydration = apiPara.type === 'jur'
      ? loadJurShard(doc.shardId)
      : (doc?.shardId ? loadSpShard(doc.shardId) : ensureSpCorpusReady());
    hydration.then(paintActive).catch((e) => {
      console.warn('[sp dossier hydration failed]', e);
      if (state.activeId === id && host) {
        host.innerHTML = '<div class="docs-reader-loading">Couldn’t load this report’s citations. Please reopen the paragraph to retry.</div>';
      }
    });
  } else {
    paintActive();
  }
  updateDocumentTitle();
  scheduleUrlUpdate();
}

// Resolve the dossier context window for the active
// paragraph. Returns up to N preceding and N following paragraphs
// within the SAME section in the same document. If the active ¶ is a
// preamble or has no section info (JUR/SP, or older docs), the
// context degrades gracefully — preamble shows alone, sectionless
// docs use a doc-wide ±N window without claiming a section boundary.
function getDossierContext(active, { window: WIN = 2, expanded = false } = {}) {
  if (!active) return null;

  // Preamble paragraphs are isolated by design — no "before/after"
  // since they sit outside the numbered sequence.
  if (active.isPreamble) {
    return {
      prev: [], active, next: [],
      section: null, totalInSection: 1,
      activeIdxInSection: 0, canExpand: false, expanded: false,
      hasSection: false, isPreamble: true,
    };
  }

  // Pull all paragraphs in this document. state.paragraphs covers GC
  // entirely; for JUR/SP rows that came via API we also check the id
  // map (which is hydrated by adaptApiHit). isPreamble entries are
  // excluded so the context window doesn't spill into the preamble.
  const docParas = [];
  for (const p of state.paragraphs) {
    if (p.docId === active.docId && !p.isPreamble) docParas.push(p);
  }
  if (!docParas.length) {
    // Fallback for API-hydrated paragraphs not in state.paragraphs.
    for (const p of state.paragraphById.values()) {
      if (p.docId === active.docId && !p.isPreamble) docParas.push(p);
    }
  }
  // Sort by paragraph index (idx > n > 0) for stable ordering.
  docParas.sort((a, b) => (a.idx ?? a.n ?? 0) - (b.idx ?? b.n ?? 0));

  const activeIdx = docParas.findIndex(p => p.id === active.id);
  if (activeIdx === -1) {
    return { prev: [], active, next: [], section: active.section || null,
             totalInSection: 1, activeIdxInSection: 0, canExpand: false,
             expanded: false, hasSection: !!active.section, isPreamble: false };
  }

  // Section identity: paragraphs share a section iff their section
  // arrays/strings are identical. Empty/missing section is its own
  // bucket — paragraphs without sections cluster together.
  const sectionKey = (p) => Array.isArray(p.section)
    ? p.section.join('§')
    : (p.section || '');
  const myKey = sectionKey(active);
  const hasSection = myKey !== '';

  // Find the section bounds by walking outward from active until the
  // sectionKey changes.
  let sectionStart = activeIdx;
  while (sectionStart > 0 && sectionKey(docParas[sectionStart - 1]) === myKey) sectionStart--;
  let sectionEnd = activeIdx;
  while (sectionEnd < docParas.length - 1 && sectionKey(docParas[sectionEnd + 1]) === myKey) sectionEnd++;
  const totalInSection = sectionEnd - sectionStart + 1;

  // For sectionless docs (JUR/SP/legacy), don't claim a section
  // boundary — fall back to a doc-wide window of ±WIN that doesn't
  // expose "Show entire section" (which would mean "the whole doc").
  const fromIdx = expanded
    ? sectionStart
    : Math.max(hasSection ? sectionStart : 0, activeIdx - WIN);
  const toIdx = expanded
    ? sectionEnd
    : Math.min(hasSection ? sectionEnd : docParas.length - 1, activeIdx + WIN);

  const prev = docParas.slice(fromIdx, activeIdx);
  const next = docParas.slice(activeIdx + 1, toIdx + 1);

  return {
    prev, active, next,
    section: active.section || null,
    totalInSection,
    activeIdxInSection: activeIdx - sectionStart,
    // Only offer "Show entire section" when (a) there IS a real
    // section, (b) it's not already fully shown, (c) we're not
    // already expanded.
    canExpand: hasSection && !expanded
            && totalInSection > (prev.length + 1 + next.length),
    expanded,
    hasSection,
    isPreamble: false,
  };
}

// After a workspace toggle, repaint the per-result marks (☆/📌/✎)
// so they reflect the new state without re-rendering the whole list.
function refreshResultMarks(paraId) {
  const li = document.querySelector(`.result[data-para-id="${CSS.escape(paraId)}"]`);
  if (!li) return;
  const aside = li.querySelector('.result-marks');
  if (!aside) return;
  const isBM = bmHas(paraId);
  const isPin = pinHas(paraId);
  const hasNote = noteHas(paraId);
  aside.innerHTML = `
    <button class="ws-mark ws-mark-bm ${isBM ? 'on' : ''}" type="button" data-ws="bm" title="${isBM ? 'Bookmarked' : 'Bookmark'}">${isBM ? '★' : '☆'}</button>
    <button class="ws-mark ws-mark-pin ${isPin ? 'on' : ''}" type="button" data-ws="pin" title="${isPin ? 'Pinned for compare' : 'Pin for compare'}">📌</button>
    <button class="ws-mark ws-mark-cite" type="button" data-ws="cite" title="Copy citation in your default format (change default in dossier ‟ menu)">”</button>
    ${hasNote ? '<span class="ws-mark ws-mark-note" title="You have a note on this paragraph" aria-hidden="true">✎</span>' : ''}
  `;
}

// Per-URL <title> so deep-linked pages get distinct titles in search results
// and browser history. Without this, Googlebot indexes every ?p=… URL with
// the same homepage title.
const BASE_TITLE = 'UN Human Rights Database (UNHRDB) · paragraph-level search of UN human rights law';
function updateDocumentTitle() {
  // v19.6 (B1): when the docs reader is active, the open document's
  // title takes precedence over the search-side activeId. The docs
  // reader has its own active-paragraph state (state.docsActiveDocId
  // / docsActiveParaId) — without this branch, the tab title still
  // shows whatever was last open in the search dossier.
  if (state.view === 'documents' && state.docsActiveDocId) {
    const doc = state.documents.get(state.docsActiveDocId);
    const docTitle = (state.lang === 'es' && doc?.nameShortEs) || doc?.nameShort || doc?.name || state.docsActiveDocId;
    document.title = `${docTitle} · UN Human Rights Database`;
    return;
  }
  const para = state.activeId ? state.paragraphById.get(state.activeId) : null;
  if (para) {
    const doc = state.documents.get(para.docId);
    const docTitle = (state.lang === 'es' && doc?.nameShortEs) || doc?.nameShort || doc?.name || para.docId;
    document.title = `${docTitle} · UN Human Rights Database`;
    return;
  }
  if (state.query) {
    document.title = `${state.query} · UN Human Rights Database`;
    return;
  }
  document.title = BASE_TITLE;
}

// ─────────── Metadata-quality feedback (jurisprudence) ───────────
// Anonymous, one-click signal so users can flag inaccurate enriched
// metadata (case name, parties, articles, etc.). Posts to /api/feedback
// fire-and-forget; the user's vote is also remembered locally so the
// strip doesn't keep nagging them on a doc they already rated.
function metaVoteGet(docId) {
  return _lsGet(_LS.metaVote, {})[docId] || null;
}
function metaVoteSet(docId, vote) {
  const all = _lsGet(_LS.metaVote, {});
  if (vote == null) delete all[docId];
  else all[docId] = vote;
  _lsSet(_LS.metaVote, all);
}
function renderMetaFeedbackStrip(docId) {
  if (!docId) return '';
  const prior = metaVoteGet(docId);
  if (prior === 'ok') {
    return `
      <div class="meta-feedback" data-doc-id="${escape(docId)}">
        <span class="meta-feedback-thanks">Thanks — you marked this metadata as accurate.</span>
        <button type="button" class="meta-feedback-btn" data-meta-vote="reset"
                title="Undo your vote">undo</button>
      </div>`;
  }
  if (prior === 'bad') {
    return `
      <div class="meta-feedback" data-doc-id="${escape(docId)}">
        <span class="meta-feedback-thanks">Thanks — flagged for review.</span>
        <button type="button" class="meta-feedback-btn" data-meta-vote="add-note"
                title="Add a one-line note describing the issue">add note</button>
        <button type="button" class="meta-feedback-btn" data-meta-vote="reset"
                title="Undo your vote">undo</button>
      </div>`;
  }
  return `
    <div class="meta-feedback" data-doc-id="${escape(docId)}">
      <span class="meta-feedback-prompt">Metadata accurate?</span>
      <button type="button" class="meta-feedback-btn" data-meta-vote="ok"
              aria-label="Looks accurate" title="Anonymous quick vote — no contact info collected">👍 looks right</button>
      <button type="button" class="meta-feedback-btn" data-meta-vote="bad"
              aria-label="Flag inaccuracy" title="Anonymous quick flag — opens an optional note field">👎 flag</button>
    </div>`;
}

async function postMetaVote(docId, vote, note) {
  const body = {
    kind: 'data',
    message: vote === 'ok'
      ? `Metadata confirmed accurate (anonymous quick vote)${note ? ' — ' + note : ''}`
      : `Metadata flagged as inaccurate (anonymous quick vote)${note ? ' — ' + note : ''}`,
    contact: null,
    docId,
    paraId: null,
  };
  try {
    await fetch(`${API_BASE}/api/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      // Keep the vote anonymous and unblocking — fire and forget.
      keepalive: true,
    });
  } catch (e) {
    // Server may be unreachable (preview/offline). The local vote is
    // still recorded so the user sees their choice acknowledged.
    console.warn('[meta-vote] post failed:', e?.message || e);
  }
}

function paintDossier() {
  const host = $('#dossier');
  // Collapse dossier to a thin rail when there's no active
  // paragraph. Reclaims ~30% of horizontal width on first paint so the
  // result list can breathe. The rail keeps a small "case note"
  // affordance so users know what'll appear when they click a result.
  document.body.classList.toggle('dossier-collapsed', !state.activeId);
  if (!state.activeId) {
    host.innerHTML = `
      <div class="dossier-rail" title="Click any paragraph to see its document context here">
        <span class="folio garnet">CASE NOTE</span>
      </div>`;
    return;
  }
  // JUR paragraphs come from the API and live ONLY in
  // state.paragraphById (hydrated by runSearchViaApi → adaptApiHit).
  // state.paragraphs is just the local GC corpus, so a `.find()` against
  // it returns nothing for JUR rows and the dossier silently bails —
  // user clicks a JUR result and nothing opens. Look up via the id-map
  // first; fall back to the local array for any code path that wrote
  // there but not into the map.
  const para = state.paragraphById.get(state.activeId)
            || state.paragraphs.find(p => p.id === state.activeId);
  if (!para) return;
  const vpara = viewPara(para);      // display copy: Spanish text in ES mode
  const doc = state.documents.get(para.docId);
  if (state.view === 'search') updateScholarlyMeta(doc);
  queueMicrotask(() => fillDossierCitations(doc));
  queueMicrotask(() => paintRelatedForParagraph($('#dossier-related'), para, { collapsed: true }));
  const sourceUrl = officialSourceUrl(doc);
  const isSpDoc = para.type === 'sp';
  const isJurDoc = para.type === 'jur';
  const isRecDoc = para.type === 'rec';
  const profile = sourceProfile(para.type);
  const ast = parseQuery(state.query);
  const terms = ast ? leafTermsForHighlight(ast).map(t => t.value) : [];

  // Articles + abstract hidden until manual verification of the v8 metadata
  // pass — see TODO_LATER.md "Articles & abstracts under review". Both fields
  // remain in the metadata; we just don't surface them in the dossier.
  const articlesHtml = '';
  const status = documentStatusDetails(doc);
  const statusHtml = status
    ? `<div class="dossier-dp"><div class="folio">Status</div><div class="v">${escape(status.label)}${doc.supersededBy ? ` → ${escape(doc.supersededBy)}` : ''}</div></div>`
    : '';
  const statusWarningHtml = legalStatusWarningHtml(doc, 'dossier-status-warning');
  const abstractHtml = '';
  // Folio kind — for jurisprudence include the treaty so it reads as
  // "JURISPRUDENCE · CEDAW · PREVIEW" and pin a colourful outcome badge
  // next to it (e.g. " · VIOLATION FOUND ").
  const dossierKind = isJurDoc
    ? `JURISPRUDENCE · ${escape(doc?.treaty || 'TREATY BODY')}`
    : isRecDoc
      ? `${escape(String(para.recType || 'RECORD').toUpperCase())} · ${escape(doc?.committee || 'UHRI')}`
      : isSpDoc
        ? 'MANDATE REPORT'
        : 'GENERAL COMMENT';
  const actorLabel = isJurDoc ? 'Treaty body' : isRecDoc ? 'Mechanism' : isSpDoc ? 'Mandate' : 'Committee';

  // JUR-only outcome badge — sits inside the folio line so users see the
  // case disposition before the title.
  const outcomeBadge = (isJurDoc && doc?.outcome)
    ? `<span class="outcome-badge outcome-${escape(doc.outcome)}">${escape(formatOutcome(doc.outcome))}</span>`
    : '';

  // JUR-only metadata-confidence pill. All three tiers render (v19.63);
  // the PDF/OCR provenance flag demotes to low even if the front-matter
  // parse looked clean.
  const isOcr = doc?.sourceFormat === 'pdf_ocr';
  const conf = isJurDoc ? doc?.metadataConfidence : null;
  // v19.63 (P2 audit): the pill now also renders for HIGH confidence.
  // Showing provenance only when it's bad made clean cases look
  // unvetted — a quiet "High ✓" tells the lawyer the metadata
  // provenance was checked and is trustworthy.
  const confTone = conf === 'low' || isOcr ? 'low'
    : (conf === 'medium' ? 'medium'
    : (conf === 'high' ? 'high' : null));
  const confLabel = confTone === 'low'
    ? (isOcr ? 'OCR · verify' : 'Low confidence · verify')
    : (confTone === 'medium' ? 'Medium confidence'
    : (confTone === 'high' ? 'High confidence ✓' : ''));
  const confTitle = confTone === 'low'
    ? 'Metadata extraction confidence is LOW. Verify case name, parties, and articles against the source PDF before citing.'
    : (confTone === 'medium'
        ? 'Metadata extraction confidence is medium. Spot-check fields against the source PDF for sensitive uses.'
        : (confTone === 'high'
            ? 'Metadata extraction confidence is high — fields were parsed from a clean text layer.'
            : ''));
  const confidencePill = (isJurDoc && confTone)
    ? `<span class="meta-confidence-pill meta-confidence-${confTone}" title="${escape(confTitle)}">${escape(confLabel)}</span>`
    : '';

  // JUR-only Articles cited — chip strip in the grid.
  // v19.50: relabelled "Mentioned in decision text" to make the
  // distinction with "Articles invoked" (= claimed by the author in the
  // case header) discoverable. Also sanitises out malformed values
  // produced by the OHCHR-JURIS ingest parsing bug ("Art. 319450" etc.).
  const articlesCitedSan = sanitizeArticleList(doc?.articlesCited);
  const articlesCitedHtml = (isJurDoc && articlesCitedSan.length)
    ? `<div class="dossier-dp dossier-dp-wide"><div class="folio" title="Article references extracted from the decision body — useful for full-text discovery, but unverified.">Mentioned in decision text</div><div class="v">${
        articlesCitedSan.map(a => `<span class="dossier-chip">${escape(a)}</span>`).join(' ')
      }</div></div>`
    : '';

  // JUR-only Concerned groups (case-level labels) — small chip strip.
  const caseLabelsHtml = (isJurDoc && Array.isArray(doc?.caseLabels) && doc.caseLabels.length)
    ? `<div class="dossier-dp dossier-dp-wide"><div class="folio">Concerned groups</div><div class="v">${
        doc.caseLabels.map(l => `<span class="dossier-chip dossier-chip-soft">${escape(l)}</span>`).join(' ')
      }</div></div>`
    : '';

  // JUR-only enriched front-matter metadata. Sourced from OHCHR raw files
  // and the Minnesota Human Rights Library authority layer. Each row only
  // appears when the field is non-empty in the document.
  const submittedByHtml = (isJurDoc && (doc?.submittedByClean || doc?.submittedBy))
    ? `<div class="dossier-dp dossier-dp-wide"><div class="folio">Submitted by</div><div class="v">${
        escape(doc.submittedByClean || doc.submittedBy)
      }${doc.representation ? ` <span class="dossier-rep">(${escape(doc.representation)})</span>` : ''}</div></div>`
    : '';

  const subjectMatterHtml = (isJurDoc && doc?.subjectMatter)
    ? `<div class="dossier-dp dossier-dp-wide"><div class="folio">Subject matter</div><div class="v">${
        escape(Array.isArray(doc.subjectMatter) ? doc.subjectMatter.join('; ') : doc.subjectMatter)
      }</div></div>`
    : '';

  const substantiveIssuesHtml = (isJurDoc && Array.isArray(doc?.substantiveIssues) && doc.substantiveIssues.length)
    ? `<div class="dossier-dp dossier-dp-wide"><div class="folio">Substantive issues</div><div class="v">${
        doc.substantiveIssues.map(s => `<span class="dossier-chip dossier-chip-soft">${escape(s)}</span>`).join(' ')
      }</div></div>`
    : '';

  const proceduralIssuesHtml = (isJurDoc && Array.isArray(doc?.proceduralIssues) && doc.proceduralIssues.length)
    ? `<div class="dossier-dp dossier-dp-wide"><div class="folio">Procedural issues</div><div class="v">${
        doc.proceduralIssues.map(s => `<span class="dossier-chip dossier-chip-soft">${escape(s)}</span>`).join(' ')
      }</div></div>`
    : '';

  // Articles INVOKED — what the complainant alleged was violated, taken
  // from the case header (front matter). Authoritative for what the
  // case is "about". Distinct from "Mentioned in decision text" above
  // (which is a noisier full-text extraction).
  //
  // v19.50: handle two failure modes. (1) Some `*ArticlesParsed` entries
  // are bare strings ('OP1 Art. 2') instead of objects — those produced
  // "Art. undefined" chips because formatArt() tried to read `.article`
  // off a string. We now coerce strings into a synthetic object. (2) An
  // entry with no `article` field (still possible from older ingests)
  // is dropped rather than rendered as "Art. undefined".
  const formatArt = (a) => {
    if (typeof a === 'string') return a;            // already-formatted upstream
    if (!a || !a.article) return null;              // skip undefined / malformed
    let s = `Art. ${a.article}`;
    if (a.paragraph) s += `(${a.paragraph}${a.subparagraph ? ')(' + a.subparagraph : ''})`;
    else if (a.subparagraph) s += `(${a.subparagraph})`;
    return s;
  };
  const allArticles = [
    ...(doc?.covenantArticlesParsed || []),
    ...(doc?.conventionArticlesParsed || []),
    ...(doc?.optionalProtocolArticlesParsed || []),
  ];
  const articlesInvokedRendered = allArticles
    .map(a => ({ raw: a, label: formatArt(a) }))
    .filter(x => x.label);
  const articlesInvokedHtml = (isJurDoc && articlesInvokedRendered.length)
    ? `<div class="dossier-dp dossier-dp-wide"><div class="folio" title="Articles the complainant alleged were violated — taken from the case header. Authoritative for what the case is about.">Invoked by complainant</div><div class="v">${
        articlesInvokedRendered.map(({ raw, label }) =>
          `<span class="dossier-chip" title="${escape((raw && raw.instrument) || '')}">${escape(label)}</span>`
        ).join(' ')
      }</div></div>`
    : '';

  // Country first when it's a case (the "where did this happen" anchor),
  // then outcome (already on a badge), then communication / adoption dates.
  // v15: S/M/L font-size controls live in the folio strip alongside the
  // outcome badge. Persisted preference is restored at boot.
  const currentFont = _lsGet(_LS.dossierFont, 'L');
  const fontControls = `
    <div class="dossier-font-controls" role="group" aria-label="Dossier text size">
      ${['S','M','L'].map(k => `
        <button type="button" data-font-key="${k}"
                class="${k === currentFont ? 'is-active' : ''}"
                title="Text size ${k === 'S' ? '— small' : k === 'L' ? '— large (default)' : '— medium'}">${k}</button>
      `).join('')}
    </div>`;

  // App-shell drawer. The dossier is now a column flex
  // container with a sticky header (× + folio + badges) and a sticky
  // footer (primary cite CTA + secondary icons + more menu). The
  // middle .dossier-body owns scroll. Replaces the old loose-toolbar
  // layout where 7 equally-weighted icons crowded the bottom and ×
  // collided with S/M/L in the top-right corner.
  const prefFmtKey = getPrefCiteFmt();
  const prefFmt    = CITE_FORMATS.find(f => f.key === prefFmtKey) || CITE_FORMATS[0];

  host.innerHTML = `
    <header class="dossier-header">
      <div class="dossier-header-meta">
        <span class="folio garnet dossier-kind">${dossierKind}</span>
        ${outcomeBadge}
        ${confidencePill}
      </div>
      <button type="button" id="dossier-close" class="dossier-close"
              title="Close dossier (Esc)" aria-label="Close dossier">×</button>
    </header>
    <div class="dossier-body">
    <h3 class="dossier-title">${escape(displayDocTitle(doc) || para.docId)}</h3>
    <div class="dossier-sig">${
      sourceUrl
        ? `<a class="dossier-sig-link" href="${escape(sourceUrl)}" target="_blank" rel="noopener" title="Open official UN source">${escape(doc?.signature || '—')} <span class="dossier-sig-arrow" aria-hidden="true">↗</span></a>`
        : escape(doc?.signature || '')
    }${
      (isJurDoc || isRecDoc) && doc?.country ? ` · <span class="dossier-country">${escape(doc.country)}${doc?.countryCode ? ` <span class="country-code mono">${escape(doc.countryCode)}</span>` : ''}</span>` : ''
    }</div>
    ${statusWarningHtml}
    ${currentRelationshipHtml(doc, 'dossier-relationship')}
    ${abstractHtml}
    <div class="dossier-grid">
      ${isRecDoc ? recDossierGridHtml(doc, para) : isJurDoc
        ? `
          <div class="dossier-dp"><div class="folio">${escape(profile.dateLabel)}</div><div class="v">${escape(doc?.adoptionDate || '—')}</div></div>
          <div class="dossier-dp"><div class="folio">Communication</div><div class="v">${doc?.communicationYear ?? doc?.year ?? '—'}</div></div>
          <div class="dossier-dp"><div class="folio">Treaty body</div><div class="v">${escape(doc?.committees?.join(' · ') || doc?.treaty || '—')}</div></div>
          <div class="dossier-dp"><div class="folio">Paragraphs</div><div class="v">${doc?.paragraphCount ?? '—'}</div></div>
          <div class="dossier-dp"><div class="folio">Citations</div><div class="v" id="dossier-cites" data-para="${escape(state.activeId || '')}">…</div></div>
          ${'' /* v19.15: section moved to a breadcrumb above the quote — see dossier-breadcrumb. */}
          ${articlesInvokedHtml}
        `
        : `
          <div class="dossier-dp"><div class="folio">${escape(profile.dateLabel)}</div><div class="v">${escape(doc?.adoptionDate || '—')}</div></div>
          <div class="dossier-dp"><div class="folio">${actorLabel}</div><div class="v">${escape(doc?.committees?.join(' · ') || '—')}</div></div>
          <div class="dossier-dp"><div class="folio">Paragraphs</div><div class="v">${doc?.paragraphCount ?? '—'}</div></div>
          <div class="dossier-dp"><div class="folio">Citations</div><div class="v" id="dossier-cites" data-para="${escape(state.activeId || '')}">…</div></div>
          ${articlesHtml}
          ${statusHtml}
          ${isSpDoc && doc?.mandate ? `<div class="dossier-dp"><div class="folio">Mandate holder</div><div class="v accent">${escape(doc.mandate)}</div></div>` : ''}
          ${isSpDoc && doc?.presented ? `<div class="dossier-dp"><div class="folio">Presented</div><div class="v">${escape(doc.presented)}</div></div>` : ''}
        `}
    </div>
    ${(() => {
      // v19.63 (P1 audit): JUR long-tail metadata lives behind a
      // disclosure. Ten always-open rows (Submitted by, Subject matter,
      // Substantive/Procedural issues, …) pushed the actual paragraph —
      // the thing the user clicked to read — below the fold. The case
      // essentials (dates, body, articles invoked, outcome badge) stay
      // visible above; everything descriptive collapses here.
      if (!isJurDoc) return '';
      const more = [submittedByHtml, subjectMatterHtml, substantiveIssuesHtml,
                    proceduralIssuesHtml, articlesCitedHtml, caseLabelsHtml]
        .filter(Boolean);
      if (!more.length) return '';
      return `<details class="dossier-meta-more">
        <summary class="folio">Case details (${more.length} more field${more.length === 1 ? '' : 's'})</summary>
        <div class="dossier-grid dossier-grid-more">${more.join('')}</div>
      </details>`;
    })()}
    ${(() => {
      // Context-aware blockquote. Shows the active
      // paragraph plus up to ±2 surrounding paragraphs within the same
      // section. Surrounding ¶s are dimmed and slightly smaller; the
      // active ¶ keeps full size + a garnet left rule. A "Show entire
      // section" disclosure expands to the full section when it has
      // more paragraphs than the default window.
      // On mobile (<900 px), skip the context block to
      // keep the dossier DOM small. Phones don't have the horizontal
      // budget for sibling-paragraph context anyway, and the heavy
      // DOM mutation of mounting a full-screen overlay + 5 ¶ of
      // formatted text was OOM-crashing iOS Safari on first tap.
      // v19.56.8: order swapped — render WITHOUT highlight terms first
      // so annotateTreatyText sees clean "article N" patterns (the
      // <mark class="hl">…</mark> wrappers used to split "article" from
      // "6" and broke the regex), then apply highlightTagAware on top.
      // Result: every article-ref + every search-term highlight, no
      // conflict between them.
      if (isMobileViewport()) {
        const rendered = renderParagraphHtml(vpara.text, vpara.footnotes);
        const annotated = annotateTreatyText(rendered, doc?.committee, para?.citedArticles);
        return `<blockquote><span class="pn">¶ ${para.n ?? para.idx}</span><p>${highlightTagAware(annotated, terms)}</p>${renderUnanchoredNotes(vpara.footnotes)}</blockquote>`;
      }
      // Context grouping runs on the English records (their sections are the
      // shared key); only the rendering below uses the display copies.
      const ctx = getDossierContext(para, { expanded: state.dossierExpanded });
      if (!ctx) {
        const rendered = renderParagraphHtml(vpara.text, vpara.footnotes);
        const annotated = annotateTreatyText(rendered, doc?.committee, para?.citedArticles);
        return `<blockquote><span class="pn">¶ ${para.n ?? para.idx}</span><p>${highlightTagAware(annotated, terms)}</p>${renderUnanchoredNotes(vpara.footnotes)}</blockquote>`;
      }

      // Section heading row — only when this paragraph belongs to a
      // named section. Replaces the breadcrumb we removed earlier but
      // scoped to the context block, not the metadata grid.
      const shownSection = ctx.section ? vpara.section : null;
      const sectionPath = Array.isArray(shownSection) ? shownSection : (shownSection ? [shownSection] : []);
      const sectionHeader = sectionPath.length
        ? `<div class="dossier-context-section folio" aria-label="Section">${
            sectionPath.map((seg, i, arr) =>
              `<span class="dossier-bc-seg">${escape(seg)}</span>${
                i < arr.length - 1 ? '<span class="dossier-bc-sep">›</span>' : ''
              }`
            ).join('')
          }</div>`
        : '';

      // Context paragraphs render as plain prose — fn markers stripped
      // so the surrounding text is quiet, no clickable [[fn:N]] noise
      // competing with the active paragraph.
      const renderContextPara = (p) => (p = viewPara(p), `
        <div class="dossier-context-para" data-context-id="${escape(p.id)}">
          <span class="dossier-context-num mono">¶ ${escape(String(p.n ?? p.idx ?? '—'))}</span>
          <p class="dossier-context-prose">${annotateTreatyText(escape(stripFnMarkers(p.text || '')), doc?.committee, p?.citedArticles)}</p>
        </div>`);

      // Active paragraph keeps the full <blockquote> treatment with
      // rendered footnote markers and search-term highlighting.
      // v19.56.8: annotate FIRST (clean text → all article refs caught),
      // highlight SECOND (tag-aware → marks layer on top without
      // breaking the now-existing button boundaries).
      const _activeRendered = renderParagraphHtml(vpara.text, vpara.footnotes);
      const _activeAnnotated = annotateTreatyText(_activeRendered, doc?.committee, para?.citedArticles);
      const activeBlock = `
        <div class="dossier-context-para dossier-context-active" data-context-id="${escape(para.id)}" id="dossier-active-anchor">
          <blockquote>
            <span class="pn">¶ ${para.n ?? para.idx}</span>
            <p>${highlightTagAware(_activeAnnotated, terms)}</p>
            ${renderUnanchoredNotes(vpara.footnotes)}
          </blockquote>
        </div>`;

      const expandLink = ctx.canExpand
        ? `<button type="button" id="dossier-expand-section" class="dossier-expand-section folio">
             Show entire section (${ctx.totalInSection} ¶)
           </button>`
        : (ctx.expanded
            ? `<button type="button" id="dossier-collapse-section" class="dossier-expand-section folio">
                 Collapse to ±2
               </button>`
            : '');

      return `
        <div class="dossier-context">
          ${sectionHeader}
          ${ctx.prev.map(renderContextPara).join('')}
          ${activeBlock}
          ${ctx.next.map(renderContextPara).join('')}
          ${expandLink}
        </div>`;
    })()}
    <div class="dossier-related" id="dossier-related" hidden></div>
    <div class="dossier-note-wrap" id="ws-note-wrap" ${noteHas(para.id) ? '' : 'hidden'}>
      <textarea class="dossier-note serif" id="ws-note"
                placeholder="Private note — autosaved to this browser only."></textarea>
    </div>
    ${isJurDoc ? renderMetaFeedbackStrip(doc?.docId) : ''}
    </div><!-- /.dossier-body -->
    <footer class="dossier-footer" role="toolbar" aria-label="Paragraph actions">
      <button class="dossier-cta" id="ws-cite-primary" type="button"
              title="Copy citation in ${escape(prefFmt.name)} (your default format)"
              aria-label="Copy citation in ${escape(prefFmt.name)}">
        <span class="dossier-cta-icon">”</span>
        <span class="dossier-cta-label">Cite</span>
        <span class="dossier-cta-fmt mono">${escape(prefFmt.fmt)}</span>
      </button>
      <button class="dossier-cta dossier-cta-ghost" id="ws-copy" type="button"
              title="Copy paragraph text to clipboard"
              aria-label="Copy paragraph text">
        <span class="dossier-cta-icon" aria-hidden="true">⎘</span>
        <span class="dossier-cta-label">Copy</span>
      </button>
      <button class="dossier-cta dossier-cta-ghost" id="ws-read" type="button"
              title="Open the full document in the reader"
              aria-label="Open the full document in the reader">
        <span class="dossier-cta-icon" aria-hidden="true">▦</span>
        <span class="dossier-cta-label">Document</span>
      </button>
      <details class="dossier-more" id="dossier-more">
        <summary class="dossier-icon-btn dossier-more-summary"
                 title="More actions" aria-label="More actions" aria-haspopup="menu">⋯</summary>
        <div class="dossier-more-pop" role="menu">
          <button type="button" id="ws-copy-cite" class="dossier-more-opt" role="menuitem"
                  title="Copy the paragraph with its citation and a link that resolves it">
            <span class="dossier-more-icon" aria-hidden="true">⎘</span>
            <span>Copy with citation and link</span>
          </button>
          <button type="button" id="ws-bookmark" class="dossier-more-opt${bmHas(para.id) ? ' is-on' : ''}" role="menuitem"
                  aria-pressed="${bmHas(para.id) ? 'true' : 'false'}">
            <span class="dossier-more-icon" aria-hidden="true">${bmHas(para.id) ? '★' : '☆'}</span>
            <span>${bmHas(para.id) ? 'Remove bookmark' : 'Save to bookmarks'}</span>
          </button>
          <button type="button" id="ws-note-toggle" class="dossier-more-opt${noteHas(para.id) ? ' is-on' : ''}" role="menuitem"
                  aria-pressed="${noteHas(para.id) ? 'true' : 'false'}"
                  aria-expanded="${noteHas(para.id) ? 'true' : 'false'}">
            <span class="dossier-more-icon" aria-hidden="true">✎</span>
            <span>${noteHas(para.id) ? 'Edit your private note' : 'Add a private note'}</span>
          </button>
          <button type="button" id="ws-permalink" class="dossier-more-opt" role="menuitem">
            <span class="dossier-more-icon" aria-hidden="true">§</span>
            <span>Copy permalink to this paragraph</span>
          </button>
          <button type="button" id="cite-other-trigger" class="dossier-more-opt" role="menuitem"
                  aria-haspopup="menu" aria-expanded="false">
            <span class="dossier-more-icon" aria-hidden="true">”</span>
            <span>Cite in another format…</span>
          </button>
          <hr class="dossier-more-rule" />
          <div class="dossier-more-display"><span class="folio">Text size</span>${fontControls}</div>
          <button type="button" id="ws-flag" class="dossier-more-opt dossier-more-opt-quiet" role="menuitem">
            <span class="dossier-more-icon" aria-hidden="true">⚐</span>
            <span>Report a problem</span>
          </button>
        </div>
      </details>
      <div class="cite-pop" id="cite-pop" role="menu" hidden>
        ${CITE_FORMATS.map(c => `
          <button type="button" class="cite-opt ${c.key === prefFmtKey ? 'is-default' : ''}" data-cite-key="${c.key}" role="menuitem">
            <span class="cite-fmt">${escape(c.fmt)}</span>
            <span class="cite-name">${escape(c.name)}</span>
          </button>`).join('')}
      </div>
    </footer>
  `;

  // Footnote-marker click → singleton popover (mirrors reader UX).
  // Delegated on the dossier root so we don't rebind per-marker.
  host.querySelectorAll('button.fn-marker').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      openFnPopover(btn);
    });
  });

  // v19.56.4: treaty article-reference click → showTreatyPopover. Same
  // logic as the Ask tab's #ask-output delegation (line ~9846) but
  // scoped to the dossier host, since the Search-tab dossier sits
  // outside #ask-output. Without this wiring the buttons render but
  // do nothing when clicked in Search view.
  host.querySelectorAll('button.treaty-article-ref').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      showTreatyPopover(btn);
    });
  });

  // Flag paragraph for triage — opens the report modal
  // pre-populated with this paragraph's full context.
  $('#ws-flag')?.addEventListener('click', () => openReportModal({ paraId: para.id, docId: para.docId }));

  // Dossier close button. Sets activeId=null and repaints.
  // The dossier-collapsed body class re-applies, hiding the panel and
  // letting the results column reclaim the freed width.
  $('#dossier-close')?.addEventListener('click', () => {
    state.activeId = null;
    // paintDossier() early-returns when activeId is null, skipping its
    // is-active-clearing loop, and refreshResultMarks() with no arg is a
    // no-op — so the previously-open row kept its highlight. Clear it. (audit Medium)
    document.querySelectorAll('.result.is-active').forEach(el => el.classList.remove('is-active'));
    paintDossier();
    refreshResultMarks();
  });

  // Section expand/collapse disclosures inside the
  // context block. Toggle state.dossierExpanded and repaint.
  $('#dossier-expand-section')?.addEventListener('click', () => {
    state.dossierExpanded = true;
    paintDossier();
  });
  $('#dossier-collapse-section')?.addEventListener('click', () => {
    state.dossierExpanded = false;
    paintDossier();
  });

  // Clicking a context (non-active) paragraph promotes
  // it to active. Acts like clicking a result row but inside the
  // dossier — lets the user "walk" through neighbouring paragraphs
  // without leaving the case-note panel.
  $$('.dossier-context-para[data-context-id]:not(.dossier-context-active)').forEach(el => {
    el.addEventListener('click', (e) => {
      // Don't hijack clicks on inner interactive elements (links, fn
      // markers etc. — though context paras render plain text these
      // selectors are still good defence-in-depth).
      if (e.target.closest('a, button')) return;
      const id = el.dataset.contextId;
      if (id) setActive(id);
    });
  });

  // Scroll the active paragraph into view in the dossier
  // after paint. Without this, opening a paragraph that has a long
  // ¶N-1 above it lands the user mid-prev-paragraph rather than at
  // the active blockquote — visually disorienting.
  requestAnimationFrame(() => {
    const anchor = document.getElementById('dossier-active-anchor');
    if (anchor) {
      const dossierEl = host;
      const anchorRect = anchor.getBoundingClientRect();
      const dossierRect = dossierEl.getBoundingClientRect();
      // Only scroll if the anchor isn't roughly on screen already —
      // avoids a jarring jump when the paragraph happens to be at top
      // (no prev) or near top of the panel.
      if (anchorRect.top < dossierRect.top
          || anchorRect.top > dossierRect.bottom - 80) {
        anchor.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
    }
  });

  // B1 Bookmark toggle
  $('#ws-bookmark')?.addEventListener('click', () => { bmToggle(para.id); paintDossier(); refreshResultMarks(para.id); });
  // B3 Pin toggle
  // Ws-pin removed from dossier toolbar — the per-result-row 📌
  // handles this without making the dossier feel cluttered.

  // Copy paragraph text — visible icon button now (was
   // moved up from the More menu). Uses the icon-btn flash pattern:
   // is-flash class + textContent swap.
  $('#ws-copy-cite')?.addEventListener('click', (e) => {
    copyParagraphWithCite(e.currentTarget, para);
    $('#dossier-more')?.removeAttribute('open');
  });
  $('#ws-copy')?.addEventListener('click', (e) => {
    const btn = e.currentTarget;
    copyParagraphText(btn, para);   // strips fn markers, toasts confirmation
    if (btn.tagName === 'BUTTON' && btn.classList.contains('dossier-icon-btn')) {
      const orig = btn.textContent;
      btn.textContent = '✓';
      btn.classList.add('is-flash');
      setTimeout(() => {
        btn.textContent = orig;
        btn.classList.remove('is-flash');
      }, 900);
    }
  });

  // v18: Note toggle — show/hide the textarea below the toolbar.
  // The textarea autosaves whenever it has a value.
  const noteWrap = $('#ws-note-wrap');
  const noteToggle = $('#ws-note-toggle');
  noteToggle?.addEventListener('click', () => {
    // Note toggle now lives in the ⋯ menu — close it so the revealed
    // note field (above the footer) isn't covered by the open popover.
    $('#dossier-more')?.removeAttribute('open');
    const wasHidden = noteWrap.hasAttribute('hidden');
    if (wasHidden) {
      noteWrap.removeAttribute('hidden');
      noteToggle.setAttribute('aria-expanded', 'true');
      $('#ws-note')?.focus();
    } else {
      noteWrap.setAttribute('hidden', '');
      noteToggle.setAttribute('aria-expanded', 'false');
    }
  });
  // B2 Note autosave (debounced on blur + after 600 ms idle)
  const noteTa = $('#ws-note');
  if (noteTa) {
    noteTa.value = noteGet(para.id);
    let t; const save = () => {
      noteSet(para.id, noteTa.value);
      refreshResultMarks(para.id);
      paintWorkspaceBadge();
    };
    noteTa.addEventListener('input', () => { clearTimeout(t); t = setTimeout(save, 600); });
    noteTa.addEventListener('blur', () => { clearTimeout(t); save(); });
  }

  // Metadata-quality feedback handlers (jurisprudence dossier strip).
  const metaStrip = host.querySelector('.meta-feedback');
  if (metaStrip) {
    const stripDocId = metaStrip.dataset.docId;
    metaStrip.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-meta-vote]');
      if (!btn) return;
      const action = btn.dataset.metaVote;
      if (action === 'reset') {
        metaVoteSet(stripDocId, null);
        paintDossier();
        return;
      }
      if (action === 'add-note') {
        // Reuse the existing report modal so the user can leave a free-text
        // note. Pre-fill kind=data + docId so the report lands in the same
        // bucket as the quick vote.
        openReportModal({ docId: stripDocId });
        const dataKindRadio = $('#report-form input[name="kind"][value="data"]');
        if (dataKindRadio) dataKindRadio.checked = true;
        const messageBox = $('#report-message');
        if (messageBox && !messageBox.value) {
          messageBox.value = 'Metadata issue (case name / parties / articles / state party / dates):\n— ';
          messageBox.focus();
        }
        return;
      }
      if (action === 'ok' || action === 'bad') {
        metaVoteSet(stripDocId, action);
        // Fire-and-forget — no contact field, anonymous.
        postMetaVote(stripDocId, action, null);
        paintDossier();
      }
    });
  }

  // Primary Cite CTA — one click copies in user's
  // preferred format (LS-stored), no popover. Smart default flow.
  // The "Cite in another format…" item in the More menu opens the
  // full popover for the rare case the user wants something else.
  $('#ws-cite-primary')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = e.currentTarget;
    copyCiteWithPref(btn, para);
  });

  // Cite popover for "other formats". Triggered from
  // the More menu's "Cite in another format…" item, NOT from a
  // primary toolbar button — so the default flow is one-click cite.
  const citePop = $('#cite-pop');
  const otherTrigger = $('#cite-other-trigger');
  const moreDetails = $('#dossier-more');
  // Click-outside / Esc close the popover. Scoped to open/close so the
  // listeners exist ONLY while the popover is open. Previously these were
  // (re)added on every paintDossier() and the keydown one only self-removed
  // on Escape-while-open — so it leaked one document listener per repaint
  // through normal browsing. (audit Medium)
  function onCiteDocClick(e) {
    if (!citePop?.contains(e.target) && !otherTrigger?.contains(e.target)) closeCite();
  }
  function onCiteKey(e) {
    if (e.key === 'Escape') closeCite();
  }
  const closeCite = () => {
    citePop?.setAttribute('hidden', '');
    otherTrigger?.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', onCiteDocClick);
    document.removeEventListener('keydown', onCiteKey);
  };
  const openCite = () => {
    citePop?.removeAttribute('hidden');
    otherTrigger?.setAttribute('aria-expanded', 'true');
    if (moreDetails) moreDetails.open = false;   // close the more menu, popover takes over
    document.addEventListener('click', onCiteDocClick);
    document.addEventListener('keydown', onCiteKey);
  };
  otherTrigger?.addEventListener('click', (e) => {
    e.stopPropagation();
    citePop?.hasAttribute('hidden') ? openCite() : closeCite();
  });

  // Wire each citation format. Falls back to a one-liner if the user's
  // browser blocks clipboard writes (rare; e.g. file:// without a polyfill).
  $$('#cite-pop .cite-opt').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const key = btn.dataset.citeKey;
      const fmt = CITE_FORMATS.find(f => f.key === key);
      if (!fmt) return;
      const cite = fmt.build(doc, para);
      try { navigator.clipboard?.writeText(cite); } catch {}
      // Drawer click also persists the choice as the default
      // for one-click cite buttons in the middle panels. Move the ★
      // marker to the just-clicked option so the user sees the change
      // without re-rendering the popover.
      setPrefCiteFmt(fmt.key);
      $$('#cite-pop .cite-opt').forEach(b => b.classList.remove('is-default'));
      btn.classList.add('is-default');
      const label = btn.querySelector('.cite-fmt');
      const original = label.textContent;
      label.textContent = '✓ COPIED';
      setTimeout(() => {
        label.textContent = original;
        closeCite();
        // Repaint so the primary CTA's format chip updates
        // to the just-chosen format. User picked Bluebook → next time
        // they see "Cite [BLUEBOOK]" on the primary button.
        paintDossier();
      }, 900);
    });
  });

  // Read button → open the paragraph in its full document context.
  // Replaces the old `is-reading-mode` overlay (which just hid chrome
  // around the same paragraph the user already had on screen).
  $('#ws-read')?.addEventListener('click', () => openInDocReader(para));
  if (isRecDoc) bindRecDossier(host, para, doc);
  // Permalink button → copy a deep-link to clipboard.
  $('#ws-permalink')?.addEventListener('click', () => copyPermalink(para));

  // v19.43-fix11 (bug): close the More menu after any of its items
  // is clicked. <details> doesn't auto-close on inner click and the
  // items don't bubble through summary, so we wire it explicitly.
  // "Cite in another format…" is excluded — its click intentionally
  // opens a different popover and the dropdown handles its own close.
  document.querySelectorAll('.dossier-more-pop .dossier-more-opt').forEach(opt => {
    if (opt.id === 'cite-other-trigger') return;   // popover-aware path
    opt.addEventListener('click', () => {
      const det = document.getElementById('dossier-more');
      if (det) det.open = false;
    });
  });

  // v15: S/M/L font-size controls.
  $$('.dossier-font-controls button').forEach(btn => {
    btn.addEventListener('click', () => applyDossierFontPref(btn.dataset.fontKey));
  });

  // Mark active in list — using data-para-id is stable across re-renders.
  $$('.result').forEach(el => {
    el.classList.toggle('is-active', el.dataset.paraId === state.activeId);
  });
}

// ─────────── Citations (A1) ───────────
//
// Nine formats, one builder each, all pure functions over a `(doc, para)`
// pair. Adapted from UnitedNations_recommendations/dashboard-reader.js
// `_citeBaseFields` + cite{APA,Chicago,BibTeX,RIS,PlainURL}, schema-mapped
// to our docs/paragraphs:
//   doc.year / doc.adoptionDate            ← date
//   doc.signature / doc.symbol             ← UN doc symbol
//   doc.committee / doc.committees / doc.treaty
//   doc.country (jur only)                  ← country anchor for case-law
//   doc.name / doc.nameShort                ← title
//   para.id / para.n                       ← paragraph identifier
//
// Academic/export formats include the canonical document + paragraph URL;
// legal footnotes keep the conventional source citation only.
// ─────────── Special-procedures citation identity (v19.57) ───────────
//
// OSCOLA §(f) "UN Special Rapporteurs or Representatives" cites a mandate
// report by the ORGAN the report was submitted to, not by the individual
// mandate holder:
//     UNCHR 'Report of the Special Rapporteur on Torture' (1986)
//         UN Doc E/CN.4/1986/15
// Our SP records carry `mandate` = the holder's personal name and
// `committee` = a short mandate label ('SR Privacy'), so the holder used to
// end up in the author slot. The organ comes from the symbol instead, and
// the mandate is named inside the title where OSCOLA puts it.
//
// Full mandate designations: source of truth is the MANDATES registry in
// ingest_sp_mandate.py (`committee_label` → `full_name`). Keep in sync when
// a mandate is added or renamed.
const SP_MANDATE_NAMES = {
  'IE Albinism': 'Independent Expert on the enjoyment of human rights by persons with albinism',
  'IE Foreign Debt': 'Independent Expert on the effects of foreign debt and other related international financial obligations of States on the full enjoyment of all human rights, particularly economic, social and cultural rights',
  'IE International Order': 'Independent Expert on the promotion of a democratic and equitable international order',
  'IE International Solidarity': 'Independent Expert on human rights and international solidarity',
  'IE Older Persons': 'Independent Expert on the enjoyment of all human rights by older persons',
  'IE Sexual Orientation and Gender Identity': 'Independent Expert on protection against violence and discrimination based on sexual orientation and gender identity',
  'SR Adequate Housing': 'Special Rapporteur on adequate housing as a component of the right to an adequate standard of living, and on the right to non-discrimination in this context',
  'SR Climate Change': 'Special Rapporteur on the promotion and protection of human rights in the context of climate change',
  'SR Contemporary Slavery': 'Special Rapporteur on contemporary forms of slavery, including its causes and consequences',
  'SR Counter-Terrorism': 'Special Rapporteur on the promotion and protection of human rights and fundamental freedoms while countering terrorism',
  'SR Cultural Rights': 'Special Rapporteur in the field of cultural rights',
  'SR Development': 'Special Rapporteur on the right to development',
  'SR Disability': 'Special Rapporteur on the rights of persons with disabilities',
  'SR Education': 'Special Rapporteur on the right to education',
  'SR Environment': 'Special Rapporteur on the human right to a clean, healthy and sustainable environment',
  'SR Executions': 'Special Rapporteur on extrajudicial, summary or arbitrary executions',
  'SR Extreme Poverty': 'Special Rapporteur on extreme poverty and human rights',
  'SR Food': 'Special Rapporteur on the right to food',
  'SR Freedom of Assembly and Association': 'Special Rapporteur on the rights to freedom of peaceful assembly and of association',
  'SR Freedom of Expression': 'Special Rapporteur on the promotion and protection of the right to freedom of opinion and expression',
  'SR Freedom of Religion or Belief': 'Special Rapporteur on freedom of religion or belief',
  'SR Health': 'Special Rapporteur on the right of everyone to the enjoyment of the highest attainable standard of physical and mental health',
  'SR Human Rights Defenders': 'Special Rapporteur on the situation of human rights defenders',
  'SR Independence of Judges and Lawyers': 'Special Rapporteur on the independence of judges and lawyers',
  'SR Indigenous Peoples': 'Special Rapporteur on the rights of indigenous peoples',
  'SR Internally Displaced Persons': 'Special Rapporteur on the human rights of internally displaced persons',
  'SR Leprosy': 'Special Rapporteur on the elimination of discrimination against persons affected by leprosy (Hansen\'s disease) and their family members',
  'SR Migrants': 'Special Rapporteur on the human rights of migrants',
  'SR Minority Issues': 'Special Rapporteur on minority issues',
  'SR Privacy': 'Special Rapporteur on the right to privacy',
  'SR Racism': 'Special Rapporteur on contemporary forms of racism, racial discrimination, xenophobia and related intolerance',
  'SR Sale of Children': 'Special Rapporteur on the sale, sexual exploitation and sexual abuse of children',
  'SR Torture': 'Special Rapporteur on torture and other cruel, inhuman or degrading treatment or punishment',
  'SR Toxics and Human Rights': 'Special Rapporteur on the implications for human rights of the environmentally sound management and disposal of hazardous substances and wastes',
  'SR Trafficking': 'Special Rapporteur on trafficking in persons, especially women and children',
  'SR Truth Justice and Reparation': 'Special Rapporteur on the promotion of truth, justice, reparation and guarantees of non-recurrence',
  'SR Unilateral Coercive Measures': 'Special Rapporteur on the negative impact of unilateral coercive measures on the enjoyment of human rights',
  'SR Violence against Women': 'Special Rapporteur on violence against women and girls, its causes and consequences',
  'SR Water and Sanitation': 'Special Rapporteur on the human rights to safe drinking water and sanitation',
  'WG African Descent': 'Working Group of Experts on People of African Descent',
  'WG Arbitrary Detention': 'Working Group on Arbitrary Detention',
  'WG Business and Human Rights': 'Working Group on the issue of human rights and transnational corporations and other business enterprises',
  'WG Discrimination against Women and Girls': 'Working Group on discrimination against women and girls',
  'WG Enforced Disappearances': 'Working Group on Enforced or Involuntary Disappearances',
  'WG Mercenaries': 'Working Group on the use of mercenaries as a means of violating human rights and impeding the exercise of the right of peoples to self-determination',
  'WG Peasants': 'Working Group on the rights of peasants and other people working in rural areas',
};

// The organ a UN document belongs to, read off its symbol. `short` is the
// OSCOLA-style abbreviation used in footnotes; `long` is spelled out for
// author-date styles (APA / Harvard), which do not abbreviate institutions.
function _unOrgan(symbol = '') {
  const s = String(symbol).toUpperCase();
  if (s.startsWith('A/HRC/'))  return { short: 'UNHRC',  long: 'United Nations Human Rights Council' };
  if (s.startsWith('E/CN.4/')) return { short: 'UNCHR',  long: 'United Nations Commission on Human Rights' };
  if (s.startsWith('E/'))      return { short: 'ECOSOC', long: 'United Nations Economic and Social Council' };
  if (s.startsWith('A/CONF'))  return { short: 'UN',     long: 'United Nations' };
  if (s.startsWith('A/'))      return { short: 'UNGA',   long: 'United Nations General Assembly' };
  return { short: 'UN', long: 'United Nations' };
}

// SP records store a thematic title ("Foundations and principles for…"),
// which on its own does not say the document is a mandate report. OSCOLA's
// own examples name the mandate inside the title, so append it — unless the
// stored title already does (184 of 1 560 records carry the formal wording).
function _spCiteTitle(doc, fullTitle) {
  const mandateName = SP_MANDATE_NAMES[doc?.committee] || '';
  if (!mandateName) return fullTitle;
  if (/\b(Special Rapporteur|Independent Expert|Working Group|Special Representative)\b/i.test(fullTitle)) {
    return fullTitle;
  }
  return `${fullTitle}: Report of the ${mandateName}`;
}

function _citeBaseFields(doc, para) {
  const type = doc?.type || 'gc';
  const year = doc?.year ?? doc?.communicationYear ?? '';
  const date = doc?.adoptionDate || (year ? String(year) : 'n.d.');
  const symbol = doc?.signature || doc?.symbol || doc?.docId || '';
  const organ = _unOrgan(symbol);
  const recAuthor = type === 'rec' ? recCiteAuthor(doc) : null;
  const author = type === 'jur'
    ? _committeeLong(doc)
    : type === 'sp'
      ? organ.short
      : type === 'rec'
        ? recAuthor.short
        : (doc?.committees?.length
            ? doc.committees.join(' / ')
            : (doc?.committee || doc?.treaty || 'United Nations'));
  // Author-date and reference-manager formats spell the institution out:
  // "Human Rights Committee (2020)", not "CCPR (2020)".
  const authorLong = type === 'sp'
    ? organ.long
    : type === 'jur'
      ? author
      : type === 'rec'
        ? recAuthor.long
        : (doc?.committees?.length
            ? doc.committees.map(c => _CITE_LONG_COMMITTEE[c] || c).join(' / ')
            : (_CITE_LONG_COMMITTEE[doc?.committee] || author));
  // Citations take the full official title; the reader shows `nameShort`.
  const title = type === 'jur'
    ? (doc?.caseName || publicDocTitle(doc) || symbol)
    : type === 'sp'
      ? _spCiteTitle(doc, doc?.name || doc?.nameShort || symbol)
      : type === 'rec'
        ? recCiteTitle(doc)
        : (publicDocTitle(doc) || symbol);
  const mandateName = type === 'sp' ? (SP_MANDATE_NAMES[doc?.committee] || '') : '';
  const holder = type === 'sp' ? (doc?.mandate || '') : '';
  // A UHRI record's title already names the State.
  const country = type === 'rec' ? '' : (doc?.country || '');
  const communicationNumber = _communicationNumber(doc, symbol);
  const paraNum = para?.n ?? para?.idx ?? '';
  const shareUrl = (paragraphPermalink(para) || documentPermalink(doc))?.toString() || '';
  return { type, year, date, author, authorLong, symbol, title, mandateName, holder,
           country, communicationNumber, paraNum, shareUrl };
}

// ─────────── Legal citation formats (v19.15) ───────────
//
// Long-form committee names per Bluebook T.10 / OSCOLA-style usage.
const _CITE_LONG_COMMITTEE = {
  CCPR:    'Human Rights Committee',
  CESCR:   'Committee on Economic, Social and Cultural Rights',
  CERD:    'Committee on the Elimination of Racial Discrimination',
  CEDAW:   'Committee on the Elimination of Discrimination against Women',
  CAT:     'Committee against Torture',
  'CAT-OP':'Subcommittee on Prevention of Torture',
  CRC:     'Committee on the Rights of the Child',
  CMW:     'Committee on Migrant Workers',
  CRPD:    'Committee on the Rights of Persons with Disabilities',
  CED:     'Committee on Enforced Disappearances',
};
function _committeeLong(doc) {
  const c = doc?.committee || (doc?.committees && doc.committees[0]) || 'CCPR';
  return _CITE_LONG_COMMITTEE[c] || c;
}
function _communicationNumber(doc, symbol = '') {
  const explicit = doc?.communicationNumbers?.[0]
    || doc?.jurisCommunicationNumbers?.[0]
    || doc?.communicationNumber
    || doc?.communication_number;
  if (explicit) return String(explicit);
  const match = /\/D\/([^/]+\/\d{4})(?:$|\/)/i.exec(symbol);
  return match?.[1] || '';
}
function _paragraphPart(f, style = 'un') {
  if (f.paraNum === '') return '';
  if (style === 'oscola') return `, para ${f.paraNum}`;
  if (style === 'mcgill') return ` at para ${f.paraNum}`;
  return `, ¶ ${f.paraNum}`;
}
function _jurCommunicationPart(f, punctuated = true) {
  if (!f.communicationNumber) return '';
  return `Communication No${punctuated ? '.' : ''} ${f.communicationNumber}`;
}
function _gcLongRef(doc) {
  const ish = (doc?.committee === 'CEDAW' || doc?.committee === 'CERD');
  const kind = ish ? 'General Recommendation' : 'General Comment';
  const m = /(?:GC|GR)\s*(\d+)/i.exec(doc?.nameShort || '')
        || /(?:gc|gr)-?(\d+)/i.exec(doc?.docId || '');
  if (m) return `${kind} No. ${m[1]}`;
  return doc?.signature || '';
}

// (1) UN treaty-body footnote — what every IL paper actually uses.
// "Human Rights Committee, General Comment No. 32, ¶ 33, U.N. Doc. CCPR/C/GC/32 (2007)."
function _citeUnFootnote(doc, para) {
  const f = _citeBaseFields(doc, para);
  const long = _committeeLong(doc);
  if (f.type === 'jur') {
    const communication = _jurCommunicationPart(f);
    const parts = [long, f.title, communication].filter(Boolean).join(', ');
    const symbol = f.symbol ? `, U.N. Doc. ${f.symbol}` : '';
    const date = f.date && f.date !== 'n.d.' ? ` (${f.date})` : '';
    return `${parts}${_paragraphPart(f)}${symbol}${date}.`;
  }
  if (f.type === 'sp') {
    const symbol = f.symbol ? `, U.N. Doc. ${f.symbol}` : '';
    const date = f.date && f.date !== 'n.d.' ? ` (${f.date})` : '';
    return `${f.author}, “${f.title}”${_paragraphPart(f)}${symbol}${date}.`;
  }
  if (f.type === 'rec') {
    // "Human Rights Committee, Concluding observations: Poland, ¶ 45, U.N. Doc. CCPR/C/POL/CO/7 (23 November 2016)."
    const symbol = f.symbol ? `, U.N. Doc. ${f.symbol}` : '';
    const date = f.date && f.date !== 'n.d.' ? ` (${f.date})` : '';
    return `${f.authorLong}, ${f.title}${_paragraphPart(f)}${symbol}${date}.`;
  }
  const gc = _gcLongRef(doc);
  const para_ = f.paraNum !== '' ? `, ¶ ${f.paraNum}` : '';
  const ref = gc ? `${long}, ${gc}${para_}` : `${long}${para_}`;
  const symbol = f.symbol ? `, U.N. Doc. ${f.symbol}` : '';
  const yr = f.year ? ` (${f.year})` : '';
  return `${ref}${symbol}${yr}.`;
}

// (2) OSCOLA — Oxford Standard for Citation of Legal Authorities.
// "UNHRC, General Comment 32: Article 14 (23 August 2007) UN Doc CCPR/C/GC/32, para 33."
function _citeOSCOLA(doc, para) {
  const f = _citeBaseFields(doc, para);
  if (f.type === 'jur') {
    const communication = _jurCommunicationPart(f, false);
    const body = _committeeLong(doc);
    const bodyAndDate = [body, f.date !== 'n.d.' ? f.date : ''].filter(Boolean).join(', ');
    const docPart = f.symbol ? ` UN Doc ${f.symbol}` : '';
    return `${f.title}${communication ? `, ${communication}` : ''} (${bodyAndDate})${docPart}${_paragraphPart(f, 'oscola')}.`;
  }
  if (f.type === 'sp') {
    // OSCOLA's own §(f) examples take no comma after the organ:
    //   UNCHR 'Report of the Special Rapporteur on Torture' (1986) UN Doc …
    const datePart = f.date !== 'n.d.' ? ` (${f.date})` : '';
    const docPart = f.symbol ? ` UN Doc ${f.symbol}` : '';
    return `${f.author} ‘${f.title}’${datePart}${docPart}${_paragraphPart(f, 'oscola')}.`;
  }
  if (f.type === 'rec') {
    const datePart = f.date !== 'n.d.' ? ` (${f.date})` : '';
    const docPart = f.symbol ? ` UN Doc ${f.symbol}` : '';
    return `${f.authorLong} ‘${f.title}’${datePart}${docPart}${_paragraphPart(f, 'oscola')}.`;
  }
  const c = doc?.committee || 'UN';
  const short = c === 'CCPR' ? 'UNHRC' : c;
  const gcRaw = _gcLongRef(doc);
  // OSCOLA strips "No." → "General Comment 32"
  const gc = gcRaw.replace(/^General (Comment|Recommendation) No\.\s*/, 'General $1 ');
  const title = doc?.nameShort && doc.nameShort.includes(':')
    ? doc.nameShort.split(':').slice(1).join(':').trim()
    : '';
  const titlePart = title ? `: ${title}` : '';
  const ref = gc ? `${gc}${titlePart}` : (doc?.name || f.symbol);
  const dateStr = doc?.adoptionDate || f.year || '';
  const datePart = dateStr ? ` (${dateStr})` : '';
  const docPart = f.symbol ? ` UN Doc ${f.symbol}` : '';
  const para_ = f.paraNum !== '' ? `, para ${f.paraNum}` : '';
  return `${short}, ${ref}${datePart}${docPart}${para_}.`;
}

// (3) Bluebook — US legal citation, T.16 style for treaty-body GCs.
// "U.N. Hum. Rts. Comm., Gen. Cmt. No. 32, ¶ 33, U.N. Doc. CCPR/C/GC/32 (2007)."
const _CITE_BLUEBOOK_SHORT = {
  CCPR:    'U.N. Hum. Rts. Comm.',
  CESCR:   'Comm. on Econ., Soc. & Cultural Rts.',
  CERD:    'Comm. on the Elimination of Racial Discrimination',
  CEDAW:   'Comm. on the Elimination of Discrimination Against Women',
  CAT:     'Comm. Against Torture',
  'CAT-OP':'Subcomm. on Prevention of Torture',
  CRC:     'Comm. on the Rights of the Child',
  CMW:     'Comm. on Migrant Workers',
  CRPD:    'Comm. on the Rights of Persons with Disabilities',
  CED:     'Comm. on Enforced Disappearances',
};
function _citeBluebook(doc, para) {
  const f = _citeBaseFields(doc, para);
  const c = doc?.committee || 'CCPR';
  const short = _CITE_BLUEBOOK_SHORT[c] || c;
  if (f.type === 'jur') {
    const communication = _jurCommunicationPart(f);
    const symbol = f.symbol ? `, U.N. Doc. ${f.symbol}` : '';
    const yr = f.year ? ` (${f.year})` : '';
    return `${short}, ${f.title}${communication ? `, ${communication}` : ''}${_paragraphPart(f)}${symbol}${yr}.`;
  }
  if (f.type === 'sp') {
    const symbol = f.symbol ? `, U.N. Doc. ${f.symbol}` : '';
    const yr = f.year ? ` (${f.year})` : '';
    return `${f.author}, ${f.title}${_paragraphPart(f)}${symbol}${yr}.`;
  }
  if (f.type === 'rec') {
    const symbol = f.symbol ? `, U.N. Doc. ${f.symbol}` : '';
    const yr = f.year ? ` (${f.year})` : '';
    return `${recCiteBluebookShort(doc)}, ${f.title}${_paragraphPart(f)}${symbol}${yr}.`;
  }
  const ish = (c === 'CEDAW' || c === 'CERD');
  const m = /(?:GC|GR)\s*(\d+)/i.exec(doc?.nameShort || '')
        || /(?:gc|gr)-?(\d+)/i.exec(doc?.docId || '');
  const ref = m
    ? `${ish ? 'Gen. Recommendation' : 'Gen. Cmt.'} No. ${m[1]}`
    : f.title;
  const para_ = f.paraNum !== '' ? `, ¶ ${f.paraNum}` : '';
  const symbol = f.symbol ? `, U.N. Doc. ${f.symbol}` : '';
  const yr = f.year ? ` (${f.year})` : '';
  return `${short}, ${ref}${para_}${symbol}${yr}.`;
}

// (4) McGill — Canadian Guide to Uniform Legal Citation, 9th ed.
// "UNHR Committee, General Comment No 32 (23 August 2007), UN Doc CCPR/C/GC/32 at para 33."
function _citeMcGill(doc, para) {
  const f = _citeBaseFields(doc, para);
  const long = _committeeLong(doc).replace('Human Rights Committee', 'UNHR Committee');
  if (f.type === 'jur') {
    const communication = _jurCommunicationPart(f, false);
    const datePart = f.date !== 'n.d.' ? ` (${f.date})` : '';
    const docPart = f.symbol ? `, UN Doc ${f.symbol}` : '';
    return `${long}, ${f.title}${communication ? `, ${communication}` : ''}${datePart}${docPart}${_paragraphPart(f, 'mcgill')}.`;
  }
  if (f.type === 'sp') {
    const datePart = f.date !== 'n.d.' ? ` (${f.date})` : '';
    const docPart = f.symbol ? `, UN Doc ${f.symbol}` : '';
    return `${f.author}, ${f.title}${datePart}${docPart}${_paragraphPart(f, 'mcgill')}.`;
  }
  if (f.type === 'rec') {
    const datePart = f.date !== 'n.d.' ? ` (${f.date})` : '';
    const docPart = f.symbol ? `, UN Doc ${f.symbol}` : '';
    return `${f.authorLong.replace('Human Rights Committee', 'UNHR Committee')}, ${f.title}${datePart}${docPart}${_paragraphPart(f, 'mcgill')}.`;
  }
  // McGill: drop the period after No (Canadian style).
  const gc = (_gcLongRef(doc) || '').replace(/^General (Comment|Recommendation) No\./, 'General $1 No');
  const dateStr = doc?.adoptionDate || f.year || '';
  const datePart = dateStr ? ` (${dateStr})` : '';
  const docPart = f.symbol ? `, UN Doc ${f.symbol}` : '';
  const para_ = f.paraNum !== '' ? ` at para ${f.paraNum}` : '';
  return `${long}, ${gc}${datePart}${docPart}${para_}.`;
}

function _citeAPA(doc, para) {
  const f = _citeBaseFields(doc, para);
  // Author-date styles spell the institution out rather than abbreviating it.
  const identity = f.type === 'jur' && f.communicationNumber
    ? `Communication No. ${f.communicationNumber}; `
    : '';
  return `${f.authorLong}. (${f.year || 'n.d.'}). ${f.title}${f.country ? ' — ' + f.country : ''} (${identity}UN Doc. ${f.symbol})${_paragraphPart(f)}. UN Human Rights Database. ${f.shareUrl}`;
}

// Harvard (author-date). Institution spelled out, title in plain text, the
// UN symbol as the identifying number, then the retrieval URL.
function _citeHarvard(doc, para) {
  const f = _citeBaseFields(doc, para);
  const communication = f.type === 'jur' && f.communicationNumber
    ? ` (Communication No. ${f.communicationNumber})`
    : '';
  const country = f.type === 'jur' && f.country ? `, ${f.country}` : '';
  const paraPart = f.paraNum !== '' ? `, para. ${f.paraNum}` : '';
  return `${f.authorLong} (${f.year || 'no date'}) ${f.title}${country}${communication}. UN Doc ${f.symbol}${paraPart}. Available at: ${f.shareUrl} (Accessed: ${_citeAccessDate()}).`;
}
// Harvard requires an access date for online sources.
function _citeAccessDate() {
  return new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}
function _citeChicago(doc, para) {
  const f = _citeBaseFields(doc, para);
  const communication = f.type === 'jur' ? _jurCommunicationPart(f) : '';
  return `${f.authorLong}, "${f.title}${f.country ? ', ' + f.country : ''},"${communication ? ` ${communication},` : ''} UN Doc. ${f.symbol}${_paragraphPart(f)} (${f.date}), UN Human Rights Database, ${f.shareUrl}.`;
}
function _citeBibTeX(doc, para) {
  const f = _citeBaseFields(doc, para);
  const slug = (doc?.docId || f.symbol).replace(/[^A-Za-z0-9]/g, '').slice(0, 18);
  const key = `UNHR_${slug}${f.paraNum !== '' ? '_p' + String(f.paraNum).replace(/\./g, '') : ''}`;
  const esc = s => String(s || '').replace(/[{}%&#_$]/g, '\\$&');
  const sourceNote = f.type === 'jur' && f.communicationNumber
    ? `Communication No. ${f.communicationNumber}`
    : f.type === 'sp' ? 'Special Procedures report'
    : f.type === 'rec' ? 'Recommendation to a State, OHCHR Universal Human Rights Index record'
    : 'Treaty-body general comment or recommendation';
  return `@misc{${key},
  author       = {${esc(f.authorLong)}},
  title        = {${esc(f.title)}},
  year         = {${esc(f.year || 'n.d.')}},
  howpublished = {UN Doc. ${esc(f.symbol)}${f.paraNum !== '' ? ', \\P\\,' + f.paraNum : ''}},
  ${f.country ? `addendum     = {${esc(f.country)}},\n  ` : ''}url          = {${f.shareUrl}},
  note         = {${esc(sourceNote)}; UN Human Rights Database — paragraph-level corpus},
}`;
}
function _citeRIS(doc, para) {
  const f = _citeBaseFields(doc, para);
  const risType = f.type === 'jur' ? 'CASE' : (f.type === 'sp' || f.type === 'rec') ? 'RPRT' : 'GEN';
  return [
    'TY  - ' + risType,
    'AU  - ' + f.authorLong,
    'PY  - ' + (f.year || 'n.d.'),
    'TI  - ' + f.title,
    'PB  - UN Human Rights Database',
    'ID  - ' + f.symbol + (f.paraNum !== '' ? ' ¶' + f.paraNum : ''),
    f.communicationNumber ? 'M1  - Communication No. ' + f.communicationNumber : '',
    f.country ? 'CY  - ' + f.country : '',
    'UR  - ' + f.shareUrl,
    f.paraNum !== '' ? 'N1  - Paragraph-level extract, ¶ ' + f.paraNum : '',
    'ER  - ',
  ].filter(Boolean).join('\n');
}
function _citePlainURL(doc, para) {
  return _citeBaseFields(doc, para).shareUrl;
}

// ─────────── Reference-manager metadata (Zotero et al.) ───────────
// Zotero's Embedded Metadata translator reads Highwire `citation_*` tags
// from <head> and re-detects on history-state changes, which is how this
// single-page app navigates — so the tags are (re)written whenever a
// document is open in the reader or the dossier. `citation_technical_
// report_institution` makes the saved item a Report and the UN symbol goes
// into its report number, so OSCOLA/Bluebook styles print "UN Doc …".
// A decision is saved as a Case (`z:` names a Zotero field directly).
// The trailing comma on the author keeps an institution in one field
// (ZU.cleanAuthor splits "Human Rights Committee" into a person otherwise);
// a comma inside the name would make two persons of it, hence "CESCR".
// build_static_pages.py (citation_meta) writes the same tags on /d/ pages.
function clearScholarlyMeta() {
  document.querySelectorAll('meta[data-unhrdb-cite]').forEach(m => m.remove());
}
// [year, month, day], or only [year]: "2011" and "November 1990" must not become
// the first of the month (and, west of Greenwich, the year before), and a few
// records hold no date at all ("under article 5," parses as 1 May 2001).
function _citeDateParts(doc) {
  const raw = doc?.adoptionDate || '';
  const t = /\d\D+\d{4}$|^\d{4}-\d/.test(raw) ? Date.parse(raw) : NaN;
  if (Number.isFinite(t)) {
    const d = new Date(t);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()];
  }
  const y = raw.match(/\d{4}$/)?.[0] ?? doc?.adoptionYear ?? doc?.year;
  return y ? [Number(y)] : [];
}
function _citeIsoDate(doc) {
  return _citeDateParts(doc).map(n => String(n).padStart(2, '0')).join('/');
}
function updateScholarlyMeta(doc) {
  clearScholarlyMeta();
  if (!doc) return;
  const f = _citeBaseFields(doc, null);
  const keywords = (doc.caseLabels || doc.labels || []).filter(Boolean).join('; ');
  // General comments: the full official title, not the reader's short form.
  const title = doc.type === 'gc' ? (doc.name || f.title) : f.title;
  const authors = doc.type === 'gc' && doc.committees?.length > 1
    ? doc.committees.map(c => _CITE_LONG_COMMITTEE[c] || c)
    : [f.authorLong.includes(',') ? 'CESCR' : f.authorLong];
  // Not a follow-up report or a corrigendum.
  const kind = doc.type === 'jur' && f.symbol.includes('/D/') && !doc.docId.includes('-corr-')
    ? [
      ['z:itemType', 'case'],
      ['z:court', f.authorLong],
      ['z:docketNumber', `UN Doc ${f.symbol}`],
    ]
    : [
      ...authors.map(a => ['citation_author', `${a},`]),
      ['citation_technical_report_institution', 'United Nations'],
      ['citation_technical_report_number', `UN Doc ${f.symbol}`],
      ['citation_publisher', 'United Nations'],
    ];
  const tags = [
    ['citation_title', title],
    ...kind,
    ['citation_publication_date', _citeIsoDate(doc)],
    ['citation_language', 'en'],
    ['citation_public_url', f.shareUrl],
    ['citation_abstract', doc.abstract || ''],
    ['citation_keywords', keywords],
  ];
  for (const [name, content] of tags) {
    if (!content) continue;
    const m = document.createElement('meta');
    m.setAttribute('name', name);
    m.setAttribute('content', String(content));
    m.dataset.unhrdbCite = '1';
    document.head.appendChild(m);
  }
}

// CSL-JSON — the exchange format Zotero, Pandoc and citeproc consume
// directly (File → Import in Zotero; `--citeproc` in Pandoc).
function _cslDateParts(doc) {
  const parts = _citeDateParts(doc);
  return parts.length ? { 'date-parts': [parts] } : undefined;
}
function _citeCSLJSON(doc, para) {
  const f = _citeBaseFields(doc, para);
  const today = new Date();
  const item = {
    id: `unhrdb-${(doc?.docId || f.symbol).replace(/[^A-Za-z0-9-]/g, '-')}${f.paraNum !== '' ? `-p${String(f.paraNum).replace(/\W/g, '')}` : ''}`,
    type: f.type === 'jur' ? 'legal_case' : 'report',
    title: f.title,
    author: [{ literal: f.authorLong }],
    number: f.symbol,
    publisher: 'United Nations',
    URL: f.shareUrl,
    language: 'en',
    accessed: { 'date-parts': [[today.getFullYear(), today.getMonth() + 1, today.getDate()]] },
  };
  const issued = _cslDateParts(doc);
  if (issued) item.issued = issued;
  if (f.type === 'jur') {
    item.authority = f.authorLong;
    if (f.communicationNumber) item['number'] = `${f.symbol} (Communication No. ${f.communicationNumber})`;
    if (f.country) item.jurisdiction = f.country;
  }
  if (f.type === 'sp' && f.mandateName) item.genre = `Report of the ${f.mandateName}`;
  if (f.type === 'rec') {
    item.genre = recDocName(doc?.committee, '');
    if (doc?.country) item.jurisdiction = doc.country;
  }
  if (f.paraNum !== '') item.note = `Paragraph ${f.paraNum}; cite with locator "para. ${f.paraNum}".`;
  return JSON.stringify(item, null, 2);
}

const CITE_FORMATS = [
  // Legal-citation formats first — what HR lawyers actually
  // paste into briefs. Default order surfaces the UN treaty-body
  // footnote (the dominant IL convention) at the top.
  { key: 'unfn',    name: 'UN legal footnote', fmt: 'UN', build: _citeUnFootnote },
  { key: 'oscola',  name: 'OSCOLA (UK / Commonwealth)', fmt: 'OSCOLA', build: _citeOSCOLA },
  { key: 'bluebook',name: 'Bluebook (US)', fmt: 'BLUEBOOK', build: _citeBluebook },
  { key: 'mcgill',  name: 'McGill (Canada)', fmt: 'MCGILL', build: _citeMcGill },
  // Academic + tooling formats kept for cross-discipline use.
  { key: 'apa',     name: 'APA (7th ed.)',  fmt: 'APA',     build: _citeAPA },
  { key: 'harvard', name: 'Harvard (author–date)', fmt: 'HARVARD', build: _citeHarvard },
  { key: 'chicago', name: 'Chicago notes',  fmt: 'CHICAGO', build: _citeChicago },
  { key: 'bibtex',  name: 'BibTeX',          fmt: '.BIB',    build: _citeBibTeX },
  { key: 'ris',     name: 'RIS / EndNote',   fmt: '.RIS',    build: _citeRIS },
  { key: 'csl',     name: 'CSL-JSON (Zotero / Pandoc)', fmt: '.JSON', build: _citeCSLJSON },
  { key: 'url',     name: 'Plain URL',       fmt: 'LINK',    build: _citePlainURL },
];

// User-preferred cite format. Drawer popovers (search-dossier
// toolbar + docs-drawer <details>) write this every time a format is
// clicked. Mid-panel buttons (result rows, docs-reader paragraph rows)
// read it for one-click cite — no popover.
const DEFAULT_CITE_FMT = 'oscola';
function getPrefCiteFmt() {
  const k = _lsGet(_LS.prefCiteFmt, DEFAULT_CITE_FMT);
  return CITE_FORMATS.some(f => f.key === k) ? k : DEFAULT_CITE_FMT;
}
function setPrefCiteFmt(key) {
  if (CITE_FORMATS.some(f => f.key === key)) _lsSet(_LS.prefCiteFmt, key);
}
// One-click: build + copy the citation in the user's preferred format,
// flash the anchor button, and toast the format name so the user sees
// what just landed on the clipboard. Returns the format object on
// success (handy for tests / keyboard handlers).
// Copy raw paragraph text. Strips inline `[[fn:N]]` markers and
// rendered footnote-marker glyphs; produces clean prose suitable for
// pasting into a doc.
//
// v19.50.2 (audit M5): the clipboard API returns a Promise that
// rejects on permission failure / focus issues / Safari weirdness.
// The previous `try { writeText(...) } catch {}` only caught the
// synchronous "no clipboard API" branch, so a real write failure
// still left the user with a misleading "Copied!" toast. Now we
// await the promise and surface a real error toast on rejection.
async function copyParagraphText(anchorEl, para) {
  para = viewPara(para);
  let text = (para.text || '').trim();
  text = text.replace(/\[\[fn:\d+\]\]/g, '');         // inline marker tokens
  text = text.replace(/\s{2,}/g, ' ').trim();
  try {
    await navigator.clipboard?.writeText(text);
  } catch (e) {
    showFeedbackToast({ ok: false, _msg: 'Clipboard write failed', _mark: '⚠' });
    return;
  }
  if (anchorEl) {
    anchorEl.classList.add('is-flash');
    setTimeout(() => anchorEl.classList.remove('is-flash'), 700);
  }
  showFeedbackToast({ ok: true, _msg: 'Paragraph text copied', _mark: '⎘' });
}

// Text-fragment deep link: the paragraph's first and last words as a
// `:~:text=` directive after the app's own hash, so a browser without the
// app's JS (or a PDF reader following the link) still lands on the text.
function paragraphTextFragmentUrl(para) {
  const base = paragraphPermalink(para)?.toString() || '';
  const words = String(para?.text || '').replace(/\[\[fn:\d+\]\]/g, '').replace(/\s+/g, ' ').trim().split(' ');
  if (!base || words.length < 8) return base;
  const enc = (w) => encodeURIComponent(w).replace(/-/g, '%2D');
  return `${base}:~:text=${enc(words.slice(0, 6).join(' '))},${enc(words.slice(-4).join(' '))}`;
}
// Copy Mode, CanLII-style: the paragraph, its citation in the preferred
// style and a link that resolves the paragraph — one clipboard write.
async function copyParagraphWithCite(anchorEl, para) {
  para = viewPara(para);
  const doc = state.documents.get(para.docId);
  const fmt = CITE_FORMATS.find(f => f.key === getPrefCiteFmt()) || CITE_FORMATS[0];
  let text = (para.text || '').replace(/\[\[fn:\d+\]\]/g, '').replace(/\s{2,}/g, ' ').trim();
  const payload = `${text}\n\n— ${fmt.build(doc, para)}\n${paragraphTextFragmentUrl(para)}`;
  try {
    await navigator.clipboard?.writeText(payload);
  } catch (e) {
    showFeedbackToast({ ok: false, _msg: 'Clipboard write failed', _mark: '⚠' });
    return;
  }
  if (anchorEl) { anchorEl.classList.add('is-flash'); setTimeout(() => anchorEl.classList.remove('is-flash'), 700); }
  showFeedbackToast({ ok: true, _msg: `Paragraph + ${fmt.fmt} citation + link copied`, _mark: '⎘' });
}

async function copyCiteWithPref(anchorEl, para) {
  const doc = state.documents.get(para.docId);
  const key = getPrefCiteFmt();
  const fmt = CITE_FORMATS.find(f => f.key === key) || CITE_FORMATS[0];
  const cite = fmt.build(doc, para);
  try {
    await navigator.clipboard?.writeText(cite);
  } catch (e) {
    showFeedbackToast({ ok: false, _msg: 'Clipboard write failed', _mark: '⚠' });
    return;
  }
  // Visual feedback on the button. We add `is-flash` for ~700 ms, same
  // class the dossier Copy button uses, so the same CSS rule covers it.
  if (anchorEl) {
    anchorEl.classList.add('is-flash');
    setTimeout(() => anchorEl.classList.remove('is-flash'), 700);
  }
  showFeedbackToast({ ok: true, _msg: `${fmt.name} copied`, _mark: '”' });
  return fmt;
}

// v19.17 (recommendation D): singleton search-syntax popover anchored
// to the ? button next to #q. Same lifecycle as the cite popover —
// click-outside / Esc / re-click on the trigger closes it. Examples
// are clickable: filling them into #q runs the search via the same
// debounced path the .suggest buttons already use.
let _queryHelpCleanup = null;
const _QUERY_HELP_OPS = [
  { op: '"exact phrase"',     desc: 'Match the words verbatim and in order. Stays literal — no stemming.' },
  { op: 'A B',                desc: 'Implicit AND on whitespace — both terms must appear.' },
  { op: 'A AND B',            desc: 'Both terms must appear (explicit form).' },
  { op: 'A OR B',             desc: 'Either term qualifies. Write OR and NOT in capitals: in lowercase they are searched as words.' },
  { op: 'A NOT B · A -B',     desc: 'Exclude B from a positive search for A. NOT cannot be used alone.' },
  { op: '( … )',              desc: 'Group with parentheses to override default precedence (AND binds tighter than OR).' },
  { op: 'prefix*',            desc: 'Trailing asterisk matches any continuation: discriminat* hits discrimination, discriminate, discriminatory.' },
];
const _QUERY_HELP_EXAMPLES = [
  '"best interests of the child"',
  'trafficking AND children NOT (sexual)',
  'surveillance OR interception',
  'discriminat*',
  '(women OR girls) AND violence',
];
function openQueryHelpPopover(triggerEl) {
  closeQueryHelpPopover();
  const pop = document.createElement('div');
  pop.className = 'q-help-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Search syntax');
  pop.innerHTML = `
    <p class="q-help-about">A paragraph-level companion to UN Treaty Body General
    Comments, jurisprudence &amp; mandate-holder reports — every result is a
    verbatim, citable paragraph.</p>
    <h4>Operators</h4>
    <dl>
      ${_QUERY_HELP_OPS.map(o => `
        <dt>${escape(o.op)}</dt>
        <dd>${escape(o.desc)}</dd>
      `).join('')}
    </dl>
    <h4>Try</h4>
    <div class="q-help-examples">
      ${_QUERY_HELP_EXAMPLES.map(q => `
        <button type="button" class="q-help-example" data-q="${escape(q)}">${escape(q)}</button>
      `).join('')}
    </div>
    <h4>Tip</h4>
    <p class="q-help-tip">
      Quoted phrases stay literal — <code>"arbitrary detention"</code> matches exactly, no stemming.
      Bare words match the entered word form. Use a trailing wildcard when variants matter:
      <code>child*</code> matches child, children and childhood.
      Exclusions need a positive anchor, so use <code>children NOT (armed forces)</code>, not <code>NOT armed</code> alone.
    </p>
  `;
  document.body.appendChild(pop);

  // Position: align right edge to the trigger. Prefer dropping BELOW —
  // the search bar lives near the viewport top, so above-the-input
  // almost always clips against page chrome. Only flip above when the
  // space there is genuinely larger. Either way, cap the popover's
  // height to whatever fits and let it scroll internally — that way
  // the user can always read the whole content even on short windows.
  const SAFE_GAP = 12;
  const r = triggerEl.getBoundingClientRect();
  const popW = pop.offsetWidth;
  const maxBelow = window.innerHeight - r.bottom - SAFE_GAP;
  const maxAbove = r.top - SAFE_GAP;
  const below = maxBelow >= 240 || maxBelow >= maxAbove;
  const maxH = Math.max(160, below ? maxBelow : maxAbove);
  pop.style.maxHeight = `${maxH}px`;
  pop.style.overflowY = 'auto';
  const popH = Math.min(pop.offsetHeight, maxH);
  const x = Math.max(8, Math.min(window.innerWidth - popW - 8, r.right - popW));
  const y = below
    ? window.scrollY + r.bottom + 6
    : window.scrollY + r.top - popH - 6;
  pop.style.left = `${x}px`;
  pop.style.top  = `${y}px`;

  triggerEl.setAttribute('aria-expanded', 'true');

  // Examples → fill #q + dispatch input so the existing debounced
  // handler kicks off the search. Same path as .suggest buttons.
  pop.querySelectorAll('.q-help-example').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const q = btn.dataset.q;
      const qInput = $('#q');
      if (qInput) {
        qInput.value = q;
        qInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      closeQueryHelpPopover();
    });
  });

  const onDoc = (e) => {
    if (!pop.contains(e.target) && e.target !== triggerEl) closeQueryHelpPopover();
  };
  const onEsc = (e) => { if (e.key === 'Escape') closeQueryHelpPopover(); };
  setTimeout(() => {
    document.addEventListener('click', onDoc);
    document.addEventListener('keydown', onEsc);
  }, 0);
  _queryHelpCleanup = () => {
    pop.remove();
    triggerEl.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', onDoc);
    document.removeEventListener('keydown', onEsc);
    _queryHelpCleanup = null;
  };
}
function closeQueryHelpPopover() {
  if (_queryHelpCleanup) _queryHelpCleanup();
}

// ─────────── Read → Open in document (v19.15) ───────────
//
// Replaces the v16 reading-mode overlay. Lawyers reading a paragraph in
// the dossier almost always need to verify the surrounding context —
// what comes before/after, what section heading it sits under, whether
// adjacent paragraphs caveat or strengthen the position. Toggling a
// styling class never gave them that. Now Read navigates to the full
// document with the paragraph centered + highlighted (uses the existing
// `#documents/<docId>?p=<paraId>` deep-link path that R4 verifies).
function openInDocReader(para) {
  if (!para) return;
  if (para.type === 'rec') {
    // UHRI records have no reader page; the dossier lists the whole document.
    const det = document.getElementById('rec-doc-details');
    if (det) { det.open = true; det.scrollIntoView({ block: 'nearest' }); }
    return;
  }
  const u = new URL(window.location);
  u.searchParams.set('p', para.id);
  // Clear search-only params that don't apply to the documents view.
  // Keep `q` so back-navigation restores the result list cleanly.
  u.hash = `#documents/${para.docId}`;
  window.location.assign(u.toString());
}

// Copy a stable deep-link to the active paragraph. Uses
// query-param `?p=<paraId>` which the boot path resolves to
// `state.activeId` and scrolls to. Not view-bound — works whether
// the recipient lands in search or documents.
function copyPermalink(para) {
  if (!para) return;
  const u = paragraphPermalink(para);
  if (!u) return;
  navigator.clipboard?.writeText(u.toString())
    .then(() => showFeedbackToast({ ok: true, _msg: 'Permalink copied', _mark: '§' }))
    .catch(() => showFeedbackToast({ ok: true, _msg: 'Copy failed — select the URL manually', _mark: '⚠' }));
}

// Bind R globally — only when the user isn't typing. Esc no longer
// has a reading-mode handler (the overlay is gone) but other UI
// elements still own the Escape semantics they always did.
document.addEventListener('keydown', (e) => {
  const tag = (e.target?.tagName || '').toLowerCase();
  const inEditable = tag === 'input' || tag === 'textarea' || e.target?.isContentEditable;
  if (e.key !== 'r' && e.key !== 'R') return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (inEditable) return;
  // Resolve the active paragraph the same way the dossier does.
  const id = state.activeId || state.docsActiveParaId;
  const para = id ? state.paragraphById.get(id) : null;
  if (!para) return;
  e.preventDefault();
  openInDocReader(para);
});

// ─────────── v19.51.7 (Tier B.3): keyboard shortcut overlay ───────────
//
// `?` opens the shortcuts modal; `/` focuses the search input. Both
// ignore typing inside editable elements so they don't interfere with
// punctuation in queries / notes / report bodies.
function _isEditableTarget(t) {
  if (!t) return false;
  const tag = (t.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || t.isContentEditable;
}
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (_isEditableTarget(e.target)) return;
  // `?` is shift+/ on US keyboards; check both forms.
  if (e.key === '?' || (e.shiftKey && e.key === '/')) {
    e.preventDefault();
    const dlg = document.getElementById('shortcuts-modal');
    if (!dlg) return;
    if (dlg.open) dlg.close();
    else if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    return;
  }
  if (e.key === '/') {
    e.preventDefault();
    document.getElementById('q')?.focus();
  }
});
// Close button + Esc inside the dialog (Esc handled natively by
// <dialog>, but we also bind here for browsers that don't honour it).
document.addEventListener('click', (e) => {
  const t = e.target;
  if (t instanceof Element && (t.id === 'shortcuts-close' || t.closest('#shortcuts-close'))) {
    document.getElementById('shortcuts-modal')?.close?.();
  }
});

// ─────────── Command palette ⌘K (A2) ───────────
//
// Self-contained palette — opens with ⌘K / Ctrl+K, fuzzy-searches every
// document + label + committee + mandate + scope + theme. Pure local; no
// API calls (we already have state.documents, state.facets in memory).
//
// Adapted in spirit from UnitedNations_recommendations/cmdk.js but
// rewritten against our state shape. Item kinds:
//
//   doc           open a document (filter scope + activate first paragraph)
//   label         toggle a concerned-group filter
//   committee     toggle a committee/treaty body filter
//   mandate       toggle an SP mandate filter
//   scope         switch scope tab (gc / jur / sp / all)
//   reportType    toggle an SP report-type filter
//   action        misc: theme toggle, reset filters, reading mode, view nav
//
// Up/Down to navigate, Enter to fire, Esc to close. Click works the same.

let _cmdkOpen = false;
let _cmdkFocusIdx = 0;
let _cmdkItems = [];

function cmdkBuildItems() {
  const items = [];

  // 1. Quick actions (always at top)
  items.push({ kind: 'action', label: 'Toggle dark mode', sub: 'Light ↔ dark theme', icon: '◐',
               run: () => $('#theme-toggle')?.click() });
  items.push({ kind: 'action', label: 'Open in full document', sub: 'Press R · jumps to the active paragraph in context', icon: '📖',
               run: () => {
                 const id = state.activeId || state.docsActiveParaId;
                 const para = id ? state.paragraphById.get(id) : null;
                 if (para) openInDocReader(para);
               } });
  items.push({ kind: 'action', label: 'Reset all filters', sub: 'Clear committees, labels, year range…', icon: '⌫',
               run: () => $('#reset-filters')?.click() });
  items.push({ kind: 'action', label: 'Check citations', sub: 'Paste a text: symbols, GC numbers, cases, pinpoints, quotations', icon: '✓',
               run: () => { window.location.hash = 'check'; } });
  items.push({ kind: 'action', label: 'About', sub: 'Methodology, citation, contact', icon: 'ⓘ',
               run: () => { window.location.hash = 'about'; } });
  items.push({ kind: 'action', label: 'Documents', sub: 'Browse the document index', icon: '☰',
               run: () => { window.location.hash = 'documents'; } });

  // 2. Scope flips
  for (const [key, label, sub] of [
    ['gc',  'Scope · General Comments', 'Treaty body interpretive output'],
    ['jur', 'Scope · Jurisprudence',    `${jurTreatyLabel()} case-law · ~98% of OHCHR JURIS`],
    ['sp',  'Scope · Special Procedures', 'All 46 thematic mandates'],
    ['rec', 'Scope · Recommendations',    'Concluding observations, UPR and country-visit recommendations · UHRI, live'],
    ['all', 'Scope · All sources',      'Combined view'],
  ]) {
    items.push({
      kind: 'scope', label, sub, icon: '⇄',
      run: () => {
        const tab = document.querySelector(`.scope-opt[data-scope="${key}"]`);
        tab?.click();
        window.location.hash = 'search';
      },
    });
  }

  // 3. Documents — every GC / SP / JUR record currently in state
  for (const doc of state.documents.values()) {
    if (doc.type === 'rec') continue;   // UHRI pseudo-documents have no reader page
    const symbol = doc.signature || doc.symbol || doc.docId;
    const subBits = [doc.committee || doc.treaty || ''];
    if (doc.year) subBits.push(String(doc.year));
    if (doc.country) subBits.push(doc.country);
    if (doc.outcome && doc.outcome !== 'final') subBits.push(formatOutcome(doc.outcome));
    items.push({
      kind: 'doc', kindLabel: (doc.type || 'doc').toUpperCase(),
      label: publicDocTitle(doc) || symbol,
      sub: `${symbol} · ${subBits.filter(Boolean).join(' · ')}`,
      icon: '📄',
      searchKey: `${symbol} ${doc.name || ''} ${doc.country || ''} ${doc.committee || ''}`.toLowerCase(),
      run: () => {
        // Activate the first paragraph of this doc — equivalent to clicking
        // the corresponding row in the Documents view.  Routes through the
        // single jump helper so it handles JUR shard load + scope flip + the
        // explicit setView call (replaceState alone never triggered it).
        jumpToParagraph(`${doc.docId}-0001`);
      },
    });
  }

  // 4. Concerned-group labels
  for (const lbl of (state.facets?.labels || [])) {
    items.push({
      kind: 'label', kindLabel: 'LABEL',
      label: lbl.value, sub: `${lbl.count.toLocaleString()} paragraphs`, icon: '🏷',
      run: () => {
        if (state.filters.labels.has(lbl.value)) state.filters.labels.delete(lbl.value);
        else state.filters.labels.add(lbl.value);
        syncFiltersToDom();
        runSearch();
        window.location.hash = 'search';
      },
    });
  }

  // 5. Committees / treaty bodies
  for (const c of (state.facets?.committees || [])) {
    items.push({
      kind: 'committee', kindLabel: 'COMMITTEE',
      label: c.value, sub: `${c.count.toLocaleString()} paragraphs`, icon: '⚖',
      run: () => {
        if (state.filters.committees.has(c.value)) state.filters.committees.delete(c.value);
        else state.filters.committees.add(c.value);
        paintCommitteeFilter(state.scope);
        runSearch();
        window.location.hash = 'search';
      },
    });
  }

  // 6. SP mandates
  for (const m of (state.facets?.mandates || [])) {
    items.push({
      kind: 'mandate', kindLabel: 'MANDATE',
      label: m.value, sub: `${m.count.toLocaleString()} reports`, icon: '⚒',
      run: () => {
        if (state.filters.committees.has(m.value)) state.filters.committees.delete(m.value);
        else state.filters.committees.add(m.value);
        paintCommitteeFilter(state.scope);
        runSearch();
        window.location.hash = 'search';
      },
    });
  }

  return items;
}

function cmdkOpen() {
  if (_cmdkOpen) return;
  _cmdkOpen = true;
  _cmdkFocusIdx = 0;
  _cmdkItems = cmdkBuildItems();

  const root = document.createElement('div');
  root.className = 'cmdk-root open';
  root.id = '__cmdk_root';
  root.innerHTML = `
    <div class="cmdk-backdrop"></div>
    <div class="cmdk-card" role="dialog" aria-label="Command palette">
      <div class="cmdk-input-row">
        <span class="cmdk-prompt">›</span>
        <input id="__cmdk_input" type="search" placeholder="Search documents, labels, committees, actions…"
               autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
        <span class="cmdk-esc">esc</span>
      </div>
      <div class="cmdk-results" id="__cmdk_results" role="listbox"></div>
      <div class="cmdk-foot folio">
        ↑↓ navigate · ↩ select · Esc dismiss
      </div>
    </div>`;
  document.body.appendChild(root);

  const input = $('#__cmdk_input');
  input?.focus();

  cmdkRender('');

  input?.addEventListener('input', (e) => cmdkRender(e.target.value));
  root.querySelector('.cmdk-backdrop')?.addEventListener('click', cmdkClose);
}

function cmdkClose() {
  _cmdkOpen = false;
  document.getElementById('__cmdk_root')?.remove();
}

function cmdkRender(query) {
  const q = (query || '').trim().toLowerCase();
  const list = $('#__cmdk_results');
  if (!list) return;

  // Score-and-rank items by simple substring proximity. Cheap, no
  // dependencies — for our scale (~600 items max) this is plenty.
  const scored = [];
  for (const it of _cmdkItems) {
    if (!q) { scored.push({ it, score: 1 }); continue; }
    const hay = (it.searchKey || (it.label + ' ' + (it.sub || ''))).toLowerCase();
    if (!hay.includes(q)) continue;
    // Prefer items where the query matches near the start of the label.
    const labelHit = it.label.toLowerCase().indexOf(q);
    const score = labelHit >= 0 ? 100 - labelHit : 50;
    scored.push({ it, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 60);

  if (!top.length) {
    list.innerHTML = `<div class="cmdk-empty">No matches for "${escape(q)}".</div>`;
    return;
  }
  _cmdkFocusIdx = Math.min(_cmdkFocusIdx, top.length - 1);
  list.innerHTML = top.map((s, i) => `
    <div class="cmdk-item ${i === _cmdkFocusIdx ? 'focus' : ''}" data-cmdk-i="${i}">
      <span class="cmdk-kind">${escape(s.it.kindLabel || s.it.kind)}</span>
      <span class="cmdk-label">
        <span class="cmdk-icon">${s.it.icon || ''}</span>
        <span>${escape(s.it.label)}</span>
        ${s.it.sub ? `<span class="cmdk-sub">${escape(s.it.sub)}</span>` : ''}
      </span>
      <span class="cmdk-enter">↩</span>
    </div>`).join('');

  list.querySelectorAll('.cmdk-item').forEach(el => {
    el.addEventListener('click', () => {
      const idx = parseInt(el.dataset.cmdkI, 10);
      const sel = top[idx];
      if (sel?.it?.run) {
        cmdkClose();
        sel.it.run();
      }
    });
    el.addEventListener('mouseenter', () => {
      _cmdkFocusIdx = parseInt(el.dataset.cmdkI, 10);
      list.querySelectorAll('.cmdk-item').forEach(x => x.classList.toggle('focus',
        parseInt(x.dataset.cmdkI, 10) === _cmdkFocusIdx));
    });
  });
}

document.addEventListener('keydown', (e) => {
  // Toggle the palette
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (_cmdkOpen) cmdkClose();
    else cmdkOpen();
    return;
  }
  if (!_cmdkOpen) return;
  if (e.key === 'Escape') { e.preventDefault(); cmdkClose(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') {
    e.preventDefault();
    const list = $('#__cmdk_results');
    const items = list?.querySelectorAll('.cmdk-item') || [];
    if (!items.length) return;
    if (e.key === 'ArrowDown') {
      _cmdkFocusIdx = (_cmdkFocusIdx + 1) % items.length;
    } else if (e.key === 'ArrowUp') {
      _cmdkFocusIdx = (_cmdkFocusIdx - 1 + items.length) % items.length;
    } else if (e.key === 'Enter') {
      items[_cmdkFocusIdx]?.click();
      return;
    }
    items.forEach((el, i) => el.classList.toggle('focus', i === _cmdkFocusIdx));
    items[_cmdkFocusIdx]?.scrollIntoView({ block: 'nearest' });
  }
});

// ─────────── Workspace storage layer (Tier B) ───────────
//
// All four Tier-B features (bookmarks · notes · saved searches · diff
// pins) persist to localStorage. Single shared layer for read/write with
// graceful fallback when storage is denied (private browsing, quota, etc.).
//
// Keys:
//   unhrdb_bookmarks_v1   → array of {paraId, docId, addedAt}
//   unhrdb_notes_v1       → object { paraId: noteText, ... }
//   unhrdb_pins_v1        → array of {paraId, docId, addedAt}, max 2 (FIFO)
//   unhrdb_searches_v1    → array of {name, url, savedAt}
const _LS = {
  lastVisit: 'unhrdb_last_visit_v1',      // ISO date of the previous visit — drives the "new" chips
  bm:    'unhrdb_bookmarks_v1',
  notes: 'unhrdb_notes_v1',
  pins:  'unhrdb_pins_v1',
  ss:    'unhrdb_searches_v1',
  dossierWidth: 'unhrdb_dossier_width_v1',  // v15: user-resized dossier (px, integer)
  dossierFont:  'unhrdb_dossier_font_v1',   // v15: 'S' | 'M' | 'L'
  theme:        'unhrdb_theme_v1',          // v19.6: 'light' | 'dark'
  metaVote:     'unhrdb_meta_vote_v1',      // v19.10: docId → 'ok' | 'bad'
  searchInFn:   'unhrdb_search_in_fn_v1',   // v19.12: '1' | '0' (default '1')
  searchInPre:  'unhrdb_search_in_pre_v1',  // v19.43: '1' | '0' (default '1') — preamble inclusion
  tourSeen:     'unhrdb_tour_seen_v1',      // v19.43: '1' once first-visit tour viewed/dismissed
  welcomeSeen:  'unhrdb_welcome_seen_v1',   // v19.43: '1' once first-visit card dismissed
  feedbackDraft:'unhrdb_feedback_draft_v1', // v19.14: {paraId, kind, message, contact, ts}
  prefCiteFmt:  'unhrdb_pref_cite_fmt_v1',  // v19.16: cite-format key for one-click cite
  resultSort:   'unhrdb_result_sort_v1',    // v19.43-fix3: 'relevance' | 'date'
  resultGroup:  'unhrdb_result_group_v1',   // v19.43-fix3: 'paragraphs' | 'documents' | 'bodies'
  recentQ:      'unhrdb_recent_queries_v1', // v19.51.7: array of {q, ts}, capped at 12
  bmWarned:     'unhrdb_bm_warned_v1',      // v19.63: '1' once the first-save durability notice fired
  lang:         'unhrdb_lang_v1',           // 'en' | 'es' — language of the GC texts
};
function _lsGet(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || JSON.stringify(fallback)); }
  catch { return fallback; }
}
function _lsSet(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}

// v19.80: the canonical id for a superseded JUR id when it is already known
// (sync; see resolveParagraphId). A workspace row painted before its entry
// was migrated still carries the old id, and its ×, ★ and note editor must
// act on the migrated entry rather than recreate the old one.
function _canonParaId(paraId) {
  const c = state.paraIdAlias.get(paraId);
  return typeof c === 'string' ? c : paraId;
}

// ─────────── B1 Bookmarks ───────────
function bmList() { return _lsGet(_LS.bm, []); }
function bmHas(paraId) { return bmList().some(b => b.paraId === paraId); }
function bmToggle(paraId) {
  paraId = _canonParaId(paraId);
  const list = bmList();
  const idx = list.findIndex(b => b.paraId === paraId);
  if (idx >= 0) list.splice(idx, 1);
  else {
    const para = state.paragraphById.get(paraId);
    if (!para) return;
    list.push({ paraId, docId: para.docId, addedAt: Date.now() });
    // One-time durability notice on the very first thing a user saves:
    // the workspace lives in THIS browser's localStorage only — months of
    // research annotations can vanish with a cache clear. Warn once, up
    // front, instead of relying on the note buried in the Workspace tab.
    let warned = null;
    try { warned = localStorage.getItem(_LS.bmWarned); } catch {}
    if (!warned) {
      try { localStorage.setItem(_LS.bmWarned, '1'); } catch {}
      showFeedbackToast({ ok: true, _mark: '★', _msg:
        'Saved — in this browser only. Clearing browser data deletes your workspace; use Workspace → Export for a backup.' });
    }
  }
  _lsSet(_LS.bm, list);
  paintWorkspaceBadge();
  return bmHas(paraId);
}

// ─────────── B2 Notes ───────────
function noteGet(paraId) { return _lsGet(_LS.notes, {})[paraId] || ''; }
function noteSet(paraId, text) {
  paraId = _canonParaId(paraId);
  const all = _lsGet(_LS.notes, {});
  if (!text || !text.trim()) delete all[paraId];
  else all[paraId] = text;
  _lsSet(_LS.notes, all);
  paintWorkspaceBadge();
}
function noteHas(paraId) { return !!noteGet(paraId); }

// ─────────── B3 Diff / Compare pins (max 2, FIFO eviction) ───────────
function pinList() { return _lsGet(_LS.pins, []); }
function pinHas(paraId) { return pinList().some(p => p.paraId === paraId); }
function pinToggle(paraId) {
  paraId = _canonParaId(paraId);
  const list = pinList();
  const idx = list.findIndex(p => p.paraId === paraId);
  if (idx >= 0) list.splice(idx, 1);
  else {
    const para = state.paragraphById.get(paraId);
    if (!para) return;
    if (list.length >= 2) list.shift();           // FIFO when full
    list.push({ paraId, docId: para.docId, addedAt: Date.now() });
  }
  _lsSet(_LS.pins, list);
  paintDiffTray();
  paintWorkspaceBadge();
  return pinHas(paraId);
}

// ─────────── v19.80: superseded JUR ids in the workspace ───────────
// Bookmarks, notes and pins saved before the JUR id change carry old
// positional ids. Once an old id's canonical id is known (state.paraIdAlias,
// filled from shard legacyIds and resolveParagraphId), rewrite the stored
// entry onto it — notes move with their paragraph. Ids that cannot be
// resolved, including removed records, are left exactly as they were.
function _wsMigrateParaIds() {
  const canon = (id) => {
    const c = state.paraIdAlias.get(id);
    return typeof c === 'string' && c !== id ? c : null;
  };
  let changed = false;
  for (const key of [_LS.bm, _LS.pins]) {
    const list = _lsGet(key, []);
    if (!Array.isArray(list)) continue;
    const seen = new Set();
    const out = [];
    let dirty = false;
    for (const item of list) {
      const c = canon(item?.paraId);
      if (c) { item.paraId = c; dirty = true; }
      // Saved under both the old and the new id → keep the earlier one.
      if (item?.paraId && seen.has(item.paraId)) { dirty = true; continue; }
      if (item?.paraId) seen.add(item.paraId);
      out.push(item);
    }
    if (dirty) { _lsSet(key, out); changed = true; }
  }
  const notes = _lsGet(_LS.notes, {});
  let notesDirty = false;
  for (const id of Object.keys(notes || {})) {
    const c = canon(id);
    if (!c) continue;
    // A note under each id → keep both texts rather than lose one.
    notes[c] = notes[c] && notes[c] !== notes[id] ? `${notes[c]}\n\n${notes[id]}` : notes[id];
    delete notes[id];
    notesDirty = true;
  }
  if (notesDirty) { _lsSet(_LS.notes, notes); changed = true; }
  if (changed) paintWorkspaceBadge();
  return changed;
}

// Move entries whose canonical id is already known (e.g. just imported from
// a backup), then ask the resolver about every stored JUR id that is still
// positional and unloaded (API only — this never pulls shards), and repaint
// once if any entry moved. Each id is asked at most once per session:
// resolveParagraphId caches hits, misses and removals.
let _wsResolving = false;
async function _wsResolveLegacyIds() {
  if (_wsResolving) return;
  let moved = _wsMigrateParaIds();
  const ids = new Set([
    ...bmList().map(b => b?.paraId),
    ...Object.keys(_lsGet(_LS.notes, {}) || {}),
    ...pinList().map(p => p?.paraId),
  ]);
  const pending = [...ids].filter(id => typeof id === 'string' && !id.includes(':')
    && !state.paragraphById.has(id) && !state.paraIdAlias.has(id)
    && state.documents.get(documentIdForParagraphId(id) || '')?.type === 'jur');
  _wsResolving = true;
  try {
    for (const id of pending) {
      const c = await resolveParagraphId(id);
      // A new id, a removal, or the body arriving from the API all repaint.
      if (c !== id || state.paragraphById.has(id)) moved = true;
    }
  } finally {
    _wsResolving = false;
  }
  if (pending.length) _wsMigrateParaIds();
  // Not while the user is typing in a row's note — a repaint steals focus;
  // the setters above map a stale old id onto the canonical one anyway.
  if (moved && state.view === 'workspace'
      && !document.activeElement?.closest?.('#workspace-body')) renderWorkspace();
}

// ─────────── B5 Saved searches ───────────
function ssList() { return _lsGet(_LS.ss, []); }
function ssAdd(name, url) {
  if (!name?.trim()) return;
  const list = ssList();
  list.push({ name: name.trim(), url, savedAt: Date.now() });
  _lsSet(_LS.ss, list);
  paintWorkspaceBadge();
}
function ssRemove(idx) {
  const list = ssList();
  list.splice(idx, 1);
  _lsSet(_LS.ss, list);
  paintWorkspaceBadge();
}

// v19.57: in-app "name this saved search" modal. Replaces window.prompt()
// — a blocking native dialog that can't be themed and that THROWS
// ("prompt() is not supported") inside sandboxed iframes / some embedded
// browsers, where it silently aborted the save with no feedback.
// Calls onConfirm(name) only when the user supplies a non-empty name.
function openSaveSearchModal(defaultName, onConfirm) {
  document.getElementById('save-search-modal')?.remove();
  const backdrop = document.createElement('div');
  backdrop.id = 'save-search-modal';
  backdrop.className = 'ss-modal-backdrop';
  backdrop.innerHTML = `
    <div class="ss-modal" role="dialog" aria-modal="true" aria-labelledby="ss-modal-title">
      <h3 class="serif ss-modal-title" id="ss-modal-title">Save this search</h3>
      <p class="ss-modal-hint">Name it so you can find it again in your Workspace.</p>
      <input type="text" class="ss-modal-input" id="ss-modal-input"
             maxlength="80" autocomplete="off" spellcheck="false"
             aria-labelledby="ss-modal-title" />
      <div class="ss-modal-actions">
        <button type="button" class="btn btn-ghost ss-modal-cancel">Cancel</button>
        <button type="button" class="btn btn-garnet ss-modal-save">Save search</button>
      </div>
    </div>`;
  document.body.appendChild(backdrop);
  const input = backdrop.querySelector('#ss-modal-input');
  input.value = defaultName || '';
  const close = () => {
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
  };
  const submit = () => {
    const name = input.value.trim();
    if (!name) { input.classList.add('is-invalid'); input.focus(); return; }
    close();
    onConfirm(name);
  };
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Enter' && document.activeElement === input) {
      e.preventDefault();
      submit();
    }
  }
  document.addEventListener('keydown', onKey, true);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  backdrop.querySelector('.ss-modal-cancel').addEventListener('click', close);
  backdrop.querySelector('.ss-modal-save').addEventListener('click', submit);
  input.addEventListener('input', () => input.classList.remove('is-invalid'));
  // Focus + select synchronously — the element is already in the DOM and
  // visible, so no paint wait is needed. (requestAnimationFrame would be
  // throttled/skipped while the tab is backgrounded, leaving the modal
  // unfocused.) Selecting the text lets the user replace the default
  // name just by typing.
  input.focus();
  input.select();
}

// ─────────── Diff tray (B3 visual) ───────────
//
// Bottom-right tray that shows up whenever 1+ pin exists. Click → opens
// a side-by-side comparison modal. Empty when 0 pins (hidden).
function paintDiffTray() {
  const tray = $('#diff-tray');
  if (!tray) return;
  const pins = pinList();
  if (!pins.length) { tray.hidden = true; tray.innerHTML = ''; return; }
  tray.hidden = false;
  tray.innerHTML = `
    <div class="diff-tray-head">
      <span class="folio">PINNED · ${pins.length}/2</span>
      <button class="diff-clear" type="button" title="Clear all pins">×</button>
    </div>
    <ol class="diff-tray-list">
      ${pins.map((p, i) => {
        const para = state.paragraphById.get(p.paraId);
        const doc = para && state.documents.get(para.docId);
        const sig = doc?.signature || doc?.symbol || p.paraId;
        return `<li class="diff-tray-item">
          <span class="diff-tray-num">${String.fromCharCode(65 + i)}</span>
          <span class="diff-tray-sig">${escape(sig)}</span>
          ${para ? `<span class="diff-tray-pn">¶${escape(String(para.n ?? para.idx))}</span>` : ''}
          <button class="diff-tray-pop" type="button" data-pin-idx="${i}" title="Remove">−</button>
        </li>`;
      }).join('')}
    </ol>
    <div class="diff-tray-foot">
      ${pins.length === 2
        ? `<button class="btn btn-garnet diff-open" type="button">Compare ⇆</button>`
        : `<span class="folio dim">Pin one more to compare</span>`}
    </div>`;
  tray.querySelector('.diff-clear')?.addEventListener('click', () => {
    _lsSet(_LS.pins, []);
    paintDiffTray();
    paintWorkspaceBadge();
  });
  tray.querySelectorAll('.diff-tray-pop').forEach(b => {
    b.addEventListener('click', () => {
      const i = parseInt(b.dataset.pinIdx, 10);
      const list = pinList();
      list.splice(i, 1);
      _lsSet(_LS.pins, list);
      paintDiffTray();
      paintWorkspaceBadge();
    });
  });
  tray.querySelector('.diff-open')?.addEventListener('click', openDiffModal);
}

function openDiffModal() {
  const modal = $('#diff-modal');
  const pins = pinList();
  if (!modal || pins.length < 2) return;
  const ast = parseQuery(state.query);
  const terms = ast ? leafTermsForHighlight(ast).map(t => t.value) : [];

  const renderPane = (pin, idx) => {
    const para = state.paragraphById.get(pin.paraId);
    const doc  = para && state.documents.get(para.docId);
    if (!para) {
      return `<div class="diff-pane">
        <div class="folio">PIN ${String.fromCharCode(65 + idx)}</div>
        <p class="serif" style="color:var(--ink-3); font-style:italic">
          The pinned paragraph is no longer in the loaded corpus
          (the jurisprudence shard may not have been loaded yet — try
          opening the Jurisprudence scope first).
        </p>
      </div>`;
    }
    const outcome = (para.type === 'jur' && doc?.outcome)
      ? `<span class="outcome-badge outcome-${escape(doc.outcome)}">${escape(formatOutcome(doc.outcome))}</span>`
      : '';
    return `<div class="diff-pane">
      <div class="diff-pane-head">
        <span class="folio">PIN ${String.fromCharCode(65 + idx)}</span>
        ${outcome}
      </div>
      <h4 class="diff-pane-title">${escape(doc?.nameShort || doc?.name || para.docId)}</h4>
      <div class="diff-pane-meta">
        <span class="mono">${escape(doc?.signature || '')}</span>
        ${doc?.country ? `<span class="diff-pane-country">${escape(doc.country)}</span>` : ''}
        ${doc?.year ? `<span>${doc.year}</span>` : ''}
        <span class="diff-pane-pn">¶ ${escape(String(para.n ?? para.idx))}</span>
      </div>
      <p class="diff-pane-text">${highlight(para.text, terms)}</p>
    </div>`;
  };

  modal.hidden = false;
  modal.innerHTML = `
    <div class="diff-modal-backdrop"></div>
    <div class="diff-modal-card" role="dialog" aria-label="Compare paragraphs">
      <div class="diff-modal-head">
        <span class="folio garnet">SIDE-BY-SIDE COMPARISON</span>
        <button class="diff-modal-close" type="button" aria-label="Close">×</button>
      </div>
      <div class="diff-modal-grid">
        ${renderPane(pins[0], 0)}
        ${renderPane(pins[1], 1)}
      </div>
      <div class="diff-modal-foot folio">
        Pinned paragraphs · cleared from this view via the tray.
      </div>
    </div>`;
  modal.querySelector('.diff-modal-backdrop')?.addEventListener('click', closeDiffModal);
  modal.querySelector('.diff-modal-close')?.addEventListener('click', closeDiffModal);
}
function closeDiffModal() {
  const modal = $('#diff-modal');
  if (modal) { modal.hidden = true; modal.innerHTML = ''; }
}

// ─────────── v19.3: Report-a-problem modal ───────────
//
// Posts to /api/feedback (the unhrdb-api endpoint that lands feedback
// in /home/amuvmuser/unhrdb/feedback/feedback.jsonl on the VM). The
// endpoint is rate-limited to 5/hour/IP server-side; we don't need a
// client-side limit. When a paragraph is currently active in the
// dossier or the docs reader, we offer to attach paraId + docId as
// context — the user can untick to send a generic report instead.
function openReportModal({ paraId = null, docId = null } = {}) {
  const modal = $('#report-modal');
  if (!modal) return;

  // Resolve the active paragraph if not explicitly passed.
  const id = paraId || state.docsActiveParaId || state.activeId;
  const p  = id ? state.paragraphById.get(id) : null;
  const d  = p?.docId ? state.documents.get(p.docId) : (docId ? state.documents.get(docId) : null);

  const ctx = $('#report-context');
  const detail = $('#report-context-detail');
  if (id && p) {
    detail.textContent = `${id}${p.n != null ? ` · ¶${p.n}` : ''}${d?.signature ? `  ·  ${d.signature}` : ''}`;
    ctx.hidden = false;
    modal.dataset.paraId   = id;
    modal.dataset.docId    = p.docId || docId || '';
    modal.dataset.signature = d?.signature || '';
  } else {
    ctx.hidden = true;
    delete modal.dataset.paraId;
    delete modal.dataset.docId;
    delete modal.dataset.signature;
  }

  // Restore a draft if the user previously hit Submit and the API was
  // down — keeps them from losing what they typed.
  const draft = _lsGet(_LS.feedbackDraft, null);
  if (draft && draft.paraId === id) {
    const radio = $(`#report-form input[name="kind"][value="${draft.kind}"]`);
    if (radio) radio.checked = true;
    $('#report-message').value = draft.message || '';
    $('#report-contact').value = draft.contact || '';
  } else {
    $('#report-message').value = '';
    // Don't clobber email — users tend to re-use it.
  }
  $('#report-status').hidden = true;
  $('#report-status').textContent = '';
  $('#report-submit').disabled = false;
  _updateReportCharcount();

  modal._prevFocus = document.activeElement;   // a11y (audit Medium): restore on close
  modal.hidden = false;
  setTimeout(() => $('#report-message')?.focus(), 50);
}

function _updateReportCharcount() {
  const counter = $('#report-charcount');
  const ta = $('#report-message');
  if (counter && ta) counter.textContent = `${ta.value.length} / 280`;
}

function closeReportModal() {
  const modal = $('#report-modal');
  if (!modal) return;
  modal.hidden = true;
  // a11y (audit Medium): return focus to whatever opened the modal.
  if (modal._prevFocus && typeof modal._prevFocus.focus === 'function') modal._prevFocus.focus();
  modal._prevFocus = null;
}

async function submitReport(ev) {
  ev.preventDefault();
  const modal = $('#report-modal');
  const submitBtn = $('#report-submit');
  const status = $('#report-status');

  const kind = $('#report-form input[name="kind"]:checked')?.value || 'other';
  const message = $('#report-message').value.trim();
  const contact = $('#report-contact').value.trim();
  const paraId = modal.dataset.paraId || null;
  const docId  = modal.dataset.docId  || null;
  const signature = modal.dataset.signature || null;
  const para = paraId ? state.paragraphById.get(paraId) : null;
  const excerpt = para ? (para.text || '').replace(/\[\[fn:\d+\]\]/g, '').slice(0, 280) : null;

  // Auto-captured page context — what view, what URL, what query.
  const body = {
    kind,
    message: message || null,
    contact: contact || null,
    paraId, docId, signature,
    view:    state.view || 'search',
    url:     window.location.href.slice(0, 500),
    query:   state.query || null,
    scope:   state.scope || null,
    excerpt: excerpt,
  };

  // Persist a draft so a network failure doesn't lose the user's text.
  _lsSet(_LS.feedbackDraft, { paraId, kind, message, contact, ts: Date.now() });

  submitBtn.disabled = true;
  status.hidden = false;
  status.className = 'report-status is-pending';
  status.textContent = 'Submitting…';

  try {
    const res = await fetch(`${API_BASE}/api/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      let detail = 'Submit failed (' + res.status + ').';
      if (res.status === 429) detail = 'Too many reports from your IP — try again in an hour.';
      else if (res.status === 422) detail = 'Server rejected the report — comment may be too long.';
      throw new Error(detail);
    }
    const reply = await res.json().catch(() => ({}));
    // Success: clear the draft, close modal, show toast.
    try { localStorage.removeItem(_LS.feedbackDraft); } catch {}
    closeReportModal();
    showFeedbackToast(reply);
  } catch (e) {
    status.className = 'report-status is-err';
    status.textContent = (e.message || 'Submit failed.') + ' Your text is kept locally — retry when you have signal.';
    submitBtn.disabled = false;
  }
}

// Lightweight toast notifying the user that their report
// landed, with a deep link to the GitHub issue when the backend
// surfaces one. Auto-dismisses after 6s, manually closeable.
// Renders a small toast bottom-right. Used by feedback submit (with
// optional GitHub-issue link) AND by lightweight per-action confirmations
// (permalink copied, etc.) — pass `_msg` to override the default text +
// `_mark` to override the icon.
function showFeedbackToast(reply) {
  let toast = document.getElementById('feedback-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'feedback-toast';
    toast.className = 'feedback-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }
  const issueLink = reply && reply.issueUrl
    ? ` · <a href="${escape(reply.issueUrl)}" target="_blank" rel="noopener">issue #${escape(String(reply.issueNumber))}</a>`
    : '';
  // v19.57: optional in-app action link (e.g. "View in Workspace" after a
  // save). Same-tab — these are hash routes inside the app.
  const actionLink = reply && reply._linkHref
    ? ` <a href="${escape(reply._linkHref)}" class="feedback-toast-link">${escape(reply._linkText || 'Open')}</a>`
    : '';
  const msg = reply && reply._msg
    ? escape(reply._msg) + actionLink
    : `Thanks — report filed${issueLink}.`;
  const mark = reply && reply._mark ? escape(reply._mark) : '⚐';
  toast.innerHTML = `
    <span class="feedback-toast-mark">${mark}</span>
    <span class="feedback-toast-msg">${msg}</span>
    <button type="button" class="feedback-toast-close" aria-label="Dismiss">×</button>
  `;
  toast.classList.add('is-shown');
  toast.querySelector('.feedback-toast-close')?.addEventListener('click', () => {
    toast.classList.remove('is-shown');
  }, { once: true });
  setTimeout(() => toast.classList.remove('is-shown'), 4000);
}

// ─────────── B4 Year histogram ───────────
//
// Dynamic facet counts. Standard faceted-search
// pattern (Westlaw, JSTOR, Google Scholar): every count next to a
// facet value reflects "how many results would I see if I added/
// replaced this facet" — compute by applying ALL OTHER filters, but
// not the facet's own filter. Lets users do confident drill-down
// without ever clicking into an empty result set.
//
// Compute is naive (~30 ms for 7K paragraphs × 3 facets) but fast
// enough that we run it on every search. JUR/SP scopes that ride
// the API path skip dynamic counts — server doesn't expose facet
// breakdowns yet, and the static baseline counts are still correct
// for the API result set.
// Memo across one synchronous render burst: paintFacetCounts() and
// paintYearHistogram() both call this back-to-back, each doing a full
// O(N) scan of state.paragraphs. The memo is cleared on the next
// microtask — before any state-mutating event handler can run — so it
// only ever shares the result within a single render pass. (audit Medium perf)
let _dynFacetMemo;
let _dynFacetMemoSet = false;
function computeDynamicFacetCounts() {
  if (_dynFacetMemoSet) return _dynFacetMemo;
  _dynFacetMemo = _computeDynamicFacetCountsUncached();
  _dynFacetMemoSet = true;
  queueMicrotask(() => { _dynFacetMemoSet = false; _dynFacetMemo = undefined; });
  return _dynFacetMemo;
}
function _computeDynamicFacetCountsUncached() {
  // liteMode has no index but flexSearchIds() still works (linear scan).
  if (!state.paragraphs.length || (!state.searchIndex && !state.liteMode)) return null;

  // Apply scope filter (GC-only / SP-only / all) — committees/labels
  // don't span scopes so this gates the universe.
  const scopeOk = (p) => {
    if (state.scope === 'gc')  return p.type === 'gc' || p.type == null;
    if (state.scope === 'jur') return p.type === 'jur';
    if (state.scope === 'sp')  return p.type === 'sp';
    return true;
  };

  // Query filter — paragraphs whose ID survived the AST + body-filter
  // pipeline in runSearch (state.matchedIds, populated at the end of
  // the matching loop). Falling back to flexSearchIds(state.query) is
  // a LOOSE token match — it counted paragraphs that ultimately failed
  // the strict AST (missing phrase, NOT clause, etc.), so the
  // committee chips and year histogram over-counted vs the result
  // list. null when no query OR when no search has run yet.
  const queryIds = state.query
    ? (state.matchedIds || flexSearchIds(state.query))
    : null;
  const queryOk = (p) => !queryIds || queryIds.has(p.id);

  // Helper predicates per filter category. `except` skips the
  // category's own filter so its counts aren't self-zeroed.
  const matchesExcept = (p, except) => {
    if (!scopeOk(p) || !queryOk(p)) return false;

    if (except !== 'committee' && state.filters.committees.size) {
      const committees = p.committees || (p.committee ? [p.committee] : []);
      if (!committees.some(c => state.filters.committees.has(c))) return false;
    }
    if (except !== 'labels' && state.filters.labels.size) {
      const labels = p.labels || [];
      const want = [...state.filters.labels];
      if (state.filters.labelsMode === 'all') {
        if (!want.every(l => labels.includes(l))) return false;
      } else {
        if (!want.some(l => labels.includes(l))) return false;
      }
    }
    if (except !== 'year') {
      if (state.filters.yearMin != null && p.year != null && p.year < state.filters.yearMin) return false;
      if (state.filters.yearMax != null && p.year != null && p.year > state.filters.yearMax) return false;
    }
    if (state.searchInPreamble === false && p.isPreamble) return false;
    return true;
  };

  const committeeCounts = new Map();
  const labelCounts     = new Map();
  const yearCounts      = new Map();

  for (const p of state.paragraphs) {
    if (matchesExcept(p, 'committee')) {
      const list = p.committees || (p.committee ? [p.committee] : []);
      for (const c of list) {
        if (c) committeeCounts.set(c, (committeeCounts.get(c) || 0) + 1);
      }
    }
    if (matchesExcept(p, 'labels')) {
      const labels = p.labels || [];
      for (const l of labels) {
        labelCounts.set(l, (labelCounts.get(l) || 0) + 1);
      }
    }
    if (matchesExcept(p, 'year')) {
      if (p.year != null) yearCounts.set(p.year, (yearCounts.get(p.year) || 0) + 1);
    }
  }
  return { committeeCounts, labelCounts, yearCounts };
}

// v19.56.11: state.results-backed facet counts. When the API path is
// active for JUR / scope=all, computeDynamicFacetCounts() can't iterate
// paragraphs (only GC + SP live in state.paragraphs locally), so we
// derive committee + label counts from what the search actually
// returned. For the API top-200 slice this gives the visible-window
// count, which is what the user sees in the result list anyway.
// When state.apiTotal exceeds the rendered set and the result is the
// FULL dataset (no query, no filter), we restore the baseline counts
// from state.baseFacets so the rail goes back to its corpus snapshot
// instead of showing only the page-1 subset.
function computeResultsBasedFacetCounts() {
  const committeeCounts = new Map();
  const labelCounts = new Map();
  for (const item of state.results || []) {
    const p = item.p || item;
    if (!p) continue;
    const committees = p.committees || (p.committee ? [p.committee] : []);
    for (const c of committees) {
      if (c) committeeCounts.set(c, (committeeCounts.get(c) || 0) + 1);
    }
    const labels = p.labels || [];
    for (const l of labels) {
      labelCounts.set(l, (labelCounts.get(l) || 0) + 1);
    }
  }
  return { committeeCounts, labelCounts, yearCounts: new Map() };
}

// v19.57: build facet counts from the API's server-side aggregation
// (state.apiFacets — see runSearchViaApi). Accurate over the FULL
// match set, unlike computeResultsBasedFacetCounts which only sees the
// rendered ≤200-row page. Fixes the rail showing e.g. "CRPD 0" for a
// "disability" jurisprudence search that actually has 1,339 CRPD hits.
function computeApiFacetCounts() {
  const committeeCounts = new Map();
  const cf = state.apiFacets?.committees || {};
  for (const key of Object.keys(cf)) {
    if (key) committeeCounts.set(key, cf[key]);
  }
  // The API doesn't aggregate concerned-group labels yet, so leave
  // labelCounts empty — identical to the window path (adaptApiHit
  // returns no per-paragraph labels for API hits).
  return { committeeCounts, labelCounts: new Map(), yearCounts: new Map() };
}

function hasAnyQueryOrFilter() {
  return !!state.query
    || state.filters.committees.size
    || state.filters.labels.size
    || state.filters.outcomes?.size
    || state.filters.rightsKeywords?.size
    || state.filters.articles?.size
    || state.filters.countries?.size
    || state.filters.reportTypes?.size
    || state.filters.recThemes?.size
    || state.filters.recGroups?.size
    || state.filters.recSdgs?.size
    || state.filters.recOnly
    || (state.filters.yearMin != null && state.facets?.years && state.filters.yearMin > state.facets.years.min)
    || (state.filters.yearMax != null && state.facets?.years && state.filters.yearMax < state.facets.years.max);
}

// In-place facet count refresher. Runs after each paintResults.
// Updates the .dim count span on each committee chip + the .count
// span on each label checkbox. The histogram repaints fully (its
// bar heights change with counts).
function paintFacetCounts() {
  if (state.scope === 'rec') { paintRecFacetCounts(); return; }
  const usingApi = apiActive(state.scope);
  let counts = null;
  if (usingApi) {
    // v19.56.11: API path used to early-return here, leaving JUR chips
    // frozen on their static corpus counts even when the user typed a
    // query or cleared one. Now: when nothing is narrowing, repaint the
    // committee filter so chips show the baseline (full-corpus) counts;
    // otherwise derive counts from the just-returned result set.
    if (!hasAnyQueryOrFilter()) {
      paintCommitteeFilter(state.scope);
      paintLabelFilter();
      return;
    }
    // v19.57: prefer the server's full-match-set facet aggregation.
    // computeResultsBasedFacetCounts only sees the rendered ≤200-row
    // page, so a "disability" JUR search showed CRPD 0 even though
    // 1,339 CRPD paragraphs match. Fall back to the window count when
    // an older API build doesn't send `facets`.
    counts = state.apiFacets
      ? computeApiFacetCounts()
      : computeResultsBasedFacetCounts();
  } else {
    counts = computeDynamicFacetCounts();
  }
  if (!counts) return;
  const hasQueryOrFilter = !!state.query
                          || state.filters.committees.size
                          || state.filters.labels.size
                          || (state.filters.yearMin != null && state.facets?.years && state.filters.yearMin > state.facets.years.min)
                          || (state.filters.yearMax != null && state.facets?.years && state.filters.yearMax < state.facets.years.max);

  // Committees — each .chip has data-committee attribute pointing at
  // the value. Update the trailing .dim count span.
  document.querySelectorAll('#filter-committees .chip[data-committee], #filter-mandates .chip[data-committee]').forEach(chip => {
    const value = chip.dataset.committee;
    const count = counts.committeeCounts.get(value) || 0;
    const countEl = chip.querySelector('.dim');
    if (countEl) countEl.textContent = count.toLocaleString();
    // Visual cue: dim chips that would yield zero hits if clicked,
    // but only when there's an active query/filter (otherwise every
    // chip shows its full corpus count and dimming makes no sense).
    chip.classList.toggle('is-zero', hasQueryOrFilter && count === 0);
  });

  // SP mandate rail (v20) — owns its own row rendering; feed it the live
  // committee hit-counts so it can rank / hide-zeros / regroup.
  refreshSpRail(counts.committeeCounts, hasQueryOrFilter);

  // Concerned-group checkboxes — count span.
  document.querySelectorAll('#filter-labels label').forEach(lbl => {
    const cb = lbl.querySelector('input[type="checkbox"]');
    if (!cb || !cb.id?.startsWith('lbl-')) return;
    // Recover the original label value from the slug we generated
    // (lowercase + hyphens). Match against our facet keys.
    const span = lbl.querySelector('span:not(.count)');
    const value = span?.textContent?.trim();
    if (!value) return;
    const count = counts.labelCounts.get(value) || 0;
    const countEl = lbl.querySelector('.count');
    if (countEl) countEl.textContent = count.toLocaleString();
    lbl.classList.toggle('is-zero', hasQueryOrFilter && count === 0);
  });
}

// Inline SVG chart. Reads facets.years.histogram. Click a bar to set
// yearMin/yearMax to that single year; shift-click extends a range.
function paintYearHistogram() {
  const host = $('#year-histogram');
  if (!host) return;
  const hist = state.facets?.years?.histogram || [];
  if (!hist.length) { host.innerHTML = ''; return; }

  const yMin = state.facets.years.min;
  const yMax = state.facets.years.max;

  // Dynamic year counts from current query+filter (minus
  // year filter itself, so dragging the range doesn't self-zero the
  // bars). When no query/filter is active, falls back to corpus
  // baseline so first-paint shows the natural shape of the dataset.
  // Recommendations: the bars count UHRI records for the current query (or the
  // whole dataset), never the static corpus.
  const recCounts = state.scope === 'rec' ? recYearCounts() : null;
  const dynCounts = !recCounts && !apiActive(state.scope) ? computeDynamicFacetCounts() : null;
  const yearMap = dynCounts?.yearCounts;
  const hasAnyFilter = !!state.query
                      || state.filters.committees.size
                      || state.filters.labels.size;
  const useDyn = yearMap && hasAnyFilter;

  const effectiveCount = (b) => recCounts ? (recCounts.get(b.year) || 0) : useDyn ? (yearMap.get(b.year) || 0) : b.count;
  const noun = recCounts ? 'record' : 'paragraph';
  const maxCount = Math.max(1, ...hist.map(effectiveCount));

  const W = 240, H = 36;
  const barW = (W - (hist.length - 1) * 1) / hist.length;

  // Detect which bars fall inside the current filter range
  const inRange = (year) =>
    (state.filters.yearMin == null || year >= state.filters.yearMin) &&
    (state.filters.yearMax == null || year <= state.filters.yearMax);

  const bars = hist.map((b, i) => {
    const c = effectiveCount(b);
    const h = (c / maxCount) * H;
    const x = i * (barW + 1);
    const y = H - h;
    let cls = inRange(b.year) ? 'in-range' : 'out-range';
    if (c === 0) cls += ' is-zero';
    const tipBaseline = useDyn ? ` · ${b.count.toLocaleString()} in corpus` : '';
    return `<rect class="yh-bar ${cls}"
      data-year="${b.year}" data-count="${c}"
      x="${x.toFixed(1)}" y="${y.toFixed(1)}"
      width="${barW.toFixed(1)}" height="${Math.max(h,0.5).toFixed(1)}">
      <title>${b.year} · ${c.toLocaleString()} ${noun}${c===1?'':'s'}${tipBaseline}</title>
    </rect>`;
  }).join('');

  host.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" class="yh-svg" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Year histogram">
      ${bars}
    </svg>
    <div class="yh-axis"><span>${yMin}</span><span>${yMax}</span></div>`;

  host.querySelectorAll('.yh-bar').forEach(b => {
    b.addEventListener('click', (e) => {
      const y = parseInt(b.dataset.year, 10);
      if (e.shiftKey && state.filters.yearMin != null) {
        // shift-click extends the range
        state.filters.yearMin = Math.min(state.filters.yearMin, y);
        state.filters.yearMax = Math.max(state.filters.yearMax, y);
      } else {
        state.filters.yearMin = y;
        state.filters.yearMax = y;
      }
      $('#year-min').value = state.filters.yearMin;
      $('#year-max').value = state.filters.yearMax;
      paintYearFill();
      paintYearHistogram();
      runSearch();
    });
  });
}

// v19.57: removable "active filter" chips shown above the result list.
// Currently surfaces the year filter — when a user clicks a histogram
// bar (or drags the year slider) results can collapse sharply, and it
// wasn't obvious WHY. A chip near the results makes the narrowing
// visible and one-click removable.
function paintActiveFilters() {
  const host = document.getElementById('active-filters');
  if (!host) return;
  const chips = [];
  const yMin = state.facets?.years?.min;
  const yMax = state.facets?.years?.max;
  const fMin = state.filters.yearMin;
  const fMax = state.filters.yearMax;
  // Only show a chip when the year range is genuinely narrower than the
  // full corpus span (i.e. the user has actually filtered).
  if (yMin != null && yMax != null && fMin != null && fMax != null
      && (fMin > yMin || fMax < yMax)) {
    const label = fMin === fMax ? `Year ${fMin}` : `Years ${fMin}–${fMax}`;
    chips.push(`<button type="button" class="active-filter-chip" data-clear="year"
      aria-label="Remove year filter (${escape(label)})">
      <span class="active-filter-label">${escape(label)}</span>
      <span class="active-filter-x" aria-hidden="true">×</span></button>`);
  }
  if (!chips.length) { host.hidden = true; host.innerHTML = ''; return; }
  host.hidden = false;
  host.innerHTML = `<span class="folio active-filter-lead">Filtered to</span>${chips.join('')}`;
  host.querySelector('[data-clear="year"]')?.addEventListener('click', () => {
    state.filters.yearMin = state.facets.years.min;
    state.filters.yearMax = state.facets.years.max;
    const yi = document.getElementById('year-min');
    const ya = document.getElementById('year-max');
    if (yi) yi.value = state.filters.yearMin;
    if (ya) ya.value = state.filters.yearMax;
    paintYearFill();
    paintYearHistogram();
    runSearch();
  });
}

// v19.59 (Hick's-law declutter): the "Reset filters" button is hidden
// until at least one filter is actually active — otherwise it's a
// prominent full-width control that does nothing. Query alone doesn't
// count: reset clears the filters, not the query.
function paintResetVisibility() {
  const btn = document.getElementById('reset-filters');
  if (!btn) return;
  const f = state.filters;
  const yrs = state.facets?.years;
  const active = !!(
    f.committees.size || f.labels.size ||
    (f.reportTypes && f.reportTypes.size) ||
    (f.countries && f.countries.size) ||
    (f.outcomes && f.outcomes.size) ||
    (f.rightsKeywords && f.rightsKeywords.size) ||
    (f.articles && f.articles.size) ||
    (f.recThemes && f.recThemes.size) ||
    (f.recGroups && f.recGroups.size) ||
    (f.recSdgs && f.recSdgs.size) ||
    f.recOnly ||
    (yrs && f.yearMin != null && f.yearMin > yrs.min) ||
    (yrs && f.yearMax != null && f.yearMax < yrs.max)
  );
  btn.hidden = !active;
}

// ─────────── Workspace view + nav badge ───────────
function paintWorkspaceBadge() {
  const badge = $('#workspace-badge');
  if (!badge) return;
  const total = bmList().length + Object.keys(_lsGet(_LS.notes, {})).length
              + ssList().length + pinList().length;
  if (total === 0) { badge.hidden = true; badge.textContent = ''; return; }
  badge.hidden = false;
  badge.textContent = String(total);
}

function renderWorkspace() {
  const host = $('#workspace-body');
  if (!host) return;
  const bms = bmList();
  const notes = _lsGet(_LS.notes, {});
  const noteIds = Object.keys(notes);
  const pins = pinList();
  const ss = ssList();

  const totalItems = bms.length + noteIds.length + pins.length + ss.length;
  // Import is rendered even when the workspace is empty — restoring a JSON
  // backup into a fresh browser is exactly the empty-workspace case.
  const importBtn = `<button class="btn btn-ghost" id="ws-import-json" type="button" title="Restore a workspace from a JSON backup exported by this app (merges with what's already here)">⬆ Import</button>`;
  const exportBar = totalItems > 0 ? `
    <div class="ws-export-bar">
      <span class="dim mono">${totalItems} item${totalItems === 1 ? '' : 's'} in your workspace</span>
      <div class="ws-export-actions">
        <button class="btn btn-ghost" id="ws-export-md" type="button" title="Download a Markdown file with every bookmark, note, pin, and saved search">⬇ Markdown</button>
        <button class="btn btn-ghost" id="ws-export-tex" type="button" title="Download a LaTeX (.tex) file with each paragraph as a \\quote{} block + a thebibliography entry per source">⬇ LaTeX</button>
        <button class="btn btn-ghost" id="ws-export-json" type="button" title="Download a JSON backup of the entire workspace">⬇ JSON</button>
        ${importBtn}
      </div>
    </div>` : `
    <div class="ws-export-bar">
      <span class="dim mono">0 items in your workspace</span>
      <div class="ws-export-actions">${importBtn}</div>
    </div>`;

  host.innerHTML = `
    ${exportBar}
    <div class="ws-block">
      <h3 class="folio">★ Bookmarks <span class="dim">(${bms.length})</span></h3>
      ${bms.length === 0
        ? '<p class="serif dim">Click ☆ on any paragraph to bookmark it. Bookmarks live only in this browser.</p>'
        : `<ol class="ws-list">${bms.slice().reverse().map(b => _wsRowFor(b.paraId, 'bm')).join('')}</ol>`}
    </div>
    <div class="ws-block">
      <h3 class="folio">📝 Notes <span class="dim">(${noteIds.length})</span></h3>
      ${noteIds.length === 0
        ? '<p class="serif dim">Open a paragraph in the dossier and write a note — autosaved per paragraph.</p>'
        : `<ol class="ws-list">${noteIds.map(id => _wsRowFor(id, 'note')).join('')}</ol>`}
    </div>
    <div class="ws-block">
      <h3 class="folio">📌 Pinned for compare <span class="dim">(${pins.length}/2)</span></h3>
      ${pins.length === 0
        ? '<p class="serif dim">Pin two paragraphs and use the tray bottom-right to compare them side-by-side.</p>'
        : `<ol class="ws-list">${pins.map(p => _wsRowFor(p.paraId, 'pin')).join('')}</ol>`}
      ${pins.length === 2 ? '<button class="btn btn-garnet" id="ws-open-diff">Open comparison ⇆</button>' : ''}
    </div>
    <div class="ws-block">
      <h3 class="folio">💾 Saved searches <span class="dim">(${ss.length})</span></h3>
      ${ss.length === 0
        ? '<p class="serif dim">Save the current query + filter combination from the searchbar.</p>'
        : `<ol class="ws-list ws-searches">${ss.slice().reverse().map((s, i) => `
            <li class="ws-row ws-row-search">
              <a class="ws-search-link" href="${escape(s.url)}">${escape(s.name)}</a>
              <span class="mono dim">${new Date(s.savedAt).toLocaleDateString('en-GB')}</span>
              <button class="ws-row-del" type="button" data-ss-idx="${ss.length - 1 - i}" title="Remove">×</button>
              ${(() => {
                // v19.63 (P2 audit): preview line — a wall of self-named
                // saved searches ("housing 2019", "housing 2019 v2") is
                // unscannable without showing what each one actually runs.
                const sum = _savedSearchSummary(s.url);
                return sum ? `<span class="ws-search-preview mono dim">${escape(sum)}</span>` : '';
              })()}
            </li>`).join('')}
          </ol>`}
    </div>`;

  host.querySelectorAll('.ws-row-del[data-ss-idx]').forEach(b => {
    b.addEventListener('click', () => { ssRemove(parseInt(b.dataset.ssIdx, 10)); renderWorkspace(); });
  });
  host.querySelectorAll('.ws-row-del[data-bm-id]').forEach(b => {
    b.addEventListener('click', () => { bmToggle(b.dataset.bmId); renderWorkspace(); });
  });
  host.querySelectorAll('.ws-row-del[data-note-id]').forEach(b => {
    b.addEventListener('click', () => { noteSet(b.dataset.noteId, ''); renderWorkspace(); });
  });
  host.querySelectorAll('.ws-row-del[data-pin-id]').forEach(b => {
    b.addEventListener('click', () => { pinToggle(b.dataset.pinId); renderWorkspace(); });
  });
  $('#ws-open-diff')?.addEventListener('click', openDiffModal);

  // v15: every workspace row carries an inline note editor. Autosave on
  // input (debounced 600 ms) + on blur. Removing the last character clears
  // the note from storage so it stops appearing in the Notes section.
  host.querySelectorAll('.ws-row-note').forEach(ta => {
    let t;
    const id = ta.dataset.noteFor;
    const save = () => {
      noteSet(id, ta.value);
      paintWorkspaceBadge();
      // No re-render — that would steal focus mid-typing.
    };
    ta.addEventListener('input', () => { clearTimeout(t); t = setTimeout(save, 600); });
    ta.addEventListener('blur',  () => { clearTimeout(t); save(); });
  });

  // v15: workspace export. Markdown is human-readable; JSON is a full
  // backup the user can re-import (we'll add import in a later release).
  $('#ws-export-md')?.addEventListener('click', () => exportWorkspace('md'));
  $('#ws-export-tex')?.addEventListener('click', () => exportWorkspace('tex'));
  $('#ws-export-json')?.addEventListener('click', () => exportWorkspace('json'));
  $('#ws-import-json')?.addEventListener('click', importWorkspaceFromFile);

  host.querySelectorAll('.ws-jump').forEach(a => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      jumpToParagraph(a.dataset.paraId);
    });
  });
  // Saved-search links — same problem as ws-jump (the saved URL has no hash,
  // so a normal anchor click leaves the user in the workspace view). Intercept
  // and route through the single navigation helper.
  host.querySelectorAll('.ws-search-link').forEach(a => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      navigateToSearchUrl(a.getAttribute('href') || '');
    });
  });
  // v19.80: move saved items with superseded JUR ids onto canonical ids.
  _wsResolveLegacyIds();
}

// Extract a docId from a paragraph id of the form "<docId>-NNNN".  Used when
// the paragraph isn't yet in state.paragraphById (e.g. a workspace bookmark
// for a JUR case opened on a fresh page load before the JUR shard fetched).
// v19.80: JUR ids are "<docId>:<label>" — the docId is everything before the
// first colon (never part of a docId or a label); legacy ids stay positional.
function _docIdFromParaId(paraId) {
  if (!paraId) return null;
  const s = String(paraId);
  const colon = s.indexOf(':');
  if (colon > 0) return s.slice(0, colon);
  const m = s.match(/^(.+)-\d{4,}$/);
  return m ? m[1] : null;
}

// Unified jump-to-paragraph used by Workspace + cmdk + future entry points.
// Keys handled in one place:
//   - paragraph might live in a lazy shard (JUR) → load on demand
//   - scope might be on a different tab (gc/jur/sp) → switch
//   - URL needs ?p=<id>#search and the view must actually flip to 'search'
//     (replaceState alone does NOT fire hashchange, so setView never ran in v14).
async function jumpToParagraph(paraId) {
  if (!paraId) return;
  // v19.51.4 (audit C3): run-token. The JUR-corpus load below can take
  // multiple seconds on a cold cache; if the user clicks a different
  // workspace row mid-load, the older call's continuation would still
  // call setView/runSearch with the stale paraId and clobber the
  // newer click's state. Bail early if a newer jump is in flight.
  const runId = ++state.jumpRun;

  // Identify the target document, even if the paragraph itself isn't loaded
  let doc = state.documents.get(_docIdFromParaId(paraId) || '');
  const targetType = doc?.type || 'gc';
  const targetScope = targetType === 'jur' ? 'jur'
                    : targetType === 'sp'  ? 'sp'
                    : 'gc';

  // Pull the JUR shard if needed; the bookmark will only resolve once the
  // paragraph is in state.paragraphById.
  if (targetScope === 'jur' && !state.jur.loaded) {
    try { await loadJurCorpus(); } catch (e) { console.warn('[jur load failed]', e); }
    if (runId !== state.jumpRun) return;
  }

  // v19.80: a saved or synthesised JUR id may be superseded (positional
  // "<docId>-NNNN", or an earlier label). Resolve it now that the shards
  // and their legacyIds are in. A removed or unresolvable id — or a cmdk
  // "-0001" for a case that never had positional ids — opens the case's
  // first paragraph instead; the saved item itself is left as it is.
  if (targetScope === 'jur') {
    const canon = await resolveParagraphId(paraId);
    if (runId !== state.jumpRun) return;
    if (canon && canon !== paraId) {
      paraId = canon;
    } else if (!state.paragraphById.has(paraId) && doc) {
      let first = null;
      for (const p of state.paragraphs) {
        if (p.docId === doc.docId && (!first || (p.idx ?? 0) < (first.idx ?? 0))) first = p;
      }
      if (first) paraId = first.id;
    }
  }

  // Switch scope tab if we're not already on a compatible one.  "All sources"
  // is fine for any target — leave it alone if it's already active.
  if (state.scope !== targetScope && state.scope !== 'all') {
    document.querySelector(`.scope-opt[data-scope="${targetScope}"]`)?.click();
  }

  // Set the URL (preserve other query params), flip the view.
  const url = new URL(window.location);
  url.searchParams.set('p', paraId);
  url.hash = 'search';
  window.history.replaceState(null, '', url.toString());
  state.activeId = paraId;
  setView('search');                              // explicit — replaceState doesn't fire hashchange
  await runSearch();
  if (runId !== state.jumpRun) return;
  // paintResults drops an active id that is not in the current result set
  // (the bookmark may come from an earlier query); the paragraph itself is
  // resident, so restore it and paint the dossier from paragraphById.
  if (state.activeId !== paraId && state.paragraphById.has(paraId)) {
    state.activeId = paraId;
    paintDossier();
  }
}

// Saved-search anchor → navigate as if the user typed the saved URL,
// without leaving the workspace via a full page reload.
function navigateToSearchUrl(href) {
  if (!href) return;
  // If href is an absolute URL on the same origin, keep only the path/search/hash.
  let path = href;
  try {
    const u = new URL(href, window.location.href);
    path = u.pathname + u.search + (u.hash || '#search');
  } catch {
    if (!href.includes('#')) path = href + '#search';
  }
  window.history.replaceState(null, '', path);
  applyUrlState(decodeUrlState());
  setView('search');
  runSearch();
}

function _wsRowFor(paraId, kind) {
  const para = state.paragraphById.get(paraId);
  // Documents are loaded eagerly (Tier-1 jur docs included), so we can show
  // the case symbol + title even when the paragraph itself is from a shard
  // that hasn't been fetched yet.
  const docId = para?.docId || _docIdFromParaId(paraId);
  const doc = state.documents.get(docId || '');
  const sig = doc?.signature || doc?.symbol || paraId;
  const where = doc?.country ? ` · ${escape(doc.country)}` : '';

  // v15: snippets are full-text by default. Long ones (≥320 chars) get a
  // "Show less" toggle (`<details>`) so the workspace stays scannable.
  const fullText = para?.text || '';
  const longText = fullText.length >= 320;
  const snippetHtml = para
    ? (longText
        ? `<details class="ws-snippet-fold" open><summary class="ws-snippet-toggle dim">Collapse</summary><p class="ws-row-snippet serif">${escape(fullText)}</p></details>`
        : `<p class="ws-row-snippet serif">${escape(fullText)}</p>`)
    : `<p class="ws-row-snippet serif"><em>(paragraph body will load when you open this scope — click ${escape(sig)} to navigate)</em></p>`;

  const dataAttr = kind === 'bm' ? `data-bm-id="${escape(paraId)}"`
                 : kind === 'note' ? `data-note-id="${escape(paraId)}"`
                 : kind === 'pin' ? `data-pin-id="${escape(paraId)}"` : '';

  // v15: every row gets an editable note. Lets users add/edit notes directly
  // from the workspace without having to navigate to the dossier first.
  const existingNote = _lsGet(_LS.notes, {})[paraId] || '';
  const noteEditor = `<textarea class="ws-row-note serif" data-note-for="${escape(paraId)}"
                              placeholder="Add a private note — autosaved to this browser."
                              rows="2">${escape(existingNote)}</textarea>`;

  return `<li class="ws-row" data-para-id="${escape(paraId)}">
    <div class="ws-row-meta">
      <a class="ws-jump mono" href="#search" data-para-id="${escape(paraId)}">${escape(sig)}</a>
      ${para?.n != null ? `<span class="dim mono">¶${escape(String(para.n))}</span>` : ''}
      <span class="dim">${escape(doc?.nameShort || doc?.name || '')}${where}</span>
    </div>
    ${snippetHtml}
    ${noteEditor}
    <button class="ws-row-del" type="button" ${dataAttr} title="Remove">×</button>
  </li>`;
}

// v15: export the entire personal workspace (bookmarks + notes + pins + saved
// searches) as either Markdown (human-readable, drop into Obsidian/Word/etc.)
// or JSON (full structured backup).  Both formats include the source signature
// + paragraph number + full body text where the paragraph is currently loaded.
// v19.51.7 (Tier B.4): LaTeX export. Emits a self-contained `.tex`
// fragment with one `\quote{}` block per paragraph (each paragraph
// labelled with the case/GC signature + ¶N) plus a thebibliography
// section keyed by signature. Designed to drop straight into an
// academic paper without further editing — the user can `\input` the
// file or paste the contents into their main `.tex`.
function _texEscape(s) {
  return String(s ?? '')
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_{}])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}')
    .replace(/“|”/g, '"')
    .replace(/‘|’/g, "'")
    .replace(/—/g, '---')
    .replace(/–/g, '--');
}

function _texCiteKey(sig, paraId) {
  // BibTeX-friendly citation key: alphanumerics from signature +
  // a paragraph suffix when present.
  const base = (sig || paraId || '').replace(/[^A-Za-z0-9]+/g, '');
  return base || 'unhrdb';
}

function _buildLatexExport(rows, ss, bms, notes, pins) {
  const lines = [];
  lines.push('% UN Human Rights Database — Workspace export');
  lines.push(`% Exported ${new Date().toLocaleString('en-GB')}`);
  lines.push('% ' + [
    `${bms.length} bookmark${bms.length === 1 ? '' : 's'}`,
    `${Object.keys(notes).length} note${Object.keys(notes).length === 1 ? '' : 's'}`,
    `${pins.length} pinned`,
    `${ss.length} saved search${ss.length === 1 ? '' : 'es'}`,
  ].join(' · '));
  lines.push('%');
  lines.push('% Drop this file into your paper with \\input{unhrdb-workspace-…}.');
  lines.push('% Each paragraph is wrapped in a `quote` environment plus a');
  lines.push('% \\cite key. Bibliography entries are at the bottom.');
  lines.push('');

  // Paragraphs as quote blocks.
  for (const r of rows) {
    const key = _texCiteKey(r.sig, r.paraId);
    const sigEsc = _texEscape(r.sig);
    const paraLabel = r.paragraphN != null ? `\\textparagraph{}~${_texEscape(String(r.paragraphN))}` : '';
    lines.push(`% ${r.sig}${r.paragraphN != null ? ` ¶${r.paragraphN}` : ''}`);
    lines.push('\\begin{quote}');
    if (r.text) {
      // Word-wrap quoted text at ~80 chars to keep the .tex readable
      // without altering output. LaTeX collapses internal whitespace.
      const wrapped = (r.text).replace(/\s+/g, ' ').trim();
      lines.push(_texEscape(wrapped));
    } else {
      lines.push(`\\emph{(paragraph body not yet loaded; open \\texttt{${sigEsc}} in the app)}`);
    }
    lines.push(`\\hfill --- \\cite[${paraLabel}]{${key}}`);
    lines.push('\\end{quote}');
    if (r.note) {
      lines.push(`\\paragraph*{Note} ${_texEscape(r.note)}`);
    }
    lines.push('');
  }

  // Bibliography.
  if (rows.length) {
    lines.push('\\begin{thebibliography}{99}');
    const seen = new Set();
    for (const r of rows) {
      const key = _texCiteKey(r.sig, r.paraId);
      if (seen.has(key)) continue;
      seen.add(key);
      // The issuing body from the same fields the citation copy uses —
      // a CAT or CRPD decision is not a Human Rights Committee decision,
      // and a mandate-holder report is not a treaty body's at all.
      const doc = state.documents.get(_docIdFromParaId(r.paraId) || '') || null;
      let author = '';
      try { author = doc ? (_citeBaseFields(doc).authorLong || '') : ''; } catch {}
      author = _texEscape(author || (r.country ? 'UN Human Rights Committee' : 'UN Treaty Body'));
      const title = _texEscape(r.title || r.sig);
      const sig   = _texEscape(r.sig);
      const yr    = r.year || '';
      const url   = r.sourceLink ? `\\url{${r.sourceLink}}` : '';
      lines.push(`\\bibitem{${key}} ${author}, \\emph{${title}}, ${sig}${yr ? ` (${yr})` : ''}${url ? ', ' + url : ''}.`);
    }
    lines.push('\\end{thebibliography}');
    lines.push('');
  }

  // Saved searches as a comment block (not citable, but useful trace).
  if (ss.length) {
    lines.push('% Saved searches:');
    for (const s of ss) {
      const url = (location.origin || '') + (s.url.startsWith('/') ? s.url : '/' + s.url);
      lines.push(`%   ${s.name}: ${url}`);
    }
  }

  return lines.join('\n') + '\n';
}

// v19.63 (P2 audit): human-readable one-liner for a saved-search URL —
// query · scope · committees · years · footnotes. Tolerates URLs saved by
// older versions (missing params just don't render).
function _savedSearchSummary(url) {
  let u;
  try { u = new URLSearchParams(String(url).split('?')[1] || ''); }
  catch { return ''; }
  const bits = [];
  const q = u.get(URL_KEYS.q);
  if (q) {
    const trimmed = q.length > 48 ? q.slice(0, 48) + '…' : q;
    // Already-quoted phrase queries keep their own quotes.
    bits.push(/^".*"$/.test(trimmed) ? trimmed : `“${trimmed}”`);
  }
  const scope = u.get(URL_KEYS.scope);
  const scopeLabel = { jur: 'Jurisprudence', sp: 'Special Procedures', all: 'All sources' }[scope];
  if (scopeLabel) bits.push(scopeLabel);
  const tb = u.get(URL_KEYS.tb);
  if (tb) bits.push(tb.split('|').join(', '));
  const y1 = u.get(URL_KEYS.y1), y2 = u.get(URL_KEYS.y2);
  if (y1 || y2) bits.push(`${y1 || '…'}–${y2 || '…'}`);
  if (u.get(URL_KEYS.fn) === '1') bits.push('+footnotes');
  return bits.join(' · ');
}

function exportWorkspace(fmt) {
  const bms = bmList();
  const notes = _lsGet(_LS.notes, {});
  const pins = pinList();
  const ss = ssList();
  const stamp = new Date().toISOString().slice(0, 10);

  // Build a unified record per paragraph id so the user gets ONE block per
  // paragraph in markdown, with [bookmark][note][pinned] tags.
  const ids = new Set([
    ...bms.map(b => b.paraId),
    ...Object.keys(notes),
    ...pins.map(p => p.paraId),
  ]);
  const rows = [...ids].map(id => {
    const para = state.paragraphById.get(id);
    const doc = state.documents.get(para?.docId || _docIdFromParaId(id) || '');
    return {
      paraId: id,
      sig:    doc?.signature || doc?.symbol || id,
      title:  doc?.name || doc?.nameShort || '',
      country: doc?.country || null,
      year:   doc?.year || null,
      paragraphN: para?.n ?? null,
      text:   para?.text || null,
      labels: para?.labels || [],
      sourceLink: officialSourceUrl(doc) || null,
      bookmarked: bms.some(b => b.paraId === id),
      pinned:     pins.some(p => p.paraId === id),
      note:       notes[id] || null,
    };
  });

  let blob, filename, mime;
  if (fmt === 'tex' || fmt === 'latex') {
    blob = new Blob([_buildLatexExport(rows, ss, bms, notes, pins)], { type: 'text/x-tex' });
    filename = `unhrdb-workspace-${stamp}.tex`;
    mime = 'text/x-tex';
  } else if (fmt === 'json') {
    const payload = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      source: 'UN Human Rights Database',
      counts: { bookmarks: bms.length, notes: Object.keys(notes).length, pins: pins.length, savedSearches: ss.length },
      paragraphs: rows,
      savedSearches: ss,
    };
    blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    filename = `unhrdb-workspace-${stamp}.json`;
    mime = 'application/json';
  } else {
    const lines = [];
    lines.push(`# UN Human Rights Database — Workspace export`);
    lines.push('');
    lines.push(`*Exported on ${new Date().toLocaleString('en-GB')}*`);
    lines.push('');
    lines.push(`- ${bms.length} bookmark${bms.length === 1 ? '' : 's'}`);
    lines.push(`- ${Object.keys(notes).length} note${Object.keys(notes).length === 1 ? '' : 's'}`);
    lines.push(`- ${pins.length} pinned for compare`);
    lines.push(`- ${ss.length} saved search${ss.length === 1 ? '' : 'es'}`);
    lines.push('');
    if (rows.length) {
      lines.push('## Paragraphs');
      lines.push('');
      for (const r of rows) {
        const tags = [
          r.bookmarked ? '★ bookmarked' : null,
          r.pinned ? '📌 pinned' : null,
          r.note ? '📝 note' : null,
        ].filter(Boolean).join(' · ');
        lines.push(`### ${r.sig}${r.paragraphN != null ? ` ¶${r.paragraphN}` : ''}`);
        if (r.title)  lines.push(`*${r.title}*${r.country ? ` — ${r.country}` : ''}${r.year ? ` (${r.year})` : ''}`);
        if (tags)     lines.push(`<small>${tags}</small>`);
        lines.push('');
        if (r.text)   lines.push(`> ${r.text.replace(/\n+/g, ' ')}`);
        else          lines.push(`> *(paragraph body not yet loaded — open ${r.sig} in the app to fetch)*`);
        if (r.note) {
          lines.push('');
          lines.push(`**Note:** ${r.note}`);
        }
        if (r.sourceLink) {
          lines.push('');
          lines.push(`[Open original document](${r.sourceLink})`);
        }
        lines.push('');
        lines.push('---');
        lines.push('');
      }
    }
    if (ss.length) {
      lines.push('## Saved searches');
      lines.push('');
      for (const s of ss) {
        const url = (location.origin || '') + (s.url.startsWith('/') ? s.url : '/' + s.url);
        lines.push(`- **${s.name}** — [reopen](${url}) *(saved ${new Date(s.savedAt).toLocaleDateString('en-GB')})*`);
      }
      lines.push('');
    }
    blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
    filename = `unhrdb-workspace-${stamp}.md`;
    mime = 'text/markdown';
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 100);
}

// v19.63: workspace import — the missing half of the JSON export above.
// Reads a backup produced by exportWorkspace('json') and MERGES it into
// localStorage (never clobbers): bookmarks/pins dedupe by paraId, notes
// only fill ids that have no local note, saved searches dedupe by URL.
// Pins respect the max-2 compare cap. Restoring into a fresh browser
// (the cleared-cache / new-device case) is the primary scenario.
function importWorkspaceFromFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      let data;
      try { data = JSON.parse(String(reader.result || '')); }
      catch {
        showFeedbackToast({ ok: false, _mark: '⚠', _msg: 'Not a valid JSON file.' });
        return;
      }
      const rows = Array.isArray(data?.paragraphs) ? data.paragraphs : null;
      const importedSs = Array.isArray(data?.savedSearches) ? data.savedSearches : [];
      if (!rows && !importedSs.length) {
        showFeedbackToast({ ok: false, _mark: '⚠', _msg: 'Unrecognised backup — expected a workspace JSON exported from this app.' });
        return;
      }
      const bms = bmList();
      const notes = _lsGet(_LS.notes, {});
      const pins = pinList();
      const ss = ssList();
      let nBm = 0, nNote = 0, nPin = 0, nSs = 0;
      for (const r of rows || []) {
        const id = r && r.paraId;
        if (!id || typeof id !== 'string') continue;
        const docId = _docIdFromParaId(id) || state.paragraphById.get(id)?.docId || null;
        if (r.bookmarked && !bms.some(b => b.paraId === id)) {
          bms.push({ paraId: id, docId, addedAt: Date.now() });
          nBm++;
        }
        if (r.note && typeof r.note === 'string' && !notes[id]) {
          notes[id] = r.note;
          nNote++;
        }
        if (r.pinned && pins.length < 2 && !pins.some(p => p.paraId === id)) {
          pins.push({ paraId: id, docId, addedAt: Date.now() });
          nPin++;
        }
      }
      for (const s of importedSs) {
        if (s && s.url && s.name && !ss.some(x => x.url === s.url)) {
          ss.push({ name: String(s.name), url: String(s.url), savedAt: s.savedAt || Date.now() });
          nSs++;
        }
      }
      _lsSet(_LS.bm, bms);
      _lsSet(_LS.notes, notes);
      _lsSet(_LS.pins, pins);
      _lsSet(_LS.ss, ss);
      paintWorkspaceBadge();
      refreshResultMarks();
      renderWorkspace();   // repaint the lists with the merged items
      const total = nBm + nNote + nPin + nSs;
      showFeedbackToast({ ok: true, _mark: '⬆', _msg: total
        ? `Imported ${nBm} bookmark${nBm === 1 ? '' : 's'}, ${nNote} note${nNote === 1 ? '' : 's'}, ${nPin} pin${nPin === 1 ? '' : 's'}, ${nSs} saved search${nSs === 1 ? '' : 'es'}.`
        : 'Nothing new to import — everything in the backup is already here.' });
    };
    reader.readAsText(file);
  });
  input.click();
}

// v15: dossier resize handle. The user drags the slim gutter between the
// results column and the dossier; we update --col-dossier live and persist
// the px width to localStorage on mouseup. Double-click resets to 440 px.
const _DOSSIER_DEFAULT = 440;
const _DOSSIER_MIN = 280;
const _DOSSIER_MAX = 900;

function initDossierResizer() {
  const handle = document.getElementById('dossier-resizer');
  if (!handle) return;

  // Restore saved width
  const saved = parseInt(_lsGet(_LS.dossierWidth, _DOSSIER_DEFAULT), 10);
  if (!Number.isNaN(saved)) {
    document.documentElement.style.setProperty('--col-dossier', clampDossier(saved) + 'px');
  }

  // Drag-to-resize. Pointer events handle mouse + touch + pen with one path.
  let dragging = false;
  const onMove = (ev) => {
    if (!dragging) return;
    const x = ev.clientX ?? (ev.touches && ev.touches[0]?.clientX);
    if (x == null) return;
    const newW = clampDossier(window.innerWidth - x);
    document.documentElement.style.setProperty('--col-dossier', newW + 'px');
  };
  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('is-dragging');
    document.body.classList.remove('is-resizing-dossier');
    const cur = getComputedStyle(document.documentElement).getPropertyValue('--col-dossier').trim();
    const px  = parseInt(cur, 10);
    if (!Number.isNaN(px)) _lsSet(_LS.dossierWidth, px);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
  };
  handle.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    dragging = true;
    handle.classList.add('is-dragging');
    document.body.classList.add('is-resizing-dossier');
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });

  // Double-click to reset.
  handle.addEventListener('dblclick', () => {
    document.documentElement.style.setProperty('--col-dossier', _DOSSIER_DEFAULT + 'px');
    _lsSet(_LS.dossierWidth, _DOSSIER_DEFAULT);
  });

  // Keyboard: ←/→ nudge by 16 px when handle has focus.
  handle.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    const cur = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--col-dossier'), 10) || _DOSSIER_DEFAULT;
    const next = clampDossier(cur + (ev.key === 'ArrowLeft' ? 16 : -16));
    document.documentElement.style.setProperty('--col-dossier', next + 'px');
    _lsSet(_LS.dossierWidth, next);
  });
}

function clampDossier(px) {
  // v19.63 (P1 audit): viewport-aware ceiling — never let the dossier
  // crush the results column below ~380px of readable width
  // (filters 260 + gutter 6 + results 380 reserved).
  const viewportMax = window.innerWidth - 260 - 6 - 380;
  const max = Math.min(_DOSSIER_MAX, Math.max(_DOSSIER_MIN, viewportMax));
  return Math.max(_DOSSIER_MIN, Math.min(max, Math.round(px)));
}

// v15: dossier font-size preference. 'S' / 'M' / 'L' map to multipliers
// 0.9 / 1 / 1.15 applied via the --dossier-font CSS variable.
const _DOSSIER_FONT_SCALE = { S: 0.9, M: 1, L: 1.15 };
function applyDossierFontPref(letter) {
  const m = _DOSSIER_FONT_SCALE[letter] || 1;
  document.documentElement.style.setProperty('--dossier-font', String(m));
  _lsSet(_LS.dossierFont, letter);
  // Visual sync if the dossier is on screen.
  document.querySelectorAll('.dossier-font-controls button').forEach(b => {
    b.classList.toggle('is-active', b.dataset.fontKey === letter);
  });
}
function initDossierFontPref() {
  const saved = _lsGet(_LS.dossierFont, 'L');
  applyDossierFontPref(saved);
}

// ─────────── Compact sticky header (v19.20) ───────────
// initCompactHeader removed in v19.50.2 (audit M6). The pre-v19.43-fix3
// design had the window scroll, so the masthead could shrink on
// scroll. The current app-shell layout (window never scrolls; only
// the centre column scrolls inside its own pane) makes the helper a
// permanent no-op. Removed here; CSS still reserves space via
// --mast-h on :root, set elsewhere.

// ─────────── Helpers ───────────
function escape(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function highlight(text, terms) {
  if (!terms || !terms.length) return escape(text);
  const sorted = [...new Set(terms)].sort((a, b) => b.length - a.length);
  const escaped = escape(text);
  // v19.46: build an accent-insensitive pattern so a query for "Sanjuan"
  // still highlights "Sanjuán" in the displayed text. accentInsensitivePattern()
  // expands each ASCII letter into a class covering its accented variants.
  // The text is already escaped, so a term must not match inside an
  // entity (&#39; &amp; …): "39" in "child&#39;s" would otherwise split it.
  const re = new RegExp('(' + sorted.map(t => accentInsensitivePattern(t)).join('|') + ')(?![^&\\s<]*;)', 'gi');
  return escaped.replace(re, '<mark class="hl">$1</mark>');
}

// v19.56.8: tag-aware highlight — apply search-term <mark> wrappers to
// HTML that *already contains tags* without injecting marks inside tag
// attributes or splitting button boundaries. We split the input on tag
// boundaries (same trick annotateTreatyText uses), apply highlight on
// each text segment, and stitch back. Used when an annotation pass has
// already run (footnote markers + treaty-article-ref buttons) and we
// just want to layer in the search-term highlights on top.
// Critically: text inside a button's display content (between <button …>
// and </button>) still gets highlighted, so "article 6" → button with
// "<mark>6</mark>" inside it. The button still works because its
// click handler reads data-treaty / data-article from the *attributes*,
// not the text.
function highlightTagAware(html, terms) {
  if (!html) return html;
  const cleanTerms = [...new Set((terms || []).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  if (!cleanTerms.length) return html;
  const re = new RegExp(
    '(' + cleanTerms.map(t => accentInsensitivePattern(t)).join('|') + ')(?![^&\\s<]*;)',
    'gi'
  );
  const tagRe = /<[^>]*>/g;
  let result = '';
  let lastIdx = 0;
  let m;
  while ((m = tagRe.exec(html)) !== null) {
    if (m.index > lastIdx) {
      result += html.slice(lastIdx, m.index).replace(re, '<mark class="hl">$1</mark>');
    }
    result += m[0];
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < html.length) {
    result += html.slice(lastIdx).replace(re, '<mark class="hl">$1</mark>');
  }
  return result;
}

// ─────────── Footnote helpers (v19.8) ───────────
//
// Convention: paragraph.text may contain marker tokens of the form `[[fn:N]]`
// where N matches an entry in paragraph.footnotes (an array of {n, text}).
// Paragraphs that lack footnotes never carry markers, so existing 7,103¶
// render exactly as before.
//
// stripFnMarkers(text)              → text with [[fn:N]] removed (search/snippets)
// renderParagraphHtml(text, fns)    → escaped HTML with marker tokens replaced
//                                     by clickable <button> anchors. The button
//                                     carries data-fn-n + data-fn-text so a
//                                     single delegated handler can drive the
//                                     popover anywhere we render paragraphs.
//
const FN_MARKER_RE = /\[\[fn:(\d+)\]\]/g;
function stripFnMarkers(text) {
  return String(text || '').replace(FN_MARKER_RE, '');
}
// Many GCs end a "scene-setting" paragraph with the trailing label of the
// next subsection — e.g. CESCR GC15 ¶20 ends with "(a) Obligations to
// respect" before ¶21–23 elaborate that obligation. Visually break the
// label onto its own line so it reads as a heading rather than a sentence
// continuation.
// "(letter) Capitalized phrase" — CESCR general comments (GC15 ¶20 ends with
// "(a) Obligations to respect", a label introducing the next subsection).
const SUBHEAD_PAREN_RE = /(\([a-z]\)\s+[A-Z][^<]*)\s*$/;
// "E. Precautionary principle in the use…" — special-procedures reports,
// where the PDF extraction glued the next section's heading onto the tail of
// the paragraph before it (10 363 paragraphs across the SP corpus). Markers
// run A–Z, I–XL and 1–99, all three interleaved within a single report, and
// the sentence before them is often cut off mid-flow with no full stop.
//
// The token before the marker must therefore START lowercase, or be sentence
// punctuation. That is what separates a heading from a middle initial: "…of
// neurotechnologies E. Precautionary principle" is a heading, "Juan E.
// Méndez" is a name. A trailing colon is rejected for the same reason.
const SUBHEAD_SECTION_RE =
  /((?:[.!?,;:)”"']|\b[a-z][a-z’'-]*))\s+((?:[A-Z]|[IVXL]{1,5}|\d{1,2})\.\s+[A-Z][^.<:]{6,110})\s*$/;

function emphasiseTrailingSubhead(html, docType) {
  // We have to be careful: many paragraphs contain in-line enumerated lists
  // (a) … (b) … (c) … which we must NOT collapse into a single subheader.
  // The two heuristics below reject those:
  //   • the label must be reasonably short (subheaders are 3–8 words);
  //   • the label must not itself contain another "(letter)" marker.
  const s = String(html || '');
  const m = s.match(SUBHEAD_PAREN_RE);
  if (m) {
    const label = m[1].trim();
    if (label.length <= 80 && !/\([a-z]\)/.test(label.slice(3))) {
      return s.replace(SUBHEAD_PAREN_RE, `<span class="docs-reader-subhead">${label}</span>`);
    }
    return s;
  }
  // The lettered form stays off outside the special-procedures corpus: in
  // jurisprudence the same shape matches a signature block, where
  // "R. Lallah Appendix English" is a Committee member, not a heading.
  if (docType !== 'sp') return s;
  return s.replace(SUBHEAD_SECTION_RE, (_all, before, label) =>
    `${before} <span class="docs-reader-subhead">${label.trim()}</span>`);
}

// Rebuild an outline for special-procedures reports whose section structure
// was never extracted. They still announce their sections in the prose — the
// heading is glued to the tail of the paragraph before it — so the same
// detection that breaks those headings out visually can drive the drawer.
//
// This deliberately does NOT set `p.section`. That field makes the reader emit
// an <h3> rollup before the paragraph, which would print the heading twice:
// once at the tail of the paragraph that carries it, once as the rollup. The
// 342 reports whose sections WERE extracted keep using the real field.
//
// Markers nest the way UN reports do: roman = section, letter = subsection,
// digit = sub-subsection.
const _spOutlineCache = new Map();
function derivedSpOutline(doc, paragraphs) {
  if (doc?.type !== 'sp' || !paragraphs?.length) return null;
  const cacheKey = `${doc.docId}:${paragraphs.length}`;
  if (_spOutlineCache.has(cacheKey)) return _spOutlineCache.get(cacheKey);

  let result = null;
  // Only for reports that have no extracted structure of their own.
  if (!paragraphs.some(p => p.section)) {
    const groups = [];
    const keyByParaId = new Map();
    let roman = '', letter = '', path = null;
    // I, V, X and L are both letters and roman numerals. "H." then "I." is a
    // letter series; "IV." then "V." is a roman one. Decide by which series
    // the marker continues.
    let lastLetter = '', lastRoman = 0;
    const ROMAN = { I: 1, V: 5, X: 10, L: 50 };
    const romanValue = (s) => {
      let total = 0;
      for (let i = 0; i < s.length; i++) {
        const v = ROMAN[s[i]] || 0;
        total += (ROMAN[s[i + 1]] || 0) > v ? -v : v;
      }
      return total;
    };
    const classify = (marker) => {
      if (/^\d{1,2}$/.test(marker)) return 'digit';
      if (!/^[IVXL]+$/.test(marker)) return /^[A-Z]$/.test(marker) ? 'letter' : 'digit';
      if (marker.length > 1) return 'roman';
      const nextLetter = lastLetter && marker.charCodeAt(0) === lastLetter.charCodeAt(0) + 1;
      const nextRoman = romanValue(marker) === lastRoman + 1;
      if (nextLetter && !nextRoman) return 'letter';
      if (nextRoman && !nextLetter) return 'roman';
      return lastLetter ? 'letter' : 'roman';
    };

    for (const p of paragraphs) {
      // A paragraph belongs to the section announced before it — including
      // the one whose own tail announces the next section.
      if (path) {
        const key = path.join(' › ');
        keyByParaId.set(p.id, key);
        const cur = groups[groups.length - 1];
        if (cur && cur.key === key) {
          cur.lastN = p.n ?? cur.lastN;
        } else {
          groups.push({ key, path: path.slice(), depth: path.length - 1,
                        firstId: p.id, firstN: p.n ?? null, lastN: p.n ?? null });
        }
      }
      const m = SUBHEAD_SECTION_RE.exec(String(p.text || ''));
      if (!m) continue;
      const label = m[2].trim();
      const marker = /^([^.]+)\./.exec(label)?.[1] || '';
      const kind = classify(marker);
      if (kind === 'roman') {
        roman = label; letter = ''; lastLetter = ''; lastRoman = romanValue(marker);
        path = [label];
      } else if (kind === 'letter') {
        letter = label; lastLetter = marker;
        path = roman ? [roman, label] : [label];
      } else {
        path = [roman, letter, label].filter(Boolean);
      }
    }
    if (groups.length) result = { groups, keyByParaId };
  }
  // Each entry holds a per-paragraph key map; drop them wholesale rather than
  // letting a long browsing session accumulate one per report.
  if (_spOutlineCache.size > 32) _spOutlineCache.clear();
  _spOutlineCache.set(cacheKey, result);
  return result;
}

function renderParagraphHtml(text, footnotes, opts = {}) {
  const t = String(text || '');
  const terms = opts.terms || null;
  const noMarkers = opts.noMarkers === true;

  // Fast paths -------------------------------------------------------------
  if (!FN_MARKER_RE.test(t)) {
    FN_MARKER_RE.lastIndex = 0;
    return terms ? highlight(t, terms) : escape(t);
  }
  FN_MARKER_RE.lastIndex = 0;
  if (noMarkers) {
    const bare = stripFnMarkers(t);
    return terms ? highlight(bare, terms) : escape(bare);
  }

  // Build a quick lookup: marker N → full footnote object so the popover
  // can show resolvedText for Ibid / See-note / See-para references.
  const byN = new Map();
  if (Array.isArray(footnotes)) {
    for (const f of footnotes) {
      if (f && f.n != null) byN.set(Number(f.n), f);
    }
  }

  // Tokenise around markers so we can highlight the prose chunks while
  // keeping marker buttons un-highlighted.
  let html = '';
  let last = 0;
  let m;
  FN_MARKER_RE.lastIndex = 0;
  while ((m = FN_MARKER_RE.exec(t)) !== null) {
    const before = t.slice(last, m.index);
    html += terms ? highlight(before, terms) : escape(before);
    const n = Number(m[1]);
    html += _fnButtonHtml(n, byN.get(n));
    last = m.index + m[0].length;
  }
  const tail = t.slice(last);
  html += terms ? highlight(tail, terms) : escape(tail);
  return html;
}

// One footnote marker button. Lettered notes of old UN compilations show
// their printed mark ("a/"); `n` stays the key the [[fn:N]] marker uses.
function _fnButtonHtml(n, fn) {
  const fnText = (fn && fn.text) || '';
  const resolved = (fn && fn.resolvedText) || '';
  const label = (fn && fn.mark) || String(n);
  const flags = [];
  if (fn?.isIbid)     flags.push('ibid');
  if (fn?.isCrossRef) flags.push(`xref:${fn.referencesNote ?? ''}`);
  if (fn?.isSelfRef)  flags.push(`selfref:${fn.referencesPara ?? ''}`);
  if (fn?.anchored === false) flags.push('unanchored');
  return '<button type="button" class="fn-marker" '
       + `data-fn-n="${n}" `
       + `data-fn-label="${escape(label)}" `
       + `data-fn-text="${escape(fnText)}" `
       + (resolved ? `data-fn-resolved="${escape(resolved)}" ` : '')
       + (flags.length ? `data-fn-flags="${escape(flags.join(' '))}" ` : '')
       + `aria-label="Footnote ${escape(label)}: ${escape(fnText.slice(0, 80))}${fnText.length > 80 ? '…' : ''}" `
       + `aria-expanded="false">`
       + `<sup>${escape(label)}</sup>`
       + '</button>';
}

// v19.81: a PDF note whose reference the text does not show legibly (OCR
// garbled the mark) travels on the decision's last paragraph with
// `anchored: false`. List those under the paragraph, each opening the
// usual popover, so they are not reachable through search alone.
function renderUnanchoredNotes(footnotes) {
  const loose = (Array.isArray(footnotes) ? footnotes : []).filter(f => f && f.anchored === false && f.text);
  if (!loose.length) return '';
  return '<div class="fn-unanchored">'
       + '<span class="fn-unanchored-label folio">Notes not marked in the text</span> '
       + loose.map(f => _fnButtonHtml(f.n, f)).join(' ')
       + '</div>';
}

// Returns true if any of `terms` (case-insensitive substring) appears in any
// of the paragraph's footnote bodies. Used to flag "match in citation" pills
// in the search results when the visible snippet itself doesn't contain the
// term (i.e. FlexSearch hit was scored from the fnText field only).
function hasFootnoteMatch(paragraph, terms) {
  if (!paragraph || !paragraph.footnotes || !paragraph.footnotes.length) return false;
  if (!terms || !terms.length) return false;
  // v19.46: terms come from the AST already folded. Fold each footnote
  // body too so the substring check meets in unaccented space.
  const probes = terms.map(t => foldDiacritics(String(t || '').toLowerCase())).filter(Boolean);
  if (!probes.length) return false;
  for (const f of paragraph.footnotes) {
    const ft = foldDiacritics(String(f.text || '').toLowerCase());
    if (probes.some(p => ft.includes(p))) return true;
  }
  return false;
}

// ─────────── Footnote popover (singleton) ───────────
//
// One popover element appended to <body>, positioned anchored to the clicked
// marker. Closes on Escape, click-outside, scroll. ARIA: role=tooltip;
// trigger gets aria-expanded toggling.
let _fnPopover = null;
let _fnPopoverTrigger = null;
function _ensureFnPopover() {
  if (_fnPopover) return _fnPopover;
  const el = document.createElement('div');
  el.className = 'fn-popover';
  el.setAttribute('role', 'tooltip');
  el.hidden = true;
  el.innerHTML = `
    <div class="fn-popover-head">
      <span class="folio">FOOTNOTE</span>
      <span class="fn-popover-n mono"></span>
      <button class="fn-popover-close" type="button" aria-label="Close footnote">×</button>
    </div>
    <div class="fn-popover-body serif"></div>`;
  document.body.appendChild(el);
  el.querySelector('.fn-popover-close').addEventListener('click', closeFnPopover);
  _fnPopover = el;
  return el;
}
function openFnPopover(triggerBtn) {
  if (!triggerBtn) return;
  if (_fnPopoverTrigger === triggerBtn) { closeFnPopover(); return; }
  closeFnPopover();
  const n = triggerBtn.dataset.fnLabel || triggerBtn.dataset.fnN || '';
  const text = triggerBtn.dataset.fnText || '';
  const resolved = triggerBtn.dataset.fnResolved || '';
  const flags = (triggerBtn.dataset.fnFlags || '').trim();
  const pop = _ensureFnPopover();
  pop.querySelector('.fn-popover-n').textContent =
    flags.split(' ').includes('unanchored') ? `${n} · not marked in the text` : n;
  // When a footnote carries resolvedText (Ibid., See note N, bare
  // Para. N.), show BOTH the literal text and the full citation it
  // resolves to so readers don't have to chase the reference.
  const bodyEl = pop.querySelector('.fn-popover-body');
  bodyEl.textContent = '';
  if (resolved && resolved !== text) {
    let label = 'Cited source';
    if (flags.startsWith('ibid'))    label = 'Ibid. resolves to';
    else if (flags.startsWith('xref'))    label = 'Refers to';
    else if (flags.startsWith('selfref')) label = 'Refers to paragraph';
    const litLine = document.createElement('div');
    litLine.className = 'fn-popover-literal';
    litLine.textContent = text;
    const sep = document.createElement('div');
    sep.className = 'fn-popover-resolved-label folio dim';
    sep.textContent = label;
    const resLine = document.createElement('div');
    resLine.className = 'fn-popover-resolved';
    resLine.textContent = resolved;
    bodyEl.appendChild(litLine);
    bodyEl.appendChild(sep);
    bodyEl.appendChild(resLine);
  } else {
    bodyEl.textContent = text;
  }
  pop.hidden = false;
  triggerBtn.setAttribute('aria-expanded', 'true');
  _fnPopoverTrigger = triggerBtn;
  _positionFnPopover(triggerBtn, pop);
  // Bind close handlers after the opening click has fully bubbled. Binding a
  // capture-phase document click listener during the same click can make some
  // engines immediately treat the opener as an outside click, leaving the
  // singleton visible for a moment and then hidden before the user sees it.
  setTimeout(() => {
    if (_fnPopoverTrigger !== triggerBtn) return;
    document.addEventListener('keydown', _fnPopoverKey, true);
    document.addEventListener('click', _fnPopoverDocClick, true);
    window.addEventListener('scroll', closeFnPopover, true);
    window.addEventListener('resize', closeFnPopover, true);
  }, 0);
}
function closeFnPopover() {
  if (!_fnPopover) return;
  _fnPopover.hidden = true;
  if (_fnPopoverTrigger) {
    _fnPopoverTrigger.setAttribute('aria-expanded', 'false');
    _fnPopoverTrigger = null;
  }
  document.removeEventListener('keydown', _fnPopoverKey, true);
  document.removeEventListener('click', _fnPopoverDocClick, true);
  window.removeEventListener('scroll', closeFnPopover, true);
  window.removeEventListener('resize', closeFnPopover, true);
}
function _fnPopoverKey(e) {
  if (e.key === 'Escape') {
    if (_fnPopoverTrigger) _fnPopoverTrigger.focus();
    closeFnPopover();
  }
}
function _fnPopoverDocClick(e) {
  if (!_fnPopover) return;
  if (e.target === _fnPopoverTrigger) return;
  if (_fnPopover.contains(e.target)) return;
  if (e.target.closest && e.target.closest('.fn-marker')) return;
  closeFnPopover();
}
function _positionFnPopover(trigger, pop) {
  const r = trigger.getBoundingClientRect();
  // Show popover hidden at top-left first to measure its size.
  pop.style.left = '0px';
  pop.style.top = '0px';
  const pr = pop.getBoundingClientRect();
  const margin = 8;
  // Default: below + slightly right of trigger; flip up if it would overflow.
  let top = r.bottom + window.scrollY + margin;
  let left = r.left + window.scrollX;
  if (left + pr.width > window.scrollX + window.innerWidth - margin) {
    left = window.scrollX + window.innerWidth - pr.width - margin;
  }
  if (left < window.scrollX + margin) left = window.scrollX + margin;
  if (top + pr.height > window.scrollY + window.innerHeight - margin) {
    top = r.top + window.scrollY - pr.height - margin;
  }
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
}

// `escapeRe` removed in v19.50.2 (audit M3 dedup). It was identical to
// `escapeRegex` (line 3726) and had zero call sites. Use `escapeRegex`
// for any regex-escape need.

function formatOutcome(value) {
  return String(value || '')
    .split('_')
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

// ─────────── KWIC (keyword-in-context) snippets ───────────
//
// Adapted from UnitedNations_recommendations/dashboard-search.js (smartSnippet
// + _findBestCluster). For long paragraphs we build a 1–2-sentence window
// centred on the best cluster of query terms so the user can scan many results
// without wading through wall-of-text treaty prose.
//
// Every paragraph longer than KWIC_TRUNCATE is truncated in the result
// list regardless of where the match falls — even hits near the top of a
// 2,000-char paragraph are obscured by the subsequent text. An "Expand ▾"
// button appears below the snippet; "Expand all" expands every row at once.
//
// Returns { html, isKwic, isTruncated, fullLen }.
// Bumped from 600/140/240/400 — earlier limits felt cramped on
// the mid-pane and clipped paragraphs that read naturally at 800-900 chars.
const KWIC_TRUNCATE   = 1500;  // v19.62: bumped 900 → 1500 — 93% of GC paragraphs now show in full inline (was ~77%); legal research scans benefit from seeing the whole doctrinal unit without clicking Expand
const KWIC_PRE_CHARS  = 200;   // chars before the matched cluster
const KWIC_POST_CHARS = 360;   // chars after the matched cluster
const KWIC_FADE_FOLD  = 500;   // isKwic badge — match was deep in the text

function smartSnippet(text, terms, opts = {}) {
  const t = String(text || '');
  const fullLen = t.length;
  const cleanTerms = (terms || []).filter(Boolean);
  // v19.56.8: optional `annotate` callback lets the caller insert
  // treaty-article-ref buttons before the highlight marks land — that's
  // the only order that preserves both clickable articles AND
  // search-term highlights when the same word ("article", "6") matches
  // both. Body is built as: escape → annotate → highlightTagAware.
  // When `annotate` is omitted, fall back to legacy single-pass highlight.
  const buildBody = (raw) => {
    if (opts.annotate) {
      const annotated = opts.annotate(escape(raw));
      return highlightTagAware(annotated, cleanTerms);
    }
    return highlight(raw, cleanTerms);
  };
  if (!cleanTerms.length || fullLen <= KWIC_TRUNCATE) {
    return { html: buildBody(t), isKwic: false, isTruncated: false, fullLen };
  }
  // Always truncate long paragraphs and centre on the best term cluster.
  const idx = _findBestCluster(t, cleanTerms);
  if (idx < 0) {
    // Stem-only match — no literal hit position: show the opening text.
    const head = t.slice(0, KWIC_PRE_CHARS + KWIC_POST_CHARS);
    return { html: buildBody(head) + ' …', isKwic: false, isTruncated: true, fullLen };
  }
  // Anchor a window roughly one sentence before + one after the cluster.
  let start = Math.max(0, idx - KWIC_PRE_CHARS);
  let end   = Math.min(fullLen, idx + KWIC_POST_CHARS);
  while (start > 0 && !/[.\n;:]/.test(t[start - 1])) start--;
  while (start < idx && /\s/.test(t[start])) start++;
  while (end < fullLen && !/[.\n]/.test(t[end])) end++;
  if (end < fullLen) end++;
  const snippet = t.slice(start, end);
  const prefix = start > 0 ? '… ' : '';
  const suffix = end < fullLen ? ' …' : '';
  return {
    html: prefix + buildBody(snippet) + suffix,
    isKwic: idx >= KWIC_FADE_FOLD,   // badge only when match was deep in text
    isTruncated: true,
    fullLen,
  };
}

function _findBestCluster(text, terms) {
  if (!terms.length) return -1;
  // v19.46: fold both sides so the cluster locator finds matches in
  // accented text from a folded query term. NFD-fold preserves length
  // for non-Latin runs; for Latin-with-accents the folded string is
  // shorter than the original (each combining mark is dropped) which
  // would shift the index, so we use a length-preserving fold: replace
  // each combining mark with empty AFTER decomposing only the accents
  // we map into classes, leaving the base letters in place. In practice
  // the simpler approach below — fold the haystack but search there —
  // is fine because the snippet window is computed in *folded* index
  // space and then translated back; long accented runs are rare and
  // any tiny offset slips a few characters in the KWIC window edge,
  // which is purely cosmetic.
  const lower = foldDiacritics(text.toLowerCase());
  const hits = [];
  for (const t of terms) {
    const probe = foldDiacritics(String(t).toLowerCase());
    if (!probe || probe.length < 2) continue;
    let i = 0;
    while ((i = lower.indexOf(probe, i)) !== -1) {
      hits.push(i);
      i += probe.length;
    }
  }
  if (!hits.length) return -1;
  hits.sort((a, b) => a - b);
  // Find tightest window of ≤200 chars containing the most hits; centre on it.
  let best = { count: 1, start: hits[0] };
  for (let i = 0; i < hits.length; i++) {
    let j = i;
    while (j + 1 < hits.length && hits[j + 1] - hits[i] <= 200) j++;
    const count = j - i + 1;
    if (count > best.count) best = { count, start: hits[i] };
  }
  return best.start;
}

// ═══════════════════════════ ASK TAB (Phase 1: extractive RAG) ═══════════════════════════
// SECURITY NOTE: this file MUST NEVER carry the Voyage API key, an
// OpenAI key, or any other server-side credential. The frontend
// only knows the BACKEND URL — the VM forwards queries to Voyage
// using a key it holds locally and never returns to the browser.
// If you find yourself wanting to add a key here, stop and add it
// to the backend's environment instead.
//
// v19.55 P1 hardening: backend URL no longer hard-coded. Resolves
// from THREE sources, in precedence order:
//   1. URL ?ask=https://your-backend.example.org   (highest)
//   2. <meta name="ask-api-base" content="…">      (in index.html)
//   3. Local-dev fallback to http://127.0.0.1:8767 only when running
//      on 127.0.0.1 / localhost.
// If none resolve, _resolveAskApiBase() returns null and the entire
// Ask tab — nav link AND section — stays hidden. Public visitors on
// a deploy with no backend never see broken UI.
//
// Cost note: each successful Ask query triggers backend retrieval +
// cross-encoder rerank, which translates to paid Voyage API calls
// upstream. The frontend therefore has THREE defensive measures:
//   (a) single-flight via AbortController — typing a new query while
//       one is in flight cancels the previous request before issuing
//       the new one, so the user can't pile up 10 in-flight calls;
//   (b) the submit button is disabled while a request is pending;
//   (c) tab visibility is gated by configuration so casual visitors
//       on a misconfigured deploy can't fire requests at all.
function _resolveAskApiBase() {
  const fromUrl = new URLSearchParams(window.location.search).get('ask');
  if (fromUrl) return fromUrl;
  const metaEl = document.querySelector('meta[name="ask-api-base"]');
  const fromMeta = metaEl?.content?.trim();
  if (fromMeta) return fromMeta;
  if (window.location.hostname === '127.0.0.1' ||
      window.location.hostname === 'localhost') {
    return 'http://127.0.0.1:8767';
  }
  return null;
}
const ASK_API_BASE = _resolveAskApiBase();
let _askInFlight = null;          // AbortController of pending request, if any.
let _askBackendOnline = null;     // probe result; null = not yet probed.

// v19.55.2: selectively suppress fetch-network unhandled rejections.
// iOS Safari counts unhandled rejections and shows "A problem repeatedly
// occurred on this page" after ~3-5 of them. Until the backend has a
// proper SSL cert (AMU subdomain incoming), every cross-origin fetch to
// the self-signed test endpoint produces a TypeError that, even when
// awaited inside try/catch, can still surface as an unhandled rejection
// via implicit abort propagation. Filter narrowly: only swallow errors
// that look like fetch/network/abort, not real app bugs.
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    const r = event.reason;
    const msg = (r && (r.message || r.toString())) || '';
    const name = r && r.name;
    if (
      /NetworkError|Failed to fetch|Load failed|cancelled|aborted|certificate/i.test(msg) ||
      name === 'AbortError' || name === 'TypeError'
    ) {
      event.preventDefault();   // tell Safari "we handled it"
      // Log once per session per error type so devs still see in console.
      if (!window.__loggedRejection?.has(msg.slice(0, 80))) {
        (window.__loggedRejection ||= new Set()).add(msg.slice(0, 80));
        console.warn('[ask] swallowed network rejection:', msg.slice(0, 200));
      }
    }
  });
}

// v19.55.10 Phase 1.5: lazy-loaded treaty bundle for inline annotations.
// Fetched once per session from /api/treaties (~600KB), cached in module
// memory. Used to (a) tag "the Covenant"/"the Convention" with the source
// treaty's abbreviation, (b) wrap article references in clickable buttons
// that pop up the actual treaty article text on demand.
let _treatiesCache = null;
let _treatiesByCommittee = {};   // CCPR → iccpr_treaty_obj
let _treatyNameIndex = [];       // [{name: normalised name_full, abbr}], longest first
/* Every treaty-name comparison in this file goes through here. Lowercase and
   collapsed whitespace were always applied; the apostrophe is v19.78. Two
   things diverge on it: UN documents type "Peoples' Rights" with a straight
   quote while the bundle carries the typographic one, AND annotateTreatyText
   runs on escaped HTML, where that quote has already become "&#39;". So the
   text side read "peoples&#39; rights" and the index side "peoples’ rights" —
   two ways of writing the same name, neither matching the other. "article 9
   of the African Charter on Human and Peoples' Rights" is a title spelled out
   in full, the strongest evidence a citation can carry, and it rendered as
   plain text. */
const _normName = (s) => String(s || '')
  .replace(/&(?:#0*39|#x0*27|apos);/gi, "'")
  .replace(/[’‘`´]/g, "'")
  .replace(/\s+/g, ' ')
  .trim()
  .toLowerCase();
// committee code → {bare, second}: which OP "the Optional Protocol" means
// in that committee's documents. bare stays null when the committee has
// several plausible OPs (CRC: OPAC/OPSC/OPIC) — resolution then falls back
// to the pre-v19.67 plain-text behaviour rather than guessing.
let _opByCommittee = {};
// [{name, abbr, unit}] for soft-law instruments, longest name first.
let _unitNameIndex = [];
let _treatiesLoading = null;
async function _loadTreaties() {
  if (_treatiesCache) return _treatiesCache;
  if (_treatiesLoading) return _treatiesLoading;
  if (!ASK_API_BASE) return {};
  _treatiesLoading = (async () => {
    try {
      // ?v= busts the endpoint's own Cache-Control (max-age=86400,
      // immutable): without it, anyone who visited in the last 24h keeps
      // the pre-instruments 18-treaty bundle until their cache expires.
      // Bump the tag whenever the server-side bundle contents change.
      const res = await fetch(`${ASK_API_BASE}/api/treaties?v=20260801-altnames`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      _treatiesCache = data;
      // Build committee → treaty index. A committee may have a main
      // convention plus optional protocols (e.g., CCPR maps to ICCPR
      // and ICCPR-OP1/OP2). The main convention wins so "the Covenant"
      // / "the Convention" annotations resolve to the substantive
      // treaty, not its protocol.
      _treatiesByCommittee = {};
      for (const treaty of Object.values(data)) {
        const isMain = treaty.term !== 'Optional Protocol';
        for (const cc of (treaty.committee_codes || [])) {
          const key = String(cc).toUpperCase();
          if (!_treatiesByCommittee[key] || isMain) {
            _treatiesByCommittee[key] = treaty;
          }
        }
      }
      // Full-name index for the leading-instrument guard in
      // annotateTreatyText: lets "…Discrimination Against Women (art. 15)"
      // resolve to CEDAW by the name written in the text itself. Longest
      // name first so "ICCPR" never shadows "ICCPR-OP1"-style overlaps.
      // v19.66: alt_names too — ECHR alone is cited three ways ("European
      // Convention on Human Rights", its formal title "Convention for the
      // Protection of Human Rights and Fundamental Freedoms", and bare
      // "European Convention"), and only one can be name_full.
      _treatyNameIndex = Object.values(data)
        .filter(t => t.name_full && t.abbr)
        .flatMap(t => [String(t.name_full), ...(t.alt_names || [])]
          .map(n => ({
            name: _normName(n),
            // Case preserved: every treaty abbr is an acronym, so this is a
            // no-op for them, but the Geneva Conventions entry is a proper
            // name the popover header prints. Comparisons below normalise.
            abbr: String(t.abbr),
          })))
        .filter(x => x.name.length >= 10)
        .sort((a, b) => b.name.length - a.name.length);
      /* Instruments whose units are "rule N" / "principle N" rather than
         "article N" (Mandela Rules, Body of Principles, UNGPs). Kept in a
         SEPARATE index because these may only ever be linked when the text
         names them next to the number — see the unit pass in
         annotateTreatyText. There is no home fallback for soft law. */
      _unitNameIndex = Object.values(data)
        .filter(t => t.unit_term && t.abbr && t.name_full)
        .flatMap(t => [String(t.name_full), ...(t.alt_names || [])]
          .map(n => ({
            name: _normName(n),
            // Case preserved, unlike the treaty index: these abbrs are proper
            // names ("Mandela Rules"), and the popover header prints them.
            // Lookup is case-insensitive anyway (_treatiesCache is keyed
            // lowercase and the reader lowercases data-treaty).
            abbr: String(t.abbr),
            unit: String(t.unit_term).toLowerCase(),
          })))
        .filter(x => x.name.length >= 10)
        .sort((a, b) => b.name.length - a.name.length);
      _opByCommittee = {};
      // Each committee's MAIN treaty name, so an OP's distinguishing clause
      // can be found by subtracting it.
      const _mainByCommittee = {};
      for (const t of Object.values(data)) {
        if ((t.term || '') === 'Optional Protocol' || !t.name_full) continue;
        for (const cc of (t.committee_codes || [])) {
          const k = String(cc).toUpperCase();
          if (!_mainByCommittee[k]) _mainByCommittee[k] = t.name_full;
        }
      }
      for (const t of Object.values(data)) {
        if ((t.term || '') !== 'Optional Protocol') continue;
        const isSecond = /^Second\b/i.test(t.name_full || '');
        /* v19.75: keep every OP, plus the part of its name that DISTINGUISHES
           it from its siblings, so a committee with several can still be
           resolved from the text ("…of the Optional Protocol on the sale of
           children" → CRC-OPSC). The distinguisher is whatever remains after
           the parent treaty's own name — subtracted from the bundle rather
           than hardcoded, so a protocol added later disambiguates itself. */
        const parent = (t.committee_codes || [])
          .map(cc => _mainByCommittee[String(cc).toUpperCase()])
          .find(Boolean) || '';
        const norm = (x) => String(x || '').replace(/\s+/g, ' ').trim().toLowerCase();
        let hint = norm(t.name_full).replace(/^(?:second |third )?optional protocol\s*(?:to the)?\s*/i, '');
        if (parent && hint.startsWith(norm(parent))) hint = hint.slice(norm(parent).length);
        hint = hint.replace(/^[\s,]*/, '').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
        for (const cc of (t.committee_codes || [])) {
          const k = String(cc).toUpperCase();
          const slot = (_opByCommittee[k] = _opByCommittee[k] || { bare: null, second: null, bareCount: 0, all: [] });
          slot.all.push({ abbr: String(t.abbr).toUpperCase(), hint });
          if (isSecond) slot.second = String(t.abbr).toUpperCase();
          else { slot.bareCount++; slot.bare = slot.bareCount === 1 ? String(t.abbr).toUpperCase() : null; }
        }
      }
      return data;
    } catch (e) {
      console.warn('[ask] treaties bundle failed:', e);
      return {};
    } finally {
      _treatiesLoading = null;
    }
  })();
  return _treatiesLoading;
}

// Annotate an already-escaped paragraph (or HTML chunk that's safe to
// run regex over). Inputs:
//   text — the rendered text/HTML fragment
//   committee — code of the committee that issued the source GC; used
//     to resolve "the Covenant"/"the Convention" to the right treaty
// `citedArticles` (v19.55.5): per-paragraph pre-tagged references coming
// from the 4-stage pipeline (regex → Gemini → Sonnet → Opus). Shape:
//   [{ treaty: "CEDAW", article: "28", paragraph: "2" }, ...]
// When provided, it acts as the AUTHORITATIVE treaty resolver: each
// article number in the rendered text is matched (in order of occurrence)
// against this list and rendered with the correct treaty abbr — solving
// joint-GC paragraphs (CEDAW+CRC, CRC+CMW, CMW+CERD), explicit cross-
// treaty refs ("article 17 of the Covenant" in a CESCR GC = ICCPR), and
// Optional Protocol disambig ("article 6 of that Protocol" → ICCPR-OP2).
// Falls back to the home-treaty regex behaviour when citedArticles is
// absent (backward compat for paragraphs without pre-tagged metadata).
function annotateTreatyText(html, committee, citedArticles) {
  if (!html || !committee || !_treatiesCache) return html;
  /* v19.74: a committee with no treaty of its own no longer disables
     annotation outright. Special Procedures mandates ("SR Torture", "WG
     Arbitrary Detention", …) own no instrument, so this returned early and
     left the WHOLE paragraph untouched — 11,310 SP paragraphs carry article
     references and not one of them linked, not even an explicit "article 19
     of the Covenant" with the instrument spelled out in the sentence. A
     blind random sample found 21 of 21 SP paragraphs completely unannotated.

     What a missing home treaty must switch off is the HOME FALLBACK, not
     resolution: everything the text names for itself — a treaty by name in
     the lead or the tail, an Optional Protocol, the Geneva family, soft-law
     rules — resolves exactly as it does for a treaty body. `hasHome` gates
     the fallback below; when it is false an unnamed reference stays plain
     text, which is the correct answer rather than a guess. */
  const treaty = _treatiesByCommittee[String(committee).toUpperCase()] || null;
  const hasHome = !!treaty;
  // Whether this committee's communications run under a protocol at all —
  // scopes the bare-admissibility withdrawal below to bodies where that idiom
  // is even possible.
  const hasCommsProtocol = !!_opByCommittee[String(committee || '').toUpperCase()];
  const term = (treaty && treaty.term) || 'Covenant';
  const abbr = treaty ? treaty.abbr : null;

  // Build a per-article queue from citedArticles so the n-th occurrence
  // of "article N" in the text grabs the n-th cited treaty for that
  // article number. This handles same-number-different-treaty cases
  // (e.g., joint GC mentioning both CEDAW art 2 and CRC art 2).
  const refQueue = new Map();   // article# → [{treaty, paragraph}, ...]
  if (Array.isArray(citedArticles) && citedArticles.length) {
    for (const ref of citedArticles) {
      if (!ref || !ref.article) continue;
      const key = String(ref.article);
      if (!refQueue.has(key)) refQueue.set(key, []);
      refQueue.get(key).push({
        treaty: String(ref.treaty || '').toUpperCase(),
        paragraph: ref.paragraph ? String(ref.paragraph) : null,
      });
    }
  }
  const consumeRef = (artNum) => {
    const arr = refQueue.get(String(artNum));
    return arr && arr.length ? arr.shift() : null;
  };

  // HTML-aware: split into tag/text segments so we never inject a
  // <button> inside another tag's attribute. Footnote buttons emitted
  // by renderParagraphHtml carry "art. N" inside their aria-label
  // attribute (e.g. "Footnote 23: …, art. 19"). Naive regex on the
  // whole HTML string would break those attributes and leak markup
  // back into the visible text.
  const tagRe = /<[^>]*>/g;
  const segments = [];
  let lastIdx = 0;
  let m;
  while ((m = tagRe.exec(html)) !== null) {
    if (m.index > lastIdx) {
      segments.push({ tag: false, value: html.slice(lastIdx, m.index) });
    }
    segments.push({ tag: true, value: m[0] });
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < html.length) {
    segments.push({ tag: false, value: html.slice(lastIdx) });
  }

  const termPat = new RegExp(`\\b(the\\s+(?:present\\s+)?${term})\\b`, 'g');

  // Article references — handles singular AND plural lists in one pass.
  // Qualifier in parentheses is restricted to numeric/paragraph forms
  // ("(2)", "(paragraph 2)", "(paragraphs 1 and 2)") so descriptive
  // parentheticals ("article 6 (right to life)") do NOT get pulled into
  // the button — they stay as plain text after the button.
  // Examples:
  //   "article 4"                                 → button(4)
  //   "Art. 4(2)"                                 → button(4 para 2)
  //   "articles 18 (2) and 17"                    → button(18 para 2) + "and" + button(17)
  //   "article 6 (right to life)"                 → button(6) + " (right to life)"
  //   "articles 6, 7, 8 (paragraphs 1 and 2), 11" → 4 buttons (Art 8's qualifier
  //     captured because content is "paragraphs 1 and 2" — multi-para form;
  //     button has no data-paragraph → popover shows whole article)
  // Pattern groups: (1) prefix word, (2) whitespace, (3) number-list body.
  // v19.67 (audit follow-up): the one-qualifier, digits-only shape missed
  // three forms the corpus actually writes, and every miss silently cut a
  // compound list short — only the numbers BEFORE the first unrecognised
  // token got buttons (41 confirmed cases in the C2 audit file, plus 8 of
  // the 9 C1 queue misalignments):
  //   "articles 2 (c), 3, 5 (a) and 15"     — single-LETTER qualifiers
  //   "arts. 2 (paras. 1 and 3), 3 and 26"  — "para./paras." abbreviation
  //   "art. 2 (3) (a)"                      — STACKED qualifiers
  //   "arts. 13–14"                          — ranges (en-dash or hyphen)
  // Qualifier items are digits or ONE letter — never words — so
  // descriptive parentheticals ("article 6 (right to life)") still stay
  // outside the button. Ranges render as two buttons (both endpoints);
  // the numbers in between are not individually cited by the text.
  /* v19.78: the blind measurement's misses were not a dozen separate gaps but
     THIS production, written four ways the corpus uses and the grammar did not
     read. Each unread form cut the list short at the first item it could not
     parse, so every number after it lost the instrument the list had already
     established. Two of the four also produced WRONG links, which is why this
     is a precision fix and not only a coverage one:

       "articles 2 and 5 (para. 2 (b)) of the Optional Protocol"
          — a sub-letter NESTED inside the qualifier. Unread, the tail began
            "(para. 2 (b)) of the …", the Optional-Protocol rule could not
            reach past it, and both articles linked to the ICCPR instead.
       "articles 3 (prohibition of torture) and 8 (…) of the European
        Convention on Human Rights"
          — a DESCRIPTIVE parenthetical. It stays outside the button, as it
            always has, but the list must survive it: it used to end there, so
            8 lost its button and 3 linked to the ICCPR rather than the ECHR.
       "articles 2 (1) and (3) (a), 9 (5), 14 (1) and (5) and 26"
          — "and (3)" is a further qualifier of the SAME article, not the next
            article. Unread, everything from 9 onwards was dropped.
       "articles 3; 6, paragraph 1; 9, paragraphs 1 and 3; …; and 26"
          — semicolons as separators, and qualifiers with no brackets.

     Singular and plural are read differently on purpose, and that asymmetry
     is the whole trick: ", paragraph 1 and 14" continues into article 14,
     while ", paragraphs 1 and 3" is one article with two paragraphs. Reading
     the plural greedily and the singular tightly is the only split that gets
     both right. */
  const QUAL_ONE = String.raw`\(\s*(?:para(?:graph)?s?\.?\s+)?(?:\d+|[a-z])(?:(?:\s+and\s+|\s*,\s*)(?:\d+|[a-z]))*(?:\s*\(\s*(?:\d+|[a-z])\s*\))*\s*\)`;
  /* The plural form must swallow its sub-letters too, or the list resumes in
     the middle of a qualifier and reads a PARAGRAPH as the next article:
     "article 14, paragraphs 2, 3 (a) and (b) and 5" ends in paragraph 5 of
     article 14, and stopping after "3" turned the trailing "and 5" into a
     button for a non-existent reference to article 5. */
  const QUAL_SUB = String.raw`(?:\s*\(\s*[a-z\d]{1,3}\s*\))*`;
  const QUAL_BARE = String.raw`,\s*paragraphs\.?\s+\d+${QUAL_SUB}(?:\s*(?:,|\band\b)\s*(?:\d+${QUAL_SUB}|\(\s*[a-z\d]{1,3}\s*\)))*|,\s*(?:paragraph|paras?\.?)\s+\d+`;
  const QUAL = String.raw`(?:\s*(?:,\s*)?(?:and\s+)?${QUAL_ONE}|${QUAL_BARE}){0,4}`;
  /* Never part of the button — "article 6 (right to life)" has always printed
     the gloss as plain text after the number — but no longer ends the list.
     Digits are excluded so a nested citation is never mistaken for prose. */
  const DESC = String.raw`(?:\s*\([^()\d]{1,60}\))?`;
  const NUM = String.raw`\d+(?:\s*(?:[–—-]|\bto\b)\s*\d+)?`;
  const SEP = String.raw`(?:\s*[,;]\s*)+(?:(?:and|or)\s+)?|\s+(?:and|or)\s+`;
  const artListPat = new RegExp(
    String.raw`\b(articles?|arts?\.?)(\s+)(${NUM}${QUAL}${DESC}(?:(?:${SEP})${NUM}${QUAL}${DESC})*)`,
    'gi'
  );
  /* "rule 44", "rules 44 and 45", "principle 12", "guiding principles 1-3, 11
     and 24" — same list grammar as articles, different heading word. */
  const unitListPat = new RegExp(
    String.raw`\b(guiding\s+principles?|rules?|principles?|guidelines?)(\s+)(${NUM}(?:\s*(?:,|\band\b|\bor\b)\s*${NUM})*)`, 'gi');
  const unitItemPat = /(\d+)/g;
  /* Same qualifier grammar as the list matcher above — it must be, or the
     per-item pass would re-scan text the list already claimed and emit a
     button inside a qualifier. */
  const itemPat = new RegExp(
    String.raw`(\d+)(?:\s*(?:[–—-]|\bto\b)\s*(\d+))?(${QUAL})`,
    'g'
  );
  /* "5 (2) (b)" / "5, paragraph 2 (a)" — paragraph 2 WITH a letter. The letter
     is the whole test: article 5 (2) of a covenant or convention exists, but
     none of them subdivides it into letters, so a lettered citation belongs to
     the communications protocol. Used by the withdrawal in the chain below. */
  const OP_ADMISSIBILITY_RE =
    /(?:\(\s*2\s*\)|,\s*para(?:graph)?s?\.?\s*2)\s*\(\s*[ab]\s*\)/i;

  return segments.map(seg => {
    if (seg.tag) return seg.value;
    let t = seg.value;
    // v19.56.5: treaty-term sup abbr removed at user's request — the
    // inline "[ICCPR]" badge after every "the Covenant" looked like we
    // were silently editing the original GC text. The committee badge
    // on the dossier header already tells the reader which convention
    // they're looking at, so the inline badge was double signaling.
    // Article-number citations stay clickable (treaty-article-ref) —
    // those add genuine utility (pop the actual article text).
    // (termPat replacement intentionally a no-op; pattern kept for
    // future use or in case we want to gate it on a setting.)
    // "article N … of (that|the|its) (Optional) Protocol" — the citation
    // refers to an OP's article, not the main treaty's. v19.67: when the
    // committee has exactly ONE plausible OP in the bundle this now
    // RESOLVES instead of plain-texting: 12 of the verification agent's 16
    // relink verdicts were this exact admissibility boilerplate ("the
    // author's claims under the Optional Protocol (article 2)"), all
    // ICCPR-OP1. "Second/Third" ordinals pick the ordinal sibling (GC29's
    // "article 6 of that Protocol" → ICCPR-OP2). CRC stays unresolved —
    // three OPs share the bare name — and falls back to plain text.
    /* v19.68: the corpus routinely writes qualifier text BETWEEN the number
       and the instrument it belongs to —
         "article 5, paragraph 1, of the Optional Protocol"
         "article 9 (2) and (3) of the Constitution"
       and every tail rule below used to anchor hard on `^[\s,]*of`, so all of
       them silently missed those shapes and the ref fell through to the home
       treaty (63 corpus occurrences of the first form alone). This bridge
       tolerates up to four qualifier tokens before the "of". It cannot run
       across a clause: no word characters beyond the listed tokens are
       allowed, so "article 6 (right to life)" still finds no tail. */
    const TAIL_BRIDGE = String.raw`(?:[\s,]*(?:and\s+)?(?:(?:sub-?)?paras?\.?|(?:sub-?)?paragraphs?|sects?\.?|sections?|\([\da-z]+\)|\d+)){0,4}`;
    /* "…of the FOUR Geneva Conventions of 12 August 1949" — a quantifier or
       year may sit between the article and the instrument's name. Without
       this the commonest Geneva citation in the corpus resolved to nothing
       and fell through to the committee's own treaty. */
    const OF_HEAD = String.raw`^${TAIL_BRIDGE}[\s,]*(?:of|in|under)\s+(?:the\s+|that\s+|its\s+)?(?:(?:four|two|three|1949|1977)\s+)?`;
    const PROTOCOL_TRAILING_RE = new RegExp(
      String.raw`^${TAIL_BRIDGE}[\s,]*(?:as\s+\w+\s+(?:in|under)\s+)?(?:of|in|under)\s+(?:that|the|its)\s+(?:(First|Second|Third)\s+)?(?:Optional\s+)?Protocol\b`, 'i');
    /* Lowercase domestic instruments in the tail: "article 26 of the decree of
       2 November 1945". The capitalised matcher below can't see these (53
       corpus hits). Tail-side only, and that asymmetry is deliberate:
       "article N of the law" IS an instrument reference, whereas the bare lead
       form "equality before the law (art. 26)" is not — which is why the lead
       guard stays case-sensitive and excludes "law" entirely. */
    const OF_LOWER_RE = new RegExp(OF_HEAD + String.raw`(?:decree|law|act|code|constitution|ordinance|regulation)\b`, 'i');
    /* v19.68: the domestic instrument is often named a little BEFORE the
       parenthetical rather than flush against it —
         "The Korean Constitution contains a provision (article 37, ...)"
         "when the new Constitution came into force on 2 February 1987 (article 3(19)(1))"
       (41 corpus occurrences). The bridge may not cross a sentence end, a
       paren, or any treaty word — and it may not cross " to " or " and "
       either, which is what separates the two readings:
         "…the Anti-Discrimination Act TO request accommodation (art. 13)"
       is a CRPD reference with a domestic clause in front of it, not a
       reference to the Act. Measured against the 328 audit verdicts, the
       to/and exclusion is worth +2 correct answers over the naive bridge
       AND removes two false plain-texts it would otherwise cause. */
    const LEAD_DOMESTIC_RE = new RegExp(
      String.raw`\b(?:Constitution|Criminal Code|Civil Code|Penal Code|Labour Code|Code|Act|Decree|Ordinance)\b` +
      String.raw`(?:(?!\b(?:Covenant|Convention|Protocol|Charter|Declaration)\b)(?!\s(?:to|and)\s)[^.;()]){0,45}$`);

    /* v19.69: SERIES PROPAGATION. A sentence names the instrument once and
       lets the rest of the list inherit it:
         "…rights to work (arts. 35 and 40 of the Constitution), the
          inclusion of persons with disabilities (art. 49), access to public
          employment (art. 23) and human dignity (art. 10)."
       Every rule above reads only text adjacent to the number, and the
       lead-near bridge may not cross a ")", so 49/23/10 fell through to the
       committee's own treaty — and popped CRPD articles that DO exist and
       mean something else entirely (49 "Accessible format", 23 "Respect for
       home and the family", 10 "Right to life"). A confident wrong article
       text is the worst failure this renderer has.

       Deliberately one-directional: an anchor can only STRIP a link, never
       create one. The treaty-naming variant ("…(art. 11 of the ICESCR),
       health (art. 12)…") was implemented and measured at zero corpus
       occurrences — GC paragraphs of that shape already carry citedArticles
       — so it is not carried here. Inventing links from a distance is the
       risky direction; withholding one is not.

       Reach is bounded three ways: the current sentence only, the ref must
       itself sit inside a parenthetical, and ANY later instrument word ends
       the anchor's authority (a sentence may switch instruments mid-list). */
    const SERIES_ANCHOR_RE = /\(\s*arts?\.?\s*[\d\s,()]*(?:and\s*)?[\d\s,()]*of\s+the\s+([A-Za-z'’.\- ]{3,45})\)/gi;
    const SERIES_BREAK_RE = /\b(?:covenant|convention|protocol|charter|declaration|constitution|code|act|decree|statute)\b/i;
    const SERIES_PLAIN_RE = /\b(?:constitution|criminal code|civil code|penal code|labour code|code|act|decree|ordinance|law|regulation|declaration|charter|rules|principles|guidelines)\s*$/i;
    const SENTENCE_SPLIT_RE = /[.;]\s+(?=[A-Z"“])/g;
    const ABBREV_END_RE = /\b(?:arts?|no|paras?|sects?|vol|pp|cf)\.$/i;
    const _sentenceStart = (s) => {
      // "arts. 35" must not read as a sentence end.
      let start = 0, m;
      SENTENCE_SPLIT_RE.lastIndex = 0;
      while ((m = SENTENCE_SPLIT_RE.exec(s)) !== null) {
        if (ABBREV_END_RE.test(s.slice(Math.max(0, m.index - 6), m.index + 1))) continue;
        start = m.index + m[0].length;
      }
      return start;
    };
    const _seriesPlainAnchor = (before) => {
      const sent = before.slice(_sentenceStart(before));
      const all = [...sent.matchAll(SERIES_ANCHOR_RE)];
      if (!all.length) return false;
      const last = all[all.length - 1];
      if (SERIES_BREAK_RE.test(sent.slice(last.index + last[0].length))) return false;
      const phrase = _normName(last[1]);
      // A named treaty, or the committee's own term, is not our business here.
      if (_treatyNameIndex.some(x => phrase.endsWith(x.name))) return false;
      if (phrase.split(' ').pop() === String(term).replace(/^the\s+/i, '').trim().split(/\s+/)[0].toLowerCase()) return false;
      return SERIES_PLAIN_RE.test(phrase);
    };
    const LEAD_OP_RE = /(?:^|[\s(])(?:the\s+)?(?:(first|second|third)\s+)?optional\s+protocol$/i;
    /* `context` is the text right after the "Optional Protocol" mention. When a
       committee has several protocols (CRC has three) the bare name resolves to
       nothing on its own, but the sentence almost always says which one:
       "…of the Optional Protocol on the sale of children" → CRC-OPSC. Match on
       the distinguishing clause computed from each protocol's own name. A
       committee with a single protocol never reaches this and keeps its
       previous behaviour; an ambiguous CRC mention with no clause still
       resolves to nothing, which is the honest answer. */
    const _resolveOp = (ordinal, context) => {
      const ops = _opByCommittee[String(committee || '').toUpperCase()];
      if (!ops) return null;
      if (/^(second|third)$/i.test(ordinal || '')) return ops.second || null;
      if (ops.bare) return ops.bare;
      const ctx = String(context || '').replace(/[^A-Za-z ]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
      if (!ctx) return null;
      // Longest distinguishing clause first: "on the sale of children child
      // prostitution…" must win over any shorter clause that also matches.
      const hits = (ops.all || [])
        .filter(o => o.hint && o.hint.length >= 8 && ctx.startsWith(o.hint.slice(0, Math.min(o.hint.length, 40))))
        .sort((a, b) => b.hint.length - a.hint.length);
      return hits.length ? hits[0].abbr : null;
    };
    t = t.replace(artListPat, (match, prefix, ws, body, offset, fullStr) => {
      // Look ~200 chars after the match for a trailing instrument name.
      // 80 was enough for the guard words; full-name TAIL RESOLUTION
      // (v19.67) must fit e.g. CEDAW's 75-char title AFTER "of the ", and
      // v19.68's bridge can consume ~40 more before the name starts.
      const tail = (fullStr || '').slice(offset + match.length, offset + match.length + 200);
      const protTail = tail.match(PROTOCOL_TRAILING_RE);
      const hasProtocolTail = !!protTail;
      const opAbbr = protTail ? _resolveOp(protTail[1], tail.slice(protTail[0].length)) : null;
      // v19.63: external-instrument guard. When the article list is
      // followed by "of [the] <Instrument>" and <Instrument> is NOT this
      // committee's own treaty term (and not a Protocol — handled above),
      // the articles belong to that OTHER instrument and must not link to
      // the home treaty. Catches e.g. "articles 10, 11, 12, 19, 20 and 22
      // of the Standard Minimum Rules for the Treatment of Prisoners" in a
      // CCPR case, which previously wrong-linked to the ICCPR. The common
      // "article 6 of the Covenant" / bare "under article 6" cases are
      // unaffected (instrument word matches the home term, or no "of …"
      // trailer at all → home-treaty link as before).
      const homeWord = String(term).replace(/^the\s+/i, '').trim().split(/\s+/)[0].toLowerCase();
      const ofOther = tail.match(new RegExp(OF_HEAD + String.raw`([A-Z][A-Za-z'’.\-]+)`));
      /* v19.73: the class keeps "." so abbreviations survive ("U.N. Charter"),
         but it also swallows a SENTENCE-ending period — "of the Covenant."
         captured as "Covenant.", which matched neither the home term nor any
         treaty name, so the commonest citation form in the corpus was read as
         an unknown external instrument and silently rendered as plain text.
         Strip trailing dots before comparing; a real abbreviation keeps its
         internal ones. Found by a blind random-sample audit — every earlier
         test happened to put a word after "Covenant". */
      const ofWord = ofOther ? ofOther[1].replace(/\.+$/, '').toLowerCase() : null;
      // v19.67: when the tail spells the instrument out in FULL — "articles
      // 2 (c), 3, 5 (a) and 15 of the Convention on the Elimination of All
      // Forms of Discrimination Against Women" — resolve to that treaty
      // instead of merely plain-texting. The v19.63 tail guard predates the
      // name index, so it could only refuse the home link, never make the
      // right one.
      const ofPhrase = tail.match(new RegExp(OF_HEAD + String.raw`([\s\S]{0,130})`));
      const tailNamed = ofPhrase
        ? _treatyNameIndex.find(x => _normName(ofPhrase[1]).startsWith(x.name))
        : null;
      const tailTreatyAbbr = tailNamed && tailNamed.abbr.toUpperCase() !== String(abbr).toUpperCase() ? tailNamed.abbr : null;
      /* v19.75: the tail names the committee's OWN treaty in full —
         "articles 7 and 10, paragraph 1, of the International Covenant on
         Civil and Political Rights" in a CCPR case. tailTreatyAbbr is null
         (it equals home), and the guard below then read the first word
         ("International") as a foreign instrument because it is not the home
         TERM ("Covenant"), so the reference rendered as plain text. The full
         formal name is the most explicit home citation there is; it must not
         be the one shape that fails. */
      const tailIsHomeNamed = !!tailNamed && !tailTreatyAbbr;
      const hasExternalInstrumentTail = !!ofOther
        && !tailTreatyAbbr
        && !tailIsHomeNamed
        && ofWord !== homeWord
        && ofWord !== 'protocol';
      // "… (art. 2 of the Covenant)" — the tail names the HOME instrument
      // explicitly. That must outrank every lead-side plain-text guard: a
      // lead like "…equality before domestic law and the Constitution
      // requires (art. 2 of the Covenant)" is still a home ref, and the
      // pre-v19.67 code got this right only because no lead guard could
      // fire on such phrases. Now that Constitution/Code/Act DO fire, the
      // explicit home tail keeps them from stealing a correct link.
      const hasHomeTail = !!ofOther && (ofWord === homeWord || tailIsHomeNamed);
      /* Only consulted when this match resolved nothing of its own — see the
         chain below. Resolves the same two ways a direct tail does: a treaty
         named in full, or an Optional Protocol (with its distinguishing
         clause, so CRC still picks the right one of three). */
      let aheadAbbr = null;
      if (!tailTreatyAbbr && !hasHomeTail && !hasProtocolTail && !hasExternalInstrumentTail) {
        const ah = tail.match(/\b(?:of|in|under)\s+(?:the\s+|that\s+|its\s+)?(?:(?:four|two|three|1949|1977)\s+)?([\s\S]{0,130})/i);
        // Everything between this match and that instrument must be list glue
        // and nothing else. Tested by REMOVING the permitted tokens and
        // checking no letters survive — a whitelist regex with a repeated
        // alternation group would backtrack catastrophically on a 200-char
        // tail and freeze the render, which is exactly what the first version
        // of this rule did.
        if (ah && ah.index <= 90) {
          const residue = tail.slice(0, ah.index)
            .replace(/\b(?:and|or|read|together|conjunction|with|articles?|arts?|paragraphs?|paras?)\b/gi, ' ')
            .replace(/[\s,;()\d.]+/g, '');
          if (!residue) {
            const phrase = _normName(ah[1]);
            const nm = _treatyNameIndex.find(x => phrase.startsWith(x.name));
            if (nm) aheadAbbr = nm.abbr;
            else if (/^(?:(?:first|second|third)\s+)?(?:optional\s+)?protocol\b/i.test(phrase)) {
              const ord = (phrase.match(/^(first|second|third)\b/i) || [])[1];
              aheadAbbr = _resolveOp(ord, phrase.replace(/^(?:(?:first|second|third)\s+)?(?:optional\s+)?protocol\b/i, ''));
            }
          }
        }
      }
      // Lowercase domestic tail ("of the decree"), which hasHomeTail can never
      // claim (home terms are Covenant/Convention/Charter, all capitalised).
      const ofLowerDomestic = !hasHomeTail && !tailTreatyAbbr && OF_LOWER_RE.test(tail);
      // v19.65: LEADING-instrument guard — the mirror image of the tail
      // guard above. Enumerations name the instrument BEFORE the number:
      //   "…the Universal Declaration of Human Rights (art. 6), the
      //    International Covenant on Civil and Political Rights (art. 16)…"
      // The tail after "(art. 6)" is just ", the International…", so the
      // tail guard can't see the mismatch and the number used to fall
      // through to this committee's home treaty — a CRPD GC popped "CRPD
      // Article 6" for what the text says is UDHR art. 6. (citedArticles
      // solves this where present, but API-served hits don't carry it —
      // the search DB has no cited_articles column — so the regex path IS
      // the path for every result-list snippet.)
      // When the ref sits in a parenthetical directly after an instrument
      // name: a name_full match on a DIFFERENT treaty relinks the button
      // to that treaty; a recognisable non-treaty instrument (Declaration,
      // Charter, Rules, …) renders as plain text; anything else — including
      // the home treaty's own name or a bare "the Convention (art. N)" —
      // keeps the home-treaty behaviour unchanged.
      /* v19.75: BACKWARD PROPAGATION. A list can put its numbers BEFORE the
         instrument that governs them:
           "violation of articles 1, 2 and 6, read together with article 3
            of the Optional Protocol on the sale of children…"
         Every rule so far reads the tail immediately after its own match, so
         "articles 1, 2 and 6" saw only ", read together with article 3 …" and
         fell to the committee's treaty while "article 3" resolved correctly —
         one list, two different answers. Both agents in the blind audit named
         this their most frequent pattern.

         The reach is deliberately narrow: the text between this match and the
         instrument may contain ONLY list glue — commas, "and"/"or", "read
         together/in conjunction with", further article numbers and their
         qualifiers. Anything else (a verb, a second instrument, a sentence
         end) stops it, so this cannot jump across clauses the way a plain
         proximity search would. */
      const lead = (fullStr || '').slice(Math.max(0, offset - 130), offset);
      let leadTreatyAbbr = null;
      let leadExternal = false;
      let leadDomestic = false;
      /* v19.78: the instrument's ABBREVIATION standing immediately before the
         number — "the freedom to seek information is guaranteed in ICCPR
         Article 19 (2)" — with no parenthesis for the lead rule below to
         anchor on. An abbreviation is the least ambiguous citation a text can
         carry, and it was the one fully explicit form still falling through to
         the committee's own treaty (or, in a Special Procedures report with no
         home treaty, to plain text). Matched all-caps and resolved by LOOKUP
         rather than by pattern, so prose can never trip it: an unknown token
         simply finds nothing in the bundle. */
      const leadAbbrM = lead.match(/\b([A-Z][A-Z0-9]{1,9}(?:-[A-Z0-9]{1,5})?)[\s,]{0,2}$/);
      const leadAbbrHit = leadAbbrM && _treatiesCache[leadAbbrM[1].toLowerCase()];
      if (leadAbbrHit) leadTreatyAbbr = leadAbbrHit.abbr;
      const leadParen = lead.match(/([\s\S]*?)\(\s*$/);
      if (leadParen) {
        const rawPhrase = leadParen[1].replace(/\s+/g, ' ').trim();
        const phrase = _normName(rawPhrase);
        const named = _treatyNameIndex.find(x => phrase.endsWith(x.name));
        const leadOp = !named && rawPhrase.match(LEAD_OP_RE);
        if (named) {
          if (named.abbr.toUpperCase() !== String(abbr).toUpperCase()) leadTreatyAbbr = named.abbr;
        } else if (leadOp) {
          // "…inadmissible under the Optional Protocol (art. 5 (2) (b))" —
          // same anaphora as the "of the Optional Protocol" tail, on the
          // lead side. Resolves via the committee's OP; unresolvable
          // committees (CRC) leave leadTreatyAbbr null and the plain-text
          // guard below picks it up via leadExternal? No — bare protocol
          // with no resolution stays home-safe as before, so flag it
          // external explicitly.
          const op = _resolveOp(leadOp[1], tail);
          if (op) leadTreatyAbbr = op; else leadExternal = true;
        } else if (/\b(?:declaration|charter|rules|principles|guidelines)\b[^()]*$/i.test(leadParen[1])) {
          leadExternal = true;
        } else if (LEAD_DOMESTIC_RE.test(rawPhrase)) {
          // v19.67: domestic-instrument guard. 96 of the audit's 108
          // verified wrong links were national constitutions, codes and
          // acts ("the Federal Asylum Act (art. 32)", "in accordance with
          // the Constitution (art. 41)") linking to the committee's
          // treaty. Case-sensitive on purpose: proper-noun instruments
          // only. "law"/"Law" is deliberately absent — "equality before
          // the law (art. 26)" is a perfectly good HOME reference, and
          // the capitalised form ("Basic Law") is too rare to outweigh
          // that risk. "Statute" is absent because of the Rome Statute,
          // which the name index above already resolves.
          leadDomestic = true;
        }
      }
      /* v19.69: only for a ref that sits inside a parenthetical and that no
         adjacent rule claimed — exactly the shape this was measured on. */
      const seriesPlain = !!leadParen && !leadTreatyAbbr && !leadExternal && !leadDomestic
        && !tailTreatyAbbr && !opAbbr && !hasHomeTail && !hasProtocolTail
        && !hasExternalInstrumentTail && !ofLowerDomestic
        && _seriesPlainAnchor((fullStr || '').slice(0, offset));
      let out = prefix + ws;
      let lastIdx = 0;
      let m;
      itemPat.lastIndex = 0;
      let renderedAny = false;
      while ((m = itemPat.exec(body)) !== null) {
        out += body.slice(lastIdx, m.index);
        const art = m[1];
        const rangeEnd = m[2] || null;   // "13–14" → art="13", rangeEnd="14"
        const qualifier = m[3] ? m[3].trim() : '';
        // Only carry data-paragraph when the FIRST qualifier is a single
        // number ("(2)" / "(paragraph 2)"). Complex forms ("paragraphs 1
        // and 2", sub-letters "(a)", stacked "(3) (a)") fall back to the
        // whole-article popover — the stacked form keeps the paragraph
        // from its first qual: "2 (3) (a)" → article 2, paragraph 3.
        const firstQual = qualifier.match(
          /^(?:\(\s*(?:para(?:graph)?s?\.?\s+)?(\d+)\s*\)|,\s*(?:paragraph|para\.?)\s+(\d+)\b)/i);
        const inlinePara = firstQual ? (firstQual[1] || firstQual[2]) : null;

        // Resolve treaty: prefer pre-tagged citedArticles when present.
        const cited = consumeRef(art);
        let targetAbbr, targetPara;
        if (cited && cited.treaty && !(cited.treaty === '?' && leadTreatyAbbr)) {
          // citedArticles is authoritative — except that its "?" marker
          // means "real reference to an instrument we could not render"
          // (v19.56.9). Now that non-treaty-body instruments (UDHR, ECHR,
          // UN Charter, …) live in the bundle, a "?" whose instrument is
          // named right before the parenthetical CAN be rendered: the
          // pipeline vouched the ref is real, the leading name says which
          // instrument it is. Combining both beats either alone.
          targetAbbr = cited.treaty;
          targetPara = inlinePara || cited.paragraph;
        } else if (leadTreatyAbbr) {
          // Instrument named in full immediately before the parenthetical —
          // link to THAT treaty, not the committee's home one.
          targetAbbr = leadTreatyAbbr;
          targetPara = inlinePara;
        } else if (tailTreatyAbbr) {
          // Instrument named in full right AFTER the list ("…of the
          // Convention on the Elimination of …") — same rule, tail side.
          targetAbbr = tailTreatyAbbr;
          targetPara = inlinePara;
        } else if (opAbbr) {
          // "…of the Optional Protocol" tail, unambiguously resolvable for
          // this committee — link the OP instead of plain-texting.
          targetAbbr = opAbbr;
          targetPara = inlinePara;
        } else if (aheadAbbr) {
          // The instrument governing this list is named after it.
          targetAbbr = aheadAbbr;
          targetPara = inlinePara;
        } else if (hasHomeTail && hasHome) {
          // Explicit "of the Covenant/Convention" tail — home, and immune
          // to the lead-side guards. Requires a home treaty to exist: in a
          // Special Procedures report "of the Covenant" does not say WHICH
          // covenant, and plain text beats a coin flip between ICCPR and
          // ICESCR.
          targetAbbr = abbr;
          targetPara = inlinePara;
        } else if (hasCommsProtocol && art === '5' && OP_ADMISSIBILITY_RE.test(qualifier)) {
          /* v19.79: the admissibility idiom, cited bare. "The communication is
             inadmissible under article 5, paragraph 2 (b)." is article 5 (2)
             (b) of the OPTIONAL PROTOCOL — exhaustion of domestic remedies —
             but with no instrument named the home fallback below linked it to
             article 5 of the COVENANT, which is the savings clause ("nothing
             in the present Covenant may be interpreted as implying…"). A
             different provision entirely, popped confidently. 238 corpus
             occurrences carry no instrument name, 235 of them CCPR; the other
             5,308 do say "Protocol" nearby and resolve correctly above.

             The LETTER is what makes this safe to act on: article 5 (2) of the
             Covenant exists but has no lettered sub-paragraphs, so a lettered
             citation cannot be the Covenant. A bare "article 5, paragraph 2"
             still links home, as before.

             It withdraws the link rather than resolving to the protocol. The
             text does not name one, and the rule this renderer has held since
             v19.69 is that an anchor may strip a link, never invent one —
             "every CCPR communication means OP1 here" is knowledge from
             outside the sentence, however reliable. Plain text is the honest
             answer; the reader still sees the citation. */
          out += m[0];
          lastIdx = m.index + m[0].length;
          continue;
        } else if (!hasHome || leadExternal || leadDomestic || ofLowerDomestic || seriesPlain || hasProtocolTail || hasExternalInstrumentTail) {
          // No pre-tagged ref AND the text points at a Protocol or a
          // different instrument ("of the Standard Minimum Rules", "of the
          // Universal Declaration", …) — render as plain text rather than
          // wrong-link to this committee's home treaty.
          out += m[0];
          lastIdx = m.index + m[0].length;
          continue;
        } else {
          // Home fallback — only reachable when the committee owns a treaty.
          targetAbbr = abbr;
          targetPara = inlinePara;
        }
        // v19.56.9: explicit non-renderable markers (set by the LLM
        // pipeline). The cited_articles record exists so we know the
        // reference is real and what *kind* it is, but the runtime
        // renders it as plain text:
        //   "?"          — non-treaty instrument (UDHR, UNDRIP, UN Charter,
        //                  regional convention). Leaving un-buttoned avoids
        //                  wrong-linking to the issuing committee's home
        //                  treaty.
        //   "AMBIGUOUS"  — cross-treaty cited ambiguously ("in the two
        //                  Covenants"). Same rationale — until we add the
        //                  multi-target popover UI, plain text is safer.
        // Both markers are preserved in citedArticles so a future
        // iteration (e.g. UDHR popover) can light them up.
        /* v19.71: PHANTOM-ARTICLE GUARD. Render plain text when the target
           instrument has no such unit. Three things need it:
             · the Geneva Conventions entry holds ONLY common articles 1-3
               (identical across GC I-IV); "article 47 of the Geneva
               Conventions" must not become a button whose popover never
               opens — the audit's category B;
             · OCR damage mints numbers that do not exist (a phantom
               "article 95" in a 33-article treaty, agent finding);
             · citedArticles may name a treaty absent from the bundle.
           Only applies once the bundle is loaded, which by this point it is:
           annotateTreatyText returns early without it. */
        const _hasUnit = (a, n) => {
          const tr = _treatiesCache && _treatiesCache[String(a || '').toLowerCase()];
          if (!tr || !Array.isArray(tr.articles) || !tr.articles.length) return true;
          return tr.articles.some(x => String(x.number) === String(n));
        };
        const isPlain = (a, n) => (!a || a === '?' || a === 'AMBIGUOUS' || !_hasUnit(a, n));
        const mkBtn = (treaty, artNo, para, label) => {
          const attrs = `data-treaty="${treaty}" data-article="${artNo}"` +
                        (para ? ` data-paragraph="${para}"` : '');
          renderedAny = true;
          return `<button type="button" class="treaty-article-ref" ${attrs}>${label}</button>`;
        };
        if (!rangeEnd) {
          out += isPlain(targetAbbr, art) ? m[0] : mkBtn(targetAbbr, art, targetPara, m[0]);
        } else {
          // Range "arts. 13–14" → a button per endpoint, dash kept as text.
          // The second endpoint consumes its OWN citedArticles entry, so a
          // tagged pair like {13:ICESCR}{14:ICESCR} lands on both buttons;
          // untagged endpoints share the fallback the whole match resolved
          // to (lead name, OP, home — or plain under the guards).
          const parts = m[0].match(/^(\d+)(\s*(?:[–—-]|to)\s*)([\s\S]*)$/);
          const cited2 = consumeRef(rangeEnd);
          const fallback2 = leadTreatyAbbr || tailTreatyAbbr || opAbbr ||
            ((hasHome && (hasHomeTail || !(leadExternal || leadDomestic || ofLowerDomestic || seriesPlain || hasProtocolTail || hasExternalInstrumentTail))) ? abbr : null);
          let target2;
          if (cited2 && cited2.treaty) {
            target2 = (cited2.treaty === '?' && leadTreatyAbbr) ? leadTreatyAbbr : cited2.treaty;
          } else {
            target2 = fallback2;
          }
          out += (isPlain(targetAbbr, art) ? parts[1] : mkBtn(targetAbbr, art, null, parts[1]))
               + parts[2]
               + (isPlain(target2, rangeEnd) ? parts[3] : mkBtn(target2, rangeEnd, inlinePara, parts[3]));
        }
        lastIdx = m.index + m[0].length;
      }
      out += body.slice(lastIdx);
      // If we hit a Protocol / external-instrument tail and nothing was
      // rendered (no citedArticles to override), revert to leaving the
      // whole match as plain text — preserves the safety contract.
      if ((hasProtocolTail || hasExternalInstrumentTail) && !renderedAny) return match;
      return out;
    });

    /* v19.70: SOFT-LAW UNIT PASS. Mandela Rules, Body of Principles and the
       UNGPs number their units "rule 44" / "principle 12", which the article
       pass above never sees.

       This pass is deliberately NOT built like the article one. "rule N" is
       overwhelmingly something else in this corpus: of 8,562 "rule/principle
       N" occurrences, 7,584 are the treaty bodies' own RULES OF PROCEDURE
       ("rule 108 of the Committee's rules of procedure") — an entirely
       different document. So there is no home fallback and no guessing: a
       unit citation links ONLY when the text names the instrument right next
       to it, and only when that instrument's own unit_term matches the word
       used. Everything else stays exactly as it was: plain text. That gates
       243 corpus references in, and 7,584 out. */
    t = t.replace(unitListPat, (match, word, ws, body, offset, fullStr) => {
      if (!_unitNameIndex.length) return match;
      const unit = word.toLowerCase().replace(/^guiding\s+/, '').replace(/s$/, '');
      const lead = (fullStr || '').slice(Math.max(0, offset - 90), offset);
      const tail = (fullStr || '').slice(offset + match.length, offset + match.length + 170);
      // Name immediately before the number ("the Nelson Mandela Rules (rule 44)",
      // "…, Mandela Rules, rule 44") — no sentence end in between.
      const leadPhrase = lead.replace(/\s+/g, ' ');
      const named = _unitNameIndex.find(x =>
        new RegExp(x.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "[^.;]{0,20}$", 'i').test(leadPhrase)
      ) || (() => {
        const m2 = tail.match(/^[\s,]*(?:of|in|under)\s+(?:the\s+)?([\s\S]{0,120})/);
        if (!m2) return null;
        const p = _normName(m2[1]);
        return _unitNameIndex.find(x => p.startsWith(x.name)) || null;
      })();
      if (!named || named.unit !== unit) return match;
      let out = word + ws, lastIdx = 0, m;
      unitItemPat.lastIndex = 0;
      while ((m = unitItemPat.exec(body)) !== null) {
        out += body.slice(lastIdx, m.index);
        out += `<button type="button" class="treaty-article-ref" data-treaty="${named.abbr}"` +
               ` data-article="${m[1]}" data-unit="${named.unit}">${m[0]}</button>`;
        lastIdx = m.index + m[0].length;
      }
      return out + body.slice(lastIdx);
    });
    return t;
  }).join('');
}

// Click handler target. Builds a popover with the article's actual text
// from the cached treaty bundle, positions it near the clicked button.
function showTreatyPopover(button) {
  if (!_treatiesCache) return;
  // Popover lookup uses treaty abbr (set by annotateTreatyText into
  // data-treaty), not committee — abbr matches the cache key directly.
  const treaty = _treatiesCache[String(button.dataset.treaty || '').toLowerCase()];
  if (!treaty) return;
  const article = (treaty.articles || []).find(a => a.number === button.dataset.article);
  if (!article) return;
  let popover = document.getElementById('treaty-popover');
  if (!popover) {
    popover = document.createElement('div');
    popover.id = 'treaty-popover';
    popover.className = 'treaty-popover';
    popover.setAttribute('role', 'dialog');
    document.body.appendChild(popover);
    document.addEventListener('click', (e) => {
      if (e.target.closest('.treaty-article-ref') || e.target.closest('#treaty-popover')) return;
      popover.style.display = 'none';
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') popover.style.display = 'none';
    });
    // v19.56.14 (a11y audit): the popover is position:fixed and its
    // coordinates are computed once from the trigger button's rect.
    // If the user scrolls the dossier / document reader while it's
    // open, the popover stays put and detaches from its anchor —
    // floating mid-screen. Close it on any scroll that isn't the
    // popover's OWN body scrolling (the article text overflows and
    // scrolls internally), and on resize. `scroll` doesn't bubble, so
    // the listener is registered in the capture phase.
    window.addEventListener('scroll', (e) => {
      if (popover.style.display === 'none') return;
      const t = e.target;
      if (t === popover || (t && t.nodeType === 1 && popover.contains(t))) return;
      popover.style.display = 'none';
    }, true);
    window.addEventListener('resize', () => {
      popover.style.display = 'none';
    });
  }
  /* Soft-law instruments number their units "rule N" / "principle N", so the
     header follows the instrument rather than always saying "Article". */
  const unitWord = button.dataset.unit
    ? button.dataset.unit.charAt(0).toUpperCase() + button.dataset.unit.slice(1)
    : 'Article';
  const articleLabel = button.dataset.paragraph
    ? `${unitWord} ${askEscape(button.dataset.article)}(${askEscape(button.dataset.paragraph)})`
    : `${unitWord} ${askEscape(button.dataset.article)}`;
  let body;
  if (button.dataset.paragraph) {
    const para = (article.paragraphs || []).find(p => p.num === button.dataset.paragraph);
    body = para
      ? `<div class="treaty-popover-para">${askEscape(para.text)}</div>`
      : (article.paragraphs || []).map(p =>
          `<div class="treaty-popover-para">${p.num ? `<strong>(${askEscape(p.num)})</strong> ` : ''}${askEscape(p.text)}</div>`
        ).join('');
  } else {
    body = (article.paragraphs || []).map(p =>
      `<div class="treaty-popover-para">${p.num ? `<strong>(${askEscape(p.num)})</strong> ` : ''}${askEscape(p.text)}</div>`
    ).join('');
  }
  popover.innerHTML = `
    <div class="treaty-popover-header">
      <span class="treaty-popover-abbr">${askEscape(treaty.abbr)}</span>
      <span class="treaty-popover-art">${articleLabel}</span>
      <button type="button" class="treaty-popover-close" aria-label="Close">×</button>
    </div>
    <div class="treaty-popover-body">${body}</div>
    <div class="treaty-popover-source">${askEscape(treaty.name_full)}</div>
  `;
  popover.style.display = 'block';
  popover.style.position = 'fixed';
  // Position with viewport-aware sizing — use whichever side has more
  // room (above/below button) and clamp max-height so the full article
  // text fits with internal scroll instead of getting cut off.
  const btnRect = button.getBoundingClientRect();
  const POP_WIDTH = 420;
  const MARGIN = 16;
  const left = Math.max(
    MARGIN,
    Math.min(btnRect.left, window.innerWidth - POP_WIDTH - MARGIN),
  );
  const spaceBelow = window.innerHeight - btnRect.bottom - MARGIN;
  const spaceAbove = btnRect.top - MARGIN;
  let top, maxHeight;
  if (spaceBelow >= 240 || spaceBelow >= spaceAbove) {
    top = btnRect.bottom + 8;
    maxHeight = Math.max(200, spaceBelow - 8);
  } else {
    maxHeight = Math.max(200, spaceAbove - 8);
    top = Math.max(MARGIN, btnRect.top - maxHeight - 8);
  }
  popover.style.left = `${left}px`;
  popover.style.top = `${top}px`;
  popover.style.maxHeight = `${maxHeight}px`;
  popover.querySelector('.treaty-popover-close')?.addEventListener('click', () => {
    popover.style.display = 'none';
  });
}

// v19.55.2 P2 #7: filter state for the Ask tab. Inherits the same
// vocabulary as Search (committees from state.facets.committees,
// year range, superseded toggle). Filters are session-only: on
// page reload they reset to defaults. URL-shareable persistence
// can be layered on later if a researcher asks for it.
const _askFilters = {
  committees: new Set(),    // empty == "all" (no narrowing)
  yearFrom: null,
  yearTo: null,
  includeSuperseded: false, // default: hide superseded GCs
  // v19.55.3 P4 #12: counter-evidence retrieval. Opt-in because it
  // doubles Voyage cost per question. Off by default.
  counterEvidence: false,
};

function askEscape(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'
  })[c]);
}

function askBandClass(label) {
  if (!label) return 'medium';
  const k = label.toLowerCase();
  if (k.includes('excellent')) return 'excellent';
  if (k.includes('very weak')) return 'very';
  if (k.includes('weak')) return 'weak';
  if (k.includes('good')) return 'good';
  if (k.includes('medium')) return 'medium';
  return 'medium';
}

// v19.55.1 P2 quick-win #8: per-source "why this matched" panel.
// Computed entirely on the frontend from data the backend already
// sends — no extra API surface, no extra Voyage call. Shows:
//   • verbatim query terms that appear in the paragraph
//   • whether this paragraph's article(s) overlap the article context
//     the backend boosted on
// The block sits inside a <details> so it costs zero attention until
// the researcher actually wants to know.
const _ASK_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'of', 'to', 'in', 'on',
  'at', 'for', 'with', 'by', 'as', 'is', 'are', 'was', 'were', 'be',
  'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'this',
  'that', 'these', 'those', 'it', 'its', 'their', 'they', 'them',
  'what', 'which', 'who', 'whose', 'when', 'where', 'how', 'why',
  'about', 'from', 'into', 'than', 'so', 'not', 'no', 'any', 'all',
  'some', 'such', 'will', 'would', 'should', 'may', 'might', 'must',
  'can', 'could', 'shall',
]);
// v19.55.5: HR-domain common words that match in nearly every paragraph
// and tell the user nothing about WHY a particular result surfaced.
// Filtering these out of the "verbatim terms" panel keeps the
// explanation honest — single-term matches like "rights" or "state"
// were noise.
const _ASK_HR_COMMONWORDS = new Set([
  'right', 'rights', 'human', 'international', 'state', 'states', 'party',
  'parties', 'committee', 'committees', 'general', 'comment', 'comments',
  'covenant', 'protocol', 'convention', 'article', 'articles', 'paragraph',
  'paragraphs', 'recommendation', 'recommendations', 'observation',
  'observations', 'session', 'sessions', 'communication', 'communications',
  'recall', 'recalls', 'note', 'notes', 'consider', 'considers',
  'principle', 'principles', 'including', 'particularly', 'persons',
  'person', 'individual', 'individuals', 'view', 'views', 'measure',
  'measures', 'ensure', 'guarantee', 'protect', 'respect', 'fulfil',
  'fulfill', 'states-parties', 'undertake', 'shall', 'should',
]);

function _askRenderWhyMatched(query, source, articleBoost) {
  // v19.55.5: tokenise + filter both stopwords AND HR-domain common
  // words. A single hit on "rights" or "state" is noise — matches
  // are interesting only when they're substantive content terms.
  const rawTokens = (query.toLowerCase().match(/\b[a-z][a-z'-]{3,}\b/g) || []);
  const isMeaningful = t => !_ASK_STOPWORDS.has(t) && !_ASK_HR_COMMONWORDS.has(t);
  const allTokens = rawTokens.filter(t => !_ASK_STOPWORDS.has(t));
  const meaningfulTokens = rawTokens.filter(isMeaningful);
  const text = (source.text || '').toLowerCase();
  const matchedMeaningful = [...new Set(meaningfulTokens)].filter(t => text.includes(t));

  // Bigrams (2-word adjacent phrases) — much stronger signal than
  // single-word matches. "fair trial" matching as a phrase is a real
  // explanation; "trial" alone is not.
  const bigrams = [];
  for (let i = 0; i < allTokens.length - 1; i++) {
    const bg = `${allTokens[i]} ${allTokens[i + 1]}`;
    bigrams.push(bg);
  }
  const matchedBigrams = [...new Set(bigrams)].filter(bg => text.includes(bg));

  const sourceArts = source.articles || [];
  const boostedArts = (articleBoost?.confidence === 'high' ||
                       articleBoost?.confidence === 'medium')
    ? (articleBoost.articles || []) : [];
  const articleHit = boostedArts.length && sourceArts.some(
    a => boostedArts.some(b => String(a).includes(String(b)))
  );

  const bits = [];

  // Compact lexical signals when present — they're concrete and
  // useful for a researcher, no jargon needed.
  if (matchedBigrams.length) {
    const shown = matchedBigrams.slice(0, 3)
      .map(bg => `<em>“${askEscape(bg)}”</em>`).join(', ');
    bits.push(`<div class="ask-why-row"><span class="ask-why-label">Phrase match:</span> ${shown}${matchedBigrams.length > 3 ? ` (+${matchedBigrams.length - 3} more)` : ''}</div>`);
  } else if (matchedMeaningful.length >= 2) {
    const shown = matchedMeaningful.slice(0, 5).map(askEscape).join(', ');
    bits.push(`<div class="ask-why-row"><span class="ask-why-label">Word match:</span> ${shown}${matchedMeaningful.length > 5 ? ` (+${matchedMeaningful.length - 5} more)` : ''}</div>`);
  }

  if (articleHit) {
    bits.push(`<div class="ask-why-row"><span class="ask-why-label">Article match:</span> this paragraph cites ${boostedArts.map(askEscape).join(', ')} — same as your query</div>`);
  }

  // When no strong lexical signal: explain in researcher language
  // that the AI rewrote the question to match treaty-body wording.
  // No pipeline jargon — just a pointer to the visible "Search
  // interpretation" panel that already explains the rewrite.
  if (!matchedBigrams.length && matchedMeaningful.length < 2 && !articleHit) {
    bits.push(`<div class="ask-why-row dim">No direct word overlap. Matched on doctrinal meaning — see <em>Search interpretation</em> above for how your question was rewritten.</div>`);
  }
  return `
    <details class="ask-why">
      <summary>Why this matched</summary>
      <div class="ask-why-body">${bits.join('')}</div>
    </details>`;
}

// v19.55.3: source-list rendering extracted from renderAskResult so
// counter-evidence can reuse the same shape without duplication.
// Optional `excludeIds` set hides sources already shown in the
// primary block — keeps the counter section from re-listing the
// same paragraphs the user just read.
function _askRenderSourceCards(data, userQuery, opts = {}) {
  const ret = data?.retrieval || {};
  const excludeIds = opts.excludeIds || null;
  const cards = (data?.sources || [])
    .filter(s => !excludeIds || !excludeIds.has(s.paraId))
    .map(s => {
      const m = s.match || {};
      const band = askBandClass(m.bandLabel);
      // Drop the "[S1]" position markers — the card's place in the list
      // already signals rank. Surface the document signature (e.g.
      // "CCPR/C/21/Rev.1/Add.11") as a real citable identifier instead;
      // it's what a researcher would actually cite.
      const cite = askEscape(s.signature || '');
      const com = askEscape(s.committee || '');
      const yr = s.year || '';
      const title = askEscape(s.title || '');
      const status = s.status === 'superseded'
        ? `<span class="ask-status-superseded">superseded</span>` : '';
      const head = s.headerText
        ? `<div class="ask-source-header">↳ ${askEscape(s.headerText)}</div>` : '';
      const arts = s.articles?.length
        ? `<div class="ask-source-articles">Articles: ${s.articles.map(askEscape).join(', ')}</div>` : '';
      const text = annotateTreatyText(_askParaHtml(s), s.committee, s.citedArticles);
      const why = _askRenderWhyMatched(userQuery, s, ret.articleBoost);
      const actions = _askRenderSourceActions(s);
      return `
        <div class="ask-source${opts.counter ? ' is-counter' : ''}" data-para-id="${askEscape(s.paraId || '')}" data-doc-id="${askEscape(s.docId || '')}" tabindex="0" role="button" title="Open in dossier">
          <div class="ask-source-meta">
            <span class="ask-citation">${cite}</span>
            <span>${com} · ${yr}</span>
            ${status}
            <span class="ask-score ask-score-${band}" title="Relevance band based on cross-encoder rerank">${askEscape(m.bandLabel || '')}</span>
          </div>
          <div class="ask-source-title">${title}</div>
          ${head}
          ${arts}
          <div class="ask-source-text">${text}</div>
          ${why}
          ${actions}
        </div>
      `;
    });
  return opts.asArray ? cards : cards.join('');
}

// Ask case law: outcome badge labels (classes .outcome-badge / .outcome-* are the Documents ones).
const ASK_JUR_OUTCOME = {
  violation_found: 'Violation', merits_no_violation: 'No violation', inadmissible: 'Inadmissible',
  views: 'Views', decision: 'Decision',
};
// Ask case law: cards for the Views / decisions group. Same .ask-source structure and
// action toolbar as the General Comment cards, plus .is-jur.
function _askRenderJurCards(list) {
  return (list || []).map(s => {
    const m = s.match || {};
    const band = askBandClass(m.bandLabel);
    const outcome = ASK_JUR_OUTCOME[s.outcome]
      ? `<span class="outcome-badge outcome-${askEscape(s.outcome)}">${askEscape(ASK_JUR_OUTCOME[s.outcome])}</span>` : '';
    const where = [s.committee, s.year, s.country].filter(Boolean).map(askEscape).join(' · ');
    const headBits = [s.headerText ? askEscape(s.headerText) : '', s.n ? `para. ${askEscape(s.n)}` : ''].filter(Boolean);
    const head = headBits.length ? `<div class="ask-source-header">↳ ${headBits.join(' · ')}</div>` : '';
    const opinion = s.role === 'opinion'
      ? `<div class="ask-jur-opinion">Individual opinion: a member's view, not the Committee's</div>` : '';
    const local = state.paragraphById?.get(s.paraId);
    const text = local ? renderParagraphHtml(local.text, local.footnotes)
      : (s.footnotes && s.footnotes.length) ? renderParagraphHtml(s.text || '', s.footnotes)
      : askEscape(stripFnMarkers(s.text || ''));
    const cite = [s.title, s.signature, s.year, s.n ? `para. ${s.n}` : '', s.role === 'opinion' ? 'individual opinion' : ''].filter(Boolean).join(', ');
    return `
      <div class="ask-source is-jur" data-kind="jur" data-role="${askEscape(s.role || '')}" data-cite="${askEscape(cite)}" data-para-id="${askEscape(s.paraId || '')}" data-doc-id="${askEscape(s.docId || '')}" tabindex="0" role="button" title="Open in dossier">
        <div class="ask-source-meta">
          <span class="ask-citation">${askEscape(s.signature || '')}</span>
          <span>${where}</span>
          ${outcome}
          <span class="ask-score ask-score-${band}" title="Relevance band based on cross-encoder rerank">${askEscape(m.bandLabel || '')}</span>
        </div>
        <div class="ask-source-title">${askEscape(s.title || '')}</div>
        ${head}
        ${opinion}
        <div class="ask-source-text">${text}</div>
        ${_askRenderSourceActions({ ...s, type: 'jur' })}
      </div>`;
  });
}

// Ask case law: first 5 cards visible, the rest behind a toggle.
const ASK_VISIBLE_CARDS = 5;
function _askCardsWithMore(cards, moreLabel) {
  const head = cards.slice(0, ASK_VISIBLE_CARDS).join('');
  const rest = cards.slice(ASK_VISIBLE_CARDS);
  if (!rest.length) return head;
  return `${head}<div class="ask-more" hidden>${rest.join('')}</div>
    <button type="button" class="ask-more-toggle" aria-expanded="false" data-more="${askEscape(moreLabel.replace('{n}', rest.length))}" data-less="Show fewer">${askEscape(moreLabel.replace('{n}', rest.length))}</button>`;
}

// v19.55.10: per-source action toolbar — Copy text, Cite (preferred
// format), Bookmark to Workspace, UN source link. Inline so a
// researcher doesn't need to round-trip through the dossier drawer
// for the routine actions.
// ES mode: Ask retrieves English paragraphs (the index is English; Spanish
// questions work through the multilingual embeddings) and shows the official
// Spanish text of each one where UNHRDB has it.
function _askEsPara(s) {
  if (state.lang !== 'es' || !s?.paraId) return null;
  const es = state.esById.get(s.paraId);
  return es ? { text: es.text, footnotes: es.footnotes || [] } : null;
}
// The paragraph Ask returned, as shown: the corpus record when it is loaded
// (Spanish in ES mode), so footnote markers become the usual footnote buttons;
// otherwise the backend text with its [[fn:N]] markers removed — the backend
// sends no footnote texts.
function _askDisplayPara(s) {
  if (!s) return null;
  return _askEsPara(s) || state.paragraphById?.get(s.paraId) || null;
}
function _askParaHtml(s, fallbackText) {
  const p = _askDisplayPara(s);
  if (p) return renderParagraphHtml(p.text, p.footnotes);
  return askEscape(stripFnMarkers(fallbackText ?? s?.text ?? ''));
}

function _askRenderSourceActions(s) {
  const paraId = s.paraId || '';
  const docId = s.docId || '';
  const isBm = paraId && typeof bmHas === 'function' ? bmHas(paraId) : false;
  const localDoc = state.documents.get(docId);
  const sourceUrl = officialSourceUrl(localDoc || {
    type: s.type,
    signature: s.signature,
    link: s.link,
  });
  const linkPart = sourceUrl
    ? `<a class="ask-source-act ask-source-act-link" href="${askEscape(sourceUrl)}" target="_blank" rel="noopener" title="Open official UN source" data-act="open">↗ UN source</a>`
    : '';
  return `
    <div class="ask-source-actions" data-para-id="${askEscape(paraId)}" data-doc-id="${askEscape(docId)}">
      <button type="button" class="ask-source-act" data-act="copy" title="Copy paragraph text + short citation to clipboard">📋 Copy</button>
      <button type="button" class="ask-source-act" data-act="cite" title="Copy citation in your preferred format (UN footnote by default — change in dossier)">” Cite</button>
      <button type="button" class="ask-source-act ask-source-act-bm${isBm ? ' is-on' : ''}" data-act="bookmark" aria-pressed="${isBm}" title="${isBm ? 'Remove bookmark from Workspace' : 'Save paragraph to Workspace'}">${isBm ? '★' : '☆'} Bookmark</button>
      ${linkPart}
      <button type="button" class="ask-source-act ask-source-act-dossier" data-act="dossier" title="Open the full dossier — adjacent paragraphs, footnotes, treaty articles, notes & more">📖 Open dossier <span class="ask-source-act-sub">for more context / options</span></button>
    </div>
  `;
}

// Brief visual feedback on the clicked action button — replace label
// with a check/cross for ~1.5s, then restore.
function _flashAskAction(btn, msg, ok = true) {
  if (!btn) return;
  const orig = btn.dataset.origLabel || btn.textContent;
  btn.dataset.origLabel = orig;
  btn.textContent = msg;
  btn.classList.toggle('is-flash-ok', ok);
  btn.classList.toggle('is-flash-err', !ok);
  setTimeout(() => {
    btn.textContent = orig;
    btn.classList.remove('is-flash-ok', 'is-flash-err');
    delete btn.dataset.origLabel;
  }, 1500);
}

function _askRenderCitedFooter(data) {
  const list = data?.sources || [];
  if (!list.length) return '';
  const counts = new Map();
  const titles = new Map();
  for (const s of list) {
    const sig = s.signature || s.docId || '';
    if (!sig) continue;
    counts.set(sig, (counts.get(sig) || 0) + 1);
    if (!titles.has(sig) && s.title) titles.set(sig, s.title);
  }
  if (!counts.size) return '';
  const rows = [...counts.entries()]
    .sort(([, a], [, b]) => b - a)
    .map(([sig, n]) => {
      const title = titles.get(sig) || '';
      return `<li><strong>${askEscape(sig)}</strong>${
        n > 1 ? ` <span class="dim">×${n}</span>` : ''
      }${title ? ` <span class="dim">— ${askEscape(title)}</span>` : ''}</li>`;
    })
    .join('');
  const noun = counts.size === 1 ? 'document' : 'documents';
  return `
    <details class="ask-cited" open>
      <summary>Pulled from <strong>${counts.size}</strong> unique ${noun}${counts.size <= 2 ? ' — narrow coverage; consider refining your query' : ''}</summary>
      <ul class="ask-cited-list">${rows}</ul>
    </details>`;
}

// v19.55.3: renderAskResult now takes (primaryData, counterData?).
// counterData is non-null only when the user opted into the
// counter-evidence retrieval. Rendered as a clearly-separated
// section with its own visual treatment so it never blurs into
// the primary results.
function renderAskResult(primaryData, counterData) {
  const data = primaryData;
  const ret = data.retrieval || {};
  const metaBits = [];
  if (ret.modeApplied) metaBits.push(`mode: ${ret.modeApplied}`);
  if (ret.rerank?.used) metaBits.push(`reranked top-${ret.rerank.top_n}`);
  if (ret.llm_judge?.used) metaBits.push(`AI-judged top-${ret.llm_judge.top_k}`);
  if (ret.articleBoost?.confidence === 'high' || ret.articleBoost?.confidence === 'medium') {
    const arts = (ret.articleBoost.articles || []).join(', ');
    const coms = (ret.articleBoost.committees || []).join(', ');
    metaBits.push(`article context: ${arts}${coms ? ' · ' + coms : ''}`);
  }
  if (ret.constraints?.excludedConcepts?.length) {
    metaBits.push(`excluded: ${ret.constraints.excludedConcepts.join(', ')}`);
  }
  if (counterData) {
    metaBits.push('counter-evidence pass: enabled');
  }
  const meta = metaBits.length
    ? `<div class="ask-meta">${metaBits.map(askEscape).join(' · ')}</div>`
    : '';

  // v19.55.8: HyDE-interpretation panel — Tier 1 UX rework.
  // Backend now returns hyde_terms[] alongside hyde_paragraph (key
  // doctrinal phrases extracted from the AI-generated probe). We
  // lead with the terms (concrete, scannable, build trust) and bury
  // the full paragraph behind a nested "show full probe" toggle —
  // exposing it by default felt authoritative to readers who didn't
  // realize it was generated, not retrieved. Outer accordion is now
  // CLOSED by default: the results are the thing, not the machinery.
  // Falls back to old behaviour (paragraph only) if hyde_terms missing.
  const hydeParagraph = ret.hyde_paragraph;
  const hydeTerms = Array.isArray(ret.hyde_terms) ? ret.hyde_terms : [];
  const hydeExpansions = Array.isArray(ret.hyde_expansions) ? ret.hyde_expansions : [];
  const renderTermChips = (terms) => terms
    .filter(t => typeof t === 'string' && t.trim())
    .slice(0, 6)
    .map(t => `<span class="ask-hyde-term">${askEscape(t.trim())}</span>`)
    .join('');
  // v19.55.9: hyde_expansions are alternative doctrinal framings the
  // LLM produced. Not used for retrieval (Tier 2 reverted — no benefit
  // when HyDE paragraph already covers them) but useful as click-to-
  // try suggestions when the user wants to explore a different angle.
  const renderExpansions = (exps) => exps
    .filter(e => typeof e === 'string' && e.trim())
    .slice(0, 4)
    .map(e => `<button type="button" class="ask-hyde-expansion" data-q="${askEscape(e.trim())}">${askEscape(e.trim())}</button>`)
    .join('');
  const hydeBlock = hydeParagraph
    ? `<details class="ask-hyde">
         <summary>Search interpretation</summary>
         <div class="ask-hyde-body">
           <p class="ask-hyde-hint">An AI rewrites your question into the
           language of UN Treaty Body doctrine before searching, so everyday
           phrasing can find relevant paragraphs without you having to know
           the exact treaty-body terminology. The rewrite is a
           <strong>retrieval probe, not an answer</strong>; only the cited
           paragraphs below are authoritative.</p>
           ${hydeTerms.length
             ? `<div class="ask-hyde-terms-row">
                  <span class="ask-hyde-terms-label">Matched on:</span>
                  <span class="ask-hyde-terms">${renderTermChips(hydeTerms)}</span>
                </div>`
             : ''}
           ${hydeExpansions.length
             ? `<div class="ask-hyde-expansions-row">
                  <span class="ask-hyde-terms-label">Try a different angle:</span>
                  <div class="ask-hyde-expansions">${renderExpansions(hydeExpansions)}</div>
                </div>`
             : ''}
           <details class="ask-hyde-probe">
             <summary>Show AI-generated query probe</summary>
             <blockquote class="ask-hyde-quote">${askEscape(hydeParagraph)}</blockquote>
           </details>
         </div>
       </details>`
    : '';  // the question-rewriting step is switched off (Nov 2026)

  const userQuery = data.query || data.q || (document.getElementById('ask-q')?.value || '');

  const sources = _askCardsWithMore(_askRenderSourceCards(data, userQuery, { asArray: true }), 'Show {n} more from General Comments');

  // v19.55.10: source-context line above the verbatim answer.
  // ICCPR + ICESCR are "Covenants"; CRC, CEDAW, CRPD, CAT, CERD,
  // CMW, CED are "Conventions" — they are NOT interchangeable. The
  // hint must use the singular correct term so a reader doesn't see
  // both options dangled together (which would itself be an error).
  const COMMITTEE_TO_TREATY = {
    CCPR:  { abbr: 'ICCPR',  term: 'Covenant'   },
    CESCR: { abbr: 'ICESCR', term: 'Covenant'   },
    CERD:  { abbr: 'ICERD',  term: 'Convention' },
    CEDAW: { abbr: 'CEDAW',  term: 'Convention' },
    CAT:   { abbr: 'CAT',    term: 'Convention' },
    CRC:   { abbr: 'CRC',    term: 'Convention' },
    CRPD:  { abbr: 'CRPD',   term: 'Convention' },
    CMW:   { abbr: 'ICRMW',  term: 'Convention' },
    CED:   { abbr: 'ICPPED', term: 'Convention' },
    'CAT-OP': { abbr: 'OPCAT', term: 'Optional Protocol' },
  };
  const topSource = (data.sources && data.sources[0]) || null;
  const buildSourceContext = (s) => {
    if (!s) return '';
    const committee = (s.committee || '').toUpperCase();
    const treaty = COMMITTEE_TO_TREATY[committee];
    const title = s.title || s.signature || '';
    const year = s.year ? ` (${s.year})` : '';
    const hint = treaty
      ? `In this paragraph, "the ${askEscape(treaty.term)}" refers to <strong>${askEscape(treaty.abbr)}</strong>.`
      : '';
    return `<div class="ask-answer-source">
              <span class="ask-answer-source-committee">${askEscape(committee)}</span>
              ${title ? `<span class="ask-answer-source-title">${askEscape(title)}</span>` : ''}
              <span class="ask-answer-source-year">${askEscape(year)}</span>
              ${hint ? `<div class="ask-answer-source-hint">${hint}</div>` : ''}
            </div>`;
  };
  // The answer is the top source's text (verbatim); render it like the source cards.
  const answerHtml = topSource && (!data.answer || stripFnMarkers(data.answer).trim() === stripFnMarkers(topSource.text || '').trim())
    ? _askParaHtml(topSource, data.answer)
    : askEscape(stripFnMarkers(data.answer || ''));
  const answer = data.answer
    ? `<div class="ask-answer">
         <div class="ask-answer-title">Top match · verbatim · from General Comments</div>
         <div class="ask-answer-hint">First-ranked paragraph below. Read all sources for context — General Comments rarely give a single answer.</div>
         ${buildSourceContext(topSource)}
         <div class="ask-answer-body">${annotateTreatyText(answerHtml, topSource?.committee, topSource?.citedArticles)}</div>
       </div>`
    : '';

  const citedFooter = _askRenderCitedFooter(data);

  // ── Counter-evidence block (P4 #12). Only renders when the user
  // ticked the "Also retrieve counter-evidence" checkbox. Sources
  // already shown in the primary set are filtered out so the
  // pushback section adds new perspectives, not duplicates.
  let counterBlock = '';
  if (counterData) {
    const primaryIds = new Set(
      (data.sources || []).map(s => s.paraId).filter(Boolean)
    );
    const counterCards = _askRenderSourceCards(
      counterData, userQuery,
      { excludeIds: primaryIds, counter: true }
    );
    counterBlock = `
      <div class="ask-counter-section">
        <h3 class="ask-counter-title">Counter-evidence — paragraphs that may qualify the answer</h3>
        <p class="ask-counter-hint">
          Second retrieval pass focused on exceptions, limitations, derogations and
          balancing language. <strong>Not authoritative</strong> — surfaces paragraphs
          a confirmation-bias view would miss. Read alongside the primary results.
        </p>
        ${counterCards
          ? counterCards
          : '<div class="ask-counter-empty">No additional counter-evidence surfaced beyond what was already in the primary set.</div>'}
      </div>`;
  }

  // Ask case law: answer-basis notice + General Comments section + case-law section.
  const basis = ret.answer_basis;
  const notice = `<div class="ask-basis-note">Two kinds of source, searched separately for the same question. The top match is quoted verbatim from General Comments only; case law is not used for it. No AI-written answer.${
    basis?.query_rewritten_by_ai ? ' An AI rewrote your question before both searches; the results themselves are verbatim.' : ''}</div>`;
  const noticeHtml = basis ? notice
    : `<div class="ask-basis-note">The top match is quoted verbatim from General Comments only. No AI-written answer.</div>`;
  const gcSection = sources
    ? `<section class="ask-group">
         <h3 class="ask-group-title">General Comments <span class="ask-group-badge">General interpretation</span></h3>
         <p class="ask-group-hint">How a treaty body reads a provision for all States parties. Not tied to one case.</p>
         ${sources}
       </section>` : '';
  let jurSection = '';
  const jur = data.jurisprudence;
  if (jur) {
    let body;
    if (jur.available === false) body = 'Case law search is not available on this server yet.';
    else if (jur.error) body = 'Case law search failed this time; the General Comments results above are not affected.';
    else if (!(jur.sources || []).length) body = 'No matching case law for this question.';
    else body = _askCardsWithMore(_askRenderJurCards(jur.sources), 'Show {n} more cases');
    const isMsg = jur.available === false || jur.error || !(jur.sources || []).length;
    jurSection = `<section class="ask-group ask-group-jur">
         <h3 class="ask-group-title">Case law <span class="ask-group-badge ask-group-badge-jur">Individual complaints</span></h3>
         <p class="ask-group-hint">The Committee's views in one complaint against one State party, on the facts of that case. They show how the treaty was applied; they are not a general rule. Only the Committee's own reasoning and members' individual opinions are searched, not the parties' submissions.</p>
         ${isMsg ? `<div class="ask-jur-empty">${body}</div>` : body}
       </section>`;
  }

  return `${noticeHtml}${answer}${meta}${hydeBlock}${gcSection}${counterBlock}${citedFooter}${jurSection}`;
}

// v19.57: animated, staged progress indicator for the Ask tab.
// A /api/ask call runs retrieval + cross-encoder rerank server-side
// (the Gemini judge was switched off in Nov 2026). The old
// static "Searching…" line gave no sign of life, so the page looked
// frozen. This renders a moving indeterminate bar, a live elapsed-time
// counter, and steps through the real pipeline stages. The backend is
// NOT a stream, so stage timings are estimates — the final stage simply
// holds until the real response lands; we never claim "done" early.
// Returns a controller with stop() — call it in runAsk's finally block.
let _askLastResult = null;
// Language switched while an Ask result is on screen: render it again.
function rerenderAskResult() {
  const out = document.getElementById('ask-output');
  if (!_askLastResult || !out || !out.querySelector('.ask-answer, .ask-source')) return;
  out.innerHTML = renderAskResult(..._askLastResult);
}

function startAskProgress(out, opts = {}) {
  const counter = !!opts.counterEvidence;
  out.innerHTML = `
    <div class="ask-progress" role="status" aria-live="polite">
      <div class="ask-progress-track" aria-hidden="true">
        <div class="ask-progress-indeterminate"></div>
      </div>
      <div class="ask-progress-line">
        <span class="ask-progress-stage">Searching the corpus…</span>
        <span class="ask-progress-elapsed" aria-hidden="true">0s</span>
      </div>
      <div class="ask-progress-hint">Neural retrieval, cross-encoder
        re-ranking${counter ? ' and a counter-evidence pass' : ''} —
        this usually takes a few seconds. The page is
        working, not stuck.</div>
    </div>`;
  const stageEl = out.querySelector('.ask-progress-stage');
  const elapsedEl = out.querySelector('.ask-progress-elapsed');
  const stages = [
    'Re-ranking the strongest passages…',
    'Ordering the verbatim paragraphs…',
    'Still working…',
  ];
  const stageAt = [3500, 10000, 18000];   // ms offsets — estimates, not real progress
  const timers = stageAt.map((ms, i) =>
    setTimeout(() => { if (stageEl) stageEl.textContent = stages[i]; }, ms));
  const t0 = Date.now();
  const ticker = setInterval(() => {
    if (elapsedEl) elapsedEl.textContent = `${Math.round((Date.now() - t0) / 1000)}s`;
  }, 1000);
  return {
    stop() {
      timers.forEach(clearTimeout);
      clearInterval(ticker);
    },
  };
}

async function runAsk() {
  const input = document.getElementById('ask-q');
  const out = document.getElementById('ask-output');
  const goBtn = document.getElementById('ask-go');
  if (!input || !out) return;
  if (!ASK_API_BASE) {
    out.innerHTML = '<div class="ask-error">Ask is not configured for this deploy.</div>';
    return;
  }
  // v19.55.2: short-circuit on devices that have already confirmed the
  // backend is unreachable from this network/browser combination. This
  // is the common iOS Safari case while we run on a self-signed cert
  // (proper Let's Encrypt cert via AMU subdomain is incoming). Without
  // this guard, repeated submit taps spawn repeated failing fetches
  // → cascading unhandled rejections → Safari's "too many errors" dialog.
  if (_askBackendOnline === false) {
    out.innerHTML = `<div class="ask-error">
      <strong>Ask is not reachable right now.</strong>
      Try again in a minute, or use
      <a href="#search" class="about-link">Search</a> in the meantime.
    </div>`;
    return;
  }
  const q = input.value.trim();
  if (!q) {
    // Don't kick off a request for nothing — but tell the user the
    // button worked, otherwise it looks broken. Inline hint replaces
    // any prior result; clears as soon as something is typed.
    out.innerHTML = '<div class="ask-empty-hint">Type a question first — anything from a one-line lay query (<em>"is non-discrimination absolute?"</em>) to a doctrinal phrase (<em>"non-derogability under article 4(2)"</em>).</div>';
    input.focus();
    return;
  }

  // v19.55 single-flight: cancel any pending request before issuing
  // the new one so a user holding Enter can't queue 10 paid backend
  // calls. AbortController.signal is plumbed through fetch().
  if (_askInFlight) _askInFlight.abort();
  const ctrl = new AbortController();
  _askInFlight = ctrl;
  // v19.56.11: GA4 ask event. v19.71: the shape of the question only, never its text.
  trackEvent('ask', gaQueryShape(q), { dedupeKey: `ask:${q}`, dedupeMs: 1500 });

  // v19.57: animated, staged progress indicator — replaces the static
  // "Searching…" line that made a 20–40s /api/ask call look frozen.
  const askProgress = startAskProgress(out, {
    counterEvidence: _askFilters.counterEvidence,
  });
  if (goBtn) {
    goBtn.disabled = true;
    goBtn.dataset.prevText = goBtn.textContent;
    goBtn.textContent = 'Searching…';
  }

  let timeoutId;
  try {
    const limitInput = document.getElementById('ask-limit');
    let limit = parseInt(limitInput?.value || '15', 10);
    if (!Number.isFinite(limit) || limit < 1) limit = 15;
    if (limit > 50) limit = 50;
    if (limitInput) limitInput.value = String(limit);

    // ── Build a URL builder that captures ALL the shared params,
    // so we can issue a primary call and (optionally) a parallel
    // counter-evidence call without duplicating the param logic.
    function buildUrl(query, opts = {}) {
      const u = new URL(ASK_API_BASE + '/api/ask');
      u.searchParams.set('q', query);
      u.searchParams.set('rerank', 'voyage');
      u.searchParams.set('limit', String(opts.limit || limit));
      u.searchParams.set('context_limit', String(Math.max(50000, (opts.limit || limit) * 4000)));
      if (_askFilters.committees.size) {
        u.searchParams.set('committees', [..._askFilters.committees].join(','));
      }
      if (_askFilters.yearFrom != null) u.searchParams.set('year_from', String(_askFilters.yearFrom));
      if (_askFilters.yearTo != null)   u.searchParams.set('year_to',   String(_askFilters.yearTo));
      if (_askFilters.includeSuperseded) u.searchParams.set('include_superseded', '1');
      if (opts.mode) u.searchParams.set('mode', opts.mode);
      return u;
    }

    const primaryUrl = buildUrl(q);
    primaryUrl.searchParams.set('jur_limit', '10');   // Ask case law: not on the counter-evidence call
    // v19.55.3 P4 #12: counter-evidence call. Frontend query
    // expansion: the user's question is appended with qualifier-
    // flavoured terms so the embedding model retrieves paragraphs
    // about exceptions, limitations, balancing, derogations.
    // We also pass `mode=pushback` so a future backend can switch
    // to a dedicated rerank prompt rather than rely on expansion
    // alone — when the backend ignores `mode`, expansion still
    // does most of the work.
    const counterUrl = _askFilters.counterEvidence
      ? buildUrl(
          `${q} (considering exceptions, limitations, derogations, qualifications, balancing, or competing rights)`,
          // v19.55.4: mode value renamed pushback → counter to match
          // the user-facing rename. Backend can switch on this for a
          // dedicated rerank prompt; absent backend support, the
          // expanded query carries most of the work.
          { mode: 'counter', limit: Math.min(limit, 8) }
        )
      : null;

    // v19.57: no static loading line here — startAskProgress (above)
    // already runs the animated indicator and reflects the
    // counter-evidence case in its hint text.

    // 95s wall-clock timeout — slightly longer than nginx's 90s
    // proxy_read_timeout so the server-side error surfaces first when
    // upstream stalls. Anything longer than this means the user's
    // session is wedged; better to fail fast and let them retry.
    timeoutId = setTimeout(() => {
      try { ctrl.abort(); } catch (_) {}
    }, 95000);

    const fetchOne = async (url) => {
      const res = await fetch(url.toString(), {
        credentials: 'omit',
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const e = new Error(`HTTP ${res.status}`);
        e.httpStatus = res.status;
        throw e;
      }
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      return data;
    };

    const [primaryData, counterData] = await Promise.all([
      fetchOne(primaryUrl),
      counterUrl ? fetchOne(counterUrl) : Promise.resolve(null),
    ]);

    // v19.55.5 issue #1 fix: client-side filter fallback.
    // The backend may not honour `committees=` / `year_from/to` /
    // `include_superseded` URL params yet — when it doesn't, the
    // chip selection has no visible effect. Apply the same filters
    // client-side as a defensive layer. Bands stay as the backend
    // emitted them (they reflect absolute relevance against the
    // un-filtered candidate pool); only the visible row set narrows.
    if (primaryData) primaryData.sources = _askApplyClientFilters(primaryData.sources);
    if (counterData) counterData.sources = _askApplyClientFilters(counterData.sources);
    if (primaryData?.jurisprudence?.sources) primaryData.jurisprudence.sources = _askApplyClientFilters(primaryData.jurisprudence.sources);

    // v19.55.10: trust API ordering. The backend now applies LLM-judge
    // as the final ranker (Phase 1) — its top picks may have voyage
    // cross-encoder score lower than later items, by design. Re-sorting
    // client-side by score100 would undo the judge's deliberate
    // re-ranking. The score band is a coarse secondary indicator,
    // surfaced in the per-source "Why this matched" detail.

    if (state.lang === 'es') await ensureSpanishReady();
    _askLastResult = [primaryData, counterData];
    out.innerHTML = renderAskResult(primaryData, counterData);
    _askBackendOnline = true;
  } catch (err) {
    if (ctrl.signal.aborted) {
      // Could be (a) superseded by a newer request — silently swallow,
      // OR (b) the 95s timeout fired — show a useful timeout message.
      // We can tell because timeoutId is still scheduled when (a) happens
      // (no abort caused by us), but already fired when (b) happened.
      // Easier signal: if the request hasn't been replaced, treat as timeout.
      if (_askInFlight === ctrl) {
        out.innerHTML = `<div class="ask-error"><strong>Request timed out.</strong> The retrieval backend took longer than expected (>95s). Try a shorter question or retry in a moment.</div>`;
      }
      return;
    }
    // Only mark the backend offline for a genuine network-unreachable error
    // (fetch TypeError / cert failure — no httpStatus). A 429/403/5xx came
    // FROM a reachable server, so it must NOT flip _askBackendOnline and
    // soft-lock the Ask tab for the rest of the session. (audit Medium)
    if (err.httpStatus == null) _askBackendOnline = false;
    // 429 vs 5xx vs other: legit users can hit our 15-q/min nginx rate
    // limit during quick iteration. Surface that as a soft, accurate
    // message instead of "backend offline" — that misleads them into
    // thinking the system is broken.
    if (err.httpStatus === 429) {
      out.innerHTML = `<div class="ask-error"><strong>Slow down a moment.</strong> You've hit the per-IP rate limit (15 requests / minute). Wait ~20 seconds and try again. This protects the API token budget from automated traffic.</div>`;
    } else if (err.httpStatus === 403) {
      out.innerHTML = `<div class="ask-error"><strong>Request blocked.</strong> The retrieval backend rejected this request. If you reached this from an unexpected URL, please report the issue.</div>`;
    } else {
      out.innerHTML = `<div class="ask-error"><strong>Ask is currently offline.</strong> The retrieval backend didn't respond. Try <a href="#search" class="about-link">Search</a> in the meantime.</div>`;
    }
  } finally {
    clearTimeout(timeoutId);
    askProgress.stop();   // v19.57: clear the progress timers/ticker
    if (_askInFlight === ctrl) _askInFlight = null;
    if (goBtn) {
      goBtn.disabled = false;
      goBtn.textContent = goBtn.dataset.prevText || 'Ask';
      delete goBtn.dataset.prevText;
    }
  }
}

// Hold the dossier's original DOM position so we can restore it on close.
let _askDossierOrigParent = null;
let _askDossierOrigNext = null;

function paintAskDrawer(paraId, docId) {
  const drawer = document.getElementById('ask-drawer');
  const backdrop = document.getElementById('ask-drawer-backdrop');
  const dossier = document.getElementById('dossier');
  if (!drawer || !backdrop || !dossier) return;
  if (!state.paragraphById.has(paraId)) {
    if (docId) {
      location.hash = `documents/${encodeURIComponent(docId)}`;
      setTimeout(() => openDocReader(docId, { paraId }), 50);
    }
    return;
  }
  // Update activeId; the existing paintDossier renderer fills the panel.
  setActive(paraId);
  // Move the actual #dossier element into our slide-in slot. Remember
  // where it lived so we can put it back on close.
  if (!_askDossierOrigParent) {
    _askDossierOrigParent = dossier.parentNode;
    _askDossierOrigNext = dossier.nextSibling;
  }
  drawer.appendChild(dossier);
  drawer.removeAttribute('hidden');
  backdrop.removeAttribute('hidden');
  void drawer.offsetWidth;
  drawer.classList.add('is-open');
  backdrop.classList.add('is-open');
  // Close OUR drawer when the dossier × is clicked. Delegated from the
  // stable #ask-drawer (capture phase) instead of wired onto #dossier-close
  // directly — paintDossier() rebuilds that button via innerHTML on any
  // in-drawer repaint, which dropped the old per-button handler and left
  // the × only emptying the dossier without closing the drawer. (audit Medium)
  if (!drawer._wiredDossierCloseDelegate) {
    drawer._wiredDossierCloseDelegate = true;
    drawer.addEventListener('click', (e) => {
      if (e.target.closest('#dossier-close')) closeAskDrawer();
    }, { capture: true });
  }
}

function closeAskDrawer() {
  const drawer = document.getElementById('ask-drawer');
  const backdrop = document.getElementById('ask-drawer-backdrop');
  const dossier = document.getElementById('dossier');
  if (!drawer || !backdrop) return;
  drawer.classList.remove('is-open');
  backdrop.classList.remove('is-open');
  setTimeout(() => {
    drawer.setAttribute('hidden', '');
    backdrop.setAttribute('hidden', '');
    // Restore the dossier to its original parent.
    if (dossier && _askDossierOrigParent) {
      if (_askDossierOrigNext && _askDossierOrigNext.parentNode === _askDossierOrigParent) {
        _askDossierOrigParent.insertBefore(dossier, _askDossierOrigNext);
      } else {
        _askDossierOrigParent.appendChild(dossier);
      }
    }
  }, 250);
}

// v19.55.5: client-side filter fallback. Applied AFTER fetch so
// even when the backend ignores the `committees` / `year_*` /
// `include_superseded` URL params the user's chip selection is
// still honoured visually. This narrows the displayed result set
// only — band labels stay as the backend emitted them, since
// they reflect absolute relevance against the un-filtered pool.
function _askApplyClientFilters(sources) {
  if (!Array.isArray(sources)) return sources;
  const f = _askFilters;
  let out = sources;
  if (f.committees.size) {
    out = out.filter(s => s.committee && f.committees.has(s.committee));
  }
  if (f.yearFrom != null) {
    out = out.filter(s => !s.year || Number(s.year) >= f.yearFrom);
  }
  if (f.yearTo != null) {
    out = out.filter(s => !s.year || Number(s.year) <= f.yearTo);
  }
  if (!f.includeSuperseded) {
    out = out.filter(s => s.status !== 'superseded');
  }
  return out;
}

// v19.55.2 P2 #7 helpers.
function _askAnyFilterActive() {
  return _askFilters.committees.size > 0
    || _askFilters.yearFrom != null
    || _askFilters.yearTo != null
    || _askFilters.includeSuperseded === true
    || _askFilters.counterEvidence === true;
}

function _askRenderCommitteeChips() {
  const host = document.getElementById('ask-filters-committees');
  if (!host) return;
  // Replace any existing chips, keep the label
  [...host.querySelectorAll('.ask-chip')].forEach(el => el.remove());
  // Source: GC-typed committees from state.facets. If facets isn't
  // hydrated yet (rare edge case where the user opens Ask before
  // first paint), fall back to a static list.
  const fallback = ['CAT', 'CCPR', 'CED', 'CEDAW', 'CERD', 'CESCR', 'CMW', 'CRC', 'CRPD'];
  const fromState = (state.facets?.committees || [])
    .map(c => c.value)
    .filter(v => fallback.includes(v));
  const list = fromState.length ? fromState : fallback;
  const frag = document.createDocumentFragment();
  for (const cmte of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ask-chip';
    btn.dataset.committee = cmte;
    btn.textContent = cmte;
    btn.setAttribute('aria-pressed', 'false');
    if (_askFilters.committees.has(cmte)) {
      btn.classList.add('is-active');
      btn.setAttribute('aria-pressed', 'true');
    }
    frag.appendChild(btn);
  }
  host.appendChild(frag);
}

function _askRefreshClearButton() {
  const btn = document.getElementById('ask-filters-clear');
  if (btn) btn.hidden = !_askAnyFilterActive();
}

function _askWireFilters() {
  const root = document.getElementById('ask-filters');
  if (!root || root.dataset.wired === '1') return;
  root.dataset.wired = '1';
  // Committee chips (delegated)
  root.addEventListener('click', e => {
    const chip = e.target.closest('.ask-chip');
    if (chip && root.contains(chip)) {
      const v = chip.dataset.committee;
      if (_askFilters.committees.has(v)) {
        _askFilters.committees.delete(v);
        chip.classList.remove('is-active');
        chip.setAttribute('aria-pressed', 'false');
      } else {
        _askFilters.committees.add(v);
        chip.classList.add('is-active');
        chip.setAttribute('aria-pressed', 'true');
      }
      _askRefreshClearButton();
      return;
    }
    if (e.target.id === 'ask-filters-clear') {
      _askFilters.committees.clear();
      _askFilters.yearFrom = _askFilters.yearTo = null;
      _askFilters.includeSuperseded = false;
      _askFilters.counterEvidence = false;
      const yf = document.getElementById('ask-filter-year-from');
      const yt = document.getElementById('ask-filter-year-to');
      const ck = document.getElementById('ask-filter-superseded');
      const cc = document.getElementById('ask-filter-counter');
      if (yf) yf.value = '';
      if (yt) yt.value = '';
      if (ck) ck.checked = false;
      if (cc) cc.checked = false;
      _askRenderCommitteeChips();
      _askRefreshClearButton();
    }
  });
  // Year inputs
  ['ask-filter-year-from', 'ask-filter-year-to'].forEach((id, idx) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', () => {
      const v = parseInt(el.value, 10);
      if (idx === 0) _askFilters.yearFrom = Number.isFinite(v) ? v : null;
      else            _askFilters.yearTo   = Number.isFinite(v) ? v : null;
      _askRefreshClearButton();
    });
  });
  // Superseded toggle
  const ck = document.getElementById('ask-filter-superseded');
  if (ck) ck.addEventListener('change', () => {
    _askFilters.includeSuperseded = !!ck.checked;
    _askRefreshClearButton();
  });
  // v19.55.3 P4 #12: counter-evidence toggle.
  const cc = document.getElementById('ask-filter-counter');
  if (cc) cc.addEventListener('change', () => {
    _askFilters.counterEvidence = !!cc.checked;
    _askRefreshClearButton();
  });
}

async function _probeAskBackend() {
  // One-shot health probe; result cached in _askBackendOnline so we
  // don't re-call on every tab switch. The probe itself is cheap
  // (<10 ms typical) and goes to /api/health which doesn't trigger
  // any paid Voyage call upstream.
  if (_askBackendOnline !== null) return _askBackendOnline;
  if (!ASK_API_BASE) { _askBackendOnline = false; return false; }
  try {
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(`${ASK_API_BASE}/api/health`, {
      method: 'GET', credentials: 'omit', cache: 'no-store',
      signal: ctrl.signal,
    });
    clearTimeout(timeout);
    _askBackendOnline = res.ok;
  } catch {
    _askBackendOnline = false;
  }
  return _askBackendOnline;
}

function _refreshAskOfflineNotice() {
  // v19.55.3: probe result drives ONLY the visible advisory notice;
  // it no longer disables input or submit. Two reasons:
  //   (a) probe can be wrong — endpoint shape might differ across
  //       backend versions, network might be flaky, etc. Letting
  //       the user try anyway costs nothing if it fails (the fetch
  //       itself errors gracefully) and recovers if it works.
  //   (b) UI testing without a backend was blocked entirely. Now
  //       the user can still type, submit, and see the rest of the
  //       UI react — only the actual fetch fails.
  const notice = document.getElementById('ask-offline');
  if (!notice) return;
  notice.hidden = _askBackendOnline !== false;
}

function wireAskTab() {
  // v19.55: tab visibility gate. The nav link + section are both
  // hidden in HTML by default; we only un-hide when ASK_API_BASE
  // resolves to something. On a deploy with no backend configured,
  // this function leaves the tab invisible — visitors don't even
  // know it exists.
  if (!ASK_API_BASE) {
    return;
  }
  const navLink = document.getElementById('ask-nav-link');
  if (navLink) navLink.hidden = false;

  // Phase 1.5: warm the treaty bundle cache eagerly. Fire-and-forget;
  // the user's first answer is the latest moment we'd need it, but
  // pre-fetching means annotations and tooltips are ready instantly.
  _loadTreaties().catch(() => {});

  const goBtn = document.getElementById('ask-go');
  const input = document.getElementById('ask-q');
  if (goBtn) goBtn.addEventListener('click', runAsk);
  if (input) input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); runAsk(); }
  });
  // Source-card delegation — single listener on the output area covers
  // every rendered card across re-renders.
  const out = document.getElementById('ask-output');
  if (out) {
    out.addEventListener('click', e => {
      // Footnote markers take precedence — open the popover, do NOT open
      // the dossier drawer (clicking a fn shouldn't navigate).
      const fnBtn = e.target.closest('button.fn-marker');
      if (fnBtn) {
        e.stopPropagation();
        e.preventDefault();
        if (typeof openFnPopover === 'function') openFnPopover(fnBtn);
        return;
      }
      // v19.55.9: HyDE expansion chips — replace query and re-run ask.
      // Lets the user try the LLM-suggested doctrinal angle without
      // having to retype it.
      const expBtn = e.target.closest('button.ask-hyde-expansion');
      if (expBtn) {
        e.stopPropagation();
        e.preventDefault();
        const newQ = expBtn.dataset.q || expBtn.textContent || '';
        const askInput = document.getElementById('ask-q');
        if (askInput && newQ) {
          askInput.value = newQ;
          askInput.focus();
          runAsk();
        }
        return;
      }
      // v19.55.10 Phase 1.5: treaty article-reference button — show
      // the actual treaty article text in a popover so a researcher
      // can verify a citation without leaving the result.
      const tArtBtn = e.target.closest('button.treaty-article-ref');
      if (tArtBtn) {
        e.stopPropagation();
        e.preventDefault();
        showTreatyPopover(tArtBtn);
        return;
      }
      // "Why this matched" details accordion — let the native <details>
      // toggle handle open/close, but do NOT cascade up to the card
      // click that would otherwise open the dossier drawer. These are
      // semantically different actions and shouldn't be conflated.
      if (e.target.closest('.ask-why')) {
        return;
      }
      // v19.55.10: per-source action toolbar — Copy / Cite / Bookmark / UN.
      // Each button does its own thing and must NOT also open the dossier.
      const moreBtn = e.target.closest('.ask-more-toggle');
      if (moreBtn) {
        const box = moreBtn.previousElementSibling;
        const open = box.hidden;   // currently hidden -> opening
        box.hidden = !open;
        moreBtn.setAttribute('aria-expanded', String(open));
        moreBtn.textContent = open ? moreBtn.dataset.less : moreBtn.dataset.more;
        return;
      }
      const actBtn = e.target.closest('.ask-source-act');
      if (actBtn) {
        e.stopPropagation();
        // The UN-source link is an <a> — let the browser navigate.
        if (actBtn.tagName === 'A') return;
        e.preventDefault();
        const wrap = actBtn.closest('.ask-source-actions');
        const paraId = wrap?.dataset.paraId || '';
        const docId = wrap?.dataset.docId || '';
        const act = actBtn.dataset.act;
        const card = actBtn.closest('.ask-source');
        if (act === 'copy') {
          // Paragraph text + short tag for easy paste-into-notes.
          const shown = _askDisplayPara({ paraId });
          const txt = shown ? stripFnMarkers(shown.text).trim()
            : stripFnMarkers(card?.querySelector('.ask-source-text')?.innerText || '').trim();
          const tag = card?.querySelector('.ask-citation')?.innerText?.trim() || '';
          const meta = card?.querySelector('.ask-source-meta')?.innerText?.trim() || '';
          const payload = [txt, tag ? `\n— ${tag} (${meta})` : ''].join('').trim();
          navigator.clipboard?.writeText(payload).then(
            () => _flashAskAction(actBtn, '✓ Copied'),
            () => _flashAskAction(actBtn, '✗ Copy failed', false)
          );
          return;
        }
        if (act === 'cite') {
          const isJur = card?.dataset.kind === 'jur';
          if (isJur && !state.paragraphById?.has(paraId)) {
            // Ask case law: load the decision's shard first; fall back to a citation built from the card.
            const jdoc = state.documents?.get(docId);
            (async () => {
              try { if (jdoc?.shardId) await loadJurShard(jdoc.shardId); } catch (_) { /* fall back below */ }
              const jp = state.paragraphById?.get(paraId);
              let cite = card.dataset.cite || '';
              if (jp && jdoc && typeof CITE_FORMATS !== 'undefined') {
                const fmt = CITE_FORMATS.find(f => f.key === getPrefCiteFmt()) || CITE_FORMATS[0];
                cite = fmt.build(jdoc, jp);
                // An opinion's paragraph numbers restart at 1: say whose text it is.
                if (card.dataset.role === 'opinion') cite = cite.replace(/\.?\s*$/, ' (individual opinion).');
              }
              navigator.clipboard?.writeText(cite).then(
                () => _flashAskAction(actBtn, '✓ Citation copied'),
                () => _flashAskAction(actBtn, '✗ Copy failed', false)
              );
            })();
            return;
          }
          const para = state.paragraphById?.get(paraId);
          const doc  = state.documents?.get(docId);
          if (para && doc && typeof CITE_FORMATS !== 'undefined') {
            const fmt = CITE_FORMATS.find(f => f.key === getPrefCiteFmt()) || CITE_FORMATS[0];
            const cite = fmt.build(doc, para);
            navigator.clipboard?.writeText(cite).then(
              () => _flashAskAction(actBtn, '✓ Citation copied'),
              () => _flashAskAction(actBtn, '✗ Copy failed', false)
            );
          } else {
            _flashAskAction(actBtn, '× corpus not loaded', false);
          }
          return;
        }
        if (act === 'bookmark') {
          if (typeof bmToggle !== 'function' || !paraId) {
            _flashAskAction(actBtn, '× cannot bookmark', false);
            return;
          }
          const doBookmark = () => {
            const newState = bmToggle(paraId);
            actBtn.classList.toggle('is-on', newState);
            actBtn.textContent = `${newState ? '★' : '☆'} Bookmark`;
            actBtn.title = newState
              ? 'Remove bookmark from Workspace'
              : 'Save paragraph to Workspace';
            actBtn.setAttribute('aria-pressed', String(newState));
          };
          if (card?.dataset.kind === 'jur' && !state.paragraphById?.has(paraId)) {
            // Ask case law: bmToggle needs the paragraph in memory, so load the decision's shard first.
            const jdoc = state.documents?.get(docId);
            (async () => {
              try { if (jdoc?.shardId) await loadJurShard(jdoc.shardId); } catch (_) { /* reported below */ }
              if (state.paragraphById?.has(paraId)) doBookmark();
              else _flashAskAction(actBtn, '× cannot bookmark', false);
            })();
            return;
          }
          doBookmark();
          return;
        }
        if (act === 'dossier') {
          // Explicit "open dossier" — same as clicking the card body,
          // but discoverable as a labeled action so users don't have to
          // guess that the card itself is clickable.
          if (typeof paintAskDrawer === 'function' && paraId && docId) {
            paintAskDrawer(paraId, docId);
          }
          return;
        }
        return;
      }
      const card = e.target.closest('.ask-source');
      if (!card) return;
      paintAskDrawer(card.dataset.paraId, card.dataset.docId);
    });
    out.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      // Don't hijack Enter/Space when a fn-marker is focused.
      if (e.target.closest('button.fn-marker')) return;
      const card = e.target.closest('.ask-source');
      if (!card) return;
      e.preventDefault();
      paintAskDrawer(card.dataset.paraId, card.dataset.docId);
    });
  }
  document.getElementById('ask-drawer-close')?.addEventListener('click', closeAskDrawer);
  document.getElementById('ask-drawer-backdrop')?.addEventListener('click', closeAskDrawer);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.getElementById('ask-drawer')?.classList.contains('is-open')) {
      closeAskDrawer();
    }
  });

  // v19.55: probe the backend the FIRST time the user actually
  // opens the Ask view — never on initial page load. Avoids any
  // unsolicited request on visitors who never click Ask.
  // v19.55.2: also (re)render filter chips on tab open so they
  // pick up state.facets once hydrated.
  const _onAskOpen = () => {
    _probeAskBackend().then(_refreshAskOfflineNotice);
    _askRenderCommitteeChips();
    _askWireFilters();
    _askRefreshClearButton();
  };
  window.addEventListener('hashchange', () => {
    if (window.location.hash.replace(/^#/, '').split('/')[0] === 'ask') {
      _onAskOpen();
    }
  });
  if (window.location.hash.replace(/^#/, '').split('/')[0] === 'ask') {
    _onAskOpen();
  }

  window.runAsk = runAsk; // expose for debugging
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', wireAskTab);
} else {
  wireAskTab();
}

// ─────────── Go ───────────
boot();
initConsent();   // opt-in analytics: load GA4 only after consent (audit Medium · GDPR)
