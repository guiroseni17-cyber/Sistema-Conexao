/**
 * Busca de variações do catálogo (produto pai → variação), igual ao seletor das telas de
 * Compra, Upgrade e Entrada manual: o usuário digita (ex: "15 pro max 256 natural"), a lista
 * filtra enquanto digita, mostrando o NOME COMPLETO de cada variação, e basta clicar numa linha.
 *
 * Uso:
 *   const busca = ligarBuscaVariacao({
 *       input, contagem, lista,            // elementos já existentes na página
 *       itens: () => [...variações],       // cada item: { id, nome, rotulo, pai_nome, marca, estoque }
 *       onSelect: (variacao) => { ... },   // chamado ao clicar (ou Enter) numa linha
 *       mostrarEstoque: true               // opcional: mostra "estoque: N" ao lado do nome
 *   });
 *   busca.renderizar();  busca.selecionar(id);  busca.limpar();  busca.focar();
 *
 * Para criar os elementos (input + contagem + lista) de uma vez: criarBuscaVariacaoHTML().
 */
(function () {
    const ATRASO_DIGITACAO_MS = 150;
    const LIMITE_LINHAS = 300;

    // Estilos injetados uma única vez (as telas têm CSS próprio, então o componente é autossuficiente)
    function injetarEstilos() {
        if (document.getElementById('vb-estilos')) return;
        const css = `
        .vb-campo { position: relative; }
        .vb-campo .vb-lupa { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); width: 15px; height: 15px; color: #8a8f9c; pointer-events: none; }
        .vb-campo input.vb-input { width: 100%; box-sizing: border-box; padding: 11px 12px 11px 36px; border: 1px solid #d6d9e0; border-radius: 10px; font-size: 14px; background: #fff; }
        .vb-campo input.vb-input:focus { outline: none; border-color: var(--success, #1C985A); box-shadow: 0 0 0 3px rgba(28,152,90,.12); }
        .vb-contagem { font-size: 12px; color: #6b7080; margin: 10px 2px 6px; min-height: 16px; }
        .vb-contagem.vb-carregando span { display: inline-block; width: 70px; height: 10px; border-radius: 6px; background: #e9ebf0; vertical-align: middle; }
        .vb-lista { max-height: 270px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding: 2px 4px 2px 0; }
        .vb-item { display: flex; align-items: center; gap: 12px; background: #fff; border: 1px solid #e3e5eb; border-radius: 10px; padding: 10px 14px; cursor: pointer; font-size: 13px; color: #2a2f3a; box-shadow: 0 1px 2px rgba(18,23,43,.04); transition: border-color .12s, background .12s; }
        .vb-item:hover, .vb-item.vb-ativo { border-color: var(--success, #1C985A); background: #F4FBF7; }
        .vb-item.vb-sel { background: #E9F8EF; border-color: #bfe6cf; }
        .vb-thumb { flex: 0 0 34px; width: 34px; height: 34px; border: 1px solid #dcdfe6; border-radius: 6px; display: flex; align-items: center; justify-content: center; color: #aab0bd; background: #fafbfc; }
        .vb-thumb svg { width: 18px; height: 18px; }
        .vb-nome { flex: 1; min-width: 0; }
        .vb-estoque { color: #8a8f9c; font-size: 11px; white-space: nowrap; }
        .vb-icone { flex: 0 0 auto; width: 18px; height: 18px; color: #6b7080; }
        .vb-item.vb-sel .vb-icone { color: var(--success, #1C985A); }
        .vb-aviso { font-size: 12px; color: #8a8f9c; text-align: center; padding: 8px 0 2px; }
        .vb-vazio { text-align: center; color: #6b7080; font-size: 13px; padding: 26px 10px; background: #fff; border: 1px dashed #d6d9e0; border-radius: 10px; }
        .vb-carregando-lista { height: 130px; display: flex; align-items: center; justify-content: center; background: #fff; border: 1px solid #eef0f4; border-radius: 10px; }
        .vb-spinner { width: 22px; height: 22px; border: 2px solid #d6d9e0; border-top-color: #4a5060; border-radius: 50%; animation: vb-gira .7s linear infinite; }
        @keyframes vb-gira { to { transform: rotate(360deg); } }
        `;
        const estilo = document.createElement('style');
        estilo.id = 'vb-estilos';
        estilo.textContent = css;
        document.head.appendChild(estilo);
    }

    const SVG_LUPA = '<svg class="vb-lupa" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
    const SVG_FOTO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M3 17l5-4 4 3 3-2 6 4"/></svg>';
    const SVG_MAIS = '<svg class="vb-icone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>';
    const SVG_OK = '<svg class="vb-icone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.8"/></svg>';

    // minúsculas e sem acento: "Titânio" casa com "titanio"
    function normalizar(texto) {
        return String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    }

    // Todas as palavras digitadas precisam aparecer no nome (ex: "15 pro max 256 natural")
    function combina(variacao, palavras) {
        if (!palavras.length) return true;
        const texto = normalizar([variacao.nome, variacao.pai_nome, variacao.marca, variacao.rotulo].filter(Boolean).join(' '));
        return palavras.every(p => texto.includes(p));
    }

    function ligarBuscaVariacao(opcoes) {
        injetarEstilos();
        const { input, contagem, lista, onSelect } = opcoes;
        const obterItens = typeof opcoes.itens === 'function' ? opcoes.itens : () => opcoes.itens || [];
        let selecionadoId = null;
        let indiceAtivo = -1;
        let temporizador = null;
        let filtrados = [];

        input.classList.add('vb-input');
        input.setAttribute('autocomplete', 'off');
        contagem.classList.add('vb-contagem');
        lista.classList.add('vb-lista');
        lista.setAttribute('role', 'listbox');

        function textoContagem(n) {
            return `${n} resultado${n === 1 ? '' : 's'}`;
        }

        function renderizar() {
            const palavras = normalizar(input.value).split(/\s+/).filter(Boolean);
            filtrados = obterItens().filter(v => combina(v, palavras));
            indiceAtivo = -1;

            contagem.classList.remove('vb-carregando');
            contagem.textContent = textoContagem(filtrados.length);
            lista.innerHTML = '';

            if (!filtrados.length) {
                const vazio = document.createElement('div');
                vazio.className = 'vb-vazio';
                vazio.textContent = palavras.length
                    ? (opcoes.textoNaoEncontrado || 'Nenhuma variação encontrada. Tente menos palavras (ex: "15 pro 256").')
                    : (opcoes.textoVazio || 'Nenhuma variação cadastrada nos produtos pai.');
                lista.appendChild(vazio);
                return;
            }

            filtrados.slice(0, LIMITE_LINHAS).forEach((v, i) => {
                const linha = document.createElement('div');
                linha.className = 'vb-item' + (String(v.id) === String(selecionadoId) ? ' vb-sel' : '');
                linha.dataset.indice = i;
                linha.setAttribute('role', 'option');

                const thumb = document.createElement('span');
                thumb.className = 'vb-thumb';
                thumb.innerHTML = opcoes.icone || SVG_FOTO;

                const nome = document.createElement('span');
                nome.className = 'vb-nome';
                nome.textContent = v.nome || v.rotulo;

                linha.append(thumb, nome);

                if (opcoes.mostrarEstoque && Number(v.estoque) > 0) {
                    const est = document.createElement('span');
                    est.className = 'vb-estoque';
                    est.textContent = `estoque: ${v.estoque}`;
                    linha.appendChild(est);
                }

                const icone = document.createElement('span');
                icone.innerHTML = String(v.id) === String(selecionadoId) ? SVG_OK : SVG_MAIS;
                linha.appendChild(icone.firstChild);

                linha.addEventListener('click', () => escolher(v));
                lista.appendChild(linha);
            });

            if (filtrados.length > LIMITE_LINHAS) {
                const aviso = document.createElement('div');
                aviso.className = 'vb-aviso';
                aviso.textContent = `Mostrando as ${LIMITE_LINHAS} primeiras. Digite mais para refinar.`;
                lista.appendChild(aviso);
            }
        }

        function escolher(variacao) {
            selecionadoId = variacao.id;
            renderizar();
            const marcada = lista.querySelector('.vb-sel');
            if (marcada && marcada.scrollIntoView) marcada.scrollIntoView({ block: 'nearest' });
            if (typeof onSelect === 'function') onSelect(variacao);
        }

        // Enquanto digita: spinner curto e depois filtra (evita redesenhar a lista a cada tecla)
        function aoDigitar() {
            contagem.classList.add('vb-carregando');
            contagem.innerHTML = '<span></span>';
            lista.innerHTML = '<div class="vb-carregando-lista"><div class="vb-spinner"></div></div>';
            clearTimeout(temporizador);
            temporizador = setTimeout(renderizar, ATRASO_DIGITACAO_MS);
        }

        function moverAtivo(passo) {
            const linhas = lista.querySelectorAll('.vb-item');
            if (!linhas.length) return;
            indiceAtivo = (indiceAtivo + passo + linhas.length) % linhas.length;
            linhas.forEach(l => l.classList.remove('vb-ativo'));
            linhas[indiceAtivo].classList.add('vb-ativo');
            linhas[indiceAtivo].scrollIntoView({ block: 'nearest' });
        }

        input.addEventListener('input', aoDigitar);
        input.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); moverAtivo(1); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); moverAtivo(-1); }
            else if (e.key === 'Enter') {
                // Enter nunca deve enviar o formulário da página; serve para escolher a linha
                e.preventDefault();
                clearTimeout(temporizador);
                if (lista.querySelector('.vb-carregando-lista')) renderizar();
                const alvo = indiceAtivo >= 0 ? filtrados[indiceAtivo] : (filtrados.length === 1 ? filtrados[0] : null);
                if (alvo) escolher(alvo);
            }
        });

        renderizar();

        return {
            renderizar() { clearTimeout(temporizador); renderizar(); },
            selecionar(id) {
                selecionadoId = id || null;
                renderizar();
                const marcada = lista.querySelector('.vb-sel');
                if (marcada && marcada.scrollIntoView) marcada.scrollIntoView({ block: 'nearest' });
            },
            limpar() { selecionadoId = null; input.value = ''; renderizar(); },
            focar() { input.focus(); },
            get selecionadoId() { return selecionadoId; }
        };
    }

    // Monta o campo completo (lupa + input + contagem + lista) dentro de um container
    function criarBuscaVariacaoHTML(container, placeholder) {
        injetarEstilos();
        container.innerHTML = `
            <div class="vb-campo">${SVG_LUPA}<input type="text" placeholder="${placeholder || 'Busque por produto, capacidade, cor... (ex: 15 pro max 256 natural)'}"></div>
            <div class="vb-contagem"></div>
            <div class="vb-lista"></div>`;
        return {
            input: container.querySelector('input'),
            contagem: container.querySelector('.vb-contagem'),
            lista: container.querySelector('.vb-lista')
        };
    }

    window.ligarBuscaVariacao = ligarBuscaVariacao;
    window.criarBuscaVariacaoHTML = criarBuscaVariacaoHTML;
})();
