const channels=[
  {name:'Meli',aliases:['Mercado Livre'],short:'ML',color:'#ffe600',ink:'#222',domain:'mercadolivre.com.br'},{name:'Shopee',short:'S',color:'#ee4d2d',domain:'shopee.com.br'},{name:'Amazon',short:'a',color:'#232f3e',domain:'amazon.com.br'},{name:'MagaLu',aliases:['Magazine Luiza'],short:'M',color:'#0086ff',domain:'magazineluiza.com.br'},{name:'Site',aliases:['Site Oficial'],short:'●',color:'#ff5a00',domain:'oficialwebshop.com.br'},{name:'TikTok',aliases:['TikTok Shop'],short:'♪',color:'#111',domain:'tiktok.com'},{name:'AliExpress',short:'AE',color:'#e62e04',domain:'aliexpress.com'},{name:'Via',aliases:['Casas Bahia'],short:'CB',color:'#1434a4',domain:'casasbahia.com.br'},{name:'WebContinental',short:'WC',color:'#0b3d78',domain:'webcontinental.com.br'},{name:'Madeira',short:'MM',color:'#ff6433',domain:'madeiramadeira.com.br'},{name:'Carrefour',short:'C',color:'#fff',ink:'#173d7a',domain:'carrefour.com.br'},{name:'Kabum',short:'K',color:'#ff6500',domain:'kabum.com.br'},{name:'Leroy',short:'LM',color:'#67a42f',domain:'leroymerlin.com.br'},{name:'Martins',short:'M',color:'#d71920',domain:'martinsatacado.com.br'}
];
const hours=['00h','02h','04h','06h','08h','10h','12h','14h','16h','18h','20h','22h'];
let data=[];
let activeChannel='all';
let selectedChartHour=null;
let liveMetrics={totalOrders:0,ticket:0};
let baseLiveMetrics={};
let snapshotHistory=[],isUpdating=false;
let currentChannels={};
let previousChannels={};
let comparisons={},dailyTarget=0,selectedDate='',todayDate='';
let dailyGoalReached={};
let goalRevealState=null,revealingGoal=false;
let activeReport='executive',executiveReport=null,financialReport=null;
let analyticData=[];
let management=[],streamingStatus={},operational={};
let perspectiveViews=[],previousDaySeries=[],activeScope='Consolidado';
let chartBaseline=null;
const pageState={rank:0,analytic:0};
let rankingPage=0,lastRanking=[],lastRankingTotal=0;
const money=v=>'R$ '+new Intl.NumberFormat('pt-BR',{notation:v>=1e6?'compact':'standard',maximumFractionDigits:v>=1e6?2:0}).format(v);
const fullMoney=v=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0}).format(v);
const iconFor=name=>channels.find(c=>[c.name,...(c.aliases||[])].some(a=>name.toLowerCase().includes(a.toLowerCase())))||{name,short:name.slice(0,2).toUpperCase(),color:'#444'};
const iconHtml=c=>c.domain?`<img src="https://www.google.com/s2/favicons?domain=${c.domain}&sz=64" alt="Logo ${c.name}" referrerpolicy="no-referrer">`:c.short;
function totals(){return data.map(d=>({...d,total:Number(currentChannels[d.channel]||0)})).filter(d=>d.total>0).sort((a,b)=>b.total-a.total)}
function renderEmpty(){selectedChartHour=null;const detail=document.querySelector('#hourDetails');if(detail?.open)detail.close();const zero=money(0);document.querySelector('#totalGMV').textContent=zero;document.querySelector('#hourGMV').textContent=zero;document.querySelector('#currentHour').textContent='—';renderTotalDayComparison(0);document.querySelector('#hourDelta').textContent='Sem snapshot registrado';document.querySelector('#leaderName').textContent='Aguardando vendas';document.querySelector('#leaderShare').textContent='0% do GMV';document.querySelector('#leaderIcon').innerHTML='—';document.querySelector('#leaderProgress').style.width='0';document.querySelector('#targetValue').style.color='';document.querySelector('#targetGap').style.color='';document.querySelector('#targetValue').textContent='0.0%';document.querySelector('#targetProgress').style.width='0';document.querySelector('#targetGap').textContent='Aguardando primeira carga do dia';['ordersKpi','activeKpi'].forEach(id=>document.querySelector('#'+id).textContent='0');document.querySelector('#hourOrdersKpi').textContent='0';document.querySelector('#hourProgress').style.width='0';document.querySelector('#ticketKpi').textContent=zero;document.querySelector('#activeLabel').textContent='Nenhum canal carregado';document.querySelector('#top3Kpi').textContent='0.0%';document.querySelector('#paceKpi').textContent='Aguardando';document.querySelector('#paceLabel').textContent='Sem histórico horário';document.querySelector('#rankingPage').textContent='0 CANAIS ATIVOS';document.querySelector('#ranking').innerHTML='<div class="empty-state">A primeira carga de hoje ainda não foi disponibilizada.</div>';document.querySelector('#tickerTrack').innerHTML='<span>AGUARDANDO PRIMEIRA CARGA DO DIA</span>';document.querySelector('#insightText').textContent='O painel começará a registrar o histórico a partir da primeira atualização com dados.';document.querySelector('#chartTitle').textContent='GMV HORA A HORA';document.querySelector('#chartLegend').innerHTML='<i class="orange"></i> Aguardando primeiro snapshot';document.querySelector('#axis').innerHTML=[0,0,0,0,0].map(money).map(v=>`<span>${v}</span>`).join('');document.querySelector('#hourlyChart').innerHTML=Array.from({length:chartHourLimit()+1},(_,i)=>String(i).padStart(2,'0')+'h').map(h=>`<div class="bar-group"><div class="bar" style="height:2px"></div><label>${h}</label></div>`).join('');document.querySelector('#peakLabel').textContent='Nenhuma venda carregada';document.querySelector('#sparkline').innerHTML='';lastRanking=[];lastRankingTotal=0;pageRows([],'rank')}
function render(){
  renderFinancialDifference();
  if(!data.length||!totals().length)return renderEmpty();
  const ranked=totals(),total=Number(liveMetrics.totalGmv||ranked.reduce((s,d)=>s+d.total,0)),activeHour=Number.isFinite(Number(liveMetrics.activeHour))?Number(liveMetrics.activeHour):Math.max(0,new Date().getHours());
  const confirmed=snapshotHistory.filter(x=>!x.isBaseline),hourTotal=Number(liveMetrics.hourGmv||0),previousAccum=Math.max(0,total-hourTotal),delta=previousAccum>1?(hourTotal/previousAccum)*100:0,hasComparison=confirmed.length>0&&previousAccum>1;
  document.querySelector('#totalGMV').textContent=money(total);document.querySelector('#hourGMV').textContent=money(hourTotal);document.querySelector('#currentHour').textContent=`${String(activeHour).padStart(2,'0')}h`;
  const reconciled=Boolean(liveMetrics.hourIsReconciled),previousHour=Number(liveMetrics.previousHourGmv||0),hourChange=previousHour?(hourTotal/previousHour-1)*100:null;document.querySelector('#hourDelta').textContent=reconciled?`Carga reconciliada até ${String(activeHour).padStart(2,'0')}h`:hourChange===null?'Hora em andamento':`${hourChange>=0?'▲':'▼'} ${Math.abs(hourChange).toFixed(1)}% vs. hora anterior`;document.querySelector('#hourDelta').style.color=reconciled?'#ffb020':hourChange===null?'var(--muted)':hourChange>=0?'var(--green)':'#ff6262';
  renderTotalDayComparison(total);
  document.querySelector('#hourProgress').style.width=Math.min(100,hourTotal/300000*100)+'%';
  const leader=ranked[0],li=iconFor(leader.channel);document.querySelector('#leaderName').textContent=leader.channel;document.querySelector('#leaderShare').textContent=`${(leader.total/total*100).toFixed(1)}% do GMV`;
  Object.assign(document.querySelector('#leaderIcon').style,{background:li.color,color:li.ink||'#fff'});document.querySelector('#leaderIcon').innerHTML=iconHtml(li);document.querySelector('#leaderProgress').style.width=(leader.total/total*100)+'%';
  const target=dailyTarget,pct=target?total/target*100:0,achieved=Boolean(target&&total>=target),reachedAt=dailyGoalReached[activeScope];
  const reachedTime=reachedAt&&Number.isFinite(new Date(reachedAt).getTime())?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(reachedAt)):'';
  document.querySelector('#targetLabel').textContent=target?money(target):'SEM META';
  document.querySelector('#targetValue').textContent=target?pct.toFixed(1)+'%':'—';
  document.querySelector('#targetValue').style.color=achieved?'var(--green)':'';
  document.querySelector('#targetProgress').style.width=Math.min(100,pct)+'%';
  document.querySelector('#targetGap').style.color=achieved?'var(--green)':'';
  document.querySelector('#targetGap').textContent=!target?'Meta não cadastrada para a data':achieved?`Meta batida${reachedTime?' às '+reachedTime:''} • Valor acima da meta: ${fullMoney(total-target)}`:`Faltam ${money(target-total)} para a meta`;
  const top3=ranked.slice(0,3).reduce((s,d)=>s+d.total,0);document.querySelector('#ordersKpi').textContent=new Intl.NumberFormat('pt-BR').format(liveMetrics.totalOrders||0);document.querySelector('#hourOrdersKpi').textContent=new Intl.NumberFormat('pt-BR').format(liveMetrics.hourOrders||0);document.querySelector('#ticketKpi').textContent=money(liveMetrics.ticket||0);document.querySelector('#activeKpi').textContent=ranked.filter(d=>d.total>0).length;document.querySelector('#activeLabel').textContent=`${ranked.filter(d=>d.total>0).length} canais com venda`;document.querySelector('#top3Kpi').textContent=(total?top3/total*100:0).toFixed(1)+'%';setComparison('dod',comparisons.dod,comparisons.previousDayGmv);setComparison('mom',comparisons.mom,comparisons.previousMonthGmv);document.querySelector('#paceKpi').textContent=reconciled?'Reconciliado':!hasComparison?'Monitorando':delta>5?'Acelerando':'Estável';document.querySelector('#paceKpi').style.color=reconciled?'#ffb020':delta>5?'var(--green)':'#fff';document.querySelector('#paceLabel').textContent=reconciled?'Janela histórica recuperada':hasComparison?`${delta>=0?'+':''}${delta.toFixed(1)}% na hora atual`:'Aguardando evolução da hora';document.querySelector('#insightText').textContent=`${leader.channel} lidera com ${(leader.total/total*100).toFixed(1)}% do GMV; Top 3 concentram ${(top3/total*100).toFixed(1)}% das vendas.`;
  lastRanking=ranked;lastRankingTotal=total;rankingPage=Math.min(rankingPage,Math.max(0,Math.ceil(ranked.length/8)-1));renderRanking(ranked,total);renderTicker(ranked);renderChart();renderSpark();
}
function setComparison(prefix,value,base){const kpi=document.querySelector('#'+prefix+'Kpi'),label=document.querySelector('#'+prefix+'Label');if(!kpi||!label)return;kpi.className='';if(value===null||value===undefined){kpi.textContent='—';label.textContent='Sem histórico comparável';return}kpi.textContent=`${value>=0?'▲':'▼'} ${Math.abs(value).toFixed(1)}%`;kpi.classList.add(value>=0?'positive':'negative');label.textContent=`Base ${money(base||0)}`}
function renderRanking(ranked,total){const max=ranked[0]?.total||1,container=document.querySelector('#ranking');document.querySelector('#rankingPage').textContent=`${ranked.length} CANAIS ATIVOS`;container.className='ranking '+(ranked.length>10?'dense':'');const page=pageRows(ranked,'rank');container.innerHTML=page.rows.map((d,index)=>{const i=page.start+index;const c=iconFor(d.channel),previous=Number(previousChannels[d.channel]||0),change=previous?(d.total/previous-1)*100:d.total>0?100:0,medal=i===0?'🥇':i===1?'🥈':i===2?'🥉':String(i+1).padStart(2,'0');return `<div class="rank-row ${i<3?'podium rank-'+(i+1):''}"><div class="place">${medal}</div><div class="channel-icon" style="background:${c.color};color:${c.ink||'#fff'}">${iconHtml(c)}</div><div class="channel-name"><strong>${d.channel}</strong><small>${(d.total/total*100).toFixed(1)}% participação</small></div><div class="rank-bar"><i style="width:${d.total/max*100}%"></i></div><div class="gmv"><strong>${money(d.total)}</strong><small style="color:${change>=0?'var(--green)':'#ff6262'}">${change>=0?'▲':'▼'} ${Math.abs(change).toFixed(1)}%</small></div></div>`}).join('')}
function renderTicker(ranked){const content=ranked.map((d,i)=>`<span><b>#${i+1}</b> ${d.channel} <strong>${money(d.total)}</strong></span>`).join('<i>◆</i>');document.querySelector('#tickerTrack').innerHTML=content+content}
function renderChart(){
  document.querySelector('#chartTitle').textContent='GMV INCREMENTAL POR HORA';
  if(perspectiveViews.find(view=>view.scope===activeScope)?.hourlyUnavailable){document.querySelector('#axis').innerHTML='';document.querySelector('#hourlyChart').innerHTML='<div class="empty-state">O histórico legado contém a evolução consolidada. Selecione Consolidado para consultar as capturas do dia.</div>';document.querySelector('#peakLabel').textContent='Histórico por operação indisponível';document.querySelector('#chartLegend').textContent='Acumulados por operação preservados';return}
  document.querySelector('#chartLegend').innerHTML=isUpdating?'<i class="orange"></i> Consolidando novos pedidos por hora':'<i class="orange"></i> Cada barra contém somente as vendas da respectiva hora';
  if(!data.length){document.querySelector('#axis').innerHTML=[0,0,0,0,0].map(money).map(v=>`<span>${v}</span>`).join('');document.querySelector('#hourlyChart').innerHTML='';document.querySelector('#peakLabel').textContent='Nenhuma venda registrada';return}
  const currentHour=chartHourLimit();
  const rows=activeChannel==='all'?data:data.filter(d=>d.channel===activeChannel);
  const points=hours.slice(0,currentHour+1).map((label,hourIndex)=>({
    label,
    hourIndex,
    value:rows.reduce((sum,row)=>sum+Math.max(0,Number(row.hours[hourIndex]?.value||0)),0)
  }));
  const rawMax=Math.max(...points.map(p=>p.value),1),target=rawMax*1.18,magnitude=10**Math.floor(Math.log10(target)),normalized=target/magnitude;
  const scale=[1,2,2.5,5,10].find(step=>normalized<=step)*magnitude;
  document.querySelector('#axis').innerHTML=[scale,scale*.75,scale*.5,scale*.25,0].map(money).map(v=>`<span>${v}</span>`).join('');
  document.querySelector('#hourlyChart').innerHTML=points.map(p=>`<div class="bar-group ${p.hourIndex===currentHour?'latest':''}" title="${p.label}: ${fullMoney(p.value)}" data-hour-index="${p.hourIndex}" role="button" tabindex="0" aria-pressed="false" aria-label="Consultar ${p.label}, ${fullMoney(p.value)}"><div class="bar" style="height:${Math.max(p.value?2:0,p.value/scale*100)}%" data-value="${fullMoney(p.value)}" role="img" aria-label="${p.label}, ${fullMoney(p.value)}"></div><label>${p.label}</label></div>`).join('');
  if(selectedChartHour!==null)showHourValue(selectedChartHour);
  const peak=points.reduce((best,p)=>!best||p.value>best.value?p:best,null);document.querySelector('#peakLabel').textContent=peak?.value?`Pico horário: ${peak.label} • ${money(peak.value)}`:'Nenhuma venda registrada';
}
function renderSpark(){const currentHour=selectedDate===todayDate?Number(new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hour12:false}).format(new Date())):23;let vals=hours.slice(0,currentHour+1).map((_,i)=>data.reduce((s,d)=>s+(d.hours[i]?.value||0),0)),max=Math.max(...vals),min=Math.min(...vals),den=Math.max(vals.length-1,1),pts=vals.map((v,i)=>`${i/den*116},${36-(v-min)/(max-min||1)*32}`).join(' ');document.querySelector('#sparkline').innerHTML=`<svg viewBox="0 0 118 38"><polyline points="${pts}" fill="none" stroke="#ff6410" stroke-width="2"/><polyline points="0,38 ${pts} 118,38" fill="#ff5a0015" stroke="none"/></svg>`}
function stamp(){document.querySelector('#lastUpdate').textContent=new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date())}
function toast(t){const e=document.querySelector('#toast');e.textContent=t;e.classList.add('show');setTimeout(()=>e.classList.remove('show'),2600)}
function renderManagement(){const row=name=>management.find(x=>x.grupo===name)||{gmv:0,pedidos:0,ticket:0},bind=(prefix,name)=>{const item=row(name);document.querySelector('#'+prefix+'Gmv').textContent=money(item.gmv);document.querySelector('#'+prefix+'Orders').textContent=new Intl.NumberFormat('pt-BR').format(item.pedidos);document.querySelector('#'+prefix+'Ticket').textContent=money(item.ticket)};bind('official','Oficial');bind('prioriza','Prioriza');bind('consolidated','Consolidado');document.querySelector('#officialCoreGmv').textContent=money(row('Oficial Core').gmv);document.querySelector('#fullOfficialGmv').textContent=money(row('Full Oficial').gmv);const health=document.querySelector('.stream-health'),label=health.querySelector('span');label.textContent=streamingStatus.kafka?'KAFKA + REDIS ATIVOS':streamingStatus.redis?'REDIS + API INCREMENTAL':'API INCREMENTAL';health.classList.toggle('fallback',!streamingStatus.kafka)}
function renderOperational(){const alert=document.querySelector('#smartAlert'),alerts=operational.alerts||[];alert.hidden=!alerts.length;alert.textContent=alerts.length?'⚠ '+alerts.map(item=>item.message).join('  •  '):''}
function applyScope(scope='Consolidado'){const view=perspectiveViews.find(item=>item.scope===scope);if(!view)return;if(activeScope!==scope){selectedChartHour=null;const detail=document.querySelector('#hourDetails');if(detail?.open)detail.close();}activeScope=scope;document.querySelector('#scopeTitle').textContent=scope.toUpperCase();document.querySelectorAll('.scope-button').forEach(button=>{button.classList.toggle('active',button.dataset.scope===scope);button.setAttribute('aria-pressed',String(button.dataset.scope===scope))});data=view.series||[];previousDaySeries=view.previousDaySeries||[];currentChannels=view.currentChannels||{};previousChannels=view.previousChannels||{};const managementName=scope==='Full'?'Full Oficial':scope,summary=management.find(item=>item.grupo===managementName)||{gmv:0,pedidos:0,ticket:0},activeHour=Number(baseLiveMetrics.activeHour||0),hourGmv=view.hourlyUnavailable?0:data.reduce((sum,row)=>sum+Number(row.hours[activeHour]?.value||0),0),firstScopeLoad=!Object.values(previousChannels).some(Number);liveMetrics={...baseLiveMetrics,totalGmv:summary.gmv,totalOrders:summary.pedidos,ticket:summary.ticket,hourGmv,hourOrders:firstScopeLoad?summary.pedidos:baseLiveMetrics.hourOrders,hourIsReconciled:Boolean(baseLiveMetrics.hourIsReconciled||firstScopeLoad)};document.querySelector('#channelFilter').innerHTML='<option value="all">Todos os canais</option>'+data.map(d=>`<option>${d.channel}</option>`).join('');activeChannel='all';render()}
function renderAnalytics(){const q=document.querySelector('#analyticSearch').value.trim().toLowerCase(),company=document.querySelector('#analyticCompany').value,canal=document.querySelector('#analyticChannel').value,filtered=analyticData.filter(x=>(company==='all'||x.empresa===company)&&(canal==='all'||x.canal===canal)&&(!q||[x.pedido,x.empresa,x.canal,x.modalidade,x.marcadores,x.ecommerce,x.situacao].some(v=>String(v).toLowerCase().includes(q))));document.querySelector('#analyticOrders').textContent=new Intl.NumberFormat('pt-BR').format(analyticData.length);document.querySelector('#analyticGmv').textContent=money(analyticData.filter(x=>x.contabilizado).reduce((s,x)=>s+(+x.valor||0),0));document.querySelector('#analyticComplete').textContent=(analyticData.length?analyticData.filter(x=>x.detalhe==='Completo').length/analyticData.length*100:0).toFixed(0)+'%';const page=pageRows(filtered,'analytic');document.querySelector('#analyticsRows').innerHTML=filtered.length?page.rows.map(x=>`<tr><td><b>${x.pedido}</b></td><td>${x.empresa}</td><td><span class="channel-pill ${x.canal==='A identificar'?'warning':''}">${x.canal}</span></td><td><span class="mode-pill ${x.modalidade!=='Convencional'?'full':''}" title="${x.marcadores||''}">${x.modalidade||'Convencional'}</span></td><td>${x.ecommerce}</td><td>${x.situacao}</td><td class="${x.detalhe==='Completo'?'detail-complete':'detail-pending'}">${x.detalhe}</td><td>${fullMoney(x.valor)}</td></tr>`).join(''):'<tr><td colspan="8" class="empty-table">Nenhum pedido encontrado com os filtros selecionados.</td></tr>'}
function setupAnalytics(payload){analyticData=payload.analytics||[];management=payload.management||[];streamingStatus=payload.streaming||{};operational=payload.operational||{};const options=[...new Set(analyticData.map(x=>x.canal))].sort(),companies=[...new Set(['Oficial','Prioriza','OFICIALSP','OFICIALSP2','OficialColombo',...(payload.accounts||[]).map(x=>x.empresa),...analyticData.map(x=>x.empresa)])].filter(Boolean).sort(),unidentified=payload.diagnostics?.unidentified||[],alert=document.querySelector('#dataQualityAlert');alert.hidden=!unidentified.length;alert.innerHTML=unidentified.length?`<strong>ATENÇÃO DE QUALIDADE</strong><span>${unidentified.length} pedido(s) ainda sem canal identificado. Eles permanecem visíveis para conciliação e não são ocultados.</span>`:'';const savedCompany=document.querySelector('#analyticCompany').value,savedChannel=document.querySelector('#analyticChannel').value;document.querySelector('#analyticChannel').innerHTML='<option value="all">Todos os canais</option>'+options.map(x=>`<option>${x}</option>`).join('');document.querySelector('#analyticCompany').innerHTML='<option value="all">Todas as empresas</option>'+companies.map(x=>`<option>${x}</option>`).join('');document.querySelector('#analyticCompany').value=companies.includes(savedCompany)?savedCompany:'all';document.querySelector('#analyticChannel').value=options.includes(savedChannel)?savedChannel:'all';renderManagement();renderOperational();renderAnalytics()}
async function loadBigQuery(update=false){const endpoint=update?'/api/update-data':`/api/data?date=${encodeURIComponent(selectedDate||'')}`;try{const response=await fetch(endpoint,{cache:'no-store'});if(!response.ok)throw new Error((await response.json()).error||'Falha na atualização');const raw=await response.json();applyLoadedPayload(raw,update);return true}catch(error){if(update)toast('Tiny: '+error.message);return false}}
async function waitHistoricalReconciliation(date,isCurrent=()=>true){
  while(true){
    await new Promise(resolve=>setTimeout(resolve,2000));
    if(!isCurrent())return false;
    const response=await fetch('/api/data?date='+encodeURIComponent(date),{cache:'no-store'});
    if(!isCurrent())return false;
    if(!response.ok)throw new Error('Falha ao consultar a reconciliação');
    const payload=await response.json(),job=payload.historicalReconciliation;
    if(!isCurrent())return false;
    if(!job)throw new Error('Reconciliação interrompida. Atualize novamente.');
    if(job.status==='failed')throw new Error(job.error||'Falha na reconciliação');
    if(job.status==='completed')return true;
  }
}
function startRefreshProgress(initialLabel='0% • Preparando atualização'){
  const container=document.querySelector('#refreshProgress'),bar=document.querySelector('#refreshProgressBar'),label=document.querySelector('#refreshProgressLabel');
  container.hidden=false;container.classList.remove('complete');bar.value=0;label.textContent=initialLabel;
  let active=true,polling=false;
  const timer=setInterval(async()=>{
    if(polling)return;
    polling=true;
    try{
      const response=await fetch('/api/queue',{cache:'no-store'});
      if(!response.ok)return;
      const queue=await response.json(),accounts=queue.accounts||[];
      if(!active||!accounts.length||queue.status!=='running')return;
      const work=accounts.reduce((sum,account)=>sum+(account.status==='completed'?1:account.status==='enriching'&&account.foundOrders>0?Math.min(1,Number(account.processedOrders||0)/account.foundOrders):0),0);
      const percent=Math.min(95,Math.floor(work/accounts.length*95));
      bar.value=percent;label.textContent=percent+'% • Faltam '+(100-percent)+'%';
      label.title=accounts.filter(account=>account.status==='completed').length+'/'+accounts.length+' contas concluídas; progresso por contas e detalhes de pedidos';
    }catch{}finally{polling=false}
  },1000);
  return (success,customMessage)=>{
    active=false;clearInterval(timer);
    if(success===null){if(customMessage)label.textContent=customMessage;return}
    if(success){bar.value=100;container.classList.add('complete');label.textContent=customMessage||'100% • Carregamento concluído'}
    else label.textContent=customMessage||'Falha no carregamento';
  };
}
let activeRefreshToken=0,activeRefreshAbort=null,activeProgressFinish=null;
async function runRefreshFlow({cancel=false}={}){
  const byId=id=>document.querySelector('#'+id);
  const refreshBtn=byId('refreshBtn'),cancelBtn=byId('cancelRefreshBtn');
  if(!cancel&&refreshBtn?.disabled)return;
  if(cancel&&cancelBtn?.disabled)return;
  if(cancel){
    activeRefreshAbort?.abort();
    activeProgressFinish?.(null,'Cancelando eventos anteriores...');
  }
  const token=++activeRefreshToken,isCurrent=()=>token===activeRefreshToken;
  const controller=typeof AbortController==='function'?new AbortController():null;
  activeRefreshAbort=controller;
  if(refreshBtn){refreshBtn.disabled=true;refreshBtn.classList.add('loading')}
  if(cancel&&cancelBtn){cancelBtn.disabled=true;cancelBtn.classList.add('loading')}
  const finishProgress=startRefreshProgress(cancel?'0% • Cancelando e iniciando nova atualização':'0% • Preparando atualização');
  activeProgressFinish=finishProgress;
  try{
    const date=selectedDate||todayDate||'';
    const options={cache:'no-store',...(controller?{signal:controller.signal}:{})};
    const response=cancel
      ?await fetch('/api/queue/cancel',{...options,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({forceRefresh:true,mode:'auto',background:true,...(date?{date}:{})})})
      :await fetch('/api/update-data?date='+encodeURIComponent(date)+'&background=1',options);
    if(!isCurrent())return;
    if(!response.ok)throw new Error((await response.json()).error||(cancel?'Falha ao cancelar e atualizar':'Falha na reconciliação'));
    if(response.status===202){
      const finished=await waitHistoricalReconciliation(date,isCurrent);
      if(!finished||!isCurrent())return;
    }
    if(!await loadBigQuery(false))throw new Error('Não foi possível carregar os dados atualizados');
    if(!isCurrent())return;
    finishProgress(true);
    const formattedDate=date?date.split('-').reverse().join('/'):'hoje';
    toast((cancel?'Eventos cancelados e Tiny atualizado para ':'Tiny reconciliado para ')+formattedDate);
  }catch(error){
    if(!isCurrent())return;
    finishProgress(false);toast('Tiny: '+error.message);
  }finally{
    if(isCurrent()){
      if(activeRefreshAbort===controller)activeRefreshAbort=null;
      if(activeProgressFinish===finishProgress)activeProgressFinish=null;
      if(refreshBtn){refreshBtn.classList.remove('loading');refreshBtn.disabled=false}
      if(cancelBtn){cancelBtn.classList.remove('loading');cancelBtn.disabled=false}
    }
  }
}
async function refreshDashboard(){
  return runRefreshFlow({cancel:false});
}
async function cancelAndRefreshDashboard(){
  return runRefreshFlow({cancel:true});
}
document.querySelector('#refreshBtn').addEventListener('click',refreshDashboard);
document.querySelector('#cancelRefreshBtn')?.addEventListener('click',cancelAndRefreshDashboard);
document.querySelector('#dashboardDate').addEventListener('change',async e=>{selectedDate=e.target.value;goalRevealState=null;updateGoalRevealControl();await loadBigQuery(false)});
document.querySelector('#channelFilter').innerHTML+=[...channels].map(c=>`<option>${c.name}</option>`).join('');document.querySelector('#channelFilter').addEventListener('change',e=>{activeChannel=e.target.value==='all'?'all':e.target.value;renderChart()});
document.querySelectorAll('.view-tab').forEach(button=>button.addEventListener('click',()=>{document.querySelectorAll('.view-tab,.report-view').forEach(x=>x.classList.remove('active'));button.classList.add('active');document.querySelector('#'+button.dataset.view).classList.add('active');if(button.dataset.view==='dashboardView')setReport(button.dataset.report||'executive')}));document.querySelector('#analyticSearch').addEventListener('input',renderAnalytics);document.querySelector('#analyticCompany').addEventListener('change',renderAnalytics);document.querySelector('#analyticChannel').addEventListener('change',renderAnalytics);
document.querySelector('#fileInput').addEventListener('change',async e=>{const file=e.target.files[0];if(!file)return;try{const text=await file.text(),lines=text.trim().split(/\r?\n/),sep=lines[0].includes(';')?';':',',head=lines.shift().split(sep).map(x=>x.trim().toLowerCase()),ci=head.findIndex(x=>['canal','channel'].includes(x)),hi=head.findIndex(x=>['hora','hour'].includes(x)),vi=head.findIndex(x=>['gmv','valor','value'].includes(x));if([ci,hi,vi].some(x=>x<0))throw Error();const map={};lines.forEach(l=>{const p=l.split(sep),name=p[ci].trim(),hour=p[hi].trim(),value=Number(p[vi].replace(/[^0-9,.-]/g,'').replace('.','').replace(',','.'));if(!map[name])map[name]={};map[name][hour]= (map[name][hour]||0)+value});const newHours=[...new Set(lines.map(l=>l.split(sep)[hi].trim()))];hours.splice(0,hours.length,...newHours);data=Object.entries(map).map(([channel,obj])=>({channel,hours:newHours.map(hour=>({hour,value:obj[hour]||0}))}));activeChannel='all';document.querySelector('#channelFilter').innerHTML='<option value="all">Todos os canais</option>'+data.map(d=>`<option>${d.channel}</option>`).join('');render();stamp();toast(`${data.length} canais importados com sucesso`)}catch{toast('CSV inválido. Use as colunas: hora, canal, gmv')}});
setInterval(()=>{const now=new Date(),e=document.querySelector('#liveClock');if(e)e.textContent=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(now);const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);if(todayDate&&date!==todayDate&&selectedDate===todayDate){selectedDate=date;loadBigQuery(false)}},1000);setInterval(()=>loadBigQuery(false),60000);try{const stream=new EventSource('/api/events');stream.onmessage=()=>{if(selectedDate===todayDate)loadBigQuery(false)}}catch{}stamp();render();loadBigQuery(false);
try{const historicalStream=new EventSource('/api/events');historicalStream.onmessage=event=>{try{const message=JSON.parse(event.data);if(message.dataDate===selectedDate&&selectedDate!==todayDate)loadBigQuery(false)}catch{}}}catch{}

