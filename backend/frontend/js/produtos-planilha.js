/**
 * Estoque: exportar planilha, baixar modelo e importar planilha (entrada de vários aparelhos de uma vez).
 * Usa a biblioteca SheetJS (XLSX), carregada pela internet em produtos.html.
 */

const COLUNAS_MODELO = [
    'Produto *', 'IMEI 1', 'IMEI 2', 'Nº de série', 'Bateria (%)', 'Custo (R$)', 'Fornecedor', 'Observações',
    'Condição', 'Garantia', 'Preço venda varejo (R$)', 'Preço venda atacado (R$)', 'Quantidade'
];

// Cabeçalho da planilha (sem acento/pontuação) -> campo que o servidor espera
const CABECALHOS = {
    'produto': 'produto', 'aparelho': 'produto', 'variacao': 'produto', 'nome': 'produto',
    'imei 1': 'imei', 'imei1': 'imei', 'imei': 'imei',
    'imei 2': 'imei2', 'imei2': 'imei2',
    'n de serie': 'numero_serie', 'numero de serie': 'numero_serie', 'serie': 'numero_serie', 'serial': 'numero_serie',
    'bateria': 'bateria',
    'custo': 'custo', 'custo r': 'custo', 'valor que entrou': 'custo', 'preco de compra': 'custo',
    'fornecedor': 'fornecedor',
    'observacoes': 'observacoes', 'observacao': 'observacoes', 'obs': 'observacoes',
    'condicao': 'condicao',
    'garantia': 'garantia',
    'preco venda varejo r': 'preco_venda', 'preco venda varejo': 'preco_venda', 'preco de venda': 'preco_venda', 'preco venda': 'preco_venda',
    'preco venda atacado r': 'preco_venda_atacado', 'preco venda atacado': 'preco_venda_atacado',
    'quantidade': 'quantidade', 'qtd': 'quantidade', 'qtde': 'quantidade'
};

const normCab = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function precisaSheetJS() {
    if (typeof XLSX !== 'undefined') return false;
    alert('Não foi possível carregar o gerador de planilhas (ele precisa de internet). Verifique a conexão e recarregue a página.');
    return true;
}

function dataArquivo() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const rotuloCondicao = {
    novo: 'Novo', seminovo_excelente: 'Seminovo excelente', seminovo_bom: 'Seminovo bom', seminovo_regular: 'Seminovo regular'
};

// ---------- Exportar o que está na tela ----------
function exportarPlanilha() {
    if (precisaSheetJS()) return;
    const lista = window.__listaProdutos || [];
    if (!lista.length) { alert('Não há produtos na tela para exportar. Ajuste os filtros e tente de novo.'); return; }
    const admin = getUsuarioLogado()?.papel === 'admin';

    const cab = ['Produto', 'Categoria', 'Condição', 'IMEI 1', 'IMEI 2', 'Nº de série', 'Bateria (%)']
        .concat(admin ? ['Custo (R$)'] : [])
        .concat(['Fornecedor / Origem', 'Garantia', 'Quantidade', 'Preço venda varejo (R$)', 'Preço venda atacado (R$)', 'Observações', 'Cadastrado em']);

    const linhas = lista.map(p => [
        p.nome || '',
        rotulosCategoria[p.categoria] || p.categoria || '',
        rotuloCondicao[p.condicao] || p.condicao || '',
        p.imei ? String(p.imei) : '',
        p.imei2 ? String(p.imei2) : '',
        p.numero_serie || '',
        p.bateria === null || p.bateria === undefined ? '' : Number(p.bateria),
        ...(admin ? [Number(p.preco_custo || 0)] : []),
        p.origem === 'troca' ? ('Troca' + (p.troca_cliente_nome ? ' de ' + p.troca_cliente_nome : '')) : (p.fornecedor_nome || 'Compra'),
        p.garantia || '',
        Number(p.quantidade || 0),
        Number(p.preco_venda || 0),
        p.preco_venda_atacado === null || p.preco_venda_atacado === undefined ? '' : Number(p.preco_venda_atacado),
        p.observacoes || '',
        p.criado_em ? formatarData(p.criado_em) : ''
    ]);

    const ws = XLSX.utils.aoa_to_sheet([cab, ...linhas]);
    ws['!cols'] = cab.map((c, i) => ({ wch: i === 0 ? 38 : (c === 'Observações' ? 34 : 17) }));
    ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: linhas.length, c: cab.length - 1 } }) };
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Estoque');
    XLSX.writeFile(wb, `estoque-${dataArquivo()}.xlsx`);
    registrarEvento('estoque.exportar', { linhas: linhas.length });
}

