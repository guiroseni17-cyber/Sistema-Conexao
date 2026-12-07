let produtosExistentes = [];
let catalogoPais = []; // [{ id, nome, variacoes: [...] }] — produtos pai com suas variações (só referência)
let contadorItensCompra = 0;

async function inicializarCompra() {
    await recarregarFornecedores();

    produtosExistentes = await api.produtos.listar('?busca=');
    catalogoPais = agruparPorPai(await api.modelos.listar());

    // Vindo do botão "Dar entrada" na tela de Produtos pai: já abre com a variação escolhida
    const params = new URLSearchParams(window.location.search);
    const variacaoUrl = params.get('modelo');
    if (variacaoUrl && catalogoPais.some(p => p.variacoes.some(v => String(v.id) === variacaoUrl))) {
        adicionarItemCompra('pai', variacaoUrl);
    } else {
        adicionarItemCompra('pai');
    }
    calcularResumoCompra();
}

async function recarregarFornecedores(selecionarId) {
    const fornecedores = await api.fornecedores.listar();
    const selectFornecedor = document.getElementById('fornecedor_id');
    selectFornecedor.innerHTML = '<option value="">Selecione um fornecedor...</option>';
    fornecedores.forEach(f => {
        const opt = document.createElement('option');
        opt.value = f.id;
        opt.textContent = f.nome;
        selectFornecedor.appendChild(opt);
    });
    if (selecionarId) selectFornecedor.value = selecionarId;
}

function abrirModalNovoFornecedor() {
    document.getElementById('form-novo-fornecedor').reset();
    document.getElementById('modal-novo-fornecedor').style.display = 'flex';
}
function fecharModalNovoFornecedor() {
    document.getElementById('modal-novo-fornecedor').style.display = 'none';
}

document.getElementById('form-novo-fornecedor').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        const resultado = await api.fornecedores.criar({
            nome: document.getElementById('nf-nome').value,
            telefone: document.getElementById('nf-telefone').value,
            cnpj_cpf: document.getElementById('nf-cnpj').value,
            email: document.getElementById('nf-email').value
        });
        await recarregarFornecedores(resultado.id);
        fecharModalNovoFornecedor();
    } catch (err) {
        alert('Erro ao cadastrar fornecedor: ' + err.message);
    }
});

function opcoesProdutos() {
    // iPhone não entra por reposição: cada aparelho precisa do seu IMEI
    return produtosExistentes.filter(p => p.categoria !== 'iphone').map(p =>
        `<option value="${p.id}" data-custo="${p.preco_custo}">${p.nome}${p.modelo ? ' - ' + p.modelo : ''} (estoque atual: ${p.quantidade})</option>`
    ).join('');
}

function opcoesPais() {
    return catalogoPais.map((p, i) =>
        `<option value="${i}">${esc(p.nome)} (${p.variacoes.length} variações)</option>`
    ).join('');
}

// Ao escolher o produto pai, lista só as variações dele (ex: 256GB · Laranja)
function trocarPai(id, variacaoIdParaSelecionar) {
    const pai = catalogoPais[document.getElementById(`item-pai-sel-${id}`).value];
    const selVar = document.getElementById(`item-var-sel-${id}`);
    if (!pai) {
        selVar.disabled = true;
        selVar.innerHTML = '<option value="">Escolha o produto pai primeiro</option>';
    } else {
        selVar.disabled = false;
        selVar.innerHTML = '<option value="">Selecione a variação...</option>' + pai.variacoes.map(v =>
            `<option value="${v.id}" data-venda="${v.preco_venda}">${esc(v.rotulo)}${v.estoque > 0 ? ` (estoque atual: ${v.estoque})` : ''}</option>`
        ).join('');
        if (variacaoIdParaSelecionar) selVar.value = variacaoIdParaSelecionar;
    }
    preencherVariacao(id);
}

