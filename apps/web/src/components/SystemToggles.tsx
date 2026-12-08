import { systemById } from '../content';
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
          {available.map((id) => {
            const system = systemById.get(id);
            return (
              <li key={id}>
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={visible.includes(id)}
                    onChange={() => toggleSystem(id)}
                  />
                  <span
                    className="swatch"
                    style={{ background: system?.color }}
                    aria-hidden="true"
                  />
                  {system?.name ?? id}
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
