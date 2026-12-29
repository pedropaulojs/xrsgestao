const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
/* =====================================================================
   CAMADA DE DADOS — substitui google.script.run / SpreadsheetApp / DriveApp
   A tela continua chamando api('nome', ...args); cada "rota" abaixo usa supabase-js.
   Segurança: só a chave pública (anon) é usada. Quem decide o que cada pessoa pode
   ler/gravar é o RLS do Postgres (veja supabase/02_rls.sql), não este arquivo.
   ===================================================================== */
const APPCFG = window.APP_CONFIG || {};
if (!APPCFG.SUPABASE_URL || !APPCFG.SUPABASE_ANON_KEY || /COLE_/.test(APPCFG.SUPABASE_URL + APPCFG.SUPABASE_ANON_KEY)) {
  document.addEventListener('DOMContentLoaded', () => { document.body.innerHTML = '<p style="font:16px sans-serif;padding:24px">Edite o arquivo <b>config.js</b> com SUPABASE_URL e SUPABASE_ANON_KEY.</p>'; });
  throw new Error('config.js não preenchido');
}
const sb = window.supabase.createClient(APPCFG.SUPABASE_URL, APPCFG.SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

const DB = {
  TZ: 'America/Maceio',
  TAB: { LANC: 'lancamentos', ENS: 'ensacamento', ENT: 'entregas', LOC: 'locais', DIA: 'diario', CRED: 'credores' },
  KEYS: {
    LANC: ['nr','data','natureza','valor','tipo','origem','destino','historico','finalidade','forma','prazo','dataPagto','juros','pago','quando','valorPago','obs','obs2','credor','anexos'],
    CRED: ['credor','tipo','valorInicial','jurosAm','vencimento','obs','inicio','meses'],
    DIA:  ['data','quem','comQuem','acao','providenciado','obs'],
    LOC:  ['localizacao','municipio','responsavel','previsto','ajuste','obs','origem'],
    ENT:  ['data','responsavel','localizacao','municipio','saida','pesoCarga','pesoSaco','destino','obs'],
    ENS:  ['data','equipe','ensacador','localizacao','municipio','sacos','valorSaco','total','saida','fardosQtd','fardosValor','fardosTotal','outras','dataPagto','modalidade','obs1','obs2']
  },
  HEAD: {
    LANC: ['NR','DATA','NATUREZA','VALOR','TIPO','ORIGEM','DESTINO','HISTÓRICO','FINALIDADE','FORMA','PRAZO','DATA PAGTO','JUROS A.M (%)','PAGO?','QUANDO?','VALOR PAGO','OBS.','OBS 2','CREDOR (ABATE DA DÍVIDA)','ANEXOS (arquivos)'],
    CRED: ['CREDOR','TIPO','DÍVIDA INICIAL (R$)','JUROS A.M (%)','VENCIMENTO','OBS','INÍCIO DOS JUROS','MESES DE JUROS (VAZIO = AUTOMÁTICO)'],
    DIA:  ['DATA','QUEM','COM QUEM','AÇÃO','PROVIDENCIADO (S/N)','OBS'],
    LOC:  ['LOCALIZAÇÃO','MUNICÍPIO','RESPONSÁVEL','PREVISTO (SACOS)','AJUSTE (SACOS)','OBS','ORIGEM DO SACO'],
    ENT:  ['DATA','RESPONSÁVEL','LOCALIZAÇÃO','MUNICÍPIO','SACOS (SAÍDA)','PESO DA CARGA (KG)','PESO POR SACO (KG)','DESTINO','OBS'],
    ENS:  ['DATA','EQUIPE','ENSACADOR / DESCRIÇÃO','LOCALIZAÇÃO','MUNICÍPIO','SACOS','R$/SACO','TOTAL R$','SAÍDA (SACOS)','FARDOS QTD','R$/FARDO','FARDOS TOTAL','OUTRAS DESPESAS','DATA PAGTO','MODALIDADE','OBS 1','OBS 2']
  },
  DATAS: ['data','dataPagto','quando','vencimento','inicio'],
  FAT: {
    KEYS: ['sentido','ordem','data','numero','emissaoPropria','valor','qtd','qtdMilho','qtdSorgo','doc','ie','codParte','parte','endereco','municipio','cep','lancado','codNota','produto','anexos','situacao','dataPagto','dataLiberacao','qtdEntregues','valorEntregues','qtdAtestados','valorAtestados','qtdIncremento','valorIncremento'],
    TEXTO: ['numero','doc','ie','codParte','cep','codNota','ordem'],
    SORGO_SE_PROPRIA: 30,
    INCREMENTO: 0.2
  },
  PADRAO: { nome: 'XRS', subtitulo: 'Controle Financeiro', tema: 'claro', prefixoRepasse: 'XRS', prefixoSilo: 'SILO', diasAlerta: 7,
            tipos: [{ nome: 'Despesa', efeito: 'debito', base: true }, { nome: 'Receita', efeito: 'credito', base: true }] },
  ESCRITA_ADMIN: { importarDados: 1, backupAgora: 1 }
};
const snake = k => k.replace(/[A-Z]/g, m => '_' + m.toLowerCase());
const camel = c => c.replace(/_([a-z])/g, (_, m) => m.toUpperCase());

/* ---------- utilitários (portados do Code.gs) ---------- */
const vazio_ = v => v === '' || v === null || v === undefined;
const norm_ = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
function num_(v) {
  if (typeof v === 'number') return v;
  if (vazio_(v)) return 0;
  let s = String(v).trim().replace(/[^\d,.\-]/g, '');
  if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
  else if (!/^-?\d+\.\d{1,2}$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return isNaN(n) ? 0 : n;
}
const hojeISO_ = () => new Date().toLocaleDateString('sv-SE', { timeZone: DB.TZ });
function dataISO_(x) {
  if (vazio_(x)) return null;
  const s = String(x).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) { let a = Number(m[3]); if (a < 100) a += 2000; return a + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[1]).padStart(2, '0'); }
  return null;
}
const limparTipo_ = t => String(t === null || t === undefined ? '' : t).trim().replace(/\s*[–-]\s*$/, '');
const tipoNorm_ = t => norm_(limparTipo_(t));
const chaveLocal_ = s => { const k = norm_(s); return k === 'SUPORTE' ? 'SUPORTE AGRICOLA' : k; };
const chaveEquipe_ = s => norm_(s).replace(/^CARREGO\s*[–-]?\s*/, '').trim();
const r2_ = x => Math.round(x * 100) / 100;
function erroAmigavel_(e) {
  const msg = (e && e.message) || String(e);
  if (e && e.code === '42501' || /row-level security|permission denied/i.test(msg)) return new Error('Seu perfil não permite esta operação.');
  if (e && e.code === '23505') return new Error('Já existe um registro igual (valor duplicado).');
  if (e && e.code === '23503') return new Error('Este registro está em uso por outro cadastro e não pode ser removido.');
  if (e && e.code === '23514') return new Error('Algum valor informado é inválido: ' + (e.details || msg));
  return new Error(msg);
}
async function q_(promessa) {
  const r = await promessa;
  if (r.error) throw erroAmigavel_(r.error);
  return r.data;
}
async function todos_(tabela, select, ordem) {
  const out = []; const passo = 1000;
  for (let ini = 0; ; ini += passo) {
    let req = sb.from(tabela).select(select || '*').range(ini, ini + passo - 1);
    (ordem || ['id']).forEach(o => { req = req.order(o, { ascending: true }); });
    const lote = await q_(req);
    out.push.apply(out, lote);
    if (lote.length < passo) break;
  }
  return out;
}

/* ---------- configuração (tipos, prefixos) ---------- */
let CONF_CACHE_ = null;
async function conf_() {
  if (CONF_CACHE_) return CONF_CACHE_;
  const r = await q_(sb.from('app_config').select('*').eq('id', true).maybeSingle());
  CONF_CACHE_ = r ? { nome: r.nome, subtitulo: r.subtitulo, tema: r.tema, prefixoRepasse: r.prefixo_repasse, prefixoSilo: r.prefixo_silo,
                      diasAlerta: r.dias_alerta, tipos: (r.tipos && r.tipos.length) ? r.tipos : DB.PADRAO.tipos } : Object.assign({}, DB.PADRAO);
  return CONF_CACHE_;
}
const efeito_ = (c, nat) => { const n = norm_(nat); const t = c.tipos.filter(x => norm_(x.nome) === n)[0]; return t ? t.efeito : (n === 'RECEITA' ? 'credito' : 'debito'); };
const psilo_ = c => norm_(c.prefixoSilo);
const pxrs_ = c => norm_(c.prefixoRepasse).replace(/\s+/g, '');
const ehXRS_ = (c, x) => { const d = norm_(x.destino).replace(/\s+/g, ''); return d.indexOf(pxrs_(c)) === 0 || tipoNorm_(x.tipo).indexOf('CONTRIBUICAO ' + pxrs_(c)) === 0; };

/* ---------- leitura/gravação genéricas ---------- */
function linhaParaObj_(k, r) {
  const o = { _row: r.id };
  DB.KEYS[k].forEach(key => {
    let v = (k === 'LANC' && key === 'credor') ? (r.credores ? r.credores.credor : '') : r[snake(key)];
    o[key] = (v === null || v === undefined) ? '' : v;
  });
  return o;
}
async function ler_(k) {
  const sel = k === 'LANC' ? '*, credores(credor)' : '*';
  return (await todos_(DB.TAB[k], sel)).map(r => linhaParaObj_(k, r));
}
async function credorCanon_(nome) {
  const n = norm_(nome); if (!n) return null;
  const todosCred = await q_(sb.from('credores').select('id,credor'));
  return todosCred.filter(x => norm_(x.credor) === n)[0] || null;
}
async function validarCredor_(nome) {
  nome = String(nome === null || nome === undefined ? '' : nome).trim();
  if (!nome) return null;
  const c = await credorCanon_(nome);
  if (!c) throw new Error('O credor "' + nome + '" não está cadastrado. Cadastre-o na aba Credores.');
  return c;
}
function fatAnexos_(s) { return String(s || '').split('|').map(x => x.trim()).filter(x => /^[A-Za-z0-9_-]{15,}~[^|~]{1,120}$/.test(x)).join('|'); }

async function addLista_(nome, valor) {
  valor = String(valor || '').trim(); if (!valor) return;
  const r = await sb.from('listas').insert({ lista: nome, valor: valor.toUpperCase(), ordem: 5000 });
  if (r.error && r.error.code !== '23505' && r.error.code !== '42501') console.warn('lista:', r.error.message);
}
async function garantirLocal_(nome, mun, resp) {
  nome = String(nome || '').trim(); if (!nome) return;
  const k = chaveLocal_(nome);
  const locs = await q_(sb.from('locais').select('id,localizacao'));
  if (locs.some(x => chaveLocal_(x.localizacao) === k)) return;
  const r = await sb.from('locais').insert({ localizacao: nome, municipio: mun || null, responsavel: resp || null, origem: 'Produção' });
  if (r.error && r.error.code !== '23505') throw erroAmigavel_(r.error);
}

/* normaliza e valida (portado de preparar_) → objeto pronto para gravar (colunas snake_case) */
async function preparar_(k, o, c) {
  o = Object.assign({}, o);
  const out = {};
  if (k === 'LANC') {
    if (!o.data) throw new Error('Informe a data.');
    if (!(num_(o.valor) > 0)) throw new Error('Informe um valor maior que zero.');
    if (!c.tipos.some(t => norm_(t.nome) === norm_(o.natureza))) o.natureza = 'Despesa';
    const cr = await validarCredor_(o.credor);
    o.valor = num_(o.valor);
    ['juros', 'valorPago', 'prazo'].forEach(x => { o[x] = vazio_(o[x]) ? null : num_(o[x]); });
    o.anexos = fatAnexos_(o.anexos);
    if (o.prazo !== null) o.prazo = Math.round(o.prazo);
    const n = norm_(o.pago);
    o.pago = (n === 'SIM' || n === 'S') ? 'SIM' : (n === 'NAO' || n === 'N') ? 'NÃO' : null;
    DB.KEYS.LANC.filter(x => x !== 'nr' && x !== 'credor').forEach(x => { out[snake(x)] = o[x]; });
    out.credor_id = cr ? cr.id : null;
  } else if (k === 'ENS') {
    if (!o.data) throw new Error('Informe a data.');
    ['sacos', 'valorSaco', 'saida', 'fardosQtd', 'fardosValor', 'outras'].forEach(x => { o[x] = num_(o[x]); });
    o.total = r2_(o.sacos * o.valorSaco);
    o.fardosTotal = r2_(o.fardosQtd * o.fardosValor);
    DB.KEYS.ENS.forEach(x => { out[snake(x)] = o[x]; });
  } else if (k === 'ENT') {
    if (!o.data) throw new Error('Informe a data.');
    o.saida = num_(o.saida);
    if (!(o.saida > 0)) throw new Error('Informe a quantidade de sacos.');
    o.pesoCarga = num_(o.pesoCarga);
    o.pesoSaco = o.pesoCarga > 0 ? r2_(o.pesoCarga / o.saida) : null;
    o.pesoCarga = o.pesoCarga > 0 ? o.pesoCarga : null;
    DB.KEYS.ENT.forEach(x => { out[snake(x)] = o[x]; });
  } else if (k === 'DIA') {
    if (!o.data) throw new Error('Informe a data.');
    if (!String(o.acao || '').trim()) throw new Error('Descreva a ação.');
    o.providenciado = norm_(o.providenciado).charAt(0) === 'S' ? 'S' : 'N';
    DB.KEYS.DIA.forEach(x => { out[snake(x)] = o[x]; });
  } else if (k === 'CRED') {
    o.credor = String(o.credor || '').trim();
    if (o.credor.length < 2) throw new Error('Informe o nome do credor.');
    o.valorInicial = vazio_(o.valorInicial) ? 0 : num_(o.valorInicial);
    if (o.valorInicial < 0) throw new Error('A dívida inicial não pode ser negativa.');
    o.jurosAm = vazio_(o.jurosAm) ? null : num_(o.jurosAm);
    if (o.jurosAm !== null && (o.jurosAm < 0 || o.jurosAm > 100)) throw new Error('Informe os juros ao mês entre 0 e 100 (%).');
    o.meses = vazio_(o.meses) ? null : num_(o.meses);
    if (o.meses !== null && (o.meses < 0 || o.meses > 600)) throw new Error('Informe os meses de juros (0 a 600) ou deixe vazio para cálculo automático.');
    o.tipo = String(o.tipo || '').trim() || 'Pessoa';
    DB.KEYS.CRED.forEach(x => { out[snake(x)] = o[x]; });
  } else if (k === 'LOC') {
    if (!String(o.localizacao || '').trim()) throw new Error('Informe o nome da localização.');
    o.localizacao = String(o.localizacao).trim();
    o.previsto = vazio_(o.previsto) ? null : num_(o.previsto);
    o.ajuste = vazio_(o.ajuste) ? null : num_(o.ajuste);
    o.origem = norm_(o.origem).indexOf('COMPRA') >= 0 ? 'Compra' : 'Produção';
    DB.KEYS.LOC.forEach(x => { out[snake(x)] = o[x]; });
  }
  Object.keys(out).forEach(col => {
    if (DB.DATAS.map(snake).indexOf(col) >= 0) out[col] = dataISO_(out[col]);
    else if (out[col] === '' || out[col] === undefined) out[col] = null;
  });
  return out;
}

/* ---------- rotas ---------- */
const ROTAS = {};

ROTAS.setup = async () => 'ok';

ROTAS.getListas = async () => {
  const [ls, loc, cred] = await Promise.all([todos_('listas', 'lista,valor,ordem,id', ['ordem', 'id']), ler_('LOC'),
    q_(sb.from('credores').select('credor').order('credor'))]);
  const res = {};
  ls.forEach(x => { (res[x.lista] = res[x.lista] || []).push(x.valor); });
  res['LOCALIZAÇÕES'] = loc.map(x => x.localizacao).filter(Boolean);
  res._CREDORES = cred.map(x => x.credor);
  res._LOCAIS = loc.map(x => ({ localizacao: x.localizacao, municipio: x.municipio, responsavel: x.responsavel }));
  return res;
};

ROTAS.salvarLancamento = async l => {
  const c = await conf_();
  const row = await preparar_('LANC', l, c);
  const r = await q_(sb.from('lancamentos').insert(row).select('nr').single());
  const ef = efeito_(c, l.natureza);
  await addLista_(ef === 'credito' ? 'CATEGORIAS RECEITA' : 'CATEGORIAS DESPESA', l.tipo);
  await addLista_('ORIGENS', l.origem); await addLista_('DESTINOS', l.destino);
  await addLista_('FINALIDADES', l.finalidade); await addLista_('HISTÓRICOS', l.historico);
  return { nr: r.nr };
};
ROTAS.salvarEnsacamento = async e => {
  const c = await conf_();
  await q_(sb.from('ensacamento').insert(await preparar_('ENS', e, c)));
  await addLista_('EQUIPES', e.equipe); await garantirLocal_(e.localizacao, e.municipio, e.equipe);
  await addLista_('ENSACADORES', e.ensacador); await addLista_('MUNICÍPIOS', e.municipio);
  return { ok: true };
};
ROTAS.salvarEntrega = async e => {
  const c = await conf_();
  await q_(sb.from('entregas').insert(await preparar_('ENT', e, c)));
  await garantirLocal_(e.localizacao, e.municipio, e.responsavel);
  await addLista_('DESTINOS ENTREGA', e.destino); await addLista_('MUNICÍPIOS', e.municipio);
  return { ok: true };
};
ROTAS.salvarLocal = async l => {
  const c = await conf_();
  const row = await preparar_('LOC', l, c);
  const k = chaveLocal_(l.localizacao);
  const achado = (await q_(sb.from('locais').select('id,localizacao'))).filter(x => chaveLocal_(x.localizacao) === k)[0];
  if (achado) await q_(sb.from('locais').update(row).eq('id', achado.id));
  else await q_(sb.from('locais').insert(row));
  await addLista_('MUNICÍPIOS', l.municipio);
  return { ok: true };
};
ROTAS.salvarDiario = async o => { await q_(sb.from('diario').insert(await preparar_('DIA', o, await conf_()))); return { ok: true }; };
ROTAS.salvarCredor = async o => {
  const row = await preparar_('CRED', o, await conf_());
  const ja = (await q_(sb.from('credores').select('credor'))).some(x => norm_(x.credor) === norm_(row.credor));
  if (ja) throw new Error('Já existe um credor com esse nome.');
  await q_(sb.from('credores').insert(row));
  return { ok: true };
};

ROTAS.atualizarLinha = async (k, row, o) => {
  if (!DB.TAB[k]) throw new Error('Aba inválida.');
  const c = await conf_();
  if (k === 'CRED') {
    const n2 = norm_(o.credor);
    if ((await q_(sb.from('credores').select('id,credor'))).some(x => x.id !== Number(row) && norm_(x.credor) === n2)) throw new Error('Já existe um credor com esse nome.');
  }
  const linha = await preparar_(k, o, c);
  const r = await q_(sb.from(DB.TAB[k]).update(linha).eq('id', Number(row)).select('id'));
  if (!r.length) throw new Error('Linha não encontrada. Atualize a tela e tente de novo.');
  if (k === 'ENS') await garantirLocal_(o.localizacao, o.municipio, o.equipe);
  if (k === 'ENT') await garantirLocal_(o.localizacao, o.municipio, o.responsavel);
  return true;
};
ROTAS.excluirLinha = async (k, row) => {
  if (!DB.TAB[k]) throw new Error('Aba inválida.');
  if (k === 'CRED') {
    const q = await sb.from('lancamentos').select('id', { count: 'exact', head: true }).eq('credor_id', Number(row));
    if (q.count > 0) throw new Error('Este credor tem ' + q.count + ' lançamento(s) vinculado(s). Desvincule-os (ou renomeie o credor) antes de excluir.');
  }
  const r = await q_(sb.from(DB.TAB[k]).delete().eq('id', Number(row)).select('id'));
  if (!r.length) throw new Error('Linha não encontrada (ou sem permissão).');
  return true;
};
ROTAS.marcarPago = async row => {
  const l = await q_(sb.from('lancamentos').select('valor').eq('id', Number(row)).single());
  await q_(sb.from('lancamentos').update({ pago: 'SIM', quando: hojeISO_(), valor_pago: l.valor }).eq('id', Number(row)));
  return true;
};
ROTAS.getPlanilha = async k => {
  if (!DB.TAB[k]) throw new Error('Aba inválida.');
  return { head: DB.HEAD[k], keys: DB.KEYS[k], linhas: await ler_(k), url: APPCFG.SUPABASE_URL };
};

/* ----- credores ----- */
function mesesEntre_(iniISO, fimISO) {
  const a = new Date(String(iniISO).substring(0, 10) + 'T12:00:00'), b = new Date(fimISO + 'T12:00:00');
  if (isNaN(a.getTime()) || isNaN(b.getTime())) return 0;
  return Math.max(0, Math.round((b - a) / 86400000 / 30 * 100) / 100);
}
ROTAS.getCredores = async () => {
  const c = await conf_();
  const [cred, lanc] = await Promise.all([ler_('CRED'), ler_('LANC')]);
  const hoje = hojeISO_(), mapa = {};
  cred.forEach(x => { mapa[norm_(x.credor)] = { _row: x._row, credor: x.credor, tipo: x.tipo, valorInicial: num_(x.valorInicial), jurosAm: x.jurosAm, vencimento: x.vencimento,
    obs: x.obs, inicio: x.inicio, mesesFixos: x.meses, novos: 0, pagos: 0, pagosJuros: 0, pendente: 0, qtd: 0 }; });
  const extrato = {};
  lanc.forEach(x => {
    const k = norm_(x.credor); if (!k || !mapa[k]) return;
    const o = mapa[k], v = num_(x.valor), ef = efeito_(c, x.natureza), naoPago = norm_(x.pago) === 'NAO';
    const ehJuros = tipoNorm_(x.tipo).indexOf('JURO') >= 0;
    o.qtd++;
    let efeitoDivida = 0;
    if (!naoPago && ef === 'credito') { o.novos += v; efeitoDivida = v; }
    else if (!naoPago && ef === 'debito') { o.pagos += v; if (ehJuros) o.pagosJuros += v; efeitoDivida = -v; }
    else if (naoPago && ef === 'debito') o.pendente += v;
    (extrato[o.credor] = extrato[o.credor] || []).push({ _row: x._row, data: x.data, natureza: x.natureza, valor: v, historico: x.historico, tipo: limparTipo_(x.tipo), pago: x.pago, efeito: efeitoDivida, ehJuros: ehJuros });
  });
  Object.keys(extrato).forEach(k => extrato[k].sort((a, b) => String(b.data).localeCompare(String(a.data)) || b._row - a._row));
  const lista = Object.keys(mapa).map(k => {
    const o = mapa[k];
    o.capital = r2_(o.valorInicial + o.novos);
    const taxa = o.jurosAm === '' ? 0 : num_(o.jurosAm);
    o.taxa = taxa;
    const fixo = !(o.mesesFixos === '' || o.mesesFixos === null || o.mesesFixos === undefined);
    o.meses = fixo ? num_(o.mesesFixos) : (o.inicio ? mesesEntre_(o.inicio, hoje) : 0);
    o.mesesAuto = !fixo;
    o.juros = r2_(o.capital * taxa / 100 * o.meses);
    o.totalDevido = r2_(o.capital + o.juros);
    o.saldo = r2_(o.totalDevido - o.pagos);
    o.pct = o.totalDevido > 0 ? Math.max(0, Math.min(100, Math.round(o.pagos / o.totalDevido * 100))) : null;
    return o;
  }).sort((a, b) => b.saldo - a.saldo);
  const soma = f => r2_(lista.reduce((s, o) => s + f(o), 0));
  return { credores: lista, extrato: extrato, totais: { inicial: soma(o => o.valorInicial), novos: soma(o => o.novos), capital: soma(o => o.capital), juros: soma(o => o.juros),
    totalDevido: soma(o => o.totalDevido), pagos: soma(o => o.pagos), pagosJuros: soma(o => o.pagosJuros), saldo: soma(o => o.saldo), pendente: soma(o => o.pendente) } };
};
ROTAS.vincularPagamentos = async () => {
  const c = await conf_();
  const nomes = {}; (await q_(sb.from('credores').select('id,credor'))).forEach(x => { nomes[norm_(x.credor)] = x; });
  const lista = await ler_('LANC');
  let vinc = 0, valor = 0; const sem = {};
  for (const x of lista) {
    if (efeito_(c, x.natureza) !== 'debito' || tipoNorm_(x.tipo).indexOf('JURO') < 0 || String(x.credor || '').trim()) continue;
    const cr = nomes[norm_(x.destino)];
    if (cr) { await q_(sb.from('lancamentos').update({ credor_id: cr.id }).eq('id', x._row)); vinc++; valor += num_(x.valor); }
    else { const d = String(x.destino || '').trim() || '(sem destino)'; sem[d] = sem[d] || { destino: d, qtd: 0, valor: 0 }; sem[d].qtd++; sem[d].valor += num_(x.valor); }
  }
  return { vinculados: vinc, valor: r2_(valor), semCredor: Object.keys(sem).map(k => sem[k]) };
};
ROTAS.cadastrarCredores = async () => { throw new Error('Cadastro automático a partir da planilha foi removido. Importe o CSV de credores pelo Supabase (veja o README) ou use o botão de novo credor.'); };
ROTAS.importarDados = async () => { throw new Error('Importação por link do Drive foi removida. Importe os CSVs pelo Supabase (veja o README, seção "Importar CSVs").'); };
ROTAS.importarFaturamento = ROTAS.importarDados;

/* ----- configurações e tipos ----- */
ROTAS.getConfig = async () => Object.assign({}, await conf_());
ROTAS.salvarConfig = async o => {
  const p = DB.PADRAO;
  const limpo = (v, padrao, max) => (String(v || '').trim().slice(0, max || 40)) || padrao;
  const c = { nome: limpo(o.nome, p.nome), subtitulo: limpo(o.subtitulo, p.subtitulo, 60), tema: o.tema === 'escuro' ? 'escuro' : 'claro',
    prefixoRepasse: limpo(o.prefixoRepasse, p.prefixoRepasse, 20).toUpperCase(), prefixoSilo: limpo(o.prefixoSilo, p.prefixoSilo, 20).toUpperCase(),
    diasAlerta: Math.max(0, Math.min(90, Math.round(num_(o.diasAlerta)))) };
  if (c.prefixoRepasse.length < 2 || c.prefixoSilo.length < 2) throw new Error('Os prefixos precisam ter pelo menos 2 letras.');
  await q_(sb.from('app_config').update({ nome: c.nome, subtitulo: c.subtitulo, tema: c.tema, prefixo_repasse: c.prefixoRepasse, prefixo_silo: c.prefixoSilo, dias_alerta: c.diasAlerta }).eq('id', true));
  CONF_CACHE_ = null;
  return await conf_();
};
async function salvarTipos_(lista) { await q_(sb.from('app_config').update({ tipos: lista }).eq('id', true)); CONF_CACHE_ = null; return lista; }
ROTAS.addTipo = async (nome, efeito) => {
  nome = String(nome || '').trim();
  if (nome.length < 2 || nome.length > 30) throw new Error('O nome do tipo precisa ter de 2 a 30 caracteres.');
  if (['debito', 'credito', 'neutro'].indexOf(efeito) < 0) throw new Error('Escolha o efeito do tipo no saldo.');
  const t = (await conf_()).tipos.slice();
  if (t.some(x => norm_(x.nome) === norm_(nome))) throw new Error('Já existe um tipo com esse nome.');
  t.push({ nome: nome, efeito: efeito, base: false });
  return salvarTipos_(t);
};
ROTAS.removerTipo = async nome => {
  const t = (await conf_()).tipos.slice();
  const alvo = t.filter(x => norm_(x.nome) === norm_(nome))[0];
  if (!alvo) throw new Error('Tipo não encontrado.');
  if (alvo.base) throw new Error('Os tipos Despesa e Receita são fixos e não podem ser removidos.');
  const usados = (await ler_('LANC')).filter(x => norm_(x.natureza) === norm_(nome)).length;
  if (usados > 0) throw new Error('Há ' + usados + ' lançamento(s) com esse tipo. Altere-os antes de remover.');
  return salvarTipos_(t.filter(x => x !== alvo));
};

