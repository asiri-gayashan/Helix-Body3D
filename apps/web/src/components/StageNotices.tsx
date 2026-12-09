import { useState } from 'react';
import { FEMALE_MISSING } from '../content';
import { useAppStore } from '../store';

/** Messages over the 3D view: placeholder-shapes banner, and the error with a Retry button. */
export function StageNotices() {
  const modelSet = useAppStore((s) => s.modelSet);
  const fatalError = useAppStore((s) => s.fatalError);
  const retry = useAppStore((s) => s.retry);
  const [open, setOpen] = useState(false);

  if (fatalError) {
    return (
      <div className="stage-notice stage-notice-error" role="alert">
        <p>The 3D model could not be loaded. {fatalError}</p>
        <button type="button" onClick={retry}>
          Retry
        </button>
      </div>
    );
  }
  if (modelSet === 'demo') {
    return (
      <p className="stage-notice" role="status">
        Showing placeholder shapes, not real anatomy
      </p>
    );
  }
  if (modelSet === 'hra-female') {
    return (
      <div className="stage-notice stage-notice-incomplete" role="status">
        <p>
          <strong>Incomplete model.</strong> This female body is missing many parts.{' '}
          <button
            type="button"
            className="notice-link"
            aria-expanded={open}
            aria-controls="missing-parts"
            onClick={() => setOpen((o) => !o)}
          >
            What&apos;s missing
          </button>
        </p>
        {open && (
          <ul id="missing-parts">
            {FEMALE_MISSING.map((part) => (
              <li key={part}>{part}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  return null;
}
