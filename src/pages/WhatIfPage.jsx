// WhatIfPage — «Что если вложить» для любого адреса токена. В меню раздела больше нет: расчёт живёт
// на странице монеты, а этот адрес (#/whatif) оставлен для старых ссылок и токенов, которых нет в CoinGecko.
import WhatIfCalc from '../components/WhatIfCalc.jsx';
import Disclaimer from '../components/Disclaimer.jsx';

export default function WhatIfPage() {
  return (
    <>
      <h1>Что если вложить</h1>
      <p className="lead">Посчитаем, сколько вы реально получите и вернёте, если вложить сумму в токен: с налогами и влиянием на цену.</p>
      <WhatIfCalc />
      <Disclaimer />
    </>
  );
}
