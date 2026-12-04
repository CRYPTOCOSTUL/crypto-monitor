// CheckPage — проверка токена: форма, результат, избранное и история.
import { useNavigate, useParams } from 'react-router-dom';
import { isValidChain, isValidAddress } from '../lib/chains.js';
import { useCheckLists } from '../hooks/useCheckLists.js';
import CheckForm from '../components/CheckForm.jsx';
import TokenCheckResult from '../components/TokenCheckResult.jsx';
import CoinInfoButton from '../components/CoinInfoButton.jsx';
import HistoryPanel from '../components/HistoryPanel.jsx';
import Disclaimer from '../components/Disclaimer.jsx';

export default function CheckPage() {
  const { chain, address } = useParams();
  const navigate = useNavigate();
  const lists = useCheckLists();

  const hasRoute = Boolean(chain && address);
  const validRoute = hasRoute && isValidChain(chain) && isValidAddress(chain, address);

  return (
    <>
      <h1>Проверка токена</h1>
      <p className="lead">Вставьте адрес контракта, и через несколько секунд мы подскажем, безопасно ли его покупать.</p>

      <CheckForm
        initialChain={validRoute ? chain : undefined}
        initialAddress={validRoute ? address : undefined}
        onSubmit={(c, a) => navigate(`/check/${c}/${a}`)}
      />

      {hasRoute && !validRoute && (
        <p className="status err" role="alert">Ссылка содержит неверную сеть или адрес. Проверьте её и попробуйте снова.</p>
      )}
      {validRoute && (
        <TokenCheckResult
          key={`${chain}:${address}`}
          chain={chain}
          address={address}
          lists={lists}
          extraActions={<CoinInfoButton chain={chain} address={address} />}
        />
      )}

      <HistoryPanel
        favs={lists.favs}
        history={lists.history}
        onRemoveFav={lists.removeFav}
        onRemoveHistory={lists.removeHistory}
        onClearHistory={lists.clearHistory}
      />
      <Disclaimer />
    </>
  );
}
