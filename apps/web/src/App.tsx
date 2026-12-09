import { BodySwitch } from './components/BodySwitch';
import { InfoPanel } from './components/InfoPanel';
import { SearchBox } from './components/SearchBox';
import { StatusBar } from './components/StatusBar';
import { SystemToggles } from './components/SystemToggles';
import { ViewStage } from './components/ViewStage';

export function App() {
  return (
    <div className="app">
      <header className="app-header">
        <h1 className="brand">
          Helix <span>Body3D</span>
        </h1>
        <SearchBox />
        <BodySwitch />
      </header>
      <aside className="panel panel-left" aria-label="Body systems">
        <SystemToggles />
      </aside>
      <main className="stage">
        <ViewStage />
      </main>
      <aside className="panel panel-right" aria-label="Selected structure">
        <InfoPanel />
      </aside>
      <StatusBar />
    </div>
  );
}
