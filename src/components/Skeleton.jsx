// Skeleton — заглушка на время загрузки результата.
export default function Skeleton() {
  return (
    <section className="result skeleton-card" aria-busy="true" aria-label="Идёт проверка">
      <div className="sk sk-title" />
      <div className="sk sk-line" />
      <div className="sk sk-line" />
      <div className="sk sk-line short" />
    </section>
  );
}