function adicionarItemCompra(tipoInicial, variacaoId) {
    contadorItensCompra++;
    const id = contadorItensCompra;
    const container = document.getElementById('itens-compra-container');

    const bloco = document.createElement('div');
    bloco.className = 'panel';
    bloco.id = `compra-item-${id}`;
    bloco.style.cssText = 'margin-bottom:12px; border-style:dashed;';
    bloco.innerHTML = `
        <div class="panel-header">
            <select id="item-tipo-${id}" onchange="alternarTipoItemCompra(${id})" style="width:230px;">
                <option value="pai">Produto pai (catálogo)</option>
                <option value="existente">Reposição de produto existente</option>
                <option value="novo">Produto avulso (fora do catálogo)</option>
            </select>
            <button type="button" class="remove-item" onclick="removerItemCompra(${id})" title="Remover item">✕</button>
        </div>
        <div style="padding:16px 20px;">
            <div id="item-existente-${id}" style="display:none;">
                <div class="form-group full">
                    <label>Produto</label>
                    <select id="item-produto-${id}" onchange="preencherCustoAtual(${id})">
                        <option value="">Selecione...</option>
                        ${opcoesProdutos()}
                    </select>
                </div>
            </div>
            <div id="item-pai-${id}">
                <div class="form-grid">
                    <div class="form-group">
                        <label>Produto pai</label>
                        <select id="item-pai-sel-${id}" onchange="trocarPai(${id})">
                            <option value="">Selecione...</option>
                            ${opcoesPais()}
                        </select>
                    </div>
                    <div class="form-group">
                        <label>Variação</label>
                        <select id="item-var-sel-${id}" onchange="preencherVariacao(${id})" disabled>
                            <option value="">Escolha o produto pai primeiro</option>
                        </select>
                    </div>
                </div>
                <span class="text-muted" style="font-size:12px;">Nome, cor, capacidade e estado já vêm da variação escolhida. A variação só entra no estoque ao salvar esta compra, e o custo é obrigatório.</span>
            </div>
            <div id="item-novo-${id}" style="display:none;">
                <div class="form-grid">
                    <div class="form-group full">
                        <label>Nome do produto</label>
                        <input type="text" id="item-nome-${id}" placeholder="Ex: iPhone 13 128GB">
                    </div>
                    <div class="form-group">
                        <label>Categoria</label>
                        <select id="item-categoria-${id}">
                            <option value="iphone">iPhone</option>
                            <option value="acessorio">Acessórios</option>
                            <option value="blindagem">Blindagem</option>
                            <option value="seguro">Seguro</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label>Condição</label>
                        <select id="item-condicao-${id}">
                            <option value="novo">Novo</option>
                            <option value="seminovo_excelente">Seminovo - Excelente</option>
                            <option value="seminovo_bom">Seminovo - Bom</option>
                            <option value="seminovo_regular">Seminovo - Regular</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label>Marca</label>
                        <input type="text" id="item-marca-${id}">
                    </div>
                    <div class="form-group">
                        <label>Modelo</label>
                        <input type="text" id="item-modelo-${id}">
                    </div>
                </div>
            </div>
            <!-- Dados do aparelho: valem para produto do catálogo e para produto avulso -->
            <div id="item-aparelho-${id}" style="margin-top:10px;">
                <div class="form-grid form-grid-3">
                    <div class="form-group">
                        <label>IMEI 1 <span class="text-muted" style="font-weight:400;">(obrigatório em iPhone)</span></label>
                        <div class="imei-linha">
                            <input type="text" id="item-imei-${id}" placeholder="14892...">
                            <button type="button" class="btn btn-secondary btn-sm" title="Abre o site de consulta e copia o IMEI para colar" onclick="consultarImei(document.getElementById('item-imei-${id}').value, this)">Consultar</button>
                        </div>
                    </div>
                    <div class="form-group">
                        <label>IMEI 2</label>
                        <div class="imei-linha">
                            <input type="text" id="item-imei2-${id}" placeholder="12785...">
                            <button type="button" class="btn btn-secondary btn-sm" title="Abre o site de consulta e copia o IMEI para colar" onclick="consultarImei(document.getElementById('item-imei2-${id}').value, this)">Consultar</button>
                        </div>
                    </div>
                    <div class="form-group">
                        <label>Número de série</label>
                        <input type="text" id="item-serial-${id}" placeholder="XKFHE...">
                    </div>
                    <div class="form-group">
                        <label>Bateria (%)</label>
                        <input type="number" id="item-bateria-${id}" min="0" max="100" step="1" placeholder="%">
                    </div>
                </div>
                <div class="form-group">
                    <label>Observações / condição especial</label>
                    <textarea id="item-obs-${id}" rows="2" placeholder="Ex: tela com riscos, sem caixa..."></textarea>
                </div>
                <details style="margin-bottom:12px;">
                    <summary style="cursor:pointer; font-size:13px; color:#555;">Mais opções (preço de venda)</summary>
                    <div class="form-group" style="margin-top:10px; max-width:260px;">
                        <label>Preço de venda (R$)</label>
                        <input type="number" id="item-venda-${id}" step="0.01" value="0">
                    </div>
                </details>
            </div>
            <div class="form-grid" style="margin-top:4px;">
                <div class="form-group" style="margin-bottom:0;">
                    <label>Custo unitário (R$ pago)</label>
                    <input type="number" id="item-custo-${id}" step="0.01" value="0" onchange="calcularResumoCompra()">
                </div>
                <div class="form-group" style="margin-bottom:0;">
                    <label>Quantidade (com IMEI/série é sempre 1)</label>
                    <input type="number" id="item-qtd-${id}" value="1" min="1" onchange="calcularResumoCompra()">
                </div>
            </div>
        </div>
    `;
    container.appendChild(bloco);

    document.getElementById(`item-tipo-${id}`).value = tipoInicial || 'pai';
    alternarTipoItemCompra(id);
    if (tipoInicial === 'pai' && variacaoId) {
        // Vindo da tela de Produtos pai: já seleciona o pai e a variação
        const indice = catalogoPais.findIndex(p => p.variacoes.some(v => String(v.id) === String(variacaoId)));
        if (indice >= 0) {
            document.getElementById(`item-pai-sel-${id}`).value = indice;
            trocarPai(id, variacaoId);
        }
    }
}

