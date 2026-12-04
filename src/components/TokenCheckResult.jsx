// TokenCheckResult — проверка токена и её результат: загрузка, ошибка или карточка.
// Используется на странице проверки и на странице монеты. Удачная проверка попадает в историю.
import { useEffect } from 'react';
import { useTokenCheck } from '../hooks/useTokenCheck.js';
import ResultCard from './ResultCard.jsx';
import Skeleton from './Skeleton.jsx';
import ErrorState from './ErrorState.jsx';

export default function TokenCheckResult({ chain, address, lists, extraActions = null }) {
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
      extraActions={extraActions}
    />
  );
}
