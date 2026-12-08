const rotulosCategoria = { iphone: 'iPhone', acessorio: 'Acessórios', blindagem: 'Blindagem', seguro: 'Seguro' };
const rotulosStatus = {
    pendente: ['Pendente', 'badge-amber'],
    confirmada: ['Confirmada', 'badge-green'],
    concluida: ['Concluída', 'badge-gray'],
    cancelada: ['Cancelada', 'badge-red']
};

let aparelhos = [];
let produtoAberto = null; // produto cujo modal de fotos está aberto

function debounce(fn, delay) {
    let timer;
    return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); };
}

// ---------- link ----------
document.getElementById('link-geral').textContent = linkCatalogo();

async function copiarLink(produtoId, botao) {
    const link = linkCatalogo(produtoId);
    try {
        await navigator.clipboard.writeText(link);
    } catch (e) {
        window.prompt('Copie o link:', link);
        return;
    }
    if (!botao) return;
    const original = botao.textContent;
    botao.textContent = 'Link copiado ✓';
    setTimeout(() => { botao.textContent = original; }, 2000);
}

// ---------- abas ----------
function trocarAba(aba) {
    document.getElementById('painel-aparelhos').style.display = aba === 'aparelhos' ? '' : 'none';
    document.getElementById('painel-reservas').style.display = aba === 'reservas' ? '' : 'none';
    document.getElementById('aba-aparelhos').classList.toggle('ativa', aba === 'aparelhos');
    document.getElementById('aba-reservas').classList.toggle('ativa', aba === 'reservas');
    if (aba === 'reservas') carregarReservas();
}

// ---------- aparelhos ----------
async function carregarAparelhos() {
    const tabela = document.getElementById('tabela-aparelhos');
    try {
        aparelhos = await api.catalogo.produtos(document.getElementById('busca').value.trim());
        desenharAparelhos();
    } catch (err) {
        tabela.innerHTML = `<tr><td colspan="7" class="text-muted">Erro ao carregar: ${esc(err.message)}</td></tr>`;
    }
}

function desenharAparelhos() {
    const filtro = document.getElementById('filtro').value;
    let lista = aparelhos;
    if (filtro === 'publicados') lista = lista.filter(p => p.no_catalogo);
    if (filtro === 'ocultos') lista = lista.filter(p => !p.no_catalogo);
    if (filtro === 'sem-foto') lista = lista.filter(p => Number(p.fotos) === 0);

    const tabela = document.getElementById('tabela-aparelhos');
    tabela.innerHTML = lista.length ? lista.map(p => {
        const semEstoque = p.quantidade <= 0;
        return `
        <tr>
            <td>${p.capa_id
                ? `<img class="miniatura" src="/api/catalogo/midia/${p.capa_id}" alt="">`
                : '<div class="miniatura">📱</div>'}</td>
            <td><strong>${esc(p.nome)}</strong>
                <div class="text-muted" style="font-size:12px;">${rotulosCategoria[p.categoria] || p.categoria}${p.reservadas > 0 ? ` · <span style="color:var(--accent-dark); font-weight:700;">${p.reservadas} reservado(s)</span>` : ''}</div>
            </td>
            <td class="text-right">${semEstoque ? '<span class="badge badge-red">0</span>' : p.quantidade}</td>
            <td class="text-right">${formatarMoeda(p.preco_venda)}</td>
            <td class="text-muted">${p.fotos} 📷 &nbsp; ${p.videos} 🎬</td>
            <td>
                <label class="chave" title="${semEstoque ? 'Sem estoque: não aparece para o cliente' : 'Mostrar no catálogo'}">
                    <input type="checkbox" ${p.no_catalogo ? 'checked' : ''} onchange="alternarPublicado(${p.id}, this)">
                    <span></span>
                </label>
                ${p.no_catalogo && semEstoque ? '<div class="text-muted" style="font-size:11px;">sem estoque</div>' : ''}
                ${p.no_catalogo && Number(p.fotos) === 0 && !semEstoque ? '<div class="text-muted" style="font-size:11px;">sem foto</div>' : ''}
            </td>
            <td class="text-right">
                <div class="row-actions">
                    <button class="btn btn-secondary btn-sm" onclick="abrirMidias(${p.id})">Fotos e vídeos</button>
                    <button class="btn btn-secondary btn-sm" onclick="copiarLink(${p.id}, this)" title="Link direto deste aparelho">🔗 Link</button>
                </div>
            </td>
        </tr>`;
    }).join('') : '<tr><td colspan="7" class="empty-state">Nenhum aparelho encontrado</td></tr>';
}

