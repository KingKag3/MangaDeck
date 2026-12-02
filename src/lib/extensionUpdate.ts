import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { M, type Extension } from '../api/queries';
import { toast } from '../components/ui';
import { getSettings } from './settings';

/**
 * Keeps the server's extensions up to date. Suwayomi only updates an extension when asked, and an outdated one often
 * fails quietly (a search returns nothing, pages do not load) after the site changes. While Mangadeck is open, once a
 * day it asks the repository for the latest list and updates every installed extension that has a newer version.
 */

const LAST_KEY = 'mangadeck.extensionsUpdatedAt';
const DAY_MS = 24 * 3_600_000;
const CHECK_EVERY_MS = 30 * 60_000;

const clean = (name: string) => name.replace(/^Tachiyomi: /, '');

/** Installed extensions with a newer version. Pure, for tests. */
export const outdated = (list: Extension[]) => list.filter((e) => e.isInstalled && e.hasUpdate && !e.isObsolete);

/**
 * Refresh the list from the repository, then update each outdated extension one at a time. A failing one is skipped and
 * named; the others still update.
 */
export async function updateAllExtensions(qc: QueryClient, quiet = false): Promise<{ updated: string[]; failed: string[] }> {
  const list = await M.fetchExtensions();
  const updated: string[] = [];
  const failed: string[] = [];
  for (const e of outdated(list)) {
    try {
      const r = await M.updateExtension(e.pkgName, { update: true });
      if (r?.updateExtension?.extension?.hasUpdate) failed.push(clean(e.name));
      else updated.push(clean(e.name));
    } catch {
      failed.push(clean(e.name));
    }
  }
  try {
    localStorage.setItem(LAST_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
  await Promise.all([qc.invalidateQueries({ queryKey: ['extensions'] }), qc.invalidateQueries({ queryKey: ['sources'] })]);
  if (updated.length) toast(`Updated ${updated.length} extension${updated.length === 1 ? '' : 's'}: ${updated.join(', ')}`);
  if (failed.length) toast(`Could not update: ${failed.join(', ')}. Try again from Browse, Extensions.`);
  if (!quiet && !updated.length && !failed.length) toast('All extensions are up to date.');
  return { updated, failed };
}

function due(): boolean {
  if (!getSettings().autoUpdateExtensions) return false;
  try {
    return Date.now() - Number(localStorage.getItem(LAST_KEY) || 0) >= DAY_MS;
  } catch {
    return false;
  }
}

/** Mounted once in Layout: a daily run while a tab is visible, one tab at a time (Web Lock). */
export function useExtensionUpdates() {
  const qc = useQueryClient();
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== 'visible' || !due()) return;
      const go = async () => {
        if (!due()) return;
        try {
          await updateAllExtensions(qc, true);
        } catch {
          /* server or repository unreachable: try again at the next tick */
        }
      };
      if (navigator.locks) void navigator.locks.request('mangadeck-extupdate', { ifAvailable: true }, (lock) => (lock ? go() : undefined));
      else void go();
    };
    const first = setTimeout(tick, 20_000);
    const t = setInterval(tick, CHECK_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [qc]);
}