function chartHourLimit(){const now=new Date(),today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);return selectedDate&&selectedDate<today?23:Number(new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hour12:false}).format(now))}
function pageRows(rows,type){const root=document.documentElement,mobile=(root?.clientWidth||1280)<=760,height=root?.clientHeight||900,size=type==='analytic'?(mobile?Math.max(1,Math.floor((height-340)/210)):Math.max(1,Math.floor((height-300)/38))):Math.max(1,Math.floor((document.querySelector('#ranking')?.clientHeight||height-(mobile?235:430))/44));const pages=Math.max(1,Math.ceil(rows.length/size)),page=Math.min(pageState[type]||0,pages-1);pageState[type]=page;const prev=document.querySelector('#'+type+'Prev'),next=document.querySelector('#'+type+'Next');prev.disabled=page===0;next.disabled=page===pages-1;document.querySelector('#'+type+'PageLabel').textContent=(page+1)+' / '+pages+' • '+rows.length+' '+(type==='rank'?'canais':'pedidos');return {rows:rows.slice(page*size,(page+1)*size),start:page*size}}

document.querySelectorAll('.scope-button').forEach(button=>button.addEventListener('click',()=>{pageState.rank=0;applyScope(button.dataset.scope)}));
document.querySelectorAll('[data-panel]').forEach(button=>button.addEventListener('click',()=>{document.querySelector('#dashboardView').dataset.mobilePanel=button.dataset.panel;document.querySelectorAll('[data-panel]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));if(lastRanking.length)renderRanking(lastRanking,lastRankingTotal);renderChart()}));
for(const type of ['rank','analytic'])for(const [suffix,delta] of [['Prev',-1],['Next',1]])document.querySelector('#'+type+suffix).addEventListener('click',()=>{pageState[type]=Math.max(0,pageState[type]+delta);if(type==='rank')renderRanking(lastRanking,lastRankingTotal);else renderAnalytics()});
if(typeof window!=='undefined')window.addEventListener('resize',()=>{if(lastRanking.length)renderRanking(lastRanking,lastRankingTotal);renderAnalytics();renderChart()});

function showHourValue(hour){
  if(!Number.isInteger(hour)||hour<0||hour>=hours.length||hour>chartHourLimit())return;
  selectedChartHour=hour;
  const rows=activeChannel==='all'?data:data.filter(row=>row.channel===activeChannel);
  const value=rows.reduce((sum,row)=>sum+Math.max(0,Number(row.hours[hour]?.value||0)),0);
  const formatted=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(value);
  document.querySelector('#chartLegend').textContent=hours[hour]+' • '+activeScope+' • '+(activeChannel==='all'?'Todos os canais':activeChannel)+': '+formatted;
  document.querySelector('#chartLegend').setAttribute('aria-live','polite');
  document.querySelectorAll('#hourlyChart [data-hour-index]').forEach(bar=>bar.setAttribute('aria-pressed',String(Number(bar.dataset.hourIndex)===hour)));
  document.querySelector('#hourDetailsTitle').textContent=hours[hour]+' • '+activeScope;
  const format=v=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v);
  const breakdown=rows.map(row=>({channel:row.channel,value:Math.max(0,Number(row.hours[hour]?.value||0))})).filter(row=>row.value>0).sort((a,b)=>b.value-a.value);
  document.querySelector('#hourDetailsValues').textContent='Total realizado: '+formatted+'\n\n'+(breakdown.length?breakdown.map(row=>row.channel+': '+format(row.value)).join('\n'):'Nenhuma venda nesta hora.');
  return true;
}
function activateHourBar(event){const bar=event.target.closest?.('[data-hour-index]');if(bar&&showHourValue(Number(bar.dataset.hourIndex))){const detail=document.querySelector('#hourDetails');if(!detail.open)detail.showModal()}}
document.querySelector('#hourlyChart').addEventListener('click',activateHourBar);
document.querySelector('#hourlyChart').addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();activateHourBar(event)}});
if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>{if(lastRanking.length)renderRanking(lastRanking,lastRankingTotal)}).observe(document.querySelector('#ranking'));

