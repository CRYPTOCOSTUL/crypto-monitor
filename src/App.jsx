import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import NavBar from './components/NavBar.jsx';
import MonitorPage from './pages/MonitorPage.jsx';
import CheckPage from './pages/CheckPage.jsx';
import PortfolioPage from './pages/PortfolioPage.jsx';
import SafetyPage from './pages/SafetyPage.jsx';
import GuidePage from './pages/GuidePage.jsx';

// HashRouter: адреса вида #/check/bsc/0x… работают на GitHub Pages без настройки сервера.
export default function App() {
  return (
    <HashRouter>
      <main>
        <NavBar />
        <Routes>
          <Route path="/" element={<MonitorPage />} />
          <Route path="/check" element={<CheckPage />} />
          <Route path="/check/:chain/:address" element={<CheckPage />} />
          <Route path="/safety" element={<SafetyPage />} />
          <Route path="/guide" element={<GuidePage />} />
          <Route path="/portfolio" element={<PortfolioPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </HashRouter>
  );
}
