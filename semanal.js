// Aba "Semanal por rota": por rota e por semana (segunda a domingo), peso médio, faturamento (valor da carga),
// custo (valor total do frete), veículos utilizados (placas diferentes) e clientes atendidos (soma das entregas).

const $ = (id) => document.getElementById(id);
const int = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const dec1 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const brl0 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const br = (iso) => (iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '');
const dm = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pctF = (x) => (x == null || !isFinite(x) ? '—' : dec1.format(x * 100) + '%');

// Segunda-feira da semana de uma data ISO (as contas em UTC evitam erro de fuso).
const isoDia = (d) => d.toISOString().slice(0, 10);
export function inicioSemana(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return isoDia(d);
}
const fimSemana = (seg) => { const d = new Date(seg + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 6); return isoDia(d); };
const rotuloSemana = (seg) => `${dm(seg)} a ${dm(fimSemana(seg))}`;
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
  custo: { nome: 'Custo do frete (R$)', fmt: (v) => brl0.format(v), eixo: (v) => (v >= 1000 ? 'R$ ' + int.format(v / 1000) + ' mil' : 'R$ ' + int.format(v)) },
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
    const x = d3.scaleBand(rows.map((d) => d.seg), [left, W - 4]).padding(0.3);
    svg.append('g').selectAll('line').data(ticks).join('line').attr('x1', left).attr('x2', W - 4).attr('y1', (t) => y(t)).attr('y2', (t) => y(t)).attr('stroke', 'var(--nv-grid)');
    svg.append('g').selectAll('text').data(ticks).join('text').attr('x', left - 8).attr('y', (t) => y(t)).attr('dy', '0.32em').attr('text-anchor', 'end')
      .attr('fill', 'var(--nv-muted)').style('font-size', '12px').text(I.eixo);
    // Barra com topo arredondado e base reta, apoiada no eixo.
    const r = Math.min(4, x.bandwidth() / 2);
    const barra = (d) => { const x0 = x(d.seg), w = x.bandwidth(), y0 = y(0), y1 = Math.min(y(d.t[ind]), y0 - 1), rr = Math.min(r, y0 - y1);
      return `M${x0},${y0}V${y1 + rr}Q${x0},${y1} ${x0 + rr},${y1}H${x0 + w - rr}Q${x0 + w},${y1} ${x0 + w},${y1 + rr}V${y0}Z`; };
    svg.append('g').selectAll('path').data(rows).join('path').attr('d', barra).attr('fill', 'var(--vd-teal, #1F7E78)');
    svg.append('line').attr('x1', left).attr('x2', W - 4).attr('y1', y(0)).attr('y2', y(0)).attr('stroke', 'var(--nv-line)');
    // Rótulo só na última semana e no maior valor, para não poluir.
    const ult = rows[rows.length - 1], maior = rows.reduce((a, b) => (b.t[ind] > a.t[ind] ? b : a));
    svg.append('g').selectAll('text').data([...new Set([ult, maior])]).join('text')
      .attr('x', (d) => x(d.seg) + x.bandwidth() / 2).attr('y', (d) => y(d.t[ind]) - 5).attr('text-anchor', 'middle')
      .attr('fill', 'var(--vd-txt, #232323)').style('font-size', '12px').style('font-weight', '700').text((d) => I.fmt(d.t[ind]));
    const every = Math.max(1, Math.ceil(76 / x.step()));
    svg.append('g').selectAll('text').data(rows.filter((d, i) => i % every === 0)).join('text')
      .attr('x', (d) => x(d.seg) + x.bandwidth() / 2).attr('y', H - 10).attr('text-anchor', 'middle')
      .attr('fill', 'var(--nv-muted)').style('font-size', '12px').text((d) => dm(d.seg));
    const tip = document.createElement('div'); tip.className = 'fq-tip'; tip.hidden = true; box.append(tip);
    svg.append('g').selectAll('rect').data(rows).join('rect')
      .attr('x', (d) => x(d.seg) - (x.step() - x.bandwidth()) / 2).attr('width', x.step()).attr('y', 0).attr('height', H - 24).attr('fill', 'transparent')
      .on('mousemove', (ev, d) => {
        tip.innerHTML = `<em>Semana ${rotuloSemana(d.seg)}</em><div><b>${esc(I.fmt(d.t[ind]))}</b></div>`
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

    const qtdSem = new Set(rs.map((r) => inicioSemana(r.data))).size;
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

    // Semanas (todas as rotas escolhidas juntas)
    const porSem = [...agrupar(rs, (r) => inicioSemana(r.data))].sort((a, b) => a[0].localeCompare(b[0])).map(([seg, vs]) => ({ seg, t: totaisRota(vs) }));
    $('rs-graf-tit').textContent = INDICADORES[ind].nome + ' por semana' + (sel.value ? ' · ' + sel.value : ' · todas as rotas');
    grafico(porSem, ind);

    const tdn = (v, cls = '') => `<td class="${cls}">${v}</td>`;
    const cols = (x) => tdn(int.format(x.viagens)) + tdn(int.format(x.veiculos)) + tdn(int.format(x.clientes)) + tdn(dec1.format(x.peso / 1000))
      + tdn(x.peso_medio == null ? '—' : int.format(x.peso_medio)) + tdn(brl0.format(x.faturamento)) + tdn(brl0.format(x.custo))
      + tdn(pctF(x.pct_custo));
    $('rs-semanas').innerHTML = porSem.map((s) => `<tr>${tdn(rotuloSemana(s.seg), 'fq-l')}${cols(s.t)}</tr>`).join('')
      + (porSem.length > 1 ? `<tr class="fq-tot">${tdn('Total', 'fq-l')}${cols(t)}</tr>` : '');

    // Rota x semana (indicador escolhido)
    const semanas = porSem.map((s) => s.seg);
    const porRota = [...agrupar(rs, nomeRota)].map(([rota, vs]) => ({ rota, vs, t: totaisRota(vs), sem: new Map([...agrupar(vs, (r) => inicioSemana(r.data))].map(([k, v]) => [k, totaisRota(v)])) }))
      .sort((a, b) => b.t.viagens - a.t.viagens || a.rota.localeCompare(b.rota, 'pt-BR'));
    const I = INDICADORES[ind];
    $('rs-mat-tit').textContent = I.nome;
    $('rs-mat-head').innerHTML = `<tr><th class="fq-l">Rota</th>${semanas.map((s) => `<th title="Semana ${rotuloSemana(s)}">${dm(s)}</th>`).join('')}<th>Período</th></tr>`;
    $('rs-mat').innerHTML = porRota.map((x) => `<tr>${tdn(esc(x.rota), 'fq-l')}${semanas.map((s) => tdn(x.sem.has(s) ? I.fmt(x.sem.get(s)[ind]) : '—')).join('')}${tdn('<b>' + I.fmt(x.t[ind]) + '</b>')}</tr>`).join('')
      + (porRota.length > 1 ? `<tr class="fq-tot">${tdn('Todas as rotas', 'fq-l')}${porSem.map((s) => tdn(I.fmt(s.t[ind]))).join('')}${tdn(I.fmt(t[ind]))}</tr>` : '');

    // Detalhe rota a rota, semana a semana
    $('rs-det').innerHTML = porRota.map((x) => `<tr class="fq-grp"><td class="fq-l" colspan="9">${esc(x.rota)}</td></tr>`
      + semanas.filter((s) => x.sem.has(s)).map((s) => `<tr>${tdn(rotuloSemana(s), 'fq-l')}${cols(x.sem.get(s))}</tr>`).join('')
      + `<tr class="fq-sub">${tdn('Subtotal ' + esc(x.rota), 'fq-l')}${cols(x.t)}</tr>`).join('')
      + (porRota.length > 1 ? `<tr class="fq-tot">${tdn('Total geral', 'fq-l')}${cols(t)}</tr>` : '');
    $('rs-qtd-rotas').textContent = int.format(porRota.length);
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
    XLSX.utils.book_append_sheet(wb, XLSX.utils.table_to_sheet($('rs-tab-mat'), { raw: false }), 'Rota x semana');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.table_to_sheet($('rs-tab-det'), { raw: false }), 'Rota e semana');
    XLSX.writeFile(wb, `semanal_por_rota_${$('rs-de').value}_a_${$('rs-ate').value}.xlsx`);
  });
}