function preencherVariacao(id) {
    const sel = document.getElementById(`item-var-sel-${id}`);
    const venda = sel.selectedOptions[0]?.dataset.venda || 0;
    document.getElementById(`item-venda-${id}`).value = venda;
    document.getElementById(`item-custo-${id}`).value = 0;
    calcularResumoCompra();
}

function alternarTipoItemCompra(id) {
    const tipo = document.getElementById(`item-tipo-${id}`).value;
    document.getElementById(`item-existente-${id}`).style.display = tipo === 'existente' ? 'block' : 'none';
    document.getElementById(`item-pai-${id}`).style.display = tipo === 'pai' ? 'block' : 'none';
    document.getElementById(`item-novo-${id}`).style.display = tipo === 'novo' ? 'block' : 'none';
    // Reposição de produto que já existe só precisa de quantidade e custo
    document.getElementById(`item-aparelho-${id}`).style.display = tipo === 'existente' ? 'none' : 'block';
}

function preencherCustoAtual(id) {
    const select = document.getElementById(`item-produto-${id}`);
    const custo = select.selectedOptions[0]?.dataset.custo || 0;
    document.getElementById(`item-custo-${id}`).value = custo;
    calcularResumoCompra();
}

function removerItemCompra(id) {
    const bloco = document.getElementById(`compra-item-${id}`);
    if (bloco) bloco.remove();
    calcularResumoCompra();
}

