import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { M, Q, type Extension } from '../api/queries';
import { Empty, ErrorBox, PageHeader, Spinner, Tabs, errorToast, toast } from '../components/ui';
import { updateAllExtensions } from '../lib/extensionUpdate';
import { resolveUrl } from '../api/client';
import { useImage } from '../lib/useImage';
import { useSettings } from '../lib/settings';

type Tab = 'sources' | 'extensions';

function Icon({ path, alt }: { path: string; alt: string }) {
  const { src } = useImage(path);
  return src ? <img className="icon" src={src} alt={alt} loading="lazy" /> : <div className="icon placeholder" />;
}

export default function BrowsePage() {
  const [tab, setTab] = useState<Tab>('sources');
  const [lang, setLang] = useState('all');
  const [search, setSearch] = useState('');

  return (
    <div className="page narrow">
      <PageHeader title="Browse">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { value: 'sources', label: 'Sources' },
            { value: 'extensions', label: 'Extensions' },
          ]}
        />
        <input className="input search" type="search" placeholder="Filter" value={search} onChange={(e) => setSearch(e.target.value)} />
      </PageHeader>
      {tab === 'sources' ? (
        <SourcesList lang={lang} setLang={setLang} search={search} />
      ) : (
        <ExtensionsList lang={lang} setLang={setLang} search={search} />
      )}
    </div>
  );
}

function LangSelect({ langs, value, onChange }: { langs: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Language">
      <option value="all">All languages</option>
      {langs.map((l) => (
        <option key={l} value={l}>
          {l.toUpperCase()}
        </option>
      ))}
    </select>
  );
}