// ---------- Modelo para preencher ----------
async function baixarModeloPlanilha(botao) {
    if (precisaSheetJS()) return;
    const textoOriginal = botao ? botao.textContent : '';
    if (botao) { botao.disabled = true; botao.textContent = 'Gerando modelo...'; }
    try {
        const [variacoes, fornecedores] = await Promise.all([
            api.modelos.listar().catch(() => []),
            api.fornecedores.listar().catch(() => [])
        ]);

        const entrada = XLSX.utils.aoa_to_sheet([COLUNAS_MODELO]);
        entrada['!cols'] = COLUNAS_MODELO.map((c, i) => ({ wch: i === 0 ? 40 : (c === 'Observações' ? 30 : 18) }));

        const instrucoes = XLSX.utils.aoa_to_sheet([
            ['Como preencher a planilha de entrada'],
            [''],
            ['1. Preencha uma linha por aparelho, na aba "Entrada". Não apague nem mude a ordem do cabeçalho.'],
            ['2. Produto (obrigatório): copie o nome completo da aba "Produtos (catálogo)". É ele que liga o aparelho ao produto pai.'],
            ['3. iPhone precisa de IMEI 1. Cada linha é um aparelho (quantidade 1). IMEI 2 e Nº de série são opcionais.'],
            ['4. IMEI: formate a coluna como TEXTO antes de colar, senão o Excel vira 3,58E+14 e a linha é recusada.'],
            ['5. Custo (R$): quanto você pagou. Aceita 2500 ou 2.500,50. Bateria: só o número, de 0 a 100.'],
            ['6. Fornecedor: escreva igual ao cadastro (veja a aba "Fornecedores") ou deixe em branco.'],
            ['7. Condição (opcional): Novo, Seminovo excelente, Seminovo bom ou Seminovo regular. Em branco usa a do produto pai.'],
            ['8. Preço de venda (opcional): em branco usa o preço do produto pai.'],
            ['9. Quantidade: só para acessórios, blindagens e seguros sem IMEI (ex.: 10 capas). Em branco = 1.'],
            ['10. No sistema: Estoque > Importar planilha. Você vê o resultado de cada linha antes de confirmar; linhas com erro não entram.'],
            ['Limite: 500 linhas por importação.']
        ]);
        instrucoes['!cols'] = [{ wch: 130 }];

        const catalogo = XLSX.utils.aoa_to_sheet([
            ['Produto pai', 'Produto (copie este nome)', 'Categoria', 'Condição', 'Preço sugerido (R$)'],
            ...variacoes.map(v => [
                v.pai_nome || v.modelo || '', v.nome || '', rotulosCategoria[v.categoria] || v.categoria || '',
                rotuloCondicao[v.condicao] || v.condicao || '', Number(v.preco_venda || 0)
            ])
        ]);
        catalogo['!cols'] = [{ wch: 28 }, { wch: 46 }, { wch: 14 }, { wch: 20 }, { wch: 18 }];

        const forn = XLSX.utils.aoa_to_sheet([['Fornecedor'], ...fornecedores.map(f => [f.nome])]);
        forn['!cols'] = [{ wch: 40 }];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, entrada, 'Entrada');
        XLSX.utils.book_append_sheet(wb, instrucoes, 'Como preencher');
        XLSX.utils.book_append_sheet(wb, catalogo, 'Produtos (catálogo)');
        XLSX.utils.book_append_sheet(wb, forn, 'Fornecedores');
        XLSX.writeFile(wb, 'modelo-entrada-estoque.xlsx');
    } catch (err) {
        alert('Erro ao gerar o modelo: ' + err.message);
    } finally {
        if (botao) { botao.disabled = false; botao.textContent = textoOriginal; }
    }
}

// ---------- Importar ----------
let linhasImportacao = [];   // linhas lidas da planilha, prontas para enviar
const elPlan = (id) => document.getElementById(id);

function abrirModalPlanilha() {
    linhasImportacao = [];
    elPlan('plan-arquivo').value = '';
    elPlan('plan-resumo').innerHTML = '';
    elPlan('plan-resultado').innerHTML = '';
    elPlan('plan-confirmar').style.display = 'none';
    elPlan('modal-planilha').style.display = 'flex';
}
function fecharModalPlanilha() { elPlan('modal-planilha').style.display = 'none'; }