async function alternarPublicado(id, caixa) {
    const ligado = caixa.checked;
    try {
        await api.catalogo.editarProduto(id, { no_catalogo: ligado });
        const p = aparelhos.find(x => x.id === id);
        if (p) p.no_catalogo = ligado;
        desenharAparelhos();
    } catch (err) {
        caixa.checked = !ligado;
        alert('Não foi possível alterar: ' + err.message);
    }
}

// ---------- fotos e vídeos ----------
async function abrirMidias(id) {
    produtoAberto = aparelhos.find(p => p.id === id);
    if (!produtoAberto) return;
    document.getElementById('titulo-midias').textContent = `Fotos e vídeos — ${produtoAberto.nome}`;
    document.getElementById('descricao').value = produtoAberto.descricao_catalogo || '';
    document.getElementById('status-envio').textContent = '';
    document.getElementById('modal-midias').style.display = 'flex';
    await carregarMidias();
}

function fecharMidias() {
    document.getElementById('modal-midias').style.display = 'none';
    produtoAberto = null;
    carregarAparelhos();
}

async function carregarMidias() {
    const grade = document.getElementById('grade-midias');
    try {
        const midias = await api.catalogo.midias(produtoAberto.id);
        const primeiraFoto = midias.find(m => m.tipo === 'foto');
        grade.innerHTML = midias.length ? midias.map(m => `
            <div class="midia-item">
                ${m.tipo === 'foto'
                    ? `<img src="/api/catalogo/midia/${m.id}" alt="">`
                    : `<video src="/api/catalogo/midia/${m.id}#t=0.1" preload="metadata" muted playsinline></video>`}
                <span class="tag">${m.tipo === 'video' ? '🎬 Vídeo' : (primeiraFoto && primeiraFoto.id === m.id ? '⭐ Capa' : 'Foto')}</span>
                <div class="acoes">
                    ${m.tipo === 'foto' && !(primeiraFoto && primeiraFoto.id === m.id) ? `<button onclick="tornarCapa(${m.id})">Capa</button>` : ''}
                    <button onclick="removerMidia(${m.id})" style="color:#b3141f;">Excluir</button>
                </div>
            </div>`).join('')
            : '<div class="text-muted" style="grid-column:1/-1;">Nenhuma foto ou vídeo ainda.</div>';
    } catch (err) {
        grade.innerHTML = `<div class="text-muted" style="grid-column:1/-1;">Erro: ${esc(err.message)}</div>`;
    }
}

async function tornarCapa(id) {
    try { await api.catalogo.definirCapa(id); await carregarMidias(); }
    catch (err) { alert(err.message); }
}

async function removerMidia(id) {
    if (!confirm('Excluir este arquivo do catálogo?')) return;
    try { await api.catalogo.removerMidia(id); await carregarMidias(); }
    catch (err) { alert(err.message); }
}