function SourcesList({ lang, setLang, search }: { lang: string; setLang: (v: string) => void; search: string }) {
  const { showAllLanguages } = useSettings();
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['sources'], queryFn: Q.sources });
  // A source is as current as the extension it comes from.
  // Asks the repository (not the server's stored list), so a new version shows without pressing anything.
  const exts = useQuery({ queryKey: ['extensions', 'fresh'], queryFn: M.fetchExtensions, staleTime: 60 * 60_000, retry: false });
  const extOf = useMemo(() => new Map((exts.data ?? []).map((e) => [e.pkgName, e])), [exts.data]);
  const updateAll = useMutation({ mutationFn: () => updateAllExtensions(qc), onError: errorToast });
  // English only unless the setting says otherwise (the Local source has no language and is always shown).
  const available = useMemo(
    () => (data ?? []).filter((s) => showAllLanguages || s.lang === 'en' || s.lang === 'localsourcelang'),
    [data, showAllLanguages],
  );
  const langs = useMemo(() => [...new Set(available.map((s) => s.lang))].sort(), [available]);
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return available
      .filter((s) => (lang === 'all' || s.lang === lang) && (!q || s.displayName.toLowerCase().includes(q)))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, [available, lang, search]);

  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} retry={() => refetch()} />;

  const behind = available.filter((s) => s.extension && extOf.get(s.extension.pkgName)?.hasUpdate).length;

  return (
    <>
      <div className="row gap">
        {showAllLanguages && <LangSelect langs={langs} value={lang} onChange={setLang} />}
        <span className="muted small">
          {behind ? `${behind} source${behind === 1 ? ' has' : 's have'} an update.` : exts.isFetching ? 'Checking for updates…' : exts.isError ? 'Could not check for updates.' : 'Sources are up to date.'}
        </span>
        <button className={`btn${behind ? ' primary' : ''}`} onClick={() => updateAll.mutate()} disabled={updateAll.isPending}>
          {updateAll.isPending ? 'Updating…' : behind ? 'Update all' : 'Check for updates'}
        </button>
      </div>
      {list.length === 0 ? (
        <Empty title="No sources" hint="Install an extension from the Extensions tab to get sources." />
      ) : (
        <ul className="list">
          {list.map((s) => (
            <li key={s.id} className="list-row">
              <Icon path={s.iconUrl} alt="" />
              <Link className="row-main" to={`/browse/${s.id}`}>
                <div className="row-title">{s.name}</div>
                <div className="muted small">
                  {s.lang.toUpperCase()}
                  {s.extension && extOf.get(s.extension.pkgName) && <> · v{extOf.get(s.extension.pkgName)!.versionName}</>}
                  {s.extension && extOf.get(s.extension.pkgName)?.hasUpdate && <span className="update-tag"> · update available</span>}
                </div>
              </Link>
              <Link className="btn ghost" to={`/browse/${s.id}`}>
                Browse
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ExtensionsList({ lang, setLang, search }: { lang: string; setLang: (v: string) => void; search: string }) {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['extensions'], queryFn: Q.extensions });

  const refreshRepo = useMutation({
    mutationFn: M.fetchExtensions,
    onSuccess: (exts) => {
      qc.setQueryData(['extensions'], exts);
      toast('Extension list refreshed');
    },
    onError: errorToast,
  });

  const act = useMutation({
    mutationFn: ({ pkg, patch }: { pkg: string; patch: { install?: boolean; update?: boolean; uninstall?: boolean } }) =>
      M.updateExtension(pkg, patch),
    // Keep "Working…" until the list has reloaded, then say what happened: the row moves to another section
    // (Installed sits at the top), so without a message it looks as if the button did nothing.
    onSuccess: async (res, { pkg, patch }) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['extensions'] }), qc.invalidateQueries({ queryKey: ['sources'] })]);
      const name = (data ?? []).find((e) => e.pkgName === pkg)?.name.replace(/^Tachiyomi: /, '') ?? 'Extension';
      const ext = res?.updateExtension?.extension;
      if (patch.install && !ext?.isInstalled) toast(`${name} did not install. Check the Suwayomi server log.`);
      else if (patch.install) toast(`${name} installed: listed under Installed, its sources are in Sources.`);
      else if (patch.update) toast(`${name} updated.`);
      else if (patch.uninstall) toast(`${name} uninstalled.`);
    },
    onError: errorToast,
  });

  const updateAll = useMutation({ mutationFn: () => updateAllExtensions(qc), onError: errorToast });

  const langs = useMemo(() => [...new Set((data ?? []).map((e) => e.lang))].sort(), [data]);

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const items = (data ?? []).filter(
      (e) => (lang === 'all' || e.lang === lang) && (!q || e.name.toLowerCase().includes(q)) && !e.isObsolete,
    );
    const by = (f: (e: Extension) => boolean) => items.filter(f).sort((a, b) => a.name.localeCompare(b.name));
    return [
      { title: 'Updates available', items: by((e) => e.isInstalled && e.hasUpdate) },
      { title: 'Installed', items: by((e) => e.isInstalled && !e.hasUpdate) },
      { title: 'Available', items: by((e) => !e.isInstalled) },
    ].filter((g) => g.items.length);
  }, [data, lang, search]);

  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} retry={() => refetch()} />;

  const busyPkg = act.isPending ? act.variables?.pkg : null;

  return (
    <>
      <div className="row gap">
        <LangSelect langs={langs} value={lang} onChange={setLang} />
        <button className="btn" onClick={() => refreshRepo.mutate()} disabled={refreshRepo.isPending}>
          {refreshRepo.isPending ? 'Refreshing…' : 'Refresh from repository'}
        </button>
        <button className="btn primary" onClick={() => updateAll.mutate()} disabled={updateAll.isPending || act.isPending}>
          {updateAll.isPending ? 'Updating…' : 'Update all'}
        </button>
      </div>
      {groups.length === 0 && (
        <Empty title="No extensions found" hint="Add an extension repository in your Suwayomi server settings, then refresh." />
      )}
      {groups.map((g) => (
        <section key={g.title} className="day">
          <h3 className="day-title">
            {g.title} <span className="muted">({g.items.length})</span>
          </h3>
          <ul className="list">
            {g.items.map((e) => (
              <li key={e.pkgName} className="list-row">
                <Icon path={e.iconUrl || resolveUrl('')} alt="" />
                <div className="row-main">
                  <div className="row-title">{e.name.replace(/^Tachiyomi: /, '')}</div>
                  <div className="muted small">
                    {e.lang.toUpperCase()} · v{e.versionName}
                  </div>
                </div>
                {busyPkg === e.pkgName ? (
                  <span className="muted small">Working…</span>
                ) : e.isInstalled ? (
                  <div className="row gap">
                    {e.hasUpdate && (
                      <button className="btn" onClick={() => act.mutate({ pkg: e.pkgName, patch: { update: true } })}>
                        Update
                      </button>
                    )}
                    <button className="btn ghost" onClick={() => act.mutate({ pkg: e.pkgName, patch: { uninstall: true } })}>
                      Uninstall
                    </button>
                  </div>
                ) : (
                  <button className="btn primary" onClick={() => act.mutate({ pkg: e.pkgName, patch: { install: true } })}>
                    Install
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
