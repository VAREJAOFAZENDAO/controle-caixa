// Controle de Caixa - Varejão Fazendão
// App de uma página. Dados no Supabase; as regras de quem pode alterar ficam no banco.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm';

const C = window.CAIXA_CONFIG;
const sb = createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true }
});

// [campo, valor em centavos, rótulo, rótulo curto]
const MOEDAS = [
  ['m005', 5, '5 centavos', 'R$ 0,05'],
  ['m010', 10, '10 centavos', 'R$ 0,10'],
  ['m025', 25, '25 centavos', 'R$ 0,25'],
  ['m050', 50, '50 centavos', 'R$ 0,50'],
  ['m100', 100, '1 real', 'R$ 1,00'],
];
const NOTAS = [
  ['n2', 200, 'Nota de 2', 'R$ 2'],
  ['n5', 500, 'Nota de 5', 'R$ 5'],
  ['n10', 1000, 'Nota de 10', 'R$ 10'],
  ['n20', 2000, 'Nota de 20', 'R$ 20'],
  ['n50', 5000, 'Nota de 50', 'R$ 50'],
  ['n100', 10000, 'Nota de 100', 'R$ 100'],
];
const TURNOS = ['', 'Manhã', 'Tarde', 'Noite', 'Dia todo'];
const TIPOS = { abertura: 'Abertura (entrada)', fechamento: 'Fechamento (saída)' };

