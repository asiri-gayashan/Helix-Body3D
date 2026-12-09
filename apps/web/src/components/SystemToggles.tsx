import { systems } from '../content';
import { useAppStore } from '../store';

export function SystemToggles() {
  const available = useAppStore((s) => s.availableSystems);
  const visible = useAppStore((s) => s.visibleSystems);
  const toggleSystem = useAppStore((s) => s.toggleSystem);

  return (
    <section>
      <h2 className="panel-title">Body systems</h2>
      {available.length === 0 ? (
        <p className="muted">Loading…</p>
      ) : (
        <ul className="toggle-list">
          {systems.map((system) => {
            const has = available.includes(system.id);
            return (
              <li key={system.id}>
                <label className={has ? 'toggle' : 'toggle toggle-off'}>
                  <input
                    type="checkbox"
                    checked={has && visible.includes(system.id)}
                    disabled={!has}
                    onChange={() => toggleSystem(system.id)}
                  />
                  <span
                    className="swatch"
                    style={{ background: system.color }}
                    aria-hidden="true"
                  />
                  {system.name}
                  {!has && <span className="toggle-note"> (no parts in this model)</span>}
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
