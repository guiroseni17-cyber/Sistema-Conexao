/**
 * Checkbox "Cliente" ao lado da escolha de fornecedor (Entrada manual e Nova compra).
 * Marcado: some o select de fornecedores e aparece a busca dos CLIENTES já cadastrados.
 * Ao escolher um cliente, ele é registrado como fornecedor (ou reaproveita o cadastro que já existe)
 * e passa a ser o fornecedor selecionado do formulário.
 *
 * ligarFornecedorCliente({
 *     select,            // <select> do fornecedor (continua sendo a fonte do valor enviado ao salvar)
 *     ocultar,           // elemento que some quando "Cliente" está marcado (padrão: o próprio select)
 *     recarregar         // async (idParaSelecionar) => recarrega as opções do select e seleciona o id
 * })  ->  { resetar() }
 */
(function () {
    const SVG_PESSOA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/></svg>';

    function injetarEstilos() {
        if (document.getElementById('fc-estilos')) return;
        const estilo = document.createElement('style');
        estilo.id = 'fc-estilos';
        estilo.textContent = `
        .fc { margin-top: 8px; }
        .fc-check { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; font-weight: 600; user-select: none; }
        .fc-check input { width: 16px; height: 16px; margin: 0; cursor: pointer; }
        .fc-dica { font-weight: 400; color: #6b7080; font-size: 12px; }
        .fc-box { margin-top: 10px; }
        .fc-box .vb-lista { max-height: 210px; }
        .fc-status { font-size: 12px; margin-top: 8px; min-height: 16px; color: #6b7080; }
        .fc-status.fc-ok { color: var(--success, #1C985A); font-weight: 600; }
        .fc-status.fc-erro { color: var(--destructive, #DF202E); }
        `;
        document.head.appendChild(estilo);
    }

    function ligarFornecedorCliente(opcoes) {
        injetarEstilos();
        const { select, recarregar } = opcoes;
        const ocultar = opcoes.ocultar || select;

        const bloco = document.createElement('div');
        bloco.className = 'fc';
        bloco.innerHTML = `
            <label class="fc-check"><input type="checkbox"> Cliente <span class="fc-dica">(escolher entre os clientes cadastrados)</span></label>
            <div class="fc-box" style="display:none;">
                <div class="fc-busca"></div>
                <div class="fc-status"></div>
            </div>`;
        ocultar.insertAdjacentElement('afterend', bloco);

        const caixa = bloco.querySelector('input[type="checkbox"]');
        const area = bloco.querySelector('.fc-box');
        const status = bloco.querySelector('.fc-status');
        const campos = criarBuscaVariacaoHTML(bloco.querySelector('.fc-busca'), 'Busque o cliente pelo nome, telefone ou CPF...');

        let clientes = null;          // carregados na primeira vez que o checkbox é marcado
        let fornecedorAnterior = '';  // fornecedor que estava escolhido antes de marcar "Cliente"
        const eraObrigatorio = select.required;

        const busca = ligarBuscaVariacao({
            ...campos,
            itens: () => clientes || [],
            icone: SVG_PESSOA,
            textoVazio: 'Nenhum cliente cadastrado ainda.',
            textoNaoEncontrado: 'Nenhum cliente encontrado com esse nome, telefone ou CPF.',
            onSelect: registrarComoFornecedor
        });

        function avisar(texto, tipo) {
            status.textContent = texto || '';
            status.className = 'fc-status' + (tipo ? ` fc-${tipo}` : '');
        }

        async function carregarClientes() {
            if (clientes) return;
            avisar('Carregando clientes...');
            try {
                const lista = await api.clientes.listar();
                clientes = lista.map(c => {
                    const fone = c.celular || c.telefone || '';
                    const documento = c.cpf_cnpj || '';
                    return {
                        id: c.id,
                        nome: c.nome + (fone ? ` · ${fone}` : ''),
                        nomeCliente: c.nome,
                        // texto extra só para a busca (com e sem pontuação)
                        rotulo: [documento, documento.replace(/\D/g, ''), fone.replace(/\D/g, '')].filter(Boolean).join(' ')
                    };
                });
                avisar('');
            } catch (err) {
                clientes = null;
                avisar('Não foi possível carregar os clientes: ' + err.message, 'erro');
            }
            busca.renderizar();
        }

        async function registrarComoFornecedor(c) {
            avisar('Registrando como fornecedor...');
            try {
                const r = await api.fornecedores.deCliente(c.id);
                await recarregar(r.id);
                select.dispatchEvent(new Event('change', { bubbles: true }));
                avisar(r.ja_existia
                    ? `✓ ${c.nomeCliente} já era fornecedor e foi selecionado.`
                    : `✓ ${c.nomeCliente} foi registrado como fornecedor e selecionado.`, 'ok');
            } catch (err) {
                busca.selecionar(null);
                avisar('Erro ao registrar como fornecedor: ' + err.message, 'erro');
            }
        }

        caixa.addEventListener('change', async () => {
            if (caixa.checked) {
                fornecedorAnterior = select.value;
                select.value = '';
                select.required = false; // a escolha agora vem da busca de clientes
                ocultar.style.display = 'none';
                area.style.display = '';
                avisar('');
                busca.limpar();
                await carregarClientes();
                busca.focar();
            } else {
                select.required = eraObrigatorio;
                ocultar.style.display = '';
                area.style.display = 'none';
                // Se nenhum cliente foi escolhido, volta ao fornecedor que estava selecionado antes
                if (!select.value) select.value = fornecedorAnterior;
            }
        });

        return {
            // Volta ao estado normal (usado ao abrir o formulário de novo)
            resetar() {
                caixa.checked = false;
                select.required = eraObrigatorio;
                ocultar.style.display = '';
                area.style.display = 'none';
                avisar('');
                busca.limpar();
            }
        };
    }

    window.ligarFornecedorCliente = ligarFornecedorCliente;
})();
