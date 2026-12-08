const statusBadge = {
    aberto: '<span class="badge badge-amber">Agendado</span>',
    finalizado: '<span class="badge badge-green">Finalizado</span>',
    comprar_aparelho: '<span class="badge badge-blue">Comprar aparelho</span>',
    cancelado: '<span class="badge badge-red">Cancelado</span>'
};

const STATUS_OPCOES = [
    ['aberto', 'Agendado'],
    ['finalizado', 'Finalizado'],
    ['comprar_aparelho', 'Comprar aparelho'],
    ['cancelado', 'Cancelado']
];

// Pedido cancelado já devolveu os itens ao estoque, então fica só como badge (não reabre).
// Os demais mostram um select para trocar a situação do pedido.
function celulaStatus(p) {
    if (p.status === 'cancelado') return statusBadge.cancelado;
    return `<select class="status-select st-${p.status}" data-id="${p.id}" data-atual="${p.status}" onchange="mudarStatus(this)" aria-label="Status do pedido #${p.id}">
        ${STATUS_OPCOES.map(([v, t]) => `<option value="${v}" ${v === p.status ? 'selected' : ''}>${t}</option>`).join('')}
    </select>`;
}

async function mudarStatus(sel) {
    const id = sel.dataset.id;
    const atual = sel.dataset.atual;
    const novo = sel.value;
    if (novo === atual) return;
    if (novo === 'cancelado' && !confirm(`Cancelar o pedido #${id}? Os itens vendidos voltam para o estoque e o pedido não poderá ser reaberto.`)) {
        sel.value = atual;
        return;
    }
    sel.disabled = true;
    try {
        const r = await api.pedidos.alterarStatus(id, novo);
        if (novo === 'cancelado' && r.mensagem) alert(r.mensagem);
    } catch (err) {
        alert('Erro ao alterar o status: ' + err.message);
    }
    carregarPedidos();
}

function escHtml(t) {
    return String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function carregarPedidos() {
    const tabela = document.getElementById('tabela-pedidos');
    try {
        // Cada tela lista o seu tipo: pedidos.html = varejo, pedidos-atacado.html = atacado
        const pedidos = await api.pedidos.listar(`?tipo=${window.PEDIDOS_TIPO || 'varejo'}`);
        tabela.innerHTML = pedidos.length ? pedidos.map(p => `
            <tr>
                <td><strong>#${p.id}</strong></td>
                <td>${p.cliente_nome}${p.aparelhos_comprar ? `<span class="sub-comprar">🛒 Comprar: ${escHtml(p.aparelhos_comprar)}</span>` : ''}</td>
                <td class="text-muted">${p.vendedor_nome || '-'}</td>
                <td class="text-muted">${formatarData(p.criado_em)}</td>
                <td>${Number(p.valor_troca) > 0 ? '<span class="badge badge-green">Sim</span>' : '<span class="badge badge-gray">Não</span>'}</td>
                <td class="text-right">${formatarMoeda(p.valor_total)}</td>
                <td class="text-right">${formatarMoeda(p.valor_a_pagar)}</td>
                <td>${celulaStatus(p)}</td>
                <td class="text-right">
                    <div class="row-actions">
                        <a class="btn btn-secondary btn-sm" href="recibo.html?id=${p.id}" target="_blank">Recibo</a>
                        <a class="btn btn-secondary btn-sm" href="recibo.html?id=${p.id}&baixar=1" target="_blank" title="Baixar o recibo em PDF">PDF</a>
                        ${Number(p.valor_troca) > 0 ? `<a class="btn btn-secondary btn-sm" href="termo-troca.html?id=${p.id}" target="_blank">Termo de troca</a>` : ''}
                        ${p.status !== 'cancelado' ? `
                            <a class="btn btn-secondary btn-sm" href="novo-pedido.html?id=${p.id}">Editar</a>
                            <button class="btn btn-danger btn-sm" onclick="cancelarPedido(${p.id})">Cancelar</button>
                        ` : ''}
                    </div>
                </td>
            </tr>
        `).join('') : '<tr><td colspan="9" class="empty-state">Nenhum pedido registrado ainda</td></tr>';
    } catch (err) {
        tabela.innerHTML = `<tr><td colspan="9" class="text-muted">Erro: ${err.message}</td></tr>`;
    }
}

async function cancelarPedido(id) {
    if (!confirm(`Cancelar o pedido #${id}? Os itens vendidos voltam para o estoque.`)) return;
    try {
        const resultado = await api.pedidos.cancelar(id);
        alert(resultado.mensagem);
        carregarPedidos();
    } catch (err) {
        alert('Erro ao cancelar pedido: ' + err.message);
    }
}

carregarPedidos();