// Lê a planilha e devolve [{ linha, produto, imei, ... }] ignorando linhas totalmente vazias
async function lerArquivoPlanilha(arquivo) {
    const dados = await arquivo.arrayBuffer();
    const wb = XLSX.read(dados, { type: 'array' });
    const nomeAba = wb.SheetNames.find(n => normCab(n) === 'entrada') || wb.SheetNames[0];
    const matriz = XLSX.utils.sheet_to_json(wb.Sheets[nomeAba], { header: 1, raw: true, defval: '' });
    if (!matriz.length) throw new Error('A planilha está vazia.');

    const campos = matriz[0].map(c => CABECALHOS[normCab(c)] || null);
    if (!campos.includes('produto')) throw new Error('Não achei a coluna "Produto" no cabeçalho. Use o modelo baixado em "Baixar modelo".');

    const linhas = [];
    matriz.slice(1).forEach((cels, i) => {
        const obj = { linha: i + 2 };
        let algum = false;
        campos.forEach((campo, c) => {
            if (!campo) return;
            let v = cels[c];
            if (typeof v === 'number' && (campo === 'imei' || campo === 'imei2')) v = String(v);
            if (v !== '' && v !== undefined && v !== null) algum = true;
            obj[campo] = v;
        });
        if (algum) linhas.push(obj);
    });
    return linhas;
}

function desenharResultadoPlanilha(resultados, importado) {
    const linhas = resultados.map(r => `
        <tr style="${r.ok ? '' : 'background:rgba(223,32,46,.06);'}">
            <td>${r.linha}</td>
            <td>${esc(r.nome || '-')}</td>
            <td>${r.imei ? esc(r.imei) : '<span class="text-muted">-</span>'}</td>
            <td class="text-right">${r.ok && r.custo !== null ? formatarMoeda(r.custo) : '-'}</td>
            <td>${r.ok
                ? `<span class="badge badge-green">${importado ? 'Importada' : 'Pronta'}${r.quantidade > 1 ? ' (' + r.quantidade + ' un.)' : ''}</span>`
                : `<span class="badge badge-red">Erro</span> <span style="font-size:12px;">${esc(r.erro)}</span>`}</td>
        </tr>`).join('');
    elPlan('plan-resultado').innerHTML = `
        <div class="tabela-rolagem" style="max-height:46vh; overflow:auto; border:1px solid var(--border); border-radius:8px;">
            <table>
                <thead><tr><th>Linha</th><th>Produto</th><th>IMEI 1</th><th class="text-right">Custo</th><th>Resultado</th></tr></thead>
                <tbody>${linhas}</tbody>
            </table>
        </div>`;
}

async function aoEscolherPlanilha(input) {
    const arquivo = input.files && input.files[0];
    if (!arquivo) return;
    if (precisaSheetJS()) return;
    const resumo = elPlan('plan-resumo');
    elPlan('plan-resultado').innerHTML = '';
    elPlan('plan-confirmar').style.display = 'none';
    resumo.innerHTML = '<span class="text-muted">Lendo a planilha e conferindo as linhas...</span>';
    try {
        linhasImportacao = await lerArquivoPlanilha(arquivo);
        if (!linhasImportacao.length) throw new Error('Nenhuma linha preenchida encontrada na planilha.');
        const r = await api.produtos.importar(linhasImportacao, true);
        const erros = r.total - r.validas;
        resumo.innerHTML = `<strong>${r.total}</strong> linha(s) lida(s): <strong style="color:#14804B;">${r.validas} pronta(s)</strong>` +
            (erros ? ` · <strong style="color:#DF202E;">${erros} com erro</strong> (essas não serão importadas)` : '') + '.';
        desenharResultadoPlanilha(r.resultados, false);
        const botao = elPlan('plan-confirmar');
        botao.textContent = `Importar ${r.validas} aparelho(s)`;
        botao.disabled = r.validas === 0;
        botao.style.display = '';
    } catch (err) {
        linhasImportacao = [];
        resumo.innerHTML = `<span style="color:#DF202E;">${esc(err.message)}</span>`;
    }
}

async function confirmarImportacao() {
    const botao = elPlan('plan-confirmar');
    if (!linhasImportacao.length) return;
    botao.disabled = true;
    botao.textContent = 'Importando...';
    try {
        const r = await api.produtos.importar(linhasImportacao, false);
        elPlan('plan-resumo').innerHTML = `<strong style="color:#14804B;">${esc(r.mensagem)}</strong>`;
        desenharResultadoPlanilha(r.resultados, true);
        botao.style.display = 'none';
        linhasImportacao = [];
        carregarProdutos();
    } catch (err) {
        alert('Erro ao importar: ' + err.message);
        botao.disabled = false;
        botao.textContent = 'Tentar de novo';
    }
}
