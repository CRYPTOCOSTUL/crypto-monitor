// ErrorState — сообщение об ошибке проверки с кнопкой «Повторить».
const TITLES = {
  rate_limited: 'Слишком много запросов',
  unreachable: 'Сервис недоступен',
  bad_request: 'Проверьте адрес',
  server: 'Что-то пошло не так',
};

export default function ErrorState({ error, onRetry }) {
  const kind = error && error.kind;
  return (
    <section className="result risk-unknown" role="alert">
      <div className="verdict">{TITLES[kind] || TITLES.server}</div>
      <p className="meta">{error && error.message}</p>
      {kind !== 'bad_request' && (
        <div className="actions"><button onClick={onRetry}>Повторить</button></div>
      )}
    </section>
  );
}
