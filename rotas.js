// Análise dos nomes de rota (aba Correções).
// Funções puras: recebem as linhas da base e devolvem os dados para a tela.

// chave para comparar nomes: sem acento, maiúsculas, só letras e números
export const chaveRota = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toUpperCase().replace(/[^A-Z0-9]/g, '');

function distancia(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  let ant = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(ant[j] + 1, cur[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    ant = cur;
  }
  return ant[b.length];
}

// Troca os nomes de rota pelas padronizações salvas ({ de, para }). Segue cadeias (A→B, B→C).
export function aplicarNomesRota(linhas, mapa) {
  if (!mapa.size) return;
  for (const r of linhas) {
    let nome = r.rota, voltas = 0;
    while (nome && mapa.has(nome) && voltas++ < 10) nome = mapa.get(nome);
    r.rota = nome;
  }
}

// Agrupa nomes que parecem a mesma rota:
// 1) iguais sem acento, espaço, hífen e pontuação (CANINDÉ = CANINDE, ARACAJU - JARDINS = ARACAJU JARDINS);
// 2) uma letra de diferença em nomes com 5+ letras (CANIDE x CANINDE, TAPORANGA x ITAPORANGA);
// 3) nome que é o começo de um único outro nome (PORTO x PORTO DA FOLHA).
// `separados` = listas de nomes que o usuário marcou como rotas diferentes.
export function acharNomesParecidos(linhas, separados = []) {
  const qtd = new Map();
  let semRota = [];
  for (const r of linhas) {
    if (!r.rota) { semRota.push(r); continue; }
    qtd.set(r.rota, (qtd.get(r.rota) || 0) + 1);
  }
  const nomes = [...qtd.keys()];
  const pai = new Map(nomes.map((n) => [n, n]));
  const raiz = (n) => { while (pai.get(n) !== n) n = pai.get(n); return n; };
  const juntar = (a, b) => { const x = raiz(a), y = raiz(b); if (x !== y) pai.set(x, y); };

  const chaves = nomes.map((n) => [n, chaveRota(n)]);
  for (let i = 0; i < chaves.length; i++) {
    for (let j = i + 1; j < chaves.length; j++) {
      if (parecido(chaves[i][1], chaves[j][1])) juntar(chaves[i][0], chaves[j][0]);
    }
  }
  // começo: só quando o nome é começo de um único outro grupo (ARACAJU é começo de vários e fica de fora)
  const gc = new Map();
  for (const [n, k] of chaves) { const r = raiz(n); if (!gc.has(r)) gc.set(r, new Set()); gc.get(r).add(k); }
  const pares = [];
  for (const [n, k] of chaves) {
    if (k.length < 4) continue;
    const alvos = [...gc].filter(([r, ks]) => r !== raiz(n) && [...ks].some((o) => o.length > k.length && o.startsWith(k)));
    if (alvos.length === 1) pares.push([n, alvos[0][0]]);
  }
  for (const [a, b] of pares) juntar(a, b);

  const grupos = new Map();
  for (const n of nomes) {
    const r = raiz(n);
    if (!grupos.has(r)) grupos.set(r, []);
    grupos.get(r).push({ nome: n, viagens: qtd.get(n) });
  }
  const jaSeparado = (lista) => separados.some((s) => lista.every((x) => s.includes(x.nome)));
  const resultado = [...grupos.values()]
    .filter((g) => g.length > 1 && !jaSeparado(g))
    .map((g) => {
      g.sort((a, b) => b.viagens - a.viagens || a.nome.localeCompare(b.nome));
      const alvo = g[0].nome;
      for (const x of g.slice(1)) Object.assign(x, relacao(x.nome, alvo, g.map((y) => y.nome)));
      return { nomes: g, sugerido: alvo };
    })
    .sort((a, b) => a.sugerido.localeCompare(b.sugerido));
  semRota = semRota.sort((a, b) => (b.data || '').localeCompare(a.data || ''));
  return { grupos: resultado, semRota };
}

const parecido = (ka, kb) => !!ka && !!kb && (ka === kb || (Math.min(ka.length, kb.length) >= 5 && distancia(ka, kb) === 1));

// Por que o nome entrou no grupo e se já vem marcado para padronizar.
// Nome mais comprido que o sugerido (ex.: "ARACAJU PRAIA - AGRO") pode ser outra rota: vem desmarcado.
export function relacao(nome, alvo, todos = [alvo]) {
  const k = chaveRota(nome), ka = chaveRota(alvo);
  if (k === ka) return { porque: 'mesmo nome com acento, espaço ou hífen diferente', marcado: true };
  if (todos.some((o) => o !== nome && parecido(k, chaveRota(o)))) return { porque: 'uma letra de diferença, parece erro de digitação', marcado: true };
  if (ka.startsWith(k)) return { porque: 'nome incompleto', marcado: true };
  if (k.startsWith(ka)) return { porque: 'nome com algo a mais, pode ser outra rota', marcado: false };
  return { porque: 'nome parecido', marcado: true };
}
