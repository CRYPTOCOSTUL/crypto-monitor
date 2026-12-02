(function(){
  var rows=document.getElementById('rows'), statusEl=document.getElementById('status');
  var state={data:[],cur:'usd',q:'',fav:false,sort:'market_cap_rank',dir:1,favs:[]};
  try{state.favs=JSON.parse(localStorage.getItem('cm_favs')||'[]');}catch(e){}
  try{state.cur=localStorage.getItem('cm_cur')||'usd';}catch(e){}
  document.getElementById('cur').value=state.cur;

  function money(v){
    if(v==null) return '—';
    var d=v>=1?2:(v>=0.01?4:6);
    try{return new Intl.NumberFormat('ru-RU',{style:'currency',currency:state.cur.toUpperCase(),minimumFractionDigits:d,maximumFractionDigits:d}).format(v);}catch(e){return v.toFixed(d);}
  }
  function big(v){
    if(v==null) return '—';
    try{return new Intl.NumberFormat('ru-RU',{style:'currency',currency:state.cur.toUpperCase(),notation:'compact',maximumFractionDigits:2}).format(v);}catch(e){return String(v);}
  }
  function spark(p,up){
    if(!p||p.length<2) return '';
    var min=Math.min.apply(null,p), max=Math.max.apply(null,p), r=max-min||1, w=96, h=28;
    var pts=p.map(function(v,i){return (i/(p.length-1)*w).toFixed(1)+','+(h-2-((v-min)/r)*(h-4)).toFixed(1);}).join(' ');
    return '<svg class="spark" viewBox="0 0 '+w+' '+h+'" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="1.5" points="'+pts+'"/></svg>';
  }
  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}

  function render(){
    var q=state.q.trim().toLowerCase();
    var list=state.data.filter(function(c){
      if(state.fav && state.favs.indexOf(c.id)<0) return false;
      return !q || c.name.toLowerCase().indexOf(q)>=0 || c.symbol.toLowerCase().indexOf(q)>=0;
    });
    list.sort(function(a,b){var x=a[state.sort],y=b[state.sort]; if(x==null)return 1; if(y==null)return -1; return (x-y)*state.dir;});
    if(!list.length){rows.innerHTML='<tr><td colspan="6" style="text-align:center;color:var(--mute);padding:28px">'+(state.fav?'Нажмите ★ рядом с монетой, чтобы добавить её в избранное.':'Ничего не найдено.')+'</td></tr>';return;}
    rows.innerHTML=list.map(function(c){
      var ch=c.price_change_percentage_24h_in_currency, cls=ch>=0?'up':'down', on=state.favs.indexOf(c.id)>=0;
      var s=c.sparkline_in_7d&&c.sparkline_in_7d.price, su=s&&s[s.length-1]>=s[0];
      return '<tr><td><button class="star'+(on?' on':'')+'" data-id="'+esc(c.id)+'" aria-label="Избранное: '+esc(c.name)+'" aria-pressed="'+on+'">★</button></td>'+
        '<td><div class="coin"><img src="'+esc(c.image)+'" alt="" loading="lazy" onerror="this.style.visibility=\'hidden\'"><span>'+esc(c.name)+'<span class="sym">'+esc(c.symbol.toUpperCase())+'</span></span></div></td>'+
        '<td>'+money(c.current_price)+'</td>'+
        '<td class="'+cls+'">'+(ch==null?'—':(ch>=0?'+':'−')+Math.abs(ch).toFixed(2)+'%')+'</td>'+
        '<td class="hide-s">'+big(c.market_cap)+'</td>'+
        '<td class="hide-s '+(su?'up':'down')+'">'+spark(s)+'</td></tr>';
    }).join('');
  }

  var loading=false;
  function getJSON(url){
    var timeout=new Promise(function(_,rej){setTimeout(function(){rej(new Error('таймаут 12 с'));},12000);});
    var req=fetch(url).then(function(r){if(!r.ok) throw new Error('HTTP '+r.status); return r.json();});
    return Promise.race([req,timeout]);
  }
  function fromGecko(){
    return getJSON('https://api.coingecko.com/api/v3/coins/markets?vs_currency='+state.cur+'&order=market_cap_desc&per_page=50&page=1&sparkline=true&price_change_percentage=24h').then(function(d){
      if(!Array.isArray(d)||!d.length) throw new Error('empty'); return {src:'CoinGecko',list:d};
    });
  }
  function fromPaprika(){
    var Q=state.cur.toUpperCase();
    return getJSON('https://api.coinpaprika.com/v1/tickers?quotes='+Q).then(function(d){
      var list=d.filter(function(c){return c.rank>0&&c.rank<=50&&c.quotes&&c.quotes[Q];}).sort(function(a,b){return a.rank-b.rank;}).map(function(c){
        var q=c.quotes[Q];
        return {id:c.id,name:c.name,symbol:c.symbol,image:'https://static.coinpaprika.com/coin/'+c.id+'/logo.png',market_cap_rank:c.rank,
          current_price:q.price,price_change_percentage_24h_in_currency:q.percent_change_24h,market_cap:q.market_cap};
      });
      if(!list.length) throw new Error('empty'); return {src:'CoinPaprika',list:list};
    });
  }
  function fromBinance(){
    return getJSON('https://api.binance.com/api/v3/ticker/24hr').then(function(d){
      var list=d.filter(function(t){return /USDT$/.test(t.symbol)&&!/(UP|DOWN|BULL|BEAR)USDT$/.test(t.symbol);})
        .sort(function(a,b){return parseFloat(b.quoteVolume)-parseFloat(a.quoteVolume);}).slice(0,50).map(function(t,i){
          var base=t.symbol.replace(/USDT$/,'');
          return {id:base,name:base,symbol:base,image:'',market_cap_rank:i+1,current_price:parseFloat(t.lastPrice),
            price_change_percentage_24h_in_currency:parseFloat(t.priceChangePercent),market_cap:null};
        });
      if(!list.length) throw new Error('empty'); return {src:'Binance (только USD, без капитализации)',list:list};
    });
  }
  function load(){
    if(loading) return; loading=true;
    var errs=[];
    function step(fn,name){return fn().catch(function(e){errs.push(name+': '+(e&&e.message||e)); return null;});}
    step(fromGecko,'CoinGecko').then(function(r){return r||step(fromPaprika,'CoinPaprika');})
      .then(function(r){return r||step(fromBinance,'Binance');})
      .then(function(r){
        if(!r){
          statusEl.className='status err';
          statusEl.textContent='Не удалось загрузить данные ни из одного источника ('+errs.join('; ')+'). Откройте файл в обычном браузере (Chrome, Safari, Firefox), а не внутри чата, и проверьте интернет. Повтор через минуту.';
          return;
        }
        state.data=r.list; statusEl.className='status';
        statusEl.textContent='Источник: '+r.src+' · обновлено в '+new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'})+' · автообновление раз в минуту';
        render();
      }).then(function(){loading=false;});
  }

  document.getElementById('q').addEventListener('input',function(e){state.q=e.target.value;render();});
  document.getElementById('cur').addEventListener('change',function(e){state.cur=e.target.value;try{localStorage.setItem('cm_cur',state.cur);}catch(x){} load();});
  document.getElementById('tAll').addEventListener('click',function(){state.fav=false;this.classList.add('on');document.getElementById('tFav').classList.remove('on');render();});
  document.getElementById('tFav').addEventListener('click',function(){state.fav=true;this.classList.add('on');document.getElementById('tAll').classList.remove('on');render();});
  document.querySelector('thead').addEventListener('click',function(e){
    var k=e.target.getAttribute('data-k'); if(!k) return;
    if(state.sort===k) state.dir*=-1; else {state.sort=k; state.dir=(k==='market_cap_rank')?1:-1;}
    render();
  });
  rows.addEventListener('click',function(e){
    var id=e.target.getAttribute('data-id'); if(!id) return;
    var i=state.favs.indexOf(id); if(i>=0) state.favs.splice(i,1); else state.favs.push(id);
    try{localStorage.setItem('cm_favs',JSON.stringify(state.favs));}catch(x){}
    render();
  });
  load(); setInterval(load,60000);
})();
