import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import NavBar from './components/NavBar.jsx';
import MonitorPage from './pages/MonitorPage.jsx';
import CheckPage from './pages/CheckPage.jsx';
import PortfolioPage from './pages/PortfolioPage.jsx';
import SafetyPage from './pages/SafetyPage.jsx';
import GuidePage from './pages/GuidePage.jsx';
import ComparePage from './pages/ComparePage.jsx';
import WhatIfPage from './pages/WhatIfPage.jsx';
import TopPage from './pages/TopPage.jsx';
import ProPage from './pages/ProPage.jsx';
import CoinPage from './pages/CoinPage.jsx';
import AccountPage from './pages/AccountPage.jsx';
import TradePage from './pages/TradePage.jsx';
import LeadersPage from './pages/LeadersPage.jsx';
import LoginPage from './pages/LoginPage.jsx';

// HashRouter: адреса вида #/check/bsc/0x… работают на GitHub Pages без настройки сервера.
export default function App() {
  return (
    <HashRouter>
      <main>
        <NavBar />
        <Routes>
          <Route path="/" element={<MonitorPage />} />
          <Route path="/coin/:id" element={<CoinPage />} />
          <Route path="/check" element={<CheckPage />} />
          <Route path="/check/:chain/:address" element={<CheckPage />} />
          <Route path="/safety" element={<SafetyPage />} />
          <Route path="/compare" element={<ComparePage />} />
          <Route path="/whatif" element={<WhatIfPage />} />
          <Route path="/top" element={<TopPage />} />
          <Route path="/pro" element={<ProPage />} />
          <Route path="/guide" element={<GuidePage />} />
          <Route path="/portfolio" element={<PortfolioPage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/trade" element={<TradePage />} />
          <Route path="/trade/:sym" element={<TradePage />} />
          <Route path="/leaders" element={<LeadersPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </HashRouter>
  );
}