document.querySelector('#hourDetailsClose').addEventListener('click',()=>document.querySelector('#hourDetails').close());

function renderTotalDayComparison(total){
  const comparison=comparisons.byScope?.[activeScope] || perspectiveViews.find(view=>view.scope===activeScope)?.comparisons || (activeScope==='Consolidado'?comparisons:null);
  const rawBase=comparison?.previousDayGmv,base=rawBase===null||rawBase===undefined?null:Number(rawBase),element=document.querySelector('#totalDelta');
  const available=base!==null&&Number.isFinite(base)&&base>=0;
  const change=available&&base>0?(total/base-1)*100:null;
  element.textContent=!available?'Sem dados do dia anterior':base===0?'Dia anterior sem faturamento':`${change>0?'▲':change<0?'▼':'•'} ${Math.abs(change).toFixed(1)}% vs. dia anterior`;
  element.style.color=change===null||change===0?'var(--muted)':change>0?'var(--green)':'#ff6262';
  element.title=available?'Total registrado do dia anterior: '+fullMoney(base):'';
}

function applyReportPayload(){
  const payload=activeReport==='financial'?financialReport:executiveReport;
  if(!payload)return;
  snapshotHistory=payload.snapshotHistory||[];
  perspectiveViews=payload.views||[];
  baseLiveMetrics=payload.metrics||{};liveMetrics={...baseLiveMetrics};
  management=payload.management||[];comparisons=payload.comparisons||{};
  dailyTarget=Number(payload.target||0);
  dailyGoalReached=payload.goalReachedAt||DASHBOARD_DATA.goalState(snapshotHistory,dailyTarget,selectedDate).reachedAt;
  document.querySelector('#targetLabel').textContent=dailyTarget?money(dailyTarget):'SEM META';
  renderManagement();
  const reportHours=payload.series?.[0]?.hours?.map(point=>point.hour)||Array.from({length:24},(_,hour)=>String(hour).padStart(2,'0')+'h');
  hours.splice(0,hours.length,...reportHours);
  applyScope(perspectiveViews.some(view=>view.scope===activeScope)?activeScope:'Consolidado');
}
function setReport(report){
  activeReport=report==='financial'?'financial':'executive';selectedChartHour=null;pageState.rank=0;
  const detail=document.querySelector('#hourDetails');if(detail?.open)detail.close();
  applyReportPayload();renderFinancialDifference();
}
function renderFinancialDifference(){
  const element=document.querySelector('#financialDifference');
  element.hidden=activeReport==='financial';
  if(!executiveReport||!financialReport){element.textContent='Financeiro: aguardando dados';return;}
  const group=activeScope==='Full'?'Full Oficial':activeScope;
  const total=Number(executiveReport.management?.find(row=>row.grupo===group)?.gmv||0);
  const financial=Number(financialReport.management?.find(row=>row.grupo===group)?.gmv||0);
  const difference=total>0?(financial-total)/total*100:null;
  element.textContent=difference===null?'Financeiro: sem base de comparação':'Financeiro vs. executivo: '+(difference>0?'+':'')+difference.toFixed(1)+'%';
  element.title='GMV financeiro: '+fullMoney(financial)+' • GMV executivo: '+fullMoney(total);
}