/* ----- opções (listas) ----- */
ROTAS.addOpcao = async (nome, valor) => {
  valor = String(valor || '').trim(); if (!valor) throw new Error('Digite o texto da opção.');
  const itens = await q_(sb.from('listas').select('valor').eq('lista', nome));
  if (itens.some(x => norm_(x.valor) === norm_(valor))) throw new Error('Essa opção já existe.');
  await q_(sb.from('listas').insert({ lista: nome, valor: valor, ordem: 5000 }));
  return true;
};
ROTAS.removerOpcao = async (nome, valor) => {
  const itens = await q_(sb.from('listas').select('id,valor').eq('lista', nome));
  const ids = itens.filter(x => norm_(x.valor) === norm_(valor)).map(x => x.id);
  if (ids.length) await q_(sb.from('listas').delete().in('id', ids));
  return true;
};
ROTAS.renomearOpcao = async (nome, antigo, novo) => {
  novo = String(novo || '').trim(); if (!novo) throw new Error('Digite o novo texto.');
  return await q_(sb.rpc('renomear_opcao', { p_lista: nome, p_antigo: antigo, p_novo: novo }));
};
ROTAS.resetarListas = async () => await q_(sb.rpc('resetar_listas'));

/* ----- controle, estoque e dashboards (portados do Code.gs) ----- */
async function resumoSacos_() {
  const e = await ler_('ENS');
  let sacosEns = 0, mo = 0, fardos = 0, outras = 0;
  e.forEach(x => { sacosEns += num_(x.sacos); mo += num_(x.total); fardos += num_(x.fardosTotal); outras += num_(x.outras); });
  const t = (await ROTAS.getEstoque()).totais;
  return { produzidos: t.produzido, comprados: t.comprado, saidas: t.entregue, saldoSacos: t.saldo, maoObra: mo, fardos: fardos, outras: outras, custoEnsac: sacosEns ? mo / sacosEns : 0 };
}
ROTAS.getControle = async () => {
  const c = await conf_();
  const l = await ler_('LANC');
  const hoje = hojeISO_();
  let rec = 0, des = 0, neutro = 0, frete = 0, carrego = 0, aquisicao = 0, silo = 0, contrib = 0, contribQtd = 0, semCat = 0, semCatQtd = 0, aPagar = 0;
  const porDest = {}, porCatXrs = {}, pend = [];
  l.forEach(x => {
    const v = num_(x.valor), ef = efeito_(c, x.natureza);
    if (ef === 'credito') { rec += v; return; }
    if (ef === 'neutro') { neutro += v; return; }
    des += v;
    const t = tipoNorm_(x.tipo);
    if (!t) { semCat += v; semCatQtd++; }
    if (t.indexOf(psilo_(c)) === 0) { silo += v; if (t.indexOf('TRANSPORTE') > 0) frete += v; if (t.indexOf('CARREGO') > 0) carrego += v; if (t.indexOf('AQUISICAO') > 0) aquisicao += v; }
    if (ehXRS_(c, x)) {
      contrib += v; contribQtd++;
      const d = String(x.destino || '').trim().toUpperCase() || '(sem destino)'; porDest[d] = (porDest[d] || 0) + v;
      const ct = limparTipo_(x.tipo) || '(sem categoria)'; porCatXrs[ct] = (porCatXrs[ct] || 0) + v;
    }
    if (norm_(x.pago) === 'NAO') {
      const val = num_(x.valorPago) || v; aPagar += val;
      pend.push({ _row: x._row, data: x.data, destino: x.destino, tipo: limparTipo_(x.tipo), valor: val, dataPagto: x.dataPagto, atrasado: !!x.dataPagto && String(x.dataPagto) < hoje });
    }
  });
  pend.sort((a, b) => String(a.dataPagto || '9999').localeCompare(String(b.dataPagto || '9999')));
  l.sort((a, b) => String(a.data).localeCompare(String(b.data)) || a._row - b._row);
  let divida = 0, nCred = 0, jurosCred = 0;
  try { const cr = await ROTAS.getCredores(); divida = cr.totais.saldo; nCred = cr.credores.length; jurosCred = cr.totais.juros; } catch (e) { divida = 0; }
  const sacos = await resumoSacos_();
  const totalSacos = sacos.produzidos + sacos.comprados;
  return {
    atualizado: new Date().toLocaleString('pt-BR', { timeZone: DB.TZ, day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ''),
    ind: Object.assign({ reembolso: rec, desembolso: des, neutro: neutro, dividaCredores: divida, jurosCredores: jurosCred, nCredores: nCred, saldo: rec - des, frete: frete, carrego: carrego, aquisicao: aquisicao,
      siloTotal: silo, custoTotalSaco: totalSacos ? silo / totalSacos : 0, contribuicao: contrib, contribuicaoQtd: contribQtd,
      contribuicaoDest: Object.keys(porDest).map(k => ({ nome: k, valor: porDest[k] })).sort((a, b) => b.valor - a.valor),
      contribuicaoCat: Object.keys(porCatXrs).map(k => ({ nome: k, valor: porCatXrs[k] })).sort((a, b) => b.valor - a.valor),
      semCategoria: semCat, semCategoriaQtd: semCatQtd, aPagar: aPagar, aPagarQtd: pend.length }, sacos),
    pendentes: pend.slice(0, 12),
    linhas: l
  };
};
ROTAS.getEstoque = async () => {
  const [locRows, ens, ent] = await Promise.all([ler_('LOC'), ler_('ENS'), ler_('ENT')]);
  const L = {};
  const obter = (nome, mun, resp) => {
    const k = chaveLocal_(nome) || '(SEM LOCAL)';
    if (!L[k]) L[k] = { nome: String(nome || '').trim() || '(sem localização)', municipio: '', responsavel: '', previsto: 0, ajuste: 0, produzido: 0, saidaEns: 0, saidaEnt: 0, temEnt: false, row: null, compra: false };
    if (!L[k].municipio && mun) L[k].municipio = mun;
    if (!L[k].responsavel && resp) L[k].responsavel = resp;
    return L[k];
  };
  locRows.forEach(x => { const o = obter(x.localizacao, x.municipio, x.responsavel); o.previsto = num_(x.previsto); o.ajuste = num_(x.ajuste); o.row = x._row; o.compra = norm_(x.origem).indexOf('COMPRA') >= 0; });
  const ehRetirada = x => norm_(x.ensacador).indexOf('RETIRADA') >= 0 && num_(x.sacos) > 0 && !(num_(x.saida) > 0);
  const porEquipe = {};
  ens.forEach(x => {
    const o = obter(x.localizacao, x.municipio, x.equipe);
    if (ehRetirada(x)) return;
    const s = num_(x.sacos); o.produzido += s;
    const ek = chaveEquipe_(x.equipe);
    if (ek && s > 0) { porEquipe[ek] = porEquipe[ek] || {}; const lk = chaveLocal_(x.localizacao); porEquipe[ek][lk] = (porEquipe[ek][lk] || 0) + s; }
  });
  const principal = {};
  Object.keys(porEquipe).forEach(ek => { const m = porEquipe[ek]; principal[ek] = Object.keys(m).sort((a, b) => m[b] - m[a])[0]; });
  const tem = o => o && (o.produzido + o.ajuste) > 0 && !o.compra;
  const resolver = (nome, resp, mun) => {
    const k = chaveLocal_(nome);
    if (L[k] && tem(L[k])) return L[k];
    const p = principal[chaveEquipe_(resp)];
    if (p && L[p]) return L[p];
    return obter(nome, mun, resp);
  };
  ens.forEach(x => {
    const s = num_(x.sacos), sd = num_(x.saida);
    if (ehRetirada(x)) resolver(x.localizacao, x.equipe, x.municipio).saidaEns += s;
    else if (sd > 0) resolver(x.localizacao, x.equipe, x.municipio).saidaEns += sd;
  });
  ent.forEach(x => { const o = resolver(x.localizacao, x.responsavel, x.municipio); o.saidaEnt += num_(x.saida); o.temEnt = true; });
  const locais = Object.keys(L).map(k => {
    const o = L[k];
    o.entregue = o.temEnt ? o.saidaEnt : o.saidaEns;
    o.total = o.produzido + o.ajuste;
    if (o.compra) o.total = Math.max(o.total, o.entregue);
    o.saldo = o.total - o.entregue;
    return o;
  }).filter(o => o.total || o.entregue || o.previsto).sort((a, b) => b.total - a.total);
  const soma = f => locais.reduce((s, o) => s + f(o), 0);
  ent.sort((a, b) => String(b.data).localeCompare(String(a.data)) || b._row - a._row);
  return { locais: locais, entregas: ent, locRows: locRows,
    totais: { previsto: soma(o => o.previsto), produzido: soma(o => o.compra ? 0 : o.total), comprado: soma(o => o.compra ? o.total : 0), entregue: soma(o => o.compra ? 0 : o.entregue),
      entregueCompra: soma(o => o.compra ? o.entregue : 0), saldo: soma(o => o.saldo), sacosEnt: ent.reduce((s, x) => s + num_(x.saida), 0), pesoEnt: ent.reduce((s, x) => s + num_(x.pesoCarga), 0) } };
};
const dentro_ = (d, ini, fim) => { d = String(d || ''); if (!d) return !ini && !fim; return (!ini || d >= ini) && (!fim || d <= fim); };
function agrupar_(arr, fkey, fval) {
  const m = {};
  arr.forEach(x => { const k = fkey(x) || '(sem informação)'; m[k] = (m[k] || 0) + fval(x); });
  return Object.keys(m).map(k => ({ nome: k, valor: Math.round(m[k] * 100) / 100 })).sort((a, b) => b.valor - a.valor);
}
ROTAS.getDashboard = async (aba, ini, fim) => {
  const c = await conf_();
  if (aba === 'ENT') {
    const t = (await ler_('ENT')).filter(x => dentro_(x.data, ini, fim));
    const sacos = t.reduce((s, x) => s + num_(x.saida), 0), peso = t.reduce((s, x) => s + num_(x.pesoCarga), 0);
    const comPeso = t.filter(x => num_(x.pesoCarga) > 0), sacosComPeso = comPeso.reduce((s, x) => s + num_(x.saida), 0);
    const dia = agrupar_(t, x => x.data, x => num_(x.saida)).sort((a, b) => a.nome.localeCompare(b.nome));
    return { aba: 'ENT',
      cards: [{ t: 'Entregas (carregos)', v: t.length, f: 'n' }, { t: 'Sacos entregues', v: sacos, f: 'n' }, { t: 'Peso total (kg)', v: peso, f: 'n' },
              { t: 'Peso médio por saco (kg)', v: sacosComPeso ? comPeso.reduce((s, x) => s + num_(x.pesoCarga), 0) / sacosComPeso : 0, f: 'n' }],
      graficos: [{ id: 'g1', tipo: 'bar', titulo: 'Sacos por destino', dados: agrupar_(t, x => x.destino, x => num_(x.saida)) },
        { id: 'g2', tipo: 'doughnut', titulo: 'Peso entregue por destino (kg)', dados: agrupar_(t, x => x.destino, x => num_(x.pesoCarga)).filter(x => x.valor > 0) },
        { id: 'g3', tipo: 'line', titulo: 'Sacos entregues por dia', dados: dia },
        { id: 'g4', tipo: 'bar', titulo: 'Sacos por localização de origem', dados: agrupar_(t, x => x.localizacao, x => num_(x.saida)) }] };
  }
  if (aba === 'ENS') {
    const e = (await ler_('ENS')).filter(x => dentro_(x.data, ini, fim));
    const prod = e.reduce((s, x) => s + num_(x.sacos), 0), saida = e.reduce((s, x) => s + num_(x.saida), 0), mo = e.reduce((s, x) => s + num_(x.total), 0);
    const fardos = e.reduce((s, x) => s + num_(x.fardosTotal), 0), outras = e.reduce((s, x) => s + num_(x.outras), 0);
    const dia = agrupar_(e.filter(x => num_(x.sacos) > 0), x => x.data, x => num_(x.sacos)).sort((a, b) => a.nome.localeCompare(b.nome));
    return { aba: 'ENS',
      cards: [{ t: 'Sacos produzidos', v: prod, f: 'n' }, { t: 'Sacos retirados', v: saida, f: 'n' }, { t: 'Saldo de sacos', v: prod - saida, f: 'n' }, { t: 'Mão de obra (R$)', v: mo, f: 'r' },
        { t: 'Custo médio / saco', v: prod ? mo / prod : 0, f: 'r' }, { t: 'Fardos e barbantes (R$)', v: fardos, f: 'r' }, { t: 'Outras despesas (R$)', v: outras, f: 'r' }, { t: 'Registros', v: e.length, f: 'n' }],
      graficos: [{ id: 'g1', tipo: 'bar', titulo: 'Sacos por equipe', dados: agrupar_(e, x => x.equipe, x => num_(x.sacos)).filter(x => x.valor > 0) },
        { id: 'g2', tipo: 'doughnut', titulo: 'Custo de mão de obra por equipe (R$)', dados: agrupar_(e, x => x.equipe, x => num_(x.total)).filter(x => x.valor > 0) },
        { id: 'g3', tipo: 'bar', titulo: 'Sacos por município', dados: agrupar_(e, x => x.municipio, x => num_(x.sacos)).filter(x => x.valor > 0).slice(0, 12) },
        { id: 'g4', tipo: 'line', titulo: 'Produção diária de sacos', dados: dia },
        { id: 'g5', tipo: 'bar', titulo: 'Retiradas por localização', dados: agrupar_(e, x => x.localizacao, x => num_(x.saida)).filter(x => x.valor > 0) }] };
  }
  const l = (await ler_('LANC')).filter(x => dentro_(x.data, ini, fim));
  const des = l.filter(x => efeito_(c, x.natureza) === 'debito'), rec = l.filter(x => efeito_(c, x.natureza) === 'credito');
  const td = des.reduce((s, x) => s + num_(x.valor), 0), tr = rec.reduce((s, x) => s + num_(x.valor), 0);
  const pend = des.filter(x => ['NAO', 'NÃO'].indexOf(String(x.pago).toUpperCase()) >= 0);
  const meses = {};
  l.forEach(x => {
    const m = String(x.data).substring(0, 7) || 's/d'; meses[m] = meses[m] || { d: 0, r: 0 };
    const ef = efeito_(c, x.natureza);
    if (ef === 'credito') meses[m].r += num_(x.valor); else if (ef === 'debito') meses[m].d += num_(x.valor);
  });
  const ordMes = Object.keys(meses).sort();
  const porDia = {};
  l.forEach(x => { const d = String(x.data); porDia[d] = (porDia[d] || 0) + ({ credito: 1, debito: -1, neutro: 0 }[efeito_(c, x.natureza)] || 0) * num_(x.valor); });
  let acc = 0;
  const acum = Object.keys(porDia).sort().map(d => { acc += porDia[d]; return { nome: d, valor: Math.round(acc * 100) / 100 }; });
  return { aba: 'LANC',
    cards: [{ t: 'Créditos / receitas (reembolso)', v: tr, f: 'r', cls: 'cred' }, { t: 'Despesas (desembolso)', v: td, f: 'r' }, { t: 'Saldo', v: tr - td, f: 'r' }, { t: 'Lançamentos', v: l.length, f: 'n' },
      { t: 'Pendentes de pagamento', v: pend.length, f: 'n' }, { t: 'Valor pendente (R$)', v: pend.reduce((s, x) => s + num_(x.valor), 0), f: 'r' }],
    graficos: [
      { id: 'g1', tipo: 'bar', titulo: 'Despesas por categoria', dados: agrupar_(des, x => limparTipo_(x.tipo), x => num_(x.valor)).slice(0, 12) },
      { id: 'g2', tipo: 'doughnut', titulo: 'Participação das despesas', dados: agrupar_(des, x => limparTipo_(x.tipo), x => num_(x.valor)).slice(0, 8) },
      { id: 'g3', tipo: 'barmulti', titulo: 'Receitas x Despesas por mês', labels: ordMes, series: [{ nome: 'Créditos (receitas)', dados: ordMes.map(m => meses[m].r) }, { nome: 'Despesas', dados: ordMes.map(m => meses[m].d) }] },
      { id: 'g4', tipo: 'line', titulo: 'Saldo acumulado', dados: acum },
      { id: 'g5', tipo: 'bar', titulo: 'Maiores destinos (despesas)', dados: agrupar_(des, x => x.destino, x => num_(x.valor)).slice(0, 10) },
      { id: 'g6', tipo: 'bar', titulo: 'Repasses às contas XRS (por conta)', dados: agrupar_(des.filter(x => ehXRS_(c, x)), x => String(x.destino || '').trim().toUpperCase(), x => num_(x.valor)) },
      { id: 'g8', tipo: 'doughnut', titulo: 'Repasses às contas XRS (por categoria)', dados: agrupar_(des.filter(x => ehXRS_(c, x)), x => limparTipo_(x.tipo) || '(sem categoria)', x => num_(x.valor)) },
      { id: 'g7', tipo: 'bar', titulo: 'Custos do silo por categoria', dados: agrupar_(des.filter(x => tipoNorm_(x.tipo).indexOf(psilo_(c)) === 0), x => limparTipo_(x.tipo), x => num_(x.valor)) }],
    pendentes: pend.sort((a, b) => String(a.dataPagto).localeCompare(String(b.dataPagto))).slice(0, 15).map(x => ({ data: x.data, destino: x.destino, tipo: x.tipo, valor: x.valor, dataPagto: x.dataPagto })) };
};

/* ----- faturamento (notas de entrada e saída) ----- */
const fatNorm_ = s => String(s === null || s === undefined ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
const fatTxt_ = s => String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim();
const fatVazio_ = v => v === null || v === undefined || String(v).trim() === '';
function fatNum_(v) {
  if (typeof v === 'number') return isNaN(v) ? 0 : v;
  let s = String(v === null || v === undefined ? '' : v).replace(/[^\d,.\-]/g, '');
  if (!s) return 0;
  if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s); return isNaN(n) ? 0 : n;
}
function fatSimNao_(v) { const n = fatNorm_(v); if (n === 'S' || n === 'SIM') return 'SIM'; if (n === 'N' || n === 'NAO') return 'NÃO'; return ''; }
const fatId_ = v => typeof v === 'number' ? (isFinite(v) ? String(Math.round(v)) : '') : fatTxt_(v);
const fatArred_ = x => (x === '' || x === null || x === undefined) ? '' : Math.floor(Number(x) + 0.5);
const fatChave_ = o => [fatNorm_(o.sentido), fatNorm_(o.numero), fatNorm_(o.codParte)].join('|');
function fatLinhaObj_(r) {
  const o = { _row: r.id };
  DB.FAT.KEYS.forEach(k => { let v = r[snake(k)]; v = (v === null || v === undefined) ? '' : v; o[k] = DB.FAT.TEXTO.indexOf(k) >= 0 ? fatId_(v) : v; });
  return o;
}
const fatLer_ = async () => (await todos_('faturamento', '*')).map(fatLinhaObj_);
function fatPreparar_(o, row, existentes) {
  o = Object.assign({}, o);
  const entrada = fatNorm_(o.sentido).indexOf('SAIDA') !== 0;
  o.sentido = entrada ? 'Entrada' : 'Saída';
  const d = dataISO_(o.data);
  if (!d) throw new Error('Informe a data.');
  o.data = d;
  o.numero = fatTxt_(o.numero).replace(/[^0-9A-Za-z\-\/\.]/g, '');
  if (!o.numero) throw new Error(entrada ? 'Informe o nº da nota.' : 'Informe o número da nota.');
  o.valor = fatVazio_(o.valor) ? 0 : fatNum_(o.valor);
  if (o.valor < 0) throw new Error('O valor não pode ser negativo.');
  o.qtd = fatVazio_(o.qtd) ? '' : fatNum_(o.qtd);
  if (o.qtd !== '' && o.qtd < 0) throw new Error('A quantidade não pode ser negativa.');
  o.codParte = fatId_(o.codParte);
  const dl = fatVazio_(o.dataLiberacao) ? '' : dataISO_(o.dataLiberacao);
  if (!fatVazio_(o.dataLiberacao) && !dl) throw new Error('Data de liberação inválida.');
  o.dataLiberacao = dl;
  o.situacao = fatSimNao_(o.situacao);
  const dp = fatVazio_(o.dataPagto) ? '' : dataISO_(o.dataPagto);
  if (!fatVazio_(o.dataPagto) && !dp) throw new Error('Data de pagamento inválida.');
  if (dp && o.situacao === 'NÃO') throw new Error('Para informar a data de pagamento, marque a nota como ' + (entrada ? 'paga' : 'liquidada') + ' (SIM).');
  if (dp && !o.situacao) o.situacao = 'SIM';
  o.dataPagto = dp;
  if (entrada) {
    o.ordem = fatVazio_(o.ordem) ? '' : fatId_(o.ordem);
    o.emissaoPropria = fatSimNao_(o.emissaoPropria); o.lancado = fatSimNao_(o.lancado);
    o.qtdMilho = fatVazio_(o.qtdMilho) ? '' : fatNum_(o.qtdMilho); o.qtdSorgo = fatVazio_(o.qtdSorgo) ? '' : fatNum_(o.qtdSorgo);
    o.qtd = fatArred_(o.qtd); o.qtdMilho = fatArred_(o.qtdMilho); o.qtdSorgo = fatArred_(o.qtdSorgo);
    if (o.qtd !== '' && o.qtd > 0 && o.qtdMilho === '' && o.qtdSorgo === '' && o.emissaoPropria) {
      const pSorgo = o.emissaoPropria === 'SIM' ? DB.FAT.SORGO_SE_PROPRIA / 100 : 0;
      o.qtdSorgo = fatArred_(o.qtd * pSorgo); o.qtdMilho = o.qtd - o.qtdSorgo;
    }
    let soma = (Number(o.qtdMilho) || 0) + (Number(o.qtdSorgo) || 0);
    if (o.qtd === '' && soma > 0) o.qtd = soma;
    else if (o.qtd !== '' && soma > 0 && Math.abs(o.qtd - soma) > 1) throw new Error('Milho + sorgo (' + soma + ') não bate com a quantidade total (' + o.qtd + ').');
    else if (o.qtd !== '' && soma > 0 && soma !== o.qtd) { o.qtdMilho = o.qtd - (Number(o.qtdSorgo) || 0); soma = o.qtd; }
    o.doc = fatTxt_(o.doc);
    const dd = o.doc.replace(/\D/g, '');
    if (dd && dd.length !== 11 && dd.length !== 14) throw new Error('CPF tem 11 números e CNPJ tem 14 (informados: ' + dd.length + ').');
    o.ie = fatTxt_(o.ie); o.parte = fatTxt_(o.parte); o.endereco = fatTxt_(o.endereco); o.municipio = fatTxt_(o.municipio); o.cep = fatTxt_(o.cep);
    if (o.cep && o.cep.replace(/\D/g, '').length !== 8) throw new Error('O CEP tem 8 números.');
    o.codNota = ''; o.produto = '';
    ['qtdEntregues', 'valorEntregues', 'qtdAtestados', 'valorAtestados', 'qtdIncremento', 'valorIncremento'].forEach(k => { o[k] = ''; });
  } else {
    o.codNota = fatId_(o.codNota); o.produto = fatTxt_(o.produto);
    ['ordem', 'emissaoPropria', 'qtdMilho', 'qtdSorgo', 'doc', 'ie', 'parte', 'endereco', 'municipio', 'cep', 'lancado'].forEach(k => { o[k] = ''; });
    ['qtdEntregues', 'qtdAtestados', 'qtdIncremento'].forEach(k => {
      o[k] = fatVazio_(o[k]) ? '' : fatArred_(fatNum_(o[k]));
      if (o[k] !== '' && o[k] < 0) throw new Error('A quantidade de sacos não pode ser negativa.');
    });
    ['valorEntregues', 'valorAtestados', 'valorIncremento'].forEach(k => {
      o[k] = fatVazio_(o[k]) ? '' : fatNum_(o[k]);
      if (o[k] !== '' && o[k] < 0) throw new Error('O valor não pode ser negativo.');
    });
    if (o.qtdIncremento === '') {
      const base = (o.qtdAtestados !== '' && o.qtdAtestados > 0) ? o.qtdAtestados : o.qtdEntregues;
      if (base !== '' && base > 0) o.qtdIncremento = fatArred_(base * (1 + DB.FAT.INCREMENTO));
    }
  }
  o.anexos = fatAnexos_(o.anexos);
  const dup = (existentes || []).filter(x => x._row !== row && fatChave_(x) === fatChave_(o))[0];
  if (dup) throw new Error('A nota nº ' + o.numero + ' (' + o.sentido + ') já está cadastrada.');
  const out = {};
  DB.FAT.KEYS.forEach(k => { const v = o[k]; out[snake(k)] = (v === '' || v === undefined) ? null : v; });
  return out;
}
ROTAS.getFaturamento = async () => ({ linhas: await fatLer_(), regras: { sorgoSePropria: DB.FAT.SORGO_SE_PROPRIA } });
ROTAS.salvarFat = async o => { await q_(sb.from('faturamento').insert(fatPreparar_(o, 0, await fatLer_()))); return { ok: true }; };
ROTAS.atualizarFat = async (row, o) => {
  row = Number(row);
  const r = await q_(sb.from('faturamento').update(fatPreparar_(o, row, await fatLer_())).eq('id', row).select('id'));
  if (!r.length) throw new Error('Linha inválida. Atualize a tela e tente de novo.');
  return { ok: true };
};
ROTAS.excluirFat = async row => {
  const r = await q_(sb.from('faturamento').delete().eq('id', Number(row)).select('id'));
  if (!r.length) throw new Error('Linha inválida. Atualize a tela e tente de novo.');
  return { ok: true };
};
ROTAS.fatSituacao = async (row, situacao, data) => {
  const sim = fatSimNao_(situacao) === 'SIM';
  let d = null;
  if (sim) { d = fatVazio_(data) ? hojeISO_() : dataISO_(data); if (!d) throw new Error('Data de pagamento inválida. Use o formato 24/12/2026.'); }
  const r = await q_(sb.from('faturamento').update({ situacao: sim ? 'SIM' : 'NÃO', data_pagto: d }).eq('id', Number(row)).select('id'));
  if (!r.length) throw new Error('Linha inválida. Atualize a tela e tente de novo.');
  return { ok: true };
};

/* ----- anexos (Supabase Storage, bucket privado "anexos") ----- */
ROTAS.salvarAnexo = async (nome, mime, base64) => {
  mime = String(mime || '').toLowerCase();
  if (!/^(application\/pdf|image\/(jpeg|jpg|png|webp|heic|heif|gif)|text\/xml|application\/xml)$/.test(mime)) throw new Error('Tipo de arquivo não aceito. Envie PDF, foto (JPG/PNG) ou XML.');
  base64 = String(base64 || '');
  if (!base64) throw new Error('Arquivo vazio.');
  if (base64.length * 0.75 > 8 * 1024 * 1024) throw new Error('Arquivo muito grande (máximo 8 MB).');
  const limpo = String(nome || 'arquivo').replace(/[\\\/:*?"<>|~]/g, '_').replace(/\s+/g, ' ').trim().substring(0, 90) || 'arquivo';
  const bin = atob(base64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const id = crypto.randomUUID();
  const { data: { user } } = await sb.auth.getUser();
  const seguro = limpo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._-]/g, '_');
  const caminho = user.id + '/' + id + '_' + seguro;
  const up = await sb.storage.from('anexos').upload(caminho, new Blob([bytes], { type: mime }), { contentType: mime, upsert: false });
  if (up.error) throw erroAmigavel_(up.error);
  const ins = await sb.from('anexos').insert({ id: id, caminho: caminho, nome: limpo, mime: mime, tamanho: bytes.length });
  if (ins.error) { await sb.storage.from('anexos').remove([caminho]); throw erroAmigavel_(ins.error); }
  return { id: id, nome: limpo, url: '' };
};
const URL_ANEXO = {
  ehUuid: id => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id)),
  async assinada(id) {
    const a = await q_(sb.from('anexos').select('caminho').eq('id', id).maybeSingle());
    if (!a) throw new Error('Anexo não encontrado.');
    const r = await sb.storage.from('anexos').createSignedUrl(a.caminho, 300);
    if (r.error) throw erroAmigavel_(r.error);
    return r.data.signedUrl;
  }
};