// Reduz a foto antes de enviar (celular tira fotos de 5–10 MB; no catálogo basta ~200 KB)
function reduzirFoto(arquivo, lado = 1600, qualidade = 0.82) {
    return new Promise((resolve) => {
        if (!arquivo.type.startsWith('image/') || arquivo.type === 'image/gif') return resolve(arquivo);
        const url = URL.createObjectURL(arquivo);
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(url);
            const escala = Math.min(1, lado / Math.max(img.width, img.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * escala);
            canvas.height = Math.round(img.height * escala);
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            canvas.toBlob(blob => {
                if (!blob) return resolve(arquivo);
                const nome = (arquivo.name || 'foto').replace(/\.[^.]+$/, '') + '.jpg';
                resolve(new File([blob], nome, { type: 'image/jpeg' }));
            }, 'image/jpeg', qualidade);
        };
        img.onerror = () => { URL.revokeObjectURL(url); resolve(arquivo); };
        img.src = url;
    });
}

document.getElementById('arquivos').addEventListener('change', async (e) => {
    const arquivos = [...e.target.files];
    e.target.value = '';
    if (!arquivos.length || !produtoAberto) return;
    const status = document.getElementById('status-envio');
    let enviados = 0;
    const erros = [];

    for (let i = 0; i < arquivos.length; i++) {
        let arq = arquivos[i];
        status.style.color = '';
        status.textContent = `Enviando ${i + 1} de ${arquivos.length}...`;
        try {
            if (arq.type.startsWith('image/')) arq = await reduzirFoto(arq);
            else if (arq.type.startsWith('video/') && arq.size > 30 * 1024 * 1024) {
                throw new Error(`"${arq.name}" tem ${Math.round(arq.size / 1048576)} MB (máximo 30 MB). Grave um vídeo mais curto ou em 720p.`);
            }
            await api.catalogo.enviarMidia(produtoAberto.id, arq);
            enviados++;
        } catch (err) {
            erros.push(err.message);
        }
    }
    status.style.color = erros.length ? 'var(--accent-dark)' : 'var(--green)';
    status.textContent = (enviados ? `${enviados} arquivo(s) enviado(s). ` : '') + erros.join(' ');
    await carregarMidias();
});

async function salvarDescricao() {
    try {
        const texto = document.getElementById('descricao').value;
        await api.catalogo.editarProduto(produtoAberto.id, { descricao_catalogo: texto });
        produtoAberto.descricao_catalogo = texto;
        const status = document.getElementById('status-envio');
        status.style.color = 'var(--green)';
        status.textContent = 'Descrição salva.';
    } catch (err) {
        alert('Erro ao salvar: ' + err.message);
    }
}