function applyLoadedPayload(raw,update=false){
  const payload=DASHBOARD_DATA.normalize(raw),reconciliation=payload.reconciliation||{},retrying=reconciliation.status==='retrying';
  todayDate=payload.today||new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  selectedDate=payload.dataDate||selectedDate||todayDate;
  const picker=document.querySelector('#dashboardDate');
  picker.value=selectedDate;picker.max=todayDate;
  document.body.classList.toggle('historical-mode',Boolean(payload.isHistorical));
  comparisons=payload.comparisons||{};
  executiveReport=payload;
  financialReport=DASHBOARD_DATA.normalize(FINANCIAL_REPORT.fromPayload(raw));
  dailyTarget=Number(payload.target||0);
  dailyGoalReached=payload.goalReachedAt||DASHBOARD_DATA.goalState(payload.snapshotHistory||[],dailyTarget,selectedDate).reachedAt;
  goalRevealState=raw.goalReveal||null;
  isUpdating=Boolean(payload.updating)||reconciliation.status==='updating';
  document.querySelector('#updateStatus').classList.toggle('syncing',isUpdating||retrying);
  document.querySelector('#cancelRefreshBtn')?.classList.toggle('active',isUpdating||retrying);
  document.querySelector('#statusLabel').textContent=payload.isHistorical?'FECHAMENTO HISTÓRICO':retrying?`RECONCILIANDO ${reconciliation.pending||''} PEDIDOS`:isUpdating?'ATUALIZANDO EVENTOS':'ÚLTIMA ATUALIZAÇÃO';
  setupAnalytics(payload);
  snapshotHistory=payload.snapshotHistory||[];
  perspectiveViews=payload.views||[];
  baseLiveMetrics=payload.metrics||{};
  liveMetrics={...baseLiveMetrics};
  if(selectedDate===todayDate){
    const key='bf-chart-baseline-v3-'+selectedDate;
    try{chartBaseline=JSON.parse(localStorage.getItem(key)||'null')}catch{chartBaseline=null}
    if(!chartBaseline){
      const hour=Number(baseLiveMetrics.activeHour||new Date().getHours()),scopes={};
      for(const view of perspectiveViews)scopes[view.scope]={...(view.currentChannels||{})};
      chartBaseline={hour,createdAt:payload.updatedAt,scopes};
      try{localStorage.setItem(key,JSON.stringify(chartBaseline))}catch{}
    }
  }else chartBaseline=null;
  applyReportPayload();
  updateGoalRevealControl();
  if(payload.updatedAt)document.querySelector('#lastUpdate').textContent=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date(payload.updatedAt));
  if(update&&payload.waitingForLoad)toast('A primeira carga de hoje ainda não saiu');
}