/* ----- controle de faturamento (notas x datas de liberação) ----- */
ROTAS.getCFat = async () => {
  const [notas, datas, libs] = await Promise.all([todos_('cf_notas', '*'), todos_('cf_datas', '*', ['ordem', 'id']), todos_('cf_liberacoes', '*', ['nota_id', 'data_id'])]);
  const lib = {}, pend = {};
  libs.forEach(l => {
    (lib[l.nota_id] = lib[l.nota_id] || {})[l.data_id] = Number(l.valor) || 0;
    if (l.liberado === false) (pend[l.nota_id] = pend[l.nota_id] || {})[l.data_id] = true;
  });
  return {
    notas: notas.map(n => ({ id: n.id, nrNf: n.nr_nf, cliente: n.cliente || '', emissao: n.emissao || '', valor: Number(n.valor) || 0, obs: n.obs || '', destaque: !!n.destaque })),
    datas: datas.map(d => ({ id: d.id, data: d.data || '', titulo: d.titulo || 'A LIBERAR', ordem: d.ordem || 0 })),
    lib: lib,
    pend: pend
  };
};
function cfCampos_(o) {
  const out = {};
  if ('nrNf' in o) { out.nr_nf = String(o.nrNf || '').trim(); if (!out.nr_nf) throw new Error('Informe o NR NF.'); }
  if ('cliente' in o) out.cliente = String(o.cliente || '').trim() || null;
  if ('emissao' in o) {
    const d = vazio_(o.emissao) ? null : dataISO_(o.emissao);
    if (!vazio_(o.emissao) && !d) throw new Error('Data de emissão inválida.');
    out.emissao = d;
  }
  if ('valor' in o) { out.valor = vazio_(o.valor) ? 0 : num_(o.valor); if (out.valor < 0) throw new Error('O valor não pode ser negativo.'); }
  if ('obs' in o) out.obs = String(o.obs || '').trim() || null;
  if ('destaque' in o) out.destaque = !!o.destaque;
  return out;
}
ROTAS.salvarCFatNota = async o => {
  const row = cfCampos_(Object.assign({ nrNf: '', cliente: '', emissao: '', valor: 0, obs: '' }, o));
  const r = await q_(sb.from('cf_notas').insert(row).select('id').single());
  return { id: r.id };
};
ROTAS.atualizarCFatNota = async (id, campos) => {
  const r = await q_(sb.from('cf_notas').update(cfCampos_(campos || {})).eq('id', Number(id)).select('id'));
  if (!r.length) throw new Error('Nota não encontrada. Atualize a tela e tente de novo.');
  return { ok: true };
};
ROTAS.excluirCFatNota = async id => {
  const r = await q_(sb.from('cf_notas').delete().eq('id', Number(id)).select('id'));
  if (!r.length) throw new Error('Nota não encontrada (ou sem permissão).');
  return { ok: true };
};
ROTAS.addCFatData = async () => {
  const ds = await q_(sb.from('cf_datas').select('ordem'));
  const ordem = ds.reduce((m, x) => Math.max(m, x.ordem || 0), 0) + 1;
  const r = await q_(sb.from('cf_datas').insert({ titulo: 'A LIBERAR', data: null, ordem: ordem }).select('id').single());
  return { id: r.id };
};
ROTAS.atualizarCFatData = async (id, data) => {
  const d = vazio_(data) ? null : dataISO_(data);
  if (!vazio_(data) && !d) throw new Error('Data inválida.');
  const r = await sb.from('cf_datas').update({ data: d }).eq('id', Number(id)).select('id');
  if (r.error) throw (r.error.code === '23505' ? new Error('Já existe uma coluna com essa data.') : erroAmigavel_(r.error));
  if (!r.data.length) throw new Error('Coluna não encontrada. Atualize a tela.');
  return { ok: true };
};
ROTAS.excluirCFatData = async id => {
  const r = await q_(sb.from('cf_datas').delete().eq('id', Number(id)).select('id'));
  if (!r.length) throw new Error('Coluna não encontrada (ou sem permissão).');
  return { ok: true };
};
ROTAS.salvarCFatLib = async (notaId, dataId, valor) => {
  const v = vazio_(valor) ? 0 : num_(valor);
  if (v < 0) throw new Error('O valor não pode ser negativo.');
  const nid = Number(notaId), did = Number(dataId);
  if (v === 0) { await q_(sb.from('cf_liberacoes').delete().eq('nota_id', nid).eq('data_id', did)); return { ok: true }; }
  const ex = await q_(sb.from('cf_liberacoes').select('nota_id').eq('nota_id', nid).eq('data_id', did));
  if (ex.length) { await q_(sb.from('cf_liberacoes').update({ valor: v }).eq('nota_id', nid).eq('data_id', did)); return { ok: true }; }
  const col = await q_(sb.from('cf_datas').select('data').eq('id', did));
  if (!col.length) throw new Error('Coluna não encontrada. Atualize a tela.');
  const hoje = new Date().toISOString().slice(0, 10);
  await q_(sb.from('cf_liberacoes').insert({ nota_id: nid, data_id: did, valor: v, liberado: !!col[0].data && col[0].data <= hoje }));
  return { ok: true };
};
// acha (ou cria) a coluna da data; sem data = coluna "A LIBERAR"
async function cfColuna_(data) {
  const iso = vazio_(data) ? null : dataISO_(data);
  if (!vazio_(data) && !iso) throw new Error('Data inválida.');
  const ds = await q_(sb.from('cf_datas').select('*'));
  const ex = iso ? ds.filter(d => d.data === iso)[0] : ds.filter(d => !d.data).sort((x, y) => (x.ordem || 0) - (y.ordem || 0))[0];
  if (ex) return ex.id;
  const ordem = ds.reduce((m, x) => Math.max(m, x.ordem || 0), 0) + 1;
  const r = await q_(sb.from('cf_datas').insert({ titulo: 'A LIBERAR', data: iso, ordem: ordem }).select('id').single());
  return r.id;
}
ROTAS.lancarCFatLib = async (notaId, data, valor, liberado) => {
  const v = num_(valor);
  if (!(v > 0)) throw new Error('Informe um valor maior que zero.');
  if (liberado && vazio_(data)) throw new Error('Escolha a data da liberação.');
  const did = await cfColuna_(data);
  await q_(sb.from('cf_liberacoes').upsert({ nota_id: Number(notaId), data_id: did, valor: v, liberado: !!liberado }, { onConflict: 'nota_id,data_id' }));
  return { ok: true };
};
ROTAS.statusCFatLib = async (notaId, dataId, liberado) => {
  const r = await q_(sb.from('cf_liberacoes').update({ liberado: !!liberado }).eq('nota_id', Number(notaId)).eq('data_id', Number(dataId)).select('nota_id'));
  if (!r.length) throw new Error('Lançamento não encontrado. Atualize a tela.');
  return { ok: true };
};
// Traz do Faturamento as notas de SAÍDA que ainda não estão neste controle (só NF, emissão e valor). Só roda quando o usuário pedir.
ROTAS.importarCFatDasNotas = async () => {
  const [saidas, ja] = await Promise.all([fatLer_(), q_(sb.from('cf_notas').select('nr_nf'))]);
  const tem = {}; ja.forEach(x => { tem[norm_(x.nr_nf)] = true; });
  const novas = [];
  saidas.filter(x => x.sentido === 'Saída').forEach(x => {
    const k = norm_(x.numero);
    if (!k || tem[k]) return;
    tem[k] = true;
    novas.push({ nr_nf: String(x.numero), emissao: x.data || null, valor: Number(x.valor) || 0 });
  });
  if (novas.length) await q_(sb.from('cf_notas').insert(novas));
  return novas.length;
};

/* ----- backup, log, diagnóstico ----- */
ROTAS.backupAgora = async () => {
  const dump = { geradoEm: new Date().toISOString(), tabelas: {} };
  for (const t of ['lancamentos', 'ensacamento', 'entregas', 'locais', 'diario', 'credores', 'faturamento', 'listas', 'anexos', 'cf_notas', 'cf_datas', 'cf_liberacoes']) dump.tabelas[t] = await todos_(t, '*');
  const nome = 'backup-xrs-' + hojeISO_() + '.json';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(dump, null, 1)], { type: 'application/json' }));
  a.download = nome; document.body.appendChild(a); a.click(); a.remove();
  return nome + ' (baixado no seu aparelho)';
};
ROTAS.getLog = async () => {
  const r = await q_(sb.from('log_atividades').select('quando,usuario,acao,detalhe').order('id', { ascending: false }).limit(150));
  return r.map(x => ({ quando: new Date(x.quando).toLocaleString('pt-BR', { timeZone: DB.TZ, dateStyle: 'short', timeStyle: 'short' }), usuario: x.usuario, acao: x.acao, detalhe: x.detalhe }));
};
ROTAS.getDiagnostico = async () => {
  const reg = {};
  for (const k of Object.keys(DB.TAB)) { const r = await sb.from(DB.TAB[k]).select('id', { count: 'exact', head: true }); reg[k] = r.count || 0; }
  return { versao: 'v18.4 (Supabase)', url: APPCFG.SUPABASE_URL, banco: 'Supabase (Postgres)', registros: reg, usuario: SESSAO.email || '', perfil: SESSAO.perfil || '' };
};

/* ----- usuários (perfis) ----- */
ROTAS.getAcesso = async () => {
  const r = await q_(sb.from('profiles').select('email,perfil').order('email'));
  return { ativo: true, sessaoHoras: 0, eu: SESSAO.email, usuarios: r.map(x => ({ u: x.email, perfil: x.perfil })) };
};
ROTAS.salvarUsuario = async o => {
  const email = String(o.u || '').trim().toLowerCase();
  if (!email) throw new Error('Informe o e-mail do usuário.');
  if (['pendente', 'consulta', 'editor', 'admin', 'bloqueado'].indexOf(o.perfil) < 0) throw new Error('Perfil inválido.');
  const r = await q_(sb.from('profiles').update({ perfil: o.perfil }).eq('email', email).select('id'));
  if (!r.length) throw new Error('Esse e-mail ainda não criou conta. Peça para a pessoa clicar em "Criar conta" na tela de entrada.');
  return { ok: true };
};
ROTAS.removerUsuario = async u => { await ROTAS.salvarUsuario({ u: u, perfil: 'bloqueado' }); return true; };
ROTAS.configurarAcesso = async () => ({ ok: true });

/* ---------- sessão e despacho ---------- */
const SESSAO = { email: '', perfil: '', id: '' };
const ADMIN_ONLY = { removerOpcao: 1, renomearOpcao: 1, resetarListas: 1, salvarConfig: 1, getAcesso: 1, salvarUsuario: 1, removerUsuario: 1, getLog: 1, addTipo: 1, removerTipo: 1, vincularPagamentos: 1 };
const ESCRITA = { salvarLancamento: 1, salvarEnsacamento: 1, salvarEntrega: 1, salvarLocal: 1, salvarDiario: 1, atualizarLinha: 1, excluirLinha: 1, marcarPago: 1, addOpcao: 1,
  salvarFat: 1, atualizarFat: 1, excluirFat: 1, fatSituacao: 1, salvarAnexo: 1, salvarCredor: 1,
  salvarCFatNota: 1, atualizarCFatNota: 1, excluirCFatNota: 1, addCFatData: 1, atualizarCFatData: 1, excluirCFatData: 1, salvarCFatLib: 1, lancarCFatLib: 1, statusCFatLib: 1, importarCFatDasNotas: 1 };
async function carregarPerfil() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  const p = await q_(sb.from('profiles').select('id,email,perfil').eq('id', session.user.id).maybeSingle());
  Object.assign(SESSAO, p || { id: session.user.id, email: session.user.email, perfil: 'pendente' });
  return SESSAO;
}
const API = {
  async chamar(nome, args) {
    const f = ROTAS[nome];
    if (!f) throw new Error('Função inválida: ' + nome);
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { mostrarLogin('Sua sessão expirou. Entre novamente.'); throw new Error('SESSAO_EXPIRADA'); }
    if (ESCRITA[nome] && SESSAO.perfil === 'consulta') throw new Error('Seu perfil é somente consulta: não é possível alterar dados.');
    if (ADMIN_ONLY[nome] && SESSAO.perfil !== 'admin') throw new Error('Esta função é só para administradores.');
    return await f.apply(null, args || []);
  }
};
const api = (fn, ...a) => API.chamar(fn, a);

/* abre anexos privados com link assinado de 5 minutos */
document.addEventListener('click', async ev => {
  const l = ev.target.closest && ev.target.closest('a[href^="#anx:"]');
  if (!l) return;
  ev.preventDefault();
  const w = window.open('', '_blank');
  try { const url = await URL_ANEXO.assinada(decodeURIComponent(l.getAttribute('href').slice(5))); if (w) { w.opener = null; w.location = url; } else location.href = url; }
  catch (e) { if (w) w.close(); toast(e.message, true); }
});

const brl = n => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const nf = n => Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const dbr = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : (s || ''); };
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DATAS = ['data', 'dataPagto', 'quando'];
const MOEDA = ['valor', 'valorPago', 'total', 'valorSaco', 'fardosValor', 'fardosTotal', 'outras', 'pesoCarga', 'pesoSaco'];
let LISTAS = {}, chartsAtivos = [], ultimoNr = null, dadosPlan = null;