// ---------- utilidades ----------
const brl = (centavos) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const reaisParaCent = (v) => Math.round(Number(v || 0) * 100);
const hojeLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const diasAtras = (n) => { const d = new Date(); d.setDate(d.getDate() - n); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const dataBR = (iso) => { const [a, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${a}`; };
const diaSemana = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
const horaBR = (ts) => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dataHoraBR = (ts) => new Date(ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function h(tag, attrs, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const f of filhos.flat()) {
    if (f == null || f === false) continue;
    el.append(f instanceof Node ? f : document.createTextNode(String(f)));
  }
  return el;
}

function toast(msg, ms = 2600) {
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
}

function modal(titulo, conteudo, botoes) {
  return new Promise((resolve) => {
    const fundo = h('div', { class: 'modal-fundo' });
    const fechar = (v) => { fundo.remove(); resolve(v); };
    const caixa = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      h('h3', {}, titulo), conteudo,
      h('div', { class: 'acoes' }, botoes.map(b => h('button', { class: 'btn ' + (b.classe || 'sec'), onclick: () => fechar(b.valor) }, b.texto)))
    );
    fundo.addEventListener('click', (e) => { if (e.target === fundo) fechar(null); });
    fundo.append(caixa);
    document.body.append(fundo);
    caixa.querySelector('.btn.pri, .btn.perigo')?.focus();
  });
}

function traduzErro(e) {
  const m = String(e?.message || e || '');
  if (/Invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
  if (/Email not confirmed/i.test(m)) return 'E-mail ainda não confirmado. Peça para a dona confirmar no painel.';
  if (/row-level security|permission denied|violates row-level/i.test(m)) return 'Você não tem permissão para isso.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Sem internet. Confira a conexão e tente de novo.';
  if (/suprimento_completo/.test(m)) return 'Suprimento precisa de valor e foto.';
  return 'Algo deu errado: ' + m;
}

// ---------- estado ----------
const S = {
  eu: null,          // { id, nome, papel }
  nomes: {},         // user_id -> nome
  aba: 'novo',
  form: null,
  editando: null,    // registro sendo alterado (só dona)
  filtro: { de: diasAtras(30), ate: hojeLocal() },
};
const ehDona = () => S.eu?.papel === 'dona';
const nomeDe = (id) => S.nomes[id] || 'Alguém';

const novoSup = () => ({ valor: '', foto: null, path: null });
// Lista de suprimentos de um registro (aceita registros antigos com uma foto só)
function supsDe(r) {
  if (Array.isArray(r.suprimentos) && r.suprimentos.length) return r.suprimentos;
  return r.tem_suprimento ? [{ valor: Number(r.valor_suprimento || 0), foto: r.foto_suprimento }] : [];
}
function formVazio() {
  const f = { data_caixa: hojeLocal(), turno: '', tipo: 'fechamento', tem_suprimento: false, sups: [novoSup()], observacao: '' };
  for (const [c] of [...MOEDAS, ...NOTAS]) f[c] = 0;
  return f;
}
function formDeRegistro(r) {
  const f = formVazio();
  for (const k of Object.keys(f)) if (k in r && r[k] != null) f[k] = r[k];
  const lista = supsDe(r).map(x => ({ valor: String(x.valor ?? '').replace('.', ','), foto: null, path: x.foto || null }));
  f.sups = lista.length ? lista : [novoSup()];
  return f;
}
const centMoedas = (f) => MOEDAS.reduce((s, [c, v]) => s + (Number(f[c]) || 0) * v, 0);
const centNotas = (f) => NOTAS.reduce((s, [c, v]) => s + (Number(f[c]) || 0) * v, 0);
function lerReais(txt) {
  let s = String(txt || '').trim();
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');      // 1.500,50
  else if (!/^\d+\.\d{1,2}$/.test(s)) s = s.replace(/\./g, '');          // 1.500 -> 1500 ; 100.5 fica decimal
  return reaisParaCent(s);
}
const valorSupCent = (f) => f.tem_suprimento ? f.sups.reduce((t, x) => t + lerReais(x.valor), 0) : 0;
function formSujo() {
  const f = S.form; if (!f) return false;
  return !!S.editando || centMoedas(f) + centNotas(f) > 0 || f.tem_suprimento || !!f.observacao;
}
window.caixaOcupada = formSujo;

// ---------- início ----------
const raiz = document.getElementById('app');

async function iniciar() {
  if (!C || /COLE_AQUI/.test(C.SUPABASE_URL)) {
    raiz.replaceChildren(h('div', { class: 'login' }, h('div', { class: 'erro' }, 'App ainda não configurado: preencha o arquivo config.js com os dados do Supabase.')));
    return;
  }
  const { data } = await sb.auth.getSession();
  if (data.session) await entrou(data.session.user); else telaLogin();
  sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') { S.eu = null; telaLogin(); } });
}

function telaLogin(msgErro) {
  const email = h('input', { type: 'email', id: 'email', autocomplete: 'username', inputmode: 'email', required: true });
  const senha = h('input', { type: 'password', id: 'senha', autocomplete: 'current-password', required: true });
  const erro = h('div', { class: msgErro ? 'erro' : 'erro oculto' }, msgErro || '');
  const btn = h('button', { class: 'btn pri', type: 'submit' }, 'Entrar');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault(); btn.disabled = true; btn.textContent = 'Entrando…'; erro.classList.add('oculto');
      const { data, error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: senha.value });
      if (error) { erro.textContent = traduzErro(error); erro.classList.remove('oculto'); btn.disabled = false; btn.textContent = 'Entrar'; return; }
      await entrou(data.user);
    }
  },
    h('div', { class: 'campo-l' }, h('label', { class: 'campo', for: 'email' }, 'E-mail'), email),
    h('div', { class: 'campo-l' }, h('label', { class: 'campo', for: 'senha' }, 'Senha'), senha),
    erro, btn
  );
  raiz.replaceChildren(h('div', { class: 'login' },
    h('img', { class: 'logo', src: 'icon-192.png', alt: '' }),
    h('h1', {}, C.NOME_LOJA), form,
    h('p', { style: 'text-align:center;color:var(--suave);font-size:12px;margin-top:24px' }, 'Versão ' + C.VERSAO)
  ));
}

async function entrou(user) {
  raiz.replaceChildren(h('div', { class: 'carregando' }, 'Carregando…'));
  const { data, error } = await sb.from('papeis').select('user_id,nome,papel');
  if (error) { telaLogin(traduzErro(error)); return; }
  S.nomes = Object.fromEntries((data || []).map(p => [p.user_id, p.nome]));
  const meu = (data || []).find(p => p.user_id === user.id);
  if (!meu) {
    raiz.replaceChildren(h('div', { class: 'login' },
      h('div', { class: 'aviso' }, 'Seu acesso ainda não foi liberado. Peça para a dona liberar seu e-mail.'),
      h('button', { class: 'btn sec', onclick: () => sb.auth.signOut() }, 'Sair')));
    return;
  }
  S.eu = { id: user.id, nome: meu.nome, papel: meu.papel };
  S.form = formVazio();
  S.aba = 'novo';
  desenhar();
}

// ---------- casca ----------
let principal, barraTotais;
function desenhar() {
  const abas = [['novo', S.editando ? 'Alterando' : 'Novo caixa'], ['lista', ehDona() ? 'Caixas salvos' : 'Meu caixa de hoje']];
  if (ehDona()) abas.push(['avisos', 'Avisos'], ['hist', 'Alterações']);
  principal = h('main');
  barraTotais = h('div', { class: 'totais oculto' });
  raiz.replaceChildren(
    h('header', {},
      h('h1', {}, C.NOME_LOJA),
      h('div', { class: 'quem' }, S.eu.nome, h('br'), ehDona() ? 'Dona' : 'Funcionária'),
      h('button', { onclick: sair }, 'Sair')),
    principal, barraTotais
  );
  const faixa = h('div');
  principal.append(faixa);
  carregarFaixa(faixa);
  principal.append(h('div', { class: 'abas', role: 'tablist' },
    abas.map(([id, txt]) => h('button', { role: 'tab', 'aria-selected': String(S.aba === id), onclick: () => trocarAba(id) }, txt))));
  const area = h('div');
  principal.append(area);
  if (S.aba === 'novo') telaForm(area);
  else if (S.aba === 'lista') telaLista(area);
  else if (S.aba === 'avisos') telaAvisos(area);
  else telaHistorico(area);
}
async function trocarAba(id) {
  if (S.aba === 'novo' && id !== 'novo' && S.editando) {
    const ok = await modal('Sair da alteração?', h('p', {}, 'As mudanças que você não salvou serão perdidas.'),
      [{ texto: 'Continuar alterando', valor: false }, { texto: 'Sair', valor: true, classe: 'perigo' }]);
    if (!ok) return;
    S.editando = null; S.form = formVazio();
  }
  S.aba = id; desenhar(); window.scrollTo(0, 0);
}
async function sair() {
  if (formSujo()) {
    const ok = await modal('Sair do app?', h('p', {}, 'Tem um caixa preenchido que ainda não foi salvo.'),
      [{ texto: 'Voltar', valor: false }, { texto: 'Sair mesmo assim', valor: true, classe: 'perigo' }]);
    if (!ok) return;
  }
  await sb.auth.signOut();
}

// ---------- formulário ----------
function telaForm(area) {
  const f = S.form;
  const subs = {};
  const tot = {};

  const atualizar = () => {
    for (const [c, v] of [...MOEDAS, ...NOTAS]) subs[c].textContent = brl((Number(f[c]) || 0) * v);
    const cm = centMoedas(f), cn = centNotas(f);
    tot.moedasCard.textContent = brl(cm);
    tot.notasCard.textContent = brl(cn);
    tot.moedas.textContent = brl(cm);
    tot.notas.textContent = brl(cn);
    tot.geral.textContent = brl(cm + cn);
    const vs = valorSupCent(f);
    tot.supLinha.classList.toggle('oculto', !f.tem_suprimento);
    tot.sup.textContent = brl(vs);
    tot.semSup.textContent = brl(cm + cn - vs);
  };

  const contador = ([c, , rotulo, curto]) => {
    const inp = h('input', { type: 'number', inputmode: 'numeric', min: '0', step: '1', value: String(f[c] || 0), 'aria-label': 'Quantidade de ' + rotulo });
    inp.addEventListener('focus', () => inp.select());
    inp.addEventListener('input', () => { const n = parseInt(inp.value, 10); f[c] = isNaN(n) || n < 0 ? 0 : n; atualizar(); });
    inp.addEventListener('blur', () => { inp.value = String(f[c]); });
    const mudar = (d) => { f[c] = Math.max(0, (Number(f[c]) || 0) + d); inp.value = String(f[c]); atualizar(); };
    subs[c] = h('div', { class: 'sub' });
    return h('div', { class: 'cont' },
      h('div', { class: 'rot' }, curto, h('small', {}, rotulo)),
      h('div', { class: 'passo' },
        h('button', { type: 'button', 'aria-label': 'Menos', onclick: () => mudar(-1) }, '−'),
        inp,
        h('button', { type: 'button', 'aria-label': 'Mais', onclick: () => mudar(1) }, '+')),
      subs[c]);
  };

  if (S.editando) {
    area.append(h('div', { class: 'aviso' },
      `Você está alterando o caixa de ${dataBR(S.editando.data_caixa)} feito por ${nomeDe(S.editando.criado_por)}. A versão antiga fica guardada em "Alterações".`));
  }

  // Dados do caixa
  const dataInp = h('input', { type: 'date', id: 'data', value: f.data_caixa, onchange: (e) => { f.data_caixa = e.target.value; } });
  const turnoSel = h('select', { id: 'turno', onchange: (e) => { f.turno = e.target.value; } },
    TURNOS.map(t => h('option', { value: t, selected: f.turno === t }, t || 'Escolha…')));
  const botoesTipo = Object.entries(TIPOS).map(([v, txt]) => h('button', {
    type: 'button', class: 'btn ' + (f.tipo === v ? 'pri' : 'sec'), style: 'flex:1;width:auto',
    onclick: (e) => { f.tipo = v; botoesTipo.forEach(b => b.className = 'btn sec'); e.currentTarget.className = 'btn pri'; }
  }, txt));
  area.append(h('section', { class: 'cartao' },
    h('h2', {}, 'Dados do caixa'),
    h('label', { class: 'campo' }, 'Esta contagem é da'),
    h('div', { style: 'display:flex;gap:8px;margin-bottom:12px' }, botoesTipo),
    h('div', { class: 'linha2' },
      h('div', {}, h('label', { class: 'campo', for: 'data' }, 'Data'), dataInp),
      h('div', {}, h('label', { class: 'campo', for: 'turno' }, 'Turno'), turnoSel))));

  tot.moedasCard = h('span');
  area.append(h('section', { class: 'cartao' },
    h('h2', {}, 'Moedas (quantidade)'), MOEDAS.map(contador),
    h('div', { class: 'subtotal' }, h('span', {}, 'Total em moedas'), tot.moedasCard)));

  tot.notasCard = h('span');
  area.append(h('section', { class: 'cartao' },
    h('h2', {}, 'Notas (quantidade)'), NOTAS.map(contador),
    h('div', { class: 'subtotal' }, h('span', {}, 'Total em notas'), tot.notasCard)));

  // Suprimento (pode ter vários, cada um com valor e foto)
  const blocoSup = h('div', { class: f.tem_suprimento ? '' : 'oculto' });
  const listaSup = h('div');
  const chk = h('input', { type: 'checkbox', id: 'temsup', checked: f.tem_suprimento,
    onchange: (e) => { f.tem_suprimento = e.target.checked; blocoSup.classList.toggle('oculto', !f.tem_suprimento); atualizar(); } });
  const desenharSups = () => {
    listaSup.replaceChildren(...f.sups.map((sp, i) => {
      const valor = h('input', { type: 'text', inputmode: 'decimal', placeholder: '0,00', value: sp.valor, class: 'valorsup',
        'aria-label': `Valor do suprimento ${i + 1}`,
        oninput: (e) => { sp.valor = e.target.value.replace(/[^\d,.]/g, ''); atualizar(); } });
      const prev = h('img', { class: 'foto-prev oculto', alt: `Foto do suprimento ${i + 1}` });
      const status = h('div', { class: 'aviso' }, 'Foto do papel assinado obrigatória.');
      const mostrar = (url, txt) => { prev.src = url; prev.classList.remove('oculto'); status.textContent = txt; };
      if (sp.foto) mostrar(URL.createObjectURL(sp.foto), 'Foto pronta. Vai junto ao salvar.');
      else if (sp.path) {
        status.textContent = 'Foto já salva. Tire outra só se quiser trocar.';
        sb.storage.from('suprimentos').createSignedUrl(sp.path, 3600).then(({ data }) => { if (data?.signedUrl) { prev.src = data.signedUrl; prev.classList.remove('oculto'); } });
      }
      const pegar = async (input) => {
        const arq = input.files?.[0]; input.value = ''; if (!arq) return;
        status.textContent = 'Preparando foto…';
        sp.foto = await comprimir(arq);
        mostrar(URL.createObjectURL(sp.foto), 'Foto pronta. Vai junto ao salvar.');
      };
      const camera = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'oculto', onchange: (e) => pegar(e.target) });
      const galeria = h('input', { type: 'file', accept: 'image/*', class: 'oculto', onchange: (e) => pegar(e.target) });
      return h('div', { style: 'border-top:1px solid var(--linha);margin-top:12px;padding-top:12px' },
        h('div', { style: 'display:flex;justify-content:space-between;align-items:center' },
          h('b', {}, `Suprimento ${i + 1}`),
          f.sups.length > 1 ? h('button', { type: 'button', class: 'btn perigo', style: 'min-height:36px;padding:6px 10px',
            onclick: () => { f.sups.splice(i, 1); desenharSups(); atualizar(); } }, 'Remover') : null),
        h('label', { class: 'campo', style: 'margin-top:6px' }, 'Valor (R$)'), valor,
        h('div', { class: 'foto-btns' },
          h('button', { type: 'button', class: 'btn pri', style: 'width:auto;flex:1', onclick: () => camera.click() }, '📷 Tirar foto do papel assinado'),
          h('button', { type: 'button', class: 'btn sec', onclick: () => galeria.click() }, 'Galeria')),
        camera, galeria, status, prev);
    }));
  };
  desenharSups();
  blocoSup.append(listaSup,
    h('button', { type: 'button', class: 'btn sec', style: 'width:100%;margin-top:12px',
      onclick: () => { f.sups.push(novoSup()); desenharSups(); listaSup.lastChild?.querySelector('input')?.focus(); } }, '+ Adicionar outro suprimento'));
  area.append(h('section', { class: 'cartao' },
    h('h2', {}, 'Suprimento'),
    h('label', { class: 'chave', for: 'temsup' }, h('span', {}, 'Vai ter suprimento?'), chk),
    blocoSup));

  // Observação
  area.append(h('section', { class: 'cartao' },
    h('h2', {}, 'Observação (opcional)'),
    h('textarea', { id: 'obs', 'aria-label': 'Observação', placeholder: 'Ex.: troco separado, diferença encontrada…', oninput: (e) => { f.observacao = e.target.value; } }, f.observacao || '')));

  if (S.editando) area.append(h('button', { class: 'btn sec', style: 'width:100%', onclick: () => trocarAba('lista') }, 'Cancelar alteração'));

  // Barra de totais fixa
  tot.moedas = h('b'); tot.notas = h('b'); tot.geral = h('b');
  tot.sup = h('b', { style: 'display:inline;font-size:13px' }); tot.semSup = h('b', { style: 'display:inline;font-size:13px' });
  tot.supLinha = h('div', { style: 'font-size:12px;color:var(--suave);margin-top:4px' }, 'Suprimento: ', tot.sup, '  ·  Total sem o suprimento: ', tot.semSup);
  const btnSalvar = h('button', { class: 'btn pri', onclick: () => salvar(btnSalvar) }, S.editando ? 'Salvar alteração' : 'Salvar caixa');
  barraTotais.replaceChildren(h('div', { class: 'in' },
    h('div', { class: 'grade' },
      h('div', {}, 'Moedas', tot.moedas),
      h('div', {}, 'Notas', tot.notas),
      h('div', { class: 'geral' }, 'Total (moedas + notas)', tot.geral)),
    tot.supLinha, btnSalvar));
  barraTotais.classList.remove('oculto');
  atualizar();
}

async function comprimir(arquivo) {
  try {
    const url = URL.createObjectURL(arquivo);
    const img = await new Promise((ok, falha) => { const i = new Image(); i.onload = () => ok(i); i.onerror = falha; i.src = url; });
    const max = 1600, esc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.round(img.naturalWidth * esc); cv.height = Math.round(img.naturalHeight * esc);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    URL.revokeObjectURL(url);
    const blob = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', 0.82));
    return blob || arquivo;
  } catch { return arquivo; }
}

async function salvar(btn) {
  const f = S.form;
  const cm = centMoedas(f), cn = centNotas(f), vs = valorSupCent(f);
  if (!f.data_caixa) { toast('Escolha a data do caixa.'); return; }
  if (f.tem_suprimento) {
    for (let i = 0; i < f.sups.length; i++) {
      if (lerReais(f.sups[i].valor) <= 0) { toast(`Digite o valor do suprimento ${i + 1}.`); document.querySelectorAll('.valorsup')[i]?.focus(); return; }
      if (!f.sups[i].foto && !f.sups[i].path) { toast(`Tire a foto do suprimento ${i + 1}.`); return; }
    }
  }
  let quadro = null;
  if (f.tipo === 'fechamento') {
    try {
      const ab = await buscarAbertura(f.data_caixa, f.turno || null, S.editando ? S.editando.criado_por : S.eu.id);
      quadro = ab ? h('div', {}, h('b', {}, 'Conferência com a abertura'), quadroConferencia(reaisParaCent(ab.total_geral), vs, cm + cn))
                  : h('div', { class: 'aviso' }, 'Não achei a abertura deste dia e turno, então não deu para conferir.');
    } catch { quadro = h('div', { class: 'aviso' }, 'Sem internet para conferir com a abertura.'); }
  }
  const resumo = h('div', {},
    h('table', { class: 'tabela' },
      h('tr', {}, h('td', {}, 'Data'), h('td', {}, dataBR(f.data_caixa) + (f.turno ? ' · ' + f.turno : '')), h('td')),
      h('tr', {}, h('td', {}, 'Contagem'), h('td', {}, TIPOS[f.tipo] || ''), h('td')),
      h('tr', {}, h('td', {}, 'Moedas'), h('td'), h('td', {}, brl(cm))),
      h('tr', {}, h('td', {}, 'Notas'), h('td'), h('td', {}, brl(cn))),
      h('tr', { class: 'tot' }, h('td', {}, 'Total'), h('td'), h('td', {}, brl(cm + cn))),
      f.tem_suprimento ? h('tr', {}, h('td', {}, `Suprimento (${f.sups.length})`), h('td'), h('td', {}, brl(vs))) : null),
    cm + cn === 0 ? h('div', { class: 'aviso' }, 'Atenção: nenhuma moeda ou nota foi contada.') : null,
    quadro,
    !ehDona() ? h('div', { class: 'aviso' }, 'Depois de salvo, você não poderá alterar este caixa. Só a dona pode. Você ainda poderá acrescentar observações.') : null);
  const ok = await modal(S.editando ? 'Confirmar alteração?' : 'Confirmar e salvar?', resumo,
    [{ texto: 'Revisar', valor: false }, { texto: 'Salvar', valor: true, classe: 'pri' }]);
  if (!ok) return;

  btn.disabled = true; btn.textContent = 'Salvando…';
  try {
    const listaSup = [];
    if (f.tem_suprimento) {
      for (const sp of f.sups) {
        if (sp.foto) {
          const aleatorio = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10));
          const caminho = `${S.eu.id}/${f.data_caixa}/${aleatorio}.jpg`;
          const { error: eUp } = await sb.storage.from('suprimentos').upload(caminho, sp.foto, { contentType: 'image/jpeg', upsert: false });
          if (eUp) throw eUp;
          sp.path = caminho; sp.foto = null;   // não envia de novo se der erro depois
        }
        listaSup.push({ valor: lerReais(sp.valor) / 100, foto: sp.path });
      }
    }
    const dados = {
      data_caixa: f.data_caixa, turno: f.turno || null, tipo: f.tipo || 'fechamento',
      tem_suprimento: !!f.tem_suprimento,
      valor_suprimento: f.tem_suprimento ? vs / 100 : null,
      foto_suprimento: listaSup[0]?.foto || null,
      suprimentos: listaSup,
      observacao: (f.observacao || '').trim() || null,
    };
    for (const [c] of [...MOEDAS, ...NOTAS]) dados[c] = Number(f[c]) || 0;
    const q = S.editando
      ? sb.from('fechamentos').update(dados).eq('id', S.editando.id).select('id').single()
      : sb.from('fechamentos').insert(dados).select('id').single();
    const { error } = await q;
    if (error) throw error;
    if (!S.editando && !ehDona()) enviarPush({ tipo: 'novo_caixa' });
    toast(S.editando ? 'Alteração salva!' : 'Caixa salvo!');
    S.editando = null; S.form = formVazio(); S.aba = 'lista'; desenhar(); window.scrollTo(0, 0);
  } catch (e) {
    toast(traduzErro(e), 4500);
    btn.disabled = false; btn.textContent = S.editando ? 'Salvar alteração' : 'Salvar caixa';
  }
}

// ---------- lista ----------
async function telaLista(area) {
  barraTotais.classList.add('oculto');
  const de = h('input', { type: 'date', id: 'de', value: S.filtro.de });
  const ate = h('input', { type: 'date', id: 'ate', value: S.filtro.ate });
  const lista = h('div', {}, h('div', { class: 'carregando' }, 'Carregando…'));
  const carregar = async () => {
    S.filtro = ehDona() ? { de: de.value || diasAtras(30), ate: ate.value || hojeLocal() } : { de: hojeLocal(), ate: hojeLocal() };
    lista.replaceChildren(h('div', { class: 'carregando' }, 'Carregando…'));
    const { data, error } = await sb.from('fechamentos').select('*')
      .gte('data_caixa', S.filtro.de).lte('data_caixa', S.filtro.ate)
      .order('data_caixa', { ascending: false }).order('criado_em', { ascending: false }).limit(500);
    if (error) { lista.replaceChildren(h('div', { class: 'erro' }, traduzErro(error))); return; }
    if (!data.length) { lista.replaceChildren(h('div', { class: 'vazio' }, ehDona() ? 'Nenhum caixa salvo neste período.' : 'Você ainda não salvou nenhuma contagem hoje.')); return; }
    // Junta abertura e fechamento da mesma pessoa, no mesmo dia e turno, num cartão só.
    // O dinheiro do caixa é o do fechamento (ou o da abertura, se ainda não fechou): não soma os dois.
    const grupos = new Map();
    for (const r of data) {
      const k = `${r.data_caixa}|${r.criado_por}|${r.turno || ''}`;
      if (!grupos.has(k)) grupos.set(k, { data_caixa: r.data_caixa, criado_por: r.criado_por, turno: r.turno, ab: null, fe: null });
      const g = grupos.get(k), campo = r.tipo === 'abertura' ? 'ab' : 'fe';
      if (!g[campo] || r.criado_em > g[campo].criado_em) g[campo] = r;   // vale a contagem mais recente
    }
    const lista_g = [...grupos.values()];
    const dinheiro = (g) => reaisParaCent((g.fe || g.ab).total_geral);
    const total = lista_g.reduce((t, g) => t + dinheiro(g), 0);
    const frag = [h('div', { class: 'resumo' }, h('span', {}, `${lista_g.length} caixa(s)`), h('span', {}, 'Total: ', h('b', {}, brl(total))))];
    let diaAtual = null;
    for (const g of lista_g) {
      if (g.data_caixa !== diaAtual) {
        diaAtual = g.data_caixa;
        const doDia = lista_g.filter(x => x.data_caixa === diaAtual);
        frag.push(h('div', { class: 'dia' }, diaSemana(diaAtual), ' — ', brl(doDia.reduce((t, x) => t + dinheiro(x), 0)),
          doDia.length > 1 ? ` (${doDia.length} caixas)` : ''));
      }
      const { ab, fe } = g;
      let selo;
      if (ab && fe) {
        const c = conferir(reaisParaCent(ab.total_geral), reaisParaCent(fe.valor_suprimento), reaisParaCent(fe.total_geral));
        selo = h('span', { class: 'selo', style: c.ok ? 'background:var(--verde-cl);color:var(--verde-esc)' : 'background:var(--erro-cl);color:var(--erro)' },
          c.ok ? 'CONFERE' : c.texto.replace(' de ', ' '));
      } else selo = h('span', { class: 'selo', style: 'background:#eee;color:#555' }, ab ? 'Falta fechar' : 'Sem abertura');
      const linha = (rot, r) => h('div', { class: 'meta', style: 'display:flex;justify-content:space-between;gap:8px' },
        h('span', {}, h('b', {}, rot), r ? ` às ${horaBR(r.criado_em)}` : ' — não registrada',
          r?.tem_suprimento ? h('span', { class: 'selo sup' }, `Sup. ${brl(reaisParaCent(r.valor_suprimento))}`) : null,
          r?.alterado_em ? h('span', { class: 'selo alt' }, 'Alterado') : null),
        h('span', { style: 'font-weight:700;color:var(--texto)' }, r ? brl(reaisParaCent(r.total_geral)) : '-'));
      const botao = (txt, acao, pri) => h('button', { class: 'btn ' + (pri ? 'pri' : 'sec'), style: 'flex:1;min-height:38px;padding:6px 8px;font-size:13px', onclick: acao }, txt);
      frag.push(h('div', { class: 'item', style: 'cursor:default' },
        h('div', { class: 'top' },
          h('span', { style: 'font-weight:800' }, nomeDe(g.criado_por) + (g.turno ? ' · ' + g.turno : '')), selo),
        linha('Abertura', ab), linha('Fechamento', fe),
        h('div', { style: 'display:flex;gap:6px;margin-top:8px' },
          ab ? botao('Ver abertura', () => telaDetalhe(ab)) : null,
          fe ? botao('Ver fechamento', () => telaDetalhe(fe)) : null,
          botao('🖨 Cupom', (e) => imprimirTurno(fe || ab, e.currentTarget), true))));
    }
    lista.replaceChildren(...frag);
  };
  area.append(...[
    !ehDona() ? h('div', { style: 'font-size:13px;color:var(--suave);margin:0 4px 8px' }, 'Aqui aparecem só as contagens que você salvou hoje.') : null,
    !ehDona() ? null : h('div', { class: 'filtro' },
      h('div', {}, h('label', { class: 'campo', for: 'de' }, 'De'), de),
      h('div', {}, h('label', { class: 'campo', for: 'ate' }, 'Até'), ate),
      h('button', { class: 'btn sec', onclick: carregar }, 'Buscar')),
    lista].filter(Boolean));
  carregar();
}

// ---------- detalhe ----------
async function telaDetalhe(r) {
  barraTotais.classList.add('oculto');
  const area = h('div');
  principal.replaceChildren(principal.firstChild, area);
  window.scrollTo(0, 0);

  const linhas = (lista) => lista.map(([c, v, , curto]) =>
    h('tr', {}, h('td', {}, curto), h('td', {}, String(r[c] || 0) + ' un.'), h('td', {}, brl((r[c] || 0) * v))));

  area.append(
    h('button', { class: 'voltar', onclick: () => { S.aba = 'lista'; desenhar(); } }, '← Voltar'),
    h('button', { class: 'btn pri', style: 'margin-bottom:12px', onclick: (e) => imprimirTurno(r, e.currentTarget) }, '🖨 Imprimir cupom do turno (entrada e saída)'),
    h('section', { class: 'cartao' },
      h('h2', {}, `${r.tipo === 'abertura' ? 'Abertura' : 'Fechamento'} de ${dataBR(r.data_caixa)}${r.turno ? ' · ' + r.turno : ''}`),
      h('div', { class: 'meta', style: 'font-size:13px;color:var(--suave)' },
        `Feito por ${nomeDe(r.criado_por)} em ${dataHoraBR(r.criado_em)}`,
        r.alterado_em ? h('div', {}, `Alterado por ${nomeDe(r.alterado_por)} em ${dataHoraBR(r.alterado_em)}`) : null)),
    h('section', { class: 'cartao' }, h('h2', {}, 'Moedas'),
      h('table', { class: 'tabela' }, linhas(MOEDAS),
        h('tr', { class: 'tot' }, h('td', {}, 'Total moedas'), h('td'), h('td', {}, brl(reaisParaCent(r.total_moedas)))))),
    h('section', { class: 'cartao' }, h('h2', {}, 'Notas'),
      h('table', { class: 'tabela' }, linhas(NOTAS),
        h('tr', { class: 'tot' }, h('td', {}, 'Total notas'), h('td'), h('td', {}, brl(reaisParaCent(r.total_notas)))))),
    h('section', { class: 'cartao' },
      h('table', { class: 'tabela' },
        h('tr', { class: 'tot' }, h('td', {}, 'TOTAL (moedas + notas)'), h('td'), h('td', { style: 'font-size:18px;color:var(--verde-esc)' }, brl(reaisParaCent(r.total_geral)))))));

  if (r.tem_suprimento) {
    const sups = supsDe(r);
    const cartao = h('section', { class: 'cartao' }, h('h2', {}, sups.length > 1 ? `Suprimentos (${sups.length})` : 'Suprimento'),
      h('div', {}, 'Total do suprimento: ', h('b', {}, brl(reaisParaCent(r.valor_suprimento)))),
      h('div', { style: 'font-size:13px;color:var(--suave)' }, 'Total sem o suprimento: ', brl(reaisParaCent(r.total_geral) - reaisParaCent(r.valor_suprimento))));
    area.append(cartao);
    sups.forEach((sp, i) => {
      const img = h('img', { class: 'foto-prev', alt: `Foto do suprimento ${i + 1}` });
      const link = h('a', { target: '_blank', rel: 'noopener' }, img);
      cartao.append(h('div', { style: 'border-top:1px solid var(--linha);margin-top:10px;padding-top:10px' },
        h('b', {}, `Suprimento ${i + 1}: ${brl(reaisParaCent(sp.valor))}`),
        sp.foto ? link : h('div', { class: 'aviso' }, 'Sem foto.')));
      if (sp.foto) sb.storage.from('suprimentos').createSignedUrl(sp.foto, 3600).then(({ data }) => { if (data?.signedUrl) { img.src = data.signedUrl; link.href = data.signedUrl; } });
    });
  }
  if ((r.tipo || 'fechamento') === 'fechamento') {
    const cartaoConf = h('section', { class: 'cartao' }, h('h2', {}, 'Conferência com a abertura'), h('div', {}, 'Conferindo…'));
    area.append(cartaoConf);
    buscarAbertura(r.data_caixa, r.turno, r.criado_por).then(ab => {
      cartaoConf.lastChild.replaceWith(ab ? quadroConferencia(reaisParaCent(ab.total_geral), reaisParaCent(r.valor_suprimento), reaisParaCent(r.total_geral))
        : h('div', { class: 'aviso' }, 'Não achei a abertura deste dia e turno.'));
    }).catch(() => cartaoConf.lastChild.replaceWith(h('div', { class: 'aviso' }, 'Sem internet para conferir.')));
  }
  if (r.observacao) area.append(h('section', { class: 'cartao' }, h('h2', {}, 'Observação'), h('div', { style: 'white-space:pre-wrap' }, r.observacao)));

  // Observações acrescentadas
  const listaAd = h('div', {}, 'Carregando…');
  const txt = h('textarea', { 'aria-label': 'Acrescentar observação', placeholder: 'Escreva aqui o que precisa acrescentar…' });
  const btnAd = h('button', { class: 'btn sec', style: 'margin-top:8px;width:100%' }, 'Acrescentar observação');
  const carregarAd = async () => {
    const { data, error } = await sb.from('adendos').select('*').eq('fechamento_id', r.id).order('criado_em');
    if (error) { listaAd.replaceChildren(h('div', { class: 'erro' }, traduzErro(error))); return; }
    listaAd.replaceChildren(...(data.length ? data.map(a => h('div', { class: 'adendo' },
      h('small', {}, `${nomeDe(a.criado_por)} · ${dataHoraBR(a.criado_em)}`),
      h('div', { style: 'white-space:pre-wrap' }, a.texto))) : [h('div', { style: 'color:var(--suave);font-size:14px' }, 'Nenhuma observação acrescentada.')]));
  };
  btnAd.addEventListener('click', async () => {
    const t = txt.value.trim(); if (!t) { toast('Escreva a observação primeiro.'); return; }
    btnAd.disabled = true;
    const { error } = await sb.from('adendos').insert({ fechamento_id: r.id, texto: t });
    btnAd.disabled = false;
    if (error) { toast(traduzErro(error)); return; }
    txt.value = ''; toast('Observação acrescentada.'); carregarAd();
  });
  area.append(h('section', { class: 'cartao' }, h('h2', {}, 'Observações acrescentadas'), listaAd, txt, btnAd));
  carregarAd();

  if (ehDona()) {
    area.append(h('section', { class: 'cartao' }, h('h2', {}, 'Só a dona'),
      h('div', { style: 'display:flex;gap:8px' },
        h('button', { class: 'btn sec', style: 'flex:1', onclick: () => { S.editando = r; S.form = formDeRegistro(r); S.aba = 'novo'; desenhar(); window.scrollTo(0, 0); } }, 'Alterar'),
        h('button', { class: 'btn perigo', style: 'flex:1', onclick: async () => {
          const ok = await modal('Apagar este caixa?', h('p', {}, `Caixa de ${dataBR(r.data_caixa)} de ${brl(reaisParaCent(r.total_geral))}. Uma cópia fica guardada em "Alterações".`),
            [{ texto: 'Cancelar', valor: false }, { texto: 'Apagar', valor: true, classe: 'perigo' }]);
          if (!ok) return;
          const { error } = await sb.from('fechamentos').delete().eq('id', r.id);
          if (error) { toast(traduzErro(error)); return; }
          toast('Caixa apagado.'); S.aba = 'lista'; desenhar();
        } }, 'Apagar'))));
  }
}

// ---------- avisos no topo: recados da dona, caixa não contado, caixas novos ----------
const agoraHHMM = () => new Date().toTimeString().slice(0, 5);
async function carregarFaixa(faixa) {
  try {
    const hoje = hojeLocal();
    const [cfg, recados, deHoje] = await Promise.all([
      sb.from('config').select('*').eq('id', 1).maybeSingle(),
      sb.from('avisos').select('*').eq('ativo', true).order('criado_em', { ascending: false }).limit(5),
      sb.from('fechamentos').select('tipo,criado_por,criado_em').eq('data_caixa', hoje),
    ]);
    const itens = [];
    for (const a of recados.data || []) {
      itens.push(h('div', { class: 'aviso', style: 'border-left:4px solid var(--amarelo)' },
        h('b', {}, '📢 Recado da dona: '), a.texto,
        h('div', { style: 'font-size:12px;color:var(--suave)' }, dataHoraBR(a.criado_em))));
    }
    const c = cfg.data || { hora_abertura: '09:00', hora_fechamento: '18:00' };
    const tipos = new Set((deHoje.data || []).map(x => x.tipo || 'fechamento'));
    const agora = agoraHHMM();
    if (agora >= c.hora_abertura && !tipos.has('abertura'))
      itens.push(h('div', { class: 'erro' }, h('b', {}, '⚠ Caixa não contado: '), `a ABERTURA de hoje ainda não foi registrada (horário: ${c.hora_abertura}). Favor contar o caixa.`));
    if (agora >= c.hora_fechamento && !tipos.has('fechamento'))
      itens.push(h('div', { class: 'erro' }, h('b', {}, '⚠ Caixa não contado: '), `o FECHAMENTO de hoje ainda não foi registrado (horário: ${c.hora_fechamento}). Favor contar o caixa.`));
    if (ehDona()) {
      let visto = null; try { visto = localStorage.getItem('caixaVistoEm'); } catch {}
      let q = sb.from('fechamentos').select('tipo,turno,data_caixa,criado_por,criado_em,total_geral').neq('criado_por', S.eu.id).order('criado_em', { ascending: false }).limit(10);
      if (visto) q = q.gt('criado_em', visto);
      const { data: novos } = await q;
      if (novos?.length) {
        itens.push(h('div', { class: 'aviso', style: 'background:var(--verde-cl);border-color:#bcdcc8' },
          h('b', {}, `📥 ${novos.length} contagem(ns) nova(s):`),
          novos.map(n => h('div', { style: 'font-size:14px' },
            `${nomeDe(n.criado_por)} · ${n.tipo === 'abertura' ? 'Abertura' : 'Fechamento'} ${dataBR(n.data_caixa)}${n.turno ? ' ' + n.turno : ''} · ${horaBR(n.criado_em)} · ${brl(reaisParaCent(n.total_geral))}`)),
          h('button', { class: 'btn sec', style: 'margin-top:6px;min-height:36px', onclick: (e) => {
            try { localStorage.setItem('caixaVistoEm', novos[0].criado_em); } catch {}
            e.currentTarget.parentElement.remove();
          } }, 'Ok, já vi')));
      } else if (!visto) { try { localStorage.setItem('caixaVistoEm', new Date().toISOString()); } catch {} }
    }
    const botaoPush = await botaoNotificacoes();
    faixa.replaceChildren(...itens, botaoPush || '');
  } catch { /* sem internet: sem avisos */ }
}

// ---------- notificações no celular (Web Push) ----------
const URL_LEMBRETES = C.SUPABASE_URL + '/functions/v1/lembretes';
function b64urlParaBytes(b64) {
  const pad = '='.repeat((4 - b64.length % 4) % 4);
  const bin = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, ch => ch.charCodeAt(0));
}
async function botaoNotificacoes() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    const ios = /iPhone|iPad/.test(navigator.userAgent);
    return ios ? h('div', { style: 'font-size:12px;color:var(--suave);margin:4px 0 8px' },
      '🔔 Para receber notificações no iPhone, instale o app (Safari > Compartilhar > Adicionar à Tela de Início) e abra pelo ícone.') : null;
  }
  const reg = await navigator.serviceWorker.ready;
  const ja = await reg.pushManager.getSubscription();
  if (ja && Notification.permission === 'granted') return null;
  if (Notification.permission === 'denied')
    return h('div', { style: 'font-size:12px;color:var(--suave);margin:4px 0 8px' }, '🔔 Notificações bloqueadas neste aparelho. Libere nas configurações do navegador para receber lembretes.');
  return h('button', { class: 'btn sec', style: 'width:100%;margin:4px 0 10px', onclick: (e) => ativarNotificacoes(e.currentTarget) },
    '🔔 Ativar notificações neste aparelho');
}
async function ativarNotificacoes(btn) {
  btn.disabled = true; btn.textContent = 'Ativando…';
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Permissão negada');
    const r = await fetch(URL_LEMBRETES + '?publica=1', { headers: { apikey: C.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + C.SUPABASE_ANON_KEY } });
    const { publica } = await r.json();
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlParaBytes(publica) });
    const j = sub.toJSON();
    const { error } = await sb.from('push_inscricoes').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
    if (error) throw error;
    btn.replaceWith(h('div', { class: 'aviso', style: 'background:var(--verde-cl)' }, '🔔 Notificações ativadas neste aparelho.'));
  } catch (e) {
    toast('Não deu para ativar: ' + (e.message || e), 4500);
    btn.disabled = false; btn.textContent = '🔔 Ativar notificações neste aparelho';
  }
}
async function enviarPush(corpo) {
  const { data } = await sb.auth.getSession();
  const tk = data.session?.access_token; if (!tk) return;
  try {
    await fetch(URL_LEMBRETES, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: C.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + tk }, body: JSON.stringify(corpo) });
  } catch { /* o recado continua no app mesmo sem notificação */ }
}

// ---------- tela Avisos (só dona) ----------
async function telaAvisos(area) {
  barraTotais.classList.add('oculto');
  const txt = h('textarea', { 'aria-label': 'Recado para as funcionárias', placeholder: 'Ex.: Caixa da manhã não foi contado, favor contar o caixa.' });
  const lista = h('div', {}, 'Carregando…');
  const carregar = async () => {
    const { data, error } = await sb.from('avisos').select('*').eq('ativo', true).order('criado_em', { ascending: false });
    if (error) { lista.replaceChildren(h('div', { class: 'erro' }, traduzErro(error))); return; }
    lista.replaceChildren(...(data.length ? data.map(a => h('div', { class: 'adendo', style: 'display:flex;gap:8px;align-items:center' },
      h('div', { style: 'flex:1' }, h('small', {}, dataHoraBR(a.criado_em)), a.texto),
      h('button', { class: 'btn perigo', style: 'min-height:36px;padding:6px 10px', onclick: async () => {
        const { error } = await sb.from('avisos').update({ ativo: false }).eq('id', a.id);
        if (error) toast(traduzErro(error)); else { toast('Recado tirado.'); carregar(); }
      } }, 'Tirar'))) : [h('div', { style: 'color:var(--suave);font-size:14px' }, 'Nenhum recado no ar.')]));
  };
  const rapidos = ['Caixa não foi contado. Favor contar o caixa.', 'Favor contar a abertura do caixa.', 'Favor contar o fechamento do caixa.', 'Favor tirar a foto do suprimento assinado.'];
  const btnEnviar = h('button', { class: 'btn pri', style: 'margin-top:8px', onclick: async () => {
    const t = txt.value.trim(); if (!t) { toast('Escreva o recado.'); return; }
    btnEnviar.disabled = true;
    const { error } = await sb.from('avisos').insert({ texto: t });
    btnEnviar.disabled = false;
    if (error) { toast(traduzErro(error)); return; }
    enviarPush({ tipo: 'recado', texto: t });
    txt.value = ''; toast('Recado enviado!'); carregar();
  } }, 'Enviar recado');

  const { data: cfg } = await sb.from('config').select('*').eq('id', 1).maybeSingle();
  const hA = h('input', { type: 'time', id: 'hA', value: cfg?.hora_abertura || '09:00' });
  const hF = h('input', { type: 'time', id: 'hF', value: cfg?.hora_fechamento || '18:00' });
  area.append(
    h('section', { class: 'cartao' }, h('h2', {}, 'Mandar recado para as funcionárias'),
      h('div', { style: 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px' },
        rapidos.map(r => h('button', { type: 'button', class: 'btn sec', style: 'min-height:36px;padding:6px 10px;font-size:13px', onclick: () => { txt.value = r; txt.focus(); } }, r))),
      txt, btnEnviar,
      h('div', { style: 'font-size:12px;color:var(--suave);margin-top:6px' }, 'O recado aparece no topo do app delas e, se tiverem ativado, chega como notificação no celular.')),
    h('section', { class: 'cartao' }, h('h2', {}, 'Recados no ar'), lista),
    h('section', { class: 'cartao' }, h('h2', {}, 'Lembrete automático: caixa não contado'),
      h('p', { style: 'font-size:14px;margin-top:0' }, 'Se até estes horários a contagem do dia não for salva, o app mostra o aviso e manda notificação para as funcionárias e para você.'),
      h('div', { class: 'linha2' },
        h('div', {}, h('label', { class: 'campo', for: 'hA' }, 'Abertura até'), hA),
        h('div', {}, h('label', { class: 'campo', for: 'hF' }, 'Fechamento até'), hF)),
      h('button', { class: 'btn sec', style: 'margin-top:8px;width:100%', onclick: async () => {
        const { error } = await sb.from('config').update({ hora_abertura: hA.value, hora_fechamento: hF.value, atualizado_em: new Date().toISOString() }).eq('id', 1);
        toast(error ? traduzErro(error) : 'Horários salvos.');
      } }, 'Salvar horários')));
  carregar();
}

// ---------- conferência: fechamento tem que bater com abertura (+ suprimento) ----------
async function buscarAbertura(data, turno, pessoa) {
  let q = sb.from('fechamentos').select('*').eq('data_caixa', data).eq('tipo', 'abertura').eq('criado_por', pessoa).order('criado_em', { ascending: false }).limit(1);
  q = turno ? q.eq('turno', turno) : q.is('turno', null);
  const { data: rows, error } = await q;
  if (error) throw error;
  return rows?.[0] || null;
}
// valores em centavos
function conferir(aberturaCent, suprimentoCent, contadoCent) {
  const esperado = aberturaCent + suprimentoCent;
  const dif = contadoCent - esperado;
  return { esperado, dif, ok: dif === 0,
    texto: dif === 0 ? 'CONFERE ✔' : (dif > 0 ? `SOBRA de ${brl(dif)}` : `FALTA de ${brl(-dif)}`) };
}
function quadroConferencia(abCent, supCent, contCent) {
  const c = conferir(abCent, supCent, contCent);
  return h('div', { class: c.ok ? 'confere ok' : 'confere ruim' },
    h('table', { class: 'tabela' },
      h('tr', {}, h('td', {}, 'Abertura'), h('td'), h('td', {}, brl(abCent))),
      supCent ? h('tr', {}, h('td', {}, '+ Suprimento'), h('td'), h('td', {}, brl(supCent))) : null,
      h('tr', {}, h('td', {}, '= Esperado'), h('td'), h('td', {}, brl(c.esperado))),
      h('tr', {}, h('td', {}, 'Contado no fechamento'), h('td'), h('td', {}, brl(contCent)))),
    h('div', { class: 'resultado' }, c.texto));
}

// ---------- cupom para impressora térmica 80 mm (ex.: Bematech MP-4200) ----------
async function imprimirTurno(r, btn) {
  btn.disabled = true; const txtBtn = btn.textContent; btn.textContent = 'Preparando cupom…';
  try {
    let q = sb.from('fechamentos').select('*').eq('data_caixa', r.data_caixa).eq('criado_por', r.criado_por).order('criado_em');
    q = r.turno ? q.eq('turno', r.turno) : q.is('turno', null);
    const { data, error } = await q;
    if (error) throw error;
    const ultimo = (tipo) => [...data].reverse().find(x => (x.tipo || 'fechamento') === tipo) || null;
    const ab = ultimo('abertura'), fe = ultimo('fechamento');
    const ids = [ab, fe].filter(Boolean).map(x => x.id);
    const { data: ads } = ids.length ? await sb.from('adendos').select('*').in('fechamento_id', ids).order('criado_em') : { data: [] };

    const v = (x, c) => x ? String(x[c] || 0) : '-';
    const din = (x, campo) => x ? brl(reaisParaCent(x[campo])) : '-';
    const linha = (a, b, c) => h('tr', {}, h('td', {}, a), h('td', { class: 'n' }, b), h('td', { class: 'n' }, c));
    const tabela = (titulo, lista) => h('table', {},
      h('tr', { class: 'cab' }, h('td', {}, titulo), h('td', { class: 'n' }, 'Entr.'), h('td', { class: 'n' }, 'Saída')),
      lista.map(([c, , , curto]) => linha(curto, v(ab, c), v(fe, c))));
    const conf = (ab && fe) ? conferir(reaisParaCent(ab.total_geral), reaisParaCent(fe.valor_suprimento), reaisParaCent(fe.total_geral)) : null;
    const quem = (x, rot) => x ? h('div', {}, `${rot}: ${nomeDe(x.criado_por)} ${dataHoraBR(x.criado_em)}`) : h('div', {}, `${rot}: não registrada`);

    const cupom = h('div', { id: 'cupom' },
      h('div', { class: 'c' }, h('b', {}, C.NOME_LOJA.toUpperCase())),
      h('div', { class: 'c' }, 'CONFERÊNCIA DE CAIXA'),
      h('div', { class: 'c' }, `${dataBR(r.data_caixa)}${r.turno ? ' - ' + r.turno : ''}`),
      h('hr'), quem(ab, 'Entrada'), quem(fe, 'Saída'), h('hr'),
      tabela('MOEDAS', MOEDAS), tabela('NOTAS', NOTAS), h('hr'),
      h('table', {},
        h('tr', { class: 'cab' }, h('td', {}, 'TOTAIS'), h('td', { class: 'n' }, 'Entrada'), h('td', { class: 'n' }, 'Saída')),
        linha('Moedas', din(ab, 'total_moedas'), din(fe, 'total_moedas')),
        linha('Notas', din(ab, 'total_notas'), din(fe, 'total_notas')),
        h('tr', { class: 'tot' }, h('td', {}, 'TOTAL'), h('td', { class: 'n' }, din(ab, 'total_geral')), h('td', { class: 'n' }, din(fe, 'total_geral'))),
        linha('Suprimento', ab?.tem_suprimento ? brl(reaisParaCent(ab.valor_suprimento)) : '-', fe?.tem_suprimento ? brl(reaisParaCent(fe.valor_suprimento)) : '-')),
      conf ? [h('hr'), h('div', {}, `Esperado (abertura${fe.tem_suprimento ? ' + suprimento' : ''}): ${brl(conf.esperado)}`),
        h('div', {}, `Contado no fechamento: ${brl(reaisParaCent(fe.total_geral))}`),
        h('div', { class: 'c tot', style: 'font-size:14px;margin-top:2mm' }, conf.texto)] : null,
      [ab, fe].filter(x => x?.observacao).map(x => h('div', {}, h('hr'), h('b', {}, (x === ab ? 'Obs. entrada: ' : 'Obs. saída: ')), x.observacao)),
      (ads || []).length ? [h('hr'), h('b', {}, 'Observações acrescentadas:'),
        ads.map(a => h('div', {}, `${nomeDe(a.criado_por)} ${dataHoraBR(a.criado_em)}: ${a.texto}`))] : null,
      h('hr'),
      h('div', { class: 'ass' }, '______________________________'), h('div', { class: 'c' }, 'Assinatura'),
      h('div', { class: 'c', style: 'margin-top:6px;font-size:10px' }, `Impresso em ${dataHoraBR(new Date())} por ${S.eu.nome}`),
      h('div', { style: 'height:12mm' }));

    document.getElementById('cupom')?.remove();
    document.body.append(cupom);
    window.addEventListener('afterprint', () => cupom.remove(), { once: true });
    setTimeout(() => window.print(), 50);
  } catch (e) { toast(traduzErro(e)); }
  finally { btn.disabled = false; btn.textContent = txtBtn; }
}

// ---------- histórico (dona) ----------
async function telaHistorico(area) {
  barraTotais.classList.add('oculto');
  area.append(h('div', { class: 'carregando' }, 'Carregando…'));
  const { data, error } = await sb.from('historico').select('*').order('feito_em', { ascending: false }).limit(200);
  if (error) { area.replaceChildren(h('div', { class: 'erro' }, traduzErro(error))); return; }
  if (!data.length) { area.replaceChildren(h('div', { class: 'vazio' }, 'Nenhuma alteração feita até agora.')); return; }
  area.replaceChildren(h('section', { class: 'cartao' },
    h('h2', {}, 'Versões antigas guardadas'),
    data.map(x => {
      const v = x.versao_anterior || {};
      return h('div', { class: 'hist' },
        h('b', {}, x.acao === 'apagado' ? 'Apagado' : 'Alterado'), ` em ${dataHoraBR(x.feito_em)} por ${nomeDe(x.feito_por)}`,
        h('div', { style: 'color:var(--suave)' },
          `Caixa de ${v.data_caixa ? dataBR(v.data_caixa) : '?'} feito por ${nomeDe(v.criado_por)} · total antes: ${brl(reaisParaCent(v.total_geral))}` +
          (v.tem_suprimento ? ` · suprimento ${brl(reaisParaCent(v.valor_suprimento))}` : '')));
    })));
}

iniciar();
