// Aba "Fechamento da quinzena": conferência por agregado (veículo), nota por fornecedor (transportador),
// descontos parcelados, imagem para o WhatsApp, controle em Excel e fechamentos salvos.
// Tudo fica na coleção "fechamentos" do Firestore, com prefixo no nome do documento:
//   qz_{mês}_{1|2}_{fornecedor}  fechamento do fornecedor na quinzena
//   desc_{id}                    desconto parcelado (uma parcela por mês)
//   cfg_fixa                     veículos pagos só por diária fixa, sem km
//   cfg_regra                    fornecedor pago por diária + pernoite + km e os valores dele
import { doc, setDoc, deleteDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

// ---------- cálculo (funções puras) ----------
const cent = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const soma = (xs, f) => cent(xs.reduce((t, x) => t + (Number(f(x)) || 0), 0));
const p2 = (n) => String(n).padStart(2, '0');
export const chaveTexto = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
const somaMes = (mes, n) => { const t = Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 1 + n; return Math.floor(t / 12) + '-' + p2((t % 12) + 1); };
const difMes = (a, b) => (Number(a.slice(0, 4)) - Number(b.slice(0, 4))) * 12 + Number(a.slice(5, 7)) - Number(b.slice(5, 7));

// 1ª quinzena: dia 20 do mês anterior ao dia 04. 2ª quinzena: dia 05 ao dia 19.
export function periodo(mes, q) {
  return q === '1' ? { de: somaMes(mes, -1) + '-20', ate: mes + '-04' } : { de: mes + '-05', ate: mes + '-19' };
}
export function quinzenaDaData(iso) {
  const d = Number(iso.slice(8, 10)), mes = iso.slice(0, 7);
  if (d >= 20) return { mes: somaMes(mes, 1), q: '1' };
  return d <= 4 ? { mes, q: '1' } : { mes, q: '2' };
}
// última quinzena já encerrada na data informada
export function ultimaEncerrada(hoje) {
  const a = quinzenaDaData(hoje);
  return a.q === '2' ? { mes: a.mes, q: '1' } : { mes: somaMes(a.mes, -1), q: '2' };
}

// Agro: carga com 5 dígitos ou lançada com o nome "AGRO" no lugar do número
export const ehAgro = (r) => /^\d{5}$|AGRO/i.test(String(r.carregamento ?? '').trim());
// Identidade da carga para achar repetição. Cargas da Agro usam o mesmo nome em viagens diferentes,
// então nelas só é a mesma viagem se o dia e a rota também forem iguais.
export const idCarga = (r) => {
  const c = String(r.carregamento ?? '').trim();
  if (!c) return null;
  return ehAgro(r) || !/\d/.test(c) ? [c, r.frota, r.data, r.rota].join('|') : c + '|' + r.frota;
};

// Veículos pagos só por diária fixa: valem estes até alguém salvar outra lista na aba.
export const FIXA_INICIAL = 'SE AG 85, SE AG 87, SE AG 88, SE AG 102, SE AG 125, SE AG 152, SE AG 159, SE AG 206';
const lista = (s) => String(s ?? '').split(',').map(chaveTexto).filter(Boolean);
export function seguemRegra(regra, fornecedor) {
  return !!(regra && regra.fornecedor && regra.km && regra.diaria && chaveTexto(regra.fornecedor) === chaveTexto(fornecedor));
}
// diária + pernoite + km de uma viagem do fornecedor com regra própria
export function valorRegra(r, regra) {
  const rota = chaveTexto(r.rota);
  const perto = lista(regra.rotas_perto).some((x) => rota.includes(x));
  const toco = lista(regra.tocos).includes(chaveTexto(r.frota));
  const diaria = perto ? regra.diaria_perto : (toco && regra.diaria_toco) || regra.diaria;
  const pernoite = cent((r.pernoites || 0) * ((toco && regra.pernoite_toco) || (perto ? regra.pernoite_perto : regra.pernoite) || 0));
  const km = cent((r.km_realizado || 0) * ((toco && regra.km_toco) || regra.km));
  return { diaria: Number(diaria) || 0, pernoite, km, total: cent((Number(diaria) || 0) + pernoite + km) };
}

// parcela do desconto que cai nesta quinzena (uma por mês), ou null
export function parcelaNaQuinzena(d, mes, q) {
  if (d.q !== q) return null;
  const n = difMes(mes, d.mes_ini) + 1;
  return n >= 1 && n <= d.parcelas ? n : null;
}

// avisos de cada viagem: repetida, já paga em outro fechamento, sem valor ou sem km
export function avisosViagens(viagens, pagas = new Map()) {
  const porCarga = new Map(), porDia = new Map(), av = new Map();
  const mais = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  const kc = idCarga;
  const kd = (r) => [r.frota, r.data, r.rota].join('|');
  for (const r of viagens) { if (kc(r)) mais(porCarga, kc(r)); mais(porDia, kd(r)); }
  for (const r of viagens) {
    const a = [];
    if (kc(r) && porCarga.get(kc(r)) > 1) a.push('carga repetida');
    else if (porDia.get(kd(r)) > 1) a.push('mesmo dia e rota: pode ser repetida');
    if (kc(r) && pagas.has(kc(r))) a.push('já paga em ' + pagas.get(kc(r)));
    if (!r.valor) a.push('sem valor de frete');
    if (r.km_realizado == null && !r.fixa) a.push('sem km rodado');
    av.set(r, a);
  }
  return av;
}

// Monta os fornecedores da quinzena, com os veículos e os totais.
export function montarFornecedores(linhas, { mes, q, regra, fixas = '', docs = new Map(), descontos = [], marca = () => null, pagas = () => new Map() }) {
  const { de, ate } = periodo(mes, q);
  const g = new Map(), setFixa = new Set(lista(fixas));
  for (const r0 of linhas) {
    if (r0.frota_propria || !r0.data) continue;
    const m = marca(r0);
    const naQ = m && m.mes && m.quinzena ? m.mes === mes && m.quinzena[0] === q : r0.data >= de && r0.data <= ate;
    if (!naQ) continue;
    const reg = seguemRegra(regra, r0.transportador);
    const fixa = setFixa.has(chaveTexto(r0.frota));
    const partes = reg && !fixa ? valorRegra(r0, regra) : null;
    const r = {
      data: r0.data, carregamento: String(r0.carregamento || ''), frota: r0.frota, motorista: r0.motorista, rota: r0.rota,
      km_realizado: r0.km_realizado ?? null, pernoites: r0.pernoites || 0, painel: r0.frete_total ?? 0,
      partes, valor: cent(partes ? partes.total : r0.frete_total || 0), observacao: r0.observacao || null, agro: reg && ehAgro(r0), fixa,
    };
    if (!g.has(r0.transportador)) g.set(r0.transportador, []);
    g.get(r0.transportador).push(r);
  }
  // fechado continua na lista mesmo que a planilha nova não traga mais as viagens
  for (const d of docs.values()) if (d.foto && !g.has(d.fornecedor)) g.set(d.fornecedor, []);
  // parcela que vence aparece mesmo se o fornecedor não rodou na quinzena
  const jaTem = new Set([...g.keys()].map(chaveTexto));
  for (const x of descontos) if (parcelaNaQuinzena(x, mes, q) && !jaTem.has(chaveTexto(x.fornecedor))) { g.set(x.fornecedor, []); jaTem.add(chaveTexto(x.fornecedor)); }
  return [...g].map(([nome, vs]) => {
    const d = docs.get(chaveTexto(nome)) || {};
    const atual = totalizar(nome, vs, d, regra, descontos.filter((x) => chaveTexto(x.fornecedor) === chaveTexto(nome)), mes, q);
    if (!d.foto) { atual.avisos = avisosViagens(vs, pagas(nome)); return atual; }
    const f = { ...totalizar(nome, d.foto.viagens, d, regra, [], mes, q, d.foto.parcelas), fechado: true };
    f.avisos = new Map(f.viagens.map((v) => [v, []]));
    f.mudou = vs.length > 0 && (vs.length !== f.viagens.length || atual.frete !== f.frete);
    f.freteAgora = atual.frete;
    return f;
  }).sort((a, b) => b.regra - a.regra || a.nome.localeCompare(b.nome, 'pt-BR'));
}
function totalizar(nome, viagens, d, regra, descs, mes, q, parcelasFoto) {
  const vs = [...viagens].sort((a, b) => a.data.localeCompare(b.data) || a.carregamento.localeCompare(b.carregamento));
  const porF = new Map();
  for (const v of vs) { if (!porF.has(v.frota)) porF.set(v.frota, []); porF.get(v.frota).push(v); }
  const veiculos = [...porF].map(([frota, xs]) => ({
    frota, viagens: xs, fixa: xs.some((v) => v.fixa), motoristas: [...new Set(xs.map((v) => v.motorista).filter(Boolean))].join(', '),
    km: soma(xs, (v) => v.km_realizado), pernoites: soma(xs, (v) => v.pernoites), valor: soma(xs, (v) => v.valor), painel: soma(xs, (v) => v.painel),
    diaria: soma(xs, (v) => v.partes && v.partes.diaria), vpern: soma(xs, (v) => v.partes && v.partes.pernoite), vkm: soma(xs, (v) => v.partes && v.partes.km),
    conf: (d.conf || {})[chaveTexto(frota)] || {},
  })).sort((a, b) => a.frota.localeCompare(b.frota, 'pt-BR', { numeric: true }));
  const ajustes = d.ajustes || [];
  const parcelas = parcelasFoto || descs.map((x) => ({ n: parcelaNaQuinzena(x, mes, q), de: x.parcelas, valor: x.valor, motivo: x.motivo, id: x.id })).filter((x) => x.n);
  const frete = soma(vs, (v) => v.valor), agro = soma(vs.filter((v) => v.agro), (v) => v.valor);
  const naNota = soma(ajustes.filter((a) => a.tipo === 'nota'), (a) => a.valor);
  const desconto = cent(soma(ajustes.filter((a) => a.tipo === 'desconto'), (a) => a.valor) + soma(parcelas, (x) => x.valor));
  return {
    nome, viagens: vs, veiculos, regra: vs.some((v) => v.partes) || seguemRegra(regra, nome), frete, agro, naNota,
    valorNota: cent(frete - agro + naNota), desconto, pagar: cent(frete + naNota - desconto),
    parcelas, ajustes, nota: d.nota || '', notaAgro: d.nota_agro || '', obs: d.obs || '', doc: d,
  };
}

// ---------- tela ----------
const $ = (id) => document.getElementById(id);
const brlF = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const R = (v) => brlF.format(v || 0);
const N = (v) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(v || 0);
const br = (iso) => (iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const nomeQ = (mes, q) => q + 'ª quinzena de ' + MESES[Number(mes.slice(5, 7)) - 1] + '/' + mes.slice(0, 4);
const num = (t) => {
  let s = String(t ?? '').replace(/[R$\s]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s); return s && Number.isFinite(n) ? cent(n) : null;
};
const SITUACOES = [['', 'A enviar'], ['enviado', 'Enviado'], ['ok', 'Conferido'], ['diverg', 'Divergência']];
const CAMPOS_REGRA = [
  ['fornecedor', 'Fornecedor (como no painel)', 't'], ['diaria', 'Diária', 'n'], ['pernoite', 'Pernoite', 'n'], ['km', 'Valor do km', 'n'],
  ['rotas_perto', 'Rotas próximas (separe por vírgula)', 't'], ['diaria_perto', 'Diária nas rotas próximas', 'n'], ['pernoite_perto', 'Pernoite nas rotas próximas', 'n'],
  ['tocos', 'Veículos toco (separe por vírgula)', 't'], ['km_toco', 'Km do toco', 'n'], ['diaria_toco', 'Diária do toco fora das rotas próximas', 'n'], ['pernoite_toco', 'Pernoite do toco (todas as rotas)', 'n'],
];

export function iniciarQuinzena({ db, admin, email, marcas, marcaViagem }) {
  const raiz = $('aba-quinz');
  if (!raiz) return;
  let linhas = [], fs = [], aberto = null;
  const msg = (t, erro) => { $('qz-msg').textContent = t || ''; $('qz-msg').className = erro ? 'status-import' : 'status-ok'; };
  const mes = () => $('qz-mes').value, q = () => $('qz-q').value;
  const idDoc = (nome) => ['qz', mes(), q(), chaveTexto(nome)].join('_');
  const regra = () => marcas().get('cfg_regra') || null;
  const fixas = () => (marcas().get('cfg_fixa') || { veiculos: FIXA_INICIAL }).veiculos;
  const docsPor = (fn) => [...marcas()].filter(([k, d]) => fn(k, d)).map(([k, d]) => ({ id: k, ...d }));
  const ini = ultimaEncerrada(new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10));
  $('qz-mes').value = ini.mes; $('qz-q').value = ini.q;

  async function gravar(id, dados) {
    if (!admin) return false;
    const limpo = JSON.parse(JSON.stringify(dados));
    try {
      await setDoc(doc(db, 'fechamentos', id), { ...limpo, atualizado_por: email, atualizado_em: serverTimestamp() });
      marcas().set(id, { ...limpo, atualizado_por: email });
      msg('Salvo.');
      return true;
    } catch (e) { msg('Não foi possível salvar: ' + (e.code === 'permission-denied' ? 'seu usuário não tem permissão.' : e.message), true); return false; }
  }
  const gravarForn = (f, novo) => {
    const { atualizado_em, ...antes } = marcas().get(idDoc(f.nome)) || {};
    return gravar(idDoc(f.nome), { ...antes, tipo: 'qz', mes: mes(), q: q(), fornecedor: f.nome, ...novo });
  };

  function calcular() {
    const docs = new Map(docsPor((k, d) => d.tipo === 'qz' && d.mes === mes() && d.q === q()).map((d) => [chaveTexto(d.fornecedor), d]));
    const pagas = new Map();
    for (const d of docsPor((k, x) => x.tipo === 'qz' && x.foto && !(x.mes === mes() && x.q === q()))) {
      for (const v of d.foto.viagens) if (idCarga(v)) pagas.set(idCarga(v), d.q + 'ª ' + d.mes.slice(5) + '/' + d.mes.slice(0, 4));
    }
    fs = montarFornecedores(linhas, { mes: mes(), q: q(), regra: regra(), fixas: fixas(), docs, descontos: docsPor((k, d) => d.tipo === 'desc'), marca: marcaViagem, pagas: () => pagas });
  }
  const pend = (f) => {
    const p = [];
    if (f.fechado) return f.mudou ? ['a planilha mudou depois do fechamento (frete agora ' + R(f.freteAgora) + ')'] : p;
    if (!f.viagens.length && f.parcelas.length) p.push('parcela vencendo, mas sem viagens na quinzena');
    const n = [...f.avisos.values()].filter((a) => a.length).length;
    if (n) p.push(n + (n === 1 ? ' viagem para olhar' : ' viagens para olhar'));
    const dv = f.veiculos.filter((v) => v.conf.s === 'diverg').length;
    if (dv) p.push(dv + ' com divergência');
    return p;
  };

  function desenharTopo() {
    const { de, ate } = periodo(mes(), q());
    const T = (k) => soma(fs, (f) => f[k]);
    const vs = fs.flatMap((f) => f.veiculos.map((v) => f.fechado || v.conf.s === 'ok'));
    $('qz-periodo').textContent = nomeQ(mes(), q()) + ' · viagens de ' + br(de) + ' a ' + br(ate);
    const ind = {
      pagar: R(T('pagar')), nota: R(T('valorNota')), desc: R(T('desconto')), conf: vs.filter(Boolean).length + ' de ' + vs.length,
      notas: fs.filter((f) => f.nota).length + ' de ' + fs.length, fech: fs.filter((f) => f.fechado).length + ' de ' + fs.length,
    };
    raiz.querySelectorAll('[data-qz]').forEach((b) => { b.textContent = ind[b.dataset.qz]; });
    const tot = $('qz-total');
    if (tot) tot.innerHTML = `<td class="fq-l">Total</td><td>${vs.length}</td><td>${soma(fs, (f) => f.viagens.length)}</td><td>${R(T('frete'))}</td><td>${R(T('naNota'))}</td><td>${R(T('desconto'))}</td><td>${R(T('pagar'))}</td><td></td><td></td><td></td>`;
  }

  function desenhar() {
    if (!mes()) return;
    calcular();
    const dis = (f) => (admin && !f.fechado ? '' : ' disabled');
    $('qz-lista').innerHTML = fs.map((f, i) => {
      const okV = f.veiculos.filter((v) => v.conf.s === 'ok').length, p = pend(f);
      return `<tr class="${f.regra ? 'qz-verde' : ''}${aberto === f.nome ? ' qz-aberto' : ''}">
        <td class="fq-l"><button type="button" class="qz-nome" data-abrir="${i}" aria-expanded="${aberto === f.nome}">${esc(f.nome)}</button>${p.length ? `<small class="fq-warn">${esc(p.join(' · '))}</small>` : ''}</td>
        <td>${f.veiculos.length}</td><td>${f.viagens.length}</td><td>${R(f.frete)}</td><td>${f.naNota ? R(f.naNota) : '—'}</td><td>${f.desconto ? '−' + R(f.desconto) : '—'}</td><td><b>${R(f.pagar)}</b></td>
        <td class="fq-l"><input class="qz-in qz-nf" data-campo="nota" data-i="${i}" value="${esc(f.nota)}" aria-label="Número da nota de ${esc(f.nome)}"${dis(f)}></td>
        <td class="fq-l"><input class="qz-in" data-campo="obs" data-i="${i}" value="${esc(f.obs)}" aria-label="Observação de ${esc(f.nome)}"${dis(f)}></td>
        <td class="fq-l"><span class="qz-sit ${f.fechado ? 'ok' : ''}">${f.fechado ? 'Fechado' : okV + '/' + f.veiculos.length + ' conferidos'}</span></td></tr>`;
    }).join('') + (fs.length ? '<tr class="fq-tot" id="qz-total"></tr>' : '<tr><td class="fq-l" colspan="10">Nenhuma viagem de agregado nesta quinzena. Importe a planilha mais recente ou escolha outra quinzena.</td></tr>');
    desenharTopo();
    desenharDetalhe();
    desenharSalvos();
  }

  function desenharDetalhe() {
    const f = fs.find((x) => x.nome === aberto), el = $('qz-detalhe');
    el.hidden = !f;
    if (!f) return;
    const pode = admin && !f.fechado;
    const veic = f.veiculos.map((v, i) => {
      const linhasV = v.viagens.map((x) => {
        const av = f.avisos.get(x) || [];
        return `<tr><td class="fq-l">${br(x.data)}</td><td class="fq-l">${esc(x.carregamento || '—')}${x.agro ? '<small>Agro</small>' : ''}</td><td class="fq-l">${esc(x.rota)}${av.length ? `<small class="fq-warn">${esc(av.join(' · '))}</small>` : ''}</td>${v.fixa ? '' : `<td>${x.km_realizado == null ? '—' : N(x.km_realizado)}</td>`}<td>${x.pernoites || '—'}</td>${f.regra && !v.fixa && x.partes ? `<td>${R(x.partes.diaria)}</td><td>${R(x.partes.pernoite)}</td><td>${R(x.partes.km)}</td>` : ''}<td>${R(x.valor)}</td></tr>`;
      }).join('');
      const dif = cent(v.valor - v.painel);
      return `<article class="qz-veic"><header><div><h4>${esc(v.frota)}${v.fixa ? ' <span class="qz-tag">Diária fixa</span>' : ''}</h4><small>${esc(v.motoristas)}</small></div>
        <div class="qz-acoes"><select class="qz-in" data-sit="${i}" aria-label="Situação da conferência de ${esc(v.frota)}"${pode ? '' : ' disabled'}>${SITUACOES.map(([a, b]) => `<option value="${a}"${(v.conf.s || '') === a ? ' selected' : ''}>${b}</option>`).join('')}</select>
        <button type="button" class="btn-primario" data-img="${i}">Copiar imagem</button><button type="button" class="btn-sec" data-baixar="${i}">Baixar</button><button type="button" class="btn-sec" data-txt="${i}">Copiar texto</button></div></header>
        <div class="fq-scroll"><table class="fq-table"><thead><tr><th class="fq-l">Saída</th><th class="fq-l">Nº carga</th><th class="fq-l">Rota</th>${v.fixa ? '' : '<th>Km</th>'}<th>Pernoites</th>${f.regra && !v.fixa ? '<th>Diária</th><th>R$ pernoite</th><th>R$ km</th>' : ''}<th>${v.fixa ? 'Diária' : 'Valor'}</th></tr></thead><tbody>${linhasV}
        <tr class="fq-sub"><td class="fq-l" colspan="3">${v.viagens.length} ${v.viagens.length === 1 ? 'viagem' : 'viagens'}</td>${v.fixa ? '' : `<td>${N(v.km)}</td>`}<td>${v.pernoites || '—'}</td>${f.regra && !v.fixa ? `<td>${R(v.diaria)}</td><td>${R(v.vpern)}</td><td>${R(v.vkm)}</td>` : ''}<td>${R(v.valor)}</td></tr></tbody></table></div>
        ${f.regra && !v.fixa && Math.abs(dif) >= 1 ? `<p class="fq-warn">No painel de frota este veículo soma ${R(v.painel)}: diferença de ${R(dif)} para a regra.</p>` : ''}</article>`;
    }).join('');
    const aj = [
      ...f.ajustes.map((a, i) => `<li><span>${a.tipo === 'nota' ? 'Somado na nota' : 'Desconto'}: ${esc(a.motivo)}</span><b>${a.tipo === 'nota' ? '+' : '−'}${R(a.valor)}</b>${pode ? `<button type="button" class="btn-link" data-tirar="${i}">Tirar</button>` : ''}</li>`),
      ...f.parcelas.map((x) => `<li><span>Desconto parcelado: ${esc(x.motivo)} (${x.n} de ${x.de})</span><b>−${R(x.valor)}</b>${pode ? `<button type="button" class="btn-link" data-cancelar="${esc(x.id)}">Cancelar parcelamento</button>` : ''}</li>`),
    ].join('');
    el.innerHTML = `<div class="fq-cardhead"><h3>${esc(f.nome)}</h3><div>${admin ? (f.fechado ? `<span class="status-ok">Fechado em ${br(f.doc.fechado_em)} por ${esc(f.doc.fechado_por)}</span><button type="button" class="btn-sec" data-reabrir>Reabrir</button>` : '<button type="button" class="btn-primario" data-fechar>Fechar e salvar</button>') : ''}<button type="button" class="btn-sec" data-esconder>Recolher</button></div></div>
      ${veic}
      <div class="qz-pe"><section><h4>Ajustes</h4>${aj ? `<ul>${aj}</ul>` : '<p>Nenhum ajuste nesta quinzena.</p>'}
      ${pode ? `<form id="qz-aj" class="qz-form" novalidate><label>Tipo<select class="qz-in" name="tipo"><option value="nota">Somar na nota (ex.: descarga)</option><option value="desconto">Desconto só nesta quinzena</option><option value="parc">Desconto parcelado, uma vez por mês</option></select></label><label>Valor<input class="qz-in" name="valor" inputmode="decimal"></label><label class="qz-parc" hidden>Parcelas<input class="qz-in" name="parcelas" type="number" min="1" max="36" value="3"></label><label class="qz-motivo">Motivo<input class="qz-in" name="motivo"></label><button class="btn-sec">Incluir</button></form>` : ''}</section>
      <section><h4>Resumo</h4><dl><dt>Frete</dt><dd>${R(f.frete)}</dd>${f.agro ? `<dt>Nota Agroindustrial <input class="qz-in qz-nf" id="qz-nfagro" value="${esc(f.notaAgro)}" placeholder="nº" aria-label="Número da nota Agroindustrial"${pode ? '' : ' disabled'}></dt><dd>${R(f.agro)}</dd>` : ''}${f.naNota ? `<dt>Somado na nota</dt><dd>${R(f.naNota)}</dd>` : ''}<dt>Valor da nota${f.agro ? ' Mervil' : ''}</dt><dd>${R(f.valorNota)}</dd>${f.desconto ? `<dt>Descontos</dt><dd>−${R(f.desconto)}</dd>` : ''}<dt class="qz-g">A pagar${f.agro ? ' (as duas notas)' : ''}</dt><dd class="qz-g">${R(f.pagar)}</dd></dl></section></div>`;
  }

  function desenharSalvos() {
    const ds = docsPor((k, d) => d.tipo === 'qz' && d.foto).sort((a, b) => (b.mes + b.q).localeCompare(a.mes + a.q));
    const g = new Map();
    for (const d of ds) { const k = d.mes + '|' + d.q; if (!g.has(k)) g.set(k, []); g.get(k).push(d); }
    $('qz-salvos').innerHTML = [...g].map(([k, xs]) => {
      const [m, qq] = k.split('|');
      return `<tr><td class="fq-l">${nomeQ(m, qq)}</td><td>${xs.length}</td><td>${xs.filter((d) => d.nota).length}</td><td>${R(soma(xs, (d) => d.foto.pagar))}</td><td><button type="button" class="btn-sec" data-ver="${k}">Abrir</button></td></tr>`;
    }).join('') || '<tr><td class="fq-l" colspan="5">Nenhum fechamento salvo ainda.</td></tr>';
  }

  // ---------- imagem e texto para o WhatsApp ----------
  function imagem(f, v) {
    const cols = [['Saída', 0, 'l'], ['Nº carga', 130, 'l'], ['Rota', 250, 'l'], ['Km', 640, 'r'], ['Pernoites', 760, 'r'], [v.fixa ? 'Diária' : 'Valor', 920, 'r']];
    const semKm = (vals) => (v.fixa ? vals.map((z, i) => (i === 3 ? '' : z)) : vals);
    const H = 40, y0 = 190, W = 980, alt = y0 + H * (v.viagens.length + 2) + 80, c = document.createElement('canvas');
    c.width = W * 2; c.height = alt * 2;
    const x = c.getContext('2d'); x.scale(2, 2);
    const t = (s, px, py, a = 'left', fonte = '18px Arial', cor = '#232323', max) => { x.font = fonte; x.fillStyle = cor; x.textAlign = a; let z = String(s); if (max) while (x.measureText(z).width > max && z.length > 2) z = z.slice(0, -2) + '…'; x.fillText(z, px, py); };
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, alt);
    x.fillStyle = '#225B18'; x.fillRect(0, 0, W, 78); x.fillStyle = '#F4842D'; x.fillRect(0, 78, W, 4);
    t('Conferência de fretes', 30, 34, 'left', 'bold 24px Arial', '#fff'); t($('qz-periodo').textContent, 30, 62, 'left', '17px Arial', '#fff');
    t(v.frota, 30, 122, 'left', 'bold 24px Arial', '#225B18'); t(v.motoristas || f.nome, 30, 150, 'left', '17px Arial', '#555', 900);
    const cel = (vals0, y, fonte, cor, vals = semKm(vals0)) => cols.forEach(([, px, a], i) => t(vals[i], 30 + px, y + 26, a === 'r' ? 'right' : 'left', fonte, cor, i === 2 ? (v.fixa ? 400 : 330) : 0));
    x.fillStyle = '#225B18'; x.fillRect(20, y0 - 20, W - 40, H); cel(cols.map((k) => k[0]), y0 - 20, 'bold 17px Arial', '#fff');
    v.viagens.forEach((r, i) => {
      const y = y0 - 20 + H * (i + 1);
      if (i % 2) { x.fillStyle = '#F5F7F4'; x.fillRect(20, y, W - 40, H); }
      cel([br(r.data), r.carregamento || '—', r.rota, r.km_realizado == null ? '—' : N(r.km_realizado), r.pernoites || '—', R(r.valor)], y, '18px Arial');
    });
    const yt = y0 - 20 + H * (v.viagens.length + 1);
    x.fillStyle = '#E8F0E6'; x.fillRect(20, yt, W - 40, H + 4);
    cel(['Total', '', v.viagens.length + (v.viagens.length === 1 ? ' viagem' : ' viagens'), N(v.km), v.pernoites || '—', R(v.valor)], yt + 2, 'bold 19px Arial', '#225B18');
    t('Confira as viagens e responda OK ou informe a divergência.', 30, yt + H + 46, 'left', '17px Arial', '#555');
    // direto, sem toBlob: ele pode demorar segundos com o navegador ocupado
    const bin = atob(c.toDataURL('image/png').split(',')[1]);
    return new Blob([Uint8Array.from(bin, (ch) => ch.charCodeAt(0))], { type: 'image/png' });
  }
  const texto = (v) => [`*Conferência de fretes: ${v.frota}*`, $('qz-periodo').textContent, '',
    ...v.viagens.map((r) => `${br(r.data).slice(0, 5)} · ${r.rota}${r.carregamento ? ' · carga ' + r.carregamento : ''}${v.fixa || r.km_realizado == null ? '' : ' · ' + N(r.km_realizado) + ' km'}${r.pernoites ? ' · ' + r.pernoites + ' pernoite(s)' : ''} · ${R(r.valor)}`),
    '', `*Total: ${v.viagens.length} viagens${v.fixa ? '' : ' · ' + N(v.km) + ' km'} · ${R(v.valor)}*`, '', 'Confira e responda OK ou informe a divergência.'].join('\n');
  function baixar(blob, nome) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const nomeArq = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 _-]/g, '');
  const mudarSit = (f, v, s) => gravarForn(f, { conf: { ...(f.doc.conf || {}), [chaveTexto(v.frota)]: { s } } });
  const marcarEnviado = async (f, v) => { if (admin && !f.fechado && !v.conf.s) { if (await mudarSit(f, v, 'enviado')) desenhar(); } };

  // ---------- eventos ----------
  $('qz-lista').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-abrir]');
    if (!b) return;
    const f = fs[b.dataset.abrir];
    aberto = aberto === f.nome ? null : f.nome;
    desenhar();
    if (aberto) $('qz-detalhe').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('qz-lista').addEventListener('change', async (ev) => {
    const c = ev.target.dataset.campo; if (!c) return;
    const f = fs[ev.target.dataset.i], v = ev.target.value.trim();
    // não redesenha a tabela, para não perder o campo em que a pessoa está digitando
    if (await gravarForn(f, { [c]: v })) { f[c] = v; f.doc = marcas().get(idDoc(f.nome)); desenharTopo(); }
  });
  $('qz-detalhe').addEventListener('click', async (ev) => {
    const b = ev.target.closest('button'); const f = fs.find((x) => x.nome === aberto);
    if (!b || !f) return;
    const d = b.dataset;
    if ('esconder' in d) { aberto = null; desenhar(); return; }
    if (d.img || d.baixar) {
      const v = f.veiculos[d.img || d.baixar], arq = nomeArq('conferencia ' + v.frota + ' ' + mes() + ' ' + q() + 'a quinzena') + '.png';
      let copiou = false;
      if (d.img) {
        try { await Promise.race([navigator.clipboard.write([new ClipboardItem({ 'image/png': imagem(f, v) })]), new Promise((_, no) => setTimeout(() => no(new Error('demorou')), 3000))]); copiou = true; } catch (e) { copiou = false; }
      }
      if (!copiou) baixar(imagem(f, v), arq);
      await marcarEnviado(f, v);
      msg(copiou ? 'Imagem de ' + v.frota + ' copiada. Abra a conversa no WhatsApp e cole (Ctrl+V).' : 'Imagem de ' + v.frota + ' baixada.');
      return;
    }
    if (d.txt) {
      const v = f.veiculos[d.txt];
      try { await navigator.clipboard.writeText(texto(v)); } catch (e) { msg('O navegador não deixou copiar o texto.', true); return; }
      await marcarEnviado(f, v); msg('Texto de ' + v.frota + ' copiado.'); return;
    }
    if (d.tirar) { if (await gravarForn(f, { ajustes: f.ajustes.filter((_, i) => i !== Number(d.tirar)) })) desenhar(); return; }
    if (d.cancelar) {
      if (!confirm('Cancelar este parcelamento? As parcelas dos fechamentos já salvos não mudam.')) return;
      try { await deleteDoc(doc(db, 'fechamentos', d.cancelar)); marcas().delete(d.cancelar); msg('Parcelamento cancelado.'); desenhar(); } catch (e) { msg('Não foi possível cancelar: ' + e.message, true); }
      return;
    }
    if ('fechar' in d) {
      const falta = [];
      const nc = f.veiculos.filter((v) => v.conf.s !== 'ok').length;
      if (nc) falta.push(nc + ' veículo(s) sem conferência');
      if (!f.nota) falta.push('nota sem número');
      if (f.agro && !f.notaAgro) falta.push('nota Agroindustrial sem número');
      const nAv = [...f.avisos.values()].filter((a) => a.length).length;
      if (nAv) falta.push(nAv + ' viagem(ns) com aviso');
      if (falta.length && !confirm('Ainda falta: ' + falta.join(', ') + '. Fechar mesmo assim?')) return;
      const hoje = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
      if (await gravarForn(f, { foto: { viagens: f.viagens, parcelas: f.parcelas, pagar: f.pagar, frete: f.frete }, fechado_por: email, fechado_em: hoje })) { desenhar(); msg('Fechamento de ' + f.nome + ' salvo.'); }
      return;
    }
    if ('reabrir' in d) {
      if (!confirm('Reabrir o fechamento de ' + f.nome + '? Os valores voltam a ser calculados pela planilha atual.')) return;
      if (await gravarForn(f, { foto: null, fechado_por: null, fechado_em: null })) desenhar();
    }
  });
  $('qz-detalhe').addEventListener('change', async (ev) => {
    const f = fs.find((x) => x.nome === aberto), el = ev.target;
    if (el.dataset.sit !== undefined) { if (await mudarSit(f, f.veiculos[el.dataset.sit], el.value)) desenhar(); }
    else if (el.id === 'qz-nfagro') { if (await gravarForn(f, { nota_agro: el.value.trim() })) { f.notaAgro = el.value.trim(); f.doc = marcas().get(idDoc(f.nome)); } }
    else if (el.name === 'tipo') raiz.querySelector('.qz-parc').hidden = el.value !== 'parc';
  });
  $('qz-detalhe').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = fs.find((x) => x.nome === aberto), e = ev.target.elements;
    const valor = num(e.valor.value), motivo = e.motivo.value.trim(), parcelas = Number(e.parcelas.value);
    if (!(valor > 0) || !motivo) { msg('Preencha o valor e o motivo do ajuste.', true); return; }
    if (e.tipo.value === 'parc' && !(Number.isInteger(parcelas) && parcelas >= 1)) { msg('Informe a quantidade de parcelas.', true); return; }
    const ok = e.tipo.value === 'parc'
      ? await gravar('desc_' + Date.now(), { tipo: 'desc', fornecedor: f.nome, valor, parcelas, motivo, mes_ini: mes(), q: q() })
      : await gravarForn(f, { ajustes: [...f.ajustes, { tipo: e.tipo.value, valor, motivo }] });
    if (ok) desenhar();
  });
  $('qz-salvos').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-ver]'); if (!b) return;
    [$('qz-mes').value, $('qz-q').value] = b.dataset.ver.split('|'); aberto = null; desenhar(); raiz.scrollIntoView({ behavior: 'smooth' });
  });
  for (const id of ['qz-mes', 'qz-q']) $(id).addEventListener('change', () => { aberto = null; msg(''); desenhar(); });

  // regra do fornecedor pago por diária, pernoite e km (os valores ficam no banco, não no código)
  const formR = $('qz-regra');
  const encherRegra = () => {
    const r = regra() || {};
    formR.innerHTML = CAMPOS_REGRA.map(([k, n, t]) => `<div class="fq-field"><label for="qr-${k}">${n}</label><input id="qr-${k}" name="${k}" ${t === 'n' ? 'inputmode="decimal"' : ''} value="${esc(r[k] == null ? '' : t === 'n' ? String(r[k]).replace('.', ',') : r[k])}"></div>`).join('') + '<button class="btn-primario">Salvar regra</button>';
  };
  formR.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const o = { tipo: 'cfg' };
    for (const [k, , t] of CAMPOS_REGRA) o[k] = t === 'n' ? num(formR.elements[k].value) : formR.elements[k].value.trim();
    if (!o.fornecedor || !o.diaria || !o.km) { msg('Preencha pelo menos fornecedor, diária e valor do km.', true); return; }
    if (await gravar('cfg_regra', o)) desenhar();
  });

  const formF = $('qz-fixa');
  const encherFixa = () => { formF.elements.veiculos.value = fixas(); };
  formF.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (await gravar('cfg_fixa', { tipo: 'cfg', veiculos: formF.elements.veiculos.value.trim() })) desenhar();
  });

  // ---------- Excel no formato do controle ----------
  $('qz-excel').addEventListener('click', async () => {
    const bt = $('qz-excel'); bt.disabled = true;
    try {
      if (!window.ExcelJS) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js'; s.onload = ok; s.onerror = () => no(new Error('sem acesso ao gerador de Excel')); document.head.append(s); });
      baixar(new Blob([await planilha()]), 'fechamento agregados ' + mes() + ' ' + q() + 'a quinzena.xlsx');
      msg('Controle em Excel baixado.');
    } catch (e) { msg('Não foi possível gerar o Excel: ' + e.message, true); } finally { bt.disabled = false; }
  });
  async function planilha() {
    const wb = new window.ExcelJS.Workbook(), ws = wb.addWorksheet('Fechamento', { pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    const RS = '"R$" #,##0.00', cor = (c) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: c } });
    const pinta = (row, fundo, fonte, n) => { for (let i = 1; i <= n; i++) { const c = row.getCell(i); c.fill = cor(fundo); c.font = { bold: true, color: { argb: fonte } }; } };
    ws.columns = [14, 11, 12, 14, 12, 14, 12, 14, 16, 30].map((width) => ({ width }));
    const titulo = nomeQ(mes(), q()).toUpperCase(), subt = [];
    for (const f of fs.filter((x) => x.regra)) {
      const t = ws.addRow([f.nome + ' - ' + titulo]); ws.mergeCells(t.number, 1, t.number, 10); pinta(t, 'FF00843D', 'FFFFFFFF', 10); t.getCell(1).alignment = { horizontal: 'center' };
      pinta(ws.addRow(['Frota', 'Cargas', 'R$ cargas', 'Pernoites', 'R$ pernoite', 'Km', 'R$ km', 'Total', 'Painel', 'Observação']), 'FF00843D', 'FFFFFFFF', 10);
      const a = ws.rowCount + 1;
      for (const v of f.veiculos) {
        const n = ws.rowCount + 1, r = ws.addRow([v.frota, v.viagens.length, v.diaria, v.pernoites, v.vpern, v.km, v.vkm, { formula: `C${n}+E${n}+G${n}`, result: v.valor }, v.painel, v.conf.s === 'diverg' ? 'Divergência' : '']);
        [3, 5, 7, 8, 9].forEach((k) => { r.getCell(k).numFmt = RS; }); for (let i = 1; i <= 10; i++) r.getCell(i).fill = cor('FFD9EFDF');
      }
      const z = ws.rowCount, l = (nome, valor, nf) => { const r = ws.addRow([nome, '', '', '', '', '', '', valor, nf]); r.getCell(8).numFmt = RS; pinta(r, 'FFFFE699', 'FF000000', 10); return r.number; };
      const nt = l('Frete total', { formula: `SUM(H${a}:H${z})`, result: f.frete });
      const na = l('Agroindustrial', f.agro, f.notaAgro ? 'NF ' + f.notaAgro : ''), ns = l('Somado na nota', f.naNota);
      l('Nota Mervil', { formula: `H${nt}-H${na}+H${ns}`, result: f.valorNota }, f.nota ? 'NF ' + f.nota : '');
      const nd = l('Descontos', f.desconto); subt.push([`H${l('A pagar', { formula: `H${nt}+H${ns}-H${nd}`, result: f.pagar })}`, f.pagar]);
      ws.addRow([]);
    }
    pinta(ws.addRow(['Fornecedor', '', 'Viagens', 'Frete', 'Na nota', 'Valor da nota', 'Desconto', 'A pagar', 'Nota', 'Observação']), 'FF225B18', 'FFFFFFFF', 10);
    const a = ws.rowCount + 1, outros = fs.filter((x) => !x.regra);
    for (const f of outros) {
      const n = ws.rowCount + 1;
      const obs = [f.obs, ...f.ajustes.map((x) => x.motivo + ' ' + R(x.valor)), ...f.parcelas.map((x) => `${x.motivo} ${R(x.valor)} (${x.n} de ${x.de})`)].filter(Boolean).join('; ');
      const r = ws.addRow([f.nome, '', f.viagens.length, f.frete, f.naNota, { formula: `D${n}+E${n}`, result: f.valorNota }, f.desconto, { formula: `F${n}-G${n}`, result: f.pagar }, f.nota, obs]);
      ws.mergeCells(n, 1, n, 2); [4, 5, 6, 7, 8].forEach((k) => { r.getCell(k).numFmt = RS; });
    }
    const z = ws.rowCount, to = soma(outros, (f) => f.pagar);
    const r1 = ws.addRow(['Agregados', '', '', '', '', '', '', outros.length ? { formula: `SUM(H${a}:H${z})`, result: to } : 0]); pinta(r1, 'FF225B18', 'FFFFFFFF', 10); r1.getCell(8).numFmt = RS;
    const r2 = ws.addRow(['Geral ' + titulo.toLowerCase(), '', '', '', '', '', '', { formula: [`H${r1.number}`, ...subt.map((s) => s[0])].join('+'), result: cent(to + soma(subt, (s) => s[1])) }]); pinta(r2, 'FFFFD966', 'FF000000', 10); r2.getCell(8).numFmt = RS;
    const wv = wb.addWorksheet('Viagens');
    wv.columns = [28, 12, 12, 12, 28, 30, 10, 10, 14, 10, 14].map((width) => ({ width }));
    pinta(wv.addRow(['Fornecedor', 'Frota', 'Saída', 'Nº carga', 'Motorista', 'Rota', 'Km', 'Pernoites', 'Valor', 'Agro', 'Pagamento']), 'FF225B18', 'FFFFFFFF', 11);
    for (const f of fs) for (const v of f.viagens) { const r = wv.addRow([f.nome, v.frota, br(v.data), v.carregamento, v.motorista, v.rota, v.fixa ? null : v.km_realizado, v.pernoites, v.valor, v.agro ? 'sim' : '', v.fixa ? 'Diária fixa' : '']); r.getCell(9).numFmt = RS; }
    wv.views = [{ state: 'frozen', ySplit: 1 }];
    return wb.xlsx.writeBuffer();
  }

  window.dash.onData(() => {
    const d = window.dash.data('fretes');
    if (d.status !== 'ok') return;
    linhas = d.data;
    if (!raiz.hidden) { desenhar(); encherRegra(); encherFixa(); }
  });
  raiz.addEventListener('qz-abrir', () => { desenhar(); encherRegra(); encherFixa(); });
}
