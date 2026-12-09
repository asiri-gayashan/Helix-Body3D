import { useAppStore } from '../store';

/** Messages over the 3D view: placeholder-shapes banner, and the error with a Retry button. */
export function StageNotices() {
  const modelSet = useAppStore((s) => s.modelSet);
  const fatalError = useAppStore((s) => s.fatalError);
  const retry = useAppStore((s) => s.retry);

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
  return null;
}