function modal(msg, comInput, valor) {
  return new Promise(res => {
    $('#m-msg').textContent = msg;
    const i = $('#m-in'); i.style.display = comInput ? '' : 'none'; i.value = valor || '';
    $('#modal').style.display = 'flex';
    const fim = r => { $('#modal').style.display = 'none'; res(r); };
    $('#m-ok').onclick = () => fim(comInput ? i.value : true);
    $('#m-no').onclick = () => fim(comInput ? null : false);
  });
}
function toast(m, erro) {
  const t = $('#toast'); t.textContent = m; t.className = erro ? 'erro' : ''; t.style.display = 'block';
  setTimeout(() => t.style.display = 'none', 3500);
}
function ir(v) {
  $$('.view').forEach(x => x.classList.toggle('on', x.id === 'v-' + v));
  $$('#menu button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v === 'ctrl') carregarControle();
  if (v === 'plan') carregarPlanilha();
  if (v === 'est') carregarEstoque();
  if (v === 'dia') carregarDiario();
  if (v === 'cred') carregarCredores();
  if (v === 'fat') carregarFat();
  if (v === 'cfat') carregarCFat();
  if (v === 'opc') carregarOpcoes();
  if (v === 'cfg') carregarConfig();
  window.scrollTo(0, 0);
}
$$('#menu button').forEach(b => b.onclick = () => ir(b.dataset.v));
$('#ir-plan').onclick = () => ir('plan');
$('#importar').onclick = () => toast('Importação por link do Drive foi removida. Importe os CSVs pelo Supabase (veja o README, seção "Importar CSVs").', true);

function preencherLista(id, arr) { $(id).innerHTML = (arr || []).map(x => `<option value="${esc(x)}">`).join(''); }
function aplicarListas() {
  const nat = document.querySelector('input[name=natureza]:checked').value;
  const sel = $('#sel-tipo'), atual = sel.value;
  const ef = efeitoCli(nat);
  const cats = ef === 'credito' ? (LISTAS['CATEGORIAS RECEITA'] || [])
    : ef === 'neutro' ? Array.from(new Set((LISTAS['CATEGORIAS DESPESA'] || []).concat(LISTAS['CATEGORIAS RECEITA'] || [])))
    : (LISTAS['CATEGORIAS DESPESA'] || []);
  $('#lbl-credor').textContent = ef === 'credito' ? 'Credor (este crédito AUMENTA a dívida)' : ef === 'neutro' ? 'Credor (neutro: não altera a dívida)' : 'Credor (este pagamento ABATE da dívida)';
  const st = $('#sel-tipo-cred'), at = st.value, tc = LISTAS['TIPOS DE CREDOR'] || ['Pessoa', 'Banco', 'Fornecedor', 'Loja / empresa', 'Outro'];
  st.innerHTML = tc.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
  if (tc.indexOf(at) >= 0) st.value = at;
  const sc = $('#sel-credor'), ac = sc.value;
  sc.innerHTML = '<option value="">— nenhum —</option>' + (LISTAS._CREDORES || []).map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
  if ((LISTAS._CREDORES || []).indexOf(ac) >= 0) sc.value = ac;
  sel.innerHTML = '<option value="">Selecione...</option>' + cats.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
  if (cats.indexOf(atual) >= 0) sel.value = atual;
  preencherLista('#dl-hist', LISTAS['HISTÓRICOS']);
  preencherLista('#dl-local', LISTAS['LOCALIZAÇÕES']); preencherLista('#dl-destent', LISTAS['DESTINOS ENTREGA']);
  const sf = $('#sel-forma'), af = sf.value;
  sf.innerHTML = '<option value="">Selecione...</option>' + (LISTAS['FORMAS'] || []).map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
  if ((LISTAS['FORMAS'] || []).indexOf(af) >= 0) sf.value = af;
  preencherLista('#dl-origens', LISTAS['ORIGENS']); preencherLista('#dl-destinos', LISTAS['DESTINOS']);
  preencherLista('#dl-fin', LISTAS['FINALIDADES']); preencherLista('#dl-equipes', LISTAS['EQUIPES']);
  preencherLista('#dl-ensacadores', LISTAS['ENSACADORES']); preencherLista('#dl-municipios', LISTAS['MUNICÍPIOS']);
  preencherLista('#dl-modal', LISTAS['MODALIDADES']);
}
async function iniciar() {
  const hoje = new Date(); hoje.setMinutes(hoje.getMinutes() - hoje.getTimezoneOffset());
  const iso = hoje.toISOString().slice(0, 10);
  $$('input[name=data]').forEach(i => i.value = iso);
  try { await api('setup'); LISTAS = await api('getListas'); aplicarListas(); }
  catch (e) { toast('Erro ao iniciar: ' + e.message, true); }
}
$('#seg-nat').onchange = aplicarListas;
$('#t-fin').onclick = () => { $('#f-fin').style.display = ''; $('#f-ens').style.display = 'none'; $('#t-fin').classList.add('on'); $('#t-ens').classList.remove('on'); };
$('#t-ens').onclick = () => { $('#f-fin').style.display = 'none'; $('#f-ens').style.display = ''; $('#t-ens').classList.add('on'); $('#t-fin').classList.remove('on'); };

function formParaObj(f) { const o = {}; new FormData(f).forEach((v, k) => o[k] = v); return o; }
function iniciarDatas() {
  const h = new Date(); h.setMinutes(h.getMinutes() - h.getTimezoneOffset());
  $$('input[name=data]').forEach(i => i.value = h.toISOString().slice(0, 10));
}


function recarregar() {
  const a = document.querySelector('.view.on'); const id = a ? a.id : '';
  if (id === 'v-ctrl') carregarControle(); else if (id === 'v-plan') carregarPlanilha(); else if (id === 'v-est') carregarEstoque(); else if (id === 'v-cred') carregarCredores(); else if (id === 'v-fat') carregarFat(); else if (id === 'v-dia') carregarDiario();
}

const CACHE = {};
const FORMS = { 'f-fin': ['LANC', 'salvarLancamento'], 'f-ens': ['ENS', 'salvarEnsacamento'], 'f-ent': ['ENT', 'salvarEntrega'], 'f-loc': ['LOC', 'salvarLocal'], 'f-dia': ['DIA', 'salvarDiario'], 'f-cred': ['CRED', 'salvarCredor'] };

function entrarEdicao(f, row) {
  f.dataset.edit = row;
  const b = f.querySelector('.primario');
  if (!b.dataset.txt) b.dataset.txt = b.textContent;
  b.textContent = 'Salvar alterações';
  if (!f.querySelector('.cancelar')) {
    const c = document.createElement('button'); c.type = 'button'; c.className = 'cancelar'; c.textContent = 'Cancelar edição'; c.style.marginLeft = '8px';
    c.onclick = () => { sairEdicao(f); f.reset(); iniciarDatas(); aplicarListas(); };
    b.parentNode.appendChild(c);
  }
}
function sairEdicao(f) {
  delete f.dataset.edit;
  const b = f.querySelector('.primario'); if (b.dataset.txt) b.textContent = b.dataset.txt;
  const c = f.querySelector('.cancelar'); if (c) c.remove();
}
function preencher(f, o) {
  if (o.natureza) { const r = f.querySelector(`input[name=natureza][value="${o.natureza}"]`); if (r) r.checked = true; aplicarListas(); }
  Array.from(f.elements).forEach(el => {
    if (!el.name || el.name === 'natureza' || !(el.name in o)) return;
    let v = o[el.name];
    if (v === null || v === undefined) v = '';
    if (typeof v === 'number' && el.type === 'text') v = String(v).replace('.', ',');
    el.value = v;
  });
}
function editar(k, row) {
  const o = (CACHE[k] || []).find(x => x._row === row);
  if (!o) { toast('Registro não encontrado. Atualize a tela e tente de novo.', true); return; }
  const f = { LANC: $('#f-fin'), ENS: $('#f-ens'), ENT: $('#f-ent'), LOC: $('#f-loc'), DIA: $('#f-dia'), CRED: $('#f-cred') }[k];
  if (k === 'LANC' || k === 'ENS') { ir('cad'); (k === 'LANC' ? $('#t-fin') : $('#t-ens')).click(); } else if (k === 'DIA') { ir('dia'); } else if (k === 'CRED') { ir('cred'); } else { ir('est'); }
  if (k === 'CRED') { const st = $('#sel-tipo-cred'); if (o.tipo && !Array.from(st.options).some(op => op.value === o.tipo)) st.add(new Option(o.tipo, o.tipo)); }
  preencher(f, o); entrarEdicao(f, row);
  f.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

Object.keys(FORMS).forEach(id => {
  const f = document.getElementById(id);
  f.onsubmit = async ev => {
    ev.preventDefault();
    const k = FORMS[id][0], fn = FORMS[id][1];
    const btn = f.querySelector('.primario'); btn.disabled = true;
    try {
      const dados = formParaObj(f);
      const edit = f.dataset.edit ? Number(f.dataset.edit) : 0;
      if (edit) { await api('atualizarLinha', k, edit, dados); toast('Alterações salvas.'); }
      else { const r = await api(fn, dados); toast(k === 'LANC' ? 'Lançamento nº ' + r.nr + ' salvo.' : 'Salvo.'); if (k === 'LANC') ultimoNr = r.nr; }
      sairEdicao(f); f.reset(); iniciarDatas();
      LISTAS = await api('getListas'); aplicarListas();
      if (k === 'LANC') ir('ctrl');
      else if (k === 'ENS') { if (edit) { $('#p-aba').value = 'ENS'; ir('plan'); } }
      else if (k === 'DIA') carregarDiario();
      else if (k === 'CRED') carregarCredores();
      else carregarEstoque();
    } catch (e) { toast(e.message, true); }
    btn.disabled = false;
  };
});

function normLocal(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim(); }
$$('input[name=localizacao]').forEach(inp => inp.addEventListener('change', () => {
  const f = inp.form; if (!f || f.id === 'f-loc') return;
  const l = (LISTAS._LOCAIS || []).find(x => normLocal(x.localizacao) === normLocal(inp.value));
  if (!l) return;
  const mun = f.elements['municipio']; if (mun && !mun.value) mun.value = l.municipio || '';
  const resp = f.elements['equipe'] || f.elements['responsavel']; if (resp && !resp.value) resp.value = l.responsavel || '';
}));

async function carregarEstoque() {
  try {
    const d = await api('getEstoque');
    CACHE.ENT = d.entregas; CACHE.LOC = d.locRows;
    const t = d.totais;
    $('#est-cards').innerHTML = [
      ['PRODUZIDO (própria, c/ ajustes)', nf(t.produzido) + ' sacos'], ['COMPRADO', nf(t.comprado) + ' sacos'], ['ENTREGUE', nf(t.entregue + t.entregueCompra) + ' sacos'],
      ['SALDO EM ESTOQUE', nf(t.saldo) + ' sacos'], ['PREVISTO (todos os locais)', nf(t.previsto) + ' sacos'],
      ['CARREGOS REGISTRADOS', nf(t.sacosEnt) + ' sacos · ' + nf(t.pesoEnt) + ' kg']
    ].map((c, i) => `<div class="kpi ${i === 3 && t.saldo < 0 ? 'neg' : ''}"><small>${c[0]}</small><b>${c[1]}</b></div>`).join('');
    const head = ['LOCAL', 'ORIGEM', 'MUNICÍPIO', 'RESPONSÁVEL', 'PREVISTO', 'PRODUZIDO / COMPRADO', 'ENTREGUE', 'SALDO', '% DO PREVISTO', ''];
    $('#tb-loc').innerHTML = `<thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${d.locais.map(x => {
      const pct = x.previsto > 0 ? Math.min(100, Math.round(x.total / x.previsto * 100)) : null;
      const acao = x.row ? `<button class="mini" onclick="editar('LOC',${x.row})">✎</button>` : `<button class="mini" onclick="novoLocal('${esc(x.nome).replace(/'/g, '')}')">Cadastrar</button>`;
      return `<tr><td><b>${esc(x.nome)}</b></td><td>${x.compra ? 'Compra' : 'Produção'}</td><td>${esc(x.municipio)}</td><td>${esc(x.responsavel)}</td><td class="n">${x.previsto ? nf(x.previsto) : ''}</td>
        <td class="n" title="${x.ajuste ? 'inclui ajuste de ' + nf(x.ajuste) : ''}">${nf(x.total)}</td><td class="n">${nf(x.entregue)}</td>
        <td class="n ${x.saldo < 0 ? 'neg' : ''}">${nf(x.saldo)}</td>
        <td>${pct === null ? '' : `<span class="pbar"><i style="width:${pct}%"></i></span> ${pct}%`}</td><td>${acao}</td></tr>`;
    }).join('')}</tbody>`;
    const h2 = ['DATA', 'RESPONSÁVEL', 'LOCALIZAÇÃO', 'MUNICÍPIO', 'SACOS', 'PESO (KG)', 'KG/SACO', 'DESTINO', 'OBS', ''];
    $('#tb-est').innerHTML = `<thead><tr>${h2.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${d.entregas.map(x =>
      `<tr><td>${dbr(x.data)}</td><td>${esc(x.responsavel)}</td><td>${esc(x.localizacao)}</td><td>${esc(x.municipio)}</td><td class="n">${nf(x.saida)}</td><td class="n">${x.pesoCarga === '' ? '' : nf(x.pesoCarga)}</td><td class="n">${x.pesoSaco === '' ? '' : nf(x.pesoSaco)}</td><td>${esc(x.destino)}</td><td>${esc(x.obs)}</td><td><button class="mini" onclick="editar('ENT',${x._row})">✎</button> <button class="mini" onclick="apagar('ENT',${x._row})">✕</button></td></tr>`).join('')}</tbody>`;
  } catch (e) { toast(e.message, true); }
}
function novoLocal(nome) {
  const f = $('#f-loc'); sairEdicao(f); f.reset(); f.elements['localizacao'].value = nome;
  const l = (LISTAS._LOCAIS || []).find(x => normLocal(x.localizacao) === normLocal(nome));
  f.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const limparTipoCli = t => String(t == null ? '' : t).trim().replace(/\s*[–-]\s*$/, '');
const normCli = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
async function carregarControle() {
  $('#tb-ctrl').innerHTML = '<tr><td>Carregando...</td></tr>';
  try {
    const d = await api('getControle');
    $('#atualizado').textContent = 'Atualizado em ' + d.atualizado;
    const i = d.ind;
    const k = (t, v, neg, sub, cls) => `<div class="kpi ${neg === true ? 'neg' : ''} ${cls || ''}"><small>${t}</small><b>${v}</b>${sub ? `<small class="sub">${sub}</small>` : ''}</div>`;
    const sec = (t, corpo) => `<div class="sec"><h3 class="sec-t">${t}</h3><div class="cards">${corpo}</div></div>`;
    const chips = arr => (arr || []).map(x => `<span class="chip"><i>${esc(x.nome)}</i>${brl(x.valor)}</span>`).join('');
    const atras = (d.pendentes || []).filter(p => p.atrasado).length;
    const xrs = `<div class="kpi dest wide"><small>CONTRIBUIÇÃO ${esc(CONFIG.prefixoRepasse || 'XRS')} · repasses para contas com prefixo ${esc(CONFIG.prefixoRepasse || 'XRS')}</small><b>${brl(i.contribuicao)}</b>
      <small class="sub">${i.contribuicaoQtd} lançamento(s)</small>
      <div class="chips-t">Por conta</div><div class="chips">${chips(i.contribuicaoDest)}</div>
      <div class="chips-t">Por categoria</div><div class="chips">${chips(i.contribuicaoCat)}</div></div>`;
    $('#ind').innerHTML =
      sec('Caixa', k('SALDO ACUMULADO', brl(i.saldo), i.saldo < 0) + k('CRÉDITOS (receitas / reembolso)', brl(i.reembolso), false, '', 'cred') + k('DESEMBOLSO (despesas)', brl(i.desembolso)) +
        k('VOCÊ DEVE AOS CREDORES (com juros)', brl(i.dividaCredores), false, `${i.nCredores || 0} credor(es) · juros acumulados ${brl(i.jurosCredores || 0)} — veja a aba Credores`, 'divida') +
        (i.neutro > 0 ? k('LANÇAMENTOS NEUTROS (fora do saldo)', brl(i.neutro)) : '') +
        k('A PAGAR (não pagos)', brl(i.aPagar), false, `${i.aPagarQtd} pendente(s)` + (atras ? ` · ${atras} vencido(s)` : '')) +
        (i.semCategoria > 0 ? k('DESPESAS SEM CATEGORIA', brl(i.semCategoria), false, `${i.semCategoriaQtd} lançamento(s) — edite para classificar`, 'aviso') : '')) +
      sec('Repasses às contas ' + esc(CONFIG.prefixoRepasse || 'XRS'), xrs) +
      sec('Sacos e estoque', k('SACOS PRODUZIDOS (própria)', nf(i.produzidos)) + k('SACOS COMPRADOS', nf(i.comprados)) + k('SACOS ENTREGUES (própria)', nf(i.saidas)) + k('SALDO DE SACOS (estoque)', nf(i.saldoSacos), i.saldoSacos < 0)) +
      sec('Custos do silo', k('ENSACAMENTO – MÃO DE OBRA', brl(i.maoObra)) + k('ENSACAMENTO – FARDOS', brl(i.fardos)) +
        k('CUSTO MÉDIO DE ENSACAMENTO / SACO', brl(i.custoEnsac), false, 'o que pagamos aos ensacadores ÷ sacos ensacados') +
        k('CUSTO TOTAL MÉDIO / SACO (silo)', brl(i.custoTotalSaco), false, `custos SILO (${brl(i.siloTotal)}) ÷ sacos produzidos + comprados`) +
        k('FRETE (SILO – TRANSPORTE)', brl(i.frete)) + k('CARREGO E DESCARREGO', brl(i.carrego)) + k('COMPRA DE SILO (AQUISIÇÃO)', brl(i.aquisicao)));
    $('#venc').innerHTML = (d.pendentes && d.pendentes.length) ? `<div class="card venc"><b>Contas a pagar (não pagas)</b><div class="tabela-wrap" style="max-height:220px;margin-top:8px"><table><thead><tr><th>Vencimento</th><th>Destino</th><th>Tipo</th><th>Valor</th><th></th></tr></thead><tbody>${d.pendentes.map(p =>
      `<tr><td>${p.dataPagto ? dbr(p.dataPagto) : 'sem data'}</td><td>${esc(p.destino)}</td><td>${esc(p.tipo)}</td><td class="n">${brl(p.valor)}</td><td>${p.atrasado ? '<span class="atras">VENCIDO</span>' : avisoDias(p)} <button class="mini" onclick="pagar(${p._row})">Pago</button></td></tr>`).join('')}</tbody></table></div></div>` : '';
    window._ctrl = d.linhas; CACHE.LANC = d.linhas;
    const meses = Array.from(new Set(d.linhas.map(x => String(x.data).slice(0, 7)).filter(Boolean))).sort().reverse();
    const cats = Array.from(new Set(d.linhas.map(x => limparTipoCli(x.tipo)).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const fm = $('#f-mes').value, fc = $('#f-cat').value;
    $('#f-mes').innerHTML = '<option value="">Todos os meses</option>' + meses.map(m => `<option value="${m}">${m.slice(5)}/${m.slice(0, 4)}</option>`).join('');
    $('#f-cat').innerHTML = '<option value="">Todas as categorias</option>' + cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    $('#f-mes').value = fm; $('#f-cat').value = fc;
    desenharControle();
  } catch (e) { toast(e.message, true); }
}
function filtrarControle() {
  const mes = $('#f-mes').value, nat = $('#f-nat').value, cat = $('#f-cat').value, pg = $('#f-pago').value, q = $('#busca-ctrl').value.toLowerCase();
  const desc = $('#f-ordem').value !== 'asc';
  const L = (window._ctrl || []).filter(x => {
    if (mes && String(x.data).slice(0, 7) !== mes) return false;
    if (nat && x.natureza !== nat) return false;
    if (cat && limparTipoCli(x.tipo) !== cat) return false;
    const p = normCli(x.pago);
    if (pg === 'SIM' && p !== 'SIM') return false;
    if (pg === 'NAO' && p !== 'NAO') return false;
    if (pg === 'VAZIO' && p) return false;
    return !q || JSON.stringify(x).toLowerCase().includes(q);
  });
  L.sort((a, b) => (String(a.data).localeCompare(String(b.data)) || a._row - b._row) * (desc ? -1 : 1));
  return L;
}
const HEAD_CTRL = ['NR', 'DATA', 'LANÇAMENTO', 'DESPESAS VALOR', 'RECEITAS VALOR', 'NEUTRO VALOR', 'CATEGORIA', 'ORIGEM', 'DESTINO', 'HISTÓRICO', 'FINALIDADE', 'FORMA', 'PRAZO', 'DATA PAGTO', 'JUROS A.M (%)', 'PAGO?', 'QUANDO?', 'VALOR PAGO', 'CREDOR', 'OBS.', 'OBS 2'];
function hojeISO() { const h = new Date(); h.setMinutes(h.getMinutes() - h.getTimezoneOffset()); return h.toISOString().slice(0, 10); }
function avisoDias(p) {
  if (!p.dataPagto) return '';
  const n = Math.round((new Date(p.dataPagto + 'T12:00:00') - new Date(hojeISO() + 'T12:00:00')) / 86400000);
  return (n >= 0 && n <= (CONFIG.diasAlerta || 0)) ? `<span style="color:#b45309;font-weight:700">vence em ${n} dia(s)</span>` : '';
}
function desenharControle() {
  const L = filtrarControle();
  let td = 0, tr = 0, tn = 0;
  L.forEach(x => { const v = Number(x.valor) || 0, ef = efeitoCli(x.natureza); if (ef === 'credito') tr += v; else if (ef === 'neutro') tn += v; else td += v; });
  const tabela = $('#tb-ctrl');
  if ($('#f-modo').checked) {
    tabela.className = '';
    const rows = L.map(x => {
      const ef = efeitoCli(x.natureza), pago = normCli(x.pago), tipo = limparTipoCli(x.tipo);
      return `<tr class="${x.nr == ultimoNr ? 'novo' : ''}"><td>${esc(x.nr)}</td><td>${dbr(x.data)}</td><td class="${ef === 'credito' ? 'rec' : ''}">${esc(x.natureza)}</td>
        <td class="n des">${ef === 'debito' ? brl(x.valor) : ''}</td><td class="n rec">${ef === 'credito' ? brl(x.valor) : ''}</td><td class="n">${ef === 'neutro' ? brl(x.valor) : ''}</td><td>${esc(tipo)}</td>
        <td>${esc(x.origem)}</td><td>${esc(x.destino)}</td><td title="${esc(x.historico)}">${esc(x.historico)}</td><td>${esc(x.finalidade)}</td><td>${esc(x.forma)}</td>
        <td>${esc(x.prazo)}</td><td>${dbr(x.dataPagto)}</td><td>${esc(x.juros)}</td><td>${esc(x.pago)}</td><td>${dbr(x.quando)}</td>
        <td class="n">${x.valorPago !== '' ? brl(x.valorPago) : ''}</td><td>${esc(x.credor)}</td><td title="${esc(x.obs)}">${esc(x.obs)}</td><td>${esc(x.obs2)}</td>
        <td>${ef === 'debito' && pago !== 'SIM' ? `<button class="mini" onclick="pagar(${x._row})">Pago</button> ` : ''}<button class="mini" onclick="editar('LANC',${x._row})">✎</button> <button class="mini" onclick="duplicar('LANC',${x._row})" title="Duplicar">⧉</button> <button class="mini" onclick="apagar('LANC',${x._row})">✕</button></td></tr>`;
    }).join('');
    tabela.innerHTML = `<thead><tr>${HEAD_CTRL.concat(['']).map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody>
      <tfoot><tr><td></td><td>${L.length} lançamento(s)</td><td></td><td class="n des">${brl(td)}</td><td class="n rec">${brl(tr)}</td><td class="n">${tn ? brl(tn) : ''}</td><td colspan="${HEAD_CTRL.length + 1 - 6}">Saldo do filtro: ${brl(tr - td)}</td></tr></tfoot>`;
    return;
  }
  tabela.className = 'tb-compacta';
  const hoje = hojeISO();
  const rows = L.map(x => {
    const ef = efeitoCli(x.natureza), pago = normCli(x.pago), tipo = limparTipoCli(x.tipo);
    const rota = [x.origem, x.destino].filter(Boolean).map(esc).join(' → ');
    const badge = pago === 'SIM' ? '<span class="badge ok">Pago</span>' : pago === 'NAO' ? '<span class="badge nao">Não pago</span>' : '<span class="badge vazio">—</span>';
    const venc = x.dataPagto ? `<span class="${ef === 'debito' && pago === 'NAO' && String(x.dataPagto) < hoje ? 'atras' : ''}">${dbr(x.dataPagto)}</span>` : '';
    const det = [['Nº', x.nr], ['Origem', x.origem], ['Destino', x.destino], ['Finalidade', x.finalidade], ['Forma', x.forma], ['Credor', x.credor], ['Prazo (dias)', x.prazo], ['Juros a.m. (%)', x.juros],
      ['Quando pagou', dbr(x.quando)], ['Valor pago', x.valorPago !== '' ? brl(x.valorPago) : ''], ['Obs.', x.obs], ['Obs. 2', x.obs2]]
      .filter(p => p[1] !== '' && p[1] != null).map(p => `<div><span>${p[0]}</span>${esc(p[1])}</div>`).join('');
    const cls = ef === 'credito' ? 'valor-r' : ef === 'neutro' ? 'valor-n' : 'valor-d', sinal = ef === 'credito' ? '+ ' : ef === 'neutro' ? '± ' : '− ';
    return `<tr class="linha ${x.nr == ultimoNr ? 'novo' : ''}" onclick="detalheLinha(event,this)">
      <td>${dbr(x.data)}</td><td>${esc(tipo) || '<span class="atras">sem categoria</span>'}<small style="display:block;color:var(--m)"><span class="${ef === 'credito' ? 'rec' : ''}">${esc(x.natureza)}</span></small></td>
      <td class="c-desc">${esc(x.historico) || '<small>—</small>'}<small>${rota}${x.finalidade ? ' · ' + esc(x.finalidade) : ''}${x.credor ? ' · <span class="tag-cred">credor: ' + esc(x.credor) + '</span>' : ''}</small></td>
      <td>${esc(x.forma)}</td><td class="n ${cls}">${sinal}${brl(x.valor)}</td>
      <td>${badge}</td><td>${venc}</td>
      <td style="white-space:nowrap">${ef === 'debito' && pago !== 'SIM' ? `<button class="mini" onclick="pagar(${x._row})">Pago</button> ` : ''}<button class="mini" onclick="editar('LANC',${x._row})" title="Editar">✎</button> <button class="mini" onclick="duplicar('LANC',${x._row})" title="Duplicar">⧉</button> <button class="mini" onclick="apagar('LANC',${x._row})" title="Excluir">✕</button></td></tr>
      <tr class="det" style="display:none"><td colspan="8"><div class="det-grid">${det || '<div>Sem mais detalhes.</div>'}</div></td></tr>`;
  }).join('');
  tabela.innerHTML = `<thead><tr><th>DATA</th><th>CATEGORIA</th><th>DESCRIÇÃO / ORIGEM → DESTINO</th><th>FORMA</th><th>VALOR</th><th>PAGO?</th><th>VENC.</th><th></th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td colspan="3">${L.length} lançamento(s) · despesas ${brl(td)} · créditos ${brl(tr)}${tn ? ' · neutros ' + brl(tn) : ''}</td><td></td><td class="n ${tr - td < 0 ? 'valor-d' : 'valor-r'}">${brl(tr - td)}</td><td colspan="3">saldo do filtro</td></tr></tfoot>`;
}
function detalheLinha(ev, tr) {
  if (ev.target.closest('button')) return;
  const d = tr.nextElementSibling; if (d && d.classList.contains('det')) d.style.display = d.style.display === 'none' ? '' : 'none';
}
['f-mes', 'f-nat', 'f-cat', 'f-pago', 'f-ordem', 'f-modo'].forEach(id => $('#' + id).onchange = desenharControle);
$('#busca-ctrl').oninput = desenharControle;
$('#limpar-f').onclick = () => { ['f-mes', 'f-nat', 'f-cat', 'f-pago'].forEach(id => $('#' + id).value = ''); $('#f-ordem').value = 'desc'; $('#busca-ctrl').value = ''; desenharControle(); };
$('#ctrl-refresh').onclick = carregarControle;
$('#ctrl-novo').onclick = () => { ir('cad'); $('#t-fin').click(); };
$('#ctrl-csv').onclick = () => {
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const L = filtrarControle();
  const linhas = [HEAD_CTRL.map(q).join(';')].concat(L.map(x => { const ef = efeitoCli(x.natureza); const t = limparTipoCli(x.tipo);
    return [x.nr, dbr(x.data), x.natureza, ef === 'debito' ? nf(x.valor) : '', ef === 'credito' ? nf(x.valor) : '', ef === 'neutro' ? nf(x.valor) : '', t, x.origem, x.destino, x.historico, x.finalidade, x.forma, x.prazo, dbr(x.dataPagto), x.juros, x.pago, dbr(x.quando), x.valorPago === '' ? '' : nf(x.valorPago), x.credor, x.obs, x.obs2].map(q).join(';'); }));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8;' }));
  a.download = 'controle_financeiro.csv'; a.click();
};
function duplicar(k, row) {
  const o = (CACHE[k] || []).find(x => x._row === row);
  if (!o) { toast('Registro não encontrado.', true); return; }
  const f = $('#f-fin'); sairEdicao(f); f.reset();
  ir('cad'); $('#t-fin').click(); preencher(f, o);
  const h = new Date(); h.setMinutes(h.getMinutes() - h.getTimezoneOffset());
  f.elements['data'].value = h.toISOString().slice(0, 10);
  ['pago', 'quando', 'valorPago', 'anexos'].forEach(c => { if (f.elements[c]) f.elements[c].value = ''; });
  toast('Cópia carregada no formulário. Ajuste e salve.');
  f.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function pagar(row) { try { await api('marcarPago', row); toast('Marcado como pago.'); carregarControle(); } catch (e) { toast(e.message, true); } }
async function apagar(k, row) {
  if (!(await modal('Excluir este registro?'))) return;
  try { await api('excluirLinha', k, row); toast('Registro excluído.'); recarregar(); } catch (e) { toast(e.message, true); }
}

const CORES = ['#1b7a4f', '#e67e22', '#2980b9', '#c0392b', '#8e44ad', '#16a085', '#f1c40f', '#7f8c8d', '#d35400', '#2c3e50', '#27ae60', '#e84393'];
function limparGraficos() { chartsAtivos.forEach(c => c.destroy()); chartsAtivos = []; }
$('#d-gerar').onclick = async () => {
  const btn = $('#d-gerar'); btn.disabled = true; btn.textContent = 'Gerando...';
  try {
    const d = await api('getDashboard', $('#d-aba').value, $('#d-ini').value, $('#d-fim').value);
    limparGraficos();
    $('#d-cards').innerHTML = d.cards.map(c => `<div class="kpi ${c.t === 'Saldo' && c.v < 0 ? 'neg' : ''} ${c.cls || ''}"><small>${c.t}</small><b>${c.f === 'r' ? brl(c.v) : nf(c.v)}</b></div>`).join('');
    $('#d-graf').innerHTML = d.graficos.map(g => `<div class="card"><h4>${g.titulo}</h4><canvas id="${g.id}"></canvas></div>`).join('');
    d.graficos.forEach(g => {
      const ctx = document.getElementById(g.id);
      const base = { responsive: true, plugins: { legend: { display: g.tipo === 'doughnut' || g.tipo === 'barmulti', position: 'bottom' } } };
      let cfg;
      if (g.tipo === 'barmulti') cfg = { type: 'bar', data: { labels: g.labels, datasets: g.series.map((s, i) => ({ label: s.nome, data: s.dados, backgroundColor: i ? '#c0392b' : '#1d4ed8' })) }, options: base };
      else if (g.tipo === 'doughnut') cfg = { type: 'doughnut', data: { labels: g.dados.map(x => x.nome), datasets: [{ data: g.dados.map(x => x.valor), backgroundColor: CORES }] }, options: base };
      else if (g.tipo === 'line') cfg = { type: 'line', data: { labels: g.dados.map(x => dbr(x.nome)), datasets: [{ label: g.titulo, data: g.dados.map(x => x.valor), borderColor: '#1b7a4f', backgroundColor: 'rgba(27,122,79,.15)', fill: true, tension: .25, pointRadius: 2 }] }, options: base };
      else cfg = { type: 'bar', data: { labels: g.dados.map(x => x.nome), datasets: [{ label: g.titulo, data: g.dados.map(x => x.valor), backgroundColor: CORES }] }, options: Object.assign({ indexAxis: 'y' }, base) };
      chartsAtivos.push(new Chart(ctx, cfg));
    });
    $('#d-pend').innerHTML = d.pendentes && d.pendentes.length ? `<div class="card"><h4>Pendentes de pagamento</h4><div class="tabela-wrap"><table><thead><tr><th>Data</th><th>Destino</th><th>Tipo</th><th>Valor</th><th>Vencimento</th></tr></thead><tbody>${d.pendentes.map(p => `<tr><td>${dbr(p.data)}</td><td>${esc(p.destino)}</td><td>${esc(p.tipo)}</td><td class="n">${brl(p.valor)}</td><td>${dbr(p.dataPagto)}</td></tr>`).join('')}</tbody></table></div></div>` : '';
  } catch (e) { toast(e.message, true); }
  btn.disabled = false; btn.textContent = 'Gerar dashboard';
};
$('#d-pdf').onclick = () => window.print();

async function carregarPlanilha() {
  $('#tb-plan').innerHTML = '<tr><td>Carregando...</td></tr>';
  try { dadosPlan = await api('getPlanilha', $('#p-aba').value); CACHE[$('#p-aba').value] = dadosPlan.linhas; $('#p-sheets').href = dadosPlan.url; desenharPlanilha(); }
  catch (e) { toast(e.message, true); }
}
function celula(k, v) {
  if (v === '' || v === null || v === undefined) return '';
  if (DATAS.includes(k)) return dbr(v);
  if (MOEDA.includes(k) && typeof v === 'number') return nf(v);
  return v;
}
function linhasFiltradas() {
  const q = $('#p-busca').value.toLowerCase();
  return dadosPlan.linhas.filter(x => !q || JSON.stringify(x).toLowerCase().includes(q));
}
function desenharPlanilha() {
  if (!dadosPlan) return;
  const L = linhasFiltradas();
  $('#tb-plan').innerHTML = `<thead><tr>${dadosPlan.head.map(h => `<th>${h}</th>`).join('')}<th></th></tr></thead><tbody>${L.map(x =>
    `<tr>${dadosPlan.keys.map(k => `<td class="${MOEDA.includes(k) ? 'n' : ''} ${($('#p-aba').value === 'LANC' && (k === 'valor' || k === 'natureza') && efeitoCli(x.natureza) === 'credito') ? 'rec' : ''}">${esc(celula(k, x[k]))}</td>`).join('')}<td><button class="mini" onclick="editar('${$('#p-aba').value}',${x._row})">✎</button> <button class="mini" onclick="apagar('${$('#p-aba').value}',${x._row})">✕</button></td></tr>`).join('')}</tbody>`;
  $('#p-total').textContent = L.length + ' registro(s) exibido(s) de ' + dadosPlan.linhas.length;
}
$('#p-aba').onchange = carregarPlanilha;
$('#p-busca').oninput = desenharPlanilha;
$('#p-csv').onclick = () => {
  if (!dadosPlan) return;
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const linhas = [dadosPlan.head.map(q).join(';')].concat(linhasFiltradas().map(x => dadosPlan.keys.map(k => q(celula(k, x[k]))).join(';')));
  const blob = new Blob(['\ufeff' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = 'controle_' + $('#p-aba').value.toLowerCase() + '.csv'; a.click();
};
async function carregarDiario() {
  try { const d = await api('getPlanilha', 'DIA'); CACHE.DIA = d.linhas; desenharDiario(); } catch (e) { toast(e.message, true); }
}
function desenharDiario() {
  const q = $('#dia-busca').value.toLowerCase(), so = $('#dia-pend').checked;
  const L = (CACHE.DIA || []).filter(x => (!so || x.providenciado !== 'S') && (!q || JSON.stringify(x).toLowerCase().includes(q)))
    .sort((a, b) => String(b.data).localeCompare(String(a.data)) || b._row - a._row);
  const head = ['DATA', 'QUEM', 'COM QUEM', 'AÇÃO', 'PROVIDENCIADO?', 'OBS', ''];
  $('#tb-dia').innerHTML = `<thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${L.map(x =>
    `<tr><td>${dbr(x.data)}</td><td>${esc(x.quem)}</td><td>${esc(x.comQuem)}</td><td style="white-space:normal;min-width:260px">${esc(x.acao)}</td>
     <td><span class="badge ${x.providenciado === 'S' ? 'ok' : 'pend'}">${x.providenciado === 'S' ? 'Sim' : 'Pendente'}</span> <button class="mini" onclick="alternarDia(${x._row})">${x.providenciado === 'S' ? 'Reabrir' : 'Concluir'}</button></td>
     <td style="white-space:normal">${esc(x.obs)}</td><td><button class="mini" onclick="editar('DIA',${x._row})">✎</button> <button class="mini" onclick="apagar('DIA',${x._row})">✕</button></td></tr>`).join('')}</tbody>`;
}
async function alternarDia(row) {
  const o = (CACHE.DIA || []).find(x => x._row === row); if (!o) return;
  try { await api('atualizarLinha', 'DIA', row, Object.assign({}, o, { providenciado: o.providenciado === 'S' ? 'N' : 'S' })); carregarDiario(); } catch (e) { toast(e.message, true); }
}
$('#dia-busca').oninput = desenharDiario; $('#dia-pend').onchange = desenharDiario;

const ROTULOS = {
  'CATEGORIAS DESPESA': 'Categorias de despesa', 'CATEGORIAS RECEITA': 'Categorias de receita', 'ORIGENS': 'Origens', 'DESTINOS': 'Destinos',
  'HISTÓRICOS': 'Históricos', 'FINALIDADES': 'Finalidades', 'FORMAS': 'Formas de pagamento', 'EQUIPES': 'Equipes / responsáveis',
  'ENSACADORES': 'Ensacadores / descrições', 'MUNICÍPIOS': 'Municípios', 'DESTINOS ENTREGA': 'Destinos de entrega', 'MODALIDADES': 'Modalidades de pagamento (ensacamento)', 'TIPOS DE CREDOR': 'Tipos de credor'
};
let OPC_ITENS = [];
async function carregarOpcoes() {
  try {
    LISTAS = await api('getListas'); aplicarListas();
    const sel = $('#o-lista'), atual = sel.value;
    sel.innerHTML = Object.keys(ROTULOS).map(n => `<option value="${esc(n)}">${esc(ROTULOS[n])}</option>`).join('');
    if (atual) sel.value = atual;
    desenharOpcoes();
  } catch (e) { toast(e.message, true); }
}
function desenharOpcoes() {
  const n = $('#o-lista').value;
  OPC_ITENS = (LISTAS[n] || []).slice().sort((a, b) => String(a).localeCompare(String(b), 'pt-BR'));
  $('#tb-opc').innerHTML = `<thead><tr><th>${esc(ROTULOS[n] || n)} (${OPC_ITENS.length})</th><th></th></tr></thead><tbody>${OPC_ITENS.map((x, i) =>
    `<tr><td>${esc(x)}</td><td><button class="mini" data-i="${i}" data-a="ren">✎ Renomear</button> <button class="mini" data-i="${i}" data-a="del">✕ Remover</button></td></tr>`).join('')}</tbody>`;
}
$('#o-lista').onchange = desenharOpcoes;
$('#tb-opc').onclick = async ev => {
  const b = ev.target.closest('button'); if (!b) return;
  const n = $('#o-lista').value, item = OPC_ITENS[Number(b.dataset.i)];
  try {
    if (b.dataset.a === 'del') {
      if (!(await modal('Remover "' + item + '" da lista? Os registros já gravados não são alterados.'))) return;
      await api('removerOpcao', n, item); toast('Opção removida.');
    } else {
      const novo = await modal('Novo texto para "' + item + '" (também será atualizado nos registros já gravados):', true, item);
      if (novo === null || !novo.trim() || novo.trim() === item) return;
      const q = await api('renomearOpcao', n, item, novo.trim()); toast('Renomeado. ' + q + ' registro(s) atualizado(s).');
    }
    LISTAS = await api('getListas'); aplicarListas(); desenharOpcoes();
  } catch (e) { toast(e.message, true); }
};
$('#o-add').onclick = async () => {
  const n = $('#o-lista').value, v = $('#o-novo').value;
  try { await api('addOpcao', n, v); $('#o-novo').value = ''; toast('Opção adicionada.'); LISTAS = await api('getListas'); aplicarListas(); desenharOpcoes(); }
  catch (e) { toast(e.message, true); }
};
$('#o-novo').onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); $('#o-add').click(); } };
$('#o-backup').onclick = async () => { try { toast('Backup criado: ' + await api('backupAgora')); } catch (e) { toast(e.message, true); } };
$('#o-reset').onclick = async () => {
  if (!(await modal('Restaurar as listas padrão da planilha? Opções que você criou nas listas fixas serão removidas (origens, destinos e similares são mantidos).'))) return;
  try { toast(await api('resetarListas')); await carregarOpcoes(); } catch (e) { toast(e.message, true); }
};

let CONFIG = {};
const TIPOS_BASE = [{ nome: 'Despesa', efeito: 'debito', base: true }, { nome: 'Receita', efeito: 'credito', base: true }];
function tiposCli() { return (CONFIG.tipos && CONFIG.tipos.length) ? CONFIG.tipos : TIPOS_BASE; }
function efeitoCli(nome) {
  const n = normCli(nome);
  const t = tiposCli().filter(x => normCli(x.nome) === n)[0];
  return t ? t.efeito : (n === 'RECEITA' ? 'credito' : 'debito');
}
function montarTipos() {
  const seg = $('#seg-nat'); if (!seg) return;
  const atual = (document.querySelector('input[name=natureza]:checked') || {}).value;
  const tipos = tiposCli();
  seg.innerHTML = tipos.map((t, i) => `<label><input type="radio" name="natureza" value="${esc(t.nome)}" ${(atual ? t.nome === atual : i === 0) ? 'checked' : ''}> ${esc(t.nome)}</label>`).join('');
  if (!document.querySelector('input[name=natureza]:checked') && seg.querySelector('input')) seg.querySelector('input').checked = true;
  const fn = $('#f-nat'), v = fn.value;
  fn.innerHTML = '<option value="">Todos os tipos</option>' + tipos.map(t => `<option value="${esc(t.nome)}">${esc(t.nome)}</option>`).join('');
  fn.value = v;
}
function aplicarTema() { document.body.classList.toggle('escuro', CONFIG.tema === 'escuro'); }
function aplicarMarca() {
  montarTipos();
  const n = CONFIG.nome || 'XRS';
  $('#logo-nome').textContent = n; $('#logo-sub').textContent = CONFIG.subtitulo || 'Controle Financeiro';
  $('#logo-ver').textContent = ' · ' + (CONFIG.versao || 'v18.4'); $('#login-titulo').textContent = n + ' · Acesso restrito';
  document.title = n + ' · ' + (CONFIG.subtitulo || 'Controle Financeiro');
}
let CFG_ABA = 'geral';
$$('#cfg-tabs button').forEach(b => b.onclick = () => {
  $$('#cfg-tabs button').forEach(x => x.classList.toggle('on', x === b));
  $$('.cpane').forEach(p => p.style.display = p.id === 'c-' + b.dataset.c ? '' : 'none');
  carregarCfgAba(b.dataset.c);
});
async function carregarConfig() {
  try {
    const c = await api('getConfig'); CONFIG = Object.assign(CONFIG, c);
    $('#cfg-nome').value = c.nome; $('#cfg-sub').value = c.subtitulo; $('#cfg-tema').value = c.tema;
    $('#cfg-dias').value = c.diasAlerta; $('#cfg-prx').value = c.prefixoRepasse; $('#cfg-psilo').value = c.prefixoSilo;
    await carregarCfgAba(CFG_ABA);
  } catch (e) { toast(e.message, true); }
}
async function carregarCfgAba(a) {
  CFG_ABA = a;
  try {
    if (a === 'cf') { renderTipos(); await carregarCfListas(); }
    if (a === 'acesso') await carregarAcesso();
    if (a === 'dados' || a === 'sobre') await carregarDiag();
    if (a === 'log') await carregarLog();
  } catch (e) { toast(e.message, true); }
}
async function salvarCfg() {
  try {
    const c = await api('salvarConfig', { nome: $('#cfg-nome').value, subtitulo: $('#cfg-sub').value, tema: $('#cfg-tema').value,
      diasAlerta: $('#cfg-dias').value, prefixoRepasse: $('#cfg-prx').value, prefixoSilo: $('#cfg-psilo').value });
    CONFIG = Object.assign(CONFIG, c); aplicarTema(); aplicarMarca(); toast('Configurações salvas.');
  } catch (e) { toast(e.message, true); }
}
$$('.cfg-salvar').forEach(b => b.onclick = salvarCfg);

let ACESSO = { usuarios: [] };
const PERFIS_ROTULO = { admin: 'Administrador', editor: 'Editor (lança e edita)', consulta: 'Somente consulta', pendente: 'Aguardando liberação', bloqueado: 'Bloqueado' };
async function carregarAcesso() {
  const a = await api('getAcesso'); ACESSO = a;
  $('#tb-users').innerHTML = `<thead><tr><th>E-MAIL</th><th>PERFIL</th><th></th></tr></thead><tbody>${a.usuarios.map(u =>
    `<tr><td>${esc(u.u)} ${u.u === a.eu ? '<small>(você)</small>' : ''}</td><td>${esc(PERFIS_ROTULO[u.perfil] || u.perfil)}</td>
     <td><button class="mini" data-a="ed" data-u="${esc(u.u)}">✎ Mudar perfil</button> <button class="mini" data-a="rm" data-u="${esc(u.u)}">⛔ Bloquear</button></td></tr>`).join('')}</tbody>`;
}
$('#tb-users').onclick = async ev => {
  const b = ev.target.closest('button'); if (!b) return;
  const u = ACESSO.usuarios.find(x => x.u === b.dataset.u); if (!u) return;
  if (b.dataset.a === 'ed') { $('#us-u').value = u.u; $('#us-perfil').value = u.perfil; $('#us-perfil').focus(); return; }
  if (!(await modal('Bloquear o acesso de "' + u.u + '"? A conta continua existindo, mas não entra mais no sistema.'))) return;
  try { await api('removerUsuario', u.u); toast('Usuário bloqueado.'); carregarAcesso(); } catch (e) { toast(e.message, true); }
};
$('#us-salvar').onclick = async () => {
  try {
    await api('salvarUsuario', { u: $('#us-u').value, perfil: $('#us-perfil').value });
    $('#us-u').value = ''; toast('Perfil salvo.'); carregarAcesso();
  } catch (e) { toast(e.message, true); }
};

let CRED_DATA = null, CRED_SEL = '';
const fm2 = n => (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('pt-BR');
async function carregarCredores() {
  try {
    const d = await api('getCredores'); CRED_DATA = d; CACHE.CRED = d.credores;
    const t = d.totais;
    $('#cred-cards').innerHTML = [
      ['VOCÊ DEVE (saldo com juros)', brl(t.saldo), 'divida'], ['CAPITAL (dívida inicial + novos)', brl(t.capital), ''], ['JUROS ACUMULADOS (+)', brl(t.juros), 'divida'],
      ['TOTAL COM JUROS', brl(t.totalDevido), ''], ['PAGO / ABATIDO (−)', brl(t.pagos) + (t.pagosJuros ? ' · juros ' + brl(t.pagosJuros) : ''), 'cred'], ['PAGAMENTOS AINDA NÃO PAGOS', brl(t.pendente), '']
    ].map(c => `<div class="kpi ${c[2]}"><small>${c[0]}</small><b>${c[1]}</b></div>`).join('');
    const head = ['CREDOR', 'TIPO', 'CAPITAL', 'JUROS A.M.', 'MESES', 'JUROS (R$)', 'TOTAL DEVIDO', 'PAGO (−)', 'SALDO DEVEDOR', '% PAGO', 'VENC.', ''];
    $('#tb-cred').innerHTML = `<thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${d.credores.map((x, i) => `<tr class="linha" onclick="verExtrato(event,${i})">
      <td><b>${esc(x.credor)}</b></td><td>${esc(x.tipo)}</td><td class="n">${brl(x.capital)}</td><td>${x.taxa ? fm2(x.taxa) + '%' : ''}</td>
      <td>${x.taxa ? fm2(x.meses) + (x.mesesAuto ? ' <small title="calculado desde a data de início">(auto)</small>' : '') : ''}</td>
      <td class="n">${x.juros ? brl(x.juros) : ''}</td><td class="n">${brl(x.totalDevido)}</td><td class="n rec">${x.pagos ? brl(x.pagos) : ''}</td>
      <td class="n ${x.saldo > 0 ? 'valor-d' : 'valor-r'}">${brl(x.saldo)}${x.saldo <= 0 ? ' <span class="badge ok">Quitado</span>' : ''}</td>
      <td>${x.pct === null ? '' : `<span class="pbar"><i style="width:${x.pct}%"></i></span> ${x.pct}%`}</td><td>${dbr(x.vencimento)}</td>
      <td style="white-space:nowrap"><button class="mini" onclick="editar('CRED',${x._row})">✎</button> <button class="mini" onclick="apagar('CRED',${x._row})">✕</button></td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="2">${d.credores.length} credor(es)</td><td class="n">${brl(t.capital)}</td><td></td><td></td><td class="n">${brl(t.juros)}</td><td class="n">${brl(t.totalDevido)}</td><td class="n rec">${brl(t.pagos)}</td><td class="n valor-d">${brl(t.saldo)}</td><td colspan="3"></td></tr></tfoot>`;
    desenharExtrato();
  } catch (e) { toast(e.message, true); }
}
function verExtrato(ev, i) {
  if (ev.target.closest('button')) return;
  const nome = CRED_DATA.credores[i].credor;
  CRED_SEL = CRED_SEL === nome ? '' : nome; desenharExtrato();
}
function desenharExtrato() {
  const box = $('#cred-extrato');
  const c = CRED_DATA && CRED_DATA.credores.find(x => x.credor === CRED_SEL);
  if (!c) { box.innerHTML = ''; CRED_SEL = ''; return; }
  const L = CRED_DATA.extrato[c.credor] || [];
  const resumo = `Capital ${brl(c.capital)}${c.taxa ? ` + juros ${brl(c.juros)} (${fm2(c.taxa)}% a.m. × ${fm2(c.meses)} mês(es)${c.mesesAuto ? ', automático' : ''})` : ''} = <b>${brl(c.totalDevido)}</b> · pago ${brl(c.pagos)}${c.pagosJuros ? ' (juros ' + brl(c.pagosJuros) + ')' : ''} · saldo devedor <b>${brl(c.saldo)}</b>`;
  box.innerHTML = `<div class="card"><b>Extrato — ${esc(c.credor)}</b><p class="nota">${resumo}</p>${L.length ? `<div class="tabela-wrap" style="margin-top:8px;max-height:300px"><table><thead><tr><th>DATA</th><th>TIPO</th><th>CATEGORIA</th><th>HISTÓRICO</th><th>VALOR</th><th>PAGO?</th><th>EFEITO NA DÍVIDA</th></tr></thead><tbody>${L.map(x =>
    `<tr><td>${dbr(x.data)}</td><td>${esc(x.natureza)}</td><td>${esc(x.tipo)}${x.ehJuros ? ' <span class="badge">juros</span>' : ''}</td><td>${esc(x.historico)}</td><td class="n">${brl(x.valor)}</td><td>${esc(x.pago)}</td>
     <td class="n ${x.efeito < 0 ? 'valor-r' : x.efeito > 0 ? 'valor-d' : ''}">${x.efeito === 0 ? 'ainda não abate' : (x.efeito < 0 ? '− ' : '+ ') + brl(Math.abs(x.efeito))}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="nota">Nenhum lançamento vinculado a este credor ainda. Ao cadastrar um lançamento, escolha o credor para abater a dívida.</p>'}</div>`;
}
$('#cred-refresh').onclick = carregarCredores;
$('#cred-importar').onclick = async () => {
  const salvo = localStorage.getItem('origemPlanilha') || '';
  const link = await modal('Cole o link do arquivo com os seus dados (.ods no Drive ou Planilha Google). Cada nome da coluna ORIGEM vira um credor, com a dívida inicial igual à soma da coluna VALOR.', true, salvo);
  if (link === null) return;
  try { localStorage.setItem('origemPlanilha', link); } catch (e) {}
  const b = $('#cred-importar'); b.disabled = true; b.textContent = 'Cadastrando...';
  try { toast(await api('cadastrarCredores', link)); LISTAS = await api('getListas'); aplicarListas(); await carregarCredores(); }
  catch (e) { toast(e.message, true); }
  b.disabled = false; b.textContent = 'Cadastrar credores da planilha (ORIGEM × VALOR)';
};
$('#cred-vincular').onclick = async () => {
  if (!(await modal('Vincular aos credores os pagamentos de juros já lançados cujo DESTINO é exatamente o nome de um credor? Lançamentos que já têm credor não são alterados.'))) return;
  try {
    const r = await api('vincularPagamentos');
    let msg = r.vinculados + ' pagamento(s) de juros vinculado(s) (' + brl(r.valor) + ').';
    if (r.semCredor.length) msg += ' Sem credor correspondente: ' + r.semCredor.map(x => x.destino + ' (' + x.qtd + ' lanç., ' + brl(x.valor) + ')').join('; ') + ' — edite esses lançamentos e escolha o credor.';
    toast(msg); await carregarCredores();
  } catch (e) { toast(e.message, true); }
};
$('#f-fin').elements['destino'].addEventListener('change', ev => {
  const f = $('#f-fin'), sc = f.elements['credor'];
  if (sc.value) return;
  const v = normCli(ev.target.value);
  const c = (LISTAS._CREDORES || []).find(x => normCli(x) === v);
  if (c) { sc.value = c; toast('Credor vinculado automaticamente: ' + c + ' (você pode alterar).'); }
});

function renderTipos() {
  const nomes = { debito: 'Débito (sai dinheiro)', credito: 'Crédito (entra dinheiro — azul)', neutro: 'Neutro (fora do saldo)' };
  $('#tb-tipos').innerHTML = `<thead><tr><th>TIPO</th><th>EFEITO NO SALDO</th><th></th></tr></thead><tbody>${tiposCli().map(t =>
    `<tr><td>${esc(t.nome)}</td><td>${nomes[t.efeito] || t.efeito}</td><td>${t.base ? '<small>fixo</small>' : `<button class="mini" data-n="${esc(t.nome)}">✕ Remover</button>`}</td></tr>`).join('')}</tbody>`;
}
$('#tb-tipos').onclick = async ev => {
  const b = ev.target.closest('button'); if (!b) return;
  if (!(await modal('Remover o tipo "' + b.dataset.n + '"?'))) return;
  try { CONFIG.tipos = await api('removerTipo', b.dataset.n); montarTipos(); renderTipos(); toast('Tipo removido.'); } catch (e) { toast(e.message, true); }
};
$('#tp-add').onclick = async () => {
  try { CONFIG.tipos = await api('addTipo', $('#tp-nome').value, $('#tp-efeito').value); $('#tp-nome').value = ''; montarTipos(); renderTipos(); toast('Tipo adicionado. Ele já aparece no cadastro de lançamentos.'); }
  catch (e) { toast(e.message, true); }
};
let CF_ITENS = [];
async function carregarCfListas() {
  try {
    LISTAS = await api('getListas'); aplicarListas();
    const sel = $('#cf-lista'), atual = sel.value;
    sel.innerHTML = Object.keys(ROTULOS).map(n => `<option value="${esc(n)}">${esc(ROTULOS[n])}</option>`).join('');
    sel.value = atual || 'CATEGORIAS DESPESA';
    desenharCfLista();
  } catch (e) { toast(e.message, true); }
}
function desenharCfLista() {
  const n = $('#cf-lista').value;
  CF_ITENS = (LISTAS[n] || []).slice().sort((a, b) => String(a).localeCompare(String(b), 'pt-BR'));
  $('#tb-cflista').innerHTML = `<thead><tr><th>${esc(ROTULOS[n] || n)} (${CF_ITENS.length})</th><th></th></tr></thead><tbody>${CF_ITENS.map((x, i) =>
    `<tr><td>${esc(x)}</td><td style="white-space:nowrap"><button class="mini" data-i="${i}" data-a="ren">✎ Renomear</button> <button class="mini" data-i="${i}" data-a="del">✕ Remover</button></td></tr>`).join('')}</tbody>`;
}
$('#cf-lista').onchange = desenharCfLista;
$('#tb-cflista').onclick = async ev => {
  const b = ev.target.closest('button'); if (!b) return;
  const n = $('#cf-lista').value, item = CF_ITENS[Number(b.dataset.i)];
  try {
    if (b.dataset.a === 'del') {
      if (!(await modal('Remover "' + item + '" da lista? Os registros já gravados não são alterados.'))) return;
      await api('removerOpcao', n, item); toast('Opção removida.');
    } else {
      const novo = await modal('Novo texto para "' + item + '" (também será atualizado nos registros já gravados):', true, item);
      if (novo === null || !novo.trim() || novo.trim() === item) return;
      const q = await api('renomearOpcao', n, item, novo.trim()); toast('Renomeado. ' + q + ' registro(s) atualizado(s).');
    }
    LISTAS = await api('getListas'); aplicarListas(); desenharCfLista();
  } catch (e) { toast(e.message, true); }
};
$('#cf-add').onclick = async () => {
  const n = $('#cf-lista').value, v = $('#cf-novo').value;
  try { await api('addOpcao', n, v); $('#cf-novo').value = ''; toast('Opção adicionada. Ela já aparece nos formulários.'); LISTAS = await api('getListas'); aplicarListas(); desenharCfLista(); }
  catch (e) { toast(e.message, true); }
};
$('#cf-novo').onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); $('#cf-add').click(); } };
$('#at-cred').onclick = () => ir('cred');
$('#at-loc').onclick = () => ir('est');

async function carregarDiag() {
  const d = await api('getDiagnostico');
  const nomes = { LANC: 'Lançamentos', ENS: 'Ensacamento', ENT: 'Entregas (carregos)', LOC: 'Locais de estoque', DIA: 'Diário' };
  $('#tb-diag').innerHTML = `<thead><tr><th>TABELA</th><th>REGISTROS</th></tr></thead><tbody>${Object.keys(nomes).map(k => `<tr><td>${nomes[k]}</td><td class="n">${nf(d.registros[k])}</td></tr>`).join('')}</tbody>`;
  $('#d-banco').href = d.url;
  $('#sobre').innerHTML = `<p><b>${esc(CONFIG.nome || 'XRS')}</b> — ${esc(CONFIG.subtitulo || '')}</p><p>Versão ${esc(d.versao)}</p><p>Banco de dados: ${esc(d.banco)}</p><p>Usuário atual: ${esc(d.usuario)} (${esc(d.perfil)})</p>`;
}
async function carregarLog() {
  const L = await api('getLog');
  $('#tb-log').innerHTML = `<thead><tr><th>QUANDO</th><th>USUÁRIO</th><th>AÇÃO</th><th>DETALHE</th></tr></thead><tbody>${L.map(x =>
    `<tr><td>${esc(x.quando)}</td><td>${esc(x.usuario)}</td><td>${esc(x.acao)}</td><td style="white-space:normal;max-width:480px;font-size:11.5px">${esc(x.detalhe)}</td></tr>`).join('')}</tbody>`;
}
$('#log-ref').onclick = () => carregarLog().catch(e => toast(e.message, true));
$('#d-importar').onclick = () => $('#importar').click();
$('#d-backup').onclick = () => $('#o-backup').click();
$('#d-reset').onclick = () => $('#o-reset').click();
$('#d-opcoes').onclick = () => ir('opc');

let AVISO_LOGIN = '';
function mostrarLogin(msg) {
  CONF_CACHE_ = null;
  $('#topo').classList.add('oculto'); $('#app').classList.add('oculto');
  $('#login').style.display = 'flex'; $('#login-erro').textContent = msg || AVISO_LOGIN || ''; AVISO_LOGIN = '';
}
function entrar() {
  $('#login').style.display = 'none'; $('#topo').classList.remove('oculto'); $('#app').classList.remove('oculto');
  iniciar();
}
async function iniciarSessao() {
  const p = await carregarPerfil();
  if (!p) { mostrarLogin(''); return; }
  if (['admin', 'editor', 'consulta'].indexOf(p.perfil) < 0) {
    AVISO_LOGIN = p.perfil === 'bloqueado' ? 'Seu acesso está bloqueado. Fale com o administrador.' : 'Conta criada. Aguarde o administrador liberar o seu acesso.';
    await sb.auth.signOut(); mostrarLogin(''); return;
  }
  CONFIG = await api('getConfig'); CONFIG.ativo = true; aplicarTema(); aplicarMarca();
  $('#sair').classList.remove('oculto');
  const adm = p.perfil === 'admin';
  const bCfg = document.querySelector('#menu button[data-v="cfg"]'); if (bCfg) bCfg.style.display = adm ? '' : 'none';
  entrar();
}
function lerLogin() {
  const f = $('#f-login');
  return { email: f.elements['email'].value.trim().toLowerCase(), senha: f.elements['p'].value };
}
$('#f-login').onsubmit = async ev => {
  ev.preventDefault();
  const f = ev.target, btn = f.querySelector('.primario'); btn.disabled = true; $('#login-erro').textContent = '';
  try {
    const { email, senha } = lerLogin();
    const r = await sb.auth.signInWithPassword({ email: email, password: senha });
    if (r.error) throw new Error(r.error.message === 'Invalid login credentials' ? 'E-mail ou senha incorretos.' : r.error.message);
    f.reset(); await iniciarSessao();
  } catch (e) { $('#login-erro').textContent = String((e && e.message) || e); }
  btn.disabled = false;
};
$('#l-criar').onclick = async () => {
  const { email, senha } = lerLogin(); $('#login-erro').textContent = '';
  if (!email || senha.length < 8) { $('#login-erro').textContent = 'Informe o e-mail e uma senha de pelo menos 8 caracteres.'; return; }
  const r = await sb.auth.signUp({ email: email, password: senha, options: { emailRedirectTo: location.origin + location.pathname } });
  if (r.error) { $('#login-erro').textContent = r.error.message; return; }
  if (r.data.session) { await iniciarSessao(); return; }
  $('#login-erro').textContent = 'Conta criada. Confirme o e-mail (se o Supabase pedir) e aguarde o administrador liberar o acesso.';
};
$('#l-esqueci').onclick = async () => {
  const { email } = lerLogin();
  if (!email) { $('#login-erro').textContent = 'Digite o e-mail e clique de novo em "Esqueci a senha".'; return; }
  const r = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  $('#login-erro').textContent = r.error ? r.error.message : 'Enviamos um link para redefinir a senha (veja também o spam).';
};
async function redefinirSenha() {
  const nova = await modal('Digite a nova senha (mínimo 8 caracteres):', true, '');
  if (nova === null) return;
  if (nova.length < 8) { toast('A senha precisa ter pelo menos 8 caracteres.', true); return; }
  const r = await sb.auth.updateUser({ password: nova });
  toast(r.error ? r.error.message : 'Senha alterada.', !!r.error);
}
$('#sair').onclick = async () => { await sb.auth.signOut(); };
/* ===== FATURAMENTO (notas fiscais) E ANEXOS ===== */
(function () {
  'use strict';
  var E = function (s) { return typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var BRL = function (v) { return typeof brl === 'function' ? brl(v) : Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); };
  var DBR = function (d) { var m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '/' + m[2] + '/' + m[1] : String(d || ''); };
  var NF = function (v) { return Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 }); };
  var TOAST = function (m, err) { if (typeof toast === 'function') toast(m, err); else alert(m); };
  var NORM = function (s) { return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim(); };
  var Q = function (s, r) { return (r || document).querySelector(s); };
  var QA = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };

  function parseAnx(s) {
    return String(s || '').split('|').filter(Boolean).map(function (x) { var i = x.indexOf('~'); return { id: x.slice(0, i), nome: x.slice(i + 1) }; }).filter(function (a) { return a.id; });
  }
  function urlAnx(id) { return URL_ANEXO.ehUuid(id) ? '#anx:' + encodeURIComponent(id) : 'https://drive.google.com/file/d/' + encodeURIComponent(id) + '/view'; }
  if (typeof __FAT_TEST__ !== 'undefined') { __FAT_TEST__.f = { parseAnx: parseAnx }; }

  try {
    if (typeof document === 'undefined' || !document.getElementById) return;

    function lerArquivo(file) {
      return new Promise(function (resolve, reject) {
        var nomeBase = file.name || 'arquivo';
        var tipo = file.type || (/\.pdf$/i.test(nomeBase) ? 'application/pdf' : (/\.xml$/i.test(nomeBase) ? 'text/xml' : ''));
        var fr = new FileReader();
        fr.onerror = function () { reject(new Error('Não consegui ler o arquivo ' + nomeBase + '.')); };
        fr.onload = function () {
          var url = String(fr.result), cru = { nome: nomeBase, mime: tipo, b64: url.split(',')[1] || '' };
          if (!/^image\/(jpeg|jpg|png|webp)$/.test(tipo)) {
            if (file.size > 8 * 1024 * 1024) { reject(new Error(nomeBase + ' passa de 8 MB.')); return; }
            resolve(cru); return;
          }
          var img = new Image();
          img.onerror = function () { if (file.size > 8 * 1024 * 1024) reject(new Error(nomeBase + ' passa de 8 MB.')); else resolve(cru); };
          img.onload = function () {
            var k = Math.min(1, 1600 / Math.max(img.width, img.height));
            var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
            var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
            resolve({ nome: nomeBase.replace(/\.[^.]+$/, '') + '.jpg', mime: 'image/jpeg', b64: c.toDataURL('image/jpeg', 0.82).split(',')[1] });
          };
          img.src = url;
        };
        fr.readAsDataURL(file);
      });
    }

    function montarAnexos(host, input, leitor, titulo) {
      host.className = 'anx';
      host.innerHTML = (titulo || '<b>📎 Anexos</b> <span class="st">PDF, foto ou XML — até 8 MB cada</span>') +
        '<div style="margin-top:6px"><button type="button" class="mini" data-a="arq">＋ Anexar PDF / arquivo</button> <button type="button" class="mini" data-a="foto">📷 Tirar foto</button> <span class="st" data-s></span></div>' +
        '<input type="file" data-k="arq" accept="application/pdf,image/*,.xml,text/xml" multiple style="display:none">' +
        '<input type="file" data-k="foto" accept="image/*" capture="environment" style="display:none">' +
        '<ul></ul>';
      var ul = Q('ul', host), status = Q('[data-s]', host), fArq = Q('[data-k=arq]', host), fFoto = Q('[data-k=foto]', host);
      function render() {
        var L = parseAnx(input.value); host._last = input.value;
        ul.innerHTML = L.length ? L.map(function (a, i) {
          return '<li><a href="' + urlAnx(a.id) + '" target="_blank" rel="noopener">📄 ' + E(a.nome) + '</a> <button type="button" class="mini" data-i="' + i + '" title="Tirar da lista (o arquivo continua no Drive)">✕</button></li>';
        }).join('') : '<li class="st">Nenhum anexo.</li>';
      }
      async function enviar(files) {
        files = [].slice.call(files || []);
        if (!files.length) return;
        host.dataset.busy = '1';
        try {
          for (var i = 0; i < files.length; i++) {
            status.textContent = 'Enviando ' + (i + 1) + '/' + files.length + '...';
            try {
              var d = await lerArquivo(files[i]);
              var r = await api('salvarAnexo', d.nome, d.mime, d.b64);
              var link = r.id + '~' + r.nome;
              input.value = (input.value ? input.value + '|' : '') + link;
              render();
              if (leitor) {
                status.textContent = 'Lendo a nota ' + (i + 1) + '/' + files.length + '...';
                var consumido = false;
                try { consumido = await leitor(files[i], link); } catch (e2) { TOAST('Não consegui ler ' + (files[i].name || 'o arquivo') + ': ' + (e2 && e2.message ? e2.message : e2) + ' Preencha os campos manualmente.', true); }
                if (consumido) { input.value = input.value.split('|').filter(function (x) { return x !== link; }).join('|'); render(); }
              }
            } catch (e) { TOAST((files[i].name || 'Arquivo') + ': ' + (e && e.message ? e.message : e), true); }
          }
        } finally { host.dataset.busy = '0'; status.textContent = ''; render(); }
      }
      host.addEventListener('click', function (ev) {
        var b = ev.target.closest('button'); if (!b) return;
        if (b.dataset.a === 'arq') fArq.click();
        else if (b.dataset.a === 'foto') fFoto.click();
        else if (b.dataset.i !== undefined) { var L = parseAnx(input.value); L.splice(Number(b.dataset.i), 1); input.value = L.map(function (a) { return a.id + '~' + a.nome; }).join('|'); render(); }
      });
      fArq.onchange = function () { var f = fArq.files; enviar(f).then(function () { fArq.value = ''; }); };
      fFoto.onchange = function () { var f = fFoto.files; enviar(f).then(function () { fFoto.value = ''; }); };
      var form = input.form;
      if (form) {
        form.addEventListener('reset', function () { setTimeout(render, 0); });
        form.addEventListener('submit', function (ev) {
          if (host.dataset.busy === '1') { ev.preventDefault(); ev.stopImmediatePropagation(); TOAST('Aguarde o envio do anexo terminar para salvar.', true); }
        }, true);
      }
      setInterval(function () { if (input.value !== host._last) render(); }, 400);
      render();
      return host;
    }

    // anexos (PDF / foto) no cadastro de receitas / despesas
    var fFin = document.getElementById('f-fin');
    if (fFin && document.getElementById('anx-lanc')) montarAnexos(document.getElementById('anx-lanc'), Q('[name=anexos]', fFin));

    // 📎 nas linhas do Controle Financeiro
    var tCtrl = document.getElementById('tb-ctrl');
    function decorarControle() {
      if (!tCtrl || typeof filtrarControle !== 'function') return;
      var L; try { L = filtrarControle(); } catch (e) { return; }
      var rows = QA('tbody > tr:not(.det)', tCtrl);
      if (!L || rows.length !== L.length) return;
      rows.forEach(function (tr, i) {
        var a = parseAnx(L[i].anexos);
        if (!a.length || Q('.anx-link', tr) || !tr.lastElementChild) return;
        tr.lastElementChild.insertAdjacentHTML('afterbegin', a.map(function (x) {
          return '<a class="anx-link" href="' + urlAnx(x.id) + '" target="_blank" rel="noopener" title="' + E(x.nome) + '" onclick="event.stopPropagation()">📎</a>';
        }).join(''));
      });
    }
    if (tCtrl && window.MutationObserver) { new MutationObserver(decorarControle).observe(tCtrl, { childList: true }); setTimeout(decorarControle, 600); }


    // ---------- leitura de notas fiscais (XML / PDF / foto) ----------
    var SO_DIG = function (s) { return String(s == null ? '' : s).replace(/\D/g, ''); };
    function fmtDoc(d) {
      d = SO_DIG(d);
      if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
      if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
      return d;
    }
    function fmtCep(c) { c = SO_DIG(c); return c.length === 8 ? c.slice(0, 5) + '-' + c.slice(5) : c; }
    function fmtNum(n) { return String(Math.round(Number(n) * 100) / 100).replace('.', ','); }
    function arred(n) { return Math.floor(Number(n) + 0.5); }
    function fmtInt(n) { return String(arred(n)); }
    function numBr(s) { return Number(String(s).replace(/\./g, '').replace(',', '.')); }
    function tagX(s, t) { var m = String(s || '').match(new RegExp('<' + t + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + t + '>')); return m ? m[1].trim() : ''; }
    function dadosParte(bloco, ender) {
      var e = tagX(bloco, ender);
      var uf = tagX(e, 'UF'), mun = tagX(e, 'xMun');
      return {
        doc: tagX(bloco, 'CNPJ') || tagX(bloco, 'CPF'), nome: tagX(bloco, 'xNome'), ie: tagX(bloco, 'IE'),
        endereco: [tagX(e, 'xLgr'), tagX(e, 'nro'), tagX(e, 'xCpl'), tagX(e, 'xBairro')].filter(Boolean).join(', '),
        municipio: mun ? mun + (uf ? ' – ' + uf : '') : '', cep: fmtCep(tagX(e, 'CEP'))
      };
    }
    function nomeProduto(x) {
      var n = String(x || '').toUpperCase();
      if (n.indexOf('MILHO') >= 0) return 'SILAGEM DE MILHO';
      if (n.indexOf('SORGO') >= 0) return 'SILAGEM DE SORGO';
      return String(x || '').trim();
    }
    // quem é o fornecedor/cliente: usa o CNPJ da empresa (quando informado); sem ele, usa o tipo da nota (0 = entrada emitida por você)
    function escolherParte(emit, dest, sentido, own, tpNF) {
      if (sentido === 'Saída') return { parte: dest, propria: '' };
      var ed = SO_DIG(emit.doc), dd = SO_DIG(dest.doc);
      if (own && ed === own) return { parte: dest, propria: 'SIM' };
      if (own && dd === own) return { parte: emit, propria: 'NÃO' };
      return tpNF === '0' ? { parte: dest, propria: 'SIM' } : { parte: emit, propria: 'NÃO' };
    }
    function dataIso(s) { var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[0] : ''; }
    function lerNfXml(txt, sentido, own) {
      var av = [], inf = tagX(txt, 'infNFe') || txt;
      var ide = tagX(inf, 'ide'), emit = dadosParte(tagX(inf, 'emit'), 'enderEmit'), dest = dadosParte(tagX(inf, 'dest'), 'enderDest');
      var tot = tagX(inf, 'ICMSTot');
      var dh = tagX(ide, 'dhEmi') || tagX(ide, 'dEmi');
      var itens = [], re = /<det\b[^>]*>([\s\S]*?)<\/det>/g, m, somaProd = 0;
      while ((m = re.exec(inf))) { var p = tagX(m[1], 'prod'); itens.push({ nome: tagX(p, 'xProd'), q: Number(tagX(p, 'qCom')) || 0, un: tagX(p, 'uCom').toUpperCase() }); somaProd += Number(tagX(p, 'vProd')) || 0; }
      var vNF = Number(tagX(tot, 'vNF')) || Number(tagX(inf, 'vNF')) || 0;
      if (!vNF && somaProd) { vNF = somaProd; av.push('Valor somado dos itens (vNF ausente): confira.'); }
      var c = { numero: tagX(ide, 'nNF'), data: dataIso(dh), dataLiberacao: dataIso(tagX(ide, 'dhSaiEnt') || tagX(ide, 'dSaiEnt')), valor: vNF ? fmtNum(vNF) : '' };
      var q = itens.reduce(function (s, i) { return s + i.q; }, 0);
      var sel = escolherParte(emit, dest, sentido, own, tagX(ide, 'tpNF'));
      if (sentido === 'Saída') {
        c.produto = itens.length ? nomeProduto(itens[0].nome) : '';
        c.qtd = q ? fmtNum(q) : '';
        c.codParte = '';
      } else {
        c.emissaoPropria = sel.propria;
        if (itens.length && itens.every(function (i) { return /^(SC|SACO|SACA|SC60|SC50)/.test(i.un); })) c.qtd = fmtInt(q);
        else if (itens.length) av.push('A nota está em ' + (itens[0].un || 'outra unidade') + ': informe a quantidade em sacos.');
      }
      var pt = sel.parte;
      if (sentido !== 'Saída') { c.parte = pt.nome; c.doc = fmtDoc(pt.doc); c.ie = /^\d/.test(pt.ie) ? pt.ie : ''; c.endereco = pt.endereco; c.municipio = pt.municipio; c.cep = pt.cep; }
      var falta = ['numero', 'data', 'valor'].filter(function (k) { return !c[k]; });
      if (falta.length) av.push('Não encontrei no XML: ' + falta.join(', ') + '.');
      return { campos: c, avisos: av, fonte: 'xml', confiavel: !falta.length };
    }
    function chaveValida(t) {
      var plano = String(t || '').replace(/(\d)[\s.]+(?=\d)/g, '$1'), re = /\d{44}/g, m;
      while ((m = re.exec(plano))) if (m[0].substr(20, 2) === '55' || m[0].substr(20, 2) === '65') return m[0];
      return '';
    }
    // valores em R$ (formato 1.234,56 ou 1234,56) de um trecho
    function valoresMonetarios(s) {
      var out = [], re = /\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2}/g, m;
      while ((m = re.exec(String(s || '')))) out.push(numBr(m[0]));
      return out;
    }
    // O DANFE traz os rótulos numa linha e os valores na linha de baixo: após "VALOR TOTAL DA NOTA" vêm vários valores
    // (frete, seguro, desconto, outras despesas, IPI e o total); o total da nota é o maior deles.
    function acharValorTotal(P) {
      var re = /V(?:ALOR|\.)?\s*TOTAL\s+DA\s+(?:NOTA|NF-?E?)/gi, m, achados = [];
      while ((m = re.exec(P))) {
        var trecho = P.substr(m.index + m[0].length, 260);
        var corte = trecho.search(/TRANSPORTADOR|DADOS DOS PRODUTOS|DADOS ADICIONAIS|ISSQN|VOLUMES/i);
        if (corte > 0) trecho = trecho.slice(0, corte);
        var vs = valoresMonetarios(trecho).slice(0, 8);
        if (vs.length) achados.push(Math.max.apply(null, vs));
      }
      return achados.length ? Math.max.apply(null, achados) : 0;
    }
    function lerNfTexto(txt, sentido, own) {
      var T = String(txt || '').replace(/\r/g, ''), P = T.replace(/\s+/g, ' '), av = [], c = {};
      var chave = chaveValida(P);
      if (chave) c.numero = String(parseInt(chave.substr(25, 9), 10));
      else { var mn = P.match(/(?:NF-?E|NOTA FISCAL)[^\d]{0,60}N[º°o.]*\s*([\d.]{1,11})/i); if (mn) c.numero = String(parseInt(SO_DIG(mn[1]), 10)); }
      // datas: prefere a que bate com o mês/ano da chave; a liberação (saída/entrada) é a data que vem logo depois
      var datas = [], rd = /(\d{2})\/(\d{2})\/(\d{4})/g, md;
      while ((md = rd.exec(P))) datas.push({ iso: md[3] + '-' + md[2] + '-' + md[1], pos: md.index });
      var iniD = 0;
      if (chave) { var aamm = chave.substr(2, 4); iniD = Math.max(0, datas.findIndex(function (d) { return d.iso.substr(2, 2) + d.iso.substr(5, 2) === aamm; })); }
      else { var me = P.match(/EMISS[ÃA]O/i); if (me) { var k = datas.findIndex(function (d) { return d.pos > me.index; }); if (k >= 0) iniD = k; } }
      if (datas[iniD]) {
        c.data = datas[iniD].iso;
        var prox = datas[iniD + 1];
        if (prox && prox.pos - datas[iniD].pos < 170) c.dataLiberacao = prox.iso;
      }
      var vt = acharValorTotal(P);
      if (vt) c.valor = fmtNum(vt);
      else {
        var todos = valoresMonetarios(P);
        if (todos.length) { c.valor = fmtNum(Math.max.apply(null, todos)); av.push('Valor estimado (maior valor do documento): confira.'); }
      }
      var cnpjEmit = chave ? chave.substr(6, 14) : '';
      var emitDoc = cnpjEmit ? (cnpjEmit.substr(0, 3) === '000' ? cnpjEmit.substr(3) : cnpjEmit) : '';
      var docs = (P.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2}/g) || []).map(SO_DIG).filter(function (v, i, a) { return a.indexOf(v) === i; });
      var destDoc = docs.filter(function (d) { return d !== emitDoc; })[0] || '';
      var mEmit = P.match(/RECEBEMOS DE\s+(.+?)\s+OS PRODUTOS/i), mDest = P.match(/DESTINAT[ÁA]RIO\s*\/?\s*REMETENTE\s+NOME\s*\/?\s*RAZ[ÃA]O SOCIAL\s+(.+?)\s+(?:CNPJ|CPF)/i);
      var emit = { doc: emitDoc, nome: mEmit ? mEmit[1].trim() : '' };
      var dest = { doc: destDoc, nome: mDest ? mDest[1].trim() : '' };
      var mi = P.match(/INSCRI[ÇC][ÃA]O ESTADUAL\s+([\d.\-]{5,})/gi);
      var mEnd = P.match(/ENDERE[ÇC]O\s+(.+?)\s+BAIRRO[^A-Za-z]*/i), mMun = P.match(/MUNIC[ÍI]PIO\s+(.+?)\s+(?:UF|FONE)/i), mUf = P.match(/\bUF\s+([A-Z]{2})\b/), mCep = P.match(/CEP\s*[:]?\s*(\d{5}-?\d{3})/i);
      if (sentido === 'Saída') {
        c.produto = /SORGO/i.test(P) && !/MILHO/i.test(P) ? 'SILAGEM DE SORGO' : (/MILHO/i.test(P) ? 'SILAGEM DE MILHO' : '');
        var mq = P.match(/SILAGEM[^\d]{0,60}\d{8}\s+\d{3,4}\s+\d{4}\s+\w{1,3}\s+([\d.]+,\d{2,4})/i);
        if (mq) c.qtd = mq[1].replace(/\./g, '').replace(/,00$/, '');
      } else {
        var sel = escolherParte(emit, dest, sentido, own, own ? '' : '1');
        if (own) c.emissaoPropria = sel.propria; else av.push('Informe se a emissão é própria.');
        var pt = sel.parte;
        c.parte = pt.nome; c.doc = fmtDoc(pt.doc);
        if (sel.parte === dest) {
          if (mi && mi.length) c.ie = (mi[mi.length - 1].match(/[\d.\-]{5,}/) || [''])[0];
          if (mEnd) c.endereco = mEnd[1].trim();
          if (mMun) c.municipio = mMun[1].trim() + (mUf ? ' – ' + mUf[1] : '');
          if (mCep) c.cep = fmtCep(mCep[1]);
        }
      }
      var falta = ['numero', 'data', 'valor'].filter(function (k) { return !c[k]; });
      if (falta.length) av.push('Não encontrei no arquivo: ' + falta.join(', ') + '.');
      av.push('Texto lido de PDF/foto: confira os campos preenchidos.');
      return { campos: c, avisos: av, fonte: 'texto', confiavel: !!(chave && c.numero && c.data && c.valor && !/estimado/.test(av.join(' '))) };
    }
    if (typeof __FAT_TEST__ !== 'undefined') { __FAT_TEST__.p = { lerNfXml: lerNfXml, lerNfTexto: lerNfTexto, chaveValida: chaveValida, acharValorTotal: acharValorTotal, valoresMonetarios: valoresMonetarios }; }

    var PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build';
    function carregarScript(url) {
      return new Promise(function (ok, err) {
        var s = document.createElement('script'); s.src = url; s.onload = ok; s.onerror = function () { err(new Error('Não consegui carregar a biblioteca de leitura (verifique a internet).')); };
        document.head.appendChild(s);
      });
    }
    function lerComoTexto(file) {
      return new Promise(function (ok, err) { var r = new FileReader(); r.onload = function () { ok(String(r.result)); }; r.onerror = function () { err(new Error('Não consegui ler o arquivo.')); }; r.readAsText(file); });
    }
    function lerComoBuffer(file) {
      return new Promise(function (ok, err) { var r = new FileReader(); r.onload = function () { ok(r.result); }; r.onerror = function () { err(new Error('Não consegui ler o arquivo.')); }; r.readAsArrayBuffer(file); });
    }
    async function ocr(alvo) {
      if (!window.Tesseract) await carregarScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
      var r = await window.Tesseract.recognize(alvo, 'por');
      return (r && r.data && r.data.text) || '';
    }
    async function textoDoPdf(file) {
      if (!window.pdfjsLib) await carregarScript(PDFJS + '/pdf.min.js');
      var lib = window.pdfjsLib;
      try {
        var w = await fetch(PDFJS + '/pdf.worker.min.js').then(function (r) { return r.text(); });
        lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([w], { type: 'text/javascript' }));
      } catch (e) { lib.GlobalWorkerOptions.workerSrc = PDFJS + '/pdf.worker.min.js'; }
      var pdf = await lib.getDocument({ data: new Uint8Array(await lerComoBuffer(file)) }).promise;
      var partes = [];
      for (var p = 1; p <= Math.min(pdf.numPages, 3); p++) {
        var tc = await (await pdf.getPage(p)).getTextContent(), linhas = [];
        tc.items.slice().sort(function (a, b) { return (b.transform[5] - a.transform[5]) || (a.transform[4] - b.transform[4]); }).forEach(function (it) {
          var ult = linhas[linhas.length - 1];
          if (ult && Math.abs(ult.y - it.transform[5]) < 3) ult.t += ' ' + it.str; else linhas.push({ y: it.transform[5], t: it.str });
        });
        partes.push(linhas.map(function (l) { return l.t; }).join('\n'));
      }
      var texto = partes.join('\n');
      if (texto.replace(/\s/g, '').length < 80) {          // PDF escaneado: lê a 1ª página por OCR
        var pg = await pdf.getPage(1), vp = pg.getViewport({ scale: 2 }), cv = document.createElement('canvas');
        cv.width = vp.width; cv.height = vp.height;
        await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
        texto = await ocr(cv);
      }
      return texto;
    }
    async function cnpjEmpresa() {
      var v = ''; try { v = localStorage.getItem('cnpjEmpresa'); } catch (e) { /* sem storage */ }
      if (v === null || v === undefined || v === '') {
        var r = await modal('Para saber quem é fornecedor e quem é cliente na nota, informe o CNPJ da sua empresa (somente números ou com pontuação). Deixe em branco para pular.', true, '');
        v = SO_DIG(r || '') || '-';
        try { localStorage.setItem('cnpjEmpresa', v); } catch (e) { /* sem storage */ }
      }
      return v === '-' ? '' : SO_DIG(v);
    }
    async function lerDocumento(file, sentido) {
      var nome = String(file.name || ''), tipo = String(file.type || '');
      var own = await cnpjEmpresa();
      if (/\.xml$/i.test(nome) || /xml/.test(tipo)) return lerNfXml(await lerComoTexto(file), sentido, own);
      var texto;
      if (/pdf/.test(tipo) || /\.pdf$/i.test(nome)) texto = await textoDoPdf(file);
      else if (/^image\//.test(tipo)) texto = await ocr(file);
      else throw new Error('Formato não suportado para leitura automática.');
      try { window.__ultimoTextoNota = texto; console.log('Texto lido da nota (' + texto.length + ' caracteres):\n' + texto); } catch (e) { /* console indisponível */ }
      return lerNfTexto(texto, sentido, own);
    }


    // ---------- aba Faturamento: campos da planilha + situação, datas e relatório ----------
    var sec = document.getElementById('v-fat');
    if (!sec) return;
    var DADOS = { linhas: [], regras: {} };
    var FORMS = { Entrada: document.getElementById('f-fat-e'), 'Saída': document.getElementById('f-fat-s') };
    var TITULOS = { Entrada: ['Cadastrar nota de entrada', 'Salvar nota de entrada'], 'Saída': ['Cadastrar nota de saída', 'Salvar nota de saída'] };
    function hoje() { var h = new Date(); h.setMinutes(h.getMinutes() - h.getTimezoneOffset()); return h.toISOString().slice(0, 10); }
    function lerNum(s) { s = String(s == null ? '' : s).trim(); if (!s) return NaN; return s.indexOf(',') >= 0 ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s); }
    function ordemSugerida() {
      var m = 0;
      DADOS.linhas.forEach(function (x) { if (x.sentido === 'Entrada') { var n = parseInt(x.ordem, 10); if (n > m) m = n; } });
      return String(m + 1);
    }
    function limparForm(s) {
      var f = FORMS[s];
      delete f.dataset.edit;
      var b = Q('.primario', f); b.textContent = TITULOS[s][1];
      var c = Q('.cancelar', f); if (c) c.remove();
      Q('.tit', f).textContent = TITULOS[s][0];
      f.reset();
      f.elements['data'].value = hoje();
      if (s === 'Entrada') f.elements['ordem'].value = ordemSugerida();
    }
    function editar(x) {
      var s = x.sentido === 'Saída' ? 'Saída' : 'Entrada', f = FORMS[s];
      QA('[name]', f).forEach(function (el) { if (el.name in x && el.name !== 'sentido') el.value = x[el.name] == null ? '' : x[el.name]; });
      f.dataset.edit = x._row;
      Q('.primario', f).textContent = 'Salvar alterações';
      Q('.tit', f).textContent = 'Editar nota nº ' + x.numero;
      if (!Q('.cancelar', f)) {
        var c = document.createElement('button'); c.type = 'button'; c.className = 'cancelar'; c.textContent = 'Cancelar edição'; c.style.marginLeft = '8px';
        c.onclick = function () { limparForm(s); };
        Q('.primario', f).parentNode.appendChild(c);
      }
      f.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    function acoes(x) {
      return parseAnx(x.anexos).map(function (a) { return '<a class="anx-link" href="' + urlAnx(a.id) + '" target="_blank" rel="noopener" title="' + E(a.nome) + '">📎</a>'; }).join('') + '<button class="mini" data-a="ed" data-r="' + x._row + '">✎</button> <button class="mini" data-a="del" data-r="' + x._row + '">✕</button>';
    }
    function pago(x) { return NORM(x.situacao) === 'SIM'; }
    function selo(x) {
      var ent = x.sentido !== 'Saída', sim = pago(x);
      var txt = sim ? (ent ? 'Paga ✔' : 'Liquidada ✔') : (ent ? 'A pagar' : 'A receber');
      return '<button class="mini sit ' + (sim ? 'ok' : 'no') + '" data-a="sit" data-r="' + x._row + '" title="Clique para ' + (sim ? 'desfazer' : 'marcar como ' + (ent ? 'paga' : 'liquidada')) + '">' + txt + '</button>';
    }
    function soma(L, k) { return L.reduce(function (s, x) { return s + (Number(x[k]) || 0); }, 0); }
    function ordenar(L) { return L.slice().sort(function (a, b) { return String(b.data).localeCompare(String(a.data)) || b._row - a._row; }); }
    function num(v) { return v === '' || v == null ? '' : NF(v); }
    function brlv(v) { return v === '' || v == null ? '' : BRL(v); }
    function desenhar() {
      var E1 = ordenar(DADOS.linhas.filter(function (x) { return x.sentido === 'Entrada'; }));
      var S1 = ordenar(DADOS.linhas.filter(function (x) { return x.sentido === 'Saída'; }));
      var abertoE = soma(E1.filter(function (x) { return !pago(x); }), 'valor'), abertoS = soma(S1.filter(function (x) { return !pago(x); }), 'valor');
      Q('#tb-fat-e').innerHTML = '<thead><tr><th>Nº ORDEM</th><th>DATA</th><th>DATA LIBERAÇÃO</th><th>Nº DA NOTA</th><th>EMISSÃO PRÓPRIA?</th><th>VALOR DA NOTA</th><th>PAGA?</th><th>DATA DE PAGAMENTO</th><th>PRODUTO (QTD/SACOS)</th><th>QTD MILHO</th><th>QTD SORGO</th><th>CPF/CNPJ</th><th>INSCR. ESTADUAL</th><th>CÓD. FORNECEDOR</th><th>FORNECEDOR</th><th>ENDEREÇO</th><th>MUNICÍPIO</th><th>CEP</th><th>LANÇADO NO SISTEMA?</th><th></th></tr></thead><tbody>' +
        E1.map(function (x) {
          return '<tr><td>' + E(x.ordem) + '</td><td>' + DBR(x.data) + '</td><td>' + DBR(x.dataLiberacao) + '</td><td><b>' + E(x.numero) + '</b></td><td>' + E(x.emissaoPropria) + '</td><td class="n valor-d">' + BRL(x.valor) + '</td><td>' + selo(x) + '</td><td>' + DBR(x.dataPagto) + '</td><td class="n">' + num(x.qtd) + '</td><td class="n">' + num(x.qtdMilho) + '</td><td class="n">' + num(x.qtdSorgo) + '</td><td>' + E(x.doc) + '</td><td>' + E(x.ie) + '</td><td>' + E(x.codParte) + '</td><td>' + E(x.parte) + '</td><td>' + E(x.endereco) + '</td><td>' + E(x.municipio) + '</td><td>' + E(x.cep) + '</td><td>' + E(x.lancado) + '</td><td style="white-space:nowrap">' + acoes(x) + '</td></tr>';
        }).join('') + '</tbody><tfoot><tr><td colspan="5">' + E1.length + ' nota(s) de entrada</td><td class="n">' + BRL(soma(E1, 'valor')) + '</td><td colspan="2">A pagar: ' + BRL(abertoE) + '</td><td class="n">' + NF(soma(E1, 'qtd')) + '</td><td class="n">' + NF(soma(E1, 'qtdMilho')) + '</td><td class="n">' + NF(soma(E1, 'qtdSorgo')) + '</td><td colspan="9"></td></tr></tfoot>';
      Q('#tb-fat-s').innerHTML = '<thead><tr><th>DATA</th><th>DATA LIBERAÇÃO</th><th>CÓDIGO NOTA</th><th>NÚMERO NOTA</th><th>CÓDIGO CLIENTE</th><th>PRODUTO</th><th>QTD</th><th>VALOR</th><th>QTD SACOS ENTREGUES</th><th>VALOR ENTREGUES</th><th>QTD SACOS ATESTADOS</th><th>VALOR ATESTADOS</th><th>QTD SACOS +20%</th><th>VALOR +20%</th><th>LIQUIDADA?</th><th>DATA DE PAGAMENTO</th><th></th></tr></thead><tbody>' +
        S1.map(function (x) {
          return '<tr><td>' + DBR(x.data) + '</td><td>' + DBR(x.dataLiberacao) + '</td><td>' + E(x.codNota) + '</td><td><b>' + E(x.numero) + '</b></td><td>' + E(x.codParte) + '</td><td>' + E(x.produto) + '</td><td class="n">' + num(x.qtd) + '</td><td class="n valor-r">' + BRL(x.valor) + '</td><td class="n">' + num(x.qtdEntregues) + '</td><td class="n valor-r">' + brlv(x.valorEntregues) + '</td><td class="n">' + num(x.qtdAtestados) + '</td><td class="n valor-r">' + brlv(x.valorAtestados) + '</td><td class="n">' + num(x.qtdIncremento) + '</td><td class="n valor-r">' + brlv(x.valorIncremento) + '</td><td>' + selo(x) + '</td><td>' + DBR(x.dataPagto) + '</td><td style="white-space:nowrap">' + acoes(x) + '</td></tr>';
        }).join('') + '</tbody><tfoot><tr><td colspan="6">' + S1.length + ' nota(s) de saída</td><td class="n">' + NF(soma(S1, 'qtd')) + '</td><td class="n valor-r">' + BRL(soma(S1, 'valor')) + '</td><td class="n">' + NF(soma(S1, 'qtdEntregues')) + '</td><td class="n valor-r">' + BRL(soma(S1, 'valorEntregues')) + '</td><td class="n">' + NF(soma(S1, 'qtdAtestados')) + '</td><td class="n valor-r">' + BRL(soma(S1, 'valorAtestados')) + '</td><td class="n">' + NF(soma(S1, 'qtdIncremento')) + '</td><td class="n valor-r">' + BRL(soma(S1, 'valorIncremento')) + '</td><td colspan="3">A receber: ' + BRL(abertoS) + '</td></tr></tfoot>';
      if (Q('#fat-relatorio').style.display !== 'none') relatorio();
    }

    // ---------- relatório ----------
    function tabelaRel(head, linhas, foot) {
      return '<div class="tabela-wrap" style="max-height:none"><table><thead><tr>' + head.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + linhas.join('') + '</tbody>' + (foot ? '<tfoot><tr>' + foot + '</tr></tfoot>' : '') + '</table></div>';
    }
    function agrupar(L, chave) {
      var m = {}; L.forEach(function (x) { var k = chave(x); (m[k] = m[k] || []).push(x); }); return m;
    }
    function relatorio() {
      var ref = Q('#rel-ref').value, de = Q('#rel-de').value, ate = Q('#rel-ate').value;
      var L = DADOS.linhas.filter(function (x) {
        var d = String(x[ref] || '');
        if (!de && !ate) return true;
        if (!d) return false;
        return !(de && d < de) && !(ate && d > ate);
      });
      var En = L.filter(function (x) { return x.sentido === 'Entrada'; }), Sa = L.filter(function (x) { return x.sentido === 'Saída'; });
      var Epg = En.filter(pago), Eab = En.filter(function (x) { return !pago(x); }), Spg = Sa.filter(pago), Sab = Sa.filter(function (x) { return !pago(x); });
      var refNome = { data: 'data da nota', dataLiberacao: 'data de liberação', dataPagto: 'data de pagamento' }[ref];
      var periodo = (de || ate) ? ('Período (' + refNome + '): ' + (de ? DBR(de) : 'início') + ' a ' + (ate ? DBR(ate) : 'hoje')) : 'Todo o período';
      var k = function (t, v, sub, cls) { return '<div class="kpi ' + (cls || '') + '"><small>' + t + '</small><b>' + v + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>'; };
      var h = '<h3 style="margin-top:0">Relatório de faturamento</h3><p class="nota">' + E(periodo) + ' · emitido em ' + DBR(hoje()) + '</p>';
      h += '<div class="cards">' +
        k('FATURADO (saídas)', BRL(soma(Sa, 'valor')), Sa.length + ' nota(s)', 'cred') +
        k('NOTAS DE ENTRADA', BRL(soma(En, 'valor')), En.length + ' nota(s)') +
        k('RESULTADO (saídas − entradas)', BRL(soma(Sa, 'valor') - soma(En, 'valor')), '', soma(Sa, 'valor') - soma(En, 'valor') < 0 ? 'neg' : 'cred') +
        k('RECEBIDO (saídas liquidadas)', BRL(soma(Spg, 'valor')), Spg.length + ' nota(s)', 'cred') +
        k('A RECEBER (saídas)', BRL(soma(Sab, 'valor')), Sab.length + ' nota(s)', 'divida') +
        k('PAGO (entradas pagas)', BRL(soma(Epg, 'valor')), Epg.length + ' nota(s)') +
        k('A PAGAR (entradas)', BRL(soma(Eab, 'valor')), Eab.length + ' nota(s)', 'divida') + '</div>';
      var linhaE = function (nome, A) { return '<tr><td>' + nome + '</td><td>' + A.length + '</td><td class="n">' + BRL(soma(A, 'valor')) + '</td><td class="n">' + NF(soma(A, 'qtd')) + '</td><td class="n">' + NF(soma(A, 'qtdMilho')) + '</td><td class="n">' + NF(soma(A, 'qtdSorgo')) + '</td></tr>'; };
      h += '<h3>Entradas</h3>' + tabelaRel(['SITUAÇÃO', 'NOTAS', 'VALOR', 'SACOS', 'MILHO', 'SORGO'], [linhaE('Pagas', Epg), linhaE('A pagar', Eab)],
        '<td>Total</td><td>' + En.length + '</td><td class="n">' + BRL(soma(En, 'valor')) + '</td><td class="n">' + NF(soma(En, 'qtd')) + '</td><td class="n">' + NF(soma(En, 'qtdMilho')) + '</td><td class="n">' + NF(soma(En, 'qtdSorgo')) + '</td>');
      var linhaS = function (nome, A) { return '<tr><td>' + nome + '</td><td>' + A.length + '</td><td class="n">' + NF(soma(A, 'qtd')) + '</td><td class="n valor-r">' + BRL(soma(A, 'valor')) + '</td></tr>'; };
      h += '<h3>Saídas</h3>' + tabelaRel(['SITUAÇÃO', 'NOTAS', 'QTD', 'VALOR'], [linhaS('Liquidadas', Spg), linhaS('A receber', Sab)],
        '<td>Total</td><td>' + Sa.length + '</td><td class="n">' + NF(soma(Sa, 'qtd')) + '</td><td class="n valor-r">' + BRL(soma(Sa, 'valor')) + '</td>');
      var linhaQ = function (nome, A) { return '<tr><td>' + nome + '</td><td class="n">' + NF(soma(A, 'qtdEntregues')) + '</td><td class="n valor-r">' + BRL(soma(A, 'valorEntregues')) + '</td><td class="n">' + NF(soma(A, 'qtdAtestados')) + '</td><td class="n valor-r">' + BRL(soma(A, 'valorAtestados')) + '</td><td class="n">' + NF(soma(A, 'qtdIncremento')) + '</td><td class="n valor-r">' + BRL(soma(A, 'valorIncremento')) + '</td></tr>'; };
      h += '<h3>Saídas: sacos entregues, atestados e com +20%</h3>' + tabelaRel(['SITUAÇÃO', 'SACOS ENTREGUES', 'VALOR', 'SACOS ATESTADOS', 'VALOR', 'SACOS +20%', 'VALOR'], [linhaQ('Liquidadas', Spg), linhaQ('A receber', Sab)],
        '<td>Total</td><td class="n">' + NF(soma(Sa, 'qtdEntregues')) + '</td><td class="n valor-r">' + BRL(soma(Sa, 'valorEntregues')) + '</td><td class="n">' + NF(soma(Sa, 'qtdAtestados')) + '</td><td class="n valor-r">' + BRL(soma(Sa, 'valorAtestados')) + '</td><td class="n">' + NF(soma(Sa, 'qtdIncremento')) + '</td><td class="n valor-r">' + BRL(soma(Sa, 'valorIncremento')) + '</td>');
      var meses = {};
      L.forEach(function (x) { var m = String(x[ref] || x.data || '').slice(0, 7) || 's/ data'; meses[m] = meses[m] || { e: 0, s: 0 }; if (x.sentido === 'Saída') meses[m].s += Number(x.valor) || 0; else meses[m].e += Number(x.valor) || 0; });
      var ord = Object.keys(meses).sort();
      if (ord.length) h += '<h3>Por mês</h3>' + tabelaRel(['MÊS', 'ENTRADAS', 'SAÍDAS', 'SALDO'], ord.map(function (m) {
        var o = meses[m], r = o.s - o.e; return '<tr><td>' + (m.length === 7 ? m.slice(5) + '/' + m.slice(0, 4) : m) + '</td><td class="n valor-d">' + BRL(o.e) + '</td><td class="n valor-r">' + BRL(o.s) + '</td><td class="n ' + (r < 0 ? 'valor-d' : 'valor-r') + '">' + BRL(r) + '</td></tr>'; }));
      var gp = agrupar(Sa, function (x) { return String(x.produto || '(sem produto)').trim() || '(sem produto)'; });
      if (Sa.length) h += '<h3>Saídas por produto</h3>' + tabelaRel(['PRODUTO', 'NOTAS', 'QTD', 'VALOR', 'R$ / UNID.'], Object.keys(gp).map(function (p) {
        var A = gp[p], q = soma(A, 'qtd'), v = soma(A, 'valor'); return '<tr><td>' + E(p) + '</td><td>' + A.length + '</td><td class="n">' + NF(q) + '</td><td class="n valor-r">' + BRL(v) + '</td><td class="n">' + (q ? BRL(v / q) : '') + '</td></tr>'; }));
      var gf = agrupar(En, function (x) { return String(x.parte || (x.codParte ? 'cód. ' + x.codParte : '(sem fornecedor)')); });
      if (En.length) h += '<h3>Entradas por fornecedor</h3>' + tabelaRel(['FORNECEDOR', 'NOTAS', 'SACOS', 'VALOR', 'PAGO', 'A PAGAR'], Object.keys(gf).map(function (p) {
        var A = gf[p]; return '<tr><td>' + E(p) + '</td><td>' + A.length + '</td><td class="n">' + NF(soma(A, 'qtd')) + '</td><td class="n valor-d">' + BRL(soma(A, 'valor')) + '</td><td class="n">' + BRL(soma(A.filter(pago), 'valor')) + '</td><td class="n">' + BRL(soma(A.filter(function (x) { return !pago(x); }), 'valor')) + '</td></tr>'; }));
      if (Sab.length) h += '<h3>Saídas a receber</h3>' + tabelaRel(['DATA', 'Nº NOTA', 'CÓD. CLIENTE', 'PRODUTO', 'VALOR'], ordenar(Sab).map(function (x) {
        return '<tr><td>' + DBR(x.data) + '</td><td>' + E(x.numero) + '</td><td>' + E(x.codParte) + '</td><td>' + E(x.produto) + '</td><td class="n valor-r">' + BRL(x.valor) + '</td></tr>'; }),
        '<td colspan="4">Total a receber</td><td class="n valor-r">' + BRL(soma(Sab, 'valor')) + '</td>');
      if (Eab.length) h += '<h3>Entradas a pagar</h3>' + tabelaRel(['DATA', 'Nº NOTA', 'FORNECEDOR', 'SACOS', 'VALOR'], ordenar(Eab).map(function (x) {
        return '<tr><td>' + DBR(x.data) + '</td><td>' + E(x.numero) + '</td><td>' + E(x.parte) + '</td><td class="n">' + num(x.qtd) + '</td><td class="n valor-d">' + BRL(x.valor) + '</td></tr>'; }),
        '<td colspan="4">Total a pagar</td><td class="n valor-d">' + BRL(soma(Eab, 'valor')) + '</td>');
      if (!L.length) h += '<p class="nota">Nenhuma nota no período escolhido.</p>';
      Q('#rel-corpo').innerHTML = h;
    }
    async function carregar() {
      try {
        DADOS = await api('getFaturamento');
        desenhar();
        if (!FORMS.Entrada.dataset.edit) FORMS.Entrada.elements['ordem'].value = ordemSugerida();
      } catch (e) { TOAST(e.message || String(e), true); }
    }
    window.carregarFat = function () { return carregar(); };

    QA('#fat-tabs button').forEach(function (b) {
      b.onclick = function () {
        QA('#fat-tabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
        Q('#fat-notas').style.display = b.dataset.f === 'notas' ? '' : 'none';
        Q('#fat-relatorio').style.display = b.dataset.f === 'rel' ? '' : 'none';
        if (b.dataset.f === 'rel') relatorio();
      };
    });
    ['rel-ref', 'rel-de', 'rel-ate'].forEach(function (id) { document.getElementById(id).onchange = relatorio; });
    document.getElementById('rel-print').onclick = function () {
      document.body.classList.add('prn-rel');
      var fim = function () { document.body.classList.remove('prn-rel'); window.removeEventListener('afterprint', fim); };
      window.addEventListener('afterprint', fim);
      window.print();
    };

    // quantidades de sacos da entrada: arredondamento matemático (meio para cima) e divisão milho/sorgo
    function autoProporcao() {
      var f = FORMS.Entrada.elements;
      var q = lerNum(f['qtd'].value), emp = f['emissaoPropria'].value;
      if (!(q > 0) || !emp) return;
      q = arred(q);
      var pS = emp === 'SIM' ? ((DADOS.regras && DADOS.regras.sorgoSePropria) || 30) / 100 : 0;
      var s = arred(q * pS), m = q - s;
      ['qtdMilho', 'qtdSorgo'].forEach(function (n) { if (f[n].dataset.manual === '1' && f[n].value !== '') return; f[n].value = String(n === 'qtdMilho' ? m : s); });
    }
    ['qtdMilho', 'qtdSorgo'].forEach(function (n) { FORMS.Entrada.elements[n].addEventListener('input', function (ev) { if (ev.isTrusted !== false) this.dataset.manual = '1'; }); });
    ['qtd', 'emissaoPropria'].forEach(function (n) { FORMS.Entrada.elements[n].addEventListener('input', autoProporcao); FORMS.Entrada.elements[n].addEventListener('change', autoProporcao); });
    ['qtd', 'qtdMilho', 'qtdSorgo'].forEach(function (n) {
      FORMS.Entrada.elements[n].addEventListener('change', function () { var v = lerNum(this.value); if (!isNaN(v)) this.value = String(arred(v)); });
    });
    FORMS.Entrada.addEventListener('reset', function () { ['qtdMilho', 'qtdSorgo'].forEach(function (n) { delete FORMS.Entrada.elements[n].dataset.manual; }); });

    // saída: sacos com incremento de 20% = atestados × 1,2 (ou entregues × 1,2 se não houver atestados); arredondamento matemático
    var inc_ = FORMS['Saída'].elements['qtdIncremento'];
    function autoIncremento() {
      var f = FORMS['Saída'].elements;
      if (inc_.dataset.manual === '1' && inc_.value !== '') return;
      var base = lerNum(f['qtdAtestados'].value); if (!(base > 0)) base = lerNum(f['qtdEntregues'].value);
      inc_.value = base > 0 ? String(arred(base * 1.2)) : '';
    }
    inc_.addEventListener('input', function (ev) { if (ev.isTrusted !== false) this.dataset.manual = '1'; });
    ['qtdEntregues', 'qtdAtestados'].forEach(function (n) { FORMS['Saída'].elements[n].addEventListener('input', autoIncremento); });
    ['qtdEntregues', 'qtdAtestados', 'qtdIncremento'].forEach(function (n) {
      FORMS['Saída'].elements[n].addEventListener('change', function () { var v = lerNum(this.value); if (!isNaN(v) && this.value !== '') this.value = String(arred(v)); });
    });
    FORMS['Saída'].addEventListener('reset', function () { delete inc_.dataset.manual; });

    function completar(c, s) {
      var L = DADOS.linhas.filter(function (x) { return x.sentido === s; }).sort(function (a, b) { return String(b.data).localeCompare(String(a.data)) || b._row - a._row; });
      if (s === 'Entrada' && c.doc) {
        var ant = L.filter(function (x) { return SO_DIG(x.doc) === SO_DIG(c.doc); })[0];
        if (ant) ['codParte', 'parte', 'ie', 'endereco', 'municipio', 'cep'].forEach(function (k) { if (!c[k] && ant[k]) c[k] = ant[k]; });
      }
      if (s === 'Saída' && !c.codParte && L.length) c.codParte = L[0].codParte || '';
      return c;
    }
    async function processar(s, file, link) {
      var f = FORMS[s], r = await lerDocumento(file, s), c = completar(r.campos, s);
      var preenchidos = 0;
      Object.keys(c).forEach(function (k) { if (f.elements[k] && c[k] !== '' && c[k] != null && f.elements[k].type !== 'hidden') { f.elements[k].value = c[k]; preenchidos++; } });
      if (s === 'Entrada') autoProporcao();
      var auto = document.getElementById(s === 'Entrada' ? 'auto-e' : 'auto-s');
      if (!preenchidos) { TOAST('Não encontrei dados de nota fiscal em ' + (file.name || 'arquivo') + '. O arquivo ficou anexado: preencha os campos.', true); return false; }
      if (auto && auto.checked && r.confiavel && !f.dataset.edit) {
        var o = {}; new FormData(f).forEach(function (v, k) { o[k] = v; });
        o.sentido = s; o.anexos = link;
        try {
          await api('salvarFat', o);
          TOAST('Nota nº ' + o.numero + ' cadastrada a partir do arquivo' + (r.avisos.length ? ' — ' + r.avisos[0] : '.'));
          await carregar(); limparForm(s);
          return true;
        } catch (e) { TOAST('Li a nota nº ' + o.numero + ', mas não consegui cadastrar: ' + String((e && e.message) || e).replace(/^Error:\s*/, ''), true); return false; }
      }
      var faltam = ['numero', 'data', 'valor'].filter(function (k) { return !c[k]; });
      TOAST('Li ' + preenchidos + ' campo(s) do arquivo.' + (faltam.length ? ' Não consegui ler: ' + faltam.join(', ') + ' — preencha à mão.' : ' Confira e clique em Salvar.') + (r.avisos.length ? ' ' + r.avisos[0] : ''), faltam.length > 0);
      return false;
    }
    ['Entrada', 'Saída'].forEach(function (s) {
      var suf = s === 'Entrada' ? 'e' : 's', host = document.getElementById('anx-fat-' + suf);
      if (host) montarAnexos(host, Q('[name=anexos]', FORMS[s]), function (file, link) { return processar(s, file, link); },
        '<b>📎 Anexar nota fiscal de ' + (s === 'Entrada' ? 'entrada' : 'saída') + '</b> <span class="st">XML (leitura exata), PDF ou foto — o site lê os dados e cadastra (até 8 MB)</span>');
    });

    Object.keys(FORMS).forEach(function (s) {
      var f = FORMS[s];
      f.dataset.sentido = s;
      f.onsubmit = async function (ev) {
        ev.preventDefault();
        var btn = Q('.primario', f); btn.disabled = true;
        try {
          var o = {}; new FormData(f).forEach(function (v, k) { o[k] = v; });
          o.sentido = s;
          var edit = f.dataset.edit ? Number(f.dataset.edit) : 0;
          if (edit) await api('atualizarFat', edit, o); else await api('salvarFat', o);
          TOAST(edit ? 'Nota atualizada.' : 'Nota cadastrada.');
          await carregar(); limparForm(s);
        } catch (e) { TOAST(e.message || String(e), true); }
        btn.disabled = false;
      };
      limparForm(s);
    });
    [document.getElementById('tb-fat-e'), document.getElementById('tb-fat-s')].forEach(function (t) {
      t.onclick = async function (ev) {
        var b = ev.target.closest('button'); if (!b) return;
        var row = Number(b.dataset.r), x = DADOS.linhas.filter(function (l) { return l._row === row; })[0];
        if (!x) { TOAST('Nota não encontrada. Atualize a tela.', true); return; }
        var ent = x.sentido !== 'Saída';
        if (b.dataset.a === 'ed') editar(x);
        else if (b.dataset.a === 'del') {
          if (!(await modal('Excluir a nota nº ' + x.numero + ' (' + x.sentido + ')?'))) return;
          try { await api('excluirFat', row); TOAST('Nota excluída.'); await carregar(); } catch (e) { TOAST(e.message || String(e), true); }
        } else if (b.dataset.a === 'sit') {
          try {
            if (!pago(x)) {
              var d = await modal('Data do ' + (ent ? 'pagamento' : 'recebimento (liquidação)') + ' da nota nº ' + x.numero + ' (ex.: 24/12/2026):', true, DBR(hoje()));
              if (d === null) return;
              await api('fatSituacao', row, 'SIM', d);
              TOAST('Nota marcada como ' + (ent ? 'paga' : 'liquidada') + '.');
            } else {
              if (!(await modal('Desfazer: marcar a nota nº ' + x.numero + ' como ' + (ent ? 'NÃO paga' : 'NÃO liquidada') + '?'))) return;
              await api('fatSituacao', row, 'NÃO', '');
            }
            await carregar();
          } catch (e) { TOAST(e.message || String(e), true); }
        }
      };
    });
    document.getElementById('fat-refresh').onclick = carregar;
    document.getElementById('fat-import').onclick = async function () {
      TOAST('Importação por link do Drive foi removida. Importe o CSV de faturamento pelo Supabase (veja o README).', true); return;
      var salvo = ''; try { salvo = localStorage.getItem('origemPlanilha') || ''; } catch (e) { /* sem storage */ }
      var link = await modal('Cole o link do arquivo com a aba FATURAMENTO (.ods no Drive ou Planilha Google). Notas já cadastradas não são duplicadas.', true, salvo);
      if (link === null) return;
      try { localStorage.setItem('origemPlanilha', link); } catch (e) { /* sem storage */ }
      var b = document.getElementById('fat-import'); b.disabled = true; b.textContent = 'Importando...';
      try { TOAST(await api('importarFaturamento', link)); await carregar(); } catch (e) { TOAST(e.message || String(e), true); }
      b.disabled = false; b.textContent = 'Importar da planilha';
    };
  } catch (e) { console.error('Faturamento/anexos:', e); }
})();

/* ===== CONTROLE DE FATURAMENTO (aba nova) ===== */
(function () {
  'use strict';
  var DADOS = { notas: [], datas: [], lib: {}, pend: {} };
  var M = { nota: null, sit: 1 };
  var Q = function (s) { return document.querySelector(s); };
  function fm(v) { return v === '' || v == null ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function curta(d) { var m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '/' + m[2] + '/' + m[1].slice(2) : ''; }
  function nv(v) { return Number(v) || 0; }
  function isoDia(off) { var d = new Date(); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function ehPend(nid, did) { return !!((DADOS.pend[nid] || {})[did]); }
  function colunas() {
    var com = DADOS.datas.filter(function (d) { return d.data; }).sort(function (a, b) { return String(a.data).localeCompare(String(b.data)); });
    var sem = DADOS.datas.filter(function (d) { return !d.data; }).sort(function (a, b) { return a.ordem - b.ordem || a.id - b.id; });
    return com.concat(sem);
  }
  function soma(n, pend) { var m = DADOS.lib[n.id] || {}; return Object.keys(m).reduce(function (s, k) { return s + (ehPend(n.id, k) === pend ? nv(m[k]) : 0); }, 0); }
  function liberado(n) { return soma(n, false); }
  function previsto(n) { return soma(n, true); }
  function saldo(n) { return Math.round((nv(n.valor) - liberado(n)) * 100) / 100; }
  function situacao(n) {
    var l = liberado(n);
    if (nv(n.valor) > 0 && l >= nv(n.valor) - 0.005) return 'LIBERADA';
    return l > 0 ? 'PARCIAL' : 'A LIBERAR';
  }
  var COR = { 'LIBERADA': 'cf-ok', 'PARCIAL': 'cf-parc', 'A LIBERAR': 'cf-pend' };
  function filtradas() {
    var b = norm_(Q('#cf-busca').value), st = Q('#cf-sit').value, ord = Q('#cf-ordem').value;
    var L = DADOS.notas.filter(function (n) {
      if (st && situacao(n) !== st) return false;
      return !b || norm_(n.nrNf + ' ' + n.cliente + ' ' + n.obs).indexOf(b) >= 0;
    });
    var cmpNf = function (a, c) { return String(a.nrNf).localeCompare(String(c.nrNf), 'pt-BR', { numeric: true }); };
    L.sort(function (a, c) {
      if (ord === 'nfd') return cmpNf(c, a);
      if (ord === 'emi') return String(a.emissao || '9999').localeCompare(String(c.emissao || '9999')) || cmpNf(a, c);
      if (ord === 'emid') return String(c.emissao || '').localeCompare(String(a.emissao || '')) || cmpNf(c, a);
      return cmpNf(a, c);
    });
    return L;
  }
  function desenhar() {
    var cols = colunas(), L = filtradas();
    Q('#dl-cfat-cli').innerHTML = Array.from(new Set(DADOS.notas.map(function (n) { return n.cliente; }).filter(Boolean))).map(function (c) { return '<option value="' + esc(c) + '">'; }).join('');
    var h = '<thead><tr><th rowspan="2">NR NF</th><th rowspan="2">CLIENTE</th><th rowspan="2">EMISSÃO</th><th rowspan="2">VALOR</th><th rowspan="2">OBS.</th>' +
      (cols.length ? '<th colspan="' + cols.length + '" class="cf-grupo">DATA LIBERAÇÃO</th>' : '') +
      '<th rowspan="2">LIBERADO</th><th rowspan="2">SALDO</th><th rowspan="2">SITUAÇÃO</th><th rowspan="2" class="no-print"></th></tr><tr>' +
      cols.map(function (c) {
        return '<th class="cf-data"><div class="cf-tit">' + (c.data ? esc(curta(c.data)) : '<b>' + esc(c.titulo || 'A LIBERAR') + '</b>') + '</div>' +
          '<div class="no-print"><input type="date" value="' + esc(c.data) + '" data-act="setdata" data-d="' + c.id + '" title="Escolher a data desta coluna"> ' +
          '<button class="mini" data-act="deldata" data-d="' + c.id + '" title="Remover coluna">✕</button></div></th>';
      }).join('') + '</tr></thead>';
    var corpo = L.map(function (n) {
      var m = DADOS.lib[n.id] || {};
      return '<tr class="' + (n.destaque ? 'destaque' : '') + '" data-id="' + n.id + '">' +
        '<td><input data-f="nrNf" data-id="' + n.id + '" value="' + esc(n.nrNf) + '" maxlength="20"></td>' +
        '<td><input data-f="cliente" data-id="' + n.id + '" list="dl-cfat-cli" value="' + esc(n.cliente) + '" maxlength="80"></td>' +
        '<td><input type="date" data-f="emissao" data-id="' + n.id + '" value="' + esc(n.emissao) + '"></td>' +
        '<td class="n"><input data-f="valor" data-id="' + n.id + '" inputmode="decimal" value="' + fm(n.valor) + '"></td>' +
        '<td><input data-f="obs" data-id="' + n.id + '" value="' + esc(n.obs) + '" maxlength="120"></td>' +
        cols.map(function (c) {
          var p = ehPend(n.id, c.id);
          return '<td class="n ' + (m[c.id] ? (p ? 'cf-cel-pend' : 'cf-cel-ok') : '') + '"><input data-n="' + n.id + '" data-d="' + c.id + '" inputmode="decimal" value="' + (m[c.id] ? fm(m[c.id]) : '') + '" title="' + (m[c.id] ? (p ? 'A liberar' : 'Liberado') : '') + '"></td>';
        }).join('') +
        '<td class="n" data-calc="lib" data-id="' + n.id + '"></td><td class="n" data-calc="saldo" data-id="' + n.id + '"></td>' +
        '<td data-calc="sit" data-id="' + n.id + '"></td>' +
        '<td class="no-print" style="white-space:nowrap"><button class="mini cf-btn-lib" data-act="lib" data-id="' + n.id + '" title="Registrar liberação">Liberar</button> ' +
        '<button class="mini" data-act="star" data-id="' + n.id + '" title="Destacar em azul">' + (n.destaque ? '★' : '☆') + '</button> ' +
        '<button class="mini" data-act="del" data-id="' + n.id + '" title="Excluir nota">✕</button></td></tr>';
    }).join('');
    var vazio = '<tr><td colspan="' + (9 + cols.length) + '" class="st">Nenhuma nota' + (DADOS.notas.length ? ' com esse filtro' : ' cadastrada ainda') + '.</td></tr>';
    var foot = '<tfoot><tr><td colspan="3" data-calc="qtd"></td><td class="n" data-calc="tvalor"></td><td></td>' +
      cols.map(function (c) { return '<td class="n" data-calc="tcol" data-d="' + c.id + '"></td>'; }).join('') +
      '<td class="n" data-calc="tlib"></td><td class="n" data-calc="tsaldo"></td><td></td><td class="no-print"></td></tr></tfoot>';
    Q('#tb-cfat').innerHTML = h + '<tbody>' + (L.length ? corpo : vazio) + '</tbody>' + foot;
    calcular();
  }
  function calcular() {
    var L = filtradas(), cols = colunas();
    var tv = 0, tl = 0, ts = 0, tc = {};
    L.forEach(function (n) {
      var lb = liberado(n), sd = saldo(n), st = situacao(n); tv += nv(n.valor); tl += lb; ts += sd;
      cols.forEach(function (c) { tc[c.id] = (tc[c.id] || 0) + nv((DADOS.lib[n.id] || {})[c.id]); });
      var a = Q('td[data-calc="lib"][data-id="' + n.id + '"]'), b = Q('td[data-calc="saldo"][data-id="' + n.id + '"]'), s = Q('td[data-calc="sit"][data-id="' + n.id + '"]');
      if (a) a.textContent = fm(lb);
      if (b) { b.textContent = fm(sd); b.className = 'n ' + (sd < 0 ? 'valor-d' : ''); b.title = sd < 0 ? 'Liberado acima do valor da nota' : (previsto(n) ? 'Previsto (A LIBERAR): ' + fm(previsto(n)) : ''); }
      if (s) s.innerHTML = '<span class="cf-badge ' + COR[st] + '">' + st + '</span>';
    });
    var set = function (sel, txt) { var e = Q(sel); if (e) e.textContent = txt; };
    set('td[data-calc="qtd"]', L.length + ' nota(s)'); set('td[data-calc="tvalor"]', fm(tv)); set('td[data-calc="tlib"]', fm(tl)); set('td[data-calc="tsaldo"]', fm(ts));
    cols.forEach(function (c) { set('td[data-calc="tcol"][data-d="' + c.id + '"]', fm(tc[c.id] || 0)); });
    var N = DADOS.notas, tvAll = N.reduce(function (s, n) { return s + nv(n.valor); }, 0), tlAll = N.reduce(function (s, n) { return s + liberado(n); }, 0), tpAll = N.reduce(function (s, n) { return s + previsto(n); }, 0);
    var cont = { 'LIBERADA': 0, 'PARCIAL': 0, 'A LIBERAR': 0 }; N.forEach(function (n) { cont[situacao(n)]++; });
    Q('#cf-cards').innerHTML = [['NOTAS', N.length + ' (' + cont['LIBERADA'] + ' liberadas · ' + cont['PARCIAL'] + ' parciais · ' + cont['A LIBERAR'] + ' a liberar)', ''], ['VALOR DAS NOTAS', brl(tvAll), ''], ['JÁ LIBERADO', brl(tlAll), 'cred'], ['A LIBERAR (SALDO)', brl(tvAll - tlAll), 'divida'], ['PREVISTO NAS COLUNAS A LIBERAR', brl(tpAll), '']]
      .map(function (c) { return '<div class="kpi ' + c[2] + '"><small>' + c[0] + '</small><b>' + c[1] + '</b></div>'; }).join('');
  }
  async function carregar() { DADOS = await api('getCFat'); DADOS.pend = DADOS.pend || {}; desenhar(); }
  window.carregarCFat = function () { return carregar().catch(function (e) { toast(e.message, true); }); };
  function achar(id) { return DADOS.notas.filter(function (n) { return n.id === Number(id); })[0]; }

  /* botões rápidos de data (Hoje, Ontem, Amanhã, datas já usadas e "Sem data") */
  function chips(box, inp, comSem) {
    var vistos = {}, lista = [['Hoje', isoDia(0)], ['Ontem', isoDia(-1)], ['Amanhã', isoDia(1)]];
    lista.forEach(function (x) { vistos[x[1]] = 1; });
    colunas().filter(function (c) { return c.data && !vistos[c.data]; }).slice(-6).forEach(function (c) { lista.push([curta(c.data), c.data]); });
    if (comSem) lista.push(['Sem data (A LIBERAR)', '']);
    box.innerHTML = lista.map(function (x) { return '<button type="button" class="cf-chip" data-d="' + x[1] + '">' + esc(x[0]) + '</button>'; }).join('');
    var marcar = function () { Array.prototype.forEach.call(box.children, function (b) { b.classList.toggle('on', b.dataset.d === inp.value); }); };
    box.onclick = function (ev) { var b = ev.target.closest('.cf-chip'); if (!b) return; inp.value = b.dataset.d; marcar(); };
    inp.onchange = marcar; marcar();
  }
  function segmento(box, fn) {
    box.onclick = function (ev) {
      var b = ev.target.closest('button'); if (!b) return;
      Array.prototype.forEach.call(box.children, function (x) { x.classList.toggle('on', x === b); });
      fn(b.dataset.s);
    };
  }

  /* janela "Liberar" de uma nota */
  function listaModal() {
    var n = M.nota, m = DADOS.lib[n.id] || {}, cols = colunas().filter(function (c) { return m[c.id]; });
    Q('#cfm-lista').innerHTML = cols.length ? '<b>Já lançado nesta nota</b>' + cols.map(function (c) {
      var p = ehPend(n.id, c.id);
      return '<div class="cf-lin"><span>' + (c.data ? esc(curta(c.data)) : 'A LIBERAR (sem data)') + '</span><span>' + brl(m[c.id]) + '</span><span class="cf-badge ' + (p ? 'cf-pend' : 'cf-ok') + '">' + (p ? 'A LIBERAR' : 'LIBERADO') + '</span>' +
        '<button type="button" class="mini" data-act="mst" data-d="' + c.id + '">' + (p ? 'Marcar como liberado' : 'Voltar para a liberar') + '</button>' +
        '<button type="button" class="mini" data-act="mdel" data-d="' + c.id + '">✕</button></div>';
    }).join('') : '';
  }
  function abrirModal(n) {
    M.nota = n; M.sit = 1;
    var sd = saldo(n);
    Q('#cfm-tit').textContent = 'Nota ' + n.nrNf + (n.cliente ? ' · ' + n.cliente : '');
    Q('#cfm-sub').textContent = 'Valor ' + brl(n.valor) + ' · liberado ' + brl(liberado(n)) + ' · saldo ' + brl(sd);
    Q('#cfm-valor').value = sd > 0 ? fm(sd) : '';
    Q('#cfm-data').value = isoDia(0);
    Array.prototype.forEach.call(Q('#cfm-sit').children, function (x) { x.classList.toggle('on', x.dataset.s === '1'); });
    chips(Q('#cfm-chips'), Q('#cfm-data'), false);
    listaModal();
    Q('#cf-modal').classList.remove('oculto');
  }
  function fecharModal() { Q('#cf-modal').classList.add('oculto'); M.nota = null; }
  segmento(Q('#cfm-sit'), function (s) { M.sit = Number(s); chips(Q('#cfm-chips'), Q('#cfm-data'), M.sit === 0); if (M.sit === 0) Q('#cfm-data').value = ''; else if (!Q('#cfm-data').value) Q('#cfm-data').value = isoDia(0); chips(Q('#cfm-chips'), Q('#cfm-data'), M.sit === 0); });
  Q('#cfm-total').onclick = function () { var sd = saldo(M.nota); Q('#cfm-valor').value = fm(sd > 0 ? sd : nv(M.nota.valor)); };
  Q('#cfm-fechar').onclick = fecharModal;
  Q('#cf-modal').addEventListener('click', function (ev) { if (ev.target.id === 'cf-modal') fecharModal(); });
  Q('#cfm-ok').onclick = async function () {
    try {
      var v = num_(Q('#cfm-valor').value), d = Q('#cfm-data').value;
      if (!(v > 0)) { toast('Informe o valor.', true); return; }
      if (M.sit === 1 && !d) { toast('Escolha a data da liberação.', true); return; }
      await api('lancarCFatLib', M.nota.id, d, v, M.sit === 1);
      var id = M.nota.id; await carregar(); var n = achar(id);
      toast(M.sit === 1 ? 'Liberação registrada.' : 'Registrado como A LIBERAR.');
      if (saldo(n) <= 0) fecharModal(); else abrirModal(n);
    } catch (e) { toast(e.message, true); }
  };
  Q('#cfm-lista').addEventListener('click', async function (ev) {
    var b = ev.target.closest('button[data-act]'); if (!b) return;
    try {
      var id = M.nota.id;
      if (b.dataset.act === 'mst') await api('statusCFatLib', id, b.dataset.d, ehPend(id, b.dataset.d));
      if (b.dataset.act === 'mdel') { await api('salvarCFatLib', id, b.dataset.d, 0); }
      await carregar(); abrirModal(achar(id));
    } catch (e) { toast(e.message, true); }
  });

  /* formulário de cadastro: situação por botões */
  var F = { sit: '' };
  segmento(Q('#cff-sit'), function (s) {
    F.sit = s; Q('#cff-det').classList.toggle('oculto', s === '');
    if (s !== '') {
      if (s === '1' && !Q('#cff-data').value) Q('#cff-data').value = isoDia(0);
      if (s === '0') Q('#cff-data').value = '';
      chips(Q('#cff-chips'), Q('#cff-data'), s === '0');
    }
  });

  Q('#tb-cfat').addEventListener('change', async function (ev) {
    var t = ev.target;
    try {
      if (t.dataset.act === 'setdata') { await api('atualizarCFatData', t.dataset.d, t.value); await carregar(); toast(t.value ? 'Data da coluna salva.' : 'Coluna voltou para "A LIBERAR".'); return; }
      if (t.dataset.f) {
        var n = achar(t.dataset.id), v = t.value, campo = {};
        campo[t.dataset.f] = v;
        await api('atualizarCFatNota', n.id, campo);
        n[t.dataset.f] = t.dataset.f === 'valor' ? num_(v) : v;
        if (t.dataset.f === 'valor') t.value = fm(n.valor);
        calcular();
        if (saldo(n) < 0) toast('Atenção: o valor liberado desta nota ficou acima do valor da nota.', true);
        return;
      }
      if (t.dataset.n) {
        var nn = achar(t.dataset.n), val = num_(t.value);
        if (val < 0) { toast('O valor não pode ser negativo.', true); t.value = ''; return; }
        await api('salvarCFatLib', nn.id, t.dataset.d, val);
        await carregar();
        if (saldo(achar(nn.id)) < 0) toast('Atenção: a soma liberada passou do valor da nota ' + nn.nrNf + '.', true);
      }
    } catch (e) { toast(e.message, true); carregar().catch(function () {}); }
  });
  Q('#tb-cfat').addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') { ev.preventDefault(); ev.target.blur(); } });
  Q('#tb-cfat').addEventListener('click', async function (ev) {
    var b = ev.target.closest('button[data-act]'); if (!b) return;
    try {
      if (b.dataset.act === 'lib') abrirModal(achar(b.dataset.id));
      if (b.dataset.act === 'star') { var n = achar(b.dataset.id); await api('atualizarCFatNota', n.id, { destaque: !n.destaque }); n.destaque = !n.destaque; desenhar(); }
      if (b.dataset.act === 'del') {
        var x = achar(b.dataset.id);
        if (!(await modal('Excluir a nota ' + x.nrNf + ' deste controle? Os valores liberados dela também serão apagados.'))) return;
        await api('excluirCFatNota', x.id); toast('Nota excluída.'); await carregar();
      }
      if (b.dataset.act === 'deldata') {
        var c = DADOS.datas.filter(function (d) { return d.id === Number(b.dataset.d); })[0];
        if (!(await modal('Remover a coluna ' + (c.data ? curta(c.data) : 'A LIBERAR') + '? Os valores lançados nela serão apagados.'))) return;
        await api('excluirCFatData', c.id); toast('Coluna removida.'); await carregar();
      }
    } catch (e) { toast(e.message, true); }
  });
  Q('#cf-add-data').onclick = async function () { try { await api('addCFatData'); await carregar(); toast('Coluna "A LIBERAR" adicionada no fim. Escolha a data no cabeçalho quando souber.'); } catch (e) { toast(e.message, true); } };
  Q('#cf-refresh').onclick = function () { carregar().catch(function (e) { toast(e.message, true); }); };
  ['#cf-busca', '#cf-ordem', '#cf-sit'].forEach(function (s) { Q(s).addEventListener('input', desenhar); Q(s).addEventListener('change', desenhar); });
  Q('#cf-limpar').onclick = function () { Q('#cf-busca').value = ''; Q('#cf-sit').value = ''; Q('#cf-ordem').value = 'nf'; desenhar(); };
  Q('#cf-trazer').onclick = async function () {
    if (!(await modal('Cadastrar aqui as notas de SAÍDA do Faturamento que ainda não estão neste controle? Entram só NR NF, emissão e valor; cliente e liberações você preenche. Notas já existentes não são repetidas.'))) return;
    try { var n = await api('importarCFatDasNotas'); toast(n + ' nota(s) trazida(s).'); await carregar(); } catch (e) { toast(e.message, true); }
  };
  Q('#f-cfat').onsubmit = async function (ev) {
    ev.preventDefault();
    var f = ev.target, o = {}; new FormData(f).forEach(function (v, k) { o[k] = v; });
    try {
      var lv = 0, ld = Q('#cff-data').value;
      if (F.sit !== '') {
        lv = vazio_(Q('#cff-valor').value) ? num_(o.valor) : num_(Q('#cff-valor').value);
        if (F.sit === '1' && !ld) { toast('Escolha a data da liberação.', true); return; }
        if (!(lv > 0)) { toast('Informe o valor da nota (ou o valor liberado).', true); return; }
      }
      var r = await api('salvarCFatNota', o);
      if (F.sit !== '') await api('lancarCFatLib', r.id, ld, lv, F.sit === '1');
      f.reset(); Q('#cff-valor').value = ''; Q('#cff-data').value = '';
      Array.prototype.forEach.call(Q('#cff-sit').children, function (x) { x.classList.toggle('on', x.dataset.s === ''); });
      F.sit = ''; Q('#cff-det').classList.add('oculto');
      toast('Nota cadastrada.'); await carregar();
    } catch (e) { toast(e.message, true); }
  };
  Q('#cf-csv').onclick = function () {
    var cols = colunas(), L = filtradas();
    var cel = function (v) { v = String(v == null ? '' : v); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var linhas = [['NR NF', 'CLIENTE', 'EMISSAO', 'VALOR', 'OBS'].concat(cols.map(function (c) { return c.data ? curta(c.data) : 'A LIBERAR'; }), ['LIBERADO', 'SALDO', 'SITUACAO'])];
    L.forEach(function (n) {
      var m = DADOS.lib[n.id] || {};
      linhas.push([n.nrNf, n.cliente, dbr(n.emissao), fm(n.valor), n.obs].concat(cols.map(function (c) { return m[c.id] ? fm(m[c.id]) + (ehPend(n.id, c.id) ? ' (a liberar)' : '') : ''; }), [fm(liberado(n)), fm(saldo(n)), situacao(n)]));
    });
    var blob = new Blob(['\ufeff' + linhas.map(function (l) { return l.map(cel).join(';'); }).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'controle-de-faturamento.csv'; document.body.appendChild(a); a.click(); a.remove();
  };
  Q('#cf-print').onclick = function () { document.body.classList.add('imp-cfat'); window.print(); setTimeout(function () { document.body.classList.remove('imp-cfat'); }, 500); };
})();

/* ===== IMPRESSÃO FORMATADA (relatório limpo em todas as abas) ===== */
(function () {
  'use strict';
  var Q = function (s) { return document.querySelector(s); };
  function brData(v) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return m ? m[3] + '/' + m[2] + '/' + m[1] : v; }
  function agora() { var d = new Date(), p = function (n) { return ('0' + n).slice(-2); }; return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); }
  function posCol(row, k) {
    var pos = 0, cels = row.cells;
    for (var i = 0; i < cels.length; i++) { var sp = cels[i].colSpan || 1; if (k >= pos && k < pos + sp) return cels[i]; pos += sp; }
    return null;
  }
  function colunasAcao(t) {
    if (!t.tHead || t.tHead.rows.length !== 1) return [];
    var out = [], pos = 0, ths = t.tHead.rows[0].cells;
    for (var i = 0; i < ths.length; i++) {
      var sp = ths[i].colSpan || 1;
      if (sp === 1 && ths[i].textContent.trim() === '') {
        var ok = true;
        Array.prototype.forEach.call(t.tBodies.length ? t.tBodies[0].rows : [], function (r) {
          var c = posCol(r, pos);
          if (c && c.colSpan === 1 && c.textContent.trim() !== '' && !c.querySelector('button')) ok = false;
        });
        if (ok) out.push(pos);
      }
      pos += sp;
    }
    return out;
  }
  function tirarCols(t, set) {
    if (!set.length) return;
    Array.prototype.forEach.call(t.rows, function (r) {
      var pos = 0;
      Array.prototype.slice.call(r.cells).forEach(function (cel) {
        var sp = cel.colSpan || 1, rm = 0;
        for (var k = pos; k < pos + sp; k++) if (set.indexOf(k) >= 0) rm++;
        if (rm === sp) cel.remove(); else if (rm) cel.colSpan = sp - rm;
        pos += sp;
      });
    });
  }
  function limpar(orig) {
    var c = orig.cloneNode(true);
    var oi = orig.querySelectorAll('input,select,textarea'), ci = c.querySelectorAll('input,select,textarea');
    for (var i = 0; i < oi.length; i++) {
      var o = oi[i], txt = '';
      if (o.tagName === 'SELECT') txt = o.selectedIndex >= 0 ? o.options[o.selectedIndex].text : '';
      else if (o.type === 'checkbox' || o.type === 'radio') txt = o.checked ? '✔' : '';
      else if (o.type === 'date') txt = brData(o.value);
      else if (o.type === 'hidden') txt = '';
      else txt = o.value;
      ci[i].replaceWith(document.createTextNode(txt));
    }
    var oc = orig.querySelectorAll('canvas'), cc = c.querySelectorAll('canvas');
    for (var j = 0; j < oc.length; j++) {
      var img = document.createElement('img');
      try { img.src = oc[j].toDataURL('image/png'); } catch (e) { continue; }
      img.style.maxWidth = '100%'; cc[j].replaceWith(img);
    }
    var ot = orig.tagName === 'TABLE' ? [orig] : orig.querySelectorAll('table'), ct = c.tagName === 'TABLE' ? [c] : c.querySelectorAll('table');
    for (var k = 0; k < ot.length; k++) tirarCols(ct[k], colunasAcao(ot[k]));
    Array.prototype.forEach.call(c.querySelectorAll('.no-print,button,script,datalist,.tabs2'), function (x) { x.remove(); });
    c.removeAttribute('id'); c.removeAttribute('style');
    return c;
  }
  function bloco(sel, titulo) {
    var el = Q(sel); if (!el || !el.textContent.trim()) return '';
    return '<div class="pa-bloco">' + (titulo ? '<h3>' + esc(titulo) + '</h3>' : '') + limpar(el).outerHTML + '</div>';
  }
  function filtros(lista) {
    return lista.map(function (x) {
      var e = Q('#' + x[1]); if (!e) return '';
      var v = e.type === 'checkbox' ? (e.checked ? 'sim' : '') : e.tagName === 'SELECT' ? (e.value ? e.options[e.selectedIndex].text : '') : brData(e.value);
      return v ? x[0] + ': ' + v : '';
    }).filter(Boolean).join('  ·  ');
  }
  function imprimir(o, semPrint) {
    semPrint = semPrint || PRINT_SEM;
    var area = document.getElementById('print-area');
    if (!area) { area = document.createElement('div'); area.id = 'print-area'; document.body.appendChild(area); }
    var nome = (Q('#logo-nome') || {}).textContent || document.title;
    area.innerHTML = '<div class="pa-top"><div><h1>' + esc(nome) + ' — ' + esc(o.titulo) + '</h1><div class="pa-sub">' + esc(o.sub || '') + '</div></div><div class="pa-data">Emitido em ' + agora() + '</div></div>' + o.blocos.join('');
    var maxc = 0;
    Array.prototype.forEach.call(area.querySelectorAll('table'), function (t) { var r = t.rows[0], n = 0; if (r) Array.prototype.forEach.call(r.cells, function (c) { n += c.colSpan || 1; }); if (n > maxc) maxc = n; });
    area.className = maxc > 15 ? 'pa-xs' : maxc > 9 ? 'pa-sm' : '';
    var st = document.getElementById('print-page'); if (st) st.remove();
    st = document.createElement('style'); st.id = 'print-page';
    st.textContent = '@page{size:A4 ' + (o.orient || 'landscape') + ';margin:9mm}';
    document.head.appendChild(st);
    document.body.classList.add('imprimindo');
    if (semPrint) return;
    var fim = function () { document.body.classList.remove('imprimindo'); var s = document.getElementById('print-page'); if (s) s.remove(); window.removeEventListener('afterprint', fim); };
    window.addEventListener('afterprint', fim);
    setTimeout(function () { window.print(); }, 80);
  }
  window.imprimirRelatorio = imprimir;
  var POR_TELA = {};
  var TELA_DO_BOTAO = { 'ctrl-print': 'ctrl', 'cred-print': 'cred', 'fat-print': 'fat', 'est-print': 'est', 'dia-print': 'dia', 'p-print': 'plan', 'd-pdf': 'dash', 'cf-print': 'cfat' };
  var cur = null;
  function lig(id, fn) {
    var tela = TELA_DO_BOTAO[id];
    if (tela) POR_TELA[tela] = fn;
    if (id === 'rel-print') POR_TELA['fat:rel'] = fn;
    var b = Q('#' + id);
    if (b) b.onclick = function () { try { fn(); } catch (e) { toast('Não foi possível imprimir: ' + e.message, true); } };
  }
  /* Ctrl+P / menu do navegador também saem formatados */
  window.addEventListener('beforeprint', function () {
    if (document.body.classList.contains('imprimindo')) return;
    var v = document.querySelector('.view.on'); if (!v) return;
    var tela = v.id.replace('v-', '');
    if (tela === 'fat') { var rel = document.getElementById('fat-relatorio'); if (rel && rel.style.display !== 'none') tela = 'fat:rel'; }
    var fn = POR_TELA[tela]; if (!fn) return;
    cur = true;
    try { PRINT_SEM = true; fn(); } finally { PRINT_SEM = false; }
  });
  var PRINT_SEM = false;
  window.addEventListener('afterprint', function () { document.body.classList.remove('imprimindo'); var s = document.getElementById('print-page'); if (s) s.remove(); });
  lig('ctrl-print', function () {
    imprimir({ titulo: 'Controle Financeiro', sub: filtros([['Mês', 'f-mes'], ['Natureza', 'f-nat'], ['Categoria', 'f-cat'], ['Pago', 'f-pago'], ['Ordem', 'f-ordem'], ['Busca', 'busca-ctrl']]), blocos: [bloco('#ind'), bloco('#venc'), bloco('#tb-ctrl')] });
  });
  lig('cred-print', function () { imprimir({ titulo: 'Credores', sub: 'Dívidas, juros e saldo devedor', blocos: [bloco('#cred-cards'), bloco('#tb-cred'), bloco('#cred-extrato')] }); });
  lig('fat-print', function () { imprimir({ titulo: 'Faturamento — notas fiscais', sub: '', blocos: [bloco('#tb-fat-e', 'ENTRADA'), bloco('#tb-fat-s', 'SAÍDA')] }); });
  lig('rel-print', function () { imprimir({ titulo: 'Relatório de faturamento', sub: filtros([['Período por', 'rel-ref'], ['De', 'rel-de'], ['Até', 'rel-ate']]), orient: 'portrait', blocos: [bloco('#rel-corpo')] }); });
  lig('est-print', function () { imprimir({ titulo: 'Estoque de sacos', sub: 'Por local: produzido + ajuste − entregue', blocos: [bloco('#est-cards'), bloco('#tb-loc'), bloco('#tb-est', 'Entregas (carregos)')] }); });
  lig('dia-print', function () { imprimir({ titulo: 'Diário de ações', sub: filtros([['Só pendentes', 'dia-pend'], ['Busca', 'dia-busca']]), blocos: [bloco('#tb-dia')] }); });
  lig('p-print', function () { var s = Q('#p-aba'); imprimir({ titulo: 'Planilha — ' + s.options[s.selectedIndex].text, sub: filtros([['Busca', 'p-busca']]), blocos: [bloco('#tb-plan'), bloco('#p-total')] }); });
  lig('d-pdf', function () { var s = Q('#d-aba'); imprimir({ titulo: 'Dashboard — ' + s.options[s.selectedIndex].text, sub: filtros([['De', 'd-ini'], ['Até', 'd-fim']]), orient: 'portrait', blocos: [bloco('#d-cards'), bloco('#d-graf'), bloco('#d-pend')] }); });
  lig('cf-print', function () { imprimir({ titulo: 'Controle de Faturamento', sub: filtros([['Situação', 'cf-sit'], ['Busca', 'cf-busca']]), blocos: [bloco('#cf-cards'), bloco('#tb-cfat')] }); });
})();

/* ===== INICIALIZAÇÃO: protege as telas (sem sessão = só a tela de login) ===== */
(async function boot() {
  try {
    sb.auth.onAuthStateChange((evento) => {
      if (evento === 'SIGNED_OUT') mostrarLogin('');
      if (evento === 'PASSWORD_RECOVERY') setTimeout(redefinirSenha, 300);
    });
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { mostrarLogin(''); return; }
    await iniciarSessao();
  } catch (e) { mostrarLogin('Não foi possível verificar o acesso: ' + ((e && e.message) || e)); }
})();