function coletarItensCompra() {
    const blocos = document.querySelectorAll('[id^="compra-item-"]');
    const itens = [];
    blocos.forEach(bloco => {
        const id = bloco.id.split('-').pop();
        const tipo = document.getElementById(`item-tipo-${id}`).value;
        let quantidade = Number(document.getElementById(`item-qtd-${id}`).value);
        const preco_custo_unitario = Number(document.getElementById(`item-custo-${id}`).value);
        const valor = campo => document.getElementById(`${campo}-${id}`).value.trim();

        // Dados do aparelho (catálogo e avulso)
        const aparelho = () => {
            const dados = {
                imei: valor('item-imei') || null,
                imei2: valor('item-imei2') || null,
                numero_serie: valor('item-serial') || null,
                bateria: valor('item-bateria') === '' ? null : Number(valor('item-bateria')),
                observacoes: valor('item-obs') || null,
                preco_venda: Number(document.getElementById(`item-venda-${id}`).value || 0)
            };
            // Aparelho com IMEI ou número de série é sempre uma unidade
            if (dados.imei || dados.imei2 || dados.numero_serie) quantidade = 1;
            return dados;
        };

        if (tipo === 'pai') {
            const variacaoId = document.getElementById(`item-var-sel-${id}`).value;
            if (variacaoId) {
                const dados = aparelho();
                const pai = catalogoPais[document.getElementById(`item-pai-sel-${id}`).value];
                const variacao = pai && pai.variacoes.find(v => String(v.id) === String(variacaoId));
                itens.push({
                    modelo_base_id: Number(variacaoId), ...dados, quantidade, preco_custo_unitario,
                    nome_exibicao: variacao ? variacao.nome : '',
                    precisa_imei: !variacao || variacao.categoria === 'iphone'
                });
            }
        } else if (tipo === 'existente') {
            const produtoId = document.getElementById(`item-produto-${id}`).value;
            if (produtoId) {
                itens.push({ produto_id: Number(produtoId), quantidade, preco_custo_unitario });
            }
        } else {
            const nome = document.getElementById(`item-nome-${id}`).value;
            if (nome) {
                const dados = aparelho();
                itens.push({
                    produto_id: null,
                    nome,
                    categoria: document.getElementById(`item-categoria-${id}`).value,
                    condicao: document.getElementById(`item-condicao-${id}`).value,
                    marca: document.getElementById(`item-marca-${id}`).value,
                    modelo: document.getElementById(`item-modelo-${id}`).value,
                    ...dados,
                    quantidade, preco_custo_unitario,
                    nome_exibicao: nome,
                    precisa_imei: document.getElementById(`item-categoria-${id}`).value === 'iphone'
                });
            }
        }
    });
    return itens;
}

function calcularResumoCompra() {
    const itens = coletarItensCompra();
    const total = itens.reduce((soma, i) => soma + (i.quantidade * i.preco_custo_unitario), 0);
    const pago = Number(document.getElementById('valor_pago').value || 0);

    document.getElementById('resumo-total').textContent = formatarMoeda(total);
    document.getElementById('resumo-pago').textContent = formatarMoeda(pago);
    document.getElementById('resumo-aberto').textContent = formatarMoeda(Math.max(0, total - pago));
}

document.getElementById('form-compra').addEventListener('submit', async (e) => {
    e.preventDefault();

    const itens = coletarItensCompra();
    if (itens.length === 0) {
        alert('Adicione ao menos um item recebido.');
        return;
    }

    const semCusto = itens.find(i => i.modelo_base_id && !(i.preco_custo_unitario > 0));
    if (semCusto) {
        alert('Informe o custo unitário de todas as variações do produto pai. Sem custo, elas não entram no estoque.');
        return;
    }

    const semImei = itens.find(i => i.precisa_imei && !i.imei);
    if (semImei) {
        alert(`Informe o IMEI 1 de ${semImei.nome_exibicao || 'todo iPhone'}. Nenhum iPhone entra no estoque sem IMEI.`);
        return;
    }
    if (!document.getElementById('fornecedor_id').value) {
        alert('Escolha o fornecedor da compra.');
        document.getElementById('fornecedor_id').focus();
        return;
    }
    const bateriaInvalida = itens.find(i => i.bateria !== undefined && i.bateria !== null && (isNaN(i.bateria) || i.bateria < 0 || i.bateria > 100));
    if (bateriaInvalida) {
        alert('A bateria deve ser um valor entre 0 e 100%.');
        return;
    }

    const payload = {
        fornecedor_id: Number(document.getElementById('fornecedor_id').value),
        valor_pago: Number(document.getElementById('valor_pago').value || 0),
        observacoes: document.getElementById('observacoes').value,
        itens
    };

    try {
        const resultado = await api.compras.criar(payload);
        alert(resultado.mensagem);
        window.location.href = 'compras.html';
    } catch (err) {
        alert('Erro ao registrar compra: ' + err.message);
    }
});

inicializarCompra();