function updateGoalRevealControl(){
  const uploadBtn=document.querySelector('#uploadBaseBtn'),revealBtn=document.querySelector('#goalRevealBtn'),icon=document.querySelector('#goalRevealIcon'),label=document.querySelector('#goalRevealLabel');
  if(!revealBtn)return;
  const lockDate=(typeof GOAL_REVEAL!=='undefined'&&GOAL_REVEAL.GOAL_REVEAL_DATE)||'2026-11-27';
  const brToday=todayDate||new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const currentSelected=selectedDate||brToday;
  const active=goalRevealState?Boolean(goalRevealState.enabled):(brToday===lockDate&&currentSelected===lockDate);
  if(uploadBtn)uploadBtn.hidden=active;
  revealBtn.hidden=!active;
  if(!active){
    revealBtn.disabled=true;
    revealBtn.classList.remove('unlockable','ready','revealed','loading');
    return;
  }
  if(revealingGoal)return;
  if(goalRevealState?.revealed){
    revealBtn.disabled=true;
    revealBtn.classList.remove('unlockable','ready');
    revealBtn.classList.add('revealed');
    if(icon)icon.textContent='✓';
    if(label)label.textContent='Painel liberado';
    revealBtn.title='Valores liberados em 27/11 — painel atualizando normalmente';
    return;
  }
  if(goalRevealState?.canReveal&&goalRevealState?.goalReached){
    revealBtn.disabled=false;
    revealBtn.classList.remove('unlockable','revealed');
    revealBtn.classList.add('ready');
    if(icon)icon.textContent='🏆';
    if(label)label.textContent='Liberar valores';
    revealBtn.title='Meta diária batida! Clique para liberar e mostrar a meta batida';
    return;
  }
  if(goalRevealState?.canReveal){
    revealBtn.disabled=false;
    revealBtn.classList.remove('ready','revealed');
    revealBtn.classList.add('unlockable');
    if(icon)icon.textContent='🔓';
    if(label)label.textContent='Liberar valores';
    revealBtn.title='Valores travados a partir de R$ 700 mil (o botão fica verde ao bater a meta diária)';
    return;
  }
  revealBtn.disabled=true;
  revealBtn.classList.remove('unlockable','ready','revealed');
  if(icon)icon.textContent='🔒';
  if(label)label.textContent='Aguardando R$ 700 mil';
  revealBtn.title='Trava os valores a partir de R$ 700 mil hoje (27/11) até clicar para liberar';
}

