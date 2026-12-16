// Aba "Semanal por rota": por rota e por semana de cada mês (segunda a domingo, cortada na virada do mês), peso médio, faturamento (valor da carga),
// custo (valor total do frete), veículos utilizados (placas diferentes) e clientes atendidos (soma das entregas).

const $ = (id) => document.getElementById(id);
const int = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const dec1 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const brl0 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const br = (iso) => (iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '');
const dm = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pctF = (x) => (x == null || !isFinite(x) ? '—' : dec1.format(x * 100) + '%');

// Semana dentro do mês: segunda a domingo, cortada no começo e no fim do mês (a 1ª semana começa no dia 1).
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MES3 = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const pad = (n) => String(n).padStart(2, '0');
// Pedaços de semana com menos de 3 dias na virada do mês (ex.: sábado e domingo no dia 1) entram na semana vizinha.
const cacheSemanas = new Map();
function semanasDoMes(mes) {
  if (cacheSemanas.has(mes)) return cacheSemanas.get(mes);
  const y = +mes.slice(0, 4), m = +mes.slice(5, 7);
  const desloc = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // 0 = mês começa na segunda
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const ws = [];
  for (let ini = 1; ini <= ultimo;) {
    const fim = Math.min(ultimo, ws.length ? ini + 6 : 7 - desloc);
    ws.push([ini, fim]); ini = fim + 1;
  }
  if (ws.length > 1 && ws[0][1] - ws[0][0] + 1 < 3) { ws[1][0] = ws[0][0]; ws.shift(); }
  const u = ws.length - 1;
  if (u > 0 && ws[u][1] - ws[u][0] + 1 < 3) { ws[u - 1][1] = ws[u][1]; ws.pop(); }
  cacheSemanas.set(mes, ws);
  return ws;
}
export function semanaDoMes(iso) {
  const mes = iso.slice(0, 7), dia = +iso.slice(8, 10);
  const ws = semanasDoMes(mes);
  const i = ws.findIndex(([a, b]) => dia >= a && dia <= b);
  return { chave: `${mes}-${i + 1}`, mes, n: i + 1, ini: `${mes}-${pad(ws[i][0])}`, fim: `${mes}-${pad(ws[i][1])}` };
}
const nomeMes = (mes) => MESES[+mes.slice(5, 7) - 1] + '/' + mes.slice(0, 4);
const nomeMesCap = (mes) => nomeMes(mes).charAt(0).toUpperCase() + nomeMes(mes).slice(1);
const rotuloSemana = (w) => `${w.n}ª semana · ${dm(w.ini)} a ${dm(w.fim)}`;
const curtoSemana = (w) => `S${w.n} ${MES3[+w.mes.slice(5, 7) - 1]}`;
const nomeRota = (r) => r.rota || '(sem rota)';

// Totais de um grupo de viagens. Peso médio considera só as viagens com peso preenchido.
export function totaisRota(rs) {
  const soma = (f) => rs.reduce((t, r) => t + (Number(r[f]) || 0), 0);
  const comPeso = rs.filter((r) => r.peso_kg > 0);
  const o = {
    viagens: rs.length,
    veiculos: new Set(rs.map((r) => r.frota).filter(Boolean)).size,
    clientes: soma('entregas'),
    peso: soma('peso_kg'),
    faturamento: soma('valor_carga'),
    custo: soma('frete_total'),
  };
  o.peso_medio = comPeso.length ? comPeso.reduce((t, r) => t + r.peso_kg, 0) / comPeso.length : null;
  o.pct_custo = o.faturamento ? o.custo / o.faturamento : null;
  return o;
}

const INDICADORES = {
  peso_medio: { nome: 'Peso médio por viagem (kg)', fmt: (v) => (v == null ? '—' : int.format(v)), eixo: (v) => int.format(v) + ' kg' },
  faturamento: { nome: 'Faturamento (R$)', fmt: (v) => brl0.format(v), eixo: (v) => (v >= 1000 ? 'R$ ' + int.format(v / 1000) + ' mil' : 'R$ ' + int.format(v)) },
  custo: { nome: 'Valor pago de frete (R$)', fmt: (v) => brl0.format(v), eixo: (v) => (v >= 1000 ? 'R$ ' + int.format(v / 1000) + ' mil' : 'R$ ' + int.format(v)) },
  veiculos: { nome: 'Veículos utilizados', fmt: (v) => int.format(v), eixo: (v) => int.format(v) },
  clientes: { nome: 'Clientes atendidos (entregas)', fmt: (v) => int.format(v), eixo: (v) => int.format(v) },
  viagens: { nome: 'Viagens', fmt: (v) => int.format(v), eixo: (v) => int.format(v) },
  pct_custo: { nome: '% custo sobre faturamento', fmt: pctF, eixo: (v) => int.format(v * 100) + '%' },
};

