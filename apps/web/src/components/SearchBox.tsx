import { useId, useMemo, useState } from 'react';
import type { Structure } from '@helix/content-schema';
import { systemById } from '../content';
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

export function SearchBox() {
  const [query, setQuery] = useState('');
  const listId = useId();
  const viewer = useAppStore((s) => s.viewer);
  const structures = useAppStore((s) => s.structures);
  const available = useAppStore((s) => s.availableSystems);
  const showSystem = useAppStore((s) => s.showSystem);

  const results = useMemo(
    () =>
      search(
        structures.filter((s) => available.includes(s.system)),
        query,
      ),
    [structures, available, query],
  );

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