async function revealDailyGoal(){
  const btn=document.querySelector('#goalRevealBtn'),label=document.querySelector('#goalRevealLabel');
  if(revealingGoal||!btn||btn.disabled||!goalRevealState?.canReveal)return;
  revealingGoal=true;
  btn.disabled=true;
  btn.classList.add('loading');
  if(label)label.textContent='Liberando...';
  try{
    const lockDate=(typeof GOAL_REVEAL!=='undefined'&&GOAL_REVEAL.GOAL_REVEAL_DATE)||'2026-11-27';
    const date=selectedDate||todayDate||lockDate;
    const response=await fetch('/api/goal-reveal',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({date})});
    const raw=await response.json();
    if(!response.ok)throw new Error(raw.error||'Não foi possível liberar os valores');
    revealingGoal=false;
    applyLoadedPayload(raw,false);
    for(const selector of ['.metric.target','.metric.featured']){
      const card=document.querySelector(selector);
      if(card?.classList){
        card.classList.remove('goal-revealed-pop');
        card.classList.add('goal-revealed-pop');
        setTimeout(()=>card.classList.remove('goal-revealed-pop'),1400);
      }
    }
    toast(goalRevealState?.goalReached?'Meta diária batida revelada!':'Valores liberados! Atualização retomada.');
  }catch(error){
    toast(error.message||'Não foi possível liberar os valores');
  }finally{
    revealingGoal=false;
    btn.classList.remove('loading');
    updateGoalRevealControl();
  }
}

document.querySelector('#goalRevealBtn')?.addEventListener('click',revealDailyGoal);
updateGoalRevealControl();
