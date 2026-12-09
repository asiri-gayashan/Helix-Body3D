import { regionName, systemById } from '../content';
import { useAppStore } from '../store';
import { useCoarsePointer } from '../useViewLayout';

const CC_BY_4_URL = 'https://creativecommons.org/licenses/by/4.0/';
/** Matches "CC BY 4.0" and "CC Attribution 4.0 International". */
const CC_BY_4 = /CC\s*(BY|Attribution)\s*4\.0/i;

export function InfoPanel() {
  const selectedId = useAppStore((s) => s.selectedId);
  const viewer = useAppStore((s) => s.viewer);
  const dataSources = useAppStore((s) => s.dataSources);
  const structureById = useAppStore((s) => s.structureById);
  const structuresStatus = useAppStore((s) => s.structuresStatus);
  const reloadNames = useAppStore((s) => s.reloadNames);
  const coarse = useCoarsePointer();
  const structure = selectedId ? structureById.get(selectedId) : undefined;

  return (
    <section className="info">
      {selectedId && !structure ? (
        <>
          <p className="muted">
            {structuresStatus === 'loading' ? 'Loading names…' : 'No name available'}
          </p>
          {structuresStatus !== 'loading' && (
            <div className="actions">
              {structuresStatus === 'failed' && (
                <button type="button" onClick={reloadNames}>
                  Reload names
                </button>
              )}
              <button type="button" className="link" onClick={() => viewer?.select(null)}>
                Close
              </button>
            </div>
          )}
        </>
      ) : !structure ? (
        <>
          <h2 className="panel-title">Explore</h2>
          <p className="muted">Tap any part of the model to see its name and details.</p>
          <p className="muted">
            {coarse
              ? 'Drag to rotate. Pinch to zoom. Drag with two fingers to move.'
              : 'Drag to rotate. Scroll to zoom. Right-drag to move. Click the model, then press ? for keyboard shortcuts.'}
          </p>
        </>
      ) : (
        <>
          <h2 className="structure-name">{structure.names.en}</h2>
          {structure.names.la && (
            <p className="latin" lang="la">
              {structure.names.la}
            </p>
          )}
          <p className="meta">
            <span
              className="swatch"
              style={{ background: systemById.get(structure.system)?.color }}
              aria-hidden="true"
            />
            {systemById.get(structure.system)?.name} · {regionName(structure.region)}
          </p>
          {structure.review.status === 'draft' && (
            <p className="badge-draft">Draft: not yet checked by an anatomy expert</p>
          )}
          {structure.description ? (
            <p>{structure.description}</p>
          ) : (
            <p className="muted">No description yet.</p>
          )}
          <div className="actions">
            <button type="button" onClick={() => viewer?.focus(structure.id)}>
              Focus
            </button>
            <button type="button" onClick={() => viewer?.isolate(structure.id)}>
              Isolate
            </button>
            <button type="button" onClick={() => viewer?.fadeOthers(structure.id)}>
              Fade others
            </button>
            <button type="button" onClick={() => viewer?.hide(structure.id)}>
              Hide
            </button>
            <button type="button" onClick={() => viewer?.showAll()}>
              Show all
            </button>
            <button type="button" className="link" onClick={() => viewer?.select(null)}>
              Close
            </button>
          </div>
        </>
      )}
      {dataSources.length > 0 && (
        <p className="credits">
          3D data:{' '}
          {dataSources.map((source, index) => (
            <span key={source}>
              {index > 0 && '; '}
              {source}
              {CC_BY_4.test(source) && (
                <>
                  {' '}
                  (
                  <a href={CC_BY_4_URL} target="_blank" rel="noopener noreferrer">
                    Licence
                  </a>
                  )
                </>
              )}
            </span>
          ))}
        </p>
      )}
    </section>
  );
}
