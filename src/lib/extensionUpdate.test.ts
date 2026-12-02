import { describe, expect, it } from 'vitest';
import type { Extension } from '../api/queries';
import { outdated } from './extensionUpdate';

const ext = (pkgName: string, o: Partial<Extension>) => ({ pkgName, name: pkgName, lang: 'en', versionName: '1', iconUrl: '', isInstalled: true, isObsolete: false, hasUpdate: false, ...o }) as Extension;

describe('outdated', () => {
  it('lists only installed extensions that have a newer version and are still in the repository', () => {
    const list = [
      ext('a', { hasUpdate: true }),
      ext('b', {}),
      ext('c', { hasUpdate: true, isInstalled: false }),
      ext('d', { hasUpdate: true, isObsolete: true }),
    ];
    expect(outdated(list).map((e) => e.pkgName)).toEqual(['a']);
  });
});
