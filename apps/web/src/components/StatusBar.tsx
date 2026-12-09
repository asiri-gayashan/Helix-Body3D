import { useAppStore } from '../store';

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const size = (bytes: number) =>
  bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;

/** Shows the loading numbers the speed budget is judged on (ADR 0003). */
export function StatusBar() {
  const backend = useAppStore((s) => s.backend);
  const previewMs = useAppStore((s) => s.previewMs);
  const interactiveMs = useAppStore((s) => s.interactiveMs);
  const lod0CompleteMs = useAppStore((s) => s.lod0CompleteMs);
  const downloaded = useAppStore((s) => s.downloadedBytes);
  const allDetail = useAppStore((s) => s.allDetailLoaded);
  const error = useAppStore((s) => s.error);

  return (
    <footer className="status" aria-live="polite">
      {error ? (
        <span className="status-error">{error}</span>
      ) : (
        <>
          <span>
            Renderer: {backend === 'webgpu' ? 'WebGPU' : backend === 'webgl2' ? 'WebGL 2' : '…'}
          </span>
          {previewMs !== null && <span>Preview: {seconds(previewMs)}</span>}
          <span>Usable: {interactiveMs !== null ? seconds(interactiveMs) : 'loading…'}</span>
          {lod0CompleteMs !== null && <span>Full view: {seconds(lod0CompleteMs)}</span>}
          <span>Downloaded: {size(downloaded)}</span>
          {allDetail && <span>All detail loaded</span>}
        </>
      )}
    </footer>
  );
}