const agrupar = (rs, chave) => {
  const g = new Map();
  for (const r of rs) { const k = chave(r); if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
  return g;
};

export function iniciarSemanal() {
  const raiz = $('aba-semanal');
  if (!raiz) return;
  let linhas = [];

  const filtradas = () => {
    const tipo = $('rs-tipo').value, de = $('rs-de').value, ate = $('rs-ate').value;
    return linhas.filter((r) => r.data && r.data >= de && r.data <= ate
      && (tipo === 'todos' || (tipo === 'ff' ? r.frota_propria : !r.frota_propria)));
  };

  function grafico(semanas, ind) {
    const box = $('rs-graf');
    box.replaceChildren();
    const W = box.clientWidth, H = 260;
    const rows = semanas.filter((s) => s.t[ind] != null);
    if (!W || !rows.length) return;
    const I = INDICADORES[ind];
    const max = d3.max(rows, (d) => d.t[ind]) || 1;
    const y = d3.scaleLinear([0, max], [H - 30, 18]).nice();
    const ticks = y.ticks(4);
    const svg = d3.select(box).append('svg').attr('width', '100%').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H);
    const probe = svg.append('g');
    let left = 0;
    for (const t of ticks) { const n = probe.append('text').style('font-size', '12px').text(I.eixo(t)); left = Math.max(left, n.node().getComputedTextLength()); }
    probe.remove();
    left = Math.ceil(left) + 10;
    const x = d3.scaleBand(rows.map((d) => d.w.chave), [left, W - 4]).padding(0.3);
    svg.append('g').selectAll('line').data(ticks).join('line').attr('x1', left).attr('x2', W - 4).attr('y1', (t) => y(t)).attr('y2', (t) => y(t)).attr('stroke', 'var(--nv-grid)');
    svg.append('g').selectAll('text').data(ticks).join('text').attr('x', left - 8).attr('y', (t) => y(t)).attr('dy', '0.32em').attr('text-anchor', 'end')
      .attr('fill', 'var(--nv-muted)').style('font-size', '12px').text(I.eixo);
    // Barra com topo arredondado e base reta, apoiada no eixo.
    const r = Math.min(4, x.bandwidth() / 2);
    const barra = (d) => { const x0 = x(d.w.chave), w = x.bandwidth(), y0 = y(0), y1 = Math.min(y(d.t[ind]), y0 - 1), rr = Math.min(r, y0 - y1);
      return `M${x0},${y0}V${y1 + rr}Q${x0},${y1} ${x0 + rr},${y1}H${x0 + w - rr}Q${x0 + w},${y1} ${x0 + w},${y1 + rr}V${y0}Z`; };
    svg.append('g').selectAll('path').data(rows).join('path').attr('d', barra).attr('fill', 'var(--vd-teal, #1F7E78)');
    svg.append('line').attr('x1', left).attr('x2', W - 4).attr('y1', y(0)).attr('y2', y(0)).attr('stroke', 'var(--nv-line)');
    // Rótulo só na última semana e no maior valor, para não poluir.
    const ult = rows[rows.length - 1], maior = rows.reduce((a, b) => (b.t[ind] > a.t[ind] ? b : a));
    svg.append('g').selectAll('text').data([...new Set([ult, maior])]).join('text')
      .attr('x', (d) => x(d.w.chave) + x.bandwidth() / 2).attr('y', (d) => y(d.t[ind]) - 5).attr('text-anchor', 'middle')
      .attr('fill', 'var(--vd-txt, #232323)').style('font-size', '12px').style('font-weight', '700').text((d) => I.fmt(d.t[ind]));
    const every = Math.max(1, Math.ceil(56 / x.step()));
    svg.append('g').selectAll('text').data(rows.filter((d, i) => i % every === 0)).join('text')
      .attr('x', (d) => x(d.w.chave) + x.bandwidth() / 2).attr('y', H - 10).attr('text-anchor', 'middle')
      .attr('fill', 'var(--nv-muted)').style('font-size', '12px').text((d) => curtoSemana(d.w));
    const tip = document.createElement('div'); tip.className = 'fq-tip'; tip.hidden = true; box.append(tip);
    svg.append('g').selectAll('rect').data(rows).join('rect')
      .attr('x', (d) => x(d.w.chave) - (x.step() - x.bandwidth()) / 2).attr('width', x.step()).attr('y', 0).attr('height', H - 24).attr('fill', 'transparent')
      .on('mousemove', (ev, d) => {
        tip.innerHTML = `<em>${d.w.n}ª semana de ${nomeMes(d.w.mes)} (${dm(d.w.ini)} a ${dm(d.w.fim)})</em><div><b>${esc(I.fmt(d.t[ind]))}</b></div>`
          + `<div>${int.format(d.t.viagens)} viagens · ${int.format(d.t.veiculos)} veículos · ${int.format(d.t.clientes)} clientes</div>`;
        tip.hidden = false;
        const [mx, my] = d3.pointer(ev, box);
        tip.style.left = Math.min(Math.max(0, mx + 12), W - tip.offsetWidth) + 'px';
        tip.style.top = Math.max(0, my - 64) + 'px';
      })
      .on('mouseleave', () => { tip.hidden = true; });
  }

  const desenhar = () => {
    if (!linhas.length) { $('rs-resumo').textContent = 'Nenhuma planilha importada ainda.'; return; }
    const datas = linhas.map((r) => r.data).filter(Boolean).sort();
    if (!$('rs-de').value) $('rs-de').value = datas[0];
    if (!$('rs-ate').value) $('rs-ate').value = datas[datas.length - 1];
    const de = $('rs-de').value, ate = $('rs-ate').value, ind = $('rs-ind').value;
    const base = filtradas();
    const sel = $('rs-rota'), antes = sel.value;
    const rotas = [...new Set(base.map(nomeRota))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    sel.innerHTML = '<option value="">Todas</option>' + rotas.map((p) => `<option${p === antes ? ' selected' : ''}>${esc(p)}</option>`).join('');
    const rs = base.filter((r) => !sel.value || nomeRota(r) === sel.value);
    const t = totaisRota(rs);

    const qtdSem = new Set(rs.map((r) => semanaDoMes(r.data).chave)).size;
    const tipoTxt = { ag: 'dos agregados', ff: 'da frota própria', todos: 'de agregados e frota própria' }[$('rs-tipo').value];
    $('rs-resumo').textContent = rs.length
      ? `De ${br(de)} a ${br(ate)}${sel.value ? ', na rota ' + sel.value : ''}: ${int.format(t.viagens)} viagens ${tipoTxt} em ${int.format(qtdSem)} semanas, com ${int.format(t.veiculos)} veículos e ${int.format(t.clientes)} clientes atendidos. Peso médio de ${t.peso_medio == null ? '—' : int.format(t.peso_medio) + ' kg'} por viagem.`
      : 'Nenhuma viagem com esses filtros.';
    const sem = qtdSem || 1;
    const ind_ = {
      peso_medio: t.peso_medio == null ? '—' : int.format(t.peso_medio) + ' kg', faturamento: brl0.format(t.faturamento), custo: brl0.format(t.custo),
      pct_custo: pctF(t.pct_custo), veiculos: int.format(t.veiculos), clientes: int.format(t.clientes), viagens: int.format(t.viagens),
    };
    raiz.querySelectorAll('[data-rs]').forEach((b) => { b.textContent = ind_[b.dataset.rs]; });
    $('rs-fat-sem').textContent = `${brl0.format(t.faturamento / sem)} por semana`;
    $('rs-custo-sem').textContent = `${brl0.format(t.custo / sem)} por semana`;
    $('rs-cli-sem').textContent = `${int.format(t.clientes / sem)} por semana`;
    $('rs-veic-sem').textContent = `Placas diferentes no período`;

    // Semanas do mês (todas as rotas escolhidas juntas)
    const ordem = (a, b) => a.mes.localeCompare(b.mes) || a.n - b.n;
    const porSem = [...agrupar(rs, (r) => semanaDoMes(r.data).chave)].map(([, vs]) => ({ w: semanaDoMes(vs[0].data), t: totaisRota(vs) })).sort((a, b) => ordem(a.w, b.w));
    $('rs-graf-tit').textContent = INDICADORES[ind].nome + ' por semana do mês' + (sel.value ? ' · ' + sel.value : ' · todas as rotas');
    grafico(porSem, ind);

    const tdn = (v, cls = '') => `<td class="${cls}">${v}</td>`;
    const cols = (x) => tdn(int.format(x.viagens)) + tdn(int.format(x.veiculos)) + tdn(int.format(x.clientes)) + tdn(dec1.format(x.peso / 1000))
      + tdn(x.peso_medio == null ? '—' : int.format(x.peso_medio)) + tdn(brl0.format(x.faturamento)) + tdn(brl0.format(x.custo))
      + tdn(pctF(x.pct_custo));
    const meses = [...agrupar(rs, (r) => r.data.slice(0, 7))].sort((a, b) => a[0].localeCompare(b[0]));
    $('rs-semanas').innerHTML = meses.map(([mes, vs]) => `<tr class="fq-grp"><td class="fq-l" colspan="9">${nomeMesCap(mes)}</td></tr>`
      + porSem.filter((s) => s.w.mes === mes).map((s) => `<tr>${tdn(rotuloSemana(s.w), 'fq-l')}${cols(s.t)}</tr>`).join('')
      + `<tr class="fq-sub">${tdn('Total ' + nomeMes(mes), 'fq-l')}${cols(totaisRota(vs))}</tr>`).join('')
      + (meses.length > 1 ? `<tr class="fq-tot">${tdn('Total do período', 'fq-l')}${cols(t)}</tr>` : '');

    // Uma tabela por mês: rotas nas linhas; cada semana do mês com peso médio, faturamento, custo e viagens; total do mês no fim.
    const grupo = (x) => x
      ? tdn(x.peso_medio == null ? '—' : int.format(x.peso_medio), 'rs-ini') + tdn(brl0.format(x.faturamento)) + tdn(brl0.format(x.custo)) + tdn(int.format(x.viagens))
      : tdn('—', 'rs-ini rs-vazio') + tdn('—', 'rs-vazio') + tdn('—', 'rs-vazio') + tdn('—', 'rs-vazio');
    const sub = '<th class="rs-ini">Peso médio (kg)</th><th>Faturamento</th><th>Valor pago (frete)</th><th>Viagens</th>';
    $('rs-meses').innerHTML = meses.slice().reverse().map(([mes, vs]) => {
      const sems = porSem.filter((s) => s.w.mes === mes);
      const rotasMes = [...agrupar(vs, nomeRota)].map(([rota, rv]) => ({ rota, t: totaisRota(rv), sem: new Map([...agrupar(rv, (r) => semanaDoMes(r.data).chave)].map(([k, v]) => [k, totaisRota(v)])) }))
        .sort((a, b) => b.t.viagens - a.t.viagens || a.rota.localeCompare(b.rota, 'pt-BR'));
      const tm = totaisRota(vs);
      return `<h3 class="rs-mes">${nomeMesCap(mes)}</h3><div class="fq-scroll"><table class="fq-table rs-mat" data-mes="${mes}">
        <thead><tr><th class="fq-l" rowspan="2">Rota</th>${sems.map((s) => `<th class="rs-ini rs-sem" colspan="4">${s.w.n}ª semana (${dm(s.w.ini)} a ${dm(s.w.fim)})</th>`).join('')}<th class="rs-ini rs-sem" colspan="4">Total do mês</th></tr>
        <tr>${sems.map(() => sub).join('')}${sub}</tr></thead>
        <tbody>${rotasMes.map((x) => `<tr>${tdn(esc(x.rota), 'fq-l')}${sems.map((s) => grupo(x.sem.get(s.w.chave))).join('')}${grupo(x.t).replace(/<td class="/g, '<td class="rs-mtot ')}</tr>`).join('')}
        ${rotasMes.length > 1 ? `<tr class="fq-tot">${tdn('Todas as rotas', 'fq-l')}${sems.map((s) => grupo(s.t)).join('')}${grupo(tm)}</tr>` : ''}</tbody></table></div>`;
    }).join('');
    // A 2ª linha do cabeçalho fica presa logo abaixo da 1ª ao rolar a tabela.
    $('rs-meses').querySelectorAll('table').forEach((tb) => {
      const h = tb.tHead.rows[0].getBoundingClientRect().height;
      tb.tHead.rows[1].querySelectorAll('th').forEach((th) => { th.style.top = h + 'px'; });
    });
  };

  window.dash.onData(() => {
    const d = window.dash.data('fretes');
    if (d.status !== 'ok' || d.data === linhas) return;
    linhas = d.data;
    if (!raiz.hidden) desenhar();
  });
  raiz.addEventListener('rs-abrir', desenhar);
  for (const id of ['rs-de', 'rs-ate', 'rs-rota', 'rs-tipo', 'rs-ind']) $(id).addEventListener('change', desenhar);
  $('rs-tudo').addEventListener('click', () => { $('rs-de').value = ''; $('rs-ate').value = ''; $('rs-rota').value = ''; desenhar(); });
  let tempo;
  window.addEventListener('resize', () => { clearTimeout(tempo); tempo = setTimeout(() => { if (!raiz.hidden && linhas.length) desenhar(); }, 200); });
  $('rs-excel').addEventListener('click', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.table_to_sheet($('rs-tab-sem'), { raw: false }), 'Por semana');
    document.querySelectorAll('#rs-meses table').forEach((tb) => {
      const mes = tb.dataset.mes;
      XLSX.utils.book_append_sheet(wb, XLSX.utils.table_to_sheet(tb, { raw: false }), MES3[+mes.slice(5, 7) - 1] + '-' + mes.slice(0, 4));
    });
    XLSX.writeFile(wb, `semanal_por_rota_${$('rs-de').value}_a_${$('rs-ate').value}.xlsx`);
  });
}
