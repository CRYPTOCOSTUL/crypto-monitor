// CheckPage — проверка токена: форма, результат, избранное и история.
import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { isValidChain, isValidAddress } from '../lib/chains.js';
import { useTokenCheck } from '../hooks/useTokenCheck.js';
import { useCheckLists } from '../hooks/useCheckLists.js';
import CheckForm from '../components/CheckForm.jsx';
import ResultCard from '../components/ResultCard.jsx';
import Skeleton from '../components/Skeleton.jsx';
import ErrorState from '../components/ErrorState.jsx';
import HistoryPanel from '../components/HistoryPanel.jsx';
import Disclaimer from '../components/Disclaimer.jsx';

function ResultSection({ chain, address, lists }) {
  const { status, data, error, retry } = useTokenCheck(chain, address);
  const { addHistory } = lists;

  useEffect(() => {
    if (status === 'success') {
      addHistory({ chain: data.chain, address: data.address, level: data.level, score: data.score, checkedAt: data.checkedAt });
    }
  }, [status, data, addHistory]);

  if (status === 'loading' || status === 'idle') return <Skeleton />;
  if (status === 'error') return <ErrorState error={error} onRetry={retry} />;
  return (
    <ResultCard
      data={data}
      isFav={lists.isFav(data.chain, data.address)}
      onToggleFav={() => lists.toggleFav({ chain: data.chain, address: data.address, level: data.level, score: data.score, checkedAt: data.checkedAt })}
    />
  );
}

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
      {validRoute && <ResultSection key={`${chain}:${address}`} chain={chain} address={address} lists={lists} />}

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
