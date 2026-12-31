import checkHttpStatus from 'check-http-status';
import { readAuth } from './network.js';
import { buildOutput, isListed, resolve } from './output.js';

const MAX_REPORTS = 5;
const LOCAL_HOST = /^(localhost|[^/:]+\.localhost|127(\.\d+){3}|\[::1\])(:\d+)?([/?#]|$)/i;

// Last reports, oldest first; shared by every tool so `recheck` can use them.
const reports = new Map();
let nextId = 1;

function save(entry) {
  reports.delete(entry.id);
  reports.set(entry.id, entry);
  while (reports.size > MAX_REPORTS) {
    reports.delete(reports.keys().next().value);
  }
}

function createEntry(results, requested) {
  return {
    id: `r${nextId++}`,
    records: new Map(results.map((result) => [result.url, result])),
    requested: new Set(requested)
  };
}

export function toUrl(value) {
  const text = value.trim();
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text);
  const full = hasScheme ? text : `${LOCAL_HOST.test(text) ? 'http' : 'https'}://${text}`;

  let url;
  try {
    url = new URL(full);
  } catch {
    throw new Error(`Invalid URL: ${text}`);
  }

  if (!['http:', 'https:'].includes(url.protocol) || (!hasScheme && /^(mailto|tel|javascript|data):/i.test(text))) {
    throw new Error(`Only http and https URLs can be checked: ${text}`);
  }

  url.hash = '';
  return url.href;
}

/** Runs `work` with a signal that ends at the time limit or when the client cancels. */
async function withLimit({ signal, timeoutSeconds }, work) {
  const controller = new AbortController();
  const limit = { timedOut: false };
  const cancel = () => controller.abort();
  const timer = setTimeout(() => {
    limit.timedOut = true;
    controller.abort();
  }, timeoutSeconds * 1000);

  if (signal.aborted) {
    cancel();
  }
  signal.addEventListener('abort', cancel, { once: true });

  try {
    return await work(controller.signal, limit);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

function baseConfig(signal, onProgress) {
  const { auth } = readAuth();
  return { options: { auth }, onProgress, signal, silent: true };
}

function authNotes() {
  const { auth, hosts } = readAuth();
  return auth && !hosts.length ? ['CHS_AUTH was not sent: set CHS_AUTH_HOSTS to the host names that may receive it.'] : [];
}

function finish(entry, args, context, limit, notes = []) {
  // The client has gone: its answer is discarded, so don't push out a useful report.
  if (!context.signal.aborted) {
    save(entry);
  }

  const records = [...entry.records.values()].filter((record) => isListed(record, entry));
  const all = [...entry.records.values()].filter((record) => record.category === 'Not checked');
  let incompleteReason;
  if (limit.timedOut && all.some((record) => record.scope !== 'limit')) {
    incompleteReason = 'time_limit';
  } else if (all.some((record) => record.scope === 'limit')) {
    incompleteReason = 'page_limit';
  }

  return buildOutput(entry, records, {
    includeRedirects: args.includeRedirects,
    incompleteReason,
    notes: [...authNotes(), ...notes]
  });
}

export function checkUrls(args, context) {
  const urls = [...new Set(args.urls.map(toUrl))];
  return withLimit({ ...context, ...args }, async (signal, limit) => {
    const report = await checkHttpStatus({ ...baseConfig(signal, context.onProgress), urls });
    return finish(createEntry(report.results, urls), args, context, limit);
  });
}

export function checkPage(args, context) {
  const url = toUrl(args.url);
  // Excluded pages are still checked, just not crawled: exactly this page's links.
  const crawlPage = (page, signal) => checkHttpStatus({ ...baseConfig(signal, context.onProgress), crawl: page, exclude: ['*'] });

  return withLimit({ ...context, ...args }, async (signal, limit) => {
    const report = await crawlPage(url, signal);
    let entry = createEntry(report.results, [url]);
    const { chain, state } = resolve(entry.records.get(url), entry.records);
    const page = chain.at(-1).url;
    const notes = [];

    // The rule also excludes the page a redirect leads to, so crawl that one.
    if (state === 'redirect') {
      const target = await crawlPage(page, signal);
      entry = createEntry([...report.results, ...target.results], [url]);
      notes.push(`The page redirects to ${page}; its links were checked there.`);
    }

    const final = entry.records.get(page);
    if (state === 'broken' || state === 'blocked') {
      notes.push('The page itself could not be read, so its links were not checked.');
    } else if (final.category === 'OK' && !final.crawled) {
      notes.push(`The page is not HTML (${final.contentType || 'no content type'}), so it has no links to check.`);
    }

    return finish(entry, args, context, limit, notes);
  });
}

export function crawlSite(args, context) {
  const url = toUrl(args.url);
  const sitemap = args.sitemap ? toUrl(args.sitemap) : undefined;

  return withLimit({ ...context, ...args }, async (signal, limit) => {
    const report = await checkHttpStatus({
      ...baseConfig(signal, context.onProgress),
      crawl: url,
      exclude: args.exclude,
      include: args.include,
      maxPages: args.maxPages,
      sitemaps: sitemap
    });
    const entry = createEntry(report.results, [url]);
    const notes = [];
    const { chain, state } = resolve(entry.records.get(url), entry.records);
    const final = entry.records.get(chain.at(-1).url);

    if (state === 'broken' || state === 'blocked') {
      notes.push('The start page could not be read.');
    } else if (state === 'redirect' && !final.crawled) {
      notes.push(`The start page redirects to ${final.url}, which is outside this crawl. Crawl that URL instead.`);
    }

    if (sitemap && !limit.timedOut && !report.results.some((result) => result.inSitemap)) {
      notes.push(`No URLs could be read from the sitemap ${sitemap}.`);
    }

    return finish(entry, args, context, limit, notes);
  });
}

export function recheckLinks(args, context) {
  const entry = reports.get(args.reportId);
  if (!entry) {
    throw new Error(`Report ${args.reportId} is not available (only the last ${MAX_REPORTS} are kept). Run the check again.`);
  }

  const stateOf = (url) => {
    const record = entry.records.get(url);
    return record ? resolve(record, entry.records).state : undefined;
  };
  const targets = args.urls
    ? [...new Set(args.urls.map(toUrl))]
    : [...entry.records.values()].filter((record) => isListed(record, entry) && stateOf(record.url) === 'broken').map((record) => record.url);

  if (!targets.length) {
    return buildOutput(entry, [], { fixed: [], notes: ['This report has no broken links to recheck.'] });
  }

  return withLimit({ ...context, ...args }, async (signal, limit) => {
    const before = [...entry.records.values()];
    let checked = 0;
    const fresh = await checkHttpStatus.recheck({ results: before, summary: {} }, targets, {
      ...baseConfig(signal),
      onResult: () => context.onProgress({ checked: ++checked, discovered: Math.max(targets.length, checked) })
    });
    const freshRecords = new Map(fresh.results.map((result) => [result.url, result]));
    const wasBroken = new Set(targets.filter((url) => stateOf(url) === 'broken'));
    const states = new Map(targets.map((url) => [url, resolve(freshRecords.get(url), freshRecords).state]));

    // Update the stored report, but keep the earlier result of anything that wasn't reached.
    const untouched = new Set(before);
    for (const record of fresh.results) {
      if (!untouched.has(record) && record.category !== 'Not checked' && states.get(record.url) !== 'notChecked') {
        entry.records.set(record.url, record);
      }
    }
    targets.forEach((url) => entry.requested.add(url));
    if (!context.signal.aborted) {
      save(entry);
    }

    const fixed = [...wasBroken].filter((url) => ['ok', 'redirect'].includes(states.get(url)));
    const notes = authNotes();
    if ([...states.values()].includes('broken')) {
      notes.push('If you replaced a broken link on its page instead of fixing its target, the old URL stays broken: run check_page on that page.');
    }

    return buildOutput({ ...entry, records: freshRecords }, targets.map((url) => freshRecords.get(url)), {
      fixed,
      includeRedirects: args.includeRedirects,
      incompleteReason: limit.timedOut && [...states.values()].includes('notChecked') ? 'time_limit' : undefined,
      notes
    });
  });
}