// ---------- reservas ----------
function quando(dataStr) {
    const d = new Date(dataStr);
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' +
        d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function foneBonito(t) {
    const d = String(t || '').replace(/\D/g, '');
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return t;
}

async function carregarReservas() {
    const tabela = document.getElementById('tabela-reservas');
    try {
        const filtro = document.getElementById('filtro-reservas').value;
        const reservas = await api.catalogo.reservas(filtro);
        atualizarContagem();
        tabela.innerHTML = reservas.length ? reservas.map(r => {
            const [rotulo, classe] = rotulosStatus[r.status] || [r.status, 'badge-gray'];
            const fone = String(r.telefone).replace(/\D/g, '');
            const wa = `https://wa.me/${fone.length <= 11 ? '55' + fone : fone}?text=${encodeURIComponent(`Olá ${r.nome_cliente}! Aqui é da loja. Sobre a sua reserva do ${r.produto_nome}...`)}`;
            const aberta = r.status === 'pendente' || r.status === 'confirmada';
            return `
            <tr>
                <td class="text-muted">${quando(r.criado_em)}
                    ${r.status === 'pendente' ? `<div style="font-size:11.5px; ${r.vencida ? 'color:var(--accent-dark); font-weight:700;' : ''}">${r.vencida ? 'Prazo vencido' : 'Vale até ' + quando(r.expira_em)}</div>` : ''}</td>
                <td><strong>${esc(r.produto_nome || 'Produto removido')}</strong>
                    <div class="text-muted" style="font-size:12px;">${formatarMoeda(r.preco_venda)}${r.estoque <= 0 ? ' · sem estoque' : ''}</div></td>
                <td>${esc(r.nome_cliente)}
                    <div><a href="${wa}" target="_blank" rel="noopener" style="font-size:12.5px; font-weight:700;">${esc(foneBonito(r.telefone))} · WhatsApp</a></div>
                    ${r.observacao ? `<div class="text-muted" style="font-size:12px;">“${esc(r.observacao)}”</div>` : ''}</td>
                <td><span class="badge ${r.vencida ? 'badge-red' : classe}">${r.vencida ? 'Vencida' : rotulo}</span></td>
                <td class="text-right">
                    <div class="row-actions">
                        ${r.status === 'pendente' ? `<button class="btn btn-primary btn-sm" onclick="mudarStatus(${r.id}, 'confirmada')">Confirmar</button>` : ''}
                        ${aberta ? `<button class="btn btn-secondary btn-sm" onclick="mudarStatus(${r.id}, 'concluida')" title="Cliente comprou">Vendido</button>
                                    <button class="btn btn-secondary btn-sm" onclick="mudarStatus(${r.id}, 'cancelada')">Cancelar</button>` : ''}
                        ${!aberta ? `<button class="btn btn-secondary btn-sm" onclick="mudarStatus(${r.id}, 'pendente')">Reativar</button>` : ''}
                    </div>
                </td>
            </tr>`;
        }).join('') : '<tr><td colspan="5" class="empty-state">Nenhuma reserva por aqui</td></tr>';
    } catch (err) {
        tabela.innerHTML = `<tr><td colspan="5" class="text-muted">Erro ao carregar: ${esc(err.message)}</td></tr>`;
    }
}

async function mudarStatus(id, status) {
    if (status === 'cancelada' && !confirm('Cancelar esta reserva? O aparelho volta a ficar livre no catálogo.')) return;
    try {
        await api.catalogo.statusReserva(id, status);
        await carregarReservas();
        carregarAparelhos();
    } catch (err) {
        alert('Erro: ' + err.message);
    }
}

// Bolinha com o número de reservas pendentes na aba
async function atualizarContagem() {
    try {
        const pend = await api.catalogo.reservas('pendente');
        const n = pend.filter(r => !r.vencida).length;
        const el = document.getElementById('contagem-reservas');
        el.textContent = n;
        el.style.display = n ? '' : 'none';
    } catch (e) { /* ignora */ }
}

// ---------- configurações (admin) ----------
async function abrirConfig() {
    try {
        const c = await api.catalogo.config();
        document.getElementById('c-nome').value = c.nome_loja || '';
        document.getElementById('c-whatsapp').value = c.whatsapp || '';
        document.getElementById('c-endereco').value = c.endereco || '';
        document.getElementById('c-mensagem').value = c.mensagem_topo || '';
        document.getElementById('c-horas').value = c.horas_reserva || 24;
        document.getElementById('c-senha-atacado').value = c.senha_atacado || '';
        document.getElementById('c-mensagem-atacado').value = c.mensagem_atacado || '';
        document.getElementById('modal-config').style.display = 'flex';
    } catch (err) { alert(err.message); }
}
function fecharConfig() { document.getElementById('modal-config').style.display = 'none'; }

document.getElementById('form-config').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await api.catalogo.salvarConfig({
            nome_loja: document.getElementById('c-nome').value,
            whatsapp: document.getElementById('c-whatsapp').value,
            endereco: document.getElementById('c-endereco').value,
            mensagem_topo: document.getElementById('c-mensagem').value,
            horas_reserva: document.getElementById('c-horas').value,
            senha_atacado: document.getElementById('c-senha-atacado').value,
            mensagem_atacado: document.getElementById('c-mensagem-atacado').value
        });
        fecharConfig();
    } catch (err) { alert('Erro ao salvar: ' + err.message); }
});

document.getElementById('busca').addEventListener('input', debounce(carregarAparelhos, 300));
document.getElementById('filtro').addEventListener('change', desenharAparelhos);
document.getElementById('filtro-reservas').addEventListener('change', carregarReservas);

carregarAparelhos();
atualizarContagem();
