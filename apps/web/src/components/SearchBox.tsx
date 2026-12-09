import { useEffect, useId, useMemo, useState } from 'react';
import type { Structure } from '@helix/content-schema';
import { loadAliases, systemById, type AliasValue } from '../content';
import { useAppStore } from '../store';

const MAX_RESULTS = 10;

/** Names that start with the query come first, then names that contain it. */
function search(structures: readonly Structure[], query: string): Structure[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const starts: Structure[] = [];
  const contains: Structure[] = [];
  for (const s of structures) {
    const en = s.names.en.toLowerCase();
    const la = s.names.la?.toLowerCase() ?? '';
    if (en.startsWith(q) || la.startsWith(q)) starts.push(s);
    else if (en.includes(q) || la.includes(q)) contains.push(s);
    if (starts.length >= MAX_RESULTS) break;
  }
  return [...starts, ...contains].slice(0, MAX_RESULTS);
}

/**
 * Structures reached through an alias: a merged structure's old ID (typed as `FMA:14812`), or an
 * old name when the pipeline supplies one. Matches are added after the direct ones.
 */
function searchAliases(
  aliases: Record<string, AliasValue>,
  byId: ReadonlyMap<string, Structure>,
  query: string,
): Structure[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const found: Structure[] = [];
  for (const [aliasId, value] of Object.entries(aliases)) {
    const target = typeof value === 'string' ? value : value.id;
    const names = typeof value === 'string' ? [] : (value.names ?? []);
    const hit =
      aliasId.toLowerCase().startsWith(q) || names.some((n) => n.toLowerCase().includes(q));
    const structure = hit ? byId.get(target) : undefined;
    if (structure) found.push(structure);
  }
  return found;
}

export function SearchBox() {
  const [query, setQuery] = useState('');
  const listId = useId();
  const viewer = useAppStore((s) => s.viewer);
  const structures = useAppStore((s) => s.structures);
  const available = useAppStore((s) => s.availableSystems);
  const showSystem = useAppStore((s) => s.showSystem);
  const structureById = useAppStore((s) => s.structureById);
  const modelSet = useAppStore((s) => s.modelSet);
  const [aliases, setAliases] = useState<Record<string, AliasValue>>({});

  // The alias list is a separate download, fetched the first time someone types in the box.
  const searching = query.trim().length >= 2;
  useEffect(() => {
    if (!searching || !modelSet) return;
    let current = true;
    loadAliases(modelSet)
      .then((loaded) => current && setAliases(loaded))
      .catch(() => undefined); // aliases are a bonus: direct name search still works
    return () => {
      current = false;
    };
  }, [searching, modelSet]);

  const results = useMemo(() => {
    const direct = search(
      structures.filter((s) => available.includes(s.system)),
      query,
    );
    const via = searchAliases(aliases, structureById, query).filter(
      (s) => available.includes(s.system) && !direct.includes(s),
    );
    return [...direct, ...via].slice(0, MAX_RESULTS);
  }, [structures, available, query, aliases, structureById]);

  const choose = (structure: Structure) => {
    showSystem(structure.system);
    viewer?.select(structure.id);
    viewer?.focus(structure.id);
    setQuery('');
  };

  return (
    <div className="search" role="search">
      <input
        type="search"
        placeholder="Search structures (English or Latin)"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Search structures"
        aria-controls={listId}
        aria-expanded={results.length > 0}
      />
      {results.length > 0 && (
        <ul id={listId} className="search-results">
          {results.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => choose(s)}>
                <span className="result-name">{s.names.en}</span>
                {s.names.la && <em lang="la">{s.names.la}</em>}
                <span className="result-system">{systemById.get(s.system)?.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
